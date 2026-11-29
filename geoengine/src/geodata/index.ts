export * as Geodata from "./index.ts"

import path from "node:path"
import { Deferred, Effect, Exit, Option, Schema, Stream } from "effect"
import { Bundled } from "../bundled.ts"
import { Engine } from "../engine.ts"
import { Runtime } from "../runtime.ts"
import { Status } from "../status.ts"
import { Reading } from "./reading.ts"
import { Wording } from "./wording.ts"

const DOMAIN = "geodata"

/** The domain of GeoCode's Python environment, whose base the reads run in. */
const ENVIRONMENT_DOMAIN = "python"

/** Prefixes the line the Python answers with; anything else it prints is for the diagnostics. */
const MARKER = "__GEOCODE_GEODATA__"

/**
 * How long a read of data may take: past it GeoAgent is told so, rather than left waiting on a file too large. The
 * kernel's readgeodata.ts says it in its own words.
 */
const READ_LIMIT = "5 minutes"

/** How long a read waits for GeoCode's Python environment to be ready. */
const ENVIRONMENT_TIMEOUT = "100 seconds"

/** A preview of a large multiband raster runs to several megabytes of base64. */
const OUTPUT_LIMIT = 64 * 1024 * 1024

/** Characters kept of what a read printed besides its answer, for the log. */
const OUTPUT_TAIL = 16 * 1024

/** As many sample features as a read returns at most. */
const SAMPLE_LIMIT = 50

/** How a read is started with the base environment's interpreter. */
export type Launch = (python: string) => { readonly command: string; readonly args: readonly string[] }

const READER: Launch = (python) => Bundled.python(python, ["-m", "geocodekit.geodata"])

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))

const Params = Schema.Struct({
  path: Schema.String,
  layer: Schema.optionalKey(Schema.String),
  offset: Schema.optionalKey(Count),
  limit: Schema.optionalKey(Count.check(Schema.isLessThanOrEqualTo(SAMPLE_LIMIT))),
  encoding: Schema.optionalKey(Schema.String),
  preview: Schema.optionalKey(Schema.Boolean),
  bands: Schema.optionalKey(Schema.Array(Count)),
})

const EnvironmentReady = Schema.Struct({ status: Schema.Literal("ready"), base: Schema.String })

const decodeParams = Schema.decodeUnknownExit(Params)
const decodeEnvironmentReady = Schema.decodeUnknownExit(EnvironmentReady)
const decodeReport = Schema.decodeUnknownExit(Schema.fromJsonString(Reading.Report))

/**
 * readgeodata's reads, each by a Python of GeoCode's base environment that opens the dataset read-only and reports
 * what it finds, worded here for GeoAgent. They need no QGIS: one that is not set up leaves GeoAgent able to read its
 * data, and qgisdoc and qgisrun tell it how to set QGIS up. `launch` starts a read.
 */
export const capability = (launch: Launch = READER): Engine.Capability =>
  Effect.gen(function* () {
    const status = yield* Status.Service
    const runtime = yield* Runtime.Service
    const environment = yield* Deferred.make<string>()

    yield* Effect.forkScoped(
      status.watch(ENVIRONMENT_DOMAIN).pipe(
        Stream.map((value) => decodeEnvironmentReady(value)),
        Stream.filter(Exit.isSuccess),
        Stream.runHead,
        Effect.flatMap((found) =>
          Option.isSome(found) ? Deferred.succeed(environment, found.value.value.base) : Effect.void,
        ),
      ),
    )

    const base = Deferred.await(environment).pipe(
      Effect.timeoutOption(ENVIRONMENT_TIMEOUT),
      Effect.flatMap((found) =>
        Option.isSome(found)
          ? Effect.succeed(found.value)
          : Effect.fail(
              new Engine.Failure({
                code: "not-ready",
                message: "GeoCode's Python environment is still being prepared. Call the tool again in a minute.",
              }),
            ),
      ),
    )

    const read: Engine.Method = (raw, context) =>
      Effect.gen(function* () {
        const decoded = decodeParams(raw)
        if (Exit.isFailure(decoded)) {
          return yield* new Engine.Failure({ code: "invalid-params", message: String(decoded.cause) })
        }
        const params = decoded.value
        if (!path.isAbsolute(params.path)) {
          return yield* new Engine.Failure({
            code: "invalid-params",
            message: `${params.path} is not an absolute path`,
          })
        }
        const python = yield* base
        const result = yield* runtime
          .run({
            ...launch(python),
            input: JSON.stringify({ ...params, marker: MARKER }),
            delivery: { mode: "collect", limit: OUTPUT_LIMIT },
            clocks: { total: READ_LIMIT },
            signal: context.signal,
          })
          .pipe(Effect.mapError((error) => new Engine.Failure({ code: "start-failed", message: error.message })))
        const details = { stderr: tail(result.stderr) }
        if (result.reason === "abort") {
          return yield* new Engine.Failure({ code: "cancelled", message: "the read was cancelled", details })
        }
        if (result.reason === "timeout") {
          return yield* new Engine.Failure({
            code: "timeout",
            message: `reading took longer than ${READ_LIMIT}`,
            details,
          })
        }
        if (result.reason === "output-limit") {
          const message = `reading wrote more than ${OUTPUT_LIMIT} bytes`
          return yield* new Engine.Failure({ code: "crashed", message, details })
        }
        // Anywhere in its line: a library may have written to stdout without ending its own line.
        const answered = result.stdout.split(/\r?\n/).findLast((line) => line.includes(MARKER))
        const report = decodeReport(answered?.slice(answered.indexOf(MARKER) + MARKER.length))
        if (Exit.isFailure(report)) {
          const ending = result.signal ? `signal ${result.signal}` : `code ${result.code}`
          return yield* new Engine.Failure({
            code: "crashed",
            message: `Python exited with ${ending} without a valid report`,
            details: { ...details, report: String(report.cause) },
          })
        }
        if (report.value.kind === "error") {
          return yield* new Engine.Failure({
            code: "read-failed",
            message: report.value.message,
            details: { error: report.value.error },
          })
        }
        return Wording.answer(report.value, params)
      })

    return { domain: DOMAIN, methods: { read } }
  })

function tail(text: string) {
  return text.length <= OUTPUT_TAIL ? text : text.slice(-OUTPUT_TAIL)
}
