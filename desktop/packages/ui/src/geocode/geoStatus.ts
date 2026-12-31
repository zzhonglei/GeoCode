import { z } from 'zod';

/** What the shell server sends on the control stream for every change; web/server/geocode/interface-names.test.js holds it to the server's. */
export const GEO_STATUS_EVENT = 'geocode:geo-status';

export const geoStatusEventSchema = z.object({ revision: z.number(), domain: z.string(), value: z.unknown() });

export type GeoStatusEvent = { type: 'geo-status' } & z.infer<typeof geoStatusEventSchema>;

export const geoStatusSnapshotSchema = z.object({
  revision: z.number(),
  statuses: z.record(z.string(), z.unknown()),
  engine: z.boolean(),
});

type GeoStatusSnapshot = z.infer<typeof geoStatusSnapshotSchema>;

/** Each domain keeps the revision its value came with, so a snapshot older than a change leaves that domain alone. */
export interface GeoStatuses {
  readonly [domain: string]: { readonly revision: number; readonly value: unknown };
}

export const NO_GEO_STATUSES: GeoStatuses = {};

export const withGeoStatusEvent = (current: GeoStatuses, event: GeoStatusEvent): GeoStatuses => {
  const held = current[event.domain];
  if (held && held.revision >= event.revision) return current;
  return { ...current, [event.domain]: { revision: event.revision, value: event.value } };
};

export const withGeoStatusSnapshot = (current: GeoStatuses, snapshot: GeoStatusSnapshot): GeoStatuses => {
  const next = { ...current };
  for (const [domain, value] of Object.entries(snapshot.statuses)) {
    const held = next[domain];
    if (held && held.revision > snapshot.revision) continue;
    next[domain] = { revision: snapshot.revision, value };
  }
  return next;
};

// State in geoengine/src/python/index.ts; of preparing, the step and how far it has got are read here.
const pythonSchema = z.union([
  z.object({ status: z.literal('checking') }),
  z.object({ status: z.literal('preparing'), step: z.enum(['installing', 'warming']), done: z.number(), total: z.number() }),
  z.object({ status: z.literal('preparing'), step: z.literal('creating') }),
  z.object({ status: z.literal('ready') }),
  z.object({
    status: z.literal('failed'),
    diagnostics: z.object({ step: z.string(), message: z.string(), output: z.string().optional() }),
  }),
]);

/** The step of preparing the environment, and how far it is: packages installed, or imports warmed up. */
export type PythonProgress =
  | { step: 'installing' | 'warming'; done: number; total: number }
  | { step: 'creating' };

/**
 * Whether a window may open: it waits for GeoCode's Python environment, unless this server has no GeoEngine. While the
 * environment is installed, created, or warmed up after either, the loading screen says so.
 */
export type PythonGate =
  | { state: 'waiting' }
  | { state: 'preparing'; progress: PythonProgress }
  | { state: 'open' }
  | { state: 'failed'; error: string };

/** `engine` is undefined until the server has said whether it has GeoEngine. */
export const pythonGateOf = (statuses: GeoStatuses, engine: boolean | undefined): PythonGate => {
  if (engine === false) return { state: 'open' };
  const held = statuses.python;
  if (!held) return { state: 'waiting' };
  const parsed = pythonSchema.safeParse(held.value);
  // A value this interface cannot read would otherwise hold the window shut for good.
  if (!parsed.success) return { state: 'failed', error: JSON.stringify(held.value, null, 2) };
  if (parsed.data.status === 'ready') return { state: 'open' };
  if (parsed.data.status === 'checking') return { state: 'waiting' };
  if (parsed.data.status === 'preparing') {
    const { step } = parsed.data;
    if (step === 'creating') return { state: 'preparing', progress: { step } };
    return { state: 'preparing', progress: { step, done: parsed.data.done, total: parsed.data.total } };
  }
  const failed = parsed.data.diagnostics;
  return { state: 'failed', error: [`${failed.step}: ${failed.message}`, failed.output].filter(Boolean).join('\n\n') };
};

export type PreparingGate = Extract<PythonGate, { state: 'preparing' }>;

/** Where each step starts and ends on the loading screen's bar, in proportion to how long each takes on a first start. */
const SPANS = { installing: [0, 0.4], creating: [0.4, 0.5], warming: [0.5, 1] } as const;

/** How much of the preparation is done, from 0 to 1: each step fills its span as far as it has got. */
export const pythonFractionOf = (progress: PythonProgress): number => {
  const [from, to] = SPANS[progress.step];
  // GeoEngine never reports a count past its total.
  const share = progress.step === 'creating' ? 0 : progress.done / progress.total;
  return from + (to - from) * share;
};

/**
 * Whether the loading screen may go, once the rest of the start is done, and what it says. `shown` is what it said
 * last: kept once it may go, so the note fades out with the logo instead of giving way to upstream's slow-start line.
 */
