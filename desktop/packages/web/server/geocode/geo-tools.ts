import express from 'express';

import { isRecord, isString } from '../lib/shared/object-guards.js';
import type { Application, Request, Response } from '../lib/shared/http-contracts.js';
import type { JsonObject, JsonValue } from '../lib/shared/json-values.js';

export interface GeoEngineResult {
  readonly [key: string]: JsonValue | Uint8Array | undefined;
}
export type GeoEngineResponse =
  | { ok: true; result?: GeoEngineResult }
  | { ok: false; error: { code: string; message: string } };
export interface GeoEngineRequestOptions {
  signal?: AbortSignal;
  onProgress?: (data: JsonValue) => void;
}
/** GeoEngine as the desktop app's main process offers it (electron/geocode/geoengine.mjs). */
export interface GeoEngine {
  statuses(): JsonObject;
  onStatus(listener: (domain: string, value: JsonValue) => void): void;
  request(method: string, params?: JsonValue, options?: GeoEngineRequestOptions): Promise<GeoEngineResponse>;
}

// A body express.json parsed is JSON.
export const isJsonObject = (value: unknown): value is JsonObject => isRecord(value);

export const askGeoEngine = (geoEngine: GeoEngine | undefined, method: string, params?: JsonValue, options?: GeoEngineRequestOptions) =>
  (geoEngine?.request(method, params, options) ?? Promise.reject(new Error('GeoEngine is not part of this server.')))
    .catch((cause: unknown): GeoEngineResponse => ({ ok: false, error: { code: 'unavailable', message: cause instanceof Error ? cause.message : String(cause) } }));

export const GEO_TOOL_PATH = '/api/geocode/geo-tool';

// Only what the kernel's geo tools call: python.activation (kernel/packages/core/src/geocode/shell.ts), browser.server
// and browser.watch (geocode/browser.ts there), and the tools themselves.
const TOOL_METHODS = new Set([
  'python.activation',
  'browser.server',
  'browser.watch',
  'geodata.read',
  'qgis.doc',
  'qgis.locate',
  'qgis.prepare',
  'qgis.run',
  'gee.check',
  'gee.run',
  'osm.check',
  'osm.search',
  'osm.probe',
  'osm.objects',
  'osm.features',
]);

type StreamLine =
  | { type: 'progress'; data: JsonValue }
  | { type: 'result'; ok: true; result: GeoEngineResult | undefined }
  | { type: 'result'; ok: false; error: { code: string; message: string } };

const canFlush = (res: Response): res is Response & { flush(): void } => 'flush' in res && typeof res.flush === 'function';

/** Answers with lines of JSON, a long request's progress and then its result; a request closed early cancels it. */
export const streamGeoEngine = async (res: Response, geoEngine: GeoEngine | undefined, method: string, params: JsonValue | undefined) => {
  const controller = new AbortController();
  const cancel = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.once('close', cancel);
  res.status(200).type('application/x-ndjson');
  // Each line as it comes, should a compression ever buffer the answer.
  const write = (line: StreamLine) => {
    res.write(`${JSON.stringify(line)}\n`);
    if (canFlush(res)) res.flush();
  };
  const response = await askGeoEngine(geoEngine, method, params, { signal: controller.signal, onProgress: (data) => write({ type: 'progress', data }) });
  res.off('close', cancel);
  write(response.ok ? { type: 'result', ok: true, result: response.result } : { type: 'result', ok: false, error: response.error });
  res.end();
};

/**
 * Registered before the API auth gate, as the agent tools' callback is: it takes the kernel's callback token, which a
 * window does not hold. The kernel has decided the permission before it calls.
 */
export const registerGeoTools = (app: Application, { geoEngine, authorize }: { geoEngine: GeoEngine | undefined; authorize: (req: Request) => boolean }) => {
  app.post(GEO_TOOL_PATH, express.json({ limit: '1mb' }), async (req, res) => {
    if (!authorize(req)) return res.status(401).json({ error: 'Unauthorized' });
    const body = isJsonObject(req.body) ? req.body : {};
    const method = isString(body.method) ? body.method : '';
    if (!TOOL_METHODS.has(method)) return res.status(400).json({ error: `GeoEngine offers no geo tool method ${String(body.method)}` });
    await streamGeoEngine(res, geoEngine, method, body.params);
  });
};
