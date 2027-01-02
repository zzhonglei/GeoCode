export * as Plan from "./plan.ts"

import fsp from "node:fs/promises"
import path from "node:path"
import { Catalog } from "./catalog.ts"
import { Doc } from "./doc.ts"
import type { Inspect } from "./inspect.ts"

/** The types of the parameters whose value may name a file QGIS reads. */
const INPUT_TYPES = new Set(["source", "vector", "raster", "layer", "multilayer", "file", "mesh"])

/** The input types QGIS opens as one vector layer, typed by its first feature. */
const LAYER_TYPES = new Set(["source", "vector", "layer", "multilayer"])

/** Values that name no file: QGIS's temporary output and GDAL's virtual paths. QGIS matches them by case. */
const NOT_FILES = ["TEMPORARY_OUTPUT", "/vsi"]

/**
 * A data source, which QGIS reads from the text before a colon, such as "postgis:" or "memory:", as GDAL does with
 * "PG:"; a URL is one too. Only an "ogr:" connection names a file.
 */
const SOURCE = /^[^|]{2,}?:/

/** Outputs gone when the run ends: QGIS's memory layers and GDAL's in-memory files. */
const LOST = ["memory:", "/vsimem/"]

/** What names the database a connection writes to, for an output that is no file. */
const DATABASE_KEYS = ["service", "host", "port", "dbname"]

/** The output types QGIS writes as vector files. */
const VECTOR_OUTPUTS = new Set(["sink", "vectorDestination"])

/** A value in a QGIS connection string: quoted, where a backslash escapes the next character, or bare. */
const VALUE = String.raw`(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|([^\s'"]+))`

const DBNAME = new RegExp(String.raw`(?<=^ogr:|\s)dbname=${VALUE}`, "d")

const TABLE = new RegExp(String.raw`(?<=^ogr:|\s)table=${VALUE}`, "d")

/**
 * The files of a Shapefile: any one of them left behind makes the name taken. Also listed, each for its own use, in
 * desktop/packages/ui/src/geocode/files/geoSidecars.ts and kernel/packages/core/src/geocode/snapshot.ts.
 */
const SHAPEFILE = [".shp", ".shx", ".dbf", ".prj", ".cpg", ".qix", ".sbn", ".sbx", ".fix", ".qmd", ".shp.xml"]

/** An example file for an output written nowhere, by the output's type. */
const EXAMPLES: Readonly<Record<string, string>> = {
  sink: "result.gpkg",
  vectorDestination: "result.gpkg",
  rasterDestination: "result.tif",
}

const KINDS = {
  point: ["points", "|geometrytype=MultiPoint"],
  line: ["lines", "|geometrytype=MultiLineString"],
  polygon: ["polygons", "|geometrytype=MultiPolygon"],
  collection: ["geometry collections", "|geometrytype=GeometryCollection"],
} as const

export type Kind = keyof typeof KINDS

export interface Request {
  readonly algorithm: string
  readonly parameters: Readonly<Record<string, unknown>>
}

/** A file named in a parameter's value; the text around it is QGIS's and is kept as it is. */
export interface Slot {
  readonly parameter: Catalog.Parameter
  /** Its position in a list of values; undefined for a value of its own. */
  readonly index: number | undefined
  /** The value as GeoAgent wrote it. */
  readonly value: string
  readonly before: string
  readonly file: string
  readonly after: string
  /** The quote around the file in an `ogr:` connection, inside which it is escaped. */
  readonly quote?: "'" | '"'
}

export type Located =
  | { readonly kind: "refused"; readonly text: string }
  | { readonly kind: "located"; readonly algorithm: Catalog.Algorithm; readonly slots: readonly Slot[] }

/** The algorithm and the files its parameters name, or why it is not run; needs only the catalog. */
export const locate = (catalog: Catalog.Catalog, request: Request): Located => {
  const algorithm = catalog.algorithms.find((candidate) => candidate.id === request.algorithm)
  if (!algorithm) return { kind: "refused", text: header(catalog, undefined, [absent(catalog, request.algorithm)]) }
  const reasons = [...unknown(algorithm, request.parameters), ...temporary(algorithm, request.parameters)]
  if (reasons.length) return { kind: "refused", text: header(catalog, algorithm, reasons) }
  return { kind: "located", algorithm, slots: slots(algorithm, request.parameters, catalog.vectorExtensions) }
}

