import { matchesWildcard } from '@/lib/opencode/projection';
import type { PermissionEffect, PermissionRule } from '@/stores/useAgentsStore';

import { GEO_TOOL_ACTIONS } from './geoTools';

/**
 * The geo tools' rows in the tool permissions, each set for the whole tool, with no rules by resource: a geo user
 * would not know to write one such as `gdal:*`, and "always allow" on the asking card saves what they would loosen.
 * The four OSM tools share one row, as searching, looking and downloading are steps of one task: its rule, `osm*`,
 * holds for each of them, while each still asks, and saves "always allow", as itself. OSM_TOOLS in
 * kernel/packages/core/src/geocode/agents.ts names the four.
 */
export const GEO_PERMISSION_KEYS = ['qgisdoc', 'qgisrun', 'geerun', 'osm*'] as const;

// English in every language, as upstream's rows are, with the acronyms and the brand written right; upstream's own keys
// keep the names upstream gives them. The shell's tools are the rows OPENCHAMBER_ACTIONS lists, in agentPermissionModel.ts.
const NAMES = new Map([
  ['qgisdoc', 'QGIS Doc'],
  ['qgisrun', 'QGIS Run'],
  ['geerun', 'GEE Run'],
  ['osm*', 'OSM'],
  ['geocode', 'GeoCode'],
  ['geocode_schedule', 'GeoCode Schedule'],
  ['geocode_web', 'GeoCode Web'],
  ['geocode_memory', 'GeoCode Memory'],
  ['geocode_knowledge', 'GeoCode Knowledge'],
  ['geocode_notify', 'GeoCode Notify'],
  ['geocode_render', 'GeoCode Render'],
  ['geocode_image', 'GeoCode Image'],
]);

/** The name a tool permission row shows for one of GeoCode's own keys; undefined for upstream's. */
export const permissionRowName = (key: string): string | undefined => NAMES.get(key);

/**
 * What a row left to inherit comes to for an agent, as the kernel decides it: from the kernel's rules for the agent,
 * which hold those its plugins give it, such as GeoAgent's denial of the OSM tools, besides the configs', and after them
 * the agent's rules as edited here. The last rule that matches wins, matched as the kernel's PermissionPolicy.evaluate
 * matches them, save that on Windows the kernel ignores case. Only rules for every resource count, as a row's rules
 * for some resources are shown apart. A geo row comes to the strictest of its tools', as an asking about several
 * resources does.
 */
export const inheritedEffect = (
  key: string,
  kernel: readonly PermissionRule[],
  edited: readonly PermissionRule[],
): PermissionEffect => {
  const rules = [...kernel, ...edited].filter((rule) => matchesWildcard('*', rule.resource)).reverse();
  const tools = GEO_PERMISSION_KEYS.some((row) => row === key)
    ? GEO_TOOL_ACTIONS.filter((tool) => matchesWildcard(tool, key))
    : [key];
  const effects = tools.map((action) => rules.find((rule) => matchesWildcard(action, rule.action))?.effect ?? 'ask');
  return effects.includes('deny') ? 'deny' : effects.includes('ask') ? 'ask' : 'allow';
};
