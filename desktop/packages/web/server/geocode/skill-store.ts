import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { z } from 'zod';

import type { Application, Response } from '../lib/shared/http-contracts.js';
import { kernelDataDir } from './kernel-paths.js';

// GeoCode-Release publishes the catalog and the skills' files on two branches; its docs/CATALOG.md describes the
// format. The catalog comes from jsdelivr first, from the branch its SKILL.md files are counted on: jsdelivr can take
// hours to see a new commit of a branch, and a catalog from GitHub raw, newer by then, would name a SKILL.md jsdelivr
// does not have yet, downloaded from GitHub raw instead and not counted. A new version so shows up hours late.
// gcore.jsdelivr.net, served by Cloudflare, reaches networks in mainland China that cut off cdn.jsdelivr.net and
// GitHub raw. The catalog lists its branch's sources in the same order, from GeoCode-Release's scripts/build-store.mjs.
const CATALOG_URLS = [
  'https://cdn.jsdelivr.net/gh/zzhonglei/GeoCode-Release@catalog/store/catalog.json',
  'https://gcore.jsdelivr.net/gh/zzhonglei/GeoCode-Release@catalog/store/catalog.json',
  'https://raw.githubusercontent.com/zzhonglei/GeoCode-Release/catalog/store/catalog.json',
];

const SKILL_ID = /^[a-z][a-z0-9-]*[a-z0-9]$/;

// Only this version of the catalog is read; any other is a catalog this app was not written for.
const catalogSchema = z.object({
  schemaVersion: z.literal(4),
  bases: z.record(z.string(), z.array(z.string())),
  skills: z.array(z.object({
    id: z.string().regex(SKILL_ID),
    displayName: z.string(),
    version: z.string(),
    description: z.string(),
    author: z.string(),
    tags: z.array(z.string()),
    license: z.string(),
    deprecated: z.boolean(),
    sourceUrl: z.string().optional(),
    downloadCount: z.number(),
    packageFiles: z.array(z.object({ source: z.string(), dest: z.string(), ref: z.string() })),
  })),
});
type Catalog = z.infer<typeof catalogSchema>;

// What is installed: each skill's version.
const installedSchema = z.record(z.string(), z.object({ version: z.string() }));
type Installed = z.infer<typeof installedSchema>;

// A catalog is a few kilobytes that a reachable source answers within a second; one that does not answer, as either
// can be from mainland China, is given up on soon enough that the store still opens without a long wait.
const CATALOG_TIMEOUT_MS = 5_000;

const fetchCatalog = async (urls: readonly string[]) => {
  for (const url of urls) {
    const response = await fetch(url, { signal: AbortSignal.timeout(CATALOG_TIMEOUT_MS) }).catch(() => undefined);
    if (!response?.ok) continue;
    const parsed = catalogSchema.safeParse(await response.json().catch(() => undefined));
    if (parsed.success) return parsed.data;
  }
  throw new Error('The skill store could not be reached.');
};

// A published name carries the first 8 hex digits of its content's SHA-256 before the extension, as publishedSource in
// GeoCode-Release's scripts/util.mjs names it.
const isPublishedAs = (content: Buffer, source: string) => {
  const hash = createHash('sha256').update(content).digest('hex').slice(0, 8);
  const name = path.posix.basename(source);
  return name.includes(`.${hash}.`) || name.endsWith(`.${hash}`);
};

// A file is asked of its branch's sources in the catalog's order, which puts jsdelivr first for SKILL.md: the store's
// download counts are its hits there (GeoCode-Release's docs/CATALOG.md 5). No timeout of its own, unlike the catalog:
// an unreachable source fails within fetch's 10-second connect timeout, and the largest files, over 10 MB, can take
// minutes on a slow link. A file broken off partway, or answered with other content, as by a proxy inspecting TLS with
// a certificate the system trusts, is asked of the next source. A source that fails goes last for the rest of the
// install: one cut off in mainland China, its name resolved to an address that never answers, would otherwise make
// every file wait out the connect timeout.
const download = async (bases: Map<string, string[]>, file: { source: string; ref: string }) => {
  for (const base of bases.get(file.ref) ?? []) {
    const content = await fetch(`${base}/${file.source}`)
      .then(async (response) => (response.ok ? Buffer.from(await response.arrayBuffer()) : undefined))
      .catch(() => undefined);
    if (content && isPublishedAs(content, file.source)) return content;
    bases.set(file.ref, [...(bases.get(file.ref) ?? []).filter((other) => other !== base), base]);
  }
  throw new Error(`Could not download ${file.source}.`);
};

const DOWNLOADS_AT_ONCE = 6;

/**
 * Installs skills from GeoCode's skill store into skill-store/ in the kernel's data directory, which the kernel reads
 * and watches (kernel/packages/core/src/geocode/skills.ts). The network is used only when the window asks: the catalog
 * is fetched each time the store is listed or a skill installed, so neither works from one published long ago.
 */