/** The parameters with each file replaced by its resolution, in the order `locate` found them. */
export const substitute = (
  parameters: Readonly<Record<string, unknown>>,
  found: readonly Slot[],
  files: readonly string[],
) => {
  const next: Record<string, unknown> = { ...parameters }
  const placed = found.map((slot, index) => ({ ...slot, file: files[index]! }))
  for (const slot of placed) put(next, slot)
  return { parameters: next, slots: placed }
}

/** What the data must be asked before a run: the layers whose geometry is not declared, the GeoPackages added to. */
export const survey = (found: readonly Slot[]) => {
  const layers = found.filter(surveyed)
  const tables = found.filter((slot) => slot.parameter.destination && slot.before.startsWith("ogr:"))
  return {
    layers,
    tables,
    request: {
      layers: layers.map((slot) => {
        const options = optionsOf(slot.after)
        const name = options.get("layername")
        const id = Number(options.get("layerid"))
        return name !== undefined
          ? { path: slot.file, name }
          : Number.isInteger(id)
            ? { path: slot.file, id }
            : { path: slot.file }
      }),
      tables: tables.map((slot) => slot.file),
    },
  }
}

/** Why a run is refused for its layers that mix kinds of geometry; empty when none do. */
export const mixed = (layers: readonly Slot[], kinds: Inspect.Inspection["layers"]) =>
  layers.flatMap((slot, index) => {
    const found = new Set(kinds[index] ?? [])
    if (found.size < 2) return []
    const named = Object.entries(KINDS).flatMap(([kind, words]) => (found.has(kind as Kind) ? [words] : []))
    return [
      `${slot.value} mixes ${both(named.map(([word]) => word))} in one layer, so nothing was run: QGIS would treat every feature as the geometry type of the first one.\n` +
        `Take one kind by adding ${either(named.map(([, option]) => option))} to the path, and run once for each kind you need. Features without geometry are left out.`,
    ]
  })

/** The values given for coordinate reference systems, which QGIS must be asked whether it reads. */
export const coordinateSystems = (algorithm: Catalog.Algorithm, parameters: Readonly<Record<string, unknown>>) =>
  algorithm.parameters.flatMap((parameter) => {
    const value = parameters[parameter.name]
    return parameter.type === "crs" && value !== null && value !== undefined && value !== ""
      ? [{ parameter, value }]
      : []
  })

/** Why a run is refused for the values QGIS does not read as a CRS, with what QGIS says it accepts; empty if none. */
export const unread = (given: ReturnType<typeof coordinateSystems>, read: readonly boolean[]) =>
  given.flatMap(({ parameter, value }, index) => {
    if (read[index] !== false) return []
    const shown = typeof value === "string" ? `"${value}"` : JSON.stringify(value)
    const accepted = parameter.accepted.length
      ? `\nQGIS accepts:\n${parameter.accepted.map((form) => `- ${form}`).join("\n")}`
      : ""
    return [
      `${parameter.name} is ${shown}, which QGIS does not read as a coordinate reference system, so nothing was run: QGIS would run as if it were not given.${accepted}`,
    ]
  })

/** A refusal: the facts of the run, then why nothing was run. */
export const refusal = (catalog: Catalog.Catalog, algorithm: Catalog.Algorithm, reasons: readonly string[]) =>
  header(catalog, algorithm, reasons)

export interface Numbered {
  readonly slots: readonly Slot[]
  /** The names taken, to hold until the run ends. */
  readonly claimed: readonly string[]
}

/**
 * Moves each output that would overwrite something, file, table or a folder holding files, to the first free name:
 * `_1`, `_2` and on. Compared without case.
 */
