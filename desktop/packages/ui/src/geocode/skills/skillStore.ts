import { z } from 'zod';
import { create } from 'zustand';

import { runtimeFetch } from '@/lib/runtime-fetch';
import { delay } from '@/lib/timing/delay';
import { useUIStore } from '@/stores/useUIStore';

// The shell server's routes for the skill store, see web/server/geocode/skill-store.ts.
const STORE_PATH = '/api/geocode/skill-store';

// How often the window asks how far the installs under way have got.
const PROGRESS_INTERVAL_MS = 300;

const skillSchema = z.object({
  id: z.string(),
  displayName: z.string(),
  version: z.string(),
  description: z.string(),
  author: z.string(),
  license: z.string(),
  deprecated: z.boolean(),
  sourceUrl: z.string().optional(),
  downloadCount: z.number(),
  size: z.number(),
  installedVersion: z.string().nullable(),
  /** Installed, but taken out of the store: it can only be uninstalled. */
  removed: z.boolean(),
});
const listSchema = z.object({ skills: z.array(skillSchema), fetchedAt: z.string().optional() });
const readmeSchema = z.object({ file: z.string().nullable(), markdown: z.string().nullable(), page: z.string().nullable() });
const progressSchema = z.object({ progress: z.record(z.string(), z.object({ done: z.number(), total: z.number() })) });
const refusalSchema = z.object({ error: z.string() });

export type StoreSkill = z.infer<typeof skillSchema>;
export type Change = 'install' | 'update' | 'uninstall';
export type Progress = { done: number; total: number };

/**
 * A README as the window shows it. Unread until an answer comes; then the latest from GitHub, or, while GitHub cannot
 * be reached, the answer given last. file, markdown and page, its page on GitHub, are null for a skill without one.
 */
export type Readme = {
  read: boolean;
  file: string | null;
  markdown: string | null;
  page: string | null;
  latest: boolean;
  checking: boolean;
};

type SkillStoreState = {
  /** The listed skills, in the order the page first showed them: an opening of the page never reorders its rows. */
  skills: StoreSkill[];
  /** When the catalog shown was read, while it is the copy read last rather than the latest. */
  fetchedAt: string | null;
  latest: boolean;
  checking: boolean;
  /** The latest catalog could not be read; the copy read last, if any, is shown. */
  unreachable: boolean;
  /** Rows the store no longer lists, kept until the page is opened again because the user changed them. */
  gone: readonly string[];
  selected: string | null;
  changes: Readonly<Record<string, Change>>;
  progress: Readonly<Record<string, Progress>>;
  /** Why a change failed, until the skill is changed again. */
  failures: Readonly<Record<string, { change: Change; message: string }>>;
  /** By skill and window language. */
  readmes: Readonly<Record<string, Readme>>;
  open: () => void;
  close: () => void;
  refresh: () => Promise<void>;
  select: (id: string) => void;
  /** Whether it succeeded; an install or an update of an installed skill. */
  install: (id: string) => Promise<boolean>;
  uninstall: (id: string) => Promise<boolean>;
  loadReadme: (id: string, locale: string) => void;
};

/** The failure to show, or null when the request succeeded. */
const failureOf = async (response: Response | Error) => {
  if (response instanceof Error) return response.message;
  if (response.ok) return null;
  const refusal = refusalSchema.safeParse(await response.json().catch(() => null));
  return refusal.success ? refusal.data.error : `The skill store answered ${response.status}`;
};

const read = async <T>(path: string, schema: z.ZodType<T>) => {
  const response = await runtimeFetch(path).catch((error: Error) => error);
  if (!(response instanceof Error) && response.ok) {
    const parsed = schema.safeParse(await response.json().catch(() => null));
    return parsed.success ? parsed.data : undefined;
  }
  return undefined;
};

const byDownloads = (a: StoreSkill, b: StoreSkill) => Number(a.removed) - Number(b.removed) || b.downloadCount - a.downloadCount;

export const readmeKey = (id: string, locale: string) => `${id}:${locale}`;

