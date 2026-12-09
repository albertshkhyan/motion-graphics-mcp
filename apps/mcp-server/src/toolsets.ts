import { MgmError } from '@motion-graphics-mcp/core';

/**
 * Tool groups. Clients load every tool schema into the model's context, so a server started with
 * fewer groups costs fewer tokens. "project" is always enabled: every workflow starts there.
 */
export const TOOLSETS = ['project', 'layer', 'animation', 'assets', 'render', 'qa', 'lottie', 'utilities'] as const;
export type Toolset = (typeof TOOLSETS)[number];
export const ALWAYS_ENABLED: readonly Toolset[] = ['project'];

/** `_meta` key under which every tool reports its group. */
export const TOOLSET_META_KEY = 'motion-graphics-mcp/toolset';

/**
 * Parse --toolsets values (each may be comma-separated) into the set of enabled groups.
 * Undefined, empty or "all" enables everything. Unknown names are an error, so a typo cannot
 * silently hide tools.
 */
export function parseToolsets(values: readonly string[] | undefined): ReadonlySet<Toolset> {
  const names = (values ?? []).flatMap((v) => v.split(',')).map((v) => v.trim().toLowerCase()).filter(Boolean);
  if (names.length === 0 || names.includes('all')) return new Set(TOOLSETS);
  const unknown = names.filter((n) => !(TOOLSETS as readonly string[]).includes(n));
  if (unknown.length) {
    throw new MgmError('INVALID_INPUT', `Unknown toolset${unknown.length > 1 ? 's' : ''}: ${unknown.join(', ')}`, { hint: `Valid toolsets: ${TOOLSETS.join(', ')}, or "all".` });
  }
  return new Set<Toolset>([...ALWAYS_ENABLED, ...(names as Toolset[])]);
}