export const number = async (
  found: readonly Slot[],
  tables: ReadonlyMap<string, readonly string[]>,
  reserved: ReadonlySet<string>,
): Promise<Numbered> => {
  const taken = new Set(reserved)
  const slots: Slot[] = []
  for (const slot of found) {
    if (slot.parameter.type === "folderDestination") {
      // An algorithm writes its own names into it, over the files of an earlier run; an empty folder is used as it is.
      let chosen = slot.file
      for (let count = 1; await filled(chosen, taken); count++) chosen = sibling(slot.file, count)
      taken.add(chosen.toLowerCase())
      slots.push({ ...slot, file: chosen })
      continue
    }
    if (!renamable(slot)) {
      slots.push(slot)
      continue
    }
    if (slot.before.startsWith("ogr:")) {
      const table = tableOf(slot)
      const existing = new Set((tables.get(slot.file) ?? []).map((name) => name.toLowerCase()))
      // The layer of a run that is to write the whole file, which is not there yet.
      if (taken.has(slot.file.toLowerCase())) existing.add(layerOf(slot.file).toLowerCase())
      const free = (name: string) => !existing.has(name.toLowerCase()) && !taken.has(tableKey(slot.file, name))
      let chosen = table.name
      for (let count = 1; !free(chosen); count++) chosen = `${table.name}_${count}`
      taken.add(tableKey(slot.file, chosen))
      slots.push(chosen === table.name ? slot : table.renamed(chosen))
      continue
    }
    let chosen = slot.file
    for (let count = 1; await occupied(chosen, taken); count++) chosen = sibling(slot.file, count)
    for (const key of fileKeys(chosen)) taken.add(key)
    slots.push({ ...slot, file: chosen })
  }
  return { slots, claimed: claims(slots) }
}

/**
 * The names a run's outputs hold while it runs: their files with those beside them, their folders, or the tables they
 * add to a GeoPackage.
 */
export const claims = (found: readonly Slot[]) =>
  found.flatMap((slot) => {
    if (slot.parameter.type === "folderDestination") return [slot.file.toLowerCase()]
    if (!renamable(slot)) return []
    if (!slot.before.startsWith("ogr:")) return fileKeys(slot.file)
    return [tableKey(slot.file, tableOf(slot).name)]
  })

export interface Entry {
  readonly name: string
  readonly value: unknown
}

export interface Output extends Entry {
  /** The files or the folder written, absolute; none for an output that is no file, such as a database. */
  readonly files: readonly string[]
  readonly folder: boolean
  /** Where an output that is no file writes: the database its connection names, or else its value. */
  readonly place?: string
}

/** What the kernel asks the user about and runs, and the first lines of the answer. */
export interface Plan {
  readonly header: string
  /** The lines of the header after the algorithm's, which the interface shows. */
  readonly notes: readonly string[]
  readonly parameters: Readonly<Record<string, unknown>>
  readonly algorithm: {
    readonly id: string
    readonly name: string
    readonly description: string
    readonly translations: NonNullable<Catalog.Algorithm["translations"]>
  }
  readonly inputs: readonly Entry[]
  readonly outputs: readonly Output[]
  readonly options: readonly Entry[]
}

export const plan = (
  catalog: Catalog.Catalog,
  algorithm: Catalog.Algorithm,
  request: Request,
  numbered: Numbered,
): Plan => {
  const parameters: Record<string, unknown> = { ...request.parameters }
  for (const slot of numbered.slots) put(parameters, slot)
  const fallback = defaults(algorithm, request.parameters)
  const notes = fallback ? [fallback] : []
  const given = algorithm.parameters.filter((parameter) => parameter.name in parameters)
  return {
    header: header(catalog, algorithm, [], notes),
    notes,
    parameters,
    algorithm: {
      id: algorithm.id,
      name: algorithm.name,
      description: algorithm.description,
      translations: algorithm.translations ?? {},
    },
    inputs: given
      .filter((parameter) => !parameter.destination && INPUT_TYPES.has(parameter.type))
      .map((parameter) => ({ name: parameter.name, value: parameters[parameter.name] })),
    outputs: given
      .filter((parameter) => parameter.destination)
      .map((parameter) => {
        const value = parameters[parameter.name]
        const files = numbered.slots.filter((slot) => slot.parameter === parameter).map((slot) => slot.file)
        return {
          name: parameter.name,
          value,
          files,
          folder: parameter.type === "folderDestination",
          ...(typeof value === "string" && value && !files.length ? { place: placeOf(value) } : {}),
        }
      }),
    options: given
      .filter((parameter) => !parameter.destination && !INPUT_TYPES.has(parameter.type))
      .map((parameter) => ({ name: parameter.name, value: parameters[parameter.name] })),
  }
}

/**
 * Makes the output folders that are not there, and the folders output files go into: some algorithms, as gdal:retile,
 * fail on a missing output folder, as a numbered one is, and QGIS makes none for a file it writes.
 */
export const folders = (found: readonly Slot[]) =>
  Promise.all(
    found
      .filter((slot) => slot.parameter.destination)
      .map((slot) => (slot.parameter.type === "folderDestination" ? slot.file : path.dirname(slot.file)))
      // One that cannot be made, the algorithm reports.
      .map((folder) => fsp.mkdir(folder, { recursive: true }).catch(() => {})),
  )

