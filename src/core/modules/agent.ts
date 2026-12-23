import { getDictionary } from '../dictionaries';
import type {
  AgentReport,
  AuditInput,
  NetworkReport,
  PageProfile,
  RuleResult,
  SupportedLanguage,
} from '../types';
import {
  buildSelector,
  extractMainCleanText,
  normalizeCompare,
  normalizeWhitespace,
  truncate,
} from '../utils';

function hasAccessibleInputLabel(inputEl: Element, doc: Document): boolean {
  if (normalizeWhitespace(inputEl.getAttribute('aria-label') || '').length > 0) return true;
  const labelledBy = inputEl.getAttribute('aria-labelledby');
  if (labelledBy) {
    const ok = labelledBy
      .split(/\s+/)
      .some((id) => normalizeWhitespace(doc.getElementById(id)?.textContent || '').length > 0);
    if (ok) return true;
  }
  if (inputEl.closest('label')) return true;
  const id = inputEl.getAttribute('id');
  if (id) {
    try {
      const escaped = id.replace(/["\\]/g, '\\$&');
      const label = doc.querySelector(`label[for="${escaped}"]`);
      if (label && normalizeWhitespace(label.textContent || '').length > 0) return true;
    } catch {
      // ignore selector edge cases
    }
  }
  return false;
}

function getAccessibleButtonName(btn: Element): string {
  const aria = normalizeWhitespace(btn.getAttribute('aria-label') || '');
  if (aria) return aria;
  const text = normalizeWhitespace(btn.textContent || '');
  if (text) return text;
  const title = normalizeWhitespace(btn.getAttribute('title') || '');
  if (title) return title;
  const val = normalizeWhitespace(btn.getAttribute('value') || '');
  if (val) return val;
  const imgAlt = normalizeWhitespace(btn.querySelector('img[alt]')?.getAttribute('alt') || '');
  return imgAlt;
}

export function analyzeAgentModule(
  input: AuditInput,
  lang: SupportedLanguage,
  detectedSchemaTypes: string[],
  network: NetworkReport,
  profile: PageProfile,
): {
  rules: RuleResult[];
  agent: AgentReport;
} {
  const { doc } = input;
  const dict = getDictionary(lang);
  const rules: RuleResult[] = [];

  // 1. Forms, labels, expected types & validation regions
  const forms = Array.from(doc.querySelectorAll('form'));
  const inputs = Array.from(doc.querySelectorAll('input, select, textarea')).filter((el) => {
    const type = (el.getAttribute('type') || 'text').toLowerCase();
    return !['hidden', 'submit', 'button', 'reset', 'image'].includes(type);
  });
  const labeledInputs = inputs.filter((el) => hasAccessibleInputLabel(el, doc));
  const unlabeledInputs = inputs.filter((el) => !hasAccessibleInputLabel(el, doc));
  const requiredInputs = inputs.filter(
    (el) => el.hasAttribute('required') || el.getAttribute('aria-required') === 'true',
  );
  const typedOrAutocompleteInputs = inputs.filter((el) => {
    const t = (el.getAttribute('type') || '').toLowerCase();
    return (
      Boolean(el.getAttribute('autocomplete')) ||
      ['email', 'tel', 'url', 'number', 'date', 'search', 'password', 'checkbox', 'radio'].includes(t)
    );
  });
  const ariaLiveRegions = Array.from(
    doc.querySelectorAll('[aria-live], [role="alert"], [role="status"]'),
  );

  if (inputs.length === 0) {
    rules.push({
      id: 'AGENT_FORM_LABELS',
      category: 'agent',
      status: 'not_applicable',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'informational',
      severity: 'low',
      impact: 'medium',
      effort: 'low',
      owner: 'dev',
      weight: 30,
      title: 'No interactive form inputs on this page',
      summary: 'This page contains no interactive input controls requiring programmatic form labels.',
      evidence: [`Forms: ${forms.length} | Input controls: 0`],
      recommendation: 'When adding forms, associate every control with a programmatic <label> or aria-label.',
      docRef: 'WCAG 3.3.2 / Agent Form Operability',
    });
  } else {
    const labelPct = Math.round((labeledInputs.length / inputs.length) * 100);
    rules.push({
      id: 'AGENT_FORM_LABELS',
      category: 'agent',
      status: labelPct === 100 ? 'pass' : labelPct >= 75 ? 'warn' : 'fail',
      kind: 'deterministic',
      confidence: 'high',
      findingType: labelPct === 100 ? 'informational' : 'technical_issue',
      severity: labelPct < 75 ? 'high' : 'medium',
      impact: 'high',
      effort: 'low',
      owner: 'dev',
      weight: 30,
      title:
        labelPct === 100
          ? 'All form controls have programmatic labels'
          : 'Unlabeled form controls hinder autonomous agents',
      summary: `${labeledInputs.length}/${inputs.length} (${labelPct}%) inputs have explicit labels. Semantic types/autocomplete: ${typedOrAutocompleteInputs.length}. ARIA live/error regions: ${ariaLiveRegions.length}.`,
      evidence: [
        `Labeled inputs: ${labeledInputs.length}/${inputs.length}`,
        `Explicit required fields: ${requiredInputs.length} | Typed/autocomplete: ${typedOrAutocompleteInputs.length}`,
        `ARIA live/alert regions: ${ariaLiveRegions.length}`,
        ...unlabeledInputs
          .slice(0, 4)
          .map(
            (el) =>
              `Unlabeled <${el.tagName.toLowerCase()} name="${el.getAttribute('name') || ''}" placeholder="${el.getAttribute('placeholder') || ''}">`,
          ),
      ],
      recommendation:
        labelPct === 100
          ? 'Ensure validation errors use aria-describedby and aria-live="polite" or role="alert".'
          : 'Bind every input/select/textarea to a <label for="..."> or aria-label (do not rely solely on placeholder text).',
      selector: unlabeledInputs[0] ? buildSelector(unlabeledInputs[0]) : buildSelector(forms[0]),
      docRef: 'WCAG 3.3.2 / WAI-ARIA Form Controls',
    });
  }

  // 2. Buttons, Links & ARIA interactive states
  const buttons = Array.from(
    doc.querySelectorAll('button, [role="button"], input[type="submit"], input[type="button"]'),
  );
  const namedButtons = buttons.filter((b) => getAccessibleButtonName(b).length > 0);
  const unnamedButtons = buttons.filter((b) => getAccessibleButtonName(b).length === 0);
  const ariaStateControls = Array.from(
    doc.querySelectorAll('[aria-expanded], [aria-selected], [aria-disabled], [aria-pressed], [aria-controls]'),
  );

  const links = Array.from(doc.querySelectorAll('a[href]'));
  const genericLinkSet = new Set(dict.genericLinkTexts.map((t) => normalizeCompare(t)));
  const unnamedLinks = links.filter((a) => getAccessibleButtonName(a).length === 0);
  const genericLinks = links.filter((a) => {
    const name = normalizeCompare(getAccessibleButtonName(a));
    return name.length > 0 && genericLinkSet.has(name);
  });
  const descriptiveLinksCount = Math.max(0, links.length - unnamedLinks.length - genericLinks.length);

  const btnCoverage = buttons.length > 0 ? Math.round((namedButtons.length / buttons.length) * 100) : 100;
  const linkDescriptivePct =
    links.length > 0 ? Math.round((descriptiveLinksCount / links.length) * 100) : 100;

  if (unnamedButtons.length > 0 || unnamedLinks.length > 3) {
    rules.push({
      id: 'AGENT_INTERACTIVE_NAMES',
      category: 'agent',
      status: 'fail',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'technical_issue',
      severity: 'high',
      impact: 'high',
      effort: 'low',
      owner: 'dev',
      weight: 32,
      title: 'Interactive controls missing accessible names',
      summary: `Found ${unnamedButtons.length} unnamed button(s) and ${unnamedLinks.length} unnamed link(s). Descriptive links: ${linkDescriptivePct}%. ARIA state controls: ${ariaStateControls.length}.`,
      evidence: [
        `Named buttons: ${namedButtons.length}/${buttons.length} (${btnCoverage}%)`,
        `Unnamed links: ${unnamedLinks.length} | Generic links: ${genericLinks.length}`,
        `ARIA stateful controls (expanded/selected/disabled): ${ariaStateControls.length}`,
        ...unnamedButtons.slice(0, 3).map((b) => `Unnamed button: ${buildSelector(b)}`),
      ],
      recommendation:
        'Provide visible text or aria-label on every icon-only button and link so browser agents can reliably identify controls.',
      selector: unnamedButtons[0]
        ? buildSelector(unnamedButtons[0])
        : unnamedLinks[0]
          ? buildSelector(unnamedLinks[0])
          : undefined,
      docRef: 'WCAG 4.1.2 Name, Role, Value',
    });
  } else if (genericLinks.length >= 3 || linkDescriptivePct < 80) {
    rules.push({
      id: 'AGENT_INTERACTIVE_NAMES',
      category: 'agent',
      status: 'warn',
      kind: 'heuristic',
      confidence: 'medium',
      findingType: 'opportunity',
      severity: 'low',
      impact: 'medium',
      effort: 'low',
      owner: 'content',
      weight: 32,
      title: 'Generic link anchor texts detected',
      summary: `${genericLinks.length} link(s) use vague labels ("read more", "click here"). All ${buttons.length} buttons are named.`,
      evidence: genericLinks
        .slice(0, 5)
        .map(
          (a) =>
            `Generic link: "${truncate(getAccessibleButtonName(a), 40)}" -> ${truncate(a.getAttribute('href') || '', 50)}`,
        ),
      recommendation: 'Use descriptive anchor text naming the destination resource or action.',
      selector: genericLinks[0] ? buildSelector(genericLinks[0]) : undefined,
      docRef: 'WCAG 2.4.4 Link Purpose',
    });
  } else {
    rules.push({
      id: 'AGENT_INTERACTIVE_NAMES',
      category: 'agent',
      status: 'pass',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'informational',
      severity: 'low',
      impact: 'high',
      effort: 'low',
      owner: 'dev',
      weight: 32,
      title: 'Accessible interactive controls and descriptive links',
      summary: `${namedButtons.length}/${buttons.length} buttons named; ${linkDescriptivePct}% descriptive links; ${ariaStateControls.length} ARIA stateful control(s).`,
      evidence: [
        `Buttons: ${namedButtons.length}/${buttons.length}`,
        `Descriptive links: ${descriptiveLinksCount}/${links.length}`,
        `ARIA stateful controls: ${ariaStateControls.length}`,
      ],
      recommendation: 'Maintain accessible labels, ARIA states, and keyboard focusability across interactive components.',
      docRef: 'WCAG 4.1.2 / Agent Navigation',
    });
  }

  // 3. Profile-aware Transactional & Policy Clarity
  const mainText = extractMainCleanText(doc);
  const normMain = normalizeCompare(mainText);
  const hasCurrencySymbol = /([$€£¥]|USD|EUR|GBP)\s?\d|\d\s?([$€£¥]|USD|EUR|GBP)/i.test(mainText);
  const hasPriceWord = dict.priceKeywords.some((k) => normMain.includes(normalizeCompare(k)));
  const hasPrice = hasCurrencySymbol || hasPriceWord;
  const hasCurrency = /([$€£¥]|\b(USD|EUR|GBP|CAD|AUD|CHF|MXN|BRL)\b)/i.test(mainText);
  const hasAvailability = dict.availabilityKeywords.some((k) =>
    normMain.includes(normalizeCompare(k)),
  );
  const hasProductOfferSchema =
    detectedSchemaTypes.includes('Product') ||
    detectedSchemaTypes.includes('Offer') ||
    detectedSchemaTypes.includes('AggregateOffer');

  const policyLinks = links.filter((a) => {
    const txt = normalizeCompare(getAccessibleButtonName(a));
    const href = (a.getAttribute('href') || '').toLowerCase();
    return (
      dict.policyKeywords.some((k) => txt.includes(normalizeCompare(k))) ||
      /(privacy|terms|refund|return|legal|datenschutz|privacidad|confidentialite)/i.test(href)
    );
  });
  const hasPolicyLinks = policyLinks.length > 0;
  const isCommerceContext =
    profile === 'product' || hasProductOfferSchema || (hasCurrencySymbol && hasAvailability);

  if (isCommerceContext) {
    const missingTx: string[] = [];
    if (!hasCurrency) missingTx.push('Explicit currency symbol/code');
    if (!hasProductOfferSchema) missingTx.push('Product/Offer JSON-LD schema');
    if (!hasPolicyLinks) missingTx.push('Terms/Privacy/Return policy links');

    rules.push({
      id: 'AGENT_TRANSACTIONAL_CLARITY',
      category: 'agent',
      status: missingTx.length === 0 ? 'pass' : 'warn',
      kind: 'heuristic',
      confidence: 'medium',
      findingType: missingTx.length === 0 ? 'informational' : 'opportunity',
      severity: missingTx.length >= 2 ? 'medium' : 'low',
      impact: 'high',
      effort: 'medium',
      owner: 'seo',
      weight: 22,
      title:
        missingTx.length === 0
          ? 'Clear transactional signals for commerce agents'
          : 'Incomplete transactional metadata detected',
      summary:
        missingTx.length === 0
          ? 'Price, currency, Product/Offer Schema, and policy links are exposed clearly.'
          : `Commerce context detected, missing: ${missingTx.join(', ')}.`,
      evidence: [
        `Price signal: ${hasPrice ? 'yes' : 'no'} | Currency: ${hasCurrency ? 'yes' : 'no'}`,
        `Availability: ${hasAvailability ? 'yes' : 'no'} | Product/Offer Schema: ${hasProductOfferSchema ? 'yes' : 'no'}`,
        `Policy links found: ${policyLinks.length}`,
      ],
      recommendation:
        missingTx.length === 0
          ? 'Keep Offer price, priceCurrency, and availability synchronized with visible UI.'
          : 'Expose structured Product/Offer JSON-LD (price, priceCurrency, availability) alongside clear links to shipping, returns, and terms.',
      docRef: 'Schema.org Offer / Agentic Commerce',
    });
  } else {
    rules.push({
      id: 'AGENT_TRANSACTIONAL_CLARITY',
      category: 'agent',
      status: hasPolicyLinks ? 'pass' : 'warn',
      kind: 'heuristic',
      confidence: 'medium',
      findingType: hasPolicyLinks ? 'informational' : 'opportunity',
      severity: 'low',
      impact: 'low',
      effort: 'low',
      owner: 'content',
      weight: 22,
      title: hasPolicyLinks
        ? 'Trust & policy links discoverable'
        : 'No privacy or terms policy links detected',
      summary: hasPolicyLinks
        ? `Page exposes ${policyLinks.length} legal/privacy/policy link(s) for trust transparency.`
        : 'No privacy policy or terms links were detected on this page.',
      evidence: [`Policy/legal links: ${policyLinks.length}`],
      recommendation: hasPolicyLinks
        ? 'Keep privacy and legal policy links accessible in the site footer.'
        : 'Link to your privacy policy and terms of service to strengthen transparency signals.',
      docRef: 'Trust & Policy Transparency',
    });
  }

  // 4. Machine-readable APIs, RSS/Atom/JSON Feeds & specs (conditional — never penalizes non-docs pages!)
  const openApiLinks: string[] = [];
  const jsonYamlLinks: string[] = [];
  const feedLinks: string[] = [];
  const docsLinks: string[] = [];

  for (const a of links) {
    const href = (a.getAttribute('href') || '').trim();
    const lowerHref = href.toLowerCase();
    const label = normalizeCompare(getAccessibleButtonName(a));
    if (/(openapi|swagger)/i.test(lowerHref) || /\b(openapi|swagger)\b/.test(label)) {
      openApiLinks.push(href);
    }
    if (/\.(json|ya?ml)(\?|#|$)/i.test(lowerHref)) {
      jsonYamlLinks.push(href);
    }
    if (/(rss|atom|feed\.xml|feed\.json)/i.test(lowerHref)) {
      feedLinks.push(href);
    }
    if (
      /\/(api|docs|developers?|reference|graphql|mcp)\b/i.test(lowerHref) ||
      /\b(api docs|api reference|developers|documentation|documentacion)\b/.test(label)
    ) {
      docsLinks.push(href);
    }
  }

  const machineHeadLinks = Array.from(
    doc.querySelectorAll(
      'link[type*="json" i], link[type*="yaml" i], link[type*="rss" i], link[type*="atom" i], link[rel="service-desc" i]',
    ),
  );
  machineHeadLinks.forEach((l) => {
    const href = l.getAttribute('href');
    const type = (l.getAttribute('type') || '').toLowerCase();
    if (!href) return;
    if (type.includes('rss') || type.includes('atom') || type.includes('feed')) {
      feedLinks.push(href);
    } else {
      jsonYamlLinks.push(href);
    }
  });

  const llmsTxtPresent = network.llmsTxtStatus === 'found';
  const llmsFullTxtPresent = network.llmsFullTxtStatus === 'found';
  const totalMachineSurfaces =
    openApiLinks.length +
    jsonYamlLinks.length +
    feedLinks.length +
    docsLinks.length +
    (llmsTxtPresent ? 1 : 0) +
    (llmsFullTxtPresent ? 1 : 0);

  if (totalMachineSurfaces > 0) {
    rules.push({
      id: 'AGENT_API_INTEGRATION',
      category: 'agent',
      status: 'pass',
      kind: 'deterministic',
      confidence: 'high',
      findingType: 'informational',
      severity: 'low',
      impact: 'medium',
      effort: 'medium',
      owner: 'dev',
      weight: profile === 'docs' ? 16 : 8,
      title: 'Machine-readable feeds or developer integration surfaces found',
      summary: `Detected ${feedLinks.length} RSS/Atom/JSON feed(s), ${openApiLinks.length} OpenAPI link(s), ${jsonYamlLinks.length} JSON/YAML spec(s), ${docsLinks.length} API/docs link(s)${llmsTxtPresent ? ', plus /llms.txt' : ''}.`,
      evidence: [
        ...feedLinks.slice(0, 3).map((l) => `Feed: ${l}`),
        ...openApiLinks.slice(0, 3).map((l) => `OpenAPI: ${l}`),
        ...jsonYamlLinks.slice(0, 3).map((l) => `Spec: ${l}`),
        ...docsLinks.slice(0, 3).map((l) => `Docs: ${l}`),
        ...(llmsTxtPresent ? ['/llms.txt detected'] : []),
      ],
      recommendation:
        'Keep feeds, OpenAPI/JSON specs, and developer endpoints versioned and clearly documented (availability/auth requires runtime verification).',
      docRef: 'OpenAPI / RSS & Atom / RFC 8631 / llms.txt',
    });
  } else {
    const expectsApi = profile === 'docs';
    rules.push({
      id: 'AGENT_API_INTEGRATION',
      category: 'agent',
      status: expectsApi ? 'warn' : 'not_applicable',
      kind: 'heuristic',
      confidence: 'medium',
      findingType: expectsApi ? 'opportunity' : 'informational',
      severity: 'low',
      impact: expectsApi ? 'medium' : 'low',
      effort: 'medium',
      owner: 'dev',
      weight: expectsApi ? 16 : 8,
      title: expectsApi
        ? 'No machine-readable API specs or feeds linked from documentation'
        : 'API/spec integration links optional for this page profile',
      summary: expectsApi
        ? 'No OpenAPI/Swagger specs, JSON/YAML endpoints, RSS/Atom feeds, or /llms.txt were detected.'
        : `No public API/OpenAPI specs detected (not expected for "${profile}" pages).`,
      evidence: ['OpenAPI/JSON/YAML/RSS/Atom links: 0'],
      recommendation: expectsApi
        ? 'Link machine-readable OpenAPI/Swagger specs, JSON/YAML schemas, or /llms.txt from technical documentation.'
        : 'No action required unless this site offers a public API, feed, or agent integration.',
      docRef: 'OpenAPI / RSS & Atom / llms.txt',
    });
  }

  return {
    rules,
    agent: {
      interactiveSummary: {
        formsCount: forms.length,
        inputsCount: inputs.length,
        labeledInputsCount: labeledInputs.length,
        requiredInputsCount: requiredInputs.length,
        buttonsCount: buttons.length,
        namedButtonsCount: namedButtons.length,
        linksCount: links.length,
        descriptiveLinksCount,
        ariaLiveCount: ariaLiveRegions.length,
        ariaStateControlsCount: ariaStateControls.length,
      },
      transactionalSignals: {
        hasPrice,
        hasCurrency,
        hasAvailability,
        hasPolicyLinks,
        hasProductOfferSchema,
      },
      apiSignals: {
        openApiLinks: Array.from(new Set(openApiLinks)).slice(0, 10),
        jsonYamlLinks: Array.from(new Set(jsonYamlLinks)).slice(0, 10),
        feedLinks: Array.from(new Set(feedLinks)).slice(0, 10),
        docsLinks: Array.from(new Set(docsLinks)).slice(0, 10),
        llmsTxtPresent,
        llmsFullTxtPresent,
      },
    },
  };
}
