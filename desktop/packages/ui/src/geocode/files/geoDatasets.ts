import { toast } from '@/components/ui';
import { getRegisteredRuntimeAPIs } from '@/contexts/runtimeAPIRegistry';
import type { FilesAPI } from '@/lib/api/types';
import { useI18nStore } from '@/lib/i18n';
import { geoDataFormat } from '@/geocode/preview/geoFiles';
import { datasetText } from './datasetText';
import { claimSidecars, sidecarClaims } from './geoSidecars';

/**
 * Renaming, moving and deleting a geographic dataset as one: its main file takes the sidecars it alone owns, so none
 * is left behind hidden or split from the data it describes. A sidecar keeps what follows the main file's stem
 * (`roads.shp.xml` becomes `streets.shp.xml`), as GDAL renames a dataset; QGIS keeps only the last suffix. The file
 * trees reach these only through moveWorkspacePath, their create and delete dialogs and useFileTreeUpload: another way
 * to rename, write, upload or delete there acts on the file alone.
 */

// A drive's root keeps its slash: `C:` alone, as a file tree may spell the root, is the drive's current folder to
// Windows.
const folderOf = (directory: string): string => (/^[A-Za-z]:$/.test(directory) ? `${directory}/` : directory);

const parentAndName = (path: string) => {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return { parent: folderOf(path.slice(0, cut)), name: path.slice(cut + 1) };
};

const inFolder = (folder: string, name: string): string => `${folder.replace(/[\\/]+$/, '')}/${name}`;

const stemOf = (name: string): string => name.slice(0, name.lastIndexOf('.'));

const extensionOf = (name: string): string => (name.includes('.') ? name.slice(name.lastIndexOf('.')) : '');

const text = () => datasetText(useI18nStore.getState().locale);

/** The sidecars a dataset's main file alone owns, by name; none for any other file. */
export const datasetParts = async (files: FilesAPI, path: string): Promise<string[]> => {
  if (!geoDataFormat(path)) return [];
  const { parent, name } = parentAndName(path);
  const { entries } = await files.listDirectory(parent, { respectGitignore: false });
  const claims = await sidecarClaims(parent, entries, files);
  return [...claims].filter(([, owners]) => owners.length === 1 && owners[0] === name).map(([part]) => part);
};

/**
 * Whether a rename would give a dataset's main file another extension, which the names of its sidecars carry; it
 * tells the user so when it would. A main file with no sidecars may take any name.
 */
export const refusesDatasetRename = async (files: FilesAPI, fromPath: string, toPath: string): Promise<boolean> => {
  const from = parentAndName(fromPath).name;
  const extension = extensionOf(from);
  if (extensionOf(parentAndName(toPath).name).toLowerCase() === extension.toLowerCase()) return false;
  if ((await datasetParts(files, fromPath)).length === 0) return false;
  toast.error(text().extensionKept(from, extension));
  return true;
};

/**
 * Whether a new file would take the name of a sidecar the tree hides, which writing it would empty unseen; it tells
 * the user so when it would. Any other name is left as upstream treats it. A folder that cannot be read refuses
 * nothing: the write then meets the same failure.
 */
export const refusesHiddenSidecarName = async (files: FilesAPI, path: string): Promise<boolean> => {
  const { parent, name } = parentAndName(path);
  const listed = await files.listDirectory(parent, { respectGitignore: false }).catch(() => null);
  if (!listed) return false;
  const owner = (await sidecarClaims(parent, listed.entries, files)).get(name)?.[0];
  if (!owner) return false;
  toast.error(text().sidecarTaken(name, owner));
  return true;
};

type Move = { from: string; to: string };
type Rename = NonNullable<FilesAPI['rename']>;

// A rollback can itself meet a file in use. Report the actual locations, including parts we never reached.
const restore = async (rename: Rename, moved: Move[], all: Move[]) => {
  const stranded = new Set<string>();
  for (const back of [...moved].reverse()) {
    if (!(await rename(back.to, back.from).then((answer) => answer.success, () => false))) stranded.add(back.to);
  }
  if (stranded.size > 0) {
    toast.error(text().datasetSplit(all.map((move) => (stranded.has(move.to) ? move.to : move.from))));
  }
};

const moveParts = async (rename: Rename, moves: Move[], main?: Move) => {
  const moved = main ? [main] : [];
  try {
    for (const move of moves) {
      if (!(await rename(move.from, move.to)).success) throw new Error(`Could not move ${move.from}`);
      moved.push(move);
    }
  } catch (error) {
    await restore(rename, moved, main ? [main, ...moves] : moves);
    throw error;
  }
};

/**
 * Renames or moves a file as `files.rename` does; a dataset's main file takes its sidecars along. A part that cannot
 * move, a taken name among them, puts the moved files back and fails with that part's error.
 */