/** Which of the files and output folders a run's outputs write, and what those folders hold, are there already. */
export const present = async (found: readonly Slot[]) => {
  const paths = [...outputFiles(found).flatMap(made), ...outputFolders(found)]
  const there = await Promise.all(paths.map(exists))
  const held = await Promise.all(outputFolders(found).map(entries))
  return new Set([...paths.filter((_, index) => there[index]), ...held.flat()])
}

/**
 * Removes what a run that did not finish made, which may be half written: its output files that were not there before
 * it, and the output folders it made and left empty. What is in an output folder stays: another run, another tool or
 * the user may have saved some of it there meanwhile, and nothing tells whose a file is. Returns the outputs still
 * there, which may be incomplete, among them every GeoPackage it added a table to: a table cannot be taken out of one,
 * and one the run made may hold the table another run added meanwhile.
 */
export const discard = async (found: readonly Slot[], before: ReadonlySet<string>) => {
  const files = outputFiles(found)
  const folders = outputFolders(found)
  const tables = databases(found)
  // GDAL builds a large layer's spatial index in a file of its own beside the GeoPackage, there until it is whole.
  const indexes = await Promise.all(
    files.map(async (file) => {
      const beside = await entries(path.dirname(file)).catch(() => [])
      return beside.filter((entry) => entry.startsWith(`${file}.tmp_rtree_`))
    }),
  )
  // One that cannot be removed is reported as still there. Tried again for half a second: Windows lets go of a file
  // only a moment after the process that had it open has ended.
  const removal = { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }
  await Promise.all(
    [...files.flatMap(made), ...indexes.flat()]
      .filter((file) => !before.has(file))
      .map((file) => fsp.rm(file, removal).catch(() => {})),
  )
  // Only an empty folder can be removed so, whoever writes into it at that moment.
  await Promise.all(folders.filter((folder) => !before.has(folder)).map((folder) => fsp.rmdir(folder).catch(() => {})))
  const left = await Promise.all([
    // Each part, as one of a Shapefile may stay while the others go, held open by another program.
    ...files
      .flatMap(made)
      .filter((part) => !before.has(part))
      .map(async (part) => ((await exists(part).catch(() => true)) ? [part] : [])),
    // A folder is reported for what came into it since the run began, and one that cannot be looked into, for that.
    ...folders.map(async (folder) => {
      const came = entries(folder).then((names) => names.some((entry) => !before.has(entry)))
      return (await came.catch(() => true)) ? [folder] : []
    }),
    ...tables.map(async (slot) =>
      (await exists(slot.file).catch(() => true)) ? [`${slot.file} (table ${tableOf(slot).name})`] : [],
    ),
  ])
  return [...new Set(left.flat())]
}

/**
 * The first output something is there for now, as numbering finds it: the run was numbered before the user was asked,
 * and another program may have saved there meanwhile. A table added to a GeoPackage is left to `replaced`, as only QGIS
 * lists what one holds.
 */
export const taken = async (found: readonly Slot[]) => {
  for (const file of outputFiles(found)) if (await occupied(file, new Set())) return file
  for (const folder of outputFolders(found)) if (await filled(folder, new Set())) return folder
  return undefined
}

/**
 * What each GeoPackage outputs add a table to holds, nothing where it is not there yet. One that is there and could not
 * be listed, as one a program was stopped in the middle of writing, is no answer: taken for empty, it would have QGIS
 * replace a table of the same name.
 */
export const holdings = (tables: readonly Slot[], found: Inspect.Inspection["tables"]) =>
  Promise.all(
    tables.map(async ({ file }, index) => {
      const names = found[index] ?? undefined
      if (names === undefined && (await exists(file))) {
        throw new Unseen(
          `${file} cannot be read, so nothing was run: a table added there could replace one it holds. Check the file, or write to another one.`,
          "its tables could not be listed",
        )
      }
      return names ?? []
    }),
  )

/** The first of the tables outputs add that its GeoPackage has by now, which QGIS would replace, given what each holds. */
export const replaced = (tables: readonly Slot[], held: readonly (readonly string[])[]) => {
  const slot = tables.find((slot, index) =>
    held[index]!.some((name) => name.toLowerCase() === tableOf(slot).name.toLowerCase()),
  )
  return slot && `${slot.file} (table ${tableOf(slot).name})`
}

