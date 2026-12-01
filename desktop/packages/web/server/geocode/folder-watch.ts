import fs from 'node:fs';
import path from 'node:path';

import express from 'express';
import { z } from 'zod';

import type { Application } from '../lib/shared/http-contracts.js';
import type { JsonObject } from '../lib/shared/json-values.js';

// ui/src/geocode/files/folderChanged.test.ts holds the window's copy to it.
export const FOLDER_CHANGED_EVENT = 'geocode:folder-changed';

// A folder is checked this long after its last event, and at least once a second while events keep coming (an unzip).
const SETTLE_MS = 100;
const MAX_WAIT_MS = 1000;
// Every shown folder is checked again this often, and a watch that failed reopens: FSEvents drops events without a
// signal, and its shared stream loses them while another watch in the process opens or closes.
const SAFETY_MS = 30_000;
// Well past the window's renewal (RENEW_MS in ui/src/geocode/files/useGeoFolderWatch.ts), after which a closed or
// crashed window is forgotten.
const LEASE_MS = 3 * 60_000;

const registrationSchema = z.object({
  client: z.string().min(1).max(100),
  root: z.string().min(1),
  directories: z.array(z.string()),
});

type Timer = ReturnType<typeof setTimeout>;
interface Listing {
  name: string;
  isDirectory(): boolean;
}
interface Watcher {
  close(): void;
  on(event: 'error', listener: () => void): void;
}
interface FolderWatchOptions {
  broadcast: (event: { type: string; properties: JsonObject }) => void;
  platform?: NodeJS.Platform;
  fsWatch?: (root: string, options: { recursive: boolean; persistent: boolean }, listener: (type: string, filename: string | null) => void) => Watcher;
  readdir?: (folder: string, options: { withFileTypes: true }) => Promise<Listing[]>;
  now?: () => number;
}
interface Folder {
  path: string;
  names: string | undefined;
  version: number;
  settle: Timer | undefined;
  deadline: number;
}
interface Root {
  path: string;
  watcher: Watcher | null;
  folders: Map<string, Folder>;
}
interface Client {
  root: Root;
  directories: Map<string, string>;
  expires: number;
}

const errorCode = (cause: unknown) => (cause instanceof Error && 'code' in cause ? String(cause.code) : 'unknown');

/**
 * One recursive watch per root: on Windows a watch holds its folder open, keeping every folder above it from being
 * renamed, and a watch of a single folder goes quiet once it is renamed. An event only says a folder may have changed
 * (on macOS a change of contents can arrive as a rename, on Windows reading a file is one), so a folder is reported
 * only when its names differ from the last check.
 */
