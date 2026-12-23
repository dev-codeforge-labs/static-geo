import { getDictionary } from '../dictionaries';
import type {
  AuditInput,
  ConsistencyRow,
  EntitiesReport,
  JsonLdSummary,
  PageProfile,
  RuleResult,
  SupportedLanguage,
} from '../types';
import {
  buildSelector,
  extractIsoDate,
  extractMainCleanText,
  extractYears,
  normalizeCompare,
  normalizeWhitespace,
  parseLanguageTag,
  safeUrl,
  tokenSimilarity,
  truncate,
} from '../utils';

const SCHEMA_REQUIRED_FIELDS: Record<string, string[]> = {
  Article: ['headline', 'author'],
  NewsArticle: ['headline', 'author', 'datePublished'],
  BlogPosting: ['headline', 'author'],
  Organization: ['name', 'url'],
  Person: ['name'],
  Product: ['name', 'offers'],
  FAQPage: ['mainEntity'],
  Event: ['name', 'startDate', 'location'],
  Recipe: ['name', 'recipeIngredient', 'recipeInstructions'],
  Service: ['name', 'provider'],
  SoftwareApplication: ['name'],
  WebPage: ['name'],
};

const SCHEMA_RECOMMENDED_FIELDS: Record<string, string[]> = {
  Article: ['datePublished', 'dateModified', 'image', 'publisher'],
  NewsArticle: ['dateModified', 'image', 'publisher'],
  BlogPosting: ['datePublished', 'dateModified', 'image', 'publisher'],
  Organization: ['logo', 'sameAs'],
  Person: ['url', 'sameAs', 'jobTitle'],
  Product: ['image', 'description', 'brand', 'sku'],
  FAQPage: [],
  Event: ['description', 'organizer'],
  Recipe: ['totalTime', 'image'],
  Service: ['description', 'areaServed'],
  SoftwareApplication: ['applicationCategory', 'operatingSystem'],
  WebPage: ['url', 'inLanguage'],
};

const AUTHORITY_DOMAINS = [
  'wikidata.org',
  'wikipedia.org',
  'linkedin.com',
  'github.com',
  'crunchbase.com',
  'x.com',
  'twitter.com',
  'youtube.com',
  'orcid.org',
  'scholar.google.com',
  'instagram.com',
  'facebook.com',
];

const RELATION_FIELDS = [
  'author',
  'publisher',
  'brand',
  'offers',
  'provider',
  'organizer',
  'creator',
  'isPartOf',
  'mainEntity',
  'mainEntityOfPage',
  'breadcrumb',
  'worksFor',
];

function flattenJsonLdNodes(data: unknown): Record<string, unknown>[] {
  const nodes: Record<string, unknown>[] = [];
  const visit = (item: unknown) => {
    if (!item || typeof item !== 'object') return;
    if (Array.isArray(item)) {
      item.forEach(visit);
      return;
    }
    const obj = item as Record<string, unknown>;
    if (Array.isArray(obj['@graph'])) {
      obj['@graph'].forEach(visit);
    }
    if (obj['@type']) {
      nodes.push(obj);
    }
    for (const [k, v] of Object.entries(obj)) {
      if (k === '@graph') continue;
      if (v && typeof v === 'object') {
        if (Array.isArray(v)) {
          v.forEach((child) => {
            if (child && typeof child === 'object' && '@type' in (child as Record<string, unknown>)) {
              nodes.push(child as Record<string, unknown>);
            }
          });
        } else if ('@type' in (v as Record<string, unknown>)) {
          nodes.push(v as Record<string, unknown>);
        }
      }
    }
  };
  visit(data);
  return nodes;
}