/** The GeoPackages outputs add tables to that are not there yet. */
export const unmade = async (found: readonly Slot[]) => {
  const files = databases(found).map((slot) => slot.file)
  const there = await Promise.all(files.map(exists))
  return new Set(files.filter((_, index) => !there[index]))
}

/**
 * The GeoPackage an output adds a table to while another run writes the whole of it, or adds one to it before it is
 * there: QGIS, having found no file, makes a new one over the other run's. Given the names those runs hold and the
 * GeoPackages not there yet.
 */
export const contested = (found: readonly Slot[], running: ReadonlySet<string>, unmade: ReadonlySet<string>) =>
  databases(found).find(
    ({ file }) => running.has(file.toLowerCase()) || (unmade.has(file) && holds(running, file.toLowerCase())),
  )?.file

/**
 * The first output another run is writing, given the names those hold: that run adds a table to the GeoPackage this one
 * would write over, or was given the same name once this one's hold on it had lapsed.
 */
export const overtaken = (found: readonly Slot[], running: ReadonlySet<string>) =>
  found.find((slot) => claims([slot]).some((key) => holds(running, key)))?.file

export const beingWritten = (file: string) =>
  `Another run is writing ${file}, so nothing was run. Run it again once that run has ended.`

/** A place that cannot be looked at, so what a run would write over there cannot be told. */
export class Unseen extends Error {
  constructor(message: string, cause: unknown) {
    super(message, { cause })
  }
}

export const takenWhileAsked = (output: string) =>
  `${output} was taken while the run waited for approval, so nothing was run. Run it again to get a free name.`

/** The end of a run's answer. */
export const finished = (ms: number, outputs: Readonly<Record<string, unknown>>) => {
  const entries = Object.entries(outputs)
  const listed = entries.map(
    ([name, value]) => `- ${name}: ${typeof value === "string" ? value : JSON.stringify(value)}`,
  )
  return [`Finished in ${seconds(ms)}.`, ...(listed.length ? ["Outputs:", ...listed] : [])].join("\n")
}

/** A failure says what the parameters QGIS names in its errors are. */
export const failed = (ms: number, algorithm: Catalog.Algorithm, names: ReadonlySet<string>, left: readonly string[]) =>
  [
    `Failed after ${seconds(ms)}.`,
    ...algorithm.parameters.filter((p) => names.has(p.name)).map(describe),
    ...incomplete(left),
  ].join("\n")