export const renameDataset = async (files: FilesAPI, fromPath: string, toPath: string): Promise<{ success: boolean; path: string }> => {
  if (!files.rename) throw new Error('Renaming is not supported');
  const rename = files.rename;
  const parts = await datasetParts(files, fromPath);
  if (parts.length === 0) return rename(fromPath, toPath);

  const from = parentAndName(fromPath);
  const to = parentAndName(toPath);
  const stem = stemOf(from.name);
  const moves = parts.map((part) => ({
    from: inFolder(from.parent, part),
    to: inFolder(to.parent, `${stemOf(to.name)}${part.slice(stem.length)}`),
  }));
  const result = await rename(fromPath, toPath);
  if (!result.success) return result;
  await moveParts(rename, moves, { from: fromPath, to: toPath });
  return result;
};

/**
 * A replacing upload deletes the sidecars of the old data that it does not bring, as GDAL deletes a dataset it writes
 * over: left beside the new data they describe the old, and GDAL draws a stale `.ovr` as the new raster's overviews.
 *
 * An upload runs twice. The first pass writes the files whose names are free and holds back the rest, a dataset with
 * a name taken whole; the second replaces those the user confirms. The old sidecars are read in the first pass, for
 * the replace dialog to name them before it is answered, and kept with the held-back files for the second to delete.
 */
type Stale = Map<string, string[]>;

const staleOfHeldBack = new WeakMap<readonly File[], Stale>();

const readStale = async (files: FilesAPI, directory: string, names: readonly string[]): Promise<Stale> => {
  const stale: Stale = new Map();
  if (!names.some((name) => geoDataFormat(name))) return stale;
  // A folder that cannot be read names none, and the upload goes on as upstream does it.
  const listed = await files.listDirectory(folderOf(directory), { respectGitignore: false }).catch(() => null);
  if (!listed) return stale;
  const claims = await sidecarClaims(folderOf(directory), listed.entries, files);
  const brought = new Set(names.map((name) => name.toLowerCase()));
  for (const [part, owners] of claims) {
    if (owners.length !== 1 || !names.includes(owners[0]) || brought.has(part.toLowerCase())) continue;
    stale.set(owners[0], [...(stale.get(owners[0]) ?? []), part]);
  }
  return stale;
};

/** Before an upload's pass: the old sidecars its main files would leave. */
export const staleBeforeUpload = async (
  directory: string,
  uploads: readonly File[],
  replacing: boolean,
  files: FilesAPI | undefined = getRegisteredRuntimeAPIs()?.files,
): Promise<Stale> => {
  if (replacing) return staleOfHeldBack.get(uploads) ?? new Map();
  return files ? readStale(files, directory, uploads.map((file) => file.name)) : new Map();
};

/**
 * After an upload's pass: the first keeps the old sidecars with the files it held back; the second deletes those of
 * the main files it replaced. One that cannot be deleted is named and stays.
 */
export const staleAfterUpload = async (
  directory: string,
  stale: Stale,
  pass: { replacing: boolean; heldBack: readonly File[]; replaced: readonly string[] },
  files: FilesAPI | undefined = getRegisteredRuntimeAPIs()?.files,
): Promise<void> => {
  if (!pass.replacing) {
    staleOfHeldBack.set(pass.heldBack, stale);
    return;
  }
  const remove = files?.delete;
  const parts = pass.replaced.flatMap((name) => stale.get(name) ?? []);
  if (!remove || parts.length === 0) return;
  const left: string[] = [];
  for (const part of parts) {
    const deleted = await remove(inFolder(directory, part)).then((answer) => answer.success, () => false);
    if (!deleted) left.push(part);
  }
  if (left.length > 0) toast.error(text().partsLeft(left));
};

/** The old sidecars that replacing these held-back files would delete, for the replace dialog. */
export const staleOfReplace = (heldBack: readonly File[]): string[] => [...(staleOfHeldBack.get(heldBack)?.values() ?? [])].flat();

const addedWithDataset = new WeakSet<File>();

/**
 * Before an upload's first pass: the files of each dataset it brings that has a name taken in the folder, held back
 * whole for the replace question. Written one by one, the free names would land beside the old data at once, a `.prj`
 * it lacked among them, and stay there however the question is answered. Compared without case, which on a disk that
 * keeps case only asks about one dataset more.
 */