export const pythonOverlayOf = (gate: PythonGate, started: boolean, shown: PreparingGate | undefined) => {
  const ready = started && gate.state === 'open';
  return { ready, shown: ready ? shown : gate.state === 'preparing' ? gate : undefined };
};

// The failures of State in geoengine/src/qgis/index.ts; geoStatus.test.ts holds the two lists together.
export const QGIS_FAILURES = [
  'config-error',
  'platform-unsupported',
  'path-missing',
  'not-qgis',
  'ambiguous',
  'python-missing',
  'gdal-missing',
  'proj-broken',
  'core-missing',
  'processing-failed',
  'probe-timeout',
  'probe-failed',
] as const;

const diagnosticsSchema = z.object({
  message: z.string(),
  file: z.string().optional(),
  path: z.string().optional(),
  app: z.string().optional(),
  version: z.string().optional(),
  interpreter: z.string().optional(),
  output: z.string().optional(),
  folder: z.string().optional(),
  choices: z.array(z.object({ app: z.string(), version: z.string().optional() })).optional(),
  environment: z.record(z.string(), z.string()).optional(),
});

const qgisSchema = z.union([
  z.object({ status: z.literal('unconfigured') }),
  z.object({ status: z.literal('checking'), path: z.string() }),
  z.object({
    status: z.literal('ready'),
    app: z.string(),
    interpreter: z.string(),
    version: z.string().optional(),
    versions: z.object({ qgis: z.string(), gdal: z.string(), python: z.string() }),
    algorithms: z.number(),
  }),
  z.object({ status: z.enum(QGIS_FAILURES), diagnostics: diagnosticsSchema }),
]);

export type QgisStatus = z.infer<typeof qgisSchema>;

export type QgisView = QgisStatus | { status: 'unreadable'; value: unknown };

/** Undefined before GeoEngine reports QGIS; a value this interface cannot read is kept whole, to be shown and copied. */
export const qgisStatusOf = (statuses: GeoStatuses): QgisView | undefined => {
  const held = statuses.qgis;
  if (!held) return undefined;
  const parsed = qgisSchema.safeParse(held.value);
  return parsed.success ? parsed.data : { status: 'unreadable', value: held.value };
};

// The failures of State in geoengine/src/gee/index.ts, and why Earth Engine refused; geoStatus.test.ts holds them together.
export const GEE_FAILURES = [
  'config-error',
  'signed-out',
  'project-missing',
  'unreachable',
  'rejected',
  'check-timeout',
  'check-failed',
] as const;

export const GEE_REFUSALS = ['credentials-invalid', 'project-not-found', 'no-permission', 'api-disabled', 'other'] as const;

const geeDiagnosticsSchema = z.object({
  message: z.string(),
  file: z.string().optional(),
  project: z.string().optional(),
  refusal: z.enum(GEE_REFUSALS).optional(),
  said: z.string().optional(),
  /** The HTTP status of Earth Engine answering that it is failing or busy. */
  status: z.number().optional(),
  output: z.string().optional(),
  traceback: z.string().optional(),
});

const geeSchema = z.union([
  z.object({ status: z.literal('checking'), project: z.string().optional() }),
  z.object({ status: z.literal('ready'), project: z.string() }),
  z.object({ status: z.enum(GEE_FAILURES), diagnostics: geeDiagnosticsSchema }),
]);

export type GeeStatus = z.infer<typeof geeSchema>;

export type GeeView = GeeStatus | { status: 'unreadable'; value: unknown };

/** As qgisStatusOf, for Google Earth Engine. */
export const geeStatusOf = (statuses: GeoStatuses): GeeView | undefined => {
  const held = statuses.gee;
  if (!held) return undefined;
  const parsed = geeSchema.safeParse(held.value);
  return parsed.success ? parsed.data : { status: 'unreadable', value: held.value };
};

// State in geoengine/src/basemap/index.ts, whose lists of kinds and styles these are; the settings page lists them from
// here (BASEMAP_CHOICES). Tianditu's key is there only as its fingerprint.
const basemapSources = z.enum(['offline', 'openfreemap', 'versatiles', 'osm', 'tianditu', 'custom', 'none']);
const openFreeMapStyles = z.enum(['liberty', 'bright', 'positron', 'fiord']);
const versaTilesStyles = z.enum(['colorful', 'gray', 'muted']);
const tiandituLayers = z.enum(['vec', 'img', 'ter']);
const basemapSchema = z.object({
  source: basemapSources,
  openfreemap: openFreeMapStyles,
  versatiles: versaTilesStyles,
  tianditu: z.object({ layer: tiandituLayers, key: z.string().optional() }),
  custom: z.object({ url: z.string(), attribution: z.string().optional() }).optional(),
  available: z.boolean(),
  invalid: z.string().optional(),
});

export type BasemapStatus = z.infer<typeof basemapSchema>;

