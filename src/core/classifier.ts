import type {
  ConfidenceLevel,
  PageProfile,
  PageProfileInfo,
  PageProfileSelection,
} from './types';
import { extractMainCleanText, safeUrl } from './utils';

function collectQuickSchemaTypes(doc: Document): Set<string> {
  const types = new Set<string>();
  const scripts = Array.from(doc.querySelectorAll('script[type="application/ld+json" i]'));
  const visit = (item: unknown) => {
    if (!item || typeof item !== 'object') return;
    if (Array.isArray(item)) {
      item.forEach(visit);
      return;
    }
    const obj = item as Record<string, unknown>;
    const t = obj['@type'];
    if (typeof t === 'string') types.add(t.replace(/^https?:\/\/schema\.org\//i, ''));
    else if (Array.isArray(t)) {
      t.forEach((v) => {
        if (typeof v === 'string') types.add(v.replace(/^https?:\/\/schema\.org\//i, ''));
      });
    }
    if (Array.isArray(obj['@graph'])) obj['@graph'].forEach(visit);
  };
  for (const s of scripts) {
    try {
      visit(JSON.parse(s.textContent || ''));
    } catch {
      // ignore invalid JSON here
    }
  }
  return types;
}

export function classifyPageProfile(
  doc: Document,
  url: string,
  override?: PageProfileSelection,
): PageProfileInfo {
  const scores: Record<PageProfile, number> = {
    article: 0,
    product: 0,
    category: 0,
    docs: 0,
    corporate: 0,
    general: 1,
  };
  const signalsByProfile: Record<PageProfile, string[]> = {
    article: [],
    product: [],
    category: [],
    docs: [],
    corporate: [],
    general: ['Default fallback profile'],
  };

  const add = (profile: PageProfile, pts: number, signal: string) => {
    scores[profile] += pts;
    signalsByProfile[profile].push(signal);
  };

  const schemaTypes = collectQuickSchemaTypes(doc);
  const parsedUrl = safeUrl(url, 'https://example.com');
  const pathname = (parsedUrl?.pathname || '/').toLowerCase();
  const mainText = extractMainCleanText(doc);

  // 1. Schema.org signals (highest precision)
  if (schemaTypes.has('Product') || schemaTypes.has('Offer')) {
    add('product', 6, 'Schema.org Product/Offer detected');
  }
  if (
    schemaTypes.has('Article') ||
    schemaTypes.has('NewsArticle') ||
    schemaTypes.has('BlogPosting') ||
    schemaTypes.has('ReportageNewsArticle')
  ) {
    add('article', 6, 'Schema.org Article/NewsArticle/BlogPosting detected');
  }
  if (schemaTypes.has('TechArticle') || schemaTypes.has('APIReference')) {
    add('docs', 6, 'Schema.org TechArticle/APIReference detected');
  }
  if (schemaTypes.has('CollectionPage') || schemaTypes.has('ItemList') || schemaTypes.has('SearchResultsPage')) {
    add('category', 5, 'Schema.org CollectionPage/ItemList detected');
  }
  if (schemaTypes.has('AboutPage') || schemaTypes.has('ContactPage') || schemaTypes.has('Service')) {
    add('corporate', 4, 'Schema.org AboutPage/ContactPage/Service detected');
  }

  // 2. URL path signals
  if (/\/(docs?|documentation|developers?|api|reference|guide|guides|manual|sdk)\b/.test(pathname)) {
    add('docs', 4, `URL path matches documentation (${pathname})`);
  }
  if (/\/(product|producto|productos|item|p|sku|shop\/[^/]+\/[^/]+)\b/.test(pathname)) {
    add('product', 3, `URL path matches product pattern (${pathname})`);
  }
  if (/\/(category|categoria|categorias|catalog|catalogo|collection|collections|c\/|tag\/|search)\b/.test(pathname)) {
    add('category', 3, `URL path matches category/listing (${pathname})`);
  }
  if (/\/(blog|news|noticias|articulo|article|post|posts|editorial|opinion|20\d{2}\/\d{2})\b/.test(pathname)) {
    add('article', 3, `URL path matches editorial/news (${pathname})`);
  }
  if (/\/(about|sobre-nosotros|quienes-somos|company|empresa|contact|contacto|pricing|services|servicios)\b/.test(pathname)) {
    add('corporate', 3, `URL path matches corporate/service (${pathname})`);
  }

  // 3. DOM structural signals
  const codeBlocks = doc.querySelectorAll('pre code, pre').length;
  if (codeBlocks >= 2) {
    add('docs', 3, `${codeBlocks} code blocks (<pre>/<code>) in DOM`);
  }

  const priceMatches = mainText.match(/([$€£¥]\s?\d+|\d+[.,]\d{2}\s?([$€£¥]|EUR|USD|GBP))/gi) || [];
  const hasCartBtn = Array.from(doc.querySelectorAll('button, a')).some((el) =>
    /(add to cart|buy now|añadir al carrito|comprar ahora|ajouter au panier|in den warenkorb|aggiungi al carrello|adicionar ao carrinho)/i.test(
      el.textContent || '',
    ),
  );
  if (hasCartBtn && priceMatches.length >= 1 && priceMatches.length <= 8) {
    add('product', 4, 'Purchase CTA button + product price detected');
  } else if (priceMatches.length >= 8) {
    add('category', 4, `Multiple product prices (${priceMatches.length}) detected (catalog/listing)`);
  }

  const articleTags = doc.querySelectorAll('article').length;
  const hasTime = Boolean(doc.querySelector('time[datetime], meta[property="article:published_time"]'));
  if (articleTags === 1 && hasTime) {
    add('article', 3, 'Single <article> with publication timestamp');
  } else if (articleTags >= 5) {
    add('category', 3, `Multiple <article> cards (${articleTags}) typical of portal/listing`);
  }

  if (pathname === '/' && articleTags < 5 && !hasCartBtn && codeBlocks < 2) {
    add('corporate', 2, 'Root homepage layout');
  }

  // Pick highest score
  let detected: PageProfile = 'general';
  let topScore = 1;
  for (const profile of ['docs', 'product', 'article', 'category', 'corporate'] as PageProfile[]) {
    if (scores[profile] > topScore) {
      topScore = scores[profile];
      detected = profile;
    }
  }

  const confidence: ConfidenceLevel =
    topScore >= 6 ? 'high' : topScore >= 3 ? 'medium' : 'low';

  const isOverride = Boolean(override && override !== 'auto');
  const active: PageProfile = isOverride && override && override !== 'auto' ? override : detected;

  return {
    detected,
    active,
    isOverride,
    confidence: isOverride ? 'high' : confidence,
    signals: isOverride
      ? [`Manual profile override: ${active}`, ...signalsByProfile[detected].slice(0, 2)]
      : signalsByProfile[detected],
  };
}
