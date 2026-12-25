import { classifyPageProfile } from './classifier';
import { analyzeAccessModule } from './modules/access';
import { analyzeAgentModule } from './modules/agent';
import { analyzeEntitiesModule } from './modules/entities';
import { analyzeQaModule } from './modules/qa';
import { analyzeStructureModule } from './modules/structure';
import { computeScores } from './scoring';
import type { AuditCoverage, AuditInput, AuditReport } from './types';
import { detectPageLanguage, normalizeWhitespace, safeUrl } from './utils';

export function runStaticGeoAudit(input: AuditInput): AuditReport {
  const { doc, url } = input;
  const parsedUrl = safeUrl(url, 'https://example.com');
  const origin = parsedUrl ? parsedUrl.origin : '';
  const langInfo = detectPageLanguage(doc);
  const profile = classifyPageProfile(doc, url, input.pageProfileOverride);

  const accessRes = analyzeAccessModule(input);
  const structureRes = analyzeStructureModule(input, langInfo.detected);
  const entitiesRes = analyzeEntitiesModule(input, langInfo.detected, profile.active);
  const qaRes = analyzeQaModule(
    input,
    langInfo.detected,
    entitiesRes.entities.detectedTypes,
    profile.active,
  );
  const agentRes = analyzeAgentModule(
    input,
    langInfo.detected,
    entitiesRes.entities.detectedTypes,
    accessRes.network,
    profile.active,
  );

  const rules = [
    ...accessRes.rules,
    ...structureRes.rules,
    ...entitiesRes.rules,
    ...qaRes.rules,
    ...agentRes.rules,
  ];

  const scored = computeScores(rules, {
    headersCaptured: input.network?.pageHeaders !== undefined,
  });

  const net = accessRes.network;
  const coverageNotes: string[] = [];
  if (!net.permissionGranted) {
    coverageNotes.push('Origin background permission not granted (HTTP headers, robots.txt, llms.txt, sitemap, and initial HTML were not requested).');
  }
  if (net.initialHtmlStatus !== 'fetched') {
    coverageNotes.push('Raw initial HTML was not fetched in full; JavaScript dependency delta could not be verified.');
  }
  if (net.robotsStatus === 'unverified') {
    coverageNotes.push('/robots.txt could not be fetched (redirect, WAF, or missing origin permission).');
  }

  const coverage: AuditCoverage = {
    liveDomInspected: true,
    initialHtmlFetched: net.initialHtmlStatus === 'fetched',
    robotsTxtChecked: net.robotsStatus !== 'unverified',
    llmsTxtChecked: net.llmsTxtStatus !== 'unverified',
    sitemapChecked: net.sitemapStatus !== 'unverified',
    httpHeadersCaptured: Boolean(
      net.headers.contentType || net.headers.xRobotsTag || net.headers.hsts || net.headers.csp,
    ),
    jsonLdBlocksParsed: entitiesRes.entities.jsonLdBlocks.length,
    chunksAnalyzed: structureRes.extractability.chunks.length,
    headingsAnalyzed: structureRes.extractability.headings.length,
    notes: coverageNotes,
  };

  return {
    meta: {
      url,
      origin,
      title: normalizeWhitespace(doc.title || ''),
      declaredLanguage: langInfo.declared,
      detectedLanguage: langInfo.detected,
      auditedAt: new Date().toISOString(),
      version: input.version || '2.0.0',
      targetBrowser: input.targetBrowser || 'cli',
      networkPermissionGranted: Boolean(input.network?.permissionGranted),
    },
    profile,
    coverage,
    scores: {
      global: scored.global,
      technicalQuality: scored.technicalQuality,
      categories: scored.categories,
      citeReadyStatus: scored.citeReadyStatus,
      citeReadyReasons: scored.citeReadyReasons,
      criticalBlockers: scored.criticalBlockers,
    },
    highlights: {
      topStrengths: scored.topStrengths,
      topImprovements: scored.topImprovements,
    },
    rules,
    network: accessRes.network,
    extractability: structureRes.extractability,
    entities: entitiesRes.entities,
    qa: qaRes.qa,
    agent: agentRes.agent,
  };
}
