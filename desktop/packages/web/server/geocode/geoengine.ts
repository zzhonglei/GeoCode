import express from 'express';

import { askGeoEngine, isJsonObject, streamGeoEngine } from './geo-tools.js';
import type { GeoEngine } from './geo-tools.js';
import type { Application, Request, Response } from '../lib/shared/http-contracts.js';
import type { JsonObject, JsonValue } from '../lib/shared/json-values.js';

export const GEO_STATUS_EVENT = 'geocode:geo-status';

const STATUS_BY_CODE = new Map([['invalid-params', 400], ['config-unreadable', 409], ['unavailable', 503]]);

// What the body names of a change, and nothing it does not: GeoEngine leaves the rest as written.
const bodyOf = (req: Request): JsonObject => (isJsonObject(req.body) ? req.body : {});
const named = (req: Request, keys: readonly string[]): JsonObject => {
  const body = bodyOf(req);
  return Object.fromEntries(keys.flatMap((key) => (body[key] === undefined ? [] : [[key, body[key]]])));
};

// Without geoEngine, as when the server runs outside the desktop app, there are no statuses and no requests.
export const registerGeoEngine = (app: Application, { geoEngine, broadcast }: { geoEngine: GeoEngine | undefined; broadcast: (event: { type: string; properties: JsonObject }) => void }) => {
  // One count for the snapshot and the changes, so the interface can tell which is newer.
  let revision = 0;
  geoEngine?.onStatus((domain, value) => {
    revision += 1;
    broadcast({ type: GEO_STATUS_EVENT, properties: { revision, domain, value } });
  });

  app.get('/api/geocode/geo-status', (_req, res) => {
    res.json({ revision, statuses: geoEngine?.statuses() ?? {}, engine: Boolean(geoEngine) });
  });

  const answer = async (res: Response, method: string, params?: JsonValue) => {
    const response = await askGeoEngine(geoEngine, method, params);
    if (response.ok) {
      res.json(response.result ?? {});
      return;
    }
    res.status(STATUS_BY_CODE.get(response.error.code) ?? 500).json({ error: response.error.message, code: response.error.code });
  };

  // Named requests only, never a passthrough: the interface reaches no method it has no page for.
  app.get('/api/geocode/qgis/installs', (_req, res) => answer(res, 'qgis.discover'));
  app.put('/api/geocode/qgis', express.json({ limit: '64kb' }), (req, res) => answer(res, 'qgis.configure', { path: bodyOf(req).path }));
  app.post('/api/geocode/qgis/recheck', (_req, res) => answer(res, 'qgis.recheck'));

  app.put('/api/geocode/gee', express.json({ limit: '64kb' }), (req, res) => answer(res, 'gee.configure', { project: bodyOf(req).project }));
  app.post('/api/geocode/gee/recheck', (_req, res) => answer(res, 'gee.recheck'));
  app.get('/api/geocode/gee/quota', (_req, res) => answer(res, 'gee.quota'));
  // Waits for the user in the browser, reporting the address to open first; leaving the page's request cancels it.
  app.post('/api/geocode/gee/sign-in', (_req, res) => streamGeoEngine(res, geoEngine, 'gee.signIn', {}));

  app.put('/api/geocode/basemap', express.json({ limit: '64kb' }), (req, res) =>
    answer(res, 'basemap.configure', named(req, ['source', 'openfreemap', 'versatiles', 'tianditu', 'custom'])));

  app.put('/api/geocode/browser', express.json({ limit: '64kb' }), (req, res) => answer(res, 'browser.configure', named(req, ['mode', 'yours'])));
  app.post('/api/geocode/browser/recheck', (_req, res) => answer(res, 'browser.recheck'));
  app.post('/api/geocode/browser/install', (_req, res) => answer(res, 'browser.install'));
  // Waits for the user to approve the connection in their browser; leaving the page's request cancels it.
  app.post('/api/geocode/browser/connect', (_req, res) => streamGeoEngine(res, geoEngine, 'browser.connect', {}));
};
