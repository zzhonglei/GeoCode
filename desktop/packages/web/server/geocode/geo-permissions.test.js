import { describe, expect, it } from 'vitest';

import { GEO_TOOL_ACTIONS, geoTrayLabel } from '@openchamber/ui/geocode/geoTools';
import { geoPermissionLabel } from './geo-permissions.js';

// Guards against the server's notifications of a request naming it otherwise than the tray and the in-app toast do, or
// naming the algorithm or the folder of a run or a download, which only its card explains.
describe('GeoCode: geo permission notifications', () => {
  it('name every request as the tray does', () => {
    for (const action of [...GEO_TOOL_ACTIONS, 'playwright_browser_click']) {
      for (const resources of [[], ['about']]) {
        expect(geoPermissionLabel(action, resources), action).toBe(geoTrayLabel(action, resources));
      }
    }
  });
});