export const heldWithDatasets = async (
  directory: string,
  uploads: readonly File[],
  replacing: boolean,
  files: FilesAPI | undefined = getRegisteredRuntimeAPIs()?.files,
): Promise<ReadonlySet<File>> => {
  const names = uploads.map((file) => file.name);
  if (replacing || !files || !names.some((name) => geoDataFormat(name))) return new Set();
  // A folder that cannot be read holds nothing back, and the upload goes on as upstream does it.
  const listed = await files.listDirectory(folderOf(directory), { respectGitignore: false }).catch(() => null);
  if (!listed) return new Set();
  const taken = new Set(listed.entries.map((entry) => entry.name.toLowerCase()));
  const owners = claimSidecars(names.map((name) => ({ name, isDirectory: false })), 'folded');
  const held = new Set<string>();
  for (const main of names.filter((name) => geoDataFormat(name))) {
    const dataset = [main, ...[...owners].filter(([, by]) => by.includes(main)).map(([part]) => part)];
    if (dataset.some((name) => taken.has(name.toLowerCase()))) for (const name of dataset) held.add(name);
  }
  const heldBack = new Set(uploads.filter((file) => held.has(file.name)));
  for (const file of heldBack) if (!taken.has(file.name.toLowerCase())) addedWithDataset.add(file);
  return heldBack;
};

/**
 * Whether the replace question lists a held-back file: one no file in the folder has the name of comes in or stays out
 * with its dataset, and is not one the question can say exists.
 */
export const replacesExisting = (file: File): boolean => !addedWithDataset.has(file);

type Upload = NonNullable<FilesAPI['uploadFile']>;

/**
 * An upload's `files.uploadFile` that sends each dataset's largest file before the rest of it, and the rest only once
 * it is written. The server refuses a file over its size limit only when it is sent: refused beside parts already
 * written, it leaves the old data with the new data's parts, broken; refused first, it leaves the old data whole and
 * each other part fails as it did. The files of an upload all go to one folder.
 */
export const largestFirst = (uploads: readonly File[], upload: Upload): Upload => {
  const owners = claimSidecars(uploads.map((file) => ({ name: file.name, isDirectory: false })), 'folded');
  const largestOf = new Map<Blob, File>();
  for (const main of uploads.filter((file) => geoDataFormat(file.name))) {
    const dataset = [main, ...uploads.filter((file) => owners.get(file.name)?.includes(main.name))];
    const largest = dataset.reduce((most, file) => (file.size > most.size ? file : most));
    for (const file of dataset) largestOf.set(file, largest);
  }
  const sent = new Map<Blob, ReturnType<Upload>>();
  const once: Upload = (path, file, options) => {
    const sending = sent.get(file) ?? upload(path, file, options);
    sent.set(file, sending);
    return sending;
  };
  return async (path, file, options) => {
    const largest = largestOf.get(file);
    if (!largest || largest === file) return once(path, file, options);
    const first = await once(`${path.slice(0, path.lastIndexOf('/') + 1)}${largest.name}`, largest, options);
    if (!first.success) return first;
    return once(path, file, options);
  };
};

// On Windows another program may hold only the DBF open. Move each sidecar aside in the same folder before
// deleting anything, so that a lock on any part, including the main file, leaves the original dataset recoverable.
const deleteWithStagedParts = async (rename: Rename, remove: NonNullable<FilesAPI['delete']>, path: string, parts: string[]) => {
  const { parent } = parentAndName(path);
  const prefix = `geocode-${crypto.randomUUID()}-`;
  const moves = parts.map((part) => ({
    from: inFolder(parent, part),
    to: inFolder(parent, prefix + part),
  }));
  await moveParts(rename, moves);
  let deleted = false;
  try {
    deleted = (await remove(path)).success;
  } finally {
    if (!deleted) await restore(rename, moves, moves);
  }
  if (!deleted) return { success: false };

  // The main file is gone. If a new lock prevents cleanup, put the surviving part back or name its temporary path.
  const left: string[] = [];
  for (const move of moves) {
    if (await remove(move.to).then((answer) => answer.success, () => false)) continue;
    const back = await rename(move.to, move.from).then((answer) => answer.success, () => false);
    left.push(parentAndName(back ? move.from : move.to).name);
  }
  if (left.length > 0) toast.error(text().partsLeft(left));
  return { success: left.length === 0 };
};

/** A dataset's main file takes the sidecars it alone owns. */
export const deleteDataset = async (files: FilesAPI, path: string): Promise<{ success: boolean }> => {
  if (!files.delete) throw new Error('Deleting is not supported');
  const remove = files.delete;
  const parts = await datasetParts(files, path);
  if (parts.length > 0 && geoDataFormat(path) === 'shp') {
    if (!files.rename) throw new Error('Deleting a Shapefile requires rename support');
    return deleteWithStagedParts(files.rename, remove, path, parts);
  }
  const result = await remove(path);
  if (!result.success || parts.length === 0) return result;
  const { parent } = parentAndName(path);
  const left: string[] = [];
  for (const part of parts) {
    const deleted = await remove(inFolder(parent, part)).then((answer) => answer.success, () => false);
    if (!deleted) left.push(part);
  }
  if (left.length > 0) toast.error(text().partsLeft(left));
  return result;
};
