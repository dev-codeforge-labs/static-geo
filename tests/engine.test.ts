import { describe, expect, it } from 'vitest';
import { runStaticGeoAudit } from '../src/core/engine';
import {
  buildLlmAuditPrompt,
  exportReportCsv,
  exportReportJson,
  exportReportMarkdown,
} from '../src/core/export';
import { parseRobotsTxt } from '../src/core/modules/access';
import { compareReports } from '../src/core/scoring';
import { UI_MESSAGES } from '../src/i18n';
import type { NetworkSnapshot } from '../src/core/types';

function makeDoc(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

describe('StaticGEO v2 Core Analysis Engine', () => {
  it('scores a well-structured English article as Cite-Ready with connected entity graph', () => {
    const html = `<!DOCTYPE html>
      <html lang="en">
      <head>
        <title>What is StaticGEO? Technical Guide</title>
        <meta name="description" content="StaticGEO is a local static auditor for GEO, AEO, and autonomous agent readiness." />
        <meta property="og:title" content="What is StaticGEO? Technical Guide" />
        <meta property="og:description" content="StaticGEO is a local static auditor for GEO, AEO, and autonomous agent readiness." />
        <link rel="canonical" href="https://example.com/blog/guide" />
        <link rel="alternate" type="application/rss+xml" href="https://example.com/feed.xml" />
        <script type="application/ld+json">
        {
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "Organization",
              "@id": "https://example.com/#org",
              "name": "Example Corp",
              "url": "https://example.com",
              "logo": "https://example.com/logo.png",
              "sameAs": ["https://www.wikidata.org/wiki/Q42", "https://github.com/example"]
            },
            {
              "@type": "Person",
              "@id": "https://example.com/#jane",
              "name": "Jane Doe",
              "url": "https://example.com/jane",
              "jobTitle": "Principal Engineer",
              "sameAs": ["https://linkedin.com/in/janedoe"]
            },
            {
              "@type": "Article",
              "@id": "https://example.com/blog/guide#article",
              "headline": "What is StaticGEO? Technical Guide",
              "inLanguage": "en",
              "author": { "@id": "https://example.com/#jane" },
              "publisher": { "@id": "https://example.com/#org" },
              "datePublished": "2026-02-10",
              "dateModified": "2026-05-15",
              "image": "https://example.com/cover.png"
            },
            {
              "@type": "FAQPage",
              "mainEntity": [
                {
                  "@type": "Question",
                  "name": "What is StaticGEO?",
                  "acceptedAnswer": {
                    "@type": "Answer",
                    "text": "StaticGEO is a deterministic browser auditor."
                  }
                }
              ]
            }
          ]
        }
        </script>
      </head>
      <body>
        <header><nav><a href="/docs/openapi.yaml">OpenAPI Spec</a><a href="/privacy">Privacy Policy</a></nav></header>
        <main>
          <article>
            <h1>What is StaticGEO? Technical Guide</h1>
            <div class="author">Written by Jane Doe</div>
            <time datetime="2026-02-10">Feb 10, 2026</time>
            <h2>What is StaticGEO?</h2>
            <p>StaticGEO is a local static auditor for <abbr title="Generative Engine Optimization">GEO</abbr> and AEO (Answer Engine Optimization) that inspects HTML structure, Schema.org entities, robots policies, and form accessibility without sending page text to external AI services.</p>
            <h2>How does chunk extractability work?</h2>
            <p>Each heading is paired with its immediate paragraphs, lists, and tables to estimate whether a retrieval system can quote the block without dragging template boilerplate or losing context.</p>
            <ol>
              <li>Inspect semantic HTML landmarks and heading hierarchy.</li>
              <li>Validate JSON-LD entities and @id graph relationships.</li>
              <li>Export deterministic JSON or Markdown evidence reports.</li>
            </ol>
            <table>
              <caption>StaticGEO Capabilities</caption>
              <thead><tr><th>Feature</th><th>StaticGEO</th></tr></thead>
              <tbody>
                <tr><td>Execution</td><td>100% Local</td></tr>
                <tr><td>AI Calls</td><td>Zero</td></tr>
              </tbody>
            </table>
            <figure>
              <img src="/arch.png" alt="StaticGEO local architecture diagram" />
              <figcaption>100% local static analysis pipeline</figcaption>
            </figure>
            <form>
              <label for="email">Work email</label>
              <input id="email" name="email" type="email" autocomplete="email" required />
              <button type="submit">Subscribe to release notes</button>
            </form>
          </article>
        </main>
        <footer><a href="mailto:hello@example.com">Contact us</a></footer>
      </body>
      </html>`;

    const network: NetworkSnapshot = {
      permissionGranted: true,
      pageHeaders: { 'strict-transport-security': 'max-age=31536000', 'content-type': 'text/html' },
      robotsTxt: {
        url: 'https://example.com/robots.txt',
        status: 'found',
        httpStatus: 200,
        body: 'User-agent: *\nAllow: /\nUser-agent: GPTBot\nDisallow: /\nSitemap: https://example.com/sitemap.xml',
      },
      llmsTxt: {
        url: 'https://example.com/llms.txt',
        status: 'found',
        httpStatus: 200,
        body: '# Example Corp\n> Technical docs',
      },
      llmsFullTxt: { url: 'https://example.com/llms-full.txt', status: 'missing', httpStatus: 404 },
      sitemap: {
        url: 'https://example.com/sitemap.xml',
        status: 'found',
        httpStatus: 200,
        body: '<urlset><url><loc>https://example.com/blog/guide</loc><lastmod>2026-05-15</lastmod></url></urlset>',
      },
      initialHtml: {
        url: 'https://example.com/blog/guide',
        status: 'found',
        httpStatus: 200,
        body: html,
      },
    };

    const report = runStaticGeoAudit({
      url: 'https://example.com/blog/guide',
      doc: makeDoc(html),
      network,
    });

    expect(report.profile.detected).toBe('article');
    expect(report.scores.global).toBeGreaterThanOrEqual(85);
    expect(report.scores.criticalBlockers).toHaveLength(0);
    expect(report.scores.citeReadyStatus).toBe('ready');
    expect(report.coverage.initialHtmlFetched).toBe(true);
    expect(report.coverage.robotsTxtChecked).toBe(true);
    expect(report.entities.linkedRelationsCount).toBeGreaterThanOrEqual(2);
    expect(report.qa.acronymCount).toBeGreaterThanOrEqual(2);
    expect(report.agent.apiSignals.feedLinks).toContain('https://example.com/feed.xml');
    expect(report.extractability.metrics.figcaptionCount).toBe(1);

    const gptBot = report.network.aiBots.find((b) => b.userAgent === 'GPTBot');
    const searchBot = report.network.aiBots.find((b) => b.userAgent === 'OAI-SearchBot');
    expect(gptBot?.status).toBe('disallowed');
    expect(searchBot?.status).toBe('allowed');
  });

  it('classifies product pages and avoids false negatives on Q&A headings and OpenAPI specs', () => {
    const html = `<!DOCTYPE html>
      <html lang="es">
      <head>
        <title>Magnesio Marino 120 cápsulas</title>
        <meta name="description" content="Complemento de magnesio marino puro con vitamina B6." />
        <link rel="canonical" href="https://shop.example.es/producto/magnesio-marino" />
        <script type="application/ld+json">
        {
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "Organization",
              "@id": "https://shop.example.es/#org",
              "name": "Shop Example",
              "url": "https://shop.example.es",
              "sameAs": ["https://linkedin.com/company/shopexample"]
            },
            {
              "@type": "Product",
              "@id": "https://shop.example.es/producto/magnesio-marino#product",
              "name": "Magnesio Marino 120 cápsulas",
              "description": "Magnesio marino de alta biodisponibilidad con vitamina B6.",
              "image": "https://shop.example.es/img/mag.jpg",
              "brand": { "@id": "https://shop.example.es/#org" },
              "sku": "MAG-120",
              "offers": { "@type": "Offer", "price": "14.95", "priceCurrency": "EUR" }
            }
          ]
        }
        </script>
      </head>
      <body>
        <header><nav><a href="/privacidad">Política de privacidad</a><a href="/contacto">Contacto</a></nav></header>
        <main>
          <h1>Magnesio Marino 120 cápsulas</h1>
          <p>El magnesio marino es un complemento mineral formulado para reducir el cansancio y la fatiga diaria con una dosis concentrada de 300 mg por toma.</p>
          <p>Precio: 14,95 € — En stock</p>
          <button type="button">Añadir al carrito</button>
          <h2>Composición y dosis recomendada</h2>
          <p>Cada envase contiene 120 cápsulas vegetales aptas para veganos, sin gluten y con vitamina B6 añadida para facilitar la absorción intestinal.</p>
          <ul>
            <li>300 mg de magnesio marino elemental</li>
            <li>1,4 mg de vitamina B6</li>
            <li>120 cápsulas vegetales</li>
          </ul>
        </main>
      </body>
      </html>`;

    const report = runStaticGeoAudit({
      url: 'https://shop.example.es/producto/magnesio-marino',
      doc: makeDoc(html),
    });

    expect(report.profile.detected).toBe('product');
    const byId = new Map(report.rules.map((r) => [r.id, r]));
    // Product pages should NOT be penalized for lacking ? headings, FAQPage, or OpenAPI specs!
    expect(byId.get('QA_QUESTION_HEADINGS')?.status).toBe('not_applicable');
    expect(byId.get('QA_FAQ_SCHEMA_ALIGNMENT')?.status).toBe('not_applicable');
    expect(byId.get('AGENT_API_INTEGRATION')?.status).toBe('not_applicable');
    expect(byId.get('QA_ANSWER_BLOCKS')?.status).toBe('pass');
    expect(byId.get('ENT_AUTHORSHIP_TRUST')?.status).toBe('pass');
  });

  it('caps Effective Readiness Score via Critical Blocker Gates when main content is JS-only or blocked', () => {
    const renderedHtml = `<!DOCTYPE html>
      <html lang="en">
      <head>
        <title>Heavy CSR SPA</title>
        <meta name="description" content="Server shell with client-rendered main content." />
        <link rel="canonical" href="https://spa.example.com/item" />
      </head>
      <body>
        <header><nav>Navigation menu links with lots of chrome words here</nav></header>
        <main>
          <h1>Client Rendered Product Guide</h1>
          <p>This entire detailed section of more than eighty words is only injected after heavy client-side JavaScript hydration finishes executing in the browser, meaning crawlers that read only the initial HTML shell will miss the main heading, the product description, the specifications, the pricing details, and the structured answers that users actually care about when searching for accurate technical information online today.</p>
        </main>
      </body>
      </html>`;

    const initialShellHtml = `<!DOCTYPE html>
      <html lang="en">
      <head><title>Heavy CSR SPA</title></head>
      <body>
        <header><nav>Navigation menu links with lots of chrome words here</nav></header>
        <main><div id="app-loading">Loading...</div></main>
      </body>
      </html>`;

    const network: NetworkSnapshot = {
      permissionGranted: true,
      initialHtml: {
        url: 'https://spa.example.com/item',
        status: 'found',
        httpStatus: 200,
        body: initialShellHtml,
      },
    };

    const report = runStaticGeoAudit({
      url: 'https://spa.example.com/item',
      doc: makeDoc(renderedHtml),
      network,
    });

    const byId = new Map(report.rules.map((r) => [r.id, r]));
    expect(byId.get('ACCESS_JS_DEPENDENCY')?.status).toBe('fail');
    expect(report.network.initialH1Present).toBe(false);
    expect(report.network.renderedH1Present).toBe(true);
    expect(report.scores.citeReadyStatus).toBe('blocked');
    expect(report.scores.criticalBlockers.length).toBeGreaterThanOrEqual(1);
    expect(report.scores.global).toBeLessThanOrEqual(49);
  });

  it('treats unavailable network probes as unverified rather than fail', () => {
    const doc = makeDoc(
      '<html lang="en"><body><main><h1>Clean Page</h1><p>Hello world sample content with enough text to evaluate cleanly.</p></main></body></html>',
    );
    const report = runStaticGeoAudit({
      url: 'https://offline.example/page',
      doc,
      network: { permissionGranted: false },
    });

    const byId = new Map(report.rules.map((r) => [r.id, r]));
    expect(byId.get('ACCESS_ROBOTS_TXT')?.status).toBe('unverified');
    expect(byId.get('ACCESS_LLMS_TXT')?.status).toBe('unverified');
    expect(byId.get('ACCESS_JS_DEPENDENCY')?.status).toBe('unverified');
    expect(report.coverage.initialHtmlFetched).toBe(false);
  });

  it('supports multilingual heuristics across Spanish, French, German, Italian, and Portuguese', () => {
    const cases = [
      { lang: 'es', generic: 'Introducción', question: '¿Cómo funciona Kubernetes?', answer: 'Kubernetes es una plataforma abierta para orquestar contenedores y automatizar despliegues en producción de forma escalable y confiable para equipos modernos.' },
      { lang: 'fr', generic: 'Présentation', question: 'Comment fonctionne Kubernetes ?', answer: 'Kubernetes est une plateforme ouverte permettant de déployer, mettre à l’échelle et gérer des applications conteneurisées en production avec fiabilité.' },
      { lang: 'de', generic: 'Einleitung', question: 'Wie funktioniert Kubernetes?', answer: 'Kubernetes ist eine offene Plattform zur Orchestrierung von Containern und zur automatisierten Skalierung moderner Cloud-Anwendungen im produktiven Betrieb.' },
      { lang: 'it', generic: 'Introduzione', question: 'Come funziona Kubernetes?', answer: 'Kubernetes è una piattaforma open source che automatizza il deployment, il ridimensionamento e la gestione di applicazioni containerizzate in produzione.' },
      { lang: 'pt', generic: 'Introdução', question: 'Como funciona o Kubernetes?', answer: 'Kubernetes é uma plataforma aberta para orquestrar contêineres e automatizar a implantação e a escala de aplicações modernas em produção.' },
    ] as const;

    for (const c of cases) {
      const doc = makeDoc(`
        <html lang="${c.lang}">
          <body>
            <main>
              <h1>Kubernetes Guide</h1>
              <h2>${c.generic}</h2>
              <p>General intro text about container infrastructure and cloud architecture.</p>
              <h2>${c.question}</h2>
              <p>${c.answer}</p>
            </main>
          </body>
        </html>
      `);
      const report = runStaticGeoAudit({ url: `https://example.com/${c.lang}`, doc });
      expect(report.meta.detectedLanguage).toBe(c.lang);
      expect(report.extractability.headings.some((h) => h.isGeneric)).toBe(true);
      expect(report.qa.questionBlocks.length).toBeGreaterThanOrEqual(1);
      expect(report.qa.definitionCount).toBeGreaterThanOrEqual(1);
    }
  });

  it('exports enriched v2 Markdown, CSV, JSON, LLM prompt, and compares snapshots', () => {
    const docA = makeDoc('<html lang="en"><head><title>Page A</title></head><body><main><h1>Page A</h1><p>Detailed paragraph A with enough words for an immediate lead summary block under the heading.</p></main></body></html>');
    const docB = makeDoc('<html lang="en"><head><title>Page B</title></head><body><div><p>Thin page B.</p></div></body></html>');
    const reportA = runStaticGeoAudit({
      url: 'https://a.example/',
      doc: docA,
      network: {
        permissionGranted: true,
        robotsTxt: {
          url: 'https://a.example/robots.txt',
          status: 'found',
          httpStatus: 200,
          body: 'User-agent: *\nAllow: /\nUser-agent: GPTBot\nDisallow: /',
        },
      },
    });
    const reportB = runStaticGeoAudit({ url: 'https://b.example/', doc: docB });

    expect(() => JSON.parse(exportReportJson(reportA))).not.toThrow();

    const md = exportReportMarkdown(reportA);
    expect(md).toContain('## Audit Coverage');
    expect(md).toContain('## AI Crawler Policy Matrix (/robots.txt)');
    expect(md).toContain('confidence:');
    expect(md).toContain('impact:');

    const csv = exportReportCsv(reportA);
    expect(csv.split('\r\n')[0]).toContain('Confidence,Finding Type');

    const prompt = buildLlmAuditPrompt(reportA);
    expect(prompt).toContain('Page Profile:');

    const delta = compareReports(reportA, reportB);
    expect(delta.globalDiff).toBe(reportA.scores.global - reportB.scores.global);
    expect(delta.categories).toHaveLength(5);
  });

  it('parses robots.txt groups and sitemaps accurately', () => {
    const parsed = parseRobotsTxt(`
      # Comment
      User-agent: GPTBot
      Disallow: /private/
      Allow: /private/public-doc

      User-agent: *
      Allow: /
      Sitemap: https://example.com/sitemap.xml
    `);
    expect(parsed.groups).toHaveLength(2);
    expect(parsed.sitemaps).toEqual(['https://example.com/sitemap.xml']);
  });

  it('exposes complete v2 UI i18n bundles for all 6 languages', () => {
    const langs = ['en', 'es', 'fr', 'de', 'it', 'pt'] as const;
    for (const l of langs) {
      expect(UI_MESSAGES[l].dashboard.criticalBlockersTitle.length).toBeGreaterThan(0);
      expect(UI_MESSAGES[l].dashboard.profiles.product.length).toBeGreaterThan(0);
      expect(UI_MESSAGES[l].ruleCard.confidence.length).toBeGreaterThan(0);
    }
  });
});
