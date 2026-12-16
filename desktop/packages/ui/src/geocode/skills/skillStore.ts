import { z } from 'zod';
import { create } from 'zustand';

import { runtimeFetch } from '@/lib/runtime-fetch';

// The shell server's routes for the skill store, see web/server/geocode/skill-store.ts.
const STORE_PATH = '/api/geocode/skill-store';

const skillsSchema = z.object({
  skills: z.array(z.object({
    id: z.string(),
    displayName: z.string(),
    version: z.string(),
    description: z.string(),
    author: z.string(),
    deprecated: z.boolean(),
    sourceUrl: z.string().optional(),
    downloadCount: z.number(),
    installedVersion: z.string().nullable(),
    /** Installed, but taken out of the store: it can only be uninstalled. */
    removed: z.boolean(),
  })),
});
const refusalSchema = z.object({ error: z.string() });

export type StoreSkill = z.infer<typeof skillsSchema>['skills'][number];

type SkillStoreState = {
  skills: StoreSkill[];
  /** Why the last request failed, until one succeeds. */
  failure: string | null;
  loading: boolean;
  /** The skills being installed or removed. */
  busy: ReadonlySet<string>;
  /** Lists the store, as published now. */
  load: () => Promise<void>;
  install: (id: string) => Promise<void>;
  uninstall: (id: string) => Promise<void>;
};

/** The failure to show, or null when the request succeeded. */
const failureOf = async (response: Response) => {
  if (response.ok) return null;
  const refusal = refusalSchema.safeParse(await response.json().catch(() => null));
  return refusal.success ? refusal.data.error : `The skill store answered ${response.status}`;
};

export const useSkillStore = create<SkillStoreState>()((set, get) => {
  const change = async (id: string, method: 'POST' | 'DELETE') => {
    set({ busy: new Set([...get().busy, id]) });
    const response = await runtimeFetch(`${STORE_PATH}/${encodeURIComponent(id)}`, { method }).catch((error: Error) => error);
    set({ busy: new Set([...get().busy].filter((busy) => busy !== id)) });
    const failure = response instanceof Error ? response.message : await failureOf(response);
    if (failure) set({ failure });
    else await get().load();
  };
  return {
    skills: [],
    failure: null,
    loading: false,
    busy: new Set(),
    load: async () => {
      set({ loading: true });
      const response = await runtimeFetch(STORE_PATH).catch((error: Error) => error);
      const failure = response instanceof Error ? response.message : await failureOf(response);
      const parsed = failure || response instanceof Error ? null : skillsSchema.safeParse(await response.json().catch(() => null));
      if (parsed?.success) set({ skills: parsed.data.skills, failure: null, loading: false });
      else set({ failure: failure ?? 'The skill store answered in a form this interface cannot read', loading: false });
    },
    install: (id) => change(id, 'POST'),
    uninstall: (id) => change(id, 'DELETE'),
  };
});
