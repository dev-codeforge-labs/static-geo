export type SupportedLanguage = 'en' | 'es' | 'fr' | 'de' | 'it' | 'pt';

export type AuditCategory = 'access' | 'structure' | 'entities' | 'qa' | 'agent';

export type RuleStatus = 'pass' | 'warn' | 'fail' | 'unverified' | 'not_applicable';

export type RuleKind = 'deterministic' | 'heuristic';

export type ConfidenceLevel = 'high' | 'medium' | 'low';

export type FindingType = 'technical_issue' | 'opportunity' | 'informational';

export type PriorityLevel = 'high' | 'medium' | 'low';

export type EffortLevel = 'low' | 'medium' | 'high';

export type OwnerRole = 'seo' | 'content' | 'dev';

export type CiteReadyStatus = 'ready' | 'caution' | 'blocked';

export type PageProfile = 'article' | 'product' | 'category' | 'docs' | 'corporate' | 'general';

export type PageProfileSelection = 'auto' | PageProfile;

export interface PageProfileInfo {
  detected: PageProfile;
  active: PageProfile;
  isOverride: boolean;
  confidence: ConfidenceLevel;
  signals: string[];
}

export interface RuleResult {
  id: string;
  category: AuditCategory;
  status: RuleStatus;
  kind: RuleKind;
  confidence: ConfidenceLevel;
  findingType: FindingType;
  severity: PriorityLevel;
  impact: PriorityLevel;
  effort: EffortLevel;
  owner: OwnerRole;
  weight: number;
  title: string;
  summary: string;
  evidence: string[];
  recommendation: string;
  selector?: string;
  docRef?: string;
}

export interface CriticalBlocker {
  ruleId: string;
  title: string;
  reason: string;
  remediation: string;
}

export interface AuditCoverage {
  liveDomInspected: boolean;
  initialHtmlFetched: boolean;
  robotsTxtChecked: boolean;
  llmsTxtChecked: boolean;
  sitemapChecked: boolean;
  httpHeadersCaptured: boolean;
  jsonLdBlocksParsed: number;
  chunksAnalyzed: number;
  headingsAnalyzed: number;
  notes: string[];
}

export interface HeadingNode {
  level: number;
  text: string;
  selector: string;
  isGeneric: boolean;
  isQuestion: boolean;
  skippedFrom?: number;
}

export interface ContentChunk {
  id: string;
  headingLevel: number;
  headingText: string;
  selector: string;
  wordCount: number;
  paragraphCount: number;
  listCount: number;
  tableCount: number;
  status: 'good' | 'review' | 'poor';
  issues: string[];
  preview: string;
}

export interface ExtractabilityReport {
  headings: HeadingNode[];
  chunks: ContentChunk[];
  metrics: {
    totalWords: number;
    mainWords: number;
    textToHtmlRatio: number;
    semanticCoveragePct: number;
    avgParagraphWords: number;
    maxParagraphWords: number;
    duplicateBlockCount: number;
    imageCount: number;
    altCoveragePct: number;
    figcaptionCount: number;
    linkCount: number;
    descriptiveLinkPct: number;
    tableCount: number;
    listCount: number;
    videoAudioCount: number;
  };
}

export interface JsonLdSummary {
  index: number;
  types: string[];
  id?: string;
  name?: string;
  validJson: boolean;
  sameAs: string[];
  missingRequiredFields: string[];
  missingRecommendedFields: string[];
  rawError?: string;
}

export interface ConsistencyRow {
  field: string;
  sourceA: string;
  valueA: string;
  sourceB: string;
  valueB: string;
  status: 'match' | 'partial' | 'mismatch' | 'missing';
}

export interface EntitiesReport {
  jsonLdBlocks: JsonLdSummary[];
  detectedTypes: string[];
  entityCount: number;
  linkedRelationsCount: number;
  hasBreadcrumbSchema: boolean;
  sameAsLinks: string[];
  authoritySameAsCount: number;
  visibleAuthor?: string;
  visiblePublishedDate?: string;
  visibleModifiedDate?: string;
  consistencyMatrix: ConsistencyRow[];
}

export interface QuestionAnswerBlock {
  question: string;
  selector: string;
  source: 'heading' | 'details' | 'faq-schema';
  hasDirectAnswer: boolean;
  answerWordCount: number;
  answerPreview: string;
  status: 'good' | 'review' | 'missing';
}

export interface QaReport {
  questionBlocks: QuestionAnswerBlock[];
  leadAnswerSections: number;
  faqSchemaCount: number;
  definitionCount: number;
  acronymCount: number;
  comparisonTableCount: number;
  proceduralListCount: number;
}

