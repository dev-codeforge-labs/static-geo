import { describe, expect, it } from 'vitest';
import { runStaticGeoAudit } from '../src/core/engine';
import type { AuditReport, NetworkSnapshot } from '../src/core/types';

const URL_UNDER_TEST = 'https://example.com/page';
const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');

const GOOD_PAGE = `<!DOCTYPE html><html lang="en"><head><title>Bread baking</title>
  <meta name="description" content="How bread baking works." />
  <link rel="canonical" href="${URL_UNDER_TEST}" />
  <script type="application/ld+json">{"@type":"Organization","@id":"#org","name":"Bread baking","url":"https://example.com"}</script>
  </head><body><header><nav></nav></header>
  <main><h1>Bread baking</h1><p>${words(80)}</p></main>
  <footer><a href="/privacy">Privacy policy</a></footer></body></html>`;

function audit(html: string, network?: NetworkSnapshot): AuditReport {
  return runStaticGeoAudit({
    url: URL_UNDER_TEST,
    doc: new DOMParser().parseFromString(html, 'text/html'),
    network,
  });
}
const rule = (report: AuditReport, id: string) => report.rules.find((r) => r.id === id)!;
const withRobotsMeta = (content: string) =>
  GOOD_PAGE.replace('</head>', `<meta name="robots" content="${content}" /></head>`);

function verifiedNetwork(overrides: Partial<NetworkSnapshot> = {}): NetworkSnapshot {
  return {
    permissionGranted: true,
    pageHeaders: { 'content-type': 'text/html' },
    initialHtml: { url: URL_UNDER_TEST, status: 'found', httpStatus: 200, body: GOOD_PAGE },
    robotsTxt: {
      url: 'https://example.com/robots.txt',
      status: 'found',
      httpStatus: 200,
      body: 'User-agent: *\nAllow: /',
    },
    ...overrides,
  };
}

describe('robots directives', () => {
  it.each(['max-image-preview:none', 'index, follow, max-image-preview: none'])(
    'does not read the value in "%s" as a noindex',
    (content) => {
      const report = audit(withRobotsMeta(content), verifiedNetwork());
      expect(rule(report, 'ACCESS_META_ROBOTS').status).toBe('pass');
      expect(report.scores.criticalBlockers).toHaveLength(0);
    },
  );

  it.each(['noindex', 'none', 'max-image-preview:none, NOINDEX', 'noindex nofollow'])(
    'still blocks on "%s"',
    (content) => {
      expect(rule(audit(withRobotsMeta(content)), 'ACCESS_META_ROBOTS').status).toBe('fail');
    },
  );

  it.each([
    ['badbot: noindex, nofollow', 'pass'],
    ['unavailable_after: 25 Jun 2030 15:00:00 PST', 'pass'],
    ['noindex', 'fail'],
    ['googlebot: noindex', 'fail'],
    ['badbot: noindex, googlebot: none', 'fail'],
  ])('evaluates X-Robots-Tag "%s" as %s', (header, expected) => {
    const report = audit(GOOD_PAGE, verifiedNetwork({ pageHeaders: { 'X-Robots-Tag': header } }));
    expect(rule(report, 'ACCESS_META_ROBOTS').status).toBe(expected);
  });
});

describe('initial HTML comparison', () => {
  it('does not blame JavaScript when the initial HTML was truncated', () => {
    const report = audit(
      GOOD_PAGE,
      verifiedNetwork({
        initialHtml: {
          url: URL_UNDER_TEST,
          status: 'found',
          httpStatus: 200,
          body: GOOD_PAGE.slice(0, 200),
          truncated: true,
        },
      }),
    );
    expect(rule(report, 'ACCESS_JS_DEPENDENCY').status).toBe('unverified');
    expect(report.scores.criticalBlockers).toHaveLength(0);
    expect(report.coverage.initialHtmlFetched).toBe(false);
  });
});

describe('Cite-Ready verdict', () => {
  it('is ready when every crawl signal was verified', () => {
    expect(audit(GOOD_PAGE, verifiedNetwork()).scores.citeReadyStatus).toBe('ready');
  });

  it('is not ready, and says why, when nothing was verified', () => {
    const { scores } = audit(GOOD_PAGE, { permissionGranted: false });
    expect(scores.citeReadyStatus).toBe('caution');
    expect(scores.citeReadyReasons[0]).toBe(
      'Crawl access not verified: robots.txt, initial HTML, HTTP headers (X-Robots-Tag)',
    );
  });

  it('does not claim X-Robots-Tag is absent when headers were not captured', () => {
    const result = rule(audit(GOOD_PAGE, { permissionGranted: false }), 'ACCESS_META_ROBOTS');
    expect(result.confidence).toBe('medium');
    expect(result.evidence.join(' ')).toContain('X-Robots-Tag: not verified');
  });
});