export const useSkillStore = create<SkillStoreState>()((set, get) => {
  // Rows the user changed in this opening of the page, which stay listed even when the store drops them.
  const touched = new Set<string>();
  let polling = false;

  // A list read since the page opened updates rows in place and adds new ones at the end, so nothing moves under the
  // pointer; the next opening sorts by downloads again.
  const show = ({ skills }: z.infer<typeof listSchema>) => {
    const current = get().skills;
    const next = new Map(skills.map((skill) => [skill.id, skill]));
    const kept = current.flatMap((skill) => {
      const update = next.get(skill.id);
      return update ? [update] : touched.has(skill.id) ? [skill] : [];
    });
    const added = skills.filter((skill) => !current.some((shown) => shown.id === skill.id)).sort(byDownloads);
    set({ skills: [...kept, ...added], gone: kept.filter((skill) => !next.has(skill.id)).map((skill) => skill.id) });
  };

  const loadCached = async () => {
    const cached = await read(`${STORE_PATH}?cached=1`, listSchema);
    if (cached && !get().latest) {
      show(cached);
      set({ fetchedAt: cached.fetchedAt ?? null });
    }
  };

  const loadLatest = async () => {
    set({ checking: true });
    const latest = await read(STORE_PATH, listSchema);
    if (latest) {
      show(latest);
      set({ latest: true, fetchedAt: null, unreachable: false });
    } else {
      set({ unreachable: true });
    }
    set({ checking: false });
  };

  const poll = async () => {
    if (polling) return;
    polling = true;
    while (Object.values(get().changes).some((change) => change !== 'uninstall')) {
      const answer = await read(`${STORE_PATH}/progress`, progressSchema);
      if (answer) set({ progress: answer.progress });
      await delay(PROGRESS_INTERVAL_MS);
    }
    set({ progress: {} });
    polling = false;
  };

  const change = async (id: string, kind: Change) => {
    touched.add(id);
    const { [id]: _failure, ...failures } = get().failures;
    set({ changes: { ...get().changes, [id]: kind }, failures });
    if (kind !== 'uninstall') void poll();
    const response = await runtimeFetch(`${STORE_PATH}/${encodeURIComponent(id)}`, { method: kind === 'uninstall' ? 'DELETE' : 'POST' })
      .catch((error: Error) => error);
    const failure = await failureOf(response);
    const { [id]: _change, ...changes } = get().changes;
    if (failure) {
      set({ changes, failures: { ...get().failures, [id]: { change: kind, message: failure } } });
      return false;
    }
    // Shown done at once; the list read next confirms it, and the store's other changes since.
    const installedVersion = (skill: StoreSkill) => (kind === 'uninstall' ? null : skill.version);
    set({ changes, skills: get().skills.map((skill) => (skill.id === id ? { ...skill, installedVersion: installedVersion(skill) } : skill)) });
    void loadLatest();
    return true;
  };

  return {
    skills: [],
    fetchedAt: null,
    latest: false,
    checking: false,
    unreachable: false,
    gone: [],
    selected: null,
    changes: {},
    progress: {},
    failures: {},
    readmes: {},
    open: () => {
      void loadCached();
      void loadLatest();
    },
    // Changes under way go on, and are shown when the page opens again; the rows and READMEs are read afresh.
    close: () => {
      touched.clear();
      set({ skills: [], fetchedAt: null, latest: false, unreachable: false, gone: [], failures: {}, readmes: {} });
    },
    refresh: loadLatest,
    select: (id) => set({ selected: id }),
    install: (id) => change(id, get().skills.find((skill) => skill.id === id)?.installedVersion ? 'update' : 'install'),
    uninstall: (id) => change(id, 'uninstall'),
    // The copy read last shows at once, the latest replaces it when it comes; each opening of a skill reads it again.
    loadReadme: (id, locale) => {
      const key = readmeKey(id, locale);
      const path = `${STORE_PATH}/${encodeURIComponent(id)}/readme?locale=${encodeURIComponent(locale)}`;
      const update = (readme: Partial<Readme>) => {
        const current = get().readmes[key] ?? { read: false, file: null, markdown: null, page: null, latest: false, checking: false };
        set({ readmes: { ...get().readmes, [key]: { ...current, ...readme } } });
      };
      update({ checking: true });
      void read(`${path}&cached=1`, readmeSchema).then((cached) => {
        if (cached && !get().readmes[key]?.latest) update({ read: true, ...cached });
      });
      void read(path, readmeSchema).then((latest) => {
        update(latest ? { read: true, latest: true, checking: false, ...latest } : { latest: false, checking: false });
      });
    },
  };
});

/** The store's page, with the skill picked, as the Skills page opens a store skill there. A store skill's id is its name. */
export const openInSkillStore = (name: string) => {
  useSkillStore.getState().select(name);
  useUIStore.getState().setSettingsPage('skills.catalog');
};