export const registerSkillStore = (app: Application, { catalogUrls = CATALOG_URLS }: { catalogUrls?: readonly string[] } = {}) => {
  const store = path.join(kernelDataDir(), 'skill-store');
  const record = path.join(store, 'installed.json');
  // One change at a time: each rewrites installed.json whole.
  let changes: Promise<unknown> = Promise.resolve();
  const serial = <T>(change: () => Promise<T>) => {
    const done = changes.then(change);
    changes = done.catch(() => undefined);
    return done;
  };

  // A record that cannot be read counts as nothing installed: installing again rewrites it, and downloads nothing that
  // is already there.
  const readInstalled = async (): Promise<Installed> => {
    const text = await fs.readFile(record, 'utf8').catch(() => '{}');
    const parsed = installedSchema.safeParse(await Promise.resolve(text).then(JSON.parse).catch(() => null));
    return parsed.success ? parsed.data : {};
  };
  const writeInstalled = (installed: Installed) => fs.writeFile(record, `${JSON.stringify(installed, null, 2)}\n`);
  const isPresent = (id: string) => fs.access(path.join(store, id, 'SKILL.md')).then(() => true, () => false);

  // Downloaded whole into a hidden folder the kernel skips, then swapped in by renames: the installed copy is moved
  // aside, not deleted, before the new one takes its place, and moved back if that fails. On Windows a file in use, as
  // a skill's script running or a scanner reading what was just written, stops a delete halfway but fails a rename
  // whole. A file installed with the content it is published with is reused instead of downloaded again, so an update
  // that leaves SKILL.md alone is not counted as another download of it; one changed or deleted since is downloaded.
  const install = (id: string) => serial(async () => {
    const catalog = await fetchCatalog(catalogUrls);
    const entry = catalog.skills.find((skill) => skill.id === id);
    if (!entry) return false;
    const target = path.join(store, id);
    const temp = path.join(store, `.download-${id}`);
    const bases = new Map(Object.entries(catalog.bases));
    await fs.rm(temp, { recursive: true, force: true });
    const place = async (file: Catalog['skills'][number]['packageFiles'][number]) => {
      const destination = path.resolve(temp, file.dest);
      const relative = path.relative(temp, destination);
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error(`The catalog names a file outside the skill: ${file.dest}`);
      await fs.mkdir(path.dirname(destination), { recursive: true });
      const current = await fs.readFile(path.join(target, relative)).catch(() => undefined);
      await fs.writeFile(destination, current && isPublishedAs(current, file.source) ? current : await download(bases, file));
    };
    // A few files at a time: a skill of many small files, as docx-reader's 60, would wait a round trip for each. A
    // failure stops the rest from starting, and those under way are waited for, so none writes into the folder after.
    const queue = [...entry.packageFiles];
    const [failure] = (await Promise.allSettled(Array.from({ length: DOWNLOADS_AT_ONCE }, async () => {
      for (let file = queue.shift(); file; file = queue.shift()) {
        await place(file).catch((error: Error) => {
          queue.length = 0;
          throw error;
        });
      }
    }))).filter((result): result is PromiseRejectedResult => result.status === 'rejected');
    if (failure) throw failure.reason;
    const aside = path.join(store, `.old-${id}`);
    await fs.rm(aside, { recursive: true, force: true });
    const hadCopy = await fs.rename(target, aside).then(() => true, (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return false;
      throw error;
    });
    await fs.rename(temp, target).catch(async (error: Error) => {
      if (hadCopy) await fs.rename(aside, target);
      throw error;
    });
    await fs.rm(aside, { recursive: true, force: true }).catch(() => undefined);
    await writeInstalled({ ...(await readInstalled()), [id]: { version: entry.version } });
    return true;
  });

  // Moved aside first, so a file in use leaves the skill whole and the removal reported failed.
  const uninstall = (id: string) => serial(async () => {
    const installed = await readInstalled();
    const aside = path.join(store, `.old-${id}`);
    await fs.rm(aside, { recursive: true, force: true });
    await fs.rename(path.join(store, id), aside).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    await fs.rm(aside, { recursive: true, force: true }).catch(() => undefined);
    delete installed[id];
    await writeInstalled(installed);
  });

  // A store error reaches the window as 502, with its message.
  const answer = async (res: Response, work: () => Promise<void>) => {
    await work().catch((error: Error) => res.status(502).json({ error: error.message }));
  };

  app.get('/api/geocode/skill-store', (_req, res) => answer(res, async () => {
    const catalog = await fetchCatalog(catalogUrls);
    const installed = await readInstalled();
    const offered = await Promise.all(catalog.skills.map(async ({ packageFiles: _files, ...skill }) => ({
      ...skill,
      installedVersion: (await isPresent(skill.id)) ? installed[skill.id]?.version ?? null : null,
      removed: false,
    })));
    // A deprecated skill is no longer offered: only those who have it see it, to keep it updated or uninstall it.
    const listed = offered.filter((skill) => !skill.deprecated || skill.installedVersion);
    // A skill taken out of the store stays installed, and listed, so it can still be uninstalled.
    const removed = await Promise.all(Object.entries(installed)
      .filter(([id]) => !catalog.skills.some((skill) => skill.id === id))
      .map(async ([id, { version }]) => ((await isPresent(id))
        ? [{ id, displayName: id, version, description: '', author: '', tags: [], license: '', deprecated: false, downloadCount: 0, installedVersion: version, removed: true }]
        : [])));
    res.json({ skills: [...listed, ...removed.flat()] });
  }));

  // The id becomes a folder name under the store, so only a skill id is accepted.
  app.post<unknown, { id: string }>('/api/geocode/skill-store/:id', (req, res) => answer(res, async () => {
    if (SKILL_ID.test(req.params.id) && await install(req.params.id)) res.json({ ok: true });
    else res.status(404).json({ error: `No skill ${req.params.id} in the store.` });
  }));

  app.delete<unknown, { id: string }>('/api/geocode/skill-store/:id', (req, res) => answer(res, async () => {
    if (!SKILL_ID.test(req.params.id)) {
      res.status(404).json({ error: `No skill ${req.params.id} in the store.` });
      return;
    }
    await uninstall(req.params.id);
    res.json({ ok: true });
  }));
};
