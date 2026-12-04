import { expect, test } from 'bun:test';

import { basemapResourcePath } from './basemapClient';

// Guards what a page in the chat can have the window ask the shell server for through the basemap: its tiles and
// icons alone, never another route reached by an address the page writes itself.
test('GeoCode: a page reads nothing but the basemap through it', () => {
  expect([
    'geocode-basemap://tile/openfreemap.ne2_shaded/6/53/27',
    'geocode-basemap://sprite/versatiles.base@2x.json',
    'geocode-basemap://../../../../api/fs/read?path=/etc/passwd',
    'geocode-basemap://tile/vector/1/0/0/../../../../config/settings',
    'geocode-basemap://tile/../0/0/0',
    'geocode-basemap://sprite/..%2F..%2Fconfig.json',
  ].map(basemapResourcePath)).toEqual([
    '/api/geocode/basemap/tile/openfreemap.ne2_shaded/6/53/27',
    '/api/geocode/basemap/sprite/versatiles.base@2x.json',
    null,
    null,
    null,
    null,
  ]);
});
