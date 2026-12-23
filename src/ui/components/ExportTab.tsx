import { useState } from 'preact/hooks';
import {
  buildLlmAuditPrompt,
  exportReportCsv,
  exportReportJson,
  exportReportMarkdown,
} from '../../core/export';
import { compareReports } from '../../core/scoring';
import type { AuditReport, ComparisonDelta } from '../../core/types';
import type { UiMessages } from '../../i18n/types';
import { copyToClipboard, downloadTextFile } from '../utils';

interface ExportTabProps {
  report: AuditReport;
  messages: UiMessages;
}

export function ExportTab({ report, messages }: ExportTabProps) {
  const [promptCopied, setPromptCopied] = useState(false);
  const [comparison, setComparison] = useState<ComparisonDelta | null>(null);
  const [compareError, setCompareError] = useState<string | null>(null);

  const slug = (() => {
    try {
      return new URL(report.meta.url).hostname.replace(/[^a-z0-9.-]/gi, '_');
    } catch {
      return 'page';
    }
  })();

  const handleCopyPrompt = async () => {
    const prompt = buildLlmAuditPrompt(report);
    const ok = await copyToClipboard(prompt);
    if (ok) {
      setPromptCopied(true);
      setTimeout(() => setPromptCopied(false), 2000);
    }
  };

  const handleSnapshotUpload = async (e: Event) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    setCompareError(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as AuditReport;
      if (!parsed?.scores?.categories || !parsed?.meta?.url) {
        setCompareError(messages.exportView.invalidSnapshot);
        return;
      }
      setComparison(compareReports(report, parsed));
    } catch {
      setCompareError(messages.exportView.invalidSnapshot);
    }
  };

  return (
    <div>
      <div class="sg-grid-2">
        {/* Local Export */}
        <section class="sg-card">
          <h2 class="sg-card-title">{messages.exportView.exportTitle}</h2>
          <p style={{ color: 'var(--sg-text-muted)', marginTop: 0 }}>
            {messages.exportView.exportDesc}
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            <button
              class="sg-btn sg-btn-primary"
              type="button"
              onClick={() =>
                downloadTextFile(
                  `staticgeo-${slug}.json`,
                  exportReportJson(report),
                  'application/json;charset=utf-8',
                )
              }
            >
              {messages.exportView.downloadJson}
            </button>
            <button
              class="sg-btn"
              type="button"
              onClick={() =>
                downloadTextFile(
                  `staticgeo-${slug}.md`,
                  exportReportMarkdown(report),
                  'text/markdown;charset=utf-8',
                )
              }
            >
              {messages.exportView.downloadMarkdown}
            </button>
            <button
              class="sg-btn"
              type="button"
              onClick={() =>
                downloadTextFile(
                  `staticgeo-${slug}.csv`,
                  exportReportCsv(report),
                  'text/csv;charset=utf-8',
                )
              }
            >
              {messages.exportView.downloadCsv}
            </button>
          </div>
        </section>

        {/* Manual LLM Prompt Bridge */}
        <section class="sg-card">
          <h2 class="sg-card-title">{messages.exportView.llmBridgeTitle}</h2>
          <p style={{ color: 'var(--sg-text-muted)', marginTop: 0 }}>
            {messages.exportView.llmBridgeDesc}
          </p>
          <button class="sg-btn sg-btn-primary" type="button" onClick={handleCopyPrompt}>
            {promptCopied ? messages.exportView.copiedPrompt : messages.exportView.copyPrompt}
          </button>
        </section>
      </div>

      {/* Local JSON Snapshot Comparator */}
      <section class="sg-card">
        <h2 class="sg-card-title">
          <span>{messages.exportView.compareTitle}</span>
          {comparison && (
            <button
              class="sg-btn sg-btn-sm"
              type="button"
              onClick={() => setComparison(null)}
            >
              {messages.exportView.clearComparison}
            </button>
          )}
        </h2>
        <p style={{ color: 'var(--sg-text-muted)', marginTop: 0 }}>
          {messages.exportView.compareDesc}
        </p>

        <label class="sg-btn" style={{ display: 'inline-flex', cursor: 'pointer' }}>
          {messages.exportView.loadSnapshot}
          <input
            type="file"
            accept="application/json,.json"
            style={{ display: 'none' }}
            onChange={handleSnapshotUpload}
          />
        </label>

        {compareError && (
          <div style={{ color: 'var(--sg-fail)', marginTop: '8px', fontWeight: 600 }}>
            {compareError}
          </div>
        )}

        {comparison && (
          <div style={{ marginTop: '14px' }}>
            <div style={{ fontSize: '0.84em', marginBottom: '8px', color: 'var(--sg-text-muted)' }}>
              <div>
                <strong>{messages.exportView.currentPage}:</strong>{' '}
                <span class="sg-code">{comparison.urlA}</span>
              </div>
              <div>
                <strong>{messages.exportView.baselinePage}:</strong>{' '}
                <span class="sg-code">{comparison.urlB}</span>
              </div>
            </div>

            <div class="sg-table-wrap">
              <table class="sg-table">
                <thead>
                  <tr>
                    <th>Axis</th>
                    <th>{messages.exportView.currentPage}</th>
                    <th>{messages.exportView.baselinePage}</th>
                    <th>{messages.exportView.delta}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>
                      <strong>Global Score</strong>
                    </td>
                    <td>
                      <strong>{comparison.globalA}</strong>
                    </td>
                    <td>
                      <strong>{comparison.globalB}</strong>
                    </td>
                    <td>
                      <span
                        class={`sg-pill ${
                          comparison.globalDiff > 0
                            ? 'sg-pill-pass'
                            : comparison.globalDiff < 0
                              ? 'sg-pill-fail'
                              : 'sg-pill-neutral'
                        }`}
                      >
                        {comparison.globalDiff > 0
                          ? `+${comparison.globalDiff}`
                          : comparison.globalDiff}
                      </span>
                    </td>
                  </tr>
                  {comparison.categories.map((c) => (
                    <tr key={c.category}>
                      <td>{messages.tabs[c.category]}</td>
                      <td>{c.scoreA}</td>
                      <td>{c.scoreB}</td>
                      <td>
                        <span
                          class={`sg-pill ${
                            c.diff > 0
                              ? 'sg-pill-pass'
                              : c.diff < 0
                                ? 'sg-pill-fail'
                                : 'sg-pill-neutral'
                          }`}
                        >
                          {c.diff > 0 ? `+${c.diff}` : c.diff}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {(comparison.schemaOnlyInA.length > 0 || comparison.schemaOnlyInB.length > 0) && (
              <div style={{ marginTop: '10px', fontSize: '0.86em' }}>
                {comparison.schemaOnlyInA.length > 0 && (
                  <div>
                    <strong>Schema only in current:</strong> {comparison.schemaOnlyInA.join(', ')}
                  </div>
                )}
                {comparison.schemaOnlyInB.length > 0 && (
                  <div>
                    <strong>Schema only in snapshot:</strong> {comparison.schemaOnlyInB.join(', ')}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