function getTypes(node: Record<string, unknown>): string[] {
  const raw = node['@type'];
  if (typeof raw === 'string') return [raw.replace(/^https?:\/\/schema\.org\//i, '')];
  if (Array.isArray(raw)) {
    return raw
      .filter((t): t is string => typeof t === 'string')
      .map((t) => t.replace(/^https?:\/\/schema\.org\//i, ''));
  }
  return [];
}

function getStringField(node: Record<string, unknown>, field: string): string | undefined {
  const val = node[field];
  if (typeof val === 'string') return normalizeWhitespace(val);
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    const nested = (val as Record<string, unknown>).name;
    if (typeof nested === 'string') return normalizeWhitespace(nested);
  }
  return undefined;
}

function isEmptyFieldValue(val: unknown): boolean {
  if (val === undefined || val === null) return true;
  if (typeof val === 'string' && normalizeWhitespace(val) === '') return true;
  if (Array.isArray(val) && val.length === 0) return true;
  return false;
}

function getSameAs(node: Record<string, unknown>): string[] {
  const val = node.sameAs;
  if (typeof val === 'string') return [val.trim()];
  if (Array.isArray(val)) {
    return val.filter((x): x is string => typeof x === 'string').map((x) => x.trim());
  }
  return [];
}

export function analyzeEntitiesModule(
  input: AuditInput,
  lang: SupportedLanguage,
  profile: PageProfile,
): {
  rules: RuleResult[];
  entities: EntitiesReport;
} {
  const { doc, url } = input;
  const dict = getDictionary(lang);
  const rules: RuleResult[] = [];
  const parsedUrl = safeUrl(url, 'https://example.com');

  const ldScripts = Array.from(doc.querySelectorAll('script[type="application/ld+json" i]'));
  const jsonLdBlocks: JsonLdSummary[] = [];
  const allNodes: Record<string, unknown>[] = [];
  const detectedTypeSet = new Set<string>();
  const sameAsSet = new Set<string>();
  const idSet = new Set<string>();
  let invalidJsonCount = 0;

  ldScripts.forEach((script, idx) => {
    const rawText = script.textContent?.trim() || '';
    try {
      const parsed = JSON.parse(rawText);
      const nodes = flattenJsonLdNodes(parsed);
      allNodes.push(...nodes);

      const blockTypes = new Set<string>();
      const blockSameAs: string[] = [];
      const missingReq = new Set<string>();
      const missingRec = new Set<string>();
      let firstId: string | undefined;
      let firstName: string | undefined;

      for (const node of nodes) {
        const types = getTypes(node);
        types.forEach((t) => {
          blockTypes.add(t);
          detectedTypeSet.add(t);
        });
        if (typeof node['@id'] === 'string' && node['@id'].trim()) {
          idSet.add(node['@id'].trim());
          if (!firstId) firstId = node['@id'].trim();
        }
        const name = getStringField(node, 'name') || getStringField(node, 'headline');
        if (name && !firstName) firstName = name;

        for (const s of getSameAs(node)) {
          if (s) {
            sameAsSet.add(s);
            blockSameAs.push(s);
          }
        }

        for (const t of types) {
          const reqFields = SCHEMA_REQUIRED_FIELDS[t] || [];
          for (const f of reqFields) {
            if (isEmptyFieldValue(node[f])) missingReq.add(`${t}.${f}`);
          }
          const recFields = SCHEMA_RECOMMENDED_FIELDS[t] || [];
          for (const f of recFields) {
            if (isEmptyFieldValue(node[f])) missingRec.add(`${t}.${f}`);
          }
        }
      }

      jsonLdBlocks.push({
        index: idx + 1,
        types: Array.from(blockTypes),
        id: firstId,
        name: firstName,
        validJson: true,
        sameAs: blockSameAs,
        missingRequiredFields: Array.from(missingReq),
        missingRecommendedFields: Array.from(missingRec),
      });
    } catch (err) {
      invalidJsonCount++;
      jsonLdBlocks.push({
        index: idx + 1,
        types: [],
        validJson: false,
        sameAs: [],
        missingRequiredFields: [],
        missingRecommendedFields: [],
        rawError: err instanceof Error ? err.message : 'Invalid JSON syntax',
      });
    }
  });

  const detectedTypes = Array.from(detectedTypeSet);
  const sameAsLinks = Array.from(sameAsSet);
  const hasBreadcrumbSchema = detectedTypes.includes('BreadcrumbList');
  const hasVisibleBreadcrumb = Boolean(
    doc.querySelector('nav[aria-label*="breadcrumb" i], [class*="breadcrumb" i], ol.breadcrumb'),
  );

  // Count entity relationships (@id references or nested typed entities)
  const linkedRelations: string[] = [];
  for (const node of allNodes) {
    const srcType = getTypes(node)[0] || 'Entity';
    for (const rel of RELATION_FIELDS) {
      const val = node[rel];
      if (!val || typeof val !== 'object') continue;
      const targets = Array.isArray(val) ? val : [val];
      for (const target of targets) {
        if (!target || typeof target !== 'object') continue;
        const obj = target as Record<string, unknown>;
        if (typeof obj['@id'] === 'string' && idSet.has(obj['@id'])) {
          linkedRelations.push(`${srcType}.${rel} -> @id(${obj['@id']})`);
        } else if (obj['@type']) {
          linkedRelations.push(`${srcType}.${rel} -> ${getTypes(obj)[0]}`);
        }
      }
    }
  }
  const uniqueRelations = Array.from(new Set(linkedRelations));

  // Rule 1: JSON-LD presence & validity
  if (ldScripts.length === 0) {
    rules.push({
      id: 'ENT_JSONLD_PRESENCE',
      category: 'entities',
      status: 'fail',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'technical_issue',
      severity: 'high',
      impact: 'high',
      effort: 'medium',
      owner: 'dev',
      weight: 20,
      title: 'No JSON-LD structured data found',
      summary: 'The page exposes zero <script type="application/ld+json"> blocks to disambiguate entities.',
      evidence: ['0 JSON-LD blocks detected in DOM.'],
      recommendation:
        'Add valid Schema.org JSON-LD matching the page profile (e.g., Article, Organization, Product, BreadcrumbList) with stable @id URIs.',
      selector: 'head',
      docRef: 'Schema.org / JSON-LD 1.1',
    });
  } else if (invalidJsonCount > 0) {
    rules.push({
      id: 'ENT_JSONLD_PRESENCE',
      category: 'entities',
      status: 'fail',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'technical_issue',
      severity: 'high',
      impact: 'high',
      effort: 'low',
      owner: 'dev',
      weight: 20,
      title: 'Invalid JSON-LD syntax detected',
      summary: `${invalidJsonCount} of ${ldScripts.length} JSON-LD block(s) failed JSON parsing.`,
      evidence: jsonLdBlocks
        .filter((b) => !b.validJson)
        .map((b) => `Block #${b.index}: ${b.rawError}`),
      recommendation: 'Fix JSON syntax errors (trailing commas, unescaped quotes) in JSON-LD script blocks.',
      selector: 'script[type="application/ld+json"]',
      docRef: 'Schema.org / JSON-LD 1.1',
    });
  } else {
    rules.push({
      id: 'ENT_JSONLD_PRESENCE',
      category: 'entities',
      status: 'pass',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'informational',
      severity: 'low',
      impact: 'high',
      effort: 'low',
      owner: 'dev',
      weight: 20,
      title: 'Valid JSON-LD structured data detected',
      summary: `Found ${ldScripts.length} valid JSON-LD block(s) defining ${allNodes.length} entity node(s) across ${detectedTypes.length} Schema type(s).`,
      evidence: [
        `Types: ${detectedTypes.join(', ') || '(none)'}`,
        `Entity nodes: ${allNodes.length} | @id anchors: ${idSet.size}`,
      ],
      recommendation: 'Keep JSON-LD synchronized with visible page facts.',
      selector: 'script[type="application/ld+json"]',
      docRef: 'Schema.org / JSON-LD 1.1',
    });
  }

  // Rule 2: Entity Graph & Relationships (@id linking + BreadcrumbList)
  if (allNodes.length === 0) {
    rules.push({
      id: 'ENT_ENTITY_GRAPH',
      category: 'entities',
      status: 'not_applicable',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'informational',
      severity: 'low',
      impact: 'medium',
      effort: 'medium',
      owner: 'dev',
      weight: 12,
      title: 'No structured entity graph to evaluate',
      summary: 'Add JSON-LD entities first to establish cross-entity @id relationships.',
      evidence: ['Entity nodes: 0'],
      recommendation: 'Connect WebPage, Organization, Article/Product, and BreadcrumbList via shared @id URIs.',
      docRef: 'JSON-LD @graph & Entity Linking',
    });
  } else if (uniqueRelations.length === 0 && allNodes.length >= 2) {
    rules.push({
      id: 'ENT_ENTITY_GRAPH',
      category: 'entities',
      status: 'warn',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'opportunity',
      severity: 'low',
      impact: 'medium',
      effort: 'low',
      owner: 'dev',
      weight: 12,
      title: 'Disconnected Schema.org entities (no explicit graph links)',
      summary: `Found ${allNodes.length} entity node(s), but none reference each other via @id or nested relationship properties.`,
      evidence: [
        `Entity nodes: ${allNodes.length} | Linked relations: 0`,
        `BreadcrumbList Schema: ${hasBreadcrumbSchema ? 'yes' : 'no'} (visible breadcrumb: ${hasVisibleBreadcrumb ? 'yes' : 'no'})`,
      ],
      recommendation:
        'Connect entities using @id references (e.g., Article.publisher -> #organization, Article.author -> #person, WebPage.breadcrumb -> #breadcrumb).',
      selector: 'script[type="application/ld+json"]',
      docRef: 'JSON-LD @graph & Entity Linking',
    });
  } else {
    const breadcrumbMissing = hasVisibleBreadcrumb && !hasBreadcrumbSchema;
    rules.push({
      id: 'ENT_ENTITY_GRAPH',
      category: 'entities',
      status: uniqueRelations.length > 0 && !breadcrumbMissing ? 'pass' : 'warn',
      kind: 'deterministic',
      confidence: 'high',
      findingType: uniqueRelations.length > 0 && !breadcrumbMissing ? 'informational' : 'opportunity',
      severity: 'low',
      impact: 'medium',
      effort: 'low',
      owner: 'dev',
      weight: 12,
      title:
        uniqueRelations.length > 0 && !breadcrumbMissing
          ? 'Connected Schema.org entity graph'
          : breadcrumbMissing
            ? 'Entity graph present, but BreadcrumbList Schema missing'
            : 'Single standalone entity without graph links',
      summary: `Detected ${uniqueRelations.length} explicit entity relationship(s) across ${allNodes.length} entity node(s).`,
      evidence: [
        ...uniqueRelations.slice(0, 5),
        `BreadcrumbList Schema: ${hasBreadcrumbSchema ? 'yes' : 'no'}`,
      ],
      recommendation: breadcrumbMissing
        ? 'Add BreadcrumbList JSON-LD mirroring the visible navigation breadcrumb hierarchy.'
        : 'Maintain explicit @id links between WebPage, Organization, Person, and primary page entities.',
      selector: 'script[type="application/ld+json"]',
      docRef: 'JSON-LD @graph & Entity Linking',
    });
  }

  // Rule 3: Tiered Schema completeness (Required vs Recommended)
  const allMissingRequired = Array.from(
    new Set(jsonLdBlocks.flatMap((b) => b.missingRequiredFields)),
  );
  const allMissingRecommended = Array.from(
    new Set(jsonLdBlocks.flatMap((b) => b.missingRecommendedFields)),
  );

  if (detectedTypes.length === 0) {
    rules.push({
      id: 'ENT_SCHEMA_COMPLETENESS',
      category: 'entities',
      status: 'not_applicable',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'informational',
      severity: 'low',
      impact: 'high',
      effort: 'medium',
      owner: 'seo',
      weight: 16,
      title: 'No Schema.org entity types to validate',
      summary: 'No Schema.org @type declarations were found to check required/recommended fields.',
      evidence: ['No @type declarations found.'],
      recommendation: 'Declare Organization plus page-specific entities (Article, Product, Service, or BreadcrumbList).',
      docRef: 'Schema.org Entity Properties',
    });
  } else if (allMissingRequired.length > 0) {
    rules.push({
      id: 'ENT_SCHEMA_COMPLETENESS',
      category: 'entities',
      status: 'fail',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'technical_issue',
      severity: 'high',
      impact: 'high',
      effort: 'low',
      owner: 'seo',
      weight: 16,
      title: 'Required Schema.org properties missing or empty',
      summary: `${allMissingRequired.length} core required field(s) and ${allMissingRecommended.length} recommended field(s) are missing.`,
      evidence: [
        ...allMissingRequired.slice(0, 5).map((f) => `[Required] Missing ${f}`),
        ...allMissingRecommended.slice(0, 3).map((f) => `[Recommended] Missing ${f}`),
      ],
      recommendation:
        'Populate all missing required properties first (e.g., Product.offers, Article.headline/author, Organization.name/url).',
      selector: 'script[type="application/ld+json"]',
      docRef: 'Schema.org Core Properties',
    });
  } else if (allMissingRecommended.length > 0) {
    rules.push({
      id: 'ENT_SCHEMA_COMPLETENESS',
      category: 'entities',
      status: 'warn',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'opportunity',
      severity: 'low',
      impact: 'medium',
      effort: 'low',
      owner: 'seo',
      weight: 16,
      title: 'Required Schema fields met; recommended properties optional',
      summary: `All required fields are populated; ${allMissingRecommended.length} recommended property/ies could strengthen entity richness.`,
      evidence: allMissingRecommended.slice(0, 6).map((f) => `[Recommended] ${f}`),
      recommendation:
        'Populate relevant recommended fields (such as dateModified, publisher, brand, or logo) where applicable.',
      selector: 'script[type="application/ld+json"]',
      docRef: 'Schema.org Recommended Properties',
    });
  } else {
    rules.push({
      id: 'ENT_SCHEMA_COMPLETENESS',
      category: 'entities',
      status: 'pass',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'informational',
      severity: 'low',
      impact: 'medium',
      effort: 'low',
      owner: 'seo',
      weight: 16,
      title: 'Required and recommended Schema.org fields populated',
      summary: `All checked required and recommended fields are populated for: ${detectedTypes.join(', ')}.`,
      evidence: [`Validated types: ${detectedTypes.join(', ')}`],
      recommendation: 'Keep structured attributes populated whenever templates change.',
      selector: 'script[type="application/ld+json"]',
      docRef: 'Schema.org Entity Properties',
    });
  }

  // Rule 4: Entity identity (@id & quality of sameAs authority links)
  const authoritySameAs = sameAsLinks.filter((link) => {
    const u = safeUrl(link, url);
    if (!u) return false;
    return AUTHORITY_DOMAINS.some((d) => u.hostname === d || u.hostname.endsWith('.' + d));
  });
  const knowledgeGraphSameAs = sameAsLinks.filter((link) =>
    /(wikidata\.org|wikipedia\.org|orcid\.org|crunchbase\.com)/i.test(link),
  );

  if (sameAsLinks.length === 0 && idSet.size === 0) {
    rules.push({
      id: 'ENT_AUTHORITY_SAMEAS',
      category: 'entities',
      status: 'warn',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'opportunity',
      severity: 'low',
      impact: 'medium',
      effort: 'low',
      owner: 'seo',
      weight: 10,
      title: 'No @id anchors or sameAs external authority links',
      summary: 'Structured entities lack stable @id URIs and external sameAs links for cross-source entity resolution.',
      evidence: ['0 @id identifiers', '0 sameAs links'],
      recommendation:
        'Add stable @id URIs and high-trust sameAs profiles (Wikidata, Wikipedia, LinkedIn, GitHub, official brand pages) rather than generic directories.',
      selector: 'script[type="application/ld+json"]',
      docRef: 'Entity Disambiguation / sameAs',
    });
  } else {
    const hasHighQualitySameAs = authoritySameAs.length > 0;
    rules.push({
      id: 'ENT_AUTHORITY_SAMEAS',
      category: 'entities',
      status: hasHighQualitySameAs ? 'pass' : 'warn',
      kind: 'deterministic',
      confidence: 'high',
      findingType: hasHighQualitySameAs ? 'informational' : 'opportunity',
      severity: 'low',
      impact: 'medium',
      effort: 'low',
      owner: 'seo',
      weight: 10,
      title: hasHighQualitySameAs
        ? 'Authoritative entity disambiguation links present'
        : 'Entity @id present, but no high-authority sameAs profiles',
      summary: `Found ${idSet.size} @id anchor(s) and ${authoritySameAs.length} recognized authority sameAs profile(s) (${knowledgeGraphSameAs.length} knowledge-graph link(s)).`,
      evidence: [
        ...Array.from(idSet).slice(0, 3).map((id) => `@id: ${id}`),
        ...authoritySameAs.slice(0, 4).map((s) => `Authority sameAs: ${s}`),
      ],
      recommendation: hasHighQualitySameAs
        ? 'Prefer a few authoritative, active profiles (Wikidata, official LinkedIn/GitHub) over large lists of low-value links.'
        : 'Link Organization/Person entities to authoritative external profiles via sameAs.',
      selector: 'script[type="application/ld+json"]',
      docRef: 'Entity Disambiguation / sameAs',
    });
  }

  // Visible authorship, dates & metadata consistency
  const titleText = normalizeWhitespace(doc.title || '');
  const h1Text = normalizeWhitespace(doc.querySelector('h1')?.textContent || '');
  const ogTitle = normalizeWhitespace(
    doc.querySelector('meta[property="og:title"]')?.getAttribute('content') || '',
  );
  const metaDesc = normalizeWhitespace(
    doc.querySelector('meta[name="description" i]')?.getAttribute('content') || '',
  );
  const ogDesc = normalizeWhitespace(
    doc.querySelector('meta[property="og:description"]')?.getAttribute('content') || '',
  );
  const htmlLang = normalizeWhitespace(doc.documentElement?.getAttribute('lang') || '');

  const schemaHeadline = allNodes
    .map((n) => getStringField(n, 'headline') || getStringField(n, 'name'))
    .find(Boolean);
  const schemaLang = allNodes.map((n) => getStringField(n, 'inLanguage')).find(Boolean);
  const schemaPublished = allNodes.map((n) => getStringField(n, 'datePublished')).find(Boolean);
  const schemaModified = allNodes.map((n) => getStringField(n, 'dateModified')).find(Boolean);
  const schemaOrgNode = allNodes.find((n) => getTypes(n).includes('Organization'));
  const schemaOrgUrl = schemaOrgNode ? getStringField(schemaOrgNode, 'url') : undefined;
  const schemaAuthor = allNodes.map((n) => getStringField(n, 'author')).find(Boolean);
  const hasPersonAuthorSchema = allNodes.some((n) => getTypes(n).includes('Person'));
  const hasPublisherSchema = allNodes.some((n) => Boolean(n.publisher)) || Boolean(schemaOrgNode);

  const authorEl = doc.querySelector(
    '[rel="author"], [itemprop="author"], .author, .byline, [class*="author" i]',
  );
  const metaAuthor = doc.querySelector('meta[name="author" i]')?.getAttribute('content') || '';
  const visibleAuthor = normalizeWhitespace(authorEl?.textContent || metaAuthor || '');

  const timeEls = Array.from(doc.querySelectorAll('time[datetime]'));
  const visibleDates = timeEls
    .map((t) => t.getAttribute('datetime') || t.textContent || '')
    .map((d) => extractIsoDate(d) || normalizeWhitespace(d))
    .filter(Boolean);
  const metaPub =
    doc.querySelector('meta[property="article:published_time"]')?.getAttribute('content') || '';
  const metaMod =
    doc.querySelector('meta[property="article:modified_time"]')?.getAttribute('content') || '';
  const visiblePublishedDate = extractIsoDate(metaPub) || visibleDates[0];
  const visibleModifiedDate = extractIsoDate(metaMod) || visibleDates[1] || visibleDates[0];

  // Build consistency matrix
  const consistencyMatrix: ConsistencyRow[] = [];
  const compareTexts = (
    field: string,
    sourceA: string,
    valueA: string,
    sourceB: string,
    valueB: string,
  ) => {
    if (!valueA || !valueB) {
      consistencyMatrix.push({
        field,
        sourceA,
        valueA: valueA || '—',
        sourceB,
        valueB: valueB || '—',
        status: 'missing',
      });
      return;
    }
    const sim = tokenSimilarity(valueA, valueB);
    const normA = normalizeCompare(valueA);
    const normB = normalizeCompare(valueB);
    const status =
      normA === normB || normA.includes(normB) || normB.includes(normA) || sim >= 0.6
        ? 'match'
        : sim >= 0.3
          ? 'partial'
          : 'mismatch';
    consistencyMatrix.push({
      field,
      sourceA,
      valueA: truncate(valueA, 80),
      sourceB,
      valueB: truncate(valueB, 80),
      status,
    });
  };

  compareTexts('Title vs H1', '<title>', titleText, '<h1>', h1Text);
  if (ogTitle) compareTexts('H1 vs OG Title', '<h1>', h1Text, 'og:title', ogTitle);
  if (schemaHeadline) {
    compareTexts('H1 vs Schema Headline', '<h1>', h1Text, 'JSON-LD headline/name', schemaHeadline);
  }
  compareTexts('Meta vs OG Description', 'meta description', metaDesc, 'og:description', ogDesc);

  if (htmlLang && schemaLang) {
    const matchLang = parseLanguageTag(htmlLang) === parseLanguageTag(schemaLang);
    consistencyMatrix.push({
      field: 'Language',
      sourceA: 'html[lang]',
      valueA: htmlLang,
      sourceB: 'JSON-LD inLanguage',
      valueB: schemaLang,
      status: matchLang ? 'match' : 'mismatch',
    });
  }

  if (schemaOrgUrl && parsedUrl) {
    const orgParsed = safeUrl(schemaOrgUrl, url);
    const hostA = parsedUrl.hostname.replace(/^www\./, '');
    const hostB = (orgParsed?.hostname || '').replace(/^www\./, '');
    consistencyMatrix.push({
      field: 'Organization Domain',
      sourceA: 'Current Host',
      valueA: hostA,
      sourceB: 'Organization.url',
      valueB: hostB || schemaOrgUrl,
      status:
        hostA && hostB && (hostA === hostB || hostA.endsWith('.' + hostB) || hostB.endsWith('.' + hostA))
          ? 'match'
          : 'mismatch',
    });
  }

  if (visiblePublishedDate && schemaPublished) {
    const dA = extractIsoDate(visiblePublishedDate) || visiblePublishedDate.slice(0, 10);
    const dB = extractIsoDate(schemaPublished) || schemaPublished.slice(0, 10);
    consistencyMatrix.push({
      field: 'Published Date',
      sourceA: 'Visible / Meta',
      valueA: dA,
      sourceB: 'JSON-LD datePublished',
      valueB: dB,
      status: dA === dB ? 'match' : 'mismatch',
    });
  }

  // Rule 5: Metadata & Schema consistency
  const mismatches = consistencyMatrix.filter((r) => r.status === 'mismatch');
  const missingMeta = !titleText || !metaDesc;

  if (mismatches.length > 0) {
    rules.push({
      id: 'ENT_METADATA_CONSISTENCY',
      category: 'entities',
      status: 'warn',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'technical_issue',
      severity: 'medium',
      impact: 'medium',
      effort: 'low',
      owner: 'seo',
      weight: 16,
      title: 'Metadata and structured data discrepancies',
      summary: `Detected ${mismatches.length} mismatch(es) between visible HTML, meta tags, and JSON-LD.`,
      evidence: mismatches.map(
        (m) => `${m.field}: "${m.valueA}" (${m.sourceA}) != "${m.valueB}" (${m.sourceB})`,
      ),
      recommendation:
        'Align <title>, <h1>, Open Graph tags, dates, language, and JSON-LD from a single source of truth.',
      selector: 'head',
      docRef: 'Cross-Signal Consistency',
    });
  } else if (missingMeta) {
    rules.push({
      id: 'ENT_METADATA_CONSISTENCY',
      category: 'entities',
      status: 'warn',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'technical_issue',
      severity: 'medium',
      impact: 'medium',
      effort: 'low',
      owner: 'seo',
      weight: 16,
      title: 'Missing core title or meta description',
      summary:
        (!titleText ? 'Missing <title>. ' : '') +
        (!metaDesc ? 'Missing <meta name="description">.' : ''),
      evidence: [`<title>: ${titleText || '(missing)'}`, `meta description: ${metaDesc || '(missing)'}`],
      recommendation: 'Add a concise <title> and factual <meta name="description"> aligned with the <h1>.',
      selector: 'head',
      docRef: 'HTML Metadata Standards',
    });
  } else {
    rules.push({
      id: 'ENT_METADATA_CONSISTENCY',
      category: 'entities',
      status: 'pass',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'informational',
      severity: 'low',
      impact: 'medium',
      effort: 'low',
      owner: 'seo',
      weight: 16,
      title: 'Consistent metadata and entity signals',
      summary: 'Visible titles, meta tags, and Schema properties are aligned with zero detected conflicts.',
      evidence: consistencyMatrix
        .filter((r) => r.status === 'match')
        .slice(0, 4)
        .map((r) => `${r.field}: matched (${r.sourceA} & ${r.sourceB})`),
      recommendation: 'Keep visible DOM copy and JSON-LD generated from a single source of truth.',
      selector: 'head',
      docRef: 'Cross-Signal Consistency',
    });
  }

  // Rule 6: Profile-aware Authorship & Organizational Attribution
  const mainText = extractMainCleanText(doc);
  const mainLinks = Array.from((doc.querySelector('main, article') || doc.body || doc).querySelectorAll('a[href]'));
  const externalCitations = mainLinks.filter((a) => {
    const u = safeUrl(a.getAttribute('href') || '', url);
    return u && parsedUrl && u.protocol.startsWith('http') && u.hostname !== parsedUrl.hostname;
  });
  const allLinks = Array.from(doc.querySelectorAll('a[href]'));
  const hasContactSignal = allLinks.some((a) => {
    const href = (a.getAttribute('href') || '').toLowerCase();
    const txt = normalizeCompare(a.textContent || '');
    return (
      href.startsWith('mailto:') ||
      href.startsWith('tel:') ||
      dict.contactKeywords.some((k) => txt.includes(normalizeCompare(k)))
    );
  });
  const hasAuthorSignal = Boolean(visibleAuthor || schemaAuthor);
  const isEditorialProfile = profile === 'article' || profile === 'docs';

  if (isEditorialProfile) {
    if (!hasAuthorSignal) {
      rules.push({
        id: 'ENT_AUTHORSHIP_TRUST',
        category: 'entities',
        status: 'warn',
        kind: 'heuristic',
        confidence: 'medium',
        findingType: 'opportunity',
        severity: 'medium',
        impact: 'high',
        effort: 'low',
        owner: 'content',
        weight: 14,
        title: 'Editorial page missing explicit author attribution',
        summary: `Profile "${profile}" has no visible author byline or JSON-LD author. Publisher/Org Schema: ${hasPublisherSchema ? 'yes' : 'no'}.`,
        evidence: [
          'Visible/Schema author: none',
          `Organization/Publisher Schema: ${hasPublisherSchema ? 'yes' : 'no'}`,
          `External citations in main: ${externalCitations.length}`,
        ],
        recommendation:
          'Add an explicit author/reviewer byline linked to a Person Schema entity and cite primary sources where applicable.',
        selector: buildSelector(doc.querySelector('article, main') || doc.body),
        docRef: 'Editorial Attribution Signals',
      });
    } else {
      rules.push({
        id: 'ENT_AUTHORSHIP_TRUST',
        category: 'entities',
        status: 'pass',
        kind: 'heuristic',
        confidence: 'medium',
        findingType: 'informational',
        severity: 'low',
        impact: 'high',
        effort: 'low',
        owner: 'content',
        weight: 14,
        title: 'Editorial authorship and publisher attribution present',
        summary: `Author: "${truncate(visibleAuthor || schemaAuthor || '', 50)}" (Person Schema: ${hasPersonAuthorSchema ? 'yes' : 'no'}). External links in main: ${externalCitations.length}.`,
        evidence: [
          ...(visibleAuthor ? [`Visible author: ${truncate(visibleAuthor, 60)}`] : []),
          ...(schemaAuthor ? [`Schema author: ${schemaAuthor}`] : []),
          `Publisher/Organization Schema: ${hasPublisherSchema ? 'yes' : 'no'}`,
          `External links in main content: ${externalCitations.length}`,
        ],
        recommendation: 'Link author names to dedicated bio pages with verifiable credentials and cite primary sources.',
        selector: authorEl ? buildSelector(authorEl) : undefined,
        docRef: 'Editorial Attribution Signals',
      });
    }
  } else {
    // Product, category, corporate, general -> evaluate corporate/publisher identity
    const hasCorpAttribution = hasPublisherSchema || hasContactSignal;
    rules.push({
      id: 'ENT_AUTHORSHIP_TRUST',
      category: 'entities',
      status: hasCorpAttribution ? 'pass' : 'warn',
      kind: 'heuristic',
      confidence: 'medium',
      findingType: hasCorpAttribution ? 'informational' : 'opportunity',
      severity: 'low',
      impact: 'medium',
      effort: 'low',
      owner: 'seo',
      weight: 14,
      title: hasCorpAttribution
        ? 'Corporate / publisher attribution signals present'
        : 'Weak corporate identity and contact attribution',
      summary: hasCorpAttribution
        ? `Profile "${profile}" exposes organizational attribution (Org Schema: ${hasPublisherSchema ? 'yes' : 'no'}, contact/about links: ${hasContactSignal ? 'yes' : 'no'}).`
        : `No Organization Schema or clear contact/about links found for "${profile}" page.`,
      evidence: [
        `Organization/Publisher Schema: ${hasPublisherSchema ? 'yes' : 'no'}`,
        `Contact/About links: ${hasContactSignal ? 'yes' : 'no'}`,
      ],
      recommendation: hasCorpAttribution
        ? 'Keep Organization Schema (name, url, logo, sameAs) and contact details consistent across templates.'
        : 'Add Organization JSON-LD and visible contact/company information to establish brand identity.',
      docRef: 'Organizational Attribution Signals',
    });
  }

  // Rule 7: Profile-aware Freshness & temporal signals
  const declaredDate = schemaModified || visibleModifiedDate || schemaPublished || visiblePublishedDate;
  const declaredYear = declaredDate ? Number(declaredDate.slice(0, 4)) : undefined;
  const bodyYears = extractYears(mainText);
  const maxBodyYear = bodyYears.length > 0 ? Math.max(...bodyYears) : undefined;
  const currentYear = new Date().getFullYear();
  const vagueTemporalFound = dict.temporalVagueTerms.filter((t) =>
    normalizeCompare(mainText).includes(normalizeCompare(t)),
  );

  if (!declaredDate) {
    const needsDate = profile === 'article' || profile === 'docs';
    rules.push({
      id: 'ENT_FRESHNESS_DATES',
      category: 'entities',
      status: needsDate ? 'warn' : 'not_applicable',
      kind: 'heuristic',
      confidence: 'medium',
      findingType: needsDate ? 'opportunity' : 'informational',
      severity: 'low',
      impact: needsDate ? 'medium' : 'low',
      effort: 'low',
      owner: 'content',
      weight: 12,
      title: needsDate
        ? 'No explicit publication or update date detected'
        : 'Publication date not required for this page profile',
      summary: needsDate
        ? 'No <time datetime>, article date meta, or JSON-LD datePublished/dateModified was found.' +
          (vagueTemporalFound.length > 0
            ? ` Uses relative terms (${vagueTemporalFound.slice(0, 2).join(', ')}) without a date anchor.`
            : '')
        : `Profile "${profile}" typically does not require explicit editorial publication timestamps.`,
      evidence: [
        'Visible <time datetime>: none',
        'Schema datePublished/dateModified: none',
        ...(vagueTemporalFound.length > 0 ? [`Relative terms: ${vagueTemporalFound.slice(0, 4).join(', ')}`] : []),
      ],
      recommendation:
        'For editorial articles and documentation, display explicit <time datetime="YYYY-MM-DD"> and matching JSON-LD datePublished/dateModified.',
      docRef: 'Content Freshness Signals',
    });
  } else if (declaredYear && maxBodyYear && declaredYear - maxBodyYear >= 3) {
    rules.push({
      id: 'ENT_FRESHNESS_DATES',
      category: 'entities',
      status: 'warn',
      kind: 'heuristic',
      confidence: 'low',
      findingType: 'opportunity',
      severity: 'low',
      impact: 'medium',
      effort: 'low',
      owner: 'content',
      weight: 12,
      title: 'Potential freshness gap between update date and body year references',
      summary: `Declared date is ${declaredDate}, while the latest year mentioned in the body text is ${maxBodyYear}.`,
      evidence: [`Declared date: ${declaredDate}`, `Latest year referenced in text: ${maxBodyYear}`],
      recommendation:
        'Review whether statistics, version numbers, or examples referenced in the text should be refreshed to match the declared date.',
      docRef: 'Content Freshness Signals',
    });
  } else if (declaredYear && currentYear - declaredYear >= 3) {
    rules.push({
      id: 'ENT_FRESHNESS_DATES',
      category: 'entities',
      status: 'warn',
      kind: 'heuristic',
      confidence: 'medium',
      findingType: 'opportunity',
      severity: 'low',
      impact: 'medium',
      effort: 'low',
      owner: 'content',
      weight: 12,
      title: 'Content date may be outdated',
      summary: `Most recent declared date is ${declaredDate} (${currentYear - declaredYear} years old).`,
      evidence: [`Declared date: ${declaredDate}`],
      recommendation: 'Verify factual accuracy and update dateModified if the content is reviewed and refreshed.',
      docRef: 'Content Freshness Signals',
    });
  } else {
    rules.push({
      id: 'ENT_FRESHNESS_DATES',
      category: 'entities',
      status: 'pass',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'informational',
      severity: 'low',
      impact: 'medium',
      effort: 'low',
      owner: 'content',
      weight: 12,
      title: 'Explicit freshness timestamps present',
      summary: `Declared date anchor found (${declaredDate}).`,
      evidence: [
        ...(visiblePublishedDate ? [`Visible published: ${visiblePublishedDate}`] : []),
        ...(schemaPublished ? [`Schema datePublished: ${schemaPublished}`] : []),
        ...(schemaModified ? [`Schema dateModified: ${schemaModified}`] : []),
      ],
      recommendation: 'Update both visible timestamps and JSON-LD dateModified when substantive edits occur.',
      docRef: 'Content Freshness Signals',
    });
  }

  return {
    rules,
    entities: {
      jsonLdBlocks,
      detectedTypes,
      entityCount: allNodes.length,
      linkedRelationsCount: uniqueRelations.length,
      hasBreadcrumbSchema,
      sameAsLinks,
      authoritySameAsCount: authoritySameAs.length,
      visibleAuthor: visibleAuthor || undefined,
      visiblePublishedDate,
      visibleModifiedDate,
      consistencyMatrix,
    },
  };
}
