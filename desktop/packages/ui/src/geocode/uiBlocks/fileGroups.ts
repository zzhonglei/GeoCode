import { z } from 'zod';

import { withoutListedSidecars } from '@/geocode/files/geoSidecars';
import { getRelativeFilePath, isFilePathWithinDirectory, normalizeFilePath, toAbsoluteFilePath } from '@/lib/path-utils';
import { runtimeFetch } from '@/lib/runtime-fetch';
import { formatPathForDisplay } from '@/lib/utils';

/** A file the agent listed, its path made absolute. */
export type ListedFile = { path: string; name: string; note: string };

/** The files of one folder, in the order the agent listed them; `folder` null when they all share one. */
export type FileGroup = { folder: string | null; files: ListedFile[] };

// What the stat route answers, with `optional`, for a path where nothing is.
const nothingThere = z.object({ exists: z.literal(false) });

const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));

// The escapes a block's strings read, as JSON does, where a Windows path written with single backslashes has them: no
// file's path holds these characters, so each is put back as the backslash and letter the agent wrote.
const ESCAPED = new Map([['\b', '\\b'], ['\f', '\\f'], ['\n', '\\n'], ['\r', '\\r'], ['\t', '\\t']]);
const unescaped = (path: string) => path.replace(/[\b\f\n\r\t]/g, (character) => ESCAPED.get(character) ?? character);

// A path as two spellings of one file compare: on Windows, where the agent may write C: or c:, without case.
const comparable = (path: string) => (/^[A-Za-z]:\//.test(path) || path.startsWith('//') ? path.toLowerCase() : path);

/** Whether a path names its file wholly, from a drive, the root or a share, rather than from some directory. */
export const isAbsolutePath = (path: string) => /^(?:[A-Za-z]:)?\//.test(path);

/**
 * The files a Files block lists, by folder: each path against the session's directory, once, a Shapefile's sidecars
 * left to its main file, as the file tree shows a dataset. Grouped only when they lie in several folders, the folders
 * in the order their first file came; in one, its heading would only repeat itself.
 */
export function groupFiles(
  listed: { path: string; note: string }[],
  directory: string | undefined,
  home: string,
): FileGroup[] {
  const seen = new Set<string>();
  const files = listed.flatMap(({ path, note }) => {
    const written = normalizeFilePath(unescaped(path.trim()));
    // ~ as a shell reads it: the agent writes paths so, as the interface shows them.
    const expanded = home && (written === '~' || written.startsWith('~/')) ? `${home}${written.slice(1)}` : written;
    const absolute = normalizeFilePath(toAbsoluteFilePath(directory, expanded));
    if (!absolute || seen.has(comparable(absolute))) return [];
    seen.add(comparable(absolute));
    return [{ path: absolute, name: absolute.slice(absolute.lastIndexOf('/') + 1), note }];
  });
  const kept = withoutListedSidecars(files);
  const folders = new Map<string, string>();
  for (const file of kept) {
    const folder = parentOf(file.path);
    if (!folders.has(comparable(folder))) folders.set(comparable(folder), folder);
  }
  if (folders.size <= 1) return kept.length > 0 ? [{ folder: null, files: kept }] : [];
  return [...folders].map(([key, folder]) => ({ folder, files: kept.filter((file) => comparable(parentOf(file.path)) === key) }));
}

/**
 * A folder as its heading names it: relative to the session's directory inside it, `root` for that directory itself,
 * and from the home directory, as ~, outside it.
 */
export function folderLabel(folder: string, directory: string | undefined, home: string, root: string): string {
  if (directory && getRelativeFilePath(folder, directory) === '.') return root;
  if (directory && isFilePathWithinDirectory(folder, directory)) return `${getRelativeFilePath(folder, directory)}/`;
  return `${formatPathForDisplay(folder, home)}/`;
}

/**
 * Whether the server says no file is at `path`; false too when it could not say, as for a folder (a File Geodatabase)
 * or a failed request: a card is marked missing only when it surely is.
 */
export async function fileIsMissing(path: string, directory: string | undefined): Promise<boolean> {
  // Without the session's directory a relative path would be read from wherever the server runs.
  if (!directory && !isAbsolutePath(path)) return false;
  try {
    const response = await runtimeFetch('/api/fs/stat', {
      query: new URLSearchParams({ path, optional: 'true', allowOutsideWorkspace: 'true' }),
      cache: 'no-store',
      headers: directory ? { 'x-opencode-directory': directory } : undefined,
    });
    if (!response.ok) return false;
    return nothingThere.safeParse(await response.json().catch(() => null)).success;
  } catch {
    return false;
  }
}
