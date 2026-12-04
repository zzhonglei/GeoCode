import { expect, test } from 'bun:test';

import { answerGeoPage, type PageFrame, type PageServices } from './pageMaps';

// No DOM here: the theme is watched on the page's root, which these tests never change.
if (!('MutationObserver' in globalThis)) Object.assign(globalThis, { MutationObserver: class { observe() {} } });
if (!('document' in globalThis)) Object.assign(globalThis, { document: { documentElement: { dataset: {} } } });

const read: string[] = [];
let sendEvent: Parameters<PageServices['subscribe']>[0] = () => {};
const services: PageServices = {
  readGeoFeatures: async (target) => {
    read.push(target.path);
    return { ok: true, body: new ArrayBuffer(0) };
  },
  readGeoGrid: async (target) => {
    read.push(target.path);
    return { ok: true, grid: { width: 0, height: 0, bands: 1, coordinates: [] }, bytes: new ArrayBuffer(0) };
  },
  readBasemapStyle: async () => ({ version: 8, sources: {}, layers: [] }),
  readBasemapResource: async () => new ArrayBuffer(0),
  subscribe: (listener) => {
    sendEvent = listener;
    return () => {};
  },
};

/** A page's frame that keeps what the chat posts to it, and settles once `count` messages have come. */
const pageFrame = <Message>(count: number) => {
  const posted: Message[] = [];
  let arrived = () => {};
  const all = new Promise<void>((resolve) => { arrived = resolve; });
  const frame: PageFrame = {
    contentWindow: {
      postMessage: (message: Message) => {
        posted.push(message);
        if (posted.length === count) arrived();
      },
    },
    closest: () => null,
  };
  return { frame, posted, all };
};

/** What a map page asks the chat for, as its kit posts it. */
type Asked = { type: string; id: number; path: string; fields?: string[]; bands?: number[] };

// Guards against a map page refused the data it asks for by a path it built, as from a folder and a name: what it reads
// is drawn for the user alone.
test('GeoCode: a map page reads the data it asks for, however it wrote the path', async () => {
  const page = pageFrame<{ id: number; error?: string }>(2);
  const ask = (data: Asked) => answerGeoPage(new MessageEvent('message', { data }), page.frame, 'part', services);
  ask({ type: 'geocode/vector', id: 1, path: '/data/work/roads.shp', fields: [] });
  ask({ type: 'geocode/raster', id: 2, path: 'C:\\data\\dem.tif', bands: [1] });
  await page.all;
  expect(read).toEqual(['/data/work/roads.shp', 'C:\\data\\dem.tif']);
  expect(page.posted.filter((reply) => reply.error !== undefined)).toEqual([]);
});

// Guards against a map page keeping the basemap it was drawn on once the settings choose another: the preview follows
// the settings, and a page's map should too.
test('GeoCode: a page that drew the basemap is told when the settings change it', async () => {
  const page = pageFrame<{ type: string }>(1);
  answerGeoPage(new MessageEvent('message', { data: { type: 'geocode/basemap', id: 1 } }), page.frame, 'part', services);
  await page.all;
  sendEvent({ type: 'geo-status', domain: 'qgis', revision: 1, value: {} });
  sendEvent({ type: 'geo-status', domain: 'basemap', revision: 2, value: {} });
  expect(page.posted.map((message) => message.type)).toEqual(['geocode/result', 'geocode/basemap-changed']);
});
