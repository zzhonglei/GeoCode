export * as QgisRunTool from "./qgisrun.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Tool } from "@opencode/schema/tool"
import { Array as Arr, Effect, Exit, Schema } from "effect"
import { FileAccess } from "../file-access.js"
import type { Location } from "../location.js"
import type { Permission } from "../permission.js"
import { ToolOutput } from "../tool-output.js"
import { GeoAnswer } from "./answer.js"
import { GeoEngine } from "./geoengine.js"
import DESCRIPTION from "./qgisrun.txt"

export const name = "qgisrun"

export const description = DESCRIPTION

const DEFAULT_TIMEOUT = 60
const MIN_TIMEOUT = 10

/** The least silence allowed before the algorithm begins: QGIS says nothing while it starts, slowly when cold. */
const START_TIMEOUT = 120

/** The messages the interface is given, the latest; the answer keeps the latest that fit. */
const SHOWN_MESSAGES = 500

/** The latest messages kept while a run goes on: as many as the answer has lines, as each takes one at least. */
const KEPT_MESSAGES = Math.max(SHOWN_MESSAGES, ToolOutput.MAX_LINES)

/** How often, at least, the interface is told (see RESHOW_MS in geerun.ts): QGIS may say nothing for long. */
const RESHOW_MS = 5000

export const Input = Schema.Struct({
  algorithm: Schema.String.annotate({ description: 'The full algorithm ID, for example "native:buffer"' }),
  parameters: Schema.Record(Schema.String, Schema.Unknown).annotate({
    description:
      'The algorithm\'s parameters by name, as its documentation lists them, for example {"INPUT": "roads.shp", "DISTANCE": 100, "OUTPUT": "roads_buffer.gpkg"}',
  }),
  description: Schema.optionalKey(Schema.String).annotate({
    description: "A short 3-5 word label for this step, in the user's language, displayed to the user",
  }),
  timeout: Schema.optionalKey(Schema.Number).annotate({
    description: `How long, in seconds, the run may go without any message from QGIS (default: ${DEFAULT_TIMEOUT}, minimum: ${MIN_TIMEOUT}). Raise it for large data, and most for gdal: algorithms, which often report nothing until they end`,
  }),
})

/**
 * Algorithms whose harm cannot be undone: they empty a layer, burn values into an existing raster, rewrite a CRS, run
 * SQL, write into a database, or send data off the computer. Asked about even where the rules allow the tool. A
 * few are missed; reversible changes to an input, such as an index or pyramids, are not listed.
 */
const GUARDED = new Set([
  "native:truncatetable",
  "gdal:rasterize_over",
  "gdal:rasterize_over_fixed_value",
  "native:definecurrentprojection",
  "qgis:definecurrentprojection",
  "gdal:assignprojection",
  "native:spatialiteexecutesql",
  "native:spatialiteexecutesqlregistered",
  "native:postgisexecutesql",
  "native:importintospatialite",
  "native:importintospatialiteregistered",
  "qgis:importintospatialite",
  "native:importintopostgis",
  "gdal:importvectorintopostgisdatabaseavailableconnections",
  "gdal:importvectorintopostgisdatabasenewconnection",
  "native:fileuploader",
  "native:uploadgpsdata",
])

const Entry = Schema.Struct({ name: Schema.String, value: Schema.Unknown })

const Plan = Schema.Struct({
  header: Schema.String,
  notes: Schema.Array(Schema.String),
  parameters: Schema.Record(Schema.String, Schema.Unknown),
  algorithm: Schema.Struct({
    id: Schema.String,
    name: Schema.String,
    description: Schema.String,
    translations: Schema.Record(Schema.String, Schema.Struct({ name: Schema.String, description: Schema.String })),
  }),
  inputs: Schema.Array(Entry),
  outputs: Schema.Array(
    Schema.Struct({
      ...Entry.fields,
      files: Schema.Array(Schema.String),
      folder: Schema.Boolean,
      /** Where an output that is no file writes, such as a database. */
      place: Schema.optionalKey(Schema.String),
    }),
  ),
  options: Schema.Array(Entry),
})
type Plan = typeof Plan.Type

