import { LANGUAGE_DICTIONARIES, SUPPORTED_LANGUAGES } from './dictionaries';
import type { SupportedLanguage } from './types';

export function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function normalizeCompare(text: string): string {
  return normalizeWhitespace(text)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function countWords(text: string): number {
  const cleaned = normalizeWhitespace(text);
  if (!cleaned) return 0;
  return cleaned.split(' ').filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

export function truncate(text: string, maxLen = 140): string {
  const clean = normalizeWhitespace(text);
  if (clean.length <= maxLen) return clean;
  return clean.slice(0, maxLen - 1).trimEnd() + '…';
}

export function parseLanguageTag(raw?: string | null): SupportedLanguage | null {
  if (!raw) return null;
  const base = raw.trim().toLowerCase().split(/[-_]/)[0];
  if ((SUPPORTED_LANGUAGES as string[]).includes(base)) {
    return base as SupportedLanguage;
  }
  return null;
}

export function detectPageLanguage(doc: Document): { declared: string; detected: SupportedLanguage } {
  const htmlLang = doc.documentElement?.getAttribute('lang') || '';
  const metaLang =
    doc.querySelector('meta[http-equiv="content-language" i]')?.getAttribute('content') ||
    doc.querySelector('meta[property="og:locale"]')?.getAttribute('content') ||
    '';

  const declared = normalizeWhitespace(htmlLang || metaLang);
  const parsedDeclared = parseLanguageTag(htmlLang) || parseLanguageTag(metaLang);
  if (parsedDeclared) {
    return { declared, detected: parsedDeclared };
  }

  // Fallback: score stop-word frequency from visible text sample
  const sample = normalizeCompare((doc.body?.textContent || '').slice(0, 6000));
  const tokens = sample.split(' ').filter(Boolean);
  let bestLang: SupportedLanguage = 'en';
  let bestScore = 0;

  for (const lang of SUPPORTED_LANGUAGES) {
    const stops = new Set(LANGUAGE_DICTIONARIES[lang].stopWords);
    let score = 0;
    for (const tok of tokens) {
      if (stops.has(tok)) score++;
    }
    if (score > bestScore) {
      bestScore = score;
      bestLang = lang;
    }
  }

  return { declared, detected: bestLang };
}

export function buildSelector(el: Element | null | undefined): string {
  if (!el || !el.tagName) return 'document';
  const tag = el.tagName.toLowerCase();
  if (el.id && /^[a-zA-Z][\w-]*$/.test(el.id)) {
    return `#${el.id}`;
  }

  const parts: string[] = [];
  let current: Element | null = el;
  let depth = 0;
  while (current && current.nodeType === 1 && depth < 4) {
    const curTag = current.tagName.toLowerCase();
    if (current.id && /^[a-zA-Z][\w-]*$/.test(current.id)) {
      parts.unshift(`#${current.id}`);
      break;
    }
    let part = curTag;
    const parent: Element | null = current.parentElement;
    if (parent) {
      const sameTagSiblings = Array.from(parent.children).filter(
        (c) => c.tagName === current!.tagName,
      );
      if (sameTagSiblings.length > 1) {
        const idx = sameTagSiblings.indexOf(current) + 1;
        part += `:nth-of-type(${idx})`;
      }
    }
    parts.unshift(part);
    if (curTag === 'main' || curTag === 'article' || curTag === 'body' || curTag === 'head') {
      break;
    }
    current = parent;
    depth++;
  }
  return parts.join(' > ') || tag;
}

export function isBoilerplateElement(el: Element): boolean {
  return Boolean(
    el.closest(
      'nav, header, footer, aside, [role="navigation"], [role="banner"], [role="contentinfo"], [role="complementary"], script, style, noscript, template, svg',
    ),
  );
}

export function getMainContainer(doc: Document): Element {
  const main =
    doc.querySelector('main') ||
    doc.querySelector('[role="main"]') ||
    doc.querySelector('article') ||
    doc.body ||
    doc.documentElement;
  return main;
}

export function extractCleanText(root: Element | null): string {
  if (!root) return '';
  const clone = root.cloneNode(true) as Element;
  const ignored = clone.querySelectorAll('script, style, noscript, template, svg');
  ignored.forEach((node) => node.remove());
  return normalizeWhitespace(clone.textContent || '');
}

export function extractMainCleanText(doc: Document): string {
  const main = getMainContainer(doc);
  const clone = main.cloneNode(true) as Element;
  const noise = clone.querySelectorAll(
    'script, style, noscript, template, svg, nav, aside, [role="navigation"], [role="complementary"]',
  );
  noise.forEach((node) => node.remove());
  return normalizeWhitespace(clone.textContent || '');
}

/**
 * 32-bit FNV-1a hash for deterministic local boilerplate-filtered duplicate detection.
 */
export function fnv1aHash(str: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Simple Jaccard token similarity between two normalized texts (0..1).
 */
export function tokenSimilarity(a: string, b: string): number {
  const setA = new Set(normalizeCompare(a).split(' ').filter((w) => w.length > 2));
  const setB = new Set(normalizeCompare(b).split(' ').filter((w) => w.length > 2));
  if (setA.size === 0 || setB.size === 0) return 0;
  let inter = 0;
  for (const w of setA) {
    if (setB.has(w)) inter++;
  }
  const union = setA.size + setB.size - inter;
  return union === 0 ? 0 : inter / union;
}

export function safeUrl(href: string, base: string): URL | null {
  try {
    return new URL(href, base);
  } catch {
    return null;
  }
}

export function extractYears(text: string): number[] {
  const matches = text.match(/\b(199\d|20[0-3]\d)\b/g);
  if (!matches) return [];
  return matches.map((m) => Number(m));
}

export function extractIsoDate(text: string): string | null {
  const iso = text.match(/\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/);
  if (iso) return iso[0];
  return null;
}

export function stripHtmlToText(html: string): string {
  return normalizeWhitespace(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>'),
  );
}
