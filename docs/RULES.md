# StaticGEO v2 Rule Catalog & Scoring Reference

Every audit produces a unified `RuleResult[]` array where each check records:

- `status`: `'pass' | 'warn' | 'fail' | 'unverified' | 'not_applicable'`
- `kind`: `'deterministic'` (objective DOM/network signal) or `'heuristic'` (pattern-based estimate)
- `confidence`: `'high' | 'medium' | 'low'`
- `findingType`: `'technical_issue' | 'opportunity' | 'informational'`
- `severity`, `impact`, `effort`, `owner` (`seo | content | dev`)
- `evidence`: Traceable array of concrete observed values
- `selector`: Optional CSS selector for in-page highlighting
- `docRef`: Reference standard or specification

## Page Profiles & Conditional Evaluation

StaticGEO classifies every audited URL automatically into one of six profiles (with manual override available in the UI):
- `article` (Article / News)
- `product` (Product Detail Page)
- `category` (Category / Listing / Portal)
- `docs` (Technical Documentation / API Reference)
- `corporate` (Corporate / Service / Homepage)
- `general` (Default fallback)

Rules that do not apply to the active profile (such as interrogative Q&A headings on product pages, OpenAPI links on news sites, or table checks when no tables exist) emit `status: 'not_applicable'` and are excluded from the score denominator to prevent false negatives.

## Scoring Model & Critical Blocker Gates

- Within each axis, verified and applicable rules contribute according to `weight`:
  - `pass` = 100% of weight
  - `warn` = 55% of weight
  - `fail` = 0% of weight
  - `unverified` and `not_applicable` = excluded from denominator
- **Technical Quality Score (0–100)** weights the 5 axes:
  - **Access & Rendering (`access`)**: 25%
  - **Structure & Extractability (`structure`)**: 24%
  - **Entities & Knowledge Graph (`entities`)**: 23%
  - **Clarity & Answerability (`qa`)**: 14%
  - **Agent Readiness (`agent`)**: 14%
- **Critical Blocker Gates & Effective Readiness Score**:
  - Critical blockers (`noindex`/`none`, disallowed AI search/live-retrieval bots in `robots.txt`, or >=60% JS-dependent main content) trigger `Cite-Ready: BLOCKED` and cap the **Effective Readiness Score** at `49/100` while displaying **Technical Quality** alongside the exact remediation needed to lift the block.

- **`Cite-Ready: READY` requires verified crawl access**: if `robots.txt`, the initial HTML, or the HTTP headers could not be checked, the status is at most `NEEDS WORK`, with the unverified signals listed as the reason.

## Rules by Module

### 1. Access & Rendering (`access`)
| Rule ID | Kind | Weight | What It Checks |
| --- | --- | ---: | --- |
| `ACCESS_META_ROBOTS` | Deterministic | 24 | `noindex`, `none`, `nosnippet`, `noai` in `<meta>` and `X-Robots-Tag` |
| `ACCESS_CANONICAL` | Deterministic | 12 | Single absolute self-referencing `<link rel="canonical">` |
| `ACCESS_ROBOTS_TXT` | Deterministic | 20 | `/robots.txt` matrix separating AI Search, Live Retrieval, and Training bots |
| `ACCESS_LLMS_TXT` | Deterministic/Heuristic | 4 | Optional `/llms.txt` and `/llms-full.txt` discovery files (low weight) |
| `ACCESS_SITEMAP` | Deterministic | 8 | XML Sitemap presence and `<lastmod>` timestamps |
| `ACCESS_JS_DEPENDENCY` | Deterministic | 22 | DOM-parsed comparison of initial HTML vs. rendered `<main>`, `<h1>`, and JSON-LD |
| `ACCESS_OVERLAY_HIDDEN` | Heuristic | 5 | Blocking viewport overlays vs. DOM-present collapsed disclosure containers |
| `ACCESS_HTTPS_SECURITY` | Deterministic | 3 | HTTPS transport baseline plus HSTS/CSP header signals (low GEO weight) |
| `ACCESS_LANG_HREFLANG` | Deterministic | 5 | `<html lang>` declaration and valid BCP-47 `hreflang` alternates |

