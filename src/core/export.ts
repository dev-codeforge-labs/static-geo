import type { AuditCategory, AuditReport } from './types';

const CATEGORY_LABELS: Record<AuditCategory, string> = {
  access: 'Access & Rendering',
  structure: 'Structure & Extractability',
  entities: 'Entities & Knowledge Graph',
  qa: 'Clarity & Answerability',
  agent: 'Agent Readiness',
};

export function exportReportJson(report: AuditReport): string {
  return JSON.stringify(report, null, 2);
}

function csvEscape(value: string | number | undefined): string {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportReportCsv(report: AuditReport): string {
  const header = [
    'Rule ID',
    'Category',
    'Status',
    'Kind',
    'Confidence',
    'Finding Type',
    'Severity',
    'Impact',
    'Effort',
    'Owner',
    'Title',
    'Summary',
    'Selector',
    'Evidence',
    'Recommendation',
    'Reference',
  ];

  const rows = report.rules.map((r) => [
    r.id,
    r.category,
    r.status,
    r.kind,
    r.confidence,
    r.findingType,
    r.severity,
    r.impact,
    r.effort,
    r.owner,
    r.title,
    r.summary,
    r.selector ?? '',
    r.evidence.join(' | '),
    r.recommendation,
    r.docRef ?? '',
  ]);

  return [header, ...rows].map((row) => row.map(csvEscape).join(',')).join('\r\n');
}

export function exportReportMarkdown(report: AuditReport): string {
  const lines: string[] = [];
  lines.push(`# StaticGEO Audit Report (v${report.meta.version})`);
  lines.push('');
  lines.push(`- **URL:** ${report.meta.url}`);
  lines.push(`- **Title:** ${report.meta.title || '(none)'}`);
  lines.push(
    `- **Page Profile:** **${report.profile.active}** (detected: ${report.profile.detected}, confidence: ${report.profile.confidence}${report.profile.isOverride ? ', manual override' : ''})`,
  );
  lines.push(
    `- **Language:** ${report.meta.detectedLanguage} (declared: ${report.meta.declaredLanguage || 'none'})`,
  );
  lines.push(`- **Audited At:** ${report.meta.auditedAt}`);
  lines.push(`- **Effective Readiness Score:** **${report.scores.global}/100**`);
  lines.push(`- **Technical Quality Score (Uncapped):** **${report.scores.technicalQuality}/100**`);
  lines.push(`- **Critical Blockers:** **${report.scores.criticalBlockers.length}**`);
  lines.push(
    `- **Cite-Ready Status:** **${report.scores.citeReadyStatus.toUpperCase()}** — ${report.scores.citeReadyReasons.join('; ')}`,
  );

  if (report.scores.criticalBlockers.length > 0) {
    lines.push('');
    lines.push('## Critical Blocker Gates');
    lines.push('');
    for (const b of report.scores.criticalBlockers) {
      lines.push(`- **[\`${b.ruleId}\`] ${b.title}**: ${b.reason}`);
      lines.push(`  - *How to lift block:* ${b.remediation}`);
    }
  }

  lines.push('');
  lines.push('## Audit Coverage');
  lines.push('');
  lines.push('| Signal | Verified |');
  lines.push('| --- | --- |');
  lines.push(`| Live DOM inspected | ${report.coverage.liveDomInspected ? 'Yes' : 'No'} |`);
  lines.push(`| Raw Initial HTML fetched | ${report.coverage.initialHtmlFetched ? 'Yes' : 'No'} |`);
  lines.push(`| /robots.txt checked | ${report.coverage.robotsTxtChecked ? 'Yes' : 'No'} |`);
  lines.push(`| /llms.txt checked | ${report.coverage.llmsTxtChecked ? 'Yes' : 'No'} |`);
  lines.push(`| XML Sitemap checked | ${report.coverage.sitemapChecked ? 'Yes' : 'No'} |`);
  lines.push(`| HTTP Headers captured | ${report.coverage.httpHeadersCaptured ? 'Yes' : 'No'} |`);
  lines.push(`| JSON-LD blocks parsed | ${report.coverage.jsonLdBlocksParsed} |`);
  lines.push(`| Headings / Chunks analyzed | ${report.coverage.headingsAnalyzed} / ${report.coverage.chunksAnalyzed} |`);

  lines.push('');
  lines.push('## Axis Breakdown');
  lines.push('');
  lines.push('| Axis | Score | Pass | Warn | Fail | Unverified | N/A |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: |');

  for (const cat of Object.keys(CATEGORY_LABELS) as AuditCategory[]) {
    const c = report.scores.categories[cat];
    lines.push(
      `| ${CATEGORY_LABELS[cat]} | ${c.score}/100 | ${c.passCount} | ${c.warnCount} | ${c.failCount} | ${c.unverifiedCount} | ${c.notApplicableCount} |`,
    );
  }

  if (report.network.robotsStatus === 'found') {
    lines.push('');
    lines.push('## AI Crawler Policy Matrix (/robots.txt)');
    lines.push('');
    lines.push('| User-Agent | Vendor | Purpose | Status | Rule |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const bot of report.network.aiBots) {
      lines.push(
        `| \`${bot.userAgent}\` | ${bot.vendor} | ${bot.purpose} | ${bot.status} | ${bot.matchedRule || '—'} |`,
      );
    }
  }

  lines.push('');
  lines.push('## Top 3 Strengths');
  lines.push('');
  for (const r of report.highlights.topStrengths) {
    lines.push(`- **${r.title}** (\`${r.id}\`, confidence: ${r.confidence}): ${r.summary}`);
  }

  lines.push('');
  lines.push('## Top 3 High-Impact Improvements');
  lines.push('');
  for (const r of report.highlights.topImprovements) {
    lines.push(
      `- **[${r.status.toUpperCase()} | ${r.findingType}] ${r.title}** (\`${r.id}\` | Confidence: ${r.confidence} | Impact: ${r.impact}, Effort: ${r.effort}, Owner: ${r.owner})`,
    );
    lines.push(`  - *Finding:* ${r.summary}`);
    lines.push(`  - *Action:* ${r.recommendation}`);
    if (r.selector) lines.push(`  - *Selector:* \`${r.selector}\``);
  }

  lines.push('');
  lines.push('## Full Evidence Checklist');
  lines.push('');

  for (const cat of Object.keys(CATEGORY_LABELS) as AuditCategory[]) {
    lines.push(`### ${CATEGORY_LABELS[cat]}`);
    lines.push('');
    const catRules = report.rules.filter((r) => r.category === cat);
    for (const r of catRules) {
      const icon = `[${r.status.toUpperCase()}]`;
      lines.push(
        `- ${icon} **${r.title}** (\`${r.id}\` · ${r.kind} · confidence: ${r.confidence} · type: ${r.findingType} · impact: ${r.impact} · effort: ${r.effort} · owner: ${r.owner})`,
      );
      lines.push(`  - ${r.summary}`);
      if (r.evidence.length > 0) {
        lines.push(`  - Evidence: ${r.evidence.join(' ; ')}`);
      }
      if (r.status !== 'pass' && r.status !== 'not_applicable') {
        lines.push(`  - Recommendation: ${r.recommendation}`);
      }
      if (r.selector) {
        lines.push(`  - Affected selector: \`${r.selector}\``);
      }
    }
    lines.push('');
  }

  lines.push('---');
  lines.push(
    '_Generated locally by StaticGEO (Zero-AI deterministic & heuristic technical GEO/AEO auditor)._',
  );
  return lines.join('\n');
}

export function buildLlmAuditPrompt(report: AuditReport): string {
  const headingsList = report.extractability.headings
    .slice(0, 20)
    .map(
      (h) =>
        `  - H${h.level}: ${h.text}${h.isGeneric ? ' [generic]' : ''}${h.isQuestion ? ' [question]' : ''}`,
    )
    .join('\n');

  const topChunks = report.extractability.chunks
    .slice(0, 6)
    .map((c) => `  - [${c.status}] H${c.headingLevel} "${c.headingText}" (${c.wordCount}w): ${c.preview}`)
    .join('\n');

  const issues = report.rules
    .filter((r) => r.status === 'fail' || r.status === 'warn')
    .map(
      (r) =>
        `  - [${r.status.toUpperCase()} | ${r.findingType} | ${r.id}] ${r.title}: ${r.summary}`,
    )
    .join('\n');

  return [
    'You are a technical GEO (Generative Engine Optimization), AEO (Answer Engine Optimization), and Agent Readiness specialist.',
    'Review the static audit extracted locally by StaticGEO below and provide:',
    '1. The top 5 highest-leverage semantic and content improvements tailored to this page profile.',
    '2. Concrete rewrites for weak headings or lead answer paragraphs to maximize verifiable citability.',
    '3. A ready-to-paste JSON-LD snippet filling any entity or @graph relationship gaps.',
    '',
    '=== PAGE CONTEXT ===',
    `URL: ${report.meta.url}`,
    `Title: ${report.meta.title}`,
    `Page Profile: ${report.profile.active} (detected: ${report.profile.detected})`,
    `Language: ${report.meta.detectedLanguage} (declared: ${report.meta.declaredLanguage || 'none'})`,
    `Effective Readiness Score: ${report.scores.global}/100 | Technical Quality: ${report.scores.technicalQuality}/100 | Cite-Ready: ${report.scores.citeReadyStatus}`,
    `Critical Blockers: ${report.scores.criticalBlockers.map((b) => b.ruleId).join(', ') || 'None'}`,
    `Detected Schema.org types: ${report.entities.detectedTypes.join(', ') || 'None'}`,
    `Word count (main/total): ${report.extractability.metrics.mainWords} / ${report.extractability.metrics.totalWords}`,
    '',
    '=== HEADING OUTLINE ===',
    headingsList || '  (None detected)',
    '',
    '=== SAMPLE EXTRACTED CHUNKS ===',
    topChunks || '  (None detected)',
    '',
    '=== STATIC ISSUES & OPPORTUNITIES ===',
    issues || '  (No warnings or failures)',
  ].join('\n');
}