/** The kinds of basemap, the styles of each online vector one and Tianditu's layers, in the order the settings list them. */
export const BASEMAP_CHOICES = {
  sources: basemapSources.options,
  openfreemap: openFreeMapStyles.options,
  versatiles: versaTilesStyles.options,
  tianditu: tiandituLayers.options,
};

/** The basemap the settings choose; undefined before GeoEngine reports it, or as a value this interface cannot read. */
export const basemapStatusOf = (statuses: GeoStatuses): BasemapStatus | undefined => {
  const parsed = basemapSchema.safeParse(statuses.basemap?.value);
  return parsed.success ? parsed.data : undefined;
};

export type Light = 'ready' | 'checking' | 'idle' | 'failed';

// State in geoengine/src/browser/index.ts.
const browserChannels = z.enum(['chrome', 'msedge']);
const browserSchema = z.object({
  mode: z.enum(['isolated', 'yours']),
  browsers: z.array(browserChannels),
  executables: z.record(z.string(), z.string()),
  yours: browserChannels.nullable(),
  extension: z.object({ profile: z.string(), name: z.string() }).nullable(),
  connected: z.boolean(),
  invalid: z.string().optional(),
});

export type BrowserStatus = z.infer<typeof browserSchema>;
export type BrowserChannel = z.infer<typeof browserChannels>;

/** Chrome and Edge, in the order GeoEngine prefers them. */
export const BROWSER_CHANNELS = browserChannels.options;

/** GeoCode's browser as the settings choose it; undefined before GeoEngine reports it, or as a value this interface cannot read. */
export const browserStatusOf = (statuses: GeoStatuses): BrowserStatus | undefined => {
  const parsed = browserSchema.safeParse(statuses.browser?.value);
  return parsed.success ? parsed.data : undefined;
};

/**
 * The browser the agent's calls go to: the user's once it has connected, else the first found, as GeoEngine's `server`
 * starts it (geoengine/src/browser/index.ts); change both together.
 */
export const browserDrivenOf = (status: BrowserStatus | undefined): BrowserChannel | null => {
  if (!status) return null;
  return status.mode === 'yours' && status.connected && status.yours ? status.yours : (status.browsers[0] ?? null);
};

/**
 * What keeps the browser from being used as chosen: neither Chrome nor Edge is installed, the settings are written
 * wrong, or the user's browser is chosen but has not connected through the extension, while the agent browses with
 * GeoCode's own profile.
 */
export type BrowserFault = 'none' | 'invalid' | 'unverified';

export const browserFaultOf = (status: BrowserStatus | undefined): BrowserFault | undefined => {
  if (!status) return undefined;
  if (status.browsers.length === 0) return 'none';
  if (status.invalid !== undefined) return 'invalid';
  return status.mode === 'yours' && !status.connected ? 'unverified' : undefined;
};

/** As the basemap's: ready out of the box, so the card and the header show a light only once something needs doing. */
export const browserLightOf = (status: BrowserStatus | undefined): Light | undefined =>
  browserFaultOf(status) ? 'failed' : undefined;

/** Why no basemap is drawn: the block is written wrong, the offline basemap's files are missing, its tiles do not load. */
export type BasemapFault = 'invalid' | 'missing' | 'unreachable';

/**
 * What keeps the settings' basemap from being drawn. GeoEngine tells of the first two; that the tiles of an online one
 * cannot be loaded is found only by a map trying, as the basemap's settings page does.
 */
export const basemapFaultOf = (status: BasemapStatus | undefined, unreachable: boolean): BasemapFault | undefined => {
  if (!status) return undefined;
  if (status.invalid !== undefined) return 'invalid';
  if (status.source === 'offline' && !status.available) return 'missing';
  return unreachable && status.source !== 'none' && status.source !== 'offline' ? 'unreachable' : undefined;
};

/** A basemap that GeoEngine says cannot be drawn as chosen, for its card in the overview. */
export const basemapLightOf = (status: BasemapStatus | undefined): Light | undefined =>
  basemapFaultOf(status, false) ? 'failed' : undefined;

export const DOT_CLASS = {
  ready: 'bg-[var(--status-success)]',
  // Blinks while checking, through useWaitingBlink where it is shown.
  checking: 'bg-[var(--status-warning)]',
  idle: 'bg-muted-foreground/40',
  failed: 'bg-[var(--status-error)]',
} satisfies Record<Light, string>;

/**
 * Setup not yet finished rather than broken, as Earth Engine before the user signs in or names a project. By name, for
 * every domain: a domain's own state named so is grey too.
 */
const UNFINISHED: ReadonlySet<string> = new Set(['unconfigured', 'signed-out', 'project-missing']);

// Not configured is no fault: a new user should not meet a red light, nor one still setting up.
export const lightOf = (status: string): Light => {
  if (status === 'ready') return 'ready';
  if (status === 'checking') return 'checking';
  if (UNFINISHED.has(status)) return 'idle';
  return 'failed';
};
