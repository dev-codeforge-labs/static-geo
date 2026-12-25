import type {
  AiBotPurpose,
  AiBotRuleStatus,
  AuditInput,
  NetworkReport,
  RuleResult,
} from '../types';
import {
  countWords,
  extractMainCleanText,
  normalizeWhitespace,
  safeUrl,
  stripHtmlToText,
} from '../utils';

interface KnownAiBot {
  userAgent: string;
  vendor: string;
  purpose: AiBotPurpose;
}

const KNOWN_AI_BOTS: KnownAiBot[] = [
  { userAgent: 'OAI-SearchBot', vendor: 'OpenAI', purpose: 'search' },
  { userAgent: 'ChatGPT-User', vendor: 'OpenAI', purpose: 'retrieval' },
  { userAgent: 'GPTBot', vendor: 'OpenAI', purpose: 'training' },
  { userAgent: 'PerplexityBot', vendor: 'Perplexity', purpose: 'search' },
  { userAgent: 'Perplexity-User', vendor: 'Perplexity', purpose: 'retrieval' },
  { userAgent: 'Claude-SearchBot', vendor: 'Anthropic', purpose: 'search' },
  { userAgent: 'Claude-User', vendor: 'Anthropic', purpose: 'retrieval' },
  { userAgent: 'ClaudeBot', vendor: 'Anthropic', purpose: 'training' },
  { userAgent: 'Googlebot', vendor: 'Google', purpose: 'search' },
  { userAgent: 'Google-Extended', vendor: 'Google', purpose: 'training' },
  { userAgent: 'Applebot-Extended', vendor: 'Apple', purpose: 'training' },
  { userAgent: 'CCBot', vendor: 'Common Crawl', purpose: 'training' },
];

interface RobotsGroup {
  agents: string[];
  rules: Array<{ type: 'allow' | 'disallow'; path: string }>;
}

export function parseRobotsTxt(content: string): {
  groups: RobotsGroup[];
  sitemaps: string[];
} {
  const lines = content.split(/\r?\n/);
  const groups: RobotsGroup[] = [];
  const sitemaps: string[] = [];
  let current: RobotsGroup | null = null;
  let sawRuleInGroup = false;

  for (const rawLine of lines) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const key = line.slice(0, colonIdx).trim().toLowerCase();
    const val = line.slice(colonIdx + 1).trim();

    if (key === 'sitemap' && val) {
      sitemaps.push(val);
    } else if (key === 'user-agent' && val) {
      if (!current || sawRuleInGroup) {
        current = { agents: [], rules: [] };
        groups.push(current);
        sawRuleInGroup = false;
      }
      current.agents.push(val.toLowerCase());
    } else if ((key === 'allow' || key === 'disallow') && current) {
      current.rules.push({ type: key, path: val });
      sawRuleInGroup = true;
    }
  }

  return { groups, sitemaps };
}

function evaluateBotPath(
  groups: RobotsGroup[],
  botName: string,
  pathname: string,
): { status: 'allowed' | 'disallowed' | 'unspecified'; matchedRule?: string } {
  const lowerBot = botName.toLowerCase();
  const specificGroups = groups.filter((g) => g.agents.includes(lowerBot));
  const targetGroups =
    specificGroups.length > 0 ? specificGroups : groups.filter((g) => g.agents.includes('*'));

  if (targetGroups.length === 0) {
    return { status: 'unspecified' };
  }

  let bestMatch: { type: 'allow' | 'disallow'; path: string; length: number } | null = null;
  for (const group of targetGroups) {
    for (const rule of group.rules) {
      if (rule.path === '') {
        if (rule.type === 'disallow' && !bestMatch) {
          bestMatch = { type: 'allow', path: '(empty Disallow)', length: 0 };
        }
        continue;
      }
      const escaped = rule.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
      const regex = new RegExp(`^${escaped}`);
      if (regex.test(pathname)) {
        const len = rule.path.length;
        if (
          !bestMatch ||
          len > bestMatch.length ||
          (len === bestMatch.length && rule.type === 'allow')
        ) {
          bestMatch = { type: rule.type, path: rule.path, length: len };
        }
      }
    }
  }

  if (!bestMatch) {
    return {
      status: 'allowed',
      matchedRule: specificGroups.length > 0 ? `${botName}: default allow` : '*: default allow',
    };
  }

  return {
    status: bestMatch.type === 'disallow' ? 'disallowed' : 'allowed',
    matchedRule: `${bestMatch.type === 'disallow' ? 'Disallow' : 'Allow'}: ${bestMatch.path}`,
  };
}

// Robots directives written as "name: value"; their values must never be read as directives.
const VALUED_ROBOTS_DIRECTIVES = new Set([
  'max-snippet',
  'max-image-preview',
  'max-video-preview',
  'unavailable_after',
]);

/**
 * Extracts the value-less directives (noindex, nosnippet...) from a robots meta content or an
 * X-Robots-Tag header. A "botname:" prefix scopes the directives that follow it; those scoped to
 * bots outside `KNOWN_AI_BOTS` search/retrieval agents do not affect citability and are ignored.
 */
