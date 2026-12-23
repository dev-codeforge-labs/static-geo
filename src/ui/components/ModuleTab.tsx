import { useState } from 'preact/hooks';
import type { AuditCategory, AuditReport, RuleKind, RuleStatus } from '../../core/types';
import type { UiMessages } from '../../i18n/types';
import { RuleCard } from './RuleCard';

interface ModuleTabProps {
  category: AuditCategory;
  report: AuditReport;
  messages: UiMessages;
  onHighlight: (selector: string) => void;
}

export function ModuleTab({ category, report, messages, onHighlight }: ModuleTabProps) {
  const [statusFilter, setStatusFilter] = useState<'all' | RuleStatus>('all');
  const [kindFilter, setKindFilter] = useState<'all' | RuleKind>('all');

  const categoryRules = report.rules.filter((r) => r.category === category);
  const filteredRules = categoryRules.filter((r) => {
    if (statusFilter !== 'all' && r.status !== statusFilter) return false;
    if (kindFilter !== 'all' && r.kind !== kindFilter) return false;
    return true;
  });

  const renderSpecializedPanel = () => {
    if (category === 'access') {
      const net = report.network;
      const purposeLabel = (p: 'training' | 'search' | 'retrieval') =>
        p === 'training'
          ? messages.accessView.purposeTraining
          : p === 'search'
            ? messages.accessView.purposeSearch
            : messages.accessView.purposeRetrieval;

      return (
        <div class="sg-grid-2">
          <section class="sg-card">
            <h3 class="sg-card-title">{messages.accessView.resourcesTitle}</h3>
            <div class="sg-grid-auto">
              <div class="sg-stat">
                <div class="sg-stat-val">{net.robotsStatus}</div>
                <div class="sg-stat-label">/robots.txt</div>
              </div>
              <div class="sg-stat">
                <div class="sg-stat-val">{net.llmsTxtStatus}</div>
                <div class="sg-stat-label">/llms.txt</div>
              </div>
              <div class="sg-stat">
                <div class="sg-stat-val">{net.sitemapStatus}</div>
                <div class="sg-stat-label">Sitemap</div>
              </div>
              <div class="sg-stat">
                <div class="sg-stat-val">
                  {net.mainHtmlAvailablePct !== undefined ? `${net.mainHtmlAvailablePct}%` : '—'}
                </div>
                <div class="sg-stat-label">Main in Initial HTML</div>
              </div>
              <div class="sg-stat">
                <div class="sg-stat-val">
                  {net.mainJsDeltaPct !== undefined ? `${net.mainJsDeltaPct}%` : '—'}
                </div>
                <div class="sg-stat-label">{messages.accessView.jsDelta}</div>
              </div>
            </div>
          </section>

          <section class="sg-card">
            <h3 class="sg-card-title">{messages.accessView.aiBotsTitle}</h3>
            <div class="sg-table-wrap">
              <table class="sg-table">
                <thead>
                  <tr>
                    <th>{messages.accessView.botAgent}</th>
                    <th>{messages.accessView.botVendor}</th>
                    <th>{messages.accessView.botPurpose}</th>
                    <th>{messages.accessView.botStatus}</th>
                  </tr>
                </thead>
                <tbody>
                  {net.aiBots.map((bot) => (
                    <tr key={bot.userAgent}>
                      <td>
                        <span class="sg-code">{bot.userAgent}</span>
                      </td>
                      <td>{bot.vendor}</td>
                      <td>{purposeLabel(bot.purpose)}</td>
                      <td>
                        <span
                          class={`sg-pill ${
                            bot.status === 'allowed'
                              ? 'sg-pill-pass'
                              : bot.status === 'disallowed'
                                ? bot.purpose === 'training'
                                  ? 'sg-pill-warn'
                                  : 'sg-pill-fail'
                                : 'sg-pill-unverified'
                          }`}
                        >
                          {bot.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      );
    }

    if (category === 'structure') {
      const ext = report.extractability;
      const goodChunks = ext.chunks.filter((c) => c.status === 'good').length;
      const goodPct = ext.chunks.length > 0 ? Math.round((goodChunks / ext.chunks.length) * 100) : 0;

      return (
        <>
          <section class="sg-card">
            <h3 class="sg-card-title">{messages.extractView.metricsTitle}</h3>
            <div class="sg-grid-auto">
              <div class="sg-stat">
                <div class="sg-stat-val">{goodPct}%</div>
                <div class="sg-stat-label">
                  {goodChunks}/{ext.chunks.length} {messages.extractView.goodChunks}
                </div>
              </div>
              <div class="sg-stat">
                <div class="sg-stat-val">{ext.metrics.mainWords}</div>
                <div class="sg-stat-label">
                  Main {messages.extractView.words} (Ratio {ext.metrics.textToHtmlRatio}%)
                </div>
              </div>
              <div class="sg-stat">
                <div class="sg-stat-val">{ext.metrics.avgParagraphWords}</div>
                <div class="sg-stat-label">
                  Avg / Max {ext.metrics.maxParagraphWords}w
                </div>
              </div>
              <div class="sg-stat">
                <div class="sg-stat-val">{ext.metrics.altCoveragePct}%</div>
                <div class="sg-stat-label">
                  ALT ({ext.metrics.imageCount} imgs · {ext.metrics.figcaptionCount} captions)
                </div>
              </div>
              <div class="sg-stat">
                <div class="sg-stat-val">
                  {ext.metrics.tableCount} / {ext.metrics.listCount}
                </div>
                <div class="sg-stat-label">Tables / Lists</div>
              </div>
            </div>
          </section>

          <div class="sg-grid-2">
            {/* Heading Outline */}
            <section class="sg-card">
              <h3 class="sg-card-title">{messages.extractView.headingTreeTitle}</h3>
              {ext.headings.length === 0 ? (
                <p style={{ color: 'var(--sg-text-muted)', margin: 0 }}>No headings detected.</p>
              ) : (
                <div style={{ maxHeight: '280px', overflowY: 'auto' }}>
                  {ext.headings.map((h, i) => (
                    <div
                      key={i}
                      class="sg-heading-item"
                      style={{ paddingLeft: `${(h.level - 1) * 14 + 6}px` }}
                      onClick={() => onHighlight(h.selector)}
                      title={h.selector}
                    >
                      <span
                        style={{
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        <span class="sg-code" style={{ marginRight: '6px' }}>
                          H{h.level}
                        </span>
                        {h.text}
                      </span>
                      <span style={{ display: 'flex', gap: '4px', flexShrink: 0 }}>
                        {h.isGeneric && (
                          <span class="sg-pill sg-pill-warn">
                            {messages.extractView.genericBadge}
                          </span>
                        )}
                        {h.isQuestion && (
                          <span class="sg-pill sg-pill-pass">
                            {messages.extractView.questionBadge}
                          </span>
                        )}
                        {h.skippedFrom && (
                          <span class="sg-pill sg-pill-fail">
                            {messages.extractView.skippedBadge}
                          </span>
                        )}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Chunk Extractability Simulator */}
            <section class="sg-card">
              <h3 class="sg-card-title">{messages.extractView.chunksTitle}</h3>
              <div style={{ maxHeight: '280px', overflowY: 'auto' }}>
                {ext.chunks.map((c) => (
                  <div
                    key={c.id}
                    class={`sg-rule sg-rule-${c.status === 'good' ? 'pass' : c.status === 'review' ? 'warn' : 'fail'}`}
                    style={{ marginBottom: '8px', padding: '8px 10px' }}
                  >
                    <div class="sg-rule-head">
                      <strong style={{ fontSize: '0.9em' }}>
                        {c.headingLevel > 0 ? `H${c.headingLevel}: ` : ''}
                        {c.headingText}
                      </strong>
                      <span class={`sg-pill sg-pill-${c.status}`}>
                        {c.wordCount} {messages.extractView.words}
                      </span>
                    </div>
                    <div
                      style={{
                        fontSize: '0.84em',
                        color: 'var(--sg-text-muted)',
                        marginTop: '4px',
                      }}
                    >
                      {c.preview}
                    </div>
                    {c.issues.length > 0 && (
                      <div style={{ fontSize: '0.8em', color: 'var(--sg-warn)', marginTop: '4px' }}>
                        {c.issues.join(' · ')}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          </div>
        </>
      );
    }

    if (category === 'entities') {
      const ent = report.entities;
      return (
        <>
          <section class="sg-card">
            <div class="sg-grid-auto">
              <div class="sg-stat">
                <div class="sg-stat-val">{ent.entityCount}</div>
                <div class="sg-stat-label">Entity Nodes</div>
              </div>
              <div class="sg-stat">
                <div class="sg-stat-val">{ent.linkedRelationsCount}</div>
                <div class="sg-stat-label">Graph Links (@id/rel)</div>
              </div>
              <div class="sg-stat">
                <div class="sg-stat-val">{ent.authoritySameAsCount}</div>
                <div class="sg-stat-label">Authority sameAs</div>
              </div>
              <div class="sg-stat">
                <div class="sg-stat-val">{ent.hasBreadcrumbSchema ? 'Yes' : 'No'}</div>
                <div class="sg-stat-label">BreadcrumbList</div>
              </div>
            </div>
          </section>

          <div class="sg-grid-2">
            <section class="sg-card">
              <h3 class="sg-card-title">{messages.entitiesView.schemaTitle}</h3>
              {ent.jsonLdBlocks.length === 0 ? (
                <p style={{ color: 'var(--sg-text-muted)', margin: 0 }}>
                  {messages.entitiesView.noSchema}
                </p>
              ) : (
                ent.jsonLdBlocks.map((b) => (
                  <div
                    key={b.index}
                    class={`sg-rule ${b.validJson ? 'sg-rule-pass' : 'sg-rule-fail'}`}
                    style={{ marginBottom: '8px', padding: '8px 10px' }}
                  >
                    <div class="sg-rule-head">
                      <strong>
                        Block #{b.index}: {b.types.join(', ') || '(Unknown type)'}
                      </strong>
                      <span class={`sg-pill ${b.validJson ? 'sg-pill-pass' : 'sg-pill-fail'}`}>
                        {b.validJson ? 'Valid JSON' : 'Invalid JSON'}
                      </span>
                    </div>
                    {b.name && <div style={{ fontSize: '0.86em' }}>Name: {b.name}</div>}
                    {b.id && (
                      <div style={{ fontSize: '0.82em', color: 'var(--sg-text-muted)' }}>
                        @id: <span class="sg-code">{b.id}</span>
                      </div>
                    )}
                    {b.missingRequiredFields.length > 0 && (
                      <div style={{ fontSize: '0.82em', color: 'var(--sg-fail)', marginTop: '4px' }}>
                        Required missing: {b.missingRequiredFields.join(', ')}
                      </div>
                    )}
                    {b.missingRecommendedFields.length > 0 && (
                      <div style={{ fontSize: '0.82em', color: 'var(--sg-warn)', marginTop: '3px' }}>
                        Recommended missing: {b.missingRecommendedFields.join(', ')}
                      </div>
                    )}
                  </div>
                ))
              )}
              {ent.sameAsLinks.length > 0 && (
                <div style={{ marginTop: '10px' }}>
                  <strong style={{ fontSize: '0.85em' }}>{messages.entitiesView.sameAsTitle}</strong>
                  <ul class="sg-evidence-list">
                    {ent.sameAsLinks.map((url, idx) => (
                      <li key={idx}>
                        <span class="sg-code">{url}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>

            <section class="sg-card">
              <h3 class="sg-card-title">{messages.entitiesView.consistencyTitle}</h3>
              <div class="sg-table-wrap">
                <table class="sg-table">
                  <thead>
                    <tr>
                      <th>{messages.entitiesView.field}</th>
                      <th>Source A</th>
                      <th>Source B</th>
                      <th>{messages.entitiesView.status}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ent.consistencyMatrix.map((row, i) => (
                      <tr key={i}>
                        <td>
                          <strong>{row.field}</strong>
                        </td>
                        <td>
                          <div style={{ fontSize: '0.78em', color: 'var(--sg-text-muted)' }}>
                            {row.sourceA}
                          </div>
                          {row.valueA}
                        </td>
                        <td>
                          <div style={{ fontSize: '0.78em', color: 'var(--sg-text-muted)' }}>
                            {row.sourceB}
                          </div>
                          {row.valueB}
                        </td>
                        <td>
                          <span class={`sg-pill sg-pill-${row.status}`}>{row.status}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        </>
      );
    }

    if (category === 'qa') {
      const qa = report.qa;
      return (
        <>
          <section class="sg-card">
            <div class="sg-grid-auto">
              <div class="sg-stat">
                <div class="sg-stat-val">{qa.leadAnswerSections}</div>
                <div class="sg-stat-label">Lead Summary Blocks</div>
              </div>
              <div class="sg-stat">
                <div class="sg-stat-val">{qa.questionBlocks.length}</div>
                <div class="sg-stat-label">Q&amp;A Blocks</div>
              </div>
              <div class="sg-stat">
                <div class="sg-stat-val">{qa.definitionCount}</div>
                <div class="sg-stat-label">{messages.qaView.definitions}</div>
              </div>
              <div class="sg-stat">
                <div class="sg-stat-val">{qa.acronymCount}</div>
                <div class="sg-stat-label">{messages.qaView.acronyms}</div>
              </div>
              <div class="sg-stat">
                <div class="sg-stat-val">{qa.comparisonTableCount}</div>
                <div class="sg-stat-label">{messages.qaView.tables}</div>
              </div>
              <div class="sg-stat">
                <div class="sg-stat-val">{qa.proceduralListCount}</div>
                <div class="sg-stat-label">{messages.qaView.lists}</div>
              </div>
              <div class="sg-stat">
                <div class="sg-stat-val">{qa.faqSchemaCount}</div>
                <div class="sg-stat-label">{messages.qaView.faqSchema}</div>
              </div>
            </div>
          </section>

          <section class="sg-card">
            <h3 class="sg-card-title">{messages.qaView.questionsTitle}</h3>
            {qa.questionBlocks.length === 0 ? (
              <p style={{ color: 'var(--sg-text-muted)', margin: 0 }}>{messages.qaView.noQuestions}</p>
            ) : (
              qa.questionBlocks.map((q, idx) => (
                <div
                  key={idx}
                  class={`sg-rule sg-rule-${q.status === 'good' ? 'pass' : q.status === 'review' ? 'warn' : 'fail'}`}
                  style={{ marginBottom: '8px', padding: '8px 10px' }}
                >
                  <div class="sg-rule-head">
                    <strong>{q.question}</strong>
                    <span
                      class={`sg-pill sg-pill-${q.status === 'good' ? 'pass' : q.status === 'review' ? 'warn' : 'fail'}`}
                    >
                      {q.answerWordCount} {messages.extractView.words}
                    </span>
                  </div>
                  <div style={{ fontSize: '0.85em', color: 'var(--sg-text-muted)', marginTop: '4px' }}>
                    {q.answerPreview}
                  </div>
                </div>
              ))
            )}
          </section>
        </>
      );
    }

    if (category === 'agent') {
      const ag = report.agent;
      return (
        <div class="sg-grid-2">
          <section class="sg-card">
            <h3 class="sg-card-title">{messages.agentView.interactiveTitle}</h3>
            <div class="sg-grid-auto">
              <div class="sg-stat">
                <div class="sg-stat-val">{ag.interactiveSummary.formsCount}</div>
                <div class="sg-stat-label">{messages.agentView.forms}</div>
              </div>
              <div class="sg-stat">
                <div class="sg-stat-val">
                  {ag.interactiveSummary.labeledInputsCount}/{ag.interactiveSummary.inputsCount}
                </div>
                <div class="sg-stat-label">{messages.agentView.labeledInputs}</div>
              </div>
              <div class="sg-stat">
                <div class="sg-stat-val">
                  {ag.interactiveSummary.namedButtonsCount}/{ag.interactiveSummary.buttonsCount}
                </div>
                <div class="sg-stat-label">{messages.agentView.namedButtons}</div>
              </div>
              <div class="sg-stat">
                <div class="sg-stat-val">
                  {ag.interactiveSummary.descriptiveLinksCount}/{ag.interactiveSummary.linksCount}
                </div>
                <div class="sg-stat-label">{messages.agentView.descriptiveLinks}</div>
              </div>
              <div class="sg-stat">
                <div class="sg-stat-val">{ag.interactiveSummary.ariaStateControlsCount}</div>
                <div class="sg-stat-label">ARIA Stateful</div>
              </div>
              <div class="sg-stat">
                <div class="sg-stat-val">{ag.interactiveSummary.ariaLiveCount}</div>
                <div class="sg-stat-label">{messages.agentView.ariaLive}</div>
              </div>
            </div>
          </section>

          <section class="sg-card">
            <h3 class="sg-card-title">{messages.agentView.apiTitle}</h3>
            {ag.apiSignals.openApiLinks.length === 0 &&
            ag.apiSignals.jsonYamlLinks.length === 0 &&
            ag.apiSignals.feedLinks.length === 0 &&
            ag.apiSignals.docsLinks.length === 0 &&
            !ag.apiSignals.llmsTxtPresent ? (
              <p style={{ color: 'var(--sg-text-muted)', margin: 0 }}>{messages.agentView.noApis}</p>
            ) : (
              <ul class="sg-evidence-list">
                {ag.apiSignals.llmsTxtPresent && <li>/llms.txt available</li>}
                {ag.apiSignals.llmsFullTxtPresent && <li>/llms-full.txt available</li>}
                {ag.apiSignals.feedLinks.map((u, i) => (
                  <li key={`fd-${i}`}>
                    Feed (RSS/Atom/JSON): <span class="sg-code">{u}</span>
                  </li>
                ))}
                {ag.apiSignals.openApiLinks.map((u, i) => (
                  <li key={`oa-${i}`}>
                    OpenAPI: <span class="sg-code">{u}</span>
                  </li>
                ))}
                {ag.apiSignals.jsonYamlLinks.map((u, i) => (
                  <li key={`jy-${i}`}>
                    Spec: <span class="sg-code">{u}</span>
                  </li>
                ))}
                {ag.apiSignals.docsLinks.map((u, i) => (
                  <li key={`dc-${i}`}>
                    Docs: <span class="sg-code">{u}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      );
    }

    return null;
  };

  return (
    <div>
      {renderSpecializedPanel()}

      {/* Filter Bar */}
      <div class="sg-filters">
        {(
          [
            ['all', messages.filters.all],
            ['fail', messages.filters.fail],
            ['warn', messages.filters.warn],
            ['unverified', messages.filters.unverified],
            ['not_applicable', messages.filters.notApplicable],
            ['pass', messages.filters.pass],
          ] as Array<['all' | RuleStatus, string]>
        ).map(([val, label]) => (
          <button
            key={val}
            type="button"
            class={`sg-chip ${statusFilter === val ? 'active' : ''}`}
            onClick={() => setStatusFilter(val)}
          >
            {label}
          </button>
        ))}

        <span style={{ width: '1px', background: 'var(--sg-border)', margin: '0 4px' }} />

        {(
          [
            ['all', messages.filters.all],
            ['deterministic', messages.filters.deterministic],
            ['heuristic', messages.filters.heuristic],
          ] as Array<['all' | RuleKind, string]>
        ).map(([val, label]) => (
          <button
            key={val}
            type="button"
            class={`sg-chip ${kindFilter === val ? 'active' : ''}`}
            onClick={() => setKindFilter(val)}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Rule Evidence Cards */}
      {filteredRules.map((rule) => (
        <RuleCard key={rule.id} rule={rule} messages={messages} onHighlight={onHighlight} />
      ))}
    </div>
  );
}