export const createFolderWatch = ({
  broadcast,
  platform = process.platform,
  fsWatch = (root, options, listener) => fs.watch(root, options, listener),
  readdir = (folder, options) => fs.promises.readdir(folder, options),
  now = Date.now,
}: FolderWatchOptions) => {
  const paths = platform === 'win32' ? path.win32 : path.posix;
  // Windows paths ignore case. Names inside a folder are compared as they are, so a rename of case alone shows.
  const keyOf = (location: string) => (platform === 'win32' ? location.toLowerCase() : location);
  // A drive's root as a tree spells it without its slash, `C:`, is that drive's current folder to Windows.
  const rooted = (location: string) => (platform === 'win32' && /^[A-Za-z]:$/.test(location) ? `${location}\\` : location);
  // A client's directories map each folder's key to the path as that window spells it.
  const clients = new Map<string, Client>();
  const roots = new Map<string, Root>();
  let safety: Timer | undefined;
  let lastSweep = 0;

  const notify = (root: Root, key: string) => {
    for (const [client, entry] of clients) {
      const spelling = entry.root === root ? entry.directories.get(key) : undefined;
      if (spelling !== undefined) broadcast({ type: FOLDER_CHANGED_EVENT, properties: { client, directories: [spelling] } });
    }
  };

  const check = async (root: Root, key: string, folder: Folder) => {
    clearTimeout(folder.settle);
    folder.settle = undefined;
    folder.deadline = 0;
    folder.version += 1;
    const version = folder.version;
    const names = await readdir(folder.path, { withFileTypes: true }).then(
      (entries) => entries.map((entry) => `${entry.name}${entry.isDirectory() ? '/' : ''}`).sort().join('\0'),
      (cause: unknown) => `!${errorCode(cause)}`,
    );
    // A later check, or the folder no longer shown, has the last word.
    if (version !== folder.version || root.folders.get(key) !== folder) return;
    const previous = folder.names;
    folder.names = names;
    if (previous !== undefined && previous !== names) notify(root, key);
  };

  const mark = (root: Root, key: string, folder: Folder) => {
    const at = now();
    if (!folder.deadline) folder.deadline = at + MAX_WAIT_MS;
    clearTimeout(folder.settle);
    folder.settle = setTimeout(() => void check(root, key, folder), Math.min(SETTLE_MS, folder.deadline - at));
  };

  const markAll = (root: Root) => {
    for (const [key, folder] of root.folders) mark(root, key, folder);
  };

  const unwatch = (root: Root) => {
    root.watcher?.close();
    root.watcher = null;
  };

  const onEvent = (root: Root, filename: string | null) => {
    // No name: Windows dropped events from a full buffer. A full path: the root itself is being deleted, which Windows
    // reports over and over, so the watch closes until the safety check finds the folder back.
    if (!filename || paths.isAbsolute(filename)) {
      if (filename) unwatch(root);
      markAll(root);
      return;
    }
    const key = keyOf(paths.dirname(paths.join(root.path, filename)));
    const folder = root.folders.get(key);
    if (folder) mark(root, key, folder);
  };

  const watch = (root: Root) => {
    try {
      const watcher = fsWatch(root.path, { recursive: true, persistent: false }, (_type, filename) => onEvent(root, filename));
      watcher.on('error', () => {
        if (root.watcher !== watcher) return;
        unwatch(root);
        markAll(root);
      });
      root.watcher = watcher;
    } catch {
      // A root that is missing or cannot be watched waits for the safety check.
    }
  };

  const sweep = () => {
    const at = now();
    // A sweep far behind its interval follows a sleep, which the windows' renewals have not caught up with yet: every
    // lease would look lapsed, so all are renewed instead.
    const slept = at - lastSweep > 2 * SAFETY_MS;
    lastSweep = at;
    for (const [client, entry] of clients) {
      if (slept) entry.expires = at + LEASE_MS;
      else if (entry.expires < at) clients.delete(client);
    }
    prune();
    for (const root of roots.values()) {
      if (!root.watcher) watch(root);
      for (const [key, folder] of root.folders) void check(root, key, folder);
    }
  };

  // Drops the folders no window shows and the roots no window has, and runs the safety check while any is left.
  const prune = () => {
    for (const [rootKey, root] of roots) {
      const shown = new Set<string>();
      for (const entry of clients.values()) {
        if (entry.root === root) for (const key of entry.directories.keys()) shown.add(key);
      }
      for (const [key, folder] of root.folders) {
        if (shown.has(key)) continue;
        clearTimeout(folder.settle);
        root.folders.delete(key);
      }
      if (root.folders.size > 0) continue;
      unwatch(root);
      roots.delete(rootKey);
    }
    if (roots.size === 0 && safety) {
      clearInterval(safety);
      safety = undefined;
    }
    if (roots.size > 0 && !safety) {
      lastSweep = now();
      safety = setInterval(sweep, SAFETY_MS);
      safety.unref();
    }
  };

  /** Replaces what `client` shows: folders under `rootPath`, none to stop. */
  const register = (client: string, rootPath: string, directories: readonly string[]) => {
    clients.delete(client);
    if (directories.length > 0 && paths.isAbsolute(rooted(rootPath))) {
      const resolvedRoot = paths.resolve(rooted(rootPath));
      const rootKey = keyOf(resolvedRoot);
      const root: Root = roots.get(rootKey) ?? { path: resolvedRoot, watcher: null, folders: new Map() };
      const shown = new Map<string, string>();
      for (const directory of directories) {
        const resolved = paths.resolve(rooted(directory));
        const key = keyOf(resolved);
        shown.set(key, directory);
        if (root.folders.has(key)) continue;
        const folder: Folder = { path: resolved, names: undefined, version: 0, settle: undefined, deadline: 0 };
        root.folders.set(key, folder);
        void check(root, key, folder);
      }
      clients.set(client, { root, directories: shown, expires: now() + LEASE_MS });
      if (!roots.has(rootKey)) {
        roots.set(rootKey, root);
        watch(root);
      }
    }
    prune();
  };

  return { register };
};

export const registerFolderWatch = (app: Application, { broadcast }: Pick<FolderWatchOptions, 'broadcast'>) => {
  const folderWatch = createFolderWatch({ broadcast });
  app.post('/api/geocode/folder-watch', express.json({ limit: '1mb' }), (req, res) => {
    const parsed = registrationSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'A folder watch needs a client, a root and the folders it shows.' });
      return;
    }
    folderWatch.register(parsed.data.client, parsed.data.root, parsed.data.directories);
    res.status(204).end();
  });
};
