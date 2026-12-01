import { askGeoEngine } from './geo-tools.js';
import type { GeoEngine, GeoEngineResult } from './geo-tools.js';
import type { Application, QueryValue, Request, Response } from '../lib/shared/http-contracts.js';
import type { JsonObject, JsonValue } from '../lib/shared/json-values.js';

// Any other code of GeoEngine's or of a dataset's reader answers 500, with the code.
const STATUS_BY_CODE = new Map([
  ['invalid-params', 400],
  ['missing', 404],
  ['changed', 409],
  ['not-ready', 503],
  ['unavailable', 503],
  ['unreachable', 502],
]);

type Value = QueryValue | undefined;

// An empty value would read as zero.
const number = (value: Value) => (value === '' ? NaN : Number(value));
// A value a raster's bands are taken to have no data by besides their own, where the window says one.
const blankOf = (query: Request['query']): JsonObject => (query.blank === undefined ? {} : { blank: number(query.blank) });
// What is not JSON stays the text it is, for GeoEngine to refuse.
const parsed = (text: Value): JsonValue | Value => {
  try {
    return JSON.parse(String(text));
  } catch {
    return text;
  }
};
const bytesOf = (result: GeoEngineResult) => (result.bytes instanceof Uint8Array ? Buffer.from(result.bytes.buffer, result.bytes.byteOffset, result.bytes.byteLength) : null);

/**
 * A window's preview of a geographic dataset, a map a page in the chat draws, and the basemap under both, each read by
 * GeoEngine as it is asked for. A request the window leaves is cancelled there, so a map that has moved on reads
 * nothing for where it was. Without geoEngine, as outside the desktop app, every request is refused.
 */
export const registerGeoPreview = (app: Application, { geoEngine }: { geoEngine: GeoEngine | undefined }) => {
  const ask = async (req: Request, res: Response, method: string, params: JsonObject) => {
    const controller = new AbortController();
    const cancel = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.once('close', cancel);
    // GeoEngine checks the values; here they only become what the address could not say they are.
    const asked: JsonObject = { path: req.query.path, ...params };
    if (req.query.layer !== undefined) asked.layer = req.query.layer;
    const response = await askGeoEngine(geoEngine, method, asked, { signal: controller.signal });
    res.off('close', cancel);
    if (controller.signal.aborted) return undefined;
    if (response.ok) return response.result ?? {};
    res.status(STATUS_BY_CODE.get(response.error.code) ?? 500).json({ error: response.error.message, code: response.error.code });
    return undefined;
  };
  const sendBytes = (res: Response, type: string, result: GeoEngineResult) => {
    const bytes = bytesOf(result);
    if (!bytes) return res.status(502).json({ error: 'GeoEngine answered without the data.' });
    return res.type(type).send(bytes);
  };

  // Named requests only: the window reaches no other method of GeoEngine through these.
  app.get('/api/geocode/preview/describe', async (req, res) => {
    const result = await ask(req, res, 'preview.describe', {});
    if (result) res.json(result);
  });

  app.get('/api/geocode/preview/tile', async (req, res) => {
    const { stamp, z, x, y, fid, look } = req.query;
    const tile: JsonObject = { stamp, z: number(z), x: number(x), y: number(y), ...blankOf(req.query) };
    // The one feature the tile is of, where it is the mark of the feature that is picked.
    if (fid !== undefined) tile.fid = number(fid);
    if (look !== undefined) tile.look = parsed(look);
    const result = await ask(req, res, 'preview.tile', tile);
    if (!result) return;
    // Nothing of the dataset lies in this tile.
    if (!bytesOf(result)) return res.status(204).end();
    // The interface knows from the description whether the bytes are a picture or vectors.
    sendBytes(res, 'application/octet-stream', result);
  });

  app.get('/api/geocode/preview/identify', async (req, res) => {
    const { stamp, x, y, tolerance, forms, fid } = req.query;
    const asked: JsonObject = fid !== undefined ? { stamp, fid: number(fid) } : { stamp, x: number(x), y: number(y), tolerance: number(tolerance) };
    // Those of the layer's points, lines and polygons that are shown, when not all are.
    if (fid === undefined && forms !== undefined) asked.forms = String(forms).split(',');
    const result = await ask(req, res, 'preview.identify', asked);
    if (result) res.json(result);
  });

  app.get('/api/geocode/preview/pixel', async (req, res) => {
    const result = await ask(req, res, 'preview.pixel', { stamp: req.query.stamp, x: number(req.query.x), y: number(req.query.y), ...blankOf(req.query) });
    if (result) res.json(result);
  });

  app.get('/api/geocode/preview/statistics', async (req, res) => {
    const result = await ask(req, res, 'preview.statistics', { stamp: req.query.stamp, ...blankOf(req.query) });
    if (result) res.json(result);
  });

  // A JSON array, as a field's name may hold a comma.
  app.get('/api/geocode/preview/features', async (req, res) => {
    const result = await ask(req, res, 'preview.features', { fields: parsed(req.query.fields) });
    if (result) sendBytes(res, 'application/geo+json', result);
  });

  // One body, as readGeoGrid in ui/src/geocode/preview/previewClient.ts reads it: the description's length as four
  // bytes, little-endian, the description as JSON, then the bands as 32-bit floats. Not in a header: the window reads
  // only the headers the server exposes across origins.
  app.get('/api/geocode/preview/grid', async (req, res) => {
    const result = await ask(req, res, 'preview.grid', { bands: parsed(req.query.bands) });
    if (!result) return;
    const bytes = bytesOf(result);
    if (!bytes) return res.status(502).json({ error: 'GeoEngine answered without the data.' });
    const description = Buffer.from(JSON.stringify(result.grid));
    const length = Buffer.alloc(4);
    length.writeUInt32LE(description.length);
    res.type('application/octet-stream').send(Buffer.concat([length, description, bytes]));
  });

  app.get('/api/geocode/preview/rows', async (req, res) => {
    const result = await ask(req, res, 'preview.rows', { stamp: req.query.stamp, row: number(req.query.row) });
    if (result) res.json(result);
  });

  // The basemap the settings choose, in the interface's theme and language; null when they choose none. Its style
  // names its tiles and icons by a scheme of its own, which the maps read through the two routes after it.
  app.get('/api/geocode/basemap/style', async (req, res) => {
    const result = await ask(req, res, 'basemap.style', { theme: req.query.theme, locale: req.query.locale });
    if (result) res.json(result);
  });

  app.get<unknown, { layer: string; z: string; x: string; y: string }>('/api/geocode/basemap/tile/:layer/:z/:x/:y', async (req, res) => {
    const { layer, z, x, y } = req.params;
    const result = await ask(req, res, 'basemap.tile', { layer, z: number(z), x: number(x), y: number(y) });
    if (!result) return;
    if (!bytesOf(result)) return res.status(204).end();
    sendBytes(res, 'application/octet-stream', result);
  });

  app.get<unknown, { file: string }>('/api/geocode/basemap/sprite/:file', async (req, res) => {
    const result = await ask(req, res, 'basemap.sprite', { file: req.params.file });
    if (result) sendBytes(res, req.params.file.endsWith('.json') ? 'application/json' : 'image/png', result);
  });
};
