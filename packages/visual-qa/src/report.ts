import type { AssetProblem } from '@motion-graphics-mcp/asset-manager';
import type { MotionAnalysis } from './analysis.js';
import type { ClippingFinding } from './frames.js';
import type { TimelineIssue } from './validate.js';

export interface Recommendation {
  principle: string;
  severity: 'critical' | 'major' | 'minor' | 'suggestion';
  layerId: string | null;
  message: string;
  suggestion: string;
  /** A concrete MCP tool call that would apply the fix, when one exists. */
  toolCall?: { tool: string; arguments: Record<string, unknown> };
}

export interface QaReport {
  project: string;
  target: string;
  generatedAt: string;
  score: number;
  summary: { errors: number; warnings: number; recommendations: number };
  timeline: TimelineIssue[];
  assets: AssetProblem[];
  clipping: ClippingFinding[];
  motion: MotionAnalysis;
  recommendations: Recommendation[];
  contactSheet: string | null;
  renderVerification: unknown;
}

/** Combine QA results into a scored report. Score starts at 100 and loses points per finding. */
export function buildQaReport(input: Omit<QaReport, 'score' | 'summary' | 'generatedAt'> & { now?: Date }): QaReport {
  const errors = input.timeline.filter((i) => i.severity === 'error').length + input.assets.filter((a) => a.severity === 'error').length;
  const warnings =
    input.timeline.filter((i) => i.severity === 'warning').length +
    input.assets.filter((a) => a.severity === 'warning').length +
    input.clipping.filter((c) => c.kind !== 'outside-safe-area').length;
  const weights = { critical: 15, major: 6, minor: 2, suggestion: 0.5 } as const;
  const penalty = errors * 15 + warnings * 3 + input.recommendations.reduce((acc, r) => acc + weights[r.severity], 0);
  const { now, ...rest } = input;
  return {
    ...rest,
    generatedAt: (now ?? new Date()).toISOString(),
    score: Math.max(0, Math.round(100 - penalty)),
    summary: { errors, warnings, recommendations: input.recommendations.length },
  };
}

export function qaReportMarkdown(r: QaReport): string {
  const out: string[] = [];
  out.push(`# Visual QA report: ${r.project}`, '', `- Target: \`${r.target}\``, `- Generated: ${r.generatedAt}`, `- Score: **${r.score}/100**`, `- Errors: ${r.summary.errors} · Warnings: ${r.summary.warnings} · Recommendations: ${r.summary.recommendations}`, '');
  if (r.contactSheet) out.push(`![contact sheet](${r.contactSheet})`, '');
  out.push('## Timeline validation', '');
  if (r.timeline.length === 0) out.push('No issues.', '');
  for (const i of r.timeline) out.push(`- **${i.severity}** \`${i.code}\` at \`${i.location}\`: ${i.message}${i.fix ? ` _Fix: ${i.fix}_` : ''}`);
  out.push('', '## Assets', '');
  if (r.assets.length === 0) out.push('No issues.', '');
  for (const a of r.assets) out.push(`- **${a.severity}** \`${a.code}\`${a.assetId ? ` (${a.assetId})` : ''}: ${a.message}`);
  out.push('', '## Framing / clipping', '');
  if (r.clipping.length === 0) out.push('No clipping detected.', '');
  for (const c of r.clipping) out.push(`- \`${c.kind}\` from ${c.firstTime.toFixed(2)}s: ${c.message}`);
  out.push('', '## Motion analysis', '', `Time to first motion: ${r.motion.timeToFirstMotion === null ? 'no motion' : `${r.motion.timeToFirstMotion.toFixed(2)}s`}`, '');
  out.push('| Layer | Moves | Peak speed (diag/s) | Abrupt starts | Constant-speed moves | Overshoot |', '| --- | --- | --- | --- | --- | --- |');
  for (const l of r.motion.layers) {
    const abrupt = l.movements.filter((m) => m.startAbruptness > 0.5).length;
    const linear = l.movements.filter((m) => m.speedVariation < 0.08 && m.duration > 0.2).length;
    out.push(`| ${l.layerId} | ${l.movements.length} | ${l.peakSpeedRelative.toFixed(2)} | ${abrupt} | ${linear} | ${l.movements.some((m) => m.overshoot) ? 'yes' : 'no'} |`);
  }
  if (r.motion.idleSpans.length) out.push('', `Idle spans (>1s without motion): ${r.motion.idleSpans.map((s) => `${s.start.toFixed(2)}–${s.end.toFixed(2)}s`).join(', ')}`);
  out.push('', '## Motion design recommendations', '');
  if (r.recommendations.length === 0) out.push('No recommendations.');
  for (const rec of r.recommendations) {
    out.push(`- **${rec.severity}** [${rec.principle}]${rec.layerId ? ` \`${rec.layerId}\`` : ''}: ${rec.message} → ${rec.suggestion}`);
    if (rec.toolCall) out.push(`  - Suggested call: \`${rec.toolCall.tool} ${JSON.stringify(rec.toolCall.arguments)}\``);
  }
  if (r.renderVerification) out.push('', '## Render verification (ffprobe)', '', '```json', JSON.stringify(r.renderVerification, null, 2), '```');
  return out.join('\n') + '\n';
}
