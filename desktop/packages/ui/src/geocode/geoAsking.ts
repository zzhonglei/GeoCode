import { z } from 'zod';

import { qgisAlgorithm } from './geoTools';
import { OSM_THEMES } from './osmText';

// What the kernel tells a geo tool's permission card, in its asking's metadata. What the user must be warned of has to
// be read: were it dropped when it cannot be, the card would offer to allow a write outside the project as any other.
// Then the asking as a whole reads as undefined, and upstream's card shows it in place of GeoCode's.

const filled = z.string().trim().min(1).optional().catch(undefined);
const list = z.array(z.string()).min(1).optional().catch(undefined);

/** A parameter's value as the card writes it: text as it is, anything else as JSON. */
const shown = z.union([z.string(), z.json().transform((value) => JSON.stringify(value))]);

const entry = z.object({ name: z.string(), value: shown });

/** As `authorize` in kernel/packages/core/src/geocode/qgisrun.ts gives it. */
export const qgisAsking = z.object({
  description: filled,
  algorithm: qgisAlgorithm.optional().catch(undefined),
  inputs: z.array(entry),
  options: z.array(entry),
  outputs: z.array(entry.extend({ external: z.boolean(), place: z.string().optional() })),
  external: z.array(z.string()),
  elsewhere: z.array(z.string()),
  guarded: z.boolean(),
});

/** The script, or the file a run runs. */
export const geeAsking = z
  .object({ description: filled, script: z.string().optional(), path: z.string().min(1).optional() })
  .refine((run) => run.script !== undefined || run.path !== undefined);

/** The input of a search or a look. */
const osmLookAsking = z.object({
  description: filled,
  name: filled,
  context: filled,
  category: filled,
  term: filled,
  tags: list,
  keys: list,
  theme: z.enum(OSM_THEMES).optional().catch(undefined),
  area: filled,
  ids: list,
  geometry: filled,
  output: filled,
  external: z.array(z.string()).default([]),
});

/** A download's too, with where it writes and the directories outside the project among that. */
const osmDownloadAsking = osmLookAsking.extend({ output: z.string().trim().min(1), external: z.array(z.string()) });

export const osmAsking = (action: string) =>
  action === 'osmgetobjects' || action === 'osmgetfeatures' ? osmDownloadAsking : osmLookAsking;
