import type {
  AuditCategory,
  AuditReport,
  PageProfile,
  PageProfileSelection,
} from '../../core/types';
import type { UiMessages } from '../../i18n/types';

interface DashboardTabProps {
  report: AuditReport;
  messages: UiMessages;
  profileOverride: PageProfileSelection;
  onChangeProfile: (next: PageProfileSelection) => void;
  onSelectCategory: (cat: AuditCategory) => void;
  onRequestOriginPermission: () => void;
  onHighlight: (selector: string) => void;
}

function scoreColor(score: number): string {
  if (score >= 80) return 'var(--sg-pass)';
  if (score >= 55) return 'var(--sg-warn)';
  return 'var(--sg-fail)';
}

const PROFILE_KEYS: PageProfile[] = [
  'article',
  'product',
  'category',
  'docs',
  'corporate',
  'general',
];

export function DashboardTab({
  report,
  messages,
  profileOverride,
  onChangeProfile,
  onSelectCategory,
  onRequestOriginPermission,
  onHighlight,
}: DashboardTabProps) {
  const global = report.scores.global;
  const techQuality = report.scores.technicalQuality;
  const blockers = report.scores.criticalBlockers;
  const radius = 40;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (global / 100) * circumference;

  const axisList: Array<{ key: AuditCategory; label: string }> = [
    { key: 'access', label: messages.tabs.access },
    { key: 'structure', label: messages.tabs.structure },
    { key: 'entities', label: messages.tabs.entities },
    { key: 'qa', label: messages.tabs.qa },
    { key: 'agent', label: messages.tabs.agent },
  ];

  const citeLabel =
    report.scores.citeReadyStatus === 'ready'
      ? messages.citeReady.ready
      : report.scores.citeReadyStatus === 'caution'
        ? messages.citeReady.caution
        : messages.citeReady.blocked;

  const detectedLabel = messages.dashboard.profiles[report.profile.detected];

  return (
    <div>
      {/* Page Profile Auto-Classifier + Manual Override Bar */}
      <div class="sg-profile-bar">
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
          <strong>{messages.dashboard.pageProfileLabel}:</strong>
          <select
            class="sg-select"
            style={{ width: 'auto', padding: '4px 8px' }}
            value={profileOverride}
            onChange={(e) =>
              onChangeProfile((e.target as HTMLSelectElement).value as PageProfileSelection)
            }
          >
            <option value="auto">
              {messages.dashboard.profileAuto} ({detectedLabel})
            </option>
            {PROFILE_KEYS.map((key) => (
              <option key={key} value={key}>
                {messages.dashboard.profiles[key]}
              </option>
            ))}
          </select>
          <span class="sg-meta-tag">
            {messages.ruleCard.confidence}: {report.profile.confidence}
          </span>
        </div>
        {report.profile.signals[0] && (
          <span style={{ fontSize: '0.82em', color: 'var(--sg-text-muted)' }}>
            {report.profile.signals[0]}
          </span>
        )}
      </div>

      {!report.meta.networkPermissionGranted && report.meta.origin && (
        <div class="sg-banner">
          <div style={{ flex: '1 1 240px', fontSize: '0.9em' }}>
            {messages.dashboard.deepNetworkBanner}
          </div>
          <button
            class="sg-btn sg-btn-primary sg-btn-sm"
            type="button"
            onClick={onRequestOriginPermission}
          >
            {messages.dashboard.grantOriginPermission}
          </button>
        </div>
      )}

      {/* Critical Blocker Gates Alert */}
      {blockers.length > 0 && (
        <section class="sg-blocker-card">
          <div style={{ fontWeight: 800, color: 'var(--sg-fail)', marginBottom: '6px' }}>
            ⛔ {messages.dashboard.criticalBlockersTitle} ({blockers.length})
          </div>
          {blockers.map((b) => (
            <div key={b.ruleId} style={{ marginBottom: '6px', fontSize: '0.9em' }}>
              <div>
                <strong>{b.title}</strong> (<span class="sg-code">{b.ruleId}</span>) — {b.reason}
              </div>
              <div style={{ color: 'var(--sg-text-muted)', marginTop: '2px' }}>
                <strong>{messages.dashboard.howToLiftBlock}:</strong> {b.remediation}
              </div>
            </div>
          ))}
        </section>
      )}

      <div class="sg-grid-2">
        {/* Global Score & Cite-Ready Hero */}
        <section class="sg-card">
          <h2 class="sg-card-title">
            <span>{messages.dashboard.globalScore}</span>
            <span class={`sg-pill sg-pill-${report.scores.citeReadyStatus}`}>{citeLabel}</span>
          </h2>
          <div class="sg-hero">
            <div class="sg-gauge">
              <svg width="96" height="96" viewBox="0 0 96 96">
                <circle
                  cx="48"
                  cy="48"
                  r={radius}
                  fill="none"
                  stroke="var(--sg-surface-2)"
                  stroke-width="9"
                />
                <circle
                  cx="48"
                  cy="48"
                  r={radius}
                  fill="none"
                  stroke={scoreColor(global)}
                  stroke-width="9"
                  stroke-linecap="round"
                  stroke-dasharray={circumference}
                  stroke-dashoffset={dashOffset}
                />
              </svg>
              <div class="sg-gauge-value" style={{ color: scoreColor(global) }}>
                {global}
                <span class="sg-gauge-sub">/ 100</span>
              </div>
            </div>

            <div style={{ flex: 1, minWidth: '170px' }}>
              <div style={{ fontWeight: 700, marginBottom: '4px' }}>
                {messages.citeReady.label}
                {blockers.length > 0 && (
                  <span
                    class="sg-meta-tag"
                    style={{ marginLeft: '6px', fontWeight: 600 }}
                  >
                    {messages.dashboard.technicalQuality}: {techQuality}/100
                  </span>
                )}
              </div>
              <ul class="sg-evidence-list" style={{ marginTop: 0 }}>
                {report.scores.citeReadyReasons.map((reason, idx) => (
                  <li key={idx}>{reason}</li>
                ))}
              </ul>
              {report.meta.networkPermissionGranted && (
                <span class="sg-pill sg-pill-pass" style={{ marginTop: '4px' }}>
                  ✓ {messages.dashboard.permissionGrantedBadge}
                </span>
              )}
            </div>
          </div>
        </section>

        {/* Axis Breakdown */}
        <section class="sg-card">
          <h2 class="sg-card-title">{messages.dashboard.axisBreakdown}</h2>
          <div>
            {axisList.map(({ key, label }) => {
              const cat = report.scores.categories[key];
              return (
                <div
                  key={key}
                  class="sg-axis-row"
                  onClick={() => onSelectCategory(key)}
                  role="button"
                  tabIndex={0}
                >
                  <div class="sg-axis-head">
                    <span>{label}</span>
                    <span style={{ color: scoreColor(cat.score) }}>
                      {cat.score}/100{' '}
                      <span
                        style={{
                          color: 'var(--sg-text-muted)',
                          fontWeight: 500,
                          fontSize: '0.85em',
                        }}
                      >
                        ({cat.passCount}✓ {cat.warnCount}! {cat.failCount}✕
                        {cat.unverifiedCount > 0 ? ` ${cat.unverifiedCount}?` : ''}
                        {cat.notApplicableCount > 0 ? ` ${cat.notApplicableCount}–` : ''})
                      </span>
                    </span>
                  </div>
                  <div class="sg-bar-track">
                    <div
                      class="sg-bar-fill"
                      style={{
                        width: `${cat.score}%`,
                        background: scoreColor(cat.score),
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* Audit Coverage Transparency Card */}
      <section class="sg-card">
        <h2 class="sg-card-title">{messages.dashboard.coverageTitle}</h2>
        <div class="sg-coverage-pills">
          <span class={`sg-pill ${report.coverage.liveDomInspected ? 'sg-pill-pass' : 'sg-pill-fail'}`}>
            {report.coverage.liveDomInspected ? '✓' : '✕'} Live DOM
          </span>
          <span class={`sg-pill ${report.coverage.initialHtmlFetched ? 'sg-pill-pass' : 'sg-pill-unverified'}`}>
            {report.coverage.initialHtmlFetched ? '✓' : '?'} Initial HTML
          </span>
          <span class={`sg-pill ${report.coverage.robotsTxtChecked ? 'sg-pill-pass' : 'sg-pill-unverified'}`}>
            {report.coverage.robotsTxtChecked ? '✓' : '?'} robots.txt
          </span>
          <span class={`sg-pill ${report.coverage.llmsTxtChecked ? 'sg-pill-pass' : 'sg-pill-unverified'}`}>
            {report.coverage.llmsTxtChecked ? '✓' : '?'} llms.txt
          </span>
          <span class={`sg-pill ${report.coverage.sitemapChecked ? 'sg-pill-pass' : 'sg-pill-unverified'}`}>
            {report.coverage.sitemapChecked ? '✓' : '?'} Sitemap
          </span>
          <span class={`sg-pill ${report.coverage.httpHeadersCaptured ? 'sg-pill-pass' : 'sg-pill-unverified'}`}>
            {report.coverage.httpHeadersCaptured ? '✓' : '?'} HTTP Headers
          </span>
          <span class="sg-meta-tag">JSON-LD: {report.coverage.jsonLdBlocksParsed}</span>
          <span class="sg-meta-tag">Headings: {report.coverage.headingsAnalyzed}</span>
          <span class="sg-meta-tag">Chunks: {report.coverage.chunksAnalyzed}</span>
        </div>
      </section>

      {/* Top 3 Strengths & Improvements */}
      <div class="sg-grid-2">
        <section class="sg-card">
          <h2 class="sg-card-title">{messages.dashboard.topStrengths}</h2>
          {report.highlights.topStrengths.length === 0 ? (
            <p style={{ color: 'var(--sg-text-muted)', margin: 0 }}>{messages.dashboard.noStrengths}</p>
          ) : (
            report.highlights.topStrengths.map((r) => (
              <div key={r.id} class="sg-rule sg-rule-pass" style={{ marginBottom: '8px' }}>
                <div class="sg-rule-title">{r.title}</div>
                <div style={{ fontSize: '0.88em', color: 'var(--sg-text-muted)', marginTop: '3px' }}>
                  {r.summary}
                </div>
              </div>
            ))
          )}
        </section>

        <section class="sg-card">
          <h2 class="sg-card-title">{messages.dashboard.topImprovements}</h2>
          {report.highlights.topImprovements.length === 0 ? (
            <p style={{ color: 'var(--sg-text-muted)', margin: 0 }}>
              {messages.dashboard.noImprovements}
            </p>
          ) : (
            report.highlights.topImprovements.map((r) => (
              <div key={r.id} class={`sg-rule sg-rule-${r.status}`} style={{ marginBottom: '8px' }}>
                <div class="sg-rule-head">
                  <div class="sg-rule-title">{r.title}</div>
                  <span class={`sg-pill sg-pill-${r.status}`}>{r.status}</span>
                </div>
                <div style={{ fontSize: '0.88em', marginTop: '4px' }}>{r.recommendation}</div>
                <div class="sg-rule-meta">
                  <span class="sg-meta-tag">
                    {messages.ruleCard.confidence}: {r.confidence}
                  </span>
                  <span class="sg-meta-tag">
                    {messages.ruleCard.impact}: {r.impact}
                  </span>
                  <span class="sg-meta-tag">
                    {messages.ruleCard.effort}: {r.effort}
                  </span>
                  <span class="sg-meta-tag">
                    {messages.ruleCard.owner}: {r.owner}
                  </span>
                  {r.selector && r.selector !== 'document' && r.selector !== 'head' && (
                    <button
                      class="sg-btn sg-btn-sm"
                      type="button"
                      onClick={() => onHighlight(r.selector!)}
                    >
                      ⌖ {messages.ruleCard.highlight}
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </section>
      </div>

      {/* Page Metadata Strip */}
      <section class="sg-card">
        <h2 class="sg-card-title">{messages.dashboard.pageMeta}</h2>
        <div style={{ marginBottom: '8px', wordBreak: 'break-all', fontSize: '0.88em' }}>
          <strong>{report.meta.title || '(Untitled)'}</strong> —{' '}
          <span class="sg-code">{report.meta.url}</span>
        </div>
        <div class="sg-grid-auto">
          <div class="sg-stat">
            <div class="sg-stat-val">{report.meta.detectedLanguage.toUpperCase()}</div>
            <div class="sg-stat-label">
              {messages.dashboard.detectedLang} ({messages.dashboard.declaredLang}:{' '}
              {report.meta.declaredLanguage || '—'})
            </div>
          </div>
          <div class="sg-stat">
            <div class="sg-stat-val">
              {report.extractability.metrics.mainWords} / {report.extractability.metrics.totalWords}
            </div>
            <div class="sg-stat-label">{messages.dashboard.wordsMainTotal}</div>
          </div>
          <div class="sg-stat">
            <div class="sg-stat-val">{report.entities.detectedTypes.length}</div>
            <div class="sg-stat-label">
              {messages.dashboard.schemaTypes}:{' '}
              {report.entities.detectedTypes.slice(0, 3).join(', ') || '—'}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
