export * as Library from "./library.ts"

import { createHash } from "node:crypto"

/** The folder in the user's Earth Engine assets that GeoCode keeps its assets in, a folder for each project. */
export const FOLDER = "GeoCode"

/**
 * The name of a project's folder in GeoCode's, from the kernel's ID of the project: the same project is given the same
 * folder with nothing kept to remember it by, in any conversation, after the app's data is cleared, and on another
 * computer where the ID is the repository's. Not from the project's directory, whose name is the user's and seldom one
 * Earth Engine takes; the ID itself may be any text, so its digest is used. An export's description has room for the
 * name beside an asset's (LABEL in geocodekit/gee/_run.py).
 */
export const space = (projectID: string) => `p-${createHash("sha256").update(projectID).digest("hex").slice(0, 16)}`
