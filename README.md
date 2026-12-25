# StaticGEO — Local Static GEO, AEO & Agent Readiness Auditor

**StaticGEO** is a 100% local, zero-AI browser extension for **Google Chrome** and **Mozilla Firefox** (Manifest V3) that audits whether a webpage is technically prepared to be crawled, structurally understood, extracted, cited, and operated by generative search engines and autonomous AI agents.

- **100% Local & Privacy-First:** No page text, DOM snapshots, or URLs are ever sent to external APIs or LLMs. Safe for staging environments, intranets, and sites under NDA.
- **Deterministic & Traceable:** Separates objective deterministic checks (`deterministic`) from advisory heuristics (`heuristic`), attaching `confidence` (`high | medium | low`), `findingType` (`technical_issue | opportunity | informational`), an evidence card, affected CSS selector, impact/effort rating, owner role, and standard reference to every rule.
- **Profile-Aware & Honest Scoring:** Automatically classifies the page profile (`Article/News`, `Product`, `Category`, `Technical Docs`, `Corporate`, `General`) with manual override so non-applicable rules never produce false negatives, enforces **Critical Blocker Gates** (never hiding blockers behind a high score), and prints an explicit **Audit Coverage** card.
- **Flexible Workspace UI:** Use StaticGEO in the native **Side Panel (Chrome)** / **Sidebar (Firefox)**, dock it as a **Resizable Right Panel** or **Resizable Bottom Panel** directly on the page, expand into a **Full Browser Tab**, or use it inside **Browser DevTools** (bottom or side). Includes adjustable default width/height, UI scale (`Compact`, `Normal`, `Large`), and Light/Dark/System themes.
- **Multilingual (6 Languages):** Both the UI and static heuristic dictionaries support **English** (default), **Spanish**, **French**, **German**, **Italian**, and **Portuguese**.
- **Minimal Permissions by Default:** Uses `activeTab`, `scripting`, and `storage`, plus **optional host permissions** requested on demand per origin when you want deep background checks (`robots.txt`, `llms.txt`, `llms-full.txt`, `sitemap.xml`, HTTP headers, and raw HTML vs. rendered DOM diff).

---

## Audit Modules

1. **Overview Dashboard:** Page Profile classifier with manual override, **Critical Blocker Gates**, Effective Readiness Score vs. Technical Quality Score, **Audit Coverage** card, 5-axis breakdown, **Cite-Ready** indicator (`Ready` / `Needs Work` / `Blocked`), Top 3 Strengths, and Top 3 High-Impact Improvements.
2. **Access & Rendering (`access`):** `meta robots` / `X-Robots-Tag`, canonical URLs, `robots.txt` AI Crawler Policy Matrix (Training vs. Search vs. Live Retrieval), optional `/llms.txt`, XML Sitemap & `<lastmod>`, DOM-parsed Initial HTML vs. Rendered `<main>`/`<h1>`/JSON-LD JS dependency check, blocking overlays vs. collapsed DOM containers, HTTPS/security headers, and `html[lang]` / `hreflang`.
3. **Structure & Extractability (`structure`):** `H1–H6` visual heading outline (click-to-highlight), skipped heading levels, multilingual generic heading detection, HTML5 semantic landmarks, boilerplate ratio, **Local Content Extractability Chunker**, boilerplate-filtered duplicate paragraphs, plus separate dedicated checks for **Images (`alt` + `<figcaption>`)**, **Semantic Tables**, **Semantic Lists**, and **Multimedia (`<video>`/`<audio>` captions & iframe titles)**.
4. **Entities & Knowledge Graph (`entities`):** JSON-LD parser & validator, **Entity Graph `@id` relationship linking** + `BreadcrumbList`, tiered required vs. recommended Schema properties, authoritative `sameAs` quality, Cross-Signal Consistency Matrix, profile-aware authorship/corporate attribution, and freshness checks.
5. **Clarity & Answerability (`qa`):** Conditional multilingual interrogative headings & `<details>`, direct answer & concise H1/H2 lead summary blocks, conditional `FAQPage` alignment, definitional patterns, explained acronyms (`<abbr>`/inline), comparison tables, and structured lists.
6. **Agent Readiness (`agent`):** Programmatic form labels, semantic input types & ARIA live regions, accessible button/link names & ARIA stateful controls, profile-aware transactional & policy clarity, and machine-readable discovery (RSS/Atom/JSON Feeds, OpenAPI/Swagger, JSON/YAML specs, docs, `/llms.txt` — conditional so non-API sites are never penalized).
7. **Export & Local Comparison:** Export full reports to **JSON**, **Markdown**, or **CSV**; copy a compact **LLM Audit Prompt** to paste manually into your preferred LLM; or load a previously exported StaticGEO JSON snapshot for local side-by-side comparison.

See [docs/RULES.md](docs/RULES.md) for the complete rule catalog, weights, and scoring methodology, and [PRIVACY.md](PRIVACY.md) for the Privacy Policy.

---

## Building Distribution Packages (`.zip` & `.xpi`)

### Prerequisites

- **Node.js** 20+ and **npm**

### Build on Linux / macOS

```bash
./build.sh
```

### Build on Windows (CMD / PowerShell)

```cmd
build.cmd
```

Both scripts install dependencies if needed, compile the TypeScript + Preact UI, background worker, and content script for both browsers, generate PNG icons, manifests, and `_locales`, and package ready-to-publish archives in `dist/`:

- `dist/staticgeo-chrome.zip` — Chrome Web Store package (also unpacked in `dist/chrome/`)
- `dist/staticgeo-firefox.xpi` — Firefox Add-ons (AMO) package (also unpacked in `dist/firefox/`)

You can also target a single browser:

```bash
npm run build:chrome
npm run build:firefox
```

---

## Loading Locally for Development

### Chrome / Chromium

1. Run `build.cmd` or `./build.sh`.
2. Open `chrome://extensions`.
3. Enable **Developer mode** (top right).
4. Click **Load unpacked** and select `dist/chrome/`.

### Firefox

1. Run `build.cmd` or `./build.sh`.
2. Open `about:debugging#/runtime/this-firefox`.
3. Click **Load Temporary Add-on…** and select `dist/firefox/manifest.json` (or `dist/staticgeo-firefox.xpi`).

---

## Development & Testing

```bash
npm run typecheck   # Strict TypeScript check
npm test            # Run Vitest + jsdom unit tests for the decoupled core engine
```

---

## Architecture

The codebase strictly separates the pure analysis engine from browser extension APIs so `src/core/` can be unit-tested in Node/jsdom or reused in a future CLI without modification:

```text
src/
├── core/                  # Pure TypeScript static analysis engine (zero extension APIs)
│   ├── engine.ts          # Main orchestrator -> runStaticGeoAudit(AuditInput): AuditReport
│   ├── types.ts           # Unified RuleResult & AuditReport data model
│   ├── dictionaries.ts    # 6-language heuristic dictionaries (EN, ES, FR, DE, IT, PT)
│   ├── utils.ts           # Language detection, FNV-1a dedup, selectors, text helpers
│   ├── scoring.ts         # Weighted axis scoring, Cite-Ready traffic light, snapshot diff
│   ├── export.ts          # JSON, Markdown, CSV, and manual LLM Prompt exporters
│   └── modules/           # access.ts, structure.ts, entities.ts, qa.ts, agent.ts
├── i18n/                  # 6-language UI translation bundles
├── extension/             # Chrome & Firefox MV3 runtime (background, content, drawer, devtools)
└── ui/                    # Preact responsive UI (Side Panel, Bottom Drawer, DevTools, Full Tab)
```

---

## License

MIT
