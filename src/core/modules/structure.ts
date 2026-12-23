import { getDictionary } from '../dictionaries';
import type {
  AuditInput,
  ContentChunk,
  ExtractabilityReport,
  HeadingNode,
  RuleResult,
  SupportedLanguage,
} from '../types';
import {
  buildSelector,
  countWords,
  extractCleanText,
  extractMainCleanText,
  fnv1aHash,
  getMainContainer,
  isBoilerplateElement,
  normalizeCompare,
  normalizeWhitespace,
  truncate,
} from '../utils';

function isQuestionText(text: string, starters: string[]): boolean {
  const trimmed = normalizeWhitespace(text);
  if (!trimmed) return false;
  if (trimmed.endsWith('?') || trimmed.startsWith('¿')) return true;
  const lower = normalizeCompare(trimmed);
  return starters.some((s) => {
    const normS = normalizeCompare(s);
    return lower === normS || lower.startsWith(normS + ' ');
  });
}

export function analyzeStructureModule(
  input: AuditInput,
  lang: SupportedLanguage,
): {
  rules: RuleResult[];
  extractability: ExtractabilityReport;
} {
  const { doc } = input;
  const dict = getDictionary(lang);
  const rules: RuleResult[] = [];
  const mainContainer = getMainContainer(doc);

  // Heading extraction & hierarchy check
  const rawHeadingEls = Array.from(doc.querySelectorAll('h1, h2, h3, h4, h5, h6')).filter(
    (el) => !el.closest('nav, footer, [aria-hidden="true"]'),
  );
  const genericSet = new Set(dict.genericHeadings.map((g) => normalizeCompare(g)));

  const headings: HeadingNode[] = [];
  let prevLevel = 0;
  let skippedCount = 0;
  let h1Count = 0;

  for (const el of rawHeadingEls) {
    const level = Number(el.tagName.slice(1));
    const text = normalizeWhitespace(el.textContent || '');
    if (!text) continue;
    if (level === 1) h1Count++;
    let skippedFrom: number | undefined;
    if (prevLevel > 0 && level > prevLevel + 1) {
      skippedFrom = prevLevel;
      skippedCount++;
    }
    const norm = normalizeCompare(text);
    const isGeneric = genericSet.has(norm);
    const isQuestion = isQuestionText(text, dict.interrogativeStarters);
    headings.push({
      level,
      text,
      selector: buildSelector(el),
      isGeneric,
      isQuestion,
      skippedFrom,
    });
    prevLevel = level;
  }

  // Rule 1: Heading hierarchy
  if (h1Count === 0) {
    rules.push({
      id: 'STRUCT_HEADING_HIERARCHY',
      category: 'structure',
      status: 'fail',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'technical_issue',
      severity: 'high',
      impact: 'high',
      effort: 'low',
      owner: 'content',
      weight: 16,
      title: 'Missing primary H1 heading',
      summary: 'No visible <h1> heading was found to anchor the page topic for RAG chunkers.',
      evidence: [`Total headings found: ${headings.length}`, 'H1 count: 0'],
      recommendation: 'Add a single, descriptive <h1> that clearly states the primary entity or topic of the page.',
      selector: buildSelector(mainContainer),
      docRef: 'HTML5 Document Outline & RAG Chunking',
    });
  } else if (h1Count > 1 || skippedCount > 0) {
    rules.push({
      id: 'STRUCT_HEADING_HIERARCHY',
      category: 'structure',
      status: 'warn',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'technical_issue',
      severity: 'medium',
      impact: 'medium',
      effort: 'low',
      owner: 'dev',
      weight: 16,
      title: 'Heading hierarchy issues detected',
      summary:
        (h1Count > 1 ? `Found ${h1Count} H1 headings (recommended: 1). ` : '') +
        (skippedCount > 0 ? `Detected ${skippedCount} skipped heading level(s).` : ''),
      evidence: [
        `H1 count: ${h1Count}`,
        ...headings
          .filter((h) => h.skippedFrom)
          .slice(0, 4)
          .map((h) => `Skipped H${h.skippedFrom} -> H${h.level}: "${truncate(h.text, 60)}"`),
      ],
      recommendation:
        'Use one <h1> for the primary title and progress sequentially (H2 -> H3 -> H4) without skipping levels.',
      selector: headings.find((h) => h.skippedFrom)?.selector || headings[0]?.selector,
      docRef: 'WCAG 1.3.1 / HTML Heading Levels',
    });
  } else {
    rules.push({
      id: 'STRUCT_HEADING_HIERARCHY',
      category: 'structure',
      status: 'pass',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'informational',
      severity: 'low',
      impact: 'high',
      effort: 'low',
      owner: 'content',
      weight: 16,
      title: 'Clean H1–H6 heading hierarchy',
      summary: `Single H1 with ${headings.length} sequential headings and no skipped levels.`,
      evidence: headings.slice(0, 5).map((h) => `H${h.level}: ${truncate(h.text, 70)}`),
      recommendation: 'Keep each section scoped under a single clear H2/H3 heading.',
      selector: headings[0]?.selector,
      docRef: 'WCAG 1.3.1 / HTML Heading Levels',
    });
  }

  // Rule 2: Generic / vague headings (Heuristic)
  const genericHeadings = headings.filter((h) => h.isGeneric);
  if (genericHeadings.length > 0) {
    rules.push({
      id: 'STRUCT_GENERIC_HEADINGS',
      category: 'structure',
      status: 'warn',
      kind: 'heuristic',
      confidence: 'medium',
      findingType: 'opportunity',
      severity: 'low',
      impact: 'medium',
      effort: 'low',
      owner: 'content',
      weight: 9,
      title: 'Generic non-descriptive headings detected',
      summary: `${genericHeadings.length} heading(s) use generic labels that carry little meaning when extracted in isolation.`,
      evidence: genericHeadings.slice(0, 5).map((h) => `H${h.level}: "${h.text}"`),
      recommendation:
        'Replace generic labels ("Introduction", "More info", "Overview") with topic-specific headings naming the entity or question.',
      selector: genericHeadings[0]?.selector,
      docRef: 'Atomic Sectioning for RAG',
    });
  } else {
    rules.push({
      id: 'STRUCT_GENERIC_HEADINGS',
      category: 'structure',
      status: headings.length > 0 ? 'pass' : 'not_applicable',
      kind: 'heuristic',
      confidence: 'medium',
      findingType: 'informational',
      severity: 'low',
      impact: 'medium',
      effort: 'low',
      owner: 'content',
      weight: 9,
      title: headings.length > 0 ? 'Descriptive section headings' : 'No section headings to evaluate',
      summary:
        headings.length > 0
          ? 'No vague boilerplate headings were detected across the document outline.'
          : 'No headings were present to check for generic phrasing.',
      evidence: headings.slice(0, 4).map((h) => `H${h.level}: ${truncate(h.text, 60)}`),
      recommendation: 'Keep headings explicit and self-explanatory when viewed out of context.',
      docRef: 'Atomic Sectioning for RAG',
    });
  }

  // Content Extractability Chunker
  const blockNodes = Array.from(
    mainContainer.querySelectorAll('h1, h2, h3, h4, h5, h6, p, ul, ol, table, dl, blockquote'),
  ).filter((el) => {
    if (isBoilerplateElement(el)) return false;
    const parentBlock = el.parentElement?.closest('p, ul, ol, table, dl, blockquote');
    return !parentBlock;
  });

  const chunks: ContentChunk[] = [];
  let activeChunk: {
    headingLevel: number;
    headingText: string;
    selector: string;
    texts: string[];
    paragraphCount: number;
    listCount: number;
    tableCount: number;
    isGenericHeading: boolean;
    hasListLeadIn: boolean;
    hasTableWithoutHeaders: boolean;
  } | null = null;

  const flushChunk = () => {
    if (!activeChunk) return;
    const combined = normalizeWhitespace(activeChunk.texts.join(' '));
    const words = countWords(combined);
    const issues: string[] = [];

    if (activeChunk.isGenericHeading) {
      issues.push('Generic heading label');
    }
    if (activeChunk.headingLevel === 0) {
      issues.push('Content appears without an explicit parent heading');
    }
    if (words === 0 && activeChunk.tableCount === 0 && activeChunk.listCount === 0) {
      issues.push('Empty section (no direct body block)');
    } else if (words > 320) {
      issues.push(`Oversized chunk (${words} words — consider splitting under subheadings)`);
    } else if (words > 0 && words < 20 && activeChunk.listCount === 0 && activeChunk.tableCount === 0) {
      issues.push(`Very short fragment (${words} words)`);
    }
    if (activeChunk.listCount > 0 && !activeChunk.hasListLeadIn && activeChunk.paragraphCount === 0) {
      issues.push('List has no introductory context sentence');
    }
    if (activeChunk.hasTableWithoutHeaders) {
      issues.push('Table inside section lacks <th> header cells');
    }

    const lowerChunk = normalizeCompare(combined);
    const hasDeictic = dict.deicticPhrases.some((p) => lowerChunk.includes(normalizeCompare(p)));
    if (hasDeictic) {
      issues.push('Contains context-dependent phrasing');
    }

    let status: ContentChunk['status'] = 'good';
    if (words === 0 || words > 450 || issues.length >= 2) {
      status = 'poor';
    } else if (issues.length === 1) {
      status = 'review';
    }

    chunks.push({
      id: `chunk-${chunks.length + 1}`,
      headingLevel: activeChunk.headingLevel,
      headingText: activeChunk.headingText,
      selector: activeChunk.selector,
      wordCount: words,
      paragraphCount: activeChunk.paragraphCount,
      listCount: activeChunk.listCount,
      tableCount: activeChunk.tableCount,
      status,
      issues,
      preview: truncate(combined || '(No direct paragraph text)', 160),
    });
  };

  for (const el of blockNodes) {
    const tag = el.tagName.toLowerCase();
    if (/^h[1-6]$/.test(tag)) {
      flushChunk();
      const text = normalizeWhitespace(el.textContent || '');
      activeChunk = {
        headingLevel: Number(tag.slice(1)),
        headingText: text || `(Empty ${tag.toUpperCase()})`,
        selector: buildSelector(el),
        texts: [],
        paragraphCount: 0,
        listCount: 0,
        tableCount: 0,
        isGenericHeading: genericSet.has(normalizeCompare(text)),
        hasListLeadIn: false,
        hasTableWithoutHeaders: false,
      };
    } else {
      if (!activeChunk) {
        activeChunk = {
          headingLevel: 0,
          headingText: '(Introductory content before first heading)',
          selector: buildSelector(el),
          texts: [],
          paragraphCount: 0,
          listCount: 0,
          tableCount: 0,
          isGenericHeading: false,
          hasListLeadIn: false,
          hasTableWithoutHeaders: false,
        };
      }
      const txt = extractCleanText(el);
      if (txt) activeChunk.texts.push(txt);
      if (tag === 'p' || tag === 'blockquote') {
        activeChunk.paragraphCount++;
        if (activeChunk.listCount === 0) activeChunk.hasListLeadIn = true;
      }
      if (tag === 'ul' || tag === 'ol' || tag === 'dl') activeChunk.listCount++;
      if (tag === 'table') {
        activeChunk.tableCount++;
        if (el.querySelectorAll('th').length === 0) activeChunk.hasTableWithoutHeaders = true;
      }
    }
  }
  flushChunk();

  // Metrics calculation
  const allBodyText = extractCleanText(doc.body);
  const mainText = extractMainCleanText(doc);
  const totalWords = countWords(allBodyText);
  const mainWords = countWords(mainText);
  const htmlLen = Math.max(doc.documentElement?.outerHTML?.length || 1, 1);
  const textToHtmlRatio = Math.min(100, Math.round((allBodyText.length / htmlLen) * 1000) / 10);

  const hasMain = Boolean(doc.querySelector('main, [role="main"]'));
  const hasArticle = Boolean(doc.querySelector('article'));
  const hasHeader = Boolean(doc.querySelector('header, [role="banner"]'));
  const hasNav = Boolean(doc.querySelector('nav, [role="navigation"]'));
  const hasFooter = Boolean(doc.querySelector('footer, [role="contentinfo"]'));
  const semanticNodes = Array.from(doc.querySelectorAll('main, article, section'));
  const semanticWords = semanticNodes.length > 0 ? mainWords : 0;
  const semanticCoveragePct =
    totalWords > 0 ? Math.min(100, Math.round((semanticWords / totalWords) * 100)) : 0;

  // Paragraph length & duplicate detection (boilerplate-filtered)
  const paragraphs = Array.from(mainContainer.querySelectorAll('p')).filter(
    (p) => !isBoilerplateElement(p),
  );
  const pWordCounts = paragraphs.map((p) => countWords(extractCleanText(p))).filter((c) => c > 0);
  const avgParagraphWords =
    pWordCounts.length > 0
      ? Math.round(pWordCounts.reduce((a, b) => a + b, 0) / pWordCounts.length)
      : 0;
  const maxParagraphWords = pWordCounts.length > 0 ? Math.max(...pWordCounts) : 0;

  const seenHashes = new Map<string, string>();
  const duplicates: string[] = [];
  for (const p of paragraphs) {
    const raw = extractCleanText(p);
    if (countWords(raw) < 14) continue;
    const norm = normalizeCompare(raw);
    const h = fnv1aHash(norm);
    if (seenHashes.has(h)) {
      duplicates.push(truncate(raw, 90));
    } else {
      seenHashes.set(h, raw);
    }
  }

  // Rule 3: HTML5 Semantic Landmarks
  const landmarksFound = [
    hasMain && '<main>',
    hasArticle && '<article>',
    hasHeader && '<header>',
    hasNav && '<nav>',
    hasFooter && '<footer>',
  ].filter(Boolean) as string[];

  if (!hasMain && !hasArticle) {
    rules.push({
      id: 'STRUCT_HTML5_LANDMARKS',
      category: 'structure',
      status: 'fail',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'technical_issue',
      severity: 'high',
      impact: 'high',
      effort: 'low',
      owner: 'dev',
      weight: 15,
      title: 'Missing <main> or <article> semantic landmark',
      summary: 'Primary content is not wrapped in <main> or <article>, making boilerplate separation harder for parsers.',
      evidence: [
        `Landmarks found: ${landmarksFound.length > 0 ? landmarksFound.join(', ') : 'none'}`,
      ],
      recommendation: 'Wrap core page content in a single <main> landmark (and <article> for standalone editorial entries).',
      selector: 'body',
      docRef: 'HTML5 Landmarks / WAI-ARIA',
    });
  } else {
    rules.push({
      id: 'STRUCT_HTML5_LANDMARKS',
      category: 'structure',
      status: landmarksFound.length >= 3 ? 'pass' : 'warn',
      kind: 'deterministic',
      confidence: 'high',
      findingType: landmarksFound.length >= 3 ? 'informational' : 'opportunity',
      severity: 'low',
      impact: 'medium',
      effort: 'low',
      owner: 'dev',
      weight: 15,
      title:
        landmarksFound.length >= 3
          ? 'Clear HTML5 semantic landmarks'
          : 'Partial HTML5 semantic landmark usage',
      summary: `Detected landmarks: ${landmarksFound.join(', ')} (${semanticCoveragePct}% main content share).`,
      evidence: landmarksFound,
      recommendation: 'Use <main>, <article>, <header>, <nav>, and <footer> consistently to isolate core text from chrome.',
      selector: buildSelector(mainContainer),
      docRef: 'HTML5 Landmarks / WAI-ARIA',
    });
  }

  // Rule 4: Main text vs boilerplate ratio
  const mainRatioPct = totalWords > 0 ? Math.round((mainWords / totalWords) * 100) : 0;
  if (mainWords < 60) {
    rules.push({
      id: 'STRUCT_TEXT_NOISE_RATIO',
      category: 'structure',
      status: 'warn',
      kind: 'heuristic',
      confidence: 'medium',
      findingType: 'opportunity',
      severity: 'medium',
      impact: 'high',
      effort: 'medium',
      owner: 'content',
      weight: 11,
      title: 'Thin extractable text content',
      summary: `Only ${mainWords} main words detected (${totalWords} total page words; ${textToHtmlRatio}% text-to-HTML ratio).`,
      evidence: [
        `Main words: ${mainWords}`,
        `Total words: ${totalWords}`,
        `Text-to-HTML ratio: ${textToHtmlRatio}%`,
      ],
      recommendation:
        'Provide sufficient factual, self-contained text in HTML rather than relying solely on graphics or thin marketing copy.',
      selector: buildSelector(mainContainer),
      docRef: 'Content Extractability Signal',
    });
  } else if (mainRatioPct < 45 && totalWords > 150) {
    rules.push({
      id: 'STRUCT_TEXT_NOISE_RATIO',
      category: 'structure',
      status: 'warn',
      kind: 'heuristic',
      confidence: 'medium',
      findingType: 'opportunity',
      severity: 'medium',
      impact: 'medium',
      effort: 'medium',
      owner: 'dev',
      weight: 11,
      title: 'High template boilerplate relative to main content',
      summary: `Main content accounts for only ${mainRatioPct}% of visible words (${mainWords}/${totalWords} words).`,
      evidence: [
        `Main words: ${mainWords} (${mainRatioPct}%)`,
        `Text-to-HTML ratio: ${textToHtmlRatio}%`,
      ],
      recommendation:
        'Reduce repetitive navigation/sidebar/footer copy or clearly isolate main content inside <main>.',
      selector: buildSelector(mainContainer),
      docRef: 'Boilerplate-to-Content Ratio',
    });
  } else {
    rules.push({
      id: 'STRUCT_TEXT_NOISE_RATIO',
      category: 'structure',
      status: 'pass',
      kind: 'heuristic',
      confidence: 'medium',
      findingType: 'informational',
      severity: 'low',
      impact: 'medium',
      effort: 'low',
      owner: 'content',
      weight: 11,
      title: 'Healthy main content to boilerplate ratio',
      summary: `${mainWords} main words (${mainRatioPct}% of page text; ${textToHtmlRatio}% text-to-HTML ratio).`,
      evidence: [
        `Main words: ${mainWords}`,
        `Total words: ${totalWords}`,
        `Text-to-HTML ratio: ${textToHtmlRatio}%`,
      ],
      recommendation: 'Keep navigation and promotional chrome lightweight relative to substantive content.',
      selector: buildSelector(mainContainer),
      docRef: 'Boilerplate-to-Content Ratio',
    });
  }

  // Rule 5: Chunk extractability
  const goodChunks = chunks.filter((c) => c.status === 'good').length;
  const goodChunkPct = chunks.length > 0 ? Math.round((goodChunks / chunks.length) * 100) : 0;
  const oversizedChunks = chunks.filter((c) => c.wordCount > 320);

  if (chunks.length === 0 || goodChunkPct < 50) {
    rules.push({
      id: 'STRUCT_CHUNK_EXTRACTABILITY',
      category: 'structure',
      status: 'warn',
      kind: 'heuristic',
      confidence: 'medium',
      findingType: 'opportunity',
      severity: 'medium',
      impact: 'high',
      effort: 'medium',
      owner: 'content',
      weight: 16,
      title: 'Low structural chunk extractability',
      summary: `${goodChunkPct}% of sections (${goodChunks}/${chunks.length}) are cleanly sized and contextualized for RAG chunking. Max paragraph: ${maxParagraphWords}w.`,
      evidence: [
        `Good chunks: ${goodChunks}/${chunks.length} (${goodChunkPct}%)`,
        `Avg paragraph: ${avgParagraphWords} words | Max: ${maxParagraphWords} words`,
        ...oversizedChunks.slice(0, 3).map((c) => `Long section "${truncate(c.headingText, 50)}": ${c.wordCount} words`),
      ],
      recommendation:
        'Break dense blocks (>300 words) under descriptive H2/H3 subheadings, add brief lead-in sentences before lists, and keep paragraphs focused (40–120 words).',
      selector: oversizedChunks[0]?.selector || buildSelector(mainContainer),
      docRef: 'RAG Chunking & Atomic Granularity',
    });
  } else {
    rules.push({
      id: 'STRUCT_CHUNK_EXTRACTABILITY',
      category: 'structure',
      status: maxParagraphWords > 220 ? 'warn' : 'pass',
      kind: 'heuristic',
      confidence: 'medium',
      findingType: maxParagraphWords > 220 ? 'opportunity' : 'informational',
      severity: 'low',
      impact: 'high',
      effort: 'low',
      owner: 'content',
      weight: 16,
      title:
        maxParagraphWords > 220
          ? 'Mostly extractable sections, but long paragraph detected'
          : 'Strong section-level chunk extractability',
      summary: `${goodChunkPct}% of sections (${goodChunks}/${chunks.length}) are well-structured. Avg paragraph: ${avgParagraphWords} words.`,
      evidence: [
        `Well-structured chunks: ${goodChunks}/${chunks.length} (${goodChunkPct}%)`,
        `Avg paragraph: ${avgParagraphWords} words | Max: ${maxParagraphWords} words`,
      ],
      recommendation:
        maxParagraphWords > 220
          ? 'Split paragraphs exceeding ~180 words into focused statements or bulleted lists.'
          : 'Maintain concise, self-contained sections under clear headings.',
      selector: buildSelector(mainContainer),
      docRef: 'RAG Chunking & Atomic Granularity',
    });
  }

  // Rule 6: Context-dependent phrases (low-confidence heuristic hint)
  const matchedDeictics: string[] = [];
  const normMain = normalizeCompare(mainText);
  for (const phrase of dict.deicticPhrases) {
    if (normMain.includes(normalizeCompare(phrase))) {
      matchedDeictics.push(phrase);
    }
  }
  rules.push({
    id: 'STRUCT_CONTEXTLESS_PHRASES',
    category: 'structure',
    status: matchedDeictics.length >= 3 ? 'warn' : 'pass',
    kind: 'heuristic',
    confidence: 'low',
    findingType: matchedDeictics.length >= 3 ? 'opportunity' : 'informational',
    severity: 'low',
    impact: 'low',
    effort: 'low',
    owner: 'content',
    weight: 5,
    title:
      matchedDeictics.length >= 3
        ? 'Context-dependent references found in body copy'
        : 'Low context-dependency in extracted text',
    summary:
      matchedDeictics.length > 0
        ? `Detected ${matchedDeictics.length} deictic expression(s) that can lose meaning if a chunk is quoted out of order.`
        : 'No frequent context-dependent back-references detected.',
    evidence:
      matchedDeictics.length > 0
        ? matchedDeictics.slice(0, 6).map((p) => `Phrase: "${p}"`)
        : ['Zero matched deictic patterns.'],
    recommendation:
      'Where natural, name the product, concept, or entity explicitly instead of relying on "as mentioned above" or "this solution".',
    docRef: 'Self-Contained Chunking Best Practice',
  });

  // Rule 7: Boilerplate-filtered duplicate paragraphs
  rules.push({
    id: 'STRUCT_DUPLICATE_BLOCKS',
    category: 'structure',
    status: duplicates.length > 0 ? 'warn' : 'pass',
    kind: 'deterministic',
    confidence: 'high',
    findingType: duplicates.length > 0 ? 'opportunity' : 'informational',
    severity: 'low',
    impact: 'low',
    effort: 'low',
    owner: 'content',
    weight: 6,
    title:
      duplicates.length > 0
        ? 'Duplicate content paragraphs detected'
        : 'No duplicate body paragraphs detected',
    summary:
      duplicates.length > 0
        ? `Found ${duplicates.length} duplicated paragraph block(s) inside main content.`
        : 'All substantial body paragraphs (>=14 words) are unique.',
    evidence:
      duplicates.length > 0
        ? duplicates.slice(0, 4).map((d) => `Duplicate: "${d}"`)
        : ['Zero duplicate paragraphs found after excluding navigation/footer boilerplate.'],
    recommendation:
      duplicates.length > 0
        ? 'Remove or consolidate repeated text blocks to improve signal density.'
        : 'Keep page sections distinct without copy-pasted boilerplate.',
    docRef: 'Content Redundancy Check',
  });

  // Rule 8 (Split 1/3): Images ALT & <figcaption>
  const contentImages = Array.from(mainContainer.querySelectorAll('img')).filter(
    (img) =>
      !isBoilerplateElement(img) &&
      img.getAttribute('role') !== 'presentation' &&
      img.getAttribute('aria-hidden') !== 'true',
  );
  const informativeImages = contentImages.filter((img) => img.getAttribute('alt') !== '');
  const imagesWithAlt = informativeImages.filter(
    (img) => normalizeWhitespace(img.getAttribute('alt') || '').length > 0,
  );
  const missingAltImages = informativeImages.filter(
    (img) => normalizeWhitespace(img.getAttribute('alt') || '').length === 0,
  );
  const figcaptions = Array.from(mainContainer.querySelectorAll('figcaption')).filter(
    (f) => !isBoilerplateElement(f) && normalizeWhitespace(f.textContent || '').length > 0,
  );
  const altCoveragePct =
    informativeImages.length > 0
      ? Math.round((imagesWithAlt.length / informativeImages.length) * 100)
      : 100;

  if (informativeImages.length === 0) {
    rules.push({
      id: 'STRUCT_IMAGES_ALT',
      category: 'structure',
      status: 'not_applicable',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'informational',
      severity: 'low',
      impact: 'low',
      effort: 'low',
      owner: 'content',
      weight: 8,
      title: 'No informational content images detected',
      summary: 'No non-decorative content images were found inside main content.',
      evidence: [`Total <img> in main: ${contentImages.length} (decorative alt="": ${contentImages.length - informativeImages.length})`],
      recommendation: 'When adding charts or product photos, include descriptive alt text and <figcaption> context.',
      docRef: 'WCAG 1.1.1 Non-text Content',
    });
  } else {
    rules.push({
      id: 'STRUCT_IMAGES_ALT',
      category: 'structure',
      status: altCoveragePct >= 90 ? 'pass' : altCoveragePct >= 65 ? 'warn' : 'fail',
      kind: 'deterministic',
      confidence: 'high',
      findingType: altCoveragePct >= 90 ? 'informational' : 'technical_issue',
      severity: altCoveragePct < 65 ? 'medium' : 'low',
      impact: 'medium',
      effort: 'low',
      owner: 'content',
      weight: 8,
      title:
        altCoveragePct >= 90
          ? 'Strong image ALT text coverage'
          : 'Informational images missing ALT descriptions',
      summary: `${imagesWithAlt.length}/${informativeImages.length} (${altCoveragePct}%) content images have non-empty alt attributes. Captions (<figcaption>): ${figcaptions.length}.`,
      evidence: [
        `ALT coverage: ${altCoveragePct}% (${imagesWithAlt.length}/${informativeImages.length})`,
        `Decorative images (alt=""): ${contentImages.length - informativeImages.length}`,
        `<figcaption> elements: ${figcaptions.length}`,
      ],
      recommendation:
        altCoveragePct >= 90
          ? 'Use <figure>/<figcaption> to provide textual context for diagrams and data visualizations.'
          : 'Add descriptive alt attributes to informational images (or mark purely decorative images with alt="").',
      selector: missingAltImages[0] ? buildSelector(missingAltImages[0]) : undefined,
      docRef: 'WCAG 1.1.1 Non-text Content',
    });
  }

  // Rule 9 (Split 2/3): Semantic Tables
  const tables = Array.from(mainContainer.querySelectorAll('table')).filter(
    (t) => !isBoilerplateElement(t),
  );
  const tablesWithoutHeaders = tables.filter((t) => t.querySelectorAll('th').length === 0);
  const tablesWithCaption = tables.filter((t) => Boolean(t.querySelector('caption')));

  if (tables.length === 0) {
    rules.push({
      id: 'STRUCT_TABLES_SEMANTIC',
      category: 'structure',
      status: 'not_applicable',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'informational',
      severity: 'low',
      impact: 'low',
      effort: 'low',
      owner: 'dev',
      weight: 5,
      title: 'No HTML data tables on this page',
      summary: 'No <table> elements were found in main content.',
      evidence: ['Tables in main content: 0'],
      recommendation: 'When presenting specs, pricing tiers, or comparisons, use semantic <table> elements with <thead>/<th>.',
      docRef: 'HTML Semantic Tables',
    });
  } else {
    rules.push({
      id: 'STRUCT_TABLES_SEMANTIC',
      category: 'structure',
      status: tablesWithoutHeaders.length === 0 ? 'pass' : 'warn',
      kind: 'deterministic',
      confidence: 'high',
      findingType: tablesWithoutHeaders.length === 0 ? 'informational' : 'technical_issue',
      severity: tablesWithoutHeaders.length > 0 ? 'medium' : 'low',
      impact: 'medium',
      effort: 'low',
      owner: 'dev',
      weight: 5,
      title:
        tablesWithoutHeaders.length === 0
          ? 'Semantic HTML tables with headers'
          : 'Data tables missing <th> header cells',
      summary: `${tables.length - tablesWithoutHeaders.length}/${tables.length} table(s) define <th> headers (${tablesWithCaption.length} include <caption>).`,
      evidence: [
        `Total tables: ${tables.length}`,
        `Missing <th>: ${tablesWithoutHeaders.length}`,
        `With <caption>: ${tablesWithCaption.length}`,
      ],
      recommendation:
        tablesWithoutHeaders.length === 0
          ? 'Consider adding <caption> or a preceding heading to clarify table scope.'
          : 'Use <thead> and <th> scope="col|row" cells so parsers can map values to column headers accurately.',
      selector: tablesWithoutHeaders[0] ? buildSelector(tablesWithoutHeaders[0]) : buildSelector(tables[0]),
      docRef: 'WCAG 1.3.1 / HTML Tables',
    });
  }

  // Rule 10 (Split 3/3): Semantic Lists
  const lists = Array.from(mainContainer.querySelectorAll('ul, ol, dl')).filter(
    (l) => !isBoilerplateElement(l),
  );
  rules.push({
    id: 'STRUCT_LISTS_SEMANTIC',
    category: 'structure',
    status: lists.length > 0 ? 'pass' : 'not_applicable',
    kind: 'deterministic',
    confidence: 'high',
    findingType: 'informational',
    severity: 'low',
    impact: 'low',
    effort: 'low',
    owner: 'content',
    weight: 5,
    title: lists.length > 0 ? 'Semantic HTML lists present' : 'No semantic HTML lists in main content',
    summary:
      lists.length > 0
        ? `Detected ${lists.length} semantic list(s) (<ul>/<ol>/<dl>) for structured enumeration.`
        : 'No <ul>, <ol>, or <dl> lists detected inside main content.',
    evidence: [`Semantic lists in main: ${lists.length}`],
    recommendation: 'Use native <ul>, <ol>, and <dl> elements instead of CSS-styled <div> blocks for enumerations and steps.',
    selector: lists[0] ? buildSelector(lists[0]) : undefined,
    docRef: 'HTML5 Semantic Lists',
  });

  // Rule 11: Lightweight Multimedia Accessibility (<video>, <audio>, media <iframe>)
  const mediaEls = Array.from(mainContainer.querySelectorAll('video, audio')).filter(
    (m) => !isBoilerplateElement(m),
  );
  const mediaIframes = Array.from(mainContainer.querySelectorAll('iframe')).filter((f) => {
    if (isBoilerplateElement(f)) return false;
    const src = (f.getAttribute('src') || '').toLowerCase();
    return /(youtube|youtu\.be|vimeo|dailymotion|spotify|soundcloud|wistia|loom)/i.test(src);
  });
  const totalMedia = mediaEls.length + mediaIframes.length;

  if (totalMedia === 0) {
    rules.push({
      id: 'STRUCT_MULTIMEDIA_ACCESS',
      category: 'structure',
      status: 'not_applicable',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'informational',
      severity: 'low',
      impact: 'low',
      effort: 'low',
      owner: 'content',
      weight: 4,
      title: 'No embedded video/audio media detected',
      summary: 'No <video>, <audio>, or embedded video player iframes were found in main content.',
      evidence: ['Video/audio elements: 0'],
      recommendation: 'If you embed video or audio, add <track kind="captions"> / transcripts and descriptive iframe titles.',
      docRef: 'WCAG 1.2 Time-based Media',
    });
  } else {
    const mediaWithoutTracks = mediaEls.filter(
      (m) => m.querySelectorAll('track[kind="captions"], track[kind="subtitles"]').length === 0,
    );
    const untitledIframes = mediaIframes.filter(
      (f) => normalizeWhitespace(f.getAttribute('title') || '').length === 0,
    );
    const issuesCount = mediaWithoutTracks.length + untitledIframes.length;

    rules.push({
      id: 'STRUCT_MULTIMEDIA_ACCESS',
      category: 'structure',
      status: issuesCount === 0 ? 'pass' : 'warn',
      kind: 'deterministic',
      confidence: 'high',
      findingType: issuesCount === 0 ? 'informational' : 'opportunity',
      severity: 'low',
      impact: 'medium',
      effort: 'medium',
      owner: 'content',
      weight: 4,
      title:
        issuesCount === 0
          ? 'Embedded media includes captions or descriptive titles'
          : 'Embedded video/audio missing captions or iframe titles',
      summary: `Found ${mediaEls.length} <video>/<audio> (${mediaWithoutTracks.length} without caption <track>) and ${mediaIframes.length} media iframe(s) (${untitledIframes.length} without title).`,
      evidence: [
        `<video>/<audio> without captions track: ${mediaWithoutTracks.length}/${mediaEls.length}`,
        `Media <iframe> without title: ${untitledIframes.length}/${mediaIframes.length}`,
      ],
      recommendation:
        'Provide <track kind="captions"> or visible text transcripts for video/audio, and set descriptive title attributes on media iframes.',
      selector: mediaWithoutTracks[0]
        ? buildSelector(mediaWithoutTracks[0])
        : untitledIframes[0]
          ? buildSelector(untitledIframes[0])
          : undefined,
      docRef: 'WCAG 1.2 / Multimedia Text Alternatives',
    });
  }

  // Link metrics for extractability summary
  const allLinks = Array.from(mainContainer.querySelectorAll('a[href]')).filter(
    (a) => !isBoilerplateElement(a),
  );
  const genericLinkSet = new Set(dict.genericLinkTexts.map((g) => normalizeCompare(g)));
  const descriptiveLinks = allLinks.filter((a) => {
    const label = normalizeCompare(a.textContent || a.getAttribute('aria-label') || '');
    return label.length >= 3 && !genericLinkSet.has(label);
  });
  const descriptiveLinkPct =
    allLinks.length > 0 ? Math.round((descriptiveLinks.length / allLinks.length) * 100) : 100;

  return {
    rules,
    extractability: {
      headings,
      chunks,
      metrics: {
        totalWords,
        mainWords,
        textToHtmlRatio,
        semanticCoveragePct,
        avgParagraphWords,
        maxParagraphWords,
        duplicateBlockCount: duplicates.length,
        imageCount: informativeImages.length,
        altCoveragePct,
        figcaptionCount: figcaptions.length,
        linkCount: allLinks.length,
        descriptiveLinkPct,
        tableCount: tables.length,
        listCount: lists.length,
        videoAudioCount: totalMedia,
      },
    },
  };
}
