export * as Library from "./library.ts"

import { randomBytes } from "node:crypto"
import fsp from "node:fs/promises"
import path from "node:path"
import { Config } from "../config.ts"

/** The folder in the user's Earth Engine assets that GeoCode keeps its assets in, a folder for each project. */
export const FOLDER = "GeoCode"

/** A name geocodekit takes for a project's folder, and an export's description has room for (LABEL in gee/_run.py). */
const NAME = /^[A-Za-z0-9_-]{1,30}$/

/** Where a project keeps the name of its folder in GeoCode's: among GeoCode's own files in the project's directory. */
export const file = (project: string) => path.join(project, ".geocode", "gee.json")

/** The file as a repository's list of ignored files names it, from the top of each of its working trees. */
const IGNORED = "/.geocode/gee.json"

/**
 * Has the repository ignore the file, by its own list, which is not the user's .gitignore and goes to no one else. A
 * file git does not ignore goes with the working tree's: an undo of the turn that first ran geerun, a stash of
 * untracked files or a clean would take it away, and the folder's name with it. A repository that cannot be told is
 * left as it is: the file is then no safer than it was, and the run goes on.
 */
const ignored = (repository: string) =>
  (async () => {
    const list = path.join(repository, "info", "exclude")
    const text = (await Config.readTolerantly(list)) ?? ""
    if (text.split(/\r?\n/).includes(IGNORED)) return
    // There in nearly every repository; only this one level, so that a git directory that is gone is not made.
    await fsp.mkdir(path.dirname(list)).catch(() => undefined)
    await fsp.appendFile(list, `${text === "" || text.endsWith("\n") ? "" : "\n"}${IGNORED}\n`)
  })().catch(() => undefined)

/** The name the file holds, or none when there is no file; a file that holds no name is a failure, not an absence. */
const named = async (project: string) => {
  const text = await Config.readTolerantly(file(project))
  if (text === undefined) return undefined
  let folder: unknown
  try {
    // Without the mark some editors on Windows start a file with: the name may be written by hand.
    folder = JSON.parse(text.replace(/^\ufeff/, ""))?.folder
  } catch {
    // Told with the rest below.
  }
  if (typeof folder === "string" && NAME.test(folder)) return folder
  throw new Error(`${file(project)} names no folder`)
}

/** The projects whose folder is being named or read, so that runs starting at once are told one name. */
const naming = new Map<string, Promise<string>>()

/**
 * The name of a project's folder in GeoCode's: a random one, made at the project's first run and kept in the project's
 * own directory, so that the two stay each other's wherever the directory is moved and whatever it is renamed to,
 * where the kernel takes it for another project. Not the directory's name, which is the user's and seldom one Earth
 * Engine takes. A copy of the directory shares the folder; a clone of the repository does not, unless the file was
 * committed before the repository was told to ignore it; and the name may be written into the file by hand to share
 * one. `repository` is the git directory of a project that is a repository.
 */
export const space = (project: string, repository?: string) => {
  const going = naming.get(project) ?? kept(project, repository).finally(() => naming.delete(project))
  naming.set(project, going)
  return going
}

const kept = async (project: string, repository: string | undefined) => {
  // Before the file is there, and at every run: a directory may have become a repository since the file was made.
  if (repository !== undefined) await ignored(repository)
  const held = await named(project)
  if (held) return held
  const folder = `p-${randomBytes(8).toString("hex")}`
  await Config.replace(file(project), `${JSON.stringify({ folder })}\n`)
  return folder
}
