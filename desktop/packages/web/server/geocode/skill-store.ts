import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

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

// A skill's README is not published with it: it is read from GeoCode-Release's main branch each time the window shows
// the skill, so an edit shows without a new version. GitHub raw first, as for the skills' other files; then
// gcore.jsdelivr.net for networks that cut raw off, though jsdelivr can serve a branch's files hours old, and serves
// none of a branch over 50 MB, which main, holding every skill's data, can grow past. Both are the repository's root.
const README_BASES = [
  'https://raw.githubusercontent.com/zzhonglei/GeoCode-Release/main',
  'https://gcore.jsdelivr.net/gh/zzhonglei/GeoCode-Release@main',
];

// The repository's files as GitHub shows them, where a README's links lead: a raw .md would show as plain text, and raw
// serves no folder.
const REPOSITORY_PAGES = 'https://github.com/zzhonglei/GeoCode-Release/blob/main';

const readmeFolder = (id: string) => `contributions/${id}/manifest/`;

const SKILL_ID = /^[a-z][a-z0-9-]*[a-z0-9]$/;

// A window language, as a README in it is named: README.zh-CN.md. README.md is the English one, shown in place of one in
// the window's language.
const LOCALE = /^[a-z]{2}(?:-[A-Z]{2})?$/;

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
    size: z.number(),
    packageFiles: z.array(z.object({ source: z.string(), dest: z.string(), ref: z.string() })),
  })),
});
type Catalog = z.infer<typeof catalogSchema>;

// What is installed: each skill's version.
const installedSchema = z.record(z.string(), z.object({ version: z.string() }));
type Installed = z.infer<typeof installedSchema>;

// What the window is told of a skill's README: the file shown, its text and its page on GitHub, all null for a skill
// without one.
const readmeSchema = z.object({ file: z.string().nullable(), markdown: z.string().nullable(), page: z.string().nullable() });
type Readme = z.infer<typeof readmeSchema>;

// A catalog or a README is a few kilobytes that a reachable source answers within a second; one that does not answer,
// as either can from mainland China, is given up on soon enough that the window is not left waiting.
const TEXT_TIMEOUT_MS = 5_000;

// Text in the form the schema describes, or undefined for any other, unparsable ones included.
const parse = async <T>(schema: z.ZodType<T>, text: string) => {
  const parsed = schema.safeParse(await Promise.resolve(text).then(JSON.parse).catch(() => null));
  return parsed.success ? parsed.data : undefined;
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
// every file wait out the connect timeout. Bytes are counted as they arrive, for the install's progress, and taken
// back when the source fails, so a file asked again is not counted twice.
const download = async (bases: Map<string, string[]>, file: { source: string; ref: string }, count: (bytes: number) => void) => {
  for (const base of bases.get(file.ref) ?? []) {
    let received = 0;
    const content = await fetch(`${base}/${file.source}`)
      .then(async (response) => {
        if (!response.ok || !response.body) return undefined;
        const chunks: Uint8Array[] = [];
        const reader = response.body.getReader();
        for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
          chunks.push(chunk.value);
          received += chunk.value.length;
          count(chunk.value.length);
        }
        return Buffer.concat(chunks);
      })
      .catch(() => undefined);
    if (content && isPublishedAs(content, file.source)) return content;
    count(-received);
    bases.set(file.ref, [...(bases.get(file.ref) ?? []).filter((other) => other !== base), base]);
  }
  throw new Error(`Could not download ${file.source}.`);
};

