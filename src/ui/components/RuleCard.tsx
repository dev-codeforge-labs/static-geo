import { useState } from 'preact/hooks';
import type { RuleResult } from '../../core/types';
import type { UiMessages } from '../../i18n/types';
import { copyToClipboard } from '../utils';

interface RuleCardProps {
  rule: RuleResult;
  messages: UiMessages;
  onHighlight: (selector: string) => void;
}

export function RuleCard({ rule, messages, onHighlight }: RuleCardProps) {
  const [copied, setCopied] = useState(false);

  const findingLabel =
    rule.findingType === 'technical_issue'
      ? messages.ruleCard.findingTechnical
      : rule.findingType === 'opportunity'
        ? messages.ruleCard.findingOpportunity
        : messages.ruleCard.findingInfo;

  const statusText = rule.status === 'not_applicable' ? 'N/A' : rule.status;

  const handleCopy = async () => {
    const text = `[${rule.id}] ${rule.title}\nStatus: ${rule.status} | Type: ${rule.findingType} | Confidence: ${rule.confidence}\nFinding: ${rule.summary}\nRecommendation: ${rule.recommendation}${rule.selector ? `\nSelector: ${rule.selector}` : ''}`;
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }
  };

  return (
    <article class={`sg-rule sg-rule-${rule.status}`}>
      <div class="sg-rule-head">
        <div>
          <div class="sg-rule-title">{rule.title}</div>
          <div class="sg-rule-id">
            {rule.id}
            {rule.docRef ? ` · ${rule.docRef}` : ''}
          </div>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px', alignItems: 'center' }}>
          <span class={`sg-pill sg-pill-${rule.status}`}>{statusText}</span>
          <span class="sg-meta-tag">{findingLabel}</span>
          <span class="sg-meta-tag">
            {rule.kind === 'deterministic'
              ? messages.ruleCard.deterministic
              : messages.ruleCard.heuristic}
          </span>
        </div>
      </div>

      <p class="sg-rule-summary">{rule.summary}</p>

      {rule.evidence.length > 0 && (
        <div>
          <strong style={{ fontSize: '0.82em', color: 'var(--sg-text-muted)' }}>
            {messages.ruleCard.evidence}:
          </strong>
          <ul class="sg-evidence-list">
            {rule.evidence.map((ev, i) => (
              <li key={i}>{ev}</li>
            ))}
          </ul>
        </div>
      )}

      {rule.status !== 'pass' && rule.status !== 'not_applicable' && (
        <div class="sg-rec-box">
          <strong>{messages.ruleCard.recommendation}: </strong>
          {rule.recommendation}
        </div>
      )}

      <div class="sg-rule-meta">
        <span class="sg-meta-tag">
          {messages.ruleCard.confidence}: {rule.confidence}
        </span>
        <span class="sg-meta-tag">
          {messages.ruleCard.impact}: {rule.impact}
        </span>
        <span class="sg-meta-tag">
          {messages.ruleCard.effort}: {rule.effort}
        </span>
        <span class="sg-meta-tag">
          {messages.ruleCard.owner}: {rule.owner}
        </span>

        {rule.selector && rule.selector !== 'document' && rule.selector !== 'head' && (
          <button
            class="sg-btn sg-btn-sm"
            type="button"
            onClick={() => onHighlight(rule.selector!)}
            title={rule.selector}
          >
            ⌖ {messages.ruleCard.highlight}
          </button>
        )}

        <button class="sg-btn sg-btn-sm" type="button" onClick={handleCopy}>
          {copied ? messages.ruleCard.copied : messages.ruleCard.copyRec}
        </button>
      </div>
    </article>
  );
}
