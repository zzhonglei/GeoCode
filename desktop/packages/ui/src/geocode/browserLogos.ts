import chrome from './chrome-logo.svg?url';
import edge from './edge-logo.svg?url';
import type { BrowserChannel } from './geoStatus';

/**
 * The browsers' own logos, for the Browser settings page and the browser's rows in the chat: the icons their apps carry
 * sit on a tile in macOS, which shows as a white square at a small size.
 */
export const BROWSER_LOGOS = { chrome, msedge: edge } satisfies Record<BrowserChannel, string>;