/** The parameters an error of QGIS's names, by whole word. */
export const named = (algorithm: Catalog.Algorithm, error: string) =>
  algorithm.parameters
    .filter((parameter) => new RegExp(`\\b${parameter.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(error))
    .map((parameter) => parameter.name)

export const crashed = (ms: number, left: readonly string[]) =>
  [`QGIS exited unexpectedly after ${seconds(ms)}.`, ...incomplete(left)].join("\n")

export const quit = (ms: number, left: readonly string[]) =>
  [`Stopped after ${seconds(ms)} because GeoCode quit.`, ...incomplete(left)].join("\n")

/**
 * As the kernel writes the durations of its own answers (kernel/packages/core/src/geocode/answer.ts) and the interface
 * shows them (desktop/packages/ui/src/geocode/runLines.ts).
 */
const seconds = (ms: number) =>
  ms < 1000 ? `${Math.max(1, Math.round(ms / 100)) / 10} s` : `${Math.round(ms / 1000)} s`

function incomplete(left: readonly string[]) {
  return left.length ? ["These outputs may be incomplete:", ...left.map((file) => `- ${file}`)] : []
}

function header(
  catalog: Catalog.Catalog,
  algorithm: Catalog.Algorithm | undefined,
  reasons: readonly string[],
  notes: readonly string[] = [],
) {
  const facts = [`QGIS ${catalog.qgis}`, ...(algorithm ? [Doc.line(algorithm)] : []), ...notes].join("\n")
  return [facts, ...reasons].join("\n\n")
}

/** An algorithm that is not offered, or not there, with the IDs it may have meant. */
function absent(catalog: Catalog.Catalog, id: string) {
  const resolution = Catalog.resolve(catalog, id)
  if (resolution.kind === "excluded") return `${resolution.id} is not available.`
  const similar = Catalog.similar(catalog, id)
  const listed = similar.length
    ? `\nSimilar IDs:\n${similar.map((algorithm) => Doc.line(algorithm, true)).join("\n")}`
    : ""
  return `There is no algorithm "${id}".${listed}\nFind algorithms with qgisdoc (action "search").`
}

/** QGIS ignores a parameter it does not know and runs on the default instead. */
function unknown(algorithm: Catalog.Algorithm, parameters: Readonly<Record<string, unknown>>) {
  const names = algorithm.parameters.map((parameter) => parameter.name)
  const wrong = Object.keys(parameters).filter((name) => !names.includes(name))
  if (!wrong.length) return []
  const lines = [`${algorithm.id} has no parameter ${either(wrong)}, so nothing was run.`]
  for (const name of wrong) {
    const meant = names.find((candidate) => candidate.toLowerCase() === name.toLowerCase())
    if (meant) lines.push(`${name} is written ${meant}.`)
  }
  lines.push(names.length ? `Its parameters are ${names.join(", ")}.` : "It has no parameters.")
  return [lines.join("\n")]
}

/** A vector written to memory is gone with the run; a raster is left in the system's temporary folder. */
function temporary(algorithm: Catalog.Algorithm, parameters: Readonly<Record<string, unknown>>) {
  return algorithm.parameters.flatMap((parameter) => {
    const value = parameters[parameter.name]
    if (!parameter.destination || typeof value !== "string") return []
    if (value !== "TEMPORARY_OUTPUT" && !LOST.some((prefix) => value.startsWith(prefix))) return []
    const example = EXAMPLES[parameter.type]
    const instead =
      parameter.type === "folderDestination"
        ? "Write it to a folder."
        : example
          ? `Write it to a file, such as "${example}".`
          : "Write it to a file."
    return [`${parameter.name} is ${value}, which is lost when the run ends, so nothing was run. ${instead}`]
  })
}

/** By the type of each parameter, never its name: a field named "build.geojson" is a field. */
function slots(
  algorithm: Catalog.Algorithm,
  parameters: Readonly<Record<string, unknown>>,
  extensions: readonly string[],
): Slot[] {
  return algorithm.parameters.flatMap((parameter) => {
    if (!parameter.destination && !INPUT_TYPES.has(parameter.type)) return []
    const value = parameters[parameter.name]
    const values: (readonly [unknown, number | undefined])[] = Array.isArray(value)
      ? value.map((item, index) => [item, index] as const)
      : [[value, undefined]]
    return values.flatMap(([item, index]) => {
      const parts = typeof item === "string" ? split(item) : undefined
      if (!parts) return []
      // Named as QGIS will name it, so the name checked is the name written.
      const unknown =
        VECTOR_OUTPUTS.has(parameter.type) &&
        parts.before === "" &&
        !extensions.some((extension) => parts.file.toLowerCase().endsWith(`.${extension.toLowerCase()}`))
      return [{ parameter, index, value: item as string, ...parts, ...(unknown ? { file: `${parts.file}.gpkg` } : {}) }]
    })
  })
}

/**
 * Where an output that is no file writes, by which "always allow" goes: a connection by the database it names, so
 * that its tables are one place; anything else by its value.
 */
function placeOf(value: string) {
  const source = SOURCE.exec(value)
  if (!source) return value
  const connection = value.slice(source[0].length)
  const named = DATABASE_KEYS.flatMap((key) => {
    const found = captured(new RegExp(String.raw`(?<=^|\s)${key}=${VALUE}`, "d"), connection)
    return found ? [`${key}=${found.value}`] : []
  })
  const provider = source[0].slice(0, -1).toLowerCase()
  // QGIS takes "postgis:" for "postgres:", and GDAL's "PG:" is the same database.
  const kind = provider === "postgis" || provider === "pg" ? "postgres" : provider
  return named.length ? `${kind}: ${named.join(" ")}` : value
}

/** The file in a value: before QGIS's `|` options, or the `dbname` of an `ogr:` connection. */
function split(value: string) {
  if (!value || NOT_FILES.some((prefix) => value.startsWith(prefix))) return undefined
  if (value.startsWith("ogr:")) {
    const found = captured(DBNAME, value)
    if (!found) return undefined
    // Unquoted, a resolved path with a space in it would end at the space: it goes back quoted.
    const quote: Slot["quote"] = found.group === 2 ? '"' : "'"
    const added = found.group === 3 ? quote : ""
    return {
      before: value.slice(0, found.start) + added,
      file: found.value,
      after: added + value.slice(found.end),
      quote,
    }
  }
  if (SOURCE.test(value)) return undefined
  const bar = value.indexOf("|")
  const file = bar < 0 ? value : value.slice(0, bar)
  return file ? { before: "", file, after: bar < 0 ? "" : value.slice(bar) } : undefined
}

function put(parameters: Record<string, unknown>, slot: Slot) {
  const text = slot.before + (slot.quote ? escaped(slot.file, slot.quote) : slot.file) + slot.after
  const name = slot.parameter.name
  if (slot.index === undefined) {
    parameters[name] = text
    return
  }
  const list = [...(parameters[name] as unknown[])]
  list[slot.index] = text
  parameters[name] = list
}

/** A vector input QGIS takes whole, with no geometry type chosen after the path. */
function surveyed(slot: Slot) {
  return (
    !slot.parameter.destination &&
    LAYER_TYPES.has(slot.parameter.type) &&
    slot.before === "" &&
    !optionsOf(slot.after).has("geometrytype")
  )
}

/** QGIS's options after a path, such as `|layername=roads`, by lower-case key. */
function optionsOf(after: string) {
  return new Map(
    after
      .split("|")
      .slice(1)
      .map((pair) => {
        const at = pair.indexOf("=")
        return at < 0
          ? ([pair.toLowerCase(), ""] as const)
          : ([pair.slice(0, at).toLowerCase(), pair.slice(at + 1)] as const)
      }),
  )
}

/** The files a run's outputs write: not folders, nor GeoPackages it adds a table to. */
function outputFiles(found: readonly Slot[]) {
  return found.filter((slot) => renamable(slot) && !slot.before.startsWith("ogr:")).map((slot) => slot.file)
}

function outputFolders(found: readonly Slot[]) {
  return found.filter((slot) => slot.parameter.type === "folderDestination").map((slot) => slot.file)
}

/** The outputs that add a table to a GeoPackage, through an `ogr:` connection. */
function databases(found: readonly Slot[]) {
  return found.filter((slot) => renamable(slot) && slot.before.startsWith("ogr:"))
}

/**
 * What a folder that is not there holds. Any other failure to look at `place` is no answer: taken for nothing there,
 * it would have QGIS write over what is.
 */
function none(place: string) {
  return (error: NodeJS.ErrnoException): string[] => {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return []
    throw new Unseen(
      `${place} cannot be read, so nothing was run: an output there could overwrite what it holds. Use another folder, or ask the user to give GeoCode access to this one.`,
      error,
    )
  }
}

function listed(folder: string) {
  return fsp.readdir(folder).catch(none(folder))
}

async function entries(folder: string) {
  return (await listed(folder)).map((name) => path.join(folder, name))
}

/**
 * What writing a file makes, or what left beside it would be read as its own: a Shapefile's parts, or the file with the
 * journals SQLite keeps, GDAL's .aux.xml, whose statistics would be the last raster's, and an ASCII grid's .prj, which
 * a Shapefile of that name has too.
 */
function made(file: string) {
  if (/\.asc$/i.test(file)) return [file, `${file}.aux.xml`, `${file.slice(0, -".asc".length)}.prj`]
  if (!file.toLowerCase().endsWith(".shp")) {
    return [file, `${file}-wal`, `${file}-shm`, `${file}-journal`, `${file}.aux.xml`]
  }
  const stem = file.slice(0, -".shp".length)
  return SHAPEFILE.map((extension) => stem + extension)
}

async function exists(file: string) {
  return (await fsp.stat(file).then(() => [file], none(file))).length > 0
}

/** An output written to a file of its own, which a folder is not. */
function renamable(slot: Slot) {
  return slot.parameter.destination && slot.parameter.type !== "folderDestination"
}

/**
 * All that writing a file makes, so that no two runs share a part, as a grid and a Shapefile of one name do a .prj.
 * Compared as written: a folder reached by two paths, one through a link, is taken for two.
 */
function fileKeys(file: string) {
  return made(file).map((part) => part.toLowerCase())
}

function tableKey(file: string, table: string) {
  return `${file.toLowerCase()}|${table.toLowerCase()}`
}

/** Whether a name is among those held, or a table of the GeoPackage it names is. */
function holds(held: ReadonlySet<string>, key: string) {
  return held.has(key) || [...held].some((name) => name.startsWith(`${key}|`))
}

/** What QGIS names a layer it is given no name for: the file's name up to its first dot. */
function layerOf(file: string) {
  return path.basename(file).split(".")[0]!
}

/**
 * The table an `ogr:` connection adds, named before the file or after it, or else the one QGIS names after the file;
 * with the slot that adds it under another name.
 */
function tableOf(slot: Slot) {
  for (const part of ["before", "after"] as const) {
    const found = captured(TABLE, slot[part])
    if (!found) continue
    const quote = found.group === 2 ? '"' : "'"
    const text = slot[part]
    return {
      name: found.value,
      renamed: (name: string): Slot => ({
        ...slot,
        [part]: text.slice(0, found.start) + (found.group === 3 ? name : escaped(name, quote)) + text.slice(found.end),
      }),
    }
  }
  return {
    name: layerOf(slot.file),
    // Right after the quote that ends the file.
    renamed: (name: string): Slot => ({
      ...slot,
      after: `${slot.after.slice(0, 1)} table="${escaped(name, '"')}"${slot.after.slice(1)}`,
    }),
  }
}