export interface AgentReport {
  interactiveSummary: {
    formsCount: number;
    inputsCount: number;
    labeledInputsCount: number;
    requiredInputsCount: number;
    buttonsCount: number;
    namedButtonsCount: number;
    linksCount: number;
    descriptiveLinksCount: number;
    ariaLiveCount: number;
    ariaStateControlsCount: number;
  };
  transactionalSignals: {
    hasPrice: boolean;
    hasCurrency: boolean;
    hasAvailability: boolean;
    hasPolicyLinks: boolean;
    hasProductOfferSchema: boolean;
  };
  apiSignals: {
    openApiLinks: string[];
    jsonYamlLinks: string[];
    feedLinks: string[];
    docsLinks: string[];
    llmsTxtPresent: boolean;
    llmsFullTxtPresent: boolean;
  };
}

export type AiBotPurpose = 'training' | 'search' | 'retrieval';

export interface AiBotRuleStatus {
  userAgent: string;
  vendor: string;
  purpose: AiBotPurpose;
  status: 'allowed' | 'disallowed' | 'unspecified';
  matchedRule?: string;
}

export interface ResourceProbe {
  url: string;
  status: 'found' | 'missing' | 'unverified';
  httpStatus?: number;
  body?: string;
  headers?: Record<string, string>;
  error?: string;
  /** True when `body` was cut at the size cap, so absent content proves nothing. */
  truncated?: boolean;
}

export interface NetworkSnapshot {
  permissionGranted: boolean;
  pageHeaders?: Record<string, string>;
  pageHttpStatus?: number;
  initialHtml?: ResourceProbe;
  robotsTxt?: ResourceProbe;
  llmsTxt?: ResourceProbe;
  llmsFullTxt?: ResourceProbe;
  sitemap?: ResourceProbe;
}

export interface NetworkReport {
  permissionGranted: boolean;
  robotsStatus: 'found' | 'missing' | 'unverified';
  aiBots: AiBotRuleStatus[];
  llmsTxtStatus: 'found' | 'missing' | 'unverified';
  llmsFullTxtStatus: 'found' | 'missing' | 'unverified';
  sitemapStatus: 'found' | 'missing' | 'unverified';
  sitemapUrl?: string;
  sitemapHasLastmod?: boolean;
  initialHtmlStatus: 'fetched' | 'unverified';
  jsContentDeltaPct?: number;
  mainHtmlAvailablePct?: number;
  mainJsDeltaPct?: number;
  initialMainWords?: number;
  renderedMainWords?: number;
  initialH1Present?: boolean;
  renderedH1Present?: boolean;
  initialJsonLdCount?: number;
  renderedJsonLdCount?: number;
  headers: {
    xRobotsTag?: string;
    contentType?: string;
    hsts?: string;
    csp?: string;
    link?: string;
  };
}

export interface DomExtraMetrics {
  hiddenTextRatioPct: number;
  hasBlockingOverlay: boolean;
  overlaySelector?: string;
  renderedTextLength: number;
  rawHtmlLength: number;
}

export interface AuditInput {
  url: string;
  doc: Document;
  network?: NetworkSnapshot;
  domExtras?: DomExtraMetrics;
  pageProfileOverride?: PageProfileSelection;
  targetBrowser?: 'chrome' | 'firefox' | 'cli';
  version?: string;
}

export interface CategoryScore {
  category: AuditCategory;
  score: number;
  passCount: number;
  warnCount: number;
  failCount: number;
  unverifiedCount: number;
  notApplicableCount: number;
}

export interface AuditReport {
  meta: {
    url: string;
    origin: string;
    title: string;
    declaredLanguage: string;
    detectedLanguage: SupportedLanguage;
    auditedAt: string;
    version: string;
    targetBrowser: string;
    networkPermissionGranted: boolean;
  };
  profile: PageProfileInfo;
  coverage: AuditCoverage;
  scores: {
    global: number;
    technicalQuality: number;
    categories: Record<AuditCategory, CategoryScore>;
    citeReadyStatus: CiteReadyStatus;
    citeReadyReasons: string[];
    criticalBlockers: CriticalBlocker[];
  };
  highlights: {
    topStrengths: RuleResult[];
    topImprovements: RuleResult[];
  };
  rules: RuleResult[];
  network: NetworkReport;
  extractability: ExtractabilityReport;
  entities: EntitiesReport;
  qa: QaReport;
  agent: AgentReport;
}

export interface ComparisonDelta {
  urlA: string;
  urlB: string;
  globalA: number;
  globalB: number;
  globalDiff: number;
  categories: Array<{
    category: AuditCategory;
    scoreA: number;
    scoreB: number;
    diff: number;
  }>;
  schemaOnlyInA: string[];
  schemaOnlyInB: string[];
}