export function parseRobotsDirectives(value: string): Set<string> {
  const directives = new Set<string>();
  let inScope = true;
  for (const part of value.toLowerCase().split(',')) {
    let token = part.trim();
    const prefixed = token.match(/^([\w-]+)\s*:\s*(.*)$/);
    if (prefixed) {
      const [, name, rest] = prefixed;
      if (VALUED_ROBOTS_DIRECTIVES.has(name)) continue;
      inScope = KNOWN_AI_BOTS.some(
        (b) => b.purpose !== 'training' && b.userAgent.toLowerCase() === name,
      );
      token = rest;
      if (/^[\w-]+\s*:/.test(token)) continue;
    }
    if (inScope) token.split(/\s+/).filter(Boolean).forEach((d) => directives.add(d));
  }
  return directives;
}

function parseHtmlDocument(html: string): Document | null {
  try {
    if (typeof DOMParser !== 'undefined') {
      return new DOMParser().parseFromString(html, 'text/html');
    }
  } catch {
    // ignore parser failures
  }
  return null;
}

export function analyzeAccessModule(input: AuditInput): {
  rules: RuleResult[];
  network: NetworkReport;
} {
  const { doc, url, network: net, domExtras } = input;
  const rules: RuleResult[] = [];
  const parsedUrl = safeUrl(url, 'https://example.com');
  const pathname = parsedUrl ? parsedUrl.pathname : '/';
  const headersRaw = net?.pageHeaders ?? {};
  const headersLower: Record<string, string> = {};
  for (const [k, v] of Object.entries(headersRaw)) {
    headersLower[k.toLowerCase()] = v;
  }

  // 1. Meta robots & X-Robots-Tag
  const metaRobotsEls = Array.from(
    doc.querySelectorAll('meta[name="robots" i], meta[name="googlebot" i]'),
  );
  const metaDirectives = metaRobotsEls
    .map((el) => `${el.getAttribute('name')}: ${el.getAttribute('content') || ''}`)
    .filter(Boolean);
  const xRobotsTag = headersLower['x-robots-tag'];
  const headersCaptured = net?.pageHeaders !== undefined;
  const robotsDirectives = new Set(
    [...metaRobotsEls.map((el) => el.getAttribute('content') || ''), xRobotsTag || ''].flatMap(
      (value) => Array.from(parseRobotsDirectives(value)),
    ),
  );
  const hasNoIndex = robotsDirectives.has('noindex') || robotsDirectives.has('none');
  const hasNoSnippet = ['nosnippet', 'noai', 'noimageai'].some((d) => robotsDirectives.has(d));

  if (hasNoIndex) {
    rules.push({
      id: 'ACCESS_META_ROBOTS',
      category: 'access',
      status: 'fail',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'technical_issue',
      severity: 'high',
      impact: 'high',
      effort: 'low',
      owner: 'seo',
      weight: 24,
      title: 'Page blocked from indexing (noindex)',
      summary: 'A noindex/none directive prevents search engines and AI retrievers from indexing this URL.',
      evidence: [...metaDirectives, ...(xRobotsTag ? [`X-Robots-Tag: ${xRobotsTag}`] : [])],
      recommendation:
        'Remove noindex/none from meta robots or X-Robots-Tag headers if this page should be cited by search and AI engines.',
      selector: 'head > meta[name="robots"]',
      docRef: 'RFC 9309 / Robots Meta Tag',
    });
  } else if (hasNoSnippet) {
    rules.push({
      id: 'ACCESS_META_ROBOTS',
      category: 'access',
      status: 'warn',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'technical_issue',
      severity: 'medium',
      impact: 'high',
      effort: 'low',
      owner: 'seo',
      weight: 24,
      title: 'Snippet or AI extraction restricted',
      summary: 'Directives such as nosnippet or noai limit text extraction for generative answers.',
      evidence: [...metaDirectives, ...(xRobotsTag ? [`X-Robots-Tag: ${xRobotsTag}`] : [])],
      recommendation:
        'Verify whether restricting snippets/AI usage is intentional for this URL; otherwise remove restrictive directives.',
      selector: 'head > meta[name="robots"]',
      docRef: 'Robots Meta Tag Specification',
    });
  } else {
    rules.push({
      id: 'ACCESS_META_ROBOTS',
      category: 'access',
      status: 'pass',
      kind: 'deterministic',
      confidence: headersCaptured ? 'high' : 'medium',
      findingType: 'informational',
      severity: 'low',
      impact: 'high',
      effort: 'low',
      owner: 'seo',
      weight: 24,
      title: 'Indexable meta robots configuration',
      summary: headersCaptured
        ? 'No blocking noindex or nosnippet directives were detected on this page.'
        : 'No blocking directives in the HTML meta tags; the X-Robots-Tag header was not checked.',
      evidence: [
        ...(metaDirectives.length > 0
          ? metaDirectives
          : ['No restrictive meta robots directives present (defaults to index, follow).']),
        !headersCaptured
          ? 'X-Robots-Tag: not verified (HTTP headers were not captured).'
          : `X-Robots-Tag: ${xRobotsTag || 'not present'}`,
      ],
      recommendation: 'Keep indexable directives consistent between HTML meta tags and HTTP headers.',
      selector: 'head',
      docRef: 'Robots Meta Tag Specification',
    });
  }

  // 2. Canonical link
  const canonicalEls = Array.from(doc.querySelectorAll('link[rel="canonical" i]'));
  const canonicalHref = canonicalEls[0]?.getAttribute('href')?.trim() || '';
  if (canonicalEls.length === 0 || !canonicalHref) {
    rules.push({
      id: 'ACCESS_CANONICAL',
      category: 'access',
      status: 'warn',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'opportunity',
      severity: 'medium',
      impact: 'medium',
      effort: 'low',
      owner: 'seo',
      weight: 12,
      title: 'Missing canonical URL',
      summary: 'No <link rel="canonical"> tag was found, increasing the risk of duplicate URL attribution.',
      evidence: ['Zero <link rel="canonical"> tags found in <head>.'],
      recommendation: 'Add a self-referencing absolute <link rel="canonical"> URL in <head>.',
      selector: 'head',
      docRef: 'RFC 6596 Canonical Link Relation',
    });
  } else if (canonicalEls.length > 1) {
    rules.push({
      id: 'ACCESS_CANONICAL',
      category: 'access',
      status: 'fail',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'technical_issue',
      severity: 'high',
      impact: 'medium',
      effort: 'low',
      owner: 'dev',
      weight: 12,
      title: 'Multiple canonical tags detected',
      summary: `Found ${canonicalEls.length} canonical link tags, which creates ambiguous canonical signals.`,
      evidence: canonicalEls.map((el) => el.getAttribute('href') || '(empty)'),
      recommendation: 'Output exactly one authoritative <link rel="canonical"> element per page.',
      selector: 'head > link[rel="canonical"]',
      docRef: 'RFC 6596',
    });
  } else {
    const resolvedCanonical = safeUrl(canonicalHref, url);
    const isAbsolute = /^https?:\/\//i.test(canonicalHref);
    const sameTarget =
      resolvedCanonical && parsedUrl
        ? resolvedCanonical.origin + resolvedCanonical.pathname.replace(/\/$/, '') ===
          parsedUrl.origin + parsedUrl.pathname.replace(/\/$/, '')
        : false;
    if (!isAbsolute) {
      rules.push({
        id: 'ACCESS_CANONICAL',
        category: 'access',
        status: 'warn',
        kind: 'deterministic',
        confidence: 'high',
        findingType: 'technical_issue',
        severity: 'low',
        impact: 'low',
        effort: 'low',
        owner: 'dev',
        weight: 12,
        title: 'Relative canonical URL',
        summary: 'Canonical link uses a relative path instead of an absolute URL.',
        evidence: [`href="${canonicalHref}"`],
        recommendation: 'Use a fully qualified absolute URL (including https:// and host) for rel="canonical".',
        selector: 'head > link[rel="canonical"]',
        docRef: 'RFC 6596',
      });
    } else if (!sameTarget) {
      rules.push({
        id: 'ACCESS_CANONICAL',
        category: 'access',
        status: 'warn',
        kind: 'deterministic',
        confidence: 'high',
        findingType: 'informational',
        severity: 'medium',
        impact: 'medium',
        effort: 'low',
        owner: 'seo',
        weight: 12,
        title: 'Canonical points to a different URL',
        summary: 'The canonical link points away from the current URL, so engines may consolidate citations elsewhere.',
        evidence: [`Current: ${url}`, `Canonical: ${canonicalHref}`],
        recommendation: 'Verify that pointing canonical to another URL is intentional for this page.',
        selector: 'head > link[rel="canonical"]',
        docRef: 'RFC 6596',
      });
    } else {
      rules.push({
        id: 'ACCESS_CANONICAL',
        category: 'access',
        status: 'pass',
        kind: 'deterministic',
        confidence: 'high',
        findingType: 'informational',
        severity: 'low',
        impact: 'medium',
        effort: 'low',
        owner: 'seo',
        weight: 12,
        title: 'Valid self-referencing canonical URL',
        summary: 'Canonical link is absolute and matches the current URL.',
        evidence: [`Canonical: ${canonicalHref}`],
        recommendation: 'Keep canonical URLs aligned with internal links and sitemaps.',
        selector: 'head > link[rel="canonical"]',
        docRef: 'RFC 6596',
      });
    }
  }

  // 3. robots.txt & AI crawlers matrix (explicitly separating Search, Live Retrieval, and Training)
  const robotsProbe = net?.robotsTxt;
  let aiBots: AiBotRuleStatus[] = KNOWN_AI_BOTS.map((b) => ({
    ...b,
    status: 'unspecified',
  }));
  let robotsSitemaps: string[] = [];

  if (!robotsProbe || robotsProbe.status === 'unverified') {
    rules.push({
      id: 'ACCESS_ROBOTS_TXT',
      category: 'access',
      status: 'unverified',
      kind: 'deterministic',
      confidence: 'low',
      findingType: 'informational',
      severity: 'medium',
      impact: 'high',
      effort: 'low',
      owner: 'dev',
      weight: 20,
      title: 'robots.txt could not be verified',
      summary:
        'Could not fetch /robots.txt (origin permission not granted, blocked by WAF/CORS, or offline).',
      evidence: [robotsProbe?.error || 'Enable origin network checks to verify /robots.txt.'],
      recommendation:
        'Grant optional host permission for this origin in StaticGEO or verify /robots.txt manually (note: CDN/WAF rules may still block external bots).',
      docRef: 'RFC 9309 robots.txt',
    });
  } else if (robotsProbe.status === 'missing') {
    rules.push({
      id: 'ACCESS_ROBOTS_TXT',
      category: 'access',
      status: 'warn',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'opportunity',
      severity: 'low',
      impact: 'medium',
      effort: 'low',
      owner: 'seo',
      weight: 20,
      title: 'No robots.txt file found',
      summary: 'No /robots.txt file was found on this origin (HTTP 404). Crawlers default to full access without explicit guidance.',
      evidence: [`URL: ${robotsProbe.url} (HTTP ${robotsProbe.httpStatus ?? '404'})`],
      recommendation:
        'Publish a /robots.txt file separating search/retrieval AI bots from training bots and referencing your XML sitemap.',
      docRef: 'RFC 9309 robots.txt',
    });
  } else {
    const parsed = parseRobotsTxt(robotsProbe.body || '');
    robotsSitemaps = parsed.sitemaps;
    aiBots = KNOWN_AI_BOTS.map((bot) => {
      const evalRes = evaluateBotPath(parsed.groups, bot.userAgent, pathname);
      return {
        ...bot,
        status: evalRes.status,
        matchedRule: evalRes.matchedRule,
      };
    });

    const blockedSearchOrRetrieval = aiBots.filter(
      (b) => (b.purpose === 'search' || b.purpose === 'retrieval') && b.status === 'disallowed',
    );
    const blockedTraining = aiBots.filter(
      (b) => b.purpose === 'training' && b.status === 'disallowed',
    );

    if (blockedSearchOrRetrieval.length > 0) {
      rules.push({
        id: 'ACCESS_ROBOTS_TXT',
        category: 'access',
        status: 'fail',
        kind: 'deterministic',
        confidence: 'high',
        findingType: 'technical_issue',
        severity: 'high',
        impact: 'high',
        effort: 'low',
        owner: 'seo',
        weight: 20,
        title: 'AI search or retrieval crawlers blocked in robots.txt',
        summary: `${blockedSearchOrRetrieval.length} AI search/live-retrieval bot(s) are disallowed for ${pathname}.`,
        evidence: blockedSearchOrRetrieval.map(
          (b) => `${b.userAgent} (${b.vendor}, ${b.purpose}): ${b.matchedRule}`,
        ),
        recommendation:
          'Allow search and live-retrieval bots (OAI-SearchBot, ChatGPT-User, PerplexityBot, Claude-SearchBot) while selectively controlling training-only crawlers (GPTBot, ClaudeBot, Google-Extended).',
        docRef: 'RFC 9309 / AI Crawler Policies',
      });
    } else {
      rules.push({
        id: 'ACCESS_ROBOTS_TXT',
        category: 'access',
        status: 'pass',
        kind: 'deterministic',
        confidence: 'high',
        findingType: 'informational',
        severity: 'low',
        impact: 'high',
        effort: 'low',
        owner: 'seo',
        weight: 20,
        title: 'robots.txt permits AI search & live-retrieval bots',
        summary:
          blockedTraining.length > 0
            ? `Search & live-retrieval bots are permitted; ${blockedTraining.length} training-only bot(s) are selectively restricted.`
            : 'All tracked AI search and live-retrieval bots are permitted for this path.',
        evidence: aiBots
          .filter((b) => b.purpose !== 'training' || b.status === 'disallowed')
          .slice(0, 6)
          .map((b) => `${b.userAgent} (${b.purpose}): ${b.status}${b.matchedRule ? ` [${b.matchedRule}]` : ''}`),
        recommendation:
          'Remember that CDN/WAF rules can still block external crawlers even when robots.txt allows them; verify server logs periodically.',
        docRef: 'RFC 9309 / AI Crawler Policies',
      });
    }
  }

  // 4. llms.txt & llms-full.txt (reduced weight — optional emerging convention)
  const llmsProbe = net?.llmsTxt;
  const llmsFullProbe = net?.llmsFullTxt;
  const llmsStatus = llmsProbe?.status ?? 'unverified';
  const llmsFullStatus = llmsFullProbe?.status ?? 'unverified';

  if (llmsStatus === 'unverified') {
    rules.push({
      id: 'ACCESS_LLMS_TXT',
      category: 'access',
      status: 'unverified',
      kind: 'deterministic',
      confidence: 'low',
      findingType: 'informational',
      severity: 'low',
      impact: 'low',
      effort: 'low',
      owner: 'dev',
      weight: 4,
      title: 'llms.txt availability unverified',
      summary: 'Could not probe /llms.txt or /llms-full.txt on this origin.',
      evidence: [llmsProbe?.error || 'Enable origin network checks to probe /llms.txt.'],
      recommendation: 'Optionally check /llms.txt manually or grant origin permission in StaticGEO.',
      docRef: 'llmstxt.org Specification',
    });
  } else if (llmsStatus === 'found') {
    const validMarkdown = /^#\s+/m.test(llmsProbe?.body || '');
    rules.push({
      id: 'ACCESS_LLMS_TXT',
      category: 'access',
      status: 'pass',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'informational',
      severity: 'low',
      impact: 'low',
      effort: 'low',
      owner: 'dev',
      weight: 4,
      title: 'llms.txt detected on origin',
      summary:
        llmsFullStatus === 'found'
          ? 'Both /llms.txt and /llms-full.txt are available for LLM discovery.'
          : '/llms.txt is available on this origin.' + (validMarkdown ? ' Valid Markdown H1 header detected.' : ''),
      evidence: [
        `/llms.txt: HTTP ${llmsProbe?.httpStatus ?? 200}`,
        `/llms-full.txt: ${llmsFullStatus}`,
      ],
      recommendation: 'Keep /llms.txt curated with canonical links (note: adoption by AI crawlers remains optional and evolving).',
      docRef: 'llmstxt.org Specification',
    });
  } else {
    rules.push({
      id: 'ACCESS_LLMS_TXT',
      category: 'access',
      status: 'warn',
      kind: 'heuristic',
      confidence: 'high',
      findingType: 'opportunity',
      severity: 'low',
      impact: 'low',
      effort: 'low',
      owner: 'dev',
      weight: 4,
      title: 'No /llms.txt file detected (optional)',
      summary: 'Neither /llms.txt nor /llms-full.txt was found at the site root.',
      evidence: [`/llms.txt: HTTP ${llmsProbe?.httpStatus ?? 404}`],
      recommendation:
        'Optionally publish a concise /llms.txt index linking key documentation and canonical guides (low impact relative to core HTML & Schema).',
      docRef: 'llmstxt.org Specification',
    });
  }

  // 5. Sitemap & lastmod
  const sitemapProbe = net?.sitemap;
  const sitemapStatus = sitemapProbe?.status ?? 'unverified';
  const sitemapHasLastmod = sitemapProbe?.body ? /<lastmod>/i.test(sitemapProbe.body) : undefined;
  const sitemapUrl = sitemapProbe?.url || robotsSitemaps[0];

  if (sitemapStatus === 'unverified') {
    rules.push({
      id: 'ACCESS_SITEMAP',
      category: 'access',
      status: 'unverified',
      kind: 'deterministic',
      confidence: 'low',
      findingType: 'informational',
      severity: 'low',
      impact: 'medium',
      effort: 'low',
      owner: 'seo',
      weight: 8,
      title: 'XML Sitemap unverified',
      summary: 'Sitemap could not be fetched for verification.',
      evidence: [
        robotsSitemaps.length > 0
          ? `Declared in robots.txt: ${robotsSitemaps[0]}`
          : sitemapProbe?.error || 'No sitemap probe result available.',
      ],
      recommendation: 'Declare an XML sitemap in robots.txt and include accurate <lastmod> timestamps.',
      docRef: 'sitemaps.org Protocol',
    });
  } else if (sitemapStatus === 'found') {
    rules.push({
      id: 'ACCESS_SITEMAP',
      category: 'access',
      status: sitemapHasLastmod ? 'pass' : 'warn',
      kind: 'deterministic',
      confidence: 'high',
      findingType: sitemapHasLastmod ? 'informational' : 'opportunity',
      severity: 'low',
      impact: 'medium',
      effort: 'low',
      owner: 'seo',
      weight: 8,
      title: sitemapHasLastmod ? 'XML Sitemap with <lastmod> found' : 'XML Sitemap found without <lastmod>',
      summary: sitemapHasLastmod
        ? 'Accessible XML sitemap includes <lastmod> freshness timestamps.'
        : 'Sitemap is accessible but does not include <lastmod> elements.',
      evidence: [`Sitemap URL: ${sitemapUrl}`, `<lastmod> present: ${sitemapHasLastmod ? 'yes' : 'no'}`],
      recommendation: sitemapHasLastmod
        ? 'Keep <lastmod> synchronized with real content updates.'
        : 'Add ISO-8601 <lastmod> dates to sitemap entries so crawlers prioritize fresh pages.',
      docRef: 'sitemaps.org Protocol',
    });
  } else {
    rules.push({
      id: 'ACCESS_SITEMAP',
      category: 'access',
      status: 'warn',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'opportunity',
      severity: 'medium',
      impact: 'medium',
      effort: 'low',
      owner: 'seo',
      weight: 8,
      title: 'No XML Sitemap detected',
      summary: 'No sitemap was found at /sitemap.xml or declared in robots.txt.',
      evidence: [`Checked: ${sitemapProbe?.url || '/sitemap.xml'} (HTTP ${sitemapProbe?.httpStatus ?? 404})`],
      recommendation: 'Generate an XML sitemap with <lastmod> dates and reference it in robots.txt.',
      docRef: 'sitemaps.org Protocol',
    });
  }

  // 6. Initial HTML vs Rendered DOM v2 (DOM-parsed main content + H1 + JSON-LD parity)
  const initialHtmlProbe = net?.initialHtml;
  let jsContentDeltaPct: number | undefined;
  let mainHtmlAvailablePct: number | undefined;
  let mainJsDeltaPct: number | undefined;
  let initialMainWords: number | undefined;
  let renderedMainWords: number | undefined;
  let initialH1Present: boolean | undefined;
  let renderedH1Present: boolean | undefined;
  let initialJsonLdCount: number | undefined;
  let renderedJsonLdCount: number | undefined;

  const renderedBodyWords = countWords(doc.body?.textContent || '');
  renderedMainWords = countWords(extractMainCleanText(doc));
  renderedH1Present = Boolean(normalizeWhitespace(doc.querySelector('h1')?.textContent || ''));
  renderedJsonLdCount = doc.querySelectorAll('script[type="application/ld+json" i]').length;

  if (
    !initialHtmlProbe ||
    initialHtmlProbe.status !== 'found' ||
    !initialHtmlProbe.body ||
    initialHtmlProbe.truncated
  ) {
    rules.push({
      id: 'ACCESS_JS_DEPENDENCY',
      category: 'access',
      status: 'unverified',
      kind: 'deterministic',
      confidence: 'low',
      findingType: 'informational',
      severity: 'medium',
      impact: 'high',
      effort: 'high',
      owner: 'dev',
      weight: 22,
      title: 'Initial HTML vs Rendered DOM not verified',
      summary: 'Could not fetch raw initial HTML to measure client-side JavaScript rendering dependency.',
      evidence: [
        initialHtmlProbe?.truncated
          ? 'The initial HTML exceeds the size limit, so it was not compared against the live DOM.'
          : initialHtmlProbe?.error ||
            'Enable origin network checks to compare raw HTML against live DOM.',
      ],
      recommendation:
        'Ensure critical content, <h1>, and JSON-LD are present in the initial server HTML (SSR/SSG) rather than injected exclusively via client JS.',
      docRef: 'SSR / Crawler Renderability',
    });
  } else {
    const initialDoc = parseHtmlDocument(initialHtmlProbe.body);
    const rawBodyWords = countWords(stripHtmlToText(initialHtmlProbe.body));
    jsContentDeltaPct = Math.round(
      (Math.max(0, renderedBodyWords - rawBodyWords) / Math.max(renderedBodyWords, 1)) * 100,
    );

    if (initialDoc) {
      initialMainWords = countWords(extractMainCleanText(initialDoc));
      initialH1Present = Boolean(normalizeWhitespace(initialDoc.querySelector('h1')?.textContent || ''));
      initialJsonLdCount = initialDoc.querySelectorAll('script[type="application/ld+json" i]').length;
    } else {
      initialMainWords = rawBodyWords;
      initialH1Present = /<h1[\s>]/i.test(initialHtmlProbe.body);
      initialJsonLdCount = (initialHtmlProbe.body.match(/application\/ld\+json/gi) || []).length;
    }

    const denomMain = Math.max(renderedMainWords, 1);
    mainJsDeltaPct = Math.round((Math.max(0, renderedMainWords - initialMainWords) / denomMain) * 100);
    mainHtmlAvailablePct = Math.min(100, Math.max(0, 100 - mainJsDeltaPct));

    const h1MissingInInitial = renderedH1Present && !initialH1Present;
    const jsonLdJsOnly = renderedJsonLdCount > 0 && initialJsonLdCount === 0;
    const severeJsBlock =
      (mainJsDeltaPct >= 60 && renderedMainWords >= 60) ||
      (h1MissingInInitial && mainJsDeltaPct >= 40);

    const evidence = [
      `Main content in initial HTML: ${mainHtmlAvailablePct}% (${initialMainWords} initial vs ${renderedMainWords} rendered main words)`,
      `JS-dependent main content: ${mainJsDeltaPct}% (total body delta: ${jsContentDeltaPct}%)`,
      `<h1> in initial HTML: ${initialH1Present ? 'yes' : 'no'} (rendered: ${renderedH1Present ? 'yes' : 'no'})`,
      `JSON-LD in initial HTML: ${initialJsonLdCount} (rendered: ${renderedJsonLdCount})`,
    ];

    if (severeJsBlock) {
      rules.push({
        id: 'ACCESS_JS_DEPENDENCY',
        category: 'access',
        status: 'fail',
        kind: 'deterministic',
        confidence: 'high',
        findingType: 'technical_issue',
        severity: 'high',
        impact: 'high',
        effort: 'high',
        owner: 'dev',
        weight: 22,
        title: 'Primary content depends heavily on client-side JavaScript',
        summary: `Only ${mainHtmlAvailablePct}% of main content is available in initial HTML (${mainJsDeltaPct}% requires JS execution).${h1MissingInInitial ? ' Primary <h1> is missing from initial HTML.' : ''}`,
        evidence,
        recommendation:
          'Server-render (SSR/SSG) primary content, <h1>, pricing/facts, and JSON-LD in the initial HTML payload so non-JS AI crawlers can extract it reliably.',
        selector: 'main',
        docRef: 'Server-Side Rendering for AI Crawlers',
      });
    } else if (mainJsDeltaPct >= 30 || h1MissingInInitial || jsonLdJsOnly) {
      rules.push({
        id: 'ACCESS_JS_DEPENDENCY',
        category: 'access',
        status: 'warn',
        kind: 'deterministic',
        confidence: 'high',
        findingType: 'technical_issue',
        severity: 'medium',
        impact: 'high',
        effort: 'medium',
        owner: 'dev',
        weight: 22,
        title: 'Partial JavaScript dependency for key elements',
        summary:
          `${mainHtmlAvailablePct}% of main content is in initial HTML (${mainJsDeltaPct}% JS-dependent).` +
          (jsonLdJsOnly ? ' JSON-LD is injected only after JS executes.' : '') +
          (h1MissingInInitial ? ' <h1> is injected via JS.' : ''),
        evidence,
        recommendation:
          'Move core headings, key product/article facts, and JSON-LD into the initial server HTML response.',
        selector: 'main',
        docRef: 'Server-Side Rendering for AI Crawlers',
      });
    } else {
      rules.push({
        id: 'ACCESS_JS_DEPENDENCY',
        category: 'access',
        status: 'pass',
        kind: 'deterministic',
        confidence: 'high',
        findingType: 'informational',
        severity: 'low',
        impact: 'high',
        effort: 'low',
        owner: 'dev',
        weight: 22,
        title: 'Main content available in initial HTML',
        summary: `${mainHtmlAvailablePct}% of main content is present in initial HTML (${initialMainWords}/${renderedMainWords} main words).`,
        evidence,
        recommendation: 'Maintain SSR/SSG parity for core copy and structured data.',
        selector: 'main',
        docRef: 'Server-Side Rendering for AI Crawlers',
      });
    }
  }

  // 7. Blocking overlays vs DOM-collapsed presentation content
  const collapsedDomContainers = doc.querySelectorAll('details:not([open]), [aria-expanded="false"]').length;
  if (domExtras) {
    if (domExtras.hasBlockingOverlay) {
      rules.push({
        id: 'ACCESS_OVERLAY_HIDDEN',
        category: 'access',
        status: 'warn',
        kind: 'heuristic',
        confidence: 'medium',
        findingType: 'technical_issue',
        severity: 'medium',
        impact: 'medium',
        effort: 'low',
        owner: 'dev',
        weight: 5,
        title: 'Blocking viewport overlay or interstitial detected',
        summary: 'A fixed high-z-index overlay covers >=45% of the viewport, obstructing visual/browser agents.',
        evidence: [
          `Detected overlay: ${domExtras.overlaySelector || 'fixed overlay'}`,
          `Visually hidden DOM text: ${domExtras.hiddenTextRatioPct}% (${collapsedDomContainers} collapsed accordion/disclosure controls)`,
        ],
        recommendation:
          'Use compact non-blocking consent bars instead of full-screen modal walls that obstruct primary content.',
        selector: domExtras.overlaySelector,
        docRef: 'Agent & Crawler Accessibility',
      });
    } else if (domExtras.hiddenTextRatioPct > 45) {
      rules.push({
        id: 'ACCESS_OVERLAY_HIDDEN',
        category: 'access',
        status: 'warn',
        kind: 'heuristic',
        confidence: 'low',
        findingType: 'informational',
        severity: 'low',
        impact: 'low',
        effort: 'medium',
        owner: 'dev',
        weight: 5,
        title: 'Substantial text collapsed in presentational containers',
        summary: `${domExtras.hiddenTextRatioPct}% of DOM text is visually hidden (still readable by HTML parsers, but collapsed visually for users/visual agents).`,
        evidence: [
          `Visually hidden DOM text ratio: ${domExtras.hiddenTextRatioPct}%`,
          `Collapsed <details>/aria-expanded controls: ${collapsedDomContainers}`,
        ],
        recommendation:
          'Keep critical answers and specifications expanded by default while reserving accordions for secondary details.',
        selector: 'main',
        docRef: 'Visible Content Accessibility',
      });
    } else {
      rules.push({
        id: 'ACCESS_OVERLAY_HIDDEN',
        category: 'access',
        status: 'pass',
        kind: 'heuristic',
        confidence: 'medium',
        findingType: 'informational',
        severity: 'low',
        impact: 'low',
        effort: 'low',
        owner: 'dev',
        weight: 5,
        title: 'No blocking overlays detected',
        summary: `Primary viewport is unobstructed (visually hidden DOM text: ${domExtras.hiddenTextRatioPct}%).`,
        evidence: [
          `Visually hidden DOM text: ${domExtras.hiddenTextRatioPct}%`,
          `Collapsed disclosure controls: ${collapsedDomContainers}`,
        ],
        recommendation: 'Keep core content unobstructed by modal interstitials.',
        docRef: 'Visible Content Accessibility',
      });
    }
  }

  // 8. HTTPS & Security signals (low GEO weight — baseline hygiene)
  const isHttps = parsedUrl?.protocol === 'https:';
  const hsts = headersLower['strict-transport-security'];
  const csp = headersLower['content-security-policy'];
  rules.push({
    id: 'ACCESS_HTTPS_SECURITY',
    category: 'access',
    status: isHttps ? 'pass' : 'fail',
    kind: 'deterministic',
    confidence: 'high',
    findingType: isHttps ? 'informational' : 'technical_issue',
    severity: isHttps ? 'low' : 'high',
    impact: 'low',
    effort: 'low',
    owner: 'dev',
    weight: 3,
    title: isHttps ? 'Page served over HTTPS' : 'Insecure HTTP protocol',
    summary: isHttps
      ? 'Transport is encrypted via HTTPS.' + (hsts ? ' HSTS header detected.' : '')
      : 'Page is served over unencrypted HTTP.',
    evidence: [
      `Protocol: ${parsedUrl?.protocol || 'unknown'}`,
      ...(hsts ? [`Strict-Transport-Security: ${hsts}`] : []),
      ...(csp ? ['Content-Security-Policy header present'] : []),
    ],
    recommendation: isHttps
      ? 'Maintain valid TLS certificates.'
      : 'Migrate the site to HTTPS with 301 redirects from HTTP.',
    docRef: 'Transport Security Baseline',
  });

  // 9. Language declaration & hreflang
  const htmlLang = normalizeWhitespace(doc.documentElement?.getAttribute('lang') || '');
  const hreflangLinks = Array.from(doc.querySelectorAll('link[rel="alternate"][hreflang]'));
  const invalidHreflangs = hreflangLinks
    .map((l) => l.getAttribute('hreflang') || '')
    .filter((v) => v && !/^(x-default|[a-z]{2,3}(-[a-zA-Z]{2,4})?)$/.test(v));

  if (!htmlLang) {
    rules.push({
      id: 'ACCESS_LANG_HREFLANG',
      category: 'access',
      status: 'warn',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'technical_issue',
      severity: 'medium',
      impact: 'medium',
      effort: 'low',
      owner: 'dev',
      weight: 5,
      title: 'Missing <html lang> attribute',
      summary: 'The <html> element does not declare a primary language attribute.',
      evidence: ['<html lang="..."> is missing or empty.'],
      recommendation: 'Declare a valid BCP-47 language code on <html> (e.g., lang="en" or lang="es").',
      selector: 'html',
      docRef: 'BCP-47 / HTML Living Standard',
    });
  } else if (invalidHreflangs.length > 0) {
    rules.push({
      id: 'ACCESS_LANG_HREFLANG',
      category: 'access',
      status: 'warn',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'technical_issue',
      severity: 'low',
      impact: 'low',
      effort: 'low',
      owner: 'seo',
      weight: 5,
      title: 'Invalid hreflang codes detected',
      summary: `Declared lang="${htmlLang}", but ${invalidHreflangs.length} hreflang link(s) use non-standard codes.`,
      evidence: invalidHreflangs.map((code) => `Invalid hreflang="${code}"`),
      recommendation: 'Use valid ISO 639-1 / BCP-47 language-region codes (e.g., en, es-ES, x-default).',
      selector: 'head > link[hreflang]',
      docRef: 'BCP-47 / hreflang',
    });
  } else {
    rules.push({
      id: 'ACCESS_LANG_HREFLANG',
      category: 'access',
      status: 'pass',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'informational',
      severity: 'low',
      impact: 'low',
      effort: 'low',
      owner: 'dev',
      weight: 5,
      title: 'Valid HTML language declaration',
      summary: `Document declares lang="${htmlLang}"${hreflangLinks.length > 0 ? ` with ${hreflangLinks.length} valid hreflang alternate(s).` : '.'}`,
      evidence: [
        `html[lang]="${htmlLang}"`,
        ...(hreflangLinks.length > 0 ? [`hreflang links: ${hreflangLinks.length}`] : []),
      ],
      recommendation: 'Keep <html lang>, Schema inLanguage, and hreflang alternates synchronized.',
      selector: 'html',
      docRef: 'BCP-47 / HTML Living Standard',
    });
  }

  return {
    rules,
    network: {
      permissionGranted: Boolean(net?.permissionGranted),
      robotsStatus: robotsProbe?.status ?? 'unverified',
      aiBots,
      llmsTxtStatus: llmsStatus,
      llmsFullTxtStatus: llmsFullStatus,
      sitemapStatus,
      sitemapUrl,
      sitemapHasLastmod,
      initialHtmlStatus:
        initialHtmlProbe?.status === 'found' && !initialHtmlProbe.truncated
          ? 'fetched'
          : 'unverified',
      jsContentDeltaPct,
      mainHtmlAvailablePct,
      mainJsDeltaPct,
      initialMainWords,
      renderedMainWords,
      initialH1Present,
      renderedH1Present,
      initialJsonLdCount,
      renderedJsonLdCount,
      headers: {
        xRobotsTag,
        contentType: headersLower['content-type'],
        hsts,
        csp,
        link: headersLower['link'],
      },
    },
  };
}