### 2. Structure & Extractability (`structure`)
| Rule ID | Kind | Weight | What It Checks |
| --- | --- | ---: | --- |
| `STRUCT_HEADING_HIERARCHY` | Deterministic | 16 | Single `<h1>` and sequential `H1–H6` progression without skipped levels |
| `STRUCT_GENERIC_HEADINGS` | Heuristic | 9 | Vague headings across 6 languages ("Introduction", "Más información", etc.) |
| `STRUCT_HTML5_LANDMARKS` | Deterministic | 15 | `<main>`, `<article>`, `<header>`, `<nav>`, `<footer>` landmark coverage |
| `STRUCT_TEXT_NOISE_RATIO` | Heuristic | 11 | Main content word share vs. template boilerplate & text-to-HTML ratio |
| `STRUCT_CHUNK_EXTRACTABILITY` | Heuristic | 16 | Section chunk word counts, heading context, list lead-in, and table headers |
| `STRUCT_CONTEXTLESS_PHRASES` | Heuristic | 5 | Deictic references across 6 languages (`low` confidence advisory) |
| `STRUCT_DUPLICATE_BLOCKS` | Deterministic | 6 | Boilerplate-filtered FNV-1a duplicate paragraph detection (>=14 words) |
| `STRUCT_IMAGES_ALT` | Deterministic | 8 | Informational image `alt` coverage, decorative `alt=""`, and `<figcaption>` |
| `STRUCT_TABLES_SEMANTIC` | Deterministic | 5 | Data `<table>` structure with `<thead>`/`<th>` headers and `<caption>` |
| `STRUCT_LISTS_SEMANTIC` | Deterministic | 5 | Native semantic `<ul>`, `<ol>`, and `<dl>` list structures |
| `STRUCT_MULTIMEDIA_ACCESS` | Deterministic | 4 | `<video>`/`<audio>` caption `<track>` elements and media `<iframe>` titles |

### 3. Entities & Knowledge Graph (`entities`)
| Rule ID | Kind | Weight | What It Checks |
| --- | --- | ---: | --- |
| `ENT_JSONLD_PRESENCE` | Deterministic | 20 | JSON-LD presence, syntax validity, entity node count, and `@id` anchors |
| `ENT_ENTITY_GRAPH` | Deterministic | 12 | Cross-entity `@id` / nested graph links (`author`, `publisher`, `brand`, `offers`) & `BreadcrumbList` |
| `ENT_SCHEMA_COMPLETENESS` | Deterministic | 16 | Tiered required vs. recommended Schema.org properties & empty field detection |
| `ENT_AUTHORITY_SAMEAS` | Deterministic | 10 | Quality of authoritative `sameAs` links (Wikidata, Wikipedia, LinkedIn, GitHub, etc.) |
| `ENT_METADATA_CONSISTENCY` | Deterministic | 16 | Alignment across `<title>`, `<h1>`, OG tags, dates, language, org host, and JSON-LD |
| `ENT_AUTHORSHIP_TRUST` | Heuristic | 14 | Profile-aware editorial author (`Person` + publisher) vs. corporate identity attribution |
| `ENT_FRESHNESS_DATES` | Deterministic/Heuristic | 12 | Profile-aware publication/update timestamps & body year-reference gap |

### 4. Clarity & Answerability (`qa`)
| Rule ID | Kind | Weight | What It Checks |
| --- | --- | ---: | --- |
| `QA_QUESTION_HEADINGS` | Heuristic | 10 | Multilingual interrogative headings & `<details>` (conditional; N/A on product/category/corporate) |
| `QA_ANSWER_BLOCKS` | Heuristic | 36 | Immediate direct answer blocks under questions OR concise H1/H2 lead summaries (22–150w) |
| `QA_FAQ_SCHEMA_ALIGNMENT` | Deterministic | 22 | Alignment between visible FAQ sections and `FAQPage` JSON-LD (conditional; N/A if absent) |
| `QA_DEFINITIONS_FORMATTING` | Heuristic | 32 | Definitional statements (6 langs), explained acronyms (`<abbr>`/inline), tables, and lists |

### 5. Agent Readiness (`agent`)
| Rule ID | Kind | Weight | What It Checks |
| --- | --- | ---: | --- |
| `AGENT_FORM_LABELS` | Deterministic | 30 | Programmatic `<label>` / ARIA names, `required`, input types/`autocomplete`, and `aria-live` |
| `AGENT_INTERACTIVE_NAMES` | Deterministic/Heuristic | 32 | Accessible names on buttons/links, ARIA stateful controls, and descriptive anchor text |
| `AGENT_TRANSACTIONAL_CLARITY` | Heuristic | 22 | Profile-aware commerce signals (price, currency, availability, Offer Schema) & policy transparency |
| `AGENT_API_INTEGRATION` | Deterministic/Heuristic | 8–16 | RSS/Atom/JSON Feeds, OpenAPI/Swagger, JSON/YAML specs, docs, `/llms.txt` (conditional; N/A on non-docs when absent) |
