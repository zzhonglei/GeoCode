export * as GeoCompaction from "./compaction.js"

import RULES from "./compaction-rules.txt"
import TEMPLATE from "./compaction-template.txt"

/**
 * In place of OpenCode's in session/compaction.ts: the same, also keeping the data a geographic task works on, with
 * wording fit for data as well as code. Layer and field names and CRS codes are kept exactly: reworded, they no longer
 * lead back to the data.
 */
export const template = TEMPLATE.trimEnd()
export const rules = RULES.trimEnd()
