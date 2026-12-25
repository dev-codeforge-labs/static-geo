import type {
  AuditCategory,
  AuditReport,
  CategoryScore,
  CiteReadyStatus,
  ComparisonDelta,
  CriticalBlocker,
  RuleResult,
} from './types';

const CATEGORY_WEIGHTS: Record<AuditCategory, number> = {
  access: 0.25,
  structure: 0.24,
  entities: 0.23,
  qa: 0.14,
  agent: 0.14,
};

const CATEGORIES: AuditCategory[] = ['access', 'structure', 'entities', 'qa', 'agent'];

function priorityNum(p: 'high' | 'medium' | 'low'): number {
  return p === 'high' ? 3 : p === 'medium' ? 2 : 1;
}

function effortNum(e: 'low' | 'medium' | 'high'): number {
  return e === 'low' ? 1 : e === 'medium' ? 2 : 3;
}

export function computeScores(
  rules: RuleResult[],
  { headersCaptured }: { headersCaptured: boolean },
): {
  global: number;
  technicalQuality: number;
  categories: Record<AuditCategory, CategoryScore>;
  citeReadyStatus: CiteReadyStatus;
  citeReadyReasons: string[];
  criticalBlockers: CriticalBlocker[];
  topStrengths: RuleResult[];
  topImprovements: RuleResult[];
} {
  const categories = {} as Record<AuditCategory, CategoryScore>;

  for (const cat of CATEGORIES) {
    const catRules = rules.filter((r) => r.category === cat);
    let earned = 0;
    let totalWeight = 0;
    let passCount = 0;
    let warnCount = 0;
    let failCount = 0;
    let unverifiedCount = 0;
    let notApplicableCount = 0;

    for (const r of catRules) {
      if (r.status === 'unverified') {
        unverifiedCount++;
        continue;
      }
      if (r.status === 'not_applicable') {
        notApplicableCount++;
        continue;
      }
      totalWeight += r.weight;
      if (r.status === 'pass') {
        passCount++;
        earned += r.weight;
      } else if (r.status === 'warn') {
        warnCount++;
        earned += r.weight * 0.55;
      } else {
        failCount++;
      }
    }

    const score = totalWeight > 0 ? Math.round((earned / totalWeight) * 100) : 100;
    categories[cat] = {
      category: cat,
      score,
      passCount,
      warnCount,
      failCount,
      unverifiedCount,
      notApplicableCount,
    };
  }

  let techFloat = 0;
  for (const cat of CATEGORIES) {
    techFloat += categories[cat].score * CATEGORY_WEIGHTS[cat];
  }
  const technicalQuality = Math.round(techFloat);

  // Critical Blocker Gates
  const byId = new Map(rules.map((r) => [r.id, r]));
  const criticalBlockers: CriticalBlocker[] = [];
  const cautions: string[] = [];

  const metaRobots = byId.get('ACCESS_META_ROBOTS');
  if (metaRobots?.status === 'fail') {
    criticalBlockers.push({
      ruleId: metaRobots.id,
      title: metaRobots.title,
      reason: 'Page has a noindex/none robots directive blocking indexing and citation.',
      remediation: metaRobots.recommendation,
    });
  }

  const robotsTxt = byId.get('ACCESS_ROBOTS_TXT');
  if (robotsTxt?.status === 'fail') {
    criticalBlockers.push({
      ruleId: robotsTxt.id,
      title: robotsTxt.title,
      reason: 'AI search or live-retrieval crawlers are disallowed in /robots.txt.',
      remediation: robotsTxt.recommendation,
    });
  }

  const jsDep = byId.get('ACCESS_JS_DEPENDENCY');
  if (jsDep?.status === 'fail') {
    criticalBlockers.push({
      ruleId: jsDep.id,
      title: jsDep.title,
      reason: 'Primary main content depends heavily on client-side JavaScript execution.',
      remediation: jsDep.recommendation,
    });
  }

  // Cap Effective Readiness Score when Critical Blockers exist so BLOCKED never looks like 78/100
  const global =
    criticalBlockers.length > 0 ? Math.min(technicalQuality, 49) : technicalQuality;

  // "Ready" asserts that crawlers can reach the page, so every gate signal must have been verified
  const unverifiedGates = [
    robotsTxt?.status === 'unverified' && 'robots.txt',
    jsDep?.status === 'unverified' && 'initial HTML',
    !headersCaptured && 'HTTP headers (X-Robots-Tag)',
  ].filter(Boolean);
  if (unverifiedGates.length > 0) {
    cautions.push(`Crawl access not verified: ${unverifiedGates.join(', ')}`);
  }

  if (byId.get('ENT_JSONLD_PRESENCE')?.status === 'fail') {
    cautions.push('Missing or invalid JSON-LD structured data');
  }
  if (byId.get('STRUCT_HEADING_HIERARCHY')?.status === 'fail') {
    cautions.push('Missing primary H1 heading');
  }
  if (byId.get('STRUCT_HTML5_LANDMARKS')?.status === 'fail') {
    cautions.push('Missing <main> or <article> semantic landmark');
  }
  if (byId.get('ENT_SCHEMA_COMPLETENESS')?.status === 'fail') {
    cautions.push('Required Schema.org properties are missing');
  }
  if (byId.get('ENT_AUTHORSHIP_TRUST')?.status === 'warn') {
    cautions.push('Limited authorship or publisher attribution signals');
  }
  if (technicalQuality < 70) {
    cautions.push(`Technical quality score is below 70 (${technicalQuality}/100)`);
  }

  let citeReadyStatus: CiteReadyStatus = 'ready';
  let citeReadyReasons: string[] = [
    'No critical blockers detected; core crawling, structure, and entity signals are citation-ready.',
  ];

  if (criticalBlockers.length > 0) {
    citeReadyStatus = 'blocked';
    citeReadyReasons = criticalBlockers.map((b) => b.reason);
  } else if (cautions.length > 0) {
    citeReadyStatus = 'caution';
    citeReadyReasons = cautions.slice(0, 3);
  }

  // Top 3 strengths
  const topStrengths = rules
    .filter((r) => r.status === 'pass')
    .sort((a, b) => {
      const scoreA = a.weight * priorityNum(a.impact) + (a.kind === 'deterministic' ? 10 : 0);
      const scoreB = b.weight * priorityNum(b.impact) + (b.kind === 'deterministic' ? 10 : 0);
      return scoreB - scoreA;
    })
    .slice(0, 3);

  // Top 3 highest ROI improvements (prioritizing technical_issue + fail)
  const topImprovements = rules
    .filter((r) => r.status === 'fail' || r.status === 'warn')
    .sort((a, b) => {
      const statusA = a.status === 'fail' ? 2.4 : 1.0;
      const statusB = b.status === 'fail' ? 2.4 : 1.0;
      const typeA = a.findingType === 'technical_issue' ? 1.4 : a.findingType === 'opportunity' ? 1.0 : 0.6;
      const typeB = b.findingType === 'technical_issue' ? 1.4 : b.findingType === 'opportunity' ? 1.0 : 0.6;
      const roiA = (statusA * typeA * priorityNum(a.impact) * a.weight) / effortNum(a.effort);
      const roiB = (statusB * typeB * priorityNum(b.impact) * b.weight) / effortNum(b.effort);
      return roiB - roiA;
    })
    .slice(0, 3);

  return {
    global,
    technicalQuality,
    categories,
    citeReadyStatus,
    citeReadyReasons,
    criticalBlockers,
    topStrengths,
    topImprovements,
  };
}

export function compareReports(reportA: AuditReport, reportB: AuditReport): ComparisonDelta {
  const categories = CATEGORIES.map((cat) => {
    const scoreA = reportA.scores.categories[cat]?.score ?? 0;
    const scoreB = reportB.scores.categories[cat]?.score ?? 0;
    return {
      category: cat,
      scoreA,
      scoreB,
      diff: scoreA - scoreB,
    };
  });

  const typesA = new Set(reportA.entities.detectedTypes);
  const typesB = new Set(reportB.entities.detectedTypes);

  return {
    urlA: reportA.meta.url,
    urlB: reportB.meta.url,
    globalA: reportA.scores.global,
    globalB: reportB.scores.global,
    globalDiff: reportA.scores.global - reportB.scores.global,
    categories,
    schemaOnlyInA: Array.from(typesA).filter((t) => !typesB.has(t)),
    schemaOnlyInB: Array.from(typesB).filter((t) => !typesA.has(t)),
  };
}
