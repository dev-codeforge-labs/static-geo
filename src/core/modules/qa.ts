import { getDictionary } from '../dictionaries';
import type {
  AuditInput,
  PageProfile,
  QaReport,
  QuestionAnswerBlock,
  RuleResult,
  SupportedLanguage,
} from '../types';
import {
  buildSelector,
  countWords,
  extractCleanText,
  extractMainCleanText,
  getMainContainer,
  isBoilerplateElement,
  normalizeCompare,
  normalizeWhitespace,
  truncate,
} from '../utils';

function isInterrogative(text: string, starters: string[]): boolean {
  const clean = normalizeWhitespace(text);
  if (!clean) return false;
  if (clean.endsWith('?') || clean.startsWith('¿')) return true;
  const norm = normalizeCompare(clean);
  return starters.some((s) => {
    const ns = normalizeCompare(s);
    return norm === ns || norm.startsWith(ns + ' ');
  });
}

function findImmediateAnswerText(headingEl: Element): string {
  const collected: string[] = [];
  let sibling = headingEl.nextElementSibling;
  let steps = 0;

  while (sibling && steps < 4) {
    const tag = sibling.tagName.toLowerCase();
    if (/^h[1-6]$/.test(tag)) break;
    if (tag === 'p' || tag === 'ul' || tag === 'ol' || tag === 'table' || tag === 'dl') {
      const txt = extractCleanText(sibling);
      if (txt) {
        collected.push(txt);
        if (countWords(collected.join(' ')) >= 25 || tag === 'ul' || tag === 'ol' || tag === 'table') {
          break;
        }
      }
    }
    sibling = sibling.nextElementSibling;
    steps++;
  }

  return normalizeWhitespace(collected.join(' '));
}