/**
 * The first group a pattern of `VALUE`'s alternatives captured, its value with the escapes read, and where it sits;
 * by its own offsets, never by searching. A backslash before anything but a quote or another is kept, which QGIS would
 * drop: it is one of a Windows path written plainly.
 */
function captured(pattern: RegExp, text: string) {
  const match = pattern.exec(text)
  const group = match ? [1, 2, 3].find((index) => match[index] !== undefined) : undefined
  const at = group === undefined ? undefined : match?.indices?.[group]
  if (group === undefined || !at) return undefined
  const raw = match![group]!
  return { group, value: group === 3 ? raw : raw.replace(/\\(['"\\])/g, "$1"), start: at[0], end: at[1] }
}

/** Text for inside a quoted value, as QGIS reads it back. */
function escaped(text: string, quote: "'" | '"') {
  return text.replace(/\\/g, "\\\\").replaceAll(quote, `\\${quote}`)
}

/**
 * Taken by a file there, one of a Shapefile's or SQLite's beside it too, or by a checked run writing any of these or
 * adding a table to it.
 */
async function occupied(file: string, taken: ReadonlySet<string>) {
  const keys = fileKeys(file)
  if (keys.some((key) => holds(taken, key))) return true
  const names = new Set((await listed(path.dirname(file))).map((name) => name.toLowerCase()))
  return keys.some((key) => names.has(path.basename(key)))
}

async function filled(folder: string, taken: ReadonlySet<string>) {
  return taken.has(folder.toLowerCase()) || (await listed(folder)).length > 0
}

function sibling(file: string, count: number) {
  const extension = path.extname(file)
  return path.join(path.dirname(file), `${path.basename(file, extension)}_${count}${extension}`)
}

function defaults(algorithm: Catalog.Algorithm, parameters: Readonly<Record<string, unknown>>) {
  const used = algorithm.parameters.flatMap((parameter) => {
    if (parameter.destination || parameter.name in parameters) return []
    const text = shown(parameter, parameter.default)
    return text === undefined ? [] : [`${parameter.name}=${text}`]
  })
  return used.length ? `Defaults used: ${used.join(", ")}` : undefined
}

/** A value as QGIS takes it, with the option an enum's number stands for. */
function shown(parameter: Catalog.Parameter, value: unknown) {
  if (value === null || value === undefined || value === "") return undefined
  if (Array.isArray(value) && value.length === 0) return undefined
  const option = (item: unknown) =>
    parameter.options && !parameter.static && typeof item === "number" ? parameter.options[item] : undefined
  if (typeof value === "number") {
    const label = option(value)
    return label === undefined ? String(value) : `${value} (${label})`
  }
  if (typeof value === "string" || typeof value === "boolean") return String(value)
  if (Array.isArray(value) && value.every((item) => option(item) !== undefined)) {
    return `${value.join(",")} (${value.map(option).join(", ")})`
  }
  return JSON.stringify(value)
}

function describe(parameter: Catalog.Parameter) {
  const fallback = shown(parameter, parameter.default)
  return `${parameter.name}: ${parameter.description} (${parameter.type}${fallback === undefined ? "" : `, default ${fallback}`})`
}

function either(words: readonly string[]) {
  return words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`
}

function both(words: readonly string[]) {
  return words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`
}