// A README's relative links and images point into its folder on GitHub; the window, showing it as a document of its
// own, would resolve them against the app. Outside fenced code, in the inline, reference and HTML forms README authors
// write, an image, by its extension or as a src, is made absolute against the source that answered, and a link against
// GitHub's page of it; one starting with / against the repository's root, as GitHub does.
const INLINE_TARGET = /(\]\(\s*<?)([^)\s>]+)/g;
const REFERENCE_TARGET = /^(\s{0,3}\[[^\]]+\]:\s*<?)([^\s>]+)/;
const HTML_TARGET = /(\b(src|href)\s*=\s*["'])([^"']+)/gi;
const FENCE = /^\s{0,3}(?:```|~~~)/;
const IMAGE = /\.(?:png|jpe?g|gif|svg|webp|avif)(?:[?#].*)?$/i;

const absolutize = (markdown: string, root: string, folder: string) => {
  const resolve = (target: string, image: boolean) => {
    if (/^(?:[a-z][a-z\d+.-]*:|#|\/\/)/i.test(target)) return target;
    const path = target.startsWith('/') ? target.slice(1) : `${folder}${target}`;
    return new URL(path, `${image ? root : REPOSITORY_PAGES}/`).href;
  };
  const markdownTarget = (_: string, lead: string, target: string) => lead + resolve(target, IMAGE.test(target));
  const htmlTarget = (_: string, lead: string, attribute: string, target: string) =>
    lead + resolve(target, attribute.toLowerCase() === 'src' || IMAGE.test(target));
  let fenced = false;
  return markdown.split('\n').map((line) => {
    if (FENCE.test(line)) {
      fenced = !fenced;
      return line;
    }
    return fenced ? line : line.replace(INLINE_TARGET, markdownTarget).replace(REFERENCE_TARGET, markdownTarget).replace(HTML_TARGET, htmlTarget);
  }).join('\n');
};

// In the window's language first, then README.md.
const readmeFiles = (locale: string) => (locale === 'en' ? ['README.md'] : [`README.${locale}.md`, 'README.md']);

const DOWNLOADS_AT_ONCE = 6;

// An open file on Windows can briefly stop the whole directory moving, even after the writer has finished.
const retryBusy = async <T>(work: () => Promise<T>, platform = process.platform) => {
  for (let attempt = 0; ; attempt++) {
    try {
      return await work();
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? error.code : undefined;
      if (platform !== 'win32' || (code !== 'EBUSY' && code !== 'EPERM') || attempt >= 3) throw error;
      await delay(50 * (attempt + 1));
    }
  }
};

const move = (from: string, to: string) => retryBusy(() => fs.rename(from, to));

// Where the store installs skills, in the kernel's data directory, for the kernel to read (GeoSkills.storeOf in
// kernel/packages/core/src/geocode/skills.ts).
export const storeFolder = () => path.join(kernelDataDir(), 'skill-store');

/** Whether a skill's file is in a skill the store installed, which only the store changes. */
export const isStoreSkillFile = (file: string) => {
  const relative = path.relative(storeFolder(), path.resolve(file));
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
};

/**
 * Installs skills from GeoCode's skill store into skill-store/ in the kernel's data directory, which the kernel reads
 * and watches (kernel/packages/core/src/geocode/skills.ts). The network is used only when the window asks: the catalog
 * is fetched each time the store is listed or a skill installed, so neither works from one published long ago, and a
 * skill's README each time the window shows the skill.
 *
 * The catalog and the READMEs last read are kept in skill-store/.cache, which the kernel's scan skips as it does any
 * folder named with a dot, for the window to show while the store cannot be reached. Only what was read whole and
 * parsed is kept, and a failed read never replaces it; an install never uses it.
 */
export const registerSkillStore = (
  app: Application,
  { catalogUrls = CATALOG_URLS, readmeBases = README_BASES }: { catalogUrls?: readonly string[]; readmeBases?: readonly string[] } = {},
) => {
  const store = storeFolder();
  const record = path.join(store, 'installed.json');
  const cachedCatalog = path.join(store, '.cache', 'catalog.json');
  const cachedReadme = (id: string, locale: string) => path.join(store, '.cache', 'readme', `${id}.${locale}.json`);
  // The installs under way, in bytes placed of the skill's size.
  const progress = new Map<string, { done: number; total: number }>();
  // A source that fails goes last, for the rest of the app's run: on a network that cuts raw off, each README would
  // otherwise wait out the timeout before asking jsdelivr.
  let readmeSources = [...readmeBases];
  // One change at a time: each rewrites installed.json whole.
  let changes: Promise<unknown> = Promise.resolve();
  const serial = <T>(change: () => Promise<T>) => {
    const done = changes.then(change);
    changes = done.catch(() => undefined);
    return done;
  };

  // A copy that cannot be written costs only what the window can show offline, so the read it keeps still succeeds.
  // One cut short, as by the app quitting, fails to parse when read and counts as none.
  const keep = (file: string, text: string) =>
    fs.mkdir(path.dirname(file), { recursive: true }).then(() => fs.writeFile(file, text)).catch(() => undefined);

  const fetchCatalog = async () => {
    for (const url of catalogUrls) {
      const response = await fetch(url, { signal: AbortSignal.timeout(TEXT_TIMEOUT_MS) }).catch(() => undefined);
      const text = response?.ok ? await response.text().catch(() => undefined) : undefined;
      const catalog = text === undefined ? undefined : await parse(catalogSchema, text);
      if (!text || !catalog) continue;
      await keep(cachedCatalog, text);
      return catalog;
    }
    throw new Error('The skill store could not be reached.');
  };

  // The catalog read last and when, or nothing: a copy this app cannot parse, as one of an earlier catalog version,
  // counts as none.
  const readCachedCatalog = async () => {
    const text = await fs.readFile(cachedCatalog, 'utf8').catch(() => undefined);
    const catalog = text === undefined ? undefined : await parse(catalogSchema, text);
    const stat = catalog ? await fs.stat(cachedCatalog).catch(() => undefined) : undefined;
    return catalog && stat ? { catalog, fetchedAt: stat.mtime.toISOString() } : undefined;
  };

  // A file's text, its links made absolute; null when a source answers that the folder has no such file; undefined when
  // none answers at all, which is not taken for missing.
  const fetchReadmeFile = async (id: string, file: string) => {
    for (const base of readmeSources) {
      const response = await fetch(`${base}/${readmeFolder(id)}${file}`, { signal: AbortSignal.timeout(TEXT_TIMEOUT_MS) }).catch(() => undefined);
      if (response?.status === 404) return null;
      const text = response?.ok ? await response.text().catch(() => undefined) : undefined;
      if (text !== undefined) return absolutize(text, base, readmeFolder(id));
      readmeSources = [...readmeSources.filter((other) => other !== base), base];
    }
    return undefined;
  };

  // The answer is kept whole, by skill and language, for the window to show while no source answers.
  const fetchReadme = async (id: string, locale: string): Promise<Readme> => {
    for (const file of readmeFiles(locale)) {
      const markdown = await fetchReadmeFile(id, file);
      if (markdown === undefined) throw new Error(`The README of ${id} could not be reached.`);
      if (markdown === null) continue;
      const readme = { file, markdown, page: `${REPOSITORY_PAGES}/${readmeFolder(id)}${file}` };
      await keep(cachedReadme(id, locale), JSON.stringify(readme));
      return readme;
    }
    const none = { file: null, markdown: null, page: null };
    await keep(cachedReadme(id, locale), JSON.stringify(none));
    return none;
  };

  // A missing record is normal before the first install. A locked one still holds the other skills' versions.
  const readInstalled = async (): Promise<Installed> => {
    const text = await retryBusy(() => fs.readFile(record, 'utf8')).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return '{}';
      throw error;
    });
    return (await parse(installedSchema, text)) ?? {};
  };

  // Keep the previous skill until the record is also in place. Replacing the record can fail even after reading it.
  const change = async (id: string, version?: string) => {
    const target = path.join(store, id);
    const temp = path.join(store, `.download-${id}`);
    const aside = path.join(store, `.old-${id}`);
    const next = path.join(store, `.installed-${randomUUID()}.json`);
    const installed = await readInstalled();
    if (version === undefined) delete installed[id];
    else installed[id] = { version };

    try {
      await fs.writeFile(next, `${JSON.stringify(installed, null, 2)}\n`, { flag: 'wx' });
      await fs.rm(aside, { recursive: true, force: true });
      const hadCopy = await move(target, aside).then(() => true, (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return false;
        throw error;
      });
      let placed = false;
      try {
        if (version !== undefined) {
          await move(temp, target);
          placed = true;
        }
        await move(next, record);
      } catch (error) {
        if (placed) await move(target, temp);
        if (hadCopy) await move(aside, target);
        throw error;
      }
      await fs.rm(aside, { recursive: true, force: true }).catch(() => undefined);
    } finally {
      await fs.rm(next, { force: true }).catch(() => undefined);
    }
  };

  const isPresent = (id: string) => fs.access(path.join(store, id, 'SKILL.md')).then(() => true, () => false);

  // Downloaded whole into a hidden folder the kernel skips, then swapped in by renames: the installed copy is moved
  // aside, not deleted, before the new one takes its place, and moved back if that fails. On Windows a file in use, as
  // a skill's script running or a scanner reading what was just written, stops a delete halfway but fails a rename
  // whole. A file installed with the content it is published with is reused instead of downloaded again, so an update
  // that leaves SKILL.md alone is not counted as another download of it; one changed or deleted since is downloaded.
  const install = (id: string) => serial(async () => {
    const catalog = await fetchCatalog();
    const entry = catalog.skills.find((skill) => skill.id === id);
    if (!entry) return false;
    const placed = { done: 0, total: entry.size };
    const count = (bytes: number) => {
      placed.done += bytes;
    };
    progress.set(id, placed);
    try {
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
        const reused = current && isPublishedAs(current, file.source) ? current : undefined;
        if (reused) count(reused.length);
        await fs.writeFile(destination, reused ?? await download(bases, file, count));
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
      await change(id, entry.version);
      return true;
    } finally {
      progress.delete(id);
    }
  });

  const uninstall = (id: string) => serial(() => change(id));

  // The catalog's skills as the window lists them, with what is installed here.
  const list = async (catalog: Catalog) => {
    const installed = await readInstalled();
    const offered = await Promise.all(catalog.skills.map(async ({ packageFiles: _files, ...skill }) => {
      const installedVersion = (await isPresent(skill.id)) ? installed[skill.id]?.version ?? null : null;
      return { ...skill, installedVersion, removed: false };
    }));
    // A deprecated skill is no longer offered: only those who have it see it, to keep it updated or uninstall it.
    const listed = offered.filter((skill) => !skill.deprecated || skill.installedVersion);
    // A skill taken out of the store stays installed, and listed, so it can still be uninstalled.
    const removed = await Promise.all(Object.entries(installed)
      .filter(([id]) => !catalog.skills.some((skill) => skill.id === id))
      .map(async ([id, { version }]) => ((await isPresent(id))
        ? [{ id, displayName: id, version, description: '', author: '', tags: [], license: '', deprecated: false, downloadCount: 0, size: 0, installedVersion: version, removed: true }]
        : [])));
    return [...listed, ...removed.flat()];
  };

  // A store error reaches the window as 502, with its message.
  const answer = async (res: Response, work: () => Promise<void>) => {
    await work().catch((error: Error) => res.status(502).json({ error: error.message }));
  };

  // With cached, the list from the catalog read last, and when it was read; 404 when none was.
  app.get<unknown, Record<string, string>, { cached?: string }>('/api/geocode/skill-store', (req, res) => answer(res, async () => {
    if (req.query.cached === undefined) {
      res.json({ skills: await list(await fetchCatalog()) });
      return;
    }
    const cached = await readCachedCatalog();
    if (cached) res.json({ skills: await list(cached.catalog), fetchedAt: cached.fetchedAt });
    else res.status(404).json({ error: 'The skill store has not been listed before.' });
  }));

  app.get('/api/geocode/skill-store/progress', (_req, res) => {
    res.json({ progress: Object.fromEntries(progress) });
  });

  // The README in the window's language, else README.md; null fields when the skill has none. With cached, the answer
  // given last in this language; 404 when none was.
  app.get<unknown, { id: string }, { locale?: string; cached?: string }>('/api/geocode/skill-store/:id/readme', (req, res) => answer(res, async () => {
    const { id } = req.params;
    const locale = req.query.locale ?? 'en';
    if (!SKILL_ID.test(id) || !LOCALE.test(locale)) {
      res.status(404).json({ error: `No README of ${id} in ${locale}.` });
      return;
    }
    if (req.query.cached === undefined) {
      res.json(await fetchReadme(id, locale));
      return;
    }
    const text = await fs.readFile(cachedReadme(id, locale), 'utf8').catch(() => undefined);
    const cached = text === undefined ? undefined : await parse(readmeSchema, text);
    if (cached) res.json(cached);
    else res.status(404).json({ error: `No README of ${id} read before.` });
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