const Refused = Schema.Struct({ refused: Schema.String })
const decodeLocated = Schema.decodeUnknownExit(
  Schema.Union([Refused, Schema.Struct({ files: Schema.Array(Schema.String) })]),
)
const decodePrepared = Schema.decodeUnknownExit(Schema.Union([Refused, Schema.Struct({ plan: Plan })]))
const decodeEnding = Schema.decodeUnknownExit(Schema.Struct({ ending: Schema.String }))
const decodeProgress = Schema.decodeUnknownExit(
  Schema.Union([
    Schema.Struct({ begun: Schema.Literal(true) }),
    Schema.Struct({ percent: Schema.Number }),
    Schema.Struct({ level: Schema.String, text: Schema.String }),
  ]),
)

// As desktop/packages/ui/src/geocode/qgisRun.ts reads them.
type Outcome = "finished" | "failed" | "timeout" | "stopped" | "crashed" | "refused"

/** The failures in which GeoEngine says how the run ended. Cancelled is by the app's quitting: see `ran` for a user's. */
const ENDED: Readonly<Record<string, Outcome | undefined>> = {
  "algorithm-failed": "failed",
  crashed: "crashed",
  cancelled: "stopped",
}

/** An output that adds a table to a GeoPackage is told by its connection, which names the table, not by its file. */
const addsTable = (output: Plan["outputs"][number]) =>
  typeof output.value === "string" && output.value.startsWith("ogr:")

interface Message {
  readonly level: string
  readonly text: string
}

/**
 * What GeoAgent reads when GeoEngine cannot answer; a QGIS that is not ready, an output taken meanwhile or a folder
 * that cannot be read comes with what to do about it.
 */
const failureMessage = (failure: GeoEngine.Failure) => {
  if (failure.code === "not-ready" || failure.code === "taken" || failure.code === "unseen") return failure.message
  if (failure.code === "catalog-failed") return "QGIS could not list its algorithms."
  // Only the survey of the data before asking ends so; a run that does says so in its answer.
  if (failure.code === "timeout" || failure.code === "crashed")
    return "Checking the data the parameters name stopped without an answer, so nothing was run."
  return GeoEngine.UNAVAILABLE
}

const failed = (failure: GeoEngine.Failure) =>
  Effect.logWarning("qgisrun failed", { code: failure.code, message: failure.message, details: failure.details }).pipe(
    Effect.andThen(Effect.fail(new ToolFailure({ message: failureMessage(failure) }))),
  )

const ask = <A>(method: string, params: unknown, decode: (input: unknown) => Exit.Exit<A, unknown>) =>
  GeoEngine.call(method, params).pipe(
    Effect.flatMap((result) => {
      const decoded = decode(result)
      return Exit.isSuccess(decoded)
        ? Effect.succeed(decoded.value)
        : Effect.fail(new GeoEngine.Failure({ code: "unreadable", message: String(decoded.cause) }))
    }),
    Effect.catch(failed),
  )

/** A monotonic clock: it stops while macOS sleeps but runs on while Windows does, which `watch` takes out. */
const now = () => performance.now()

/** A check this much later than due was the computer asleep, as GeoEngine's runtime judges it too. */
const SLEEP_MS = 5000

/** The facts before the reasons, apart: the interface shows only what follows them. */
const reasonsOf = (text: string) => text.slice(text.indexOf("\n\n") + 2)

/** GeoAgent's label for the step, left out when it wrote none: metadata is stored as JSON, which has no undefined. */
const labelOf = (input: { readonly description?: string }) =>
  input.description === undefined ? {} : { description: input.description }