export function analyzeQaModule(
  input: AuditInput,
  lang: SupportedLanguage,
  detectedSchemaTypes: string[],
  profile: PageProfile,
): {
  rules: RuleResult[];
  qa: QaReport;
} {
  const { doc } = input;
  const dict = getDictionary(lang);
  const rules: RuleResult[] = [];
  const main = getMainContainer(doc);

  const questionBlocks: QuestionAnswerBlock[] = [];

  // 1. Interrogative headings (H2-H4) & concise lead-answer sections under H1/H2
  const headingEls = Array.from(main.querySelectorAll('h1, h2, h3, h4')).filter(
    (el) => !isBoilerplateElement(el),
  );
  let leadAnswerSections = 0;

  for (const el of headingEls) {
    const tag = el.tagName.toLowerCase();
    const qText = normalizeWhitespace(el.textContent || '');
    const answerText = findImmediateAnswerText(el);
    const answerWords = countWords(answerText);

    if ((tag === 'h1' || tag === 'h2') && answerWords >= 22 && answerWords <= 150) {
      leadAnswerSections++;
    }

    if (tag === 'h1') continue;
    if (!isInterrogative(qText, dict.interrogativeStarters)) continue;

    const hasDirectAnswer = answerWords >= 12;
    const status: QuestionAnswerBlock['status'] = !hasDirectAnswer
      ? 'missing'
      : answerWords >= 20 && answerWords <= 140
        ? 'good'
        : 'review';

    questionBlocks.push({
      question: qText,
      selector: buildSelector(el),
      source: 'heading',
      hasDirectAnswer,
      answerWordCount: answerWords,
      answerPreview: truncate(answerText || '(No direct answer block immediately following heading)', 150),
      status,
    });
  }

  // 2. Native <details><summary> FAQ blocks
  const detailsEls = Array.from(main.querySelectorAll('details')).filter(
    (el) => !isBoilerplateElement(el),
  );
  for (const details of detailsEls) {
    const summaryEl = details.querySelector('summary');
    const qText = normalizeWhitespace(summaryEl?.textContent || '');
    if (!qText) continue;
    const clone = details.cloneNode(true) as Element;
    clone.querySelector('summary')?.remove();
    const answerText = extractCleanText(clone);
    const answerWords = countWords(answerText);
    const hasDirectAnswer = answerWords >= 8;

    questionBlocks.push({
      question: qText,
      selector: buildSelector(details),
      source: 'details',
      hasDirectAnswer,
      answerWordCount: answerWords,
      answerPreview: truncate(answerText || '(Empty details body)', 150),
      status: !hasDirectAnswer ? 'missing' : answerWords <= 150 ? 'good' : 'review',
    });
  }

  // 3. FAQPage JSON-LD inspection
  let faqSchemaCount = 0;
  const ldScripts = Array.from(doc.querySelectorAll('script[type="application/ld+json" i]'));
  for (const script of ldScripts) {
    try {
      const parsed = JSON.parse(script.textContent || '{}');
      const items = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed['@graph'])
          ? parsed['@graph']
          : [parsed];
      for (const node of items) {
        if (!node || typeof node !== 'object') continue;
        const t = node['@type'];
        const isFaq = t === 'FAQPage' || (Array.isArray(t) && t.includes('FAQPage'));
        if (isFaq && Array.isArray(node.mainEntity)) {
          faqSchemaCount += node.mainEntity.length;
        }
      }
    } catch {
      // Handled in entities module
    }
  }

  // 4. Definitional patterns, acronym explanations (<abbr> & inline), comparison tables & lists
  const mainText = extractMainCleanText(doc);
  let definitionCount = 0;
  for (const regex of dict.definitionPatterns) {
    const globalRegex = new RegExp(
      regex.source,
      regex.flags.includes('g') ? regex.flags : regex.flags + 'g',
    );
    const matches = mainText.match(globalRegex);
    if (matches) definitionCount += matches.length;
  }

  const abbrEls = Array.from(main.querySelectorAll('abbr[title]')).filter(
    (el) => !isBoilerplateElement(el) && normalizeWhitespace(el.getAttribute('title') || '').length > 0,
  );
  const inlineAcronyms = mainText.match(/\b[A-Z]{2,6}\s*\([A-Z][a-zA-ZÀ-ÿ\s-]{4,50}\)|\([A-Z]{2,6}\)/g) || [];
  const acronymCount = abbrEls.length + inlineAcronyms.length;

  const comparisonTables = Array.from(main.querySelectorAll('table')).filter((t) => {
    if (isBoilerplateElement(t)) return false;
    const ths = t.querySelectorAll('th').length;
    const rows = t.querySelectorAll('tr').length;
    return ths >= 2 && rows >= 2;
  });
  const proceduralLists = Array.from(main.querySelectorAll('ol, ul, dl')).filter((l) => {
    if (isBoilerplateElement(l)) return false;
    return l.querySelectorAll(':scope > li, :scope > dt').length >= 3;
  });

  const nonQaProfile = profile === 'product' || profile === 'category' || profile === 'corporate';

  // Rule 1: Explicit Q&A heading structures (informational / conditional — never penalizes non-Q&A profiles)
  if (questionBlocks.length === 0) {
    rules.push({
      id: 'QA_QUESTION_HEADINGS',
      category: 'qa',
      status: nonQaProfile ? 'not_applicable' : 'warn',
      kind: 'heuristic',
      confidence: 'medium',
      findingType: 'informational',
      severity: 'low',
      impact: 'low',
      effort: 'low',
      owner: 'content',
      weight: 10,
      title: nonQaProfile
        ? 'Question headings optional for this page profile'
        : 'No explicit Question & Answer headings detected',
      summary: nonQaProfile
        ? `Profile "${profile}" does not require interrogative headings to be clear and citable.`
        : 'No interrogative headings (e.g., What/How/Why/?) or <details> Q&A blocks were found.',
      evidence: [`Scanned ${headingEls.length} headings and ${detailsEls.length} <details> elements (profile: ${profile}).`],
      recommendation: nonQaProfile
        ? 'Only add an FAQ section if recurring buyer/user questions genuinely clarify the offer.'
        : 'Consider framing key explanatory subheadings as concrete user questions where natural.',
      selector: buildSelector(main),
      docRef: 'Clarity & Answerability Pattern',
    });
  } else {
    rules.push({
      id: 'QA_QUESTION_HEADINGS',
      category: 'qa',
      status: 'pass',
      kind: 'heuristic',
      confidence: 'high',
      findingType: 'informational',
      severity: 'low',
      impact: 'medium',
      effort: 'low',
      owner: 'content',
      weight: 10,
      title: 'Explicit question structures detected',
      summary: `Detected ${questionBlocks.length} explicit question block(s) across headings and <details> elements.`,
      evidence: questionBlocks
        .slice(0, 5)
        .map((q) => `"${truncate(q.question, 65)}" (${q.answerWordCount}w answer)`),
      recommendation: 'Ensure each question reflects real user phrasing and leads directly into a factual answer.',
      selector: questionBlocks[0]?.selector,
      docRef: 'Clarity & Answerability Pattern',
    });
  }

  // Rule 2: Direct answer & self-contained lead blocks (works with OR without ? headings!)
  const goodAnswers = questionBlocks.filter((q) => q.status === 'good');
  const missingAnswers = questionBlocks.filter((q) => q.status === 'missing');

  if (questionBlocks.length > 0) {
    const strongQa = missingAnswers.length === 0 && goodAnswers.length >= Math.ceil(questionBlocks.length * 0.5);
    rules.push({
      id: 'QA_ANSWER_BLOCKS',
      category: 'qa',
      status: strongQa ? 'pass' : 'warn',
      kind: 'heuristic',
      confidence: 'medium',
      findingType: strongQa ? 'informational' : 'opportunity',
      severity: strongQa ? 'low' : 'medium',
      impact: 'high',
      effort: 'low',
      owner: 'content',
      weight: 36,
      title: strongQa
        ? 'Concise direct answer blocks present'
        : 'Some question headings lack concise immediate answers',
      summary: `${goodAnswers.length}/${questionBlocks.length} question block(s) have well-sized direct answers (20–140w); ${leadAnswerSections} section(s) open with concise factual lead blocks.`,
      evidence: questionBlocks
        .slice(0, 4)
        .map((q) => `"${truncate(q.question, 55)}" -> ${q.answerWordCount}w (${q.status})`),
      recommendation: strongQa
        ? 'Keep opening answer sentences concrete, neutral, and verifiable.'
        : 'Place a direct 30–120 word factual summary immediately beneath each question heading.',
      selector: (missingAnswers[0] || questionBlocks[0])?.selector,
      docRef: 'Direct Answer Block Structure',
    });
  } else if (leadAnswerSections >= 1) {
    rules.push({
      id: 'QA_ANSWER_BLOCKS',
      category: 'qa',
      status: 'pass',
      kind: 'heuristic',
      confidence: 'medium',
      findingType: 'informational',
      severity: 'low',
      impact: 'high',
      effort: 'low',
      owner: 'content',
      weight: 36,
      title: 'Self-contained lead summary blocks detected under headings',
      summary: `${leadAnswerSections} H1/H2 section(s) open immediately with concise, extractable lead blocks (22–150 words).`,
      evidence: [`Concise lead-answer sections under H1/H2: ${leadAnswerSections}`],
      recommendation: 'Keep opening paragraphs under major headings factual and standalone so engines can quote them cleanly.',
      selector: buildSelector(main),
      docRef: 'Self-Contained Lead Paragraphs',
    });
  } else {
    rules.push({
      id: 'QA_ANSWER_BLOCKS',
      category: 'qa',
      status: profile === 'category' ? 'not_applicable' : 'warn',
      kind: 'heuristic',
      confidence: 'medium',
      findingType: profile === 'category' ? 'informational' : 'opportunity',
      severity: 'low',
      impact: 'high',
      effort: 'medium',
      owner: 'content',
      weight: 36,
      title:
        profile === 'category'
          ? 'Direct prose answers optional on catalog/listing pages'
          : 'No concise direct-answer lead blocks detected under main headings',
      summary:
        profile === 'category'
          ? 'Category/listing pages organize items rather than long-form prose answers.'
          : 'Zero H1/H2 sections open with a concise 22–150 word direct answer or summary block.',
      evidence: ['Question-answer pairs: 0', 'Concise H1/H2 lead blocks (22–150w): 0'],
      recommendation:
        'Open major sections immediately with a concise 30–120 word factual summary before expanding into detail.',
      selector: buildSelector(main),
      docRef: 'Direct Answer Block Structure',
    });
  }

  // Rule 3: Conditional FAQ / FAQPage Schema alignment (not_applicable when neither exists)
  const hasVisibleFaqSection =
    detailsEls.length >= 2 ||
    headingEls.some((h) => {
      const norm = normalizeCompare(h.textContent || '');
      return dict.faqKeywords.some((k) => norm.includes(normalizeCompare(k)));
    });
  const hasFaqSchema = detectedSchemaTypes.includes('FAQPage') || faqSchemaCount > 0;

  if (hasVisibleFaqSection && !hasFaqSchema) {
    rules.push({
      id: 'QA_FAQ_SCHEMA_ALIGNMENT',
      category: 'qa',
      status: 'warn',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'opportunity',
      severity: 'medium',
      impact: 'medium',
      effort: 'low',
      owner: 'dev',
      weight: 22,
      title: 'Visible FAQ section without FAQPage Schema',
      summary: 'A visible FAQ section or accordion was detected, but no matching FAQPage JSON-LD schema is declared.',
      evidence: [`Visible Q&A items: ${questionBlocks.length}`, 'FAQPage JSON-LD items: 0'],
      recommendation: 'Add FAQPage JSON-LD mirroring the exact visible questions and answers.',
      selector: questionBlocks[0]?.selector,
      docRef: 'Schema.org FAQPage',
    });
  } else if (hasFaqSchema && questionBlocks.length === 0) {
    rules.push({
      id: 'QA_FAQ_SCHEMA_ALIGNMENT',
      category: 'qa',
      status: 'warn',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'technical_issue',
      severity: 'medium',
      impact: 'medium',
      effort: 'low',
      owner: 'seo',
      weight: 22,
      title: 'FAQPage Schema declared without matching visible Q&A',
      summary: `FAQPage JSON-LD declares ${faqSchemaCount} question(s), but no visible Q&A structure was matched in the DOM.`,
      evidence: [`FAQPage mainEntity count: ${faqSchemaCount}`, 'Visible Q&A blocks: 0'],
      recommendation: 'Ensure every question/answer declared in FAQPage JSON-LD is visibly rendered on the page.',
      selector: 'script[type="application/ld+json"]',
      docRef: 'Schema.org FAQPage',
    });
  } else if (hasFaqSchema) {
    rules.push({
      id: 'QA_FAQ_SCHEMA_ALIGNMENT',
      category: 'qa',
      status: 'pass',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'informational',
      severity: 'low',
      impact: 'medium',
      effort: 'low',
      owner: 'seo',
      weight: 22,
      title: 'Visible FAQ aligned with FAQPage Schema',
      summary: `Detected ${faqSchemaCount} FAQPage JSON-LD item(s) backed by visible Q&A elements.`,
      evidence: [`FAQPage JSON-LD items: ${faqSchemaCount}`, `Visible Q&A blocks: ${questionBlocks.length}`],
      recommendation: 'Keep FAQPage JSON-LD synchronized whenever FAQ copy is updated.',
      selector: 'script[type="application/ld+json"]',
      docRef: 'Schema.org FAQPage',
    });
  } else {
    rules.push({
      id: 'QA_FAQ_SCHEMA_ALIGNMENT',
      category: 'qa',
      status: 'not_applicable',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'informational',
      severity: 'low',
      impact: 'low',
      effort: 'low',
      owner: 'content',
      weight: 22,
      title: 'No FAQ section or FAQPage Schema present',
      summary: 'FAQ alignment check is skipped because this page does not include an FAQ block.',
      evidence: ['Visible FAQ section: no', 'FAQPage Schema: no'],
      recommendation: 'Only add FAQPage Schema if you publish a genuine visible FAQ section.',
      docRef: 'Schema.org FAQPage',
    });
  }

  // Rule 4: Definitions, acronym clarity, comparison tables & structured lists
  const structuredSignals =
    definitionCount + acronymCount + comparisonTables.length + proceduralLists.length;
  rules.push({
    id: 'QA_DEFINITIONS_FORMATTING',
    category: 'qa',
    status: structuredSignals >= 2 ? 'pass' : 'warn',
    kind: 'heuristic',
    confidence: 'medium',
    findingType: structuredSignals >= 2 ? 'informational' : 'opportunity',
    severity: 'low',
    impact: 'medium',
    effort: 'low',
    owner: 'content',
    weight: 32,
    title:
      structuredSignals >= 2
        ? 'Clear definitions, acronyms, tables, or structured lists detected'
        : 'Limited structured clarity formatting (definitions, specs, lists, tables)',
    summary: `Found ${definitionCount} definition(s), ${acronymCount} explained acronym(s)/<abbr>, ${comparisonTables.length} headed table(s), and ${proceduralLists.length} structured list(s).`,
    evidence: [
      `Definitional statements: ${definitionCount}`,
      `Explained acronyms / <abbr>: ${acronymCount}`,
      `Headed comparison/spec tables: ${comparisonTables.length}`,
      `Structured lists (>=3 items): ${proceduralLists.length}`,
    ],
    recommendation:
      structuredSignals >= 2
        ? 'Continue pairing technical terms/acronyms with clear definitions and presenting specs as tables or lists.'
        : 'Spell out key acronyms (<abbr title="..."> or inline), define core concepts concisely, and use headed tables or lists for specs and steps.',
    selector: comparisonTables[0] ? buildSelector(comparisonTables[0]) : undefined,
    docRef: 'Machine-Parseable Information Clarity',
  });

  return {
    rules,
    qa: {
      questionBlocks,
      leadAnswerSections,
      faqSchemaCount,
      definitionCount,
      acronymCount,
      comparisonTableCount: comparisonTables.length,
      proceduralListCount: proceduralLists.length,
    },
  };
}
