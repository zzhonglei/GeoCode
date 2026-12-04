import type { JsonValue } from '../lib/shared/json-values.js';

// As the tray names their requests: geoTrayLabel in ui/src/geocode/geoTools.ts.
const TITLES = new Map([
  ['qgisdoc', 'QGIS Docs'],
  ['qgisrun', 'Run QGIS Algorithm'],
  ['geerun', 'Run Earth Engine Script'],
  ['osmsearch', 'OpenStreetMap Search'],
  ['osmprobe', 'OpenStreetMap Tags'],
  ['osmgetobjects', 'Download OpenStreetMap Objects'],
  ['osmgetfeatures', 'Download OpenStreetMap Features'],
]);

// Their cards show what they will do, so the notification names neither the algorithm nor the folder.
const IN_APP = new Set(['qgisrun', 'geerun', 'osmgetobjects', 'osmgetfeatures']);

// The browser's tools by their prefix, as isBrowserTool in kernel/packages/core/src/geocode/browser.ts and
// BROWSER_TRAY_LABEL in ui/src/geocode/browser.ts know them.
export const isBrowserRequest = (action: string) => action.startsWith('playwright_');

/** What a notification says of a geo tool's or the browser's request; undefined for any other. */
export const geoPermissionLabel = (action: string, resources: JsonValue | undefined) => {
  if (isBrowserRequest(action)) return 'Use a browser';
  const title = TITLES.get(action);
  if (!title) return undefined;
  const resource = IN_APP.has(action) ? undefined : (Array.isArray(resources) ? resources : []).map(String).find((value) => value.trim());
  return resource ? `${title}: ${resource}` : title;
};