export const make = (permission: Permission.Interface, access: FileAccess.Interface, location: Location.Interface) => {
  /**
   * One asking for the whole run: the rules, the list, every directory outside the project it writes to, and every
   * place that is no file, such as a database, where a table of the same name may be replaced. All but the rules are
   * its guards, asked about even where the rules allow the tool (GeoGuards).
   */
  const authorize = (plan: Plan, input: typeof Input.Type, context: Tool.Context) =>
    Effect.gen(function* () {
      const resolved = yield* Effect.forEach(plan.outputs, (output) =>
        Effect.forEach(output.files, (file) =>
          access.resolve({ path: file, kind: output.folder ? "directory" : "file" }),
        ).pipe(Effect.map((targets) => ({ output, targets }))),
      )
      const outputs = resolved.map(({ output, targets }) => ({
        ...output,
        external: targets.some((target) => target.externalDirectory !== undefined),
      }))
      const places = Arr.dedupe(plan.outputs.flatMap((output) => (output.place === undefined ? [] : [output.place])))
      const external = Arr.dedupeWith(
        resolved.flatMap(({ targets }) =>
          targets.flatMap((target) => (target.externalDirectory ? [target.externalDirectory] : [])),
        ),
        (left, right) => left.resource === right.resource,
      )
      const guarded = GUARDED.has(plan.algorithm.id)
      const guards = [
        ...(guarded ? [{ resource: plan.algorithm.id, save: plan.algorithm.id }] : []),
        // The directory the card names, not the repository it is in, which other tools save.
        ...external.map((item) => ({ resource: item.resource, save: item.resource })),
        ...places.map((place) => ({ resource: place, save: place })),
      ]
      yield* permission.assert({
        action: name,
        // The algorithm always, so the rules written for it hold wherever the run writes.
        resources: Arr.dedupe([plan.algorithm.id, ...guards.map((guard) => guard.resource)]),
        save: guards.length ? guards.map((guard) => guard.save) : ["*"],
        metadata: {
          ...labelOf(input),
          algorithm: plan.algorithm,
          inputs: plan.inputs,
          options: plan.options,
          outputs,
          external: external.map((item) => item.directory),
          elsewhere: plan.outputs.flatMap((output) => (output.place === undefined ? [] : [output.value])),
          guarded,
          guards: guards.map((guard) => guard.resource),
        },
        sessionID: context.sessionID,
        agent: context.agent,
        source: { type: "tool", messageID: context.messageID, id: context.id },
      })
    })

  const run = (plan: Plan, input: typeof Input.Type, context: Tool.Context) =>
    Effect.gen(function* () {
      const timeout = Math.max(MIN_TIMEOUT, input.timeout ?? DEFAULT_TIMEOUT)
      const messages: Message[] = []
      let percent: number | undefined
      const started = now()
      // The interface counts the run from here, not from the call, which includes the wait for the user's answer.
      const since = Date.now()
      let heard = started
      let begun = false
      let shown = 0
      let changed = false
      // In seconds.
      const limit = () => (begun ? timeout : Math.max(timeout, START_TIMEOUT))

      const state = (ending?: { readonly outcome: Outcome; readonly text: string }) => ({
        ...labelOf(input),
        started: since,
        algorithm: plan.algorithm,
        notes: plan.notes,
        messages: messages.slice(-SHOWN_MESSAGES),
        ...(percent === undefined ? {} : { percent }),
        ...(ending ? { outcome: ending.outcome, ending: ending.text } : {}),
      })
      const show = Effect.suspend(() => {
        changed = false
        shown = now()
        return context.progress(state())
      })
      // Many algorithms report a line per feature: the interface is told at most four times a second.
      const heed = (data: unknown) =>
        Effect.suspend(() => {
          heard = now()
          const decoded = decodeProgress(data)
          if (Exit.isFailure(decoded)) return Effect.void
          if ("begun" in decoded.value) begun = true
          else if ("percent" in decoded.value) percent = decoded.value.percent
          else messages.push({ level: decoded.value.level, text: decoded.value.text })
          // Cut back with room to spare, not on every message past the bound, which would copy them all each time.
          if (messages.length > 2 * KEPT_MESSAGES) messages.splice(0, messages.length - KEPT_MESSAGES)
          if (now() - shown >= 250) return show
          changed = true
          return Effect.void
        })
      const watch = Effect.gen(function* () {
        while (now() - heard < limit() * 1000) {
          const due = now() + 250
          yield* Effect.sleep("250 millis")
          const late = now() - due
          if (late > SLEEP_MS) heard = Math.min(now(), heard + late)
          if ((changed && now() - shown >= 250) || now() - shown >= RESHOW_MS) yield* show
        }
      })

      yield* show
      const ran = yield* Effect.raceFirst(
        GeoEngine.call(
          "qgis.run",
          { algorithm: plan.algorithm.id, parameters: plan.parameters, cwd: location.directory },
          heed,
        ).pipe(Effect.exit),
        // The user's stop, asked of a tool that waits for it, ends the run as going quiet does, and the answer says
        // which outputs it may have left incomplete.
        Effect.raceFirst(
          watch.pipe(Effect.as("quiet" as const)),
          (context.cancel ?? Effect.never).pipe(Effect.as("stopped" as const)),
        ),
      )

      // An algorithm may warn once per feature, so only the end of what QGIS said is kept.
      const answer = (outcome: Outcome, ending: string) => {
        const around = `${plan.header}\n${ending}`
        const said = GeoAnswer.lastPart(messages.map((message) => message.text).join("\n"), {
          lines: around.split("\n").length,
          bytes: Buffer.byteLength(around, "utf-8"),
        })
        return {
          content: [plan.header, ...(said.cut ? [GeoAnswer.CUT] : []), said.text, ending].filter(Boolean).join("\n\n"),
          metadata: state({ outcome, text: ending }),
        }
      }
      // GeoEngine removes the files the stopped run made, once QGIS has exited, but not what is in an output folder, nor
      // the GeoPackages it added a table to.
      if (ran === "quiet" || ran === "stopped") {
        const kept = plan.outputs.flatMap((output) => {
          if (output.folder) return begun ? output.files.map((folder) => `- ${folder}`) : []
          return addsTable(output) ? [`- ${output.value}`] : []
        })
        const why = ran === "quiet" ? `, with no message from QGIS for the last ${limit()} s` : " by the user"
        return answer(
          ran === "quiet" ? "timeout" : "stopped",
          [
            `Stopped after ${GeoAnswer.seconds(now() - started)}${why}; the output files this run created are removed once QGIS has exited, except any that cannot be removed.`,
            ...(kept.length ? ["These outputs may be incomplete:", ...kept] : []),
          ].join("\n"),
        )
      }
      if (Exit.isSuccess(ran)) {
        const decoded = decodeEnding(ran.value)
        if (Exit.isFailure(decoded)) {
          return yield* failed(new GeoEngine.Failure({ code: "unreadable", message: String(decoded.cause) }))
        }
        return answer("finished", decoded.value.ending)
      }
      const failure = Exit.findErrorOption(ran)
      if (failure._tag === "None") return yield* Effect.failCause(ran.cause)
      const ending = decodeEnding(failure.value.details)
      const outcome = ENDED[failure.value.code]
      if (outcome && Exit.isSuccess(ending)) return answer(outcome, ending.value.ending)
      if (!begun) return yield* failed(failure.value)
      // GeoEngine ended under the run: what became of its outputs nobody can tell.
      yield* Effect.logWarning("qgisrun lost its run", { code: failure.value.code, message: failure.value.message })
      const outputs = plan.outputs.flatMap((output) =>
        output.files.length && !addsTable(output) ? output.files : [String(output.value)],
      )
      return answer(
        "crashed",
        [GeoEngine.UNAVAILABLE, "These outputs may be incomplete:", ...outputs.map((output) => `- ${output}`)].join(
          "\n",
        ),
      )
    }).pipe(Effect.scoped)

  return {
    name,
    // On the provider's tool list, as the built-in tools are, rather than inside Code Mode's catalog.
    options: { codemode: false },
    description,
    input: Input,
    execute: (input: typeof Input.Type, context: Tool.Context) =>
      Effect.gen(function* () {
        const request = { algorithm: input.algorithm, parameters: input.parameters }
        const refused = (text: string) => ({
          content: text,
          metadata: { ...labelOf(input), outcome: "refused" as const, ending: reasonsOf(text) },
        })
        // Checked before asking, so the user is never asked about a run that cannot work.
        const located = yield* ask("qgis.locate", request, decodeLocated)
        if ("refused" in located) return refused(located.refused)
        // Resolved as read and write resolve theirs.
        const files = located.files.map((file) => FileAccess.resolvePath(location.directory, file))
        const prepared = yield* ask("qgis.prepare", { ...request, files, cwd: location.directory }, decodePrepared)
        if ("refused" in prepared) return refused(prepared.refused)
        yield* authorize(prepared.plan, input, context)
        return yield* run(prepared.plan, input, context)
      }).pipe(
        // As the built-in tools do: a refused permission or a missing session still ends as this tool's failure.
        Effect.mapError((error) =>
          error instanceof ToolFailure
            ? error
            : new ToolFailure({ message: `Unable to run ${input.algorithm}`, error }),
        ),
      ),
  }
}
