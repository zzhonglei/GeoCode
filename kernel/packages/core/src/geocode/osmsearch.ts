export * as OsmSearchTool from "./osmsearch.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Tool } from "@opencode/schema/tool"
import { Effect, Exit, Schema } from "effect"
import type { Permission } from "../permission.js"
import { GeoEngine } from "./geoengine.js"
import { GeoOsm } from "./osm.js"
import DESCRIPTION from "./osmsearch.txt"

export const name = "osmsearch"

export const description = DESCRIPTION

export const Input = Schema.Struct({
  name: Schema.String.annotate({
    description:
      'One name, as the user says it, such as "MIT", "武大" or "香港大學". Only the name: give where the place is in "context"',
  }),
  context: Schema.optionalKey(Schema.String).annotate({
    description:
      'Where the place is, such as "Cambridge, United States", "武汉" or "大安區": candidates there rank higher',
  }),
  category: Schema.optionalKey(Schema.String).annotate({
    description:
      'A tag filter for what the place is, such as "amenity=university", or "aeroway" for any value: candidates meeting it rank higher',
  }),
})

const Candidate = Schema.Struct({
  id: Schema.String,
  kind: Schema.String,
  size: Schema.NullOr(Schema.Tuple([Schema.Number, Schema.Number])),
  preset: Schema.NullOr(Schema.String),
  category: Schema.NullOr(Schema.String),
  name: Schema.NullOr(Schema.String),
  name_en: Schema.NullOr(Schema.String),
  location: Schema.NullOr(Schema.String),
  center: Schema.NullOr(Schema.Tuple([Schema.Number, Schema.Number])),
  description: Schema.NullOr(Schema.String),
  /** A stop or route named after a place, ranked after it. */
  transit: Schema.Boolean,
})

const Found = Schema.Struct({
  name: Schema.String,
  context: Schema.NullOr(Schema.String),
  context_found: Schema.NullOr(Schema.Boolean),
  category: Schema.NullOr(Schema.String),
  fallback: Schema.Boolean,
  candidates: Schema.Array(Candidate),
  total: Schema.Number,
  incomplete: Schema.Boolean,
})
const decodeFound = Schema.decodeUnknownExit(Found)

/**
 * The search as its tool row shows it: the candidates without their centre and description.
 */
const shown = (found: typeof Found.Type) => ({
  ...found,
  candidates: found.candidates.map(({ center: _center, description: _description, ...candidate }) => candidate),
})

/**
 * One candidate, on lines of its own: what it is, then its names, where it is and its centre, then what it is known
 * as.
 */
const candidateLines = (candidate: typeof Candidate.Type, index: number) => {
  const what = [
    candidate.preset && candidate.category
      ? `${candidate.preset} (${candidate.category})`
      : candidate.preset || candidate.category || "unknown kind",
    candidate.size && candidate.kind !== "point"
      ? `${candidate.kind}, about ${candidate.size[0]} × ${candidate.size[1]} km`
      : candidate.kind,
  ]
  const names = [candidate.name, candidate.name_en].filter((value, at, all) => value && all.indexOf(value) === at)
  const where = [
    names.join(" / ") || "(no name)",
    candidate.location,
    candidate.center ? `centre ${candidate.center[0]}, ${candidate.center[1]} (lat, lon)` : undefined,
  ].filter(Boolean)
  return [
    `${index + 1}. ${candidate.id}: ${what.join(", ")}`,
    `   ${where.join(" — ")}`,
    ...(candidate.description ? [`   ${candidate.description}`] : []),
  ].join("\n")
}

const answer = (found: typeof Found.Type) => {
  const unplaced = [
    ...(found.context && found.context_found === false
      ? [`The context "${found.context}" matched no place, so it did not narrow the search.`]
      : []),
    ...(found.context && found.context_found === null
      ? [`The context "${found.context}" could not be looked up, so it did not narrow the search.`]
      : []),
  ]
  const none = `No ${found.category ? `${found.category} object` : "object"} named "${found.name}" was found`
  // Said apart from a search that completed: the object may well be there.
  const missed = found.incomplete
    ? `${none}, but the search could not be completed, so it may still exist.`
    : `${none}.`
  const listed = found.candidates.length
  if (!listed) return [...unplaced, missed].join("\n")
  const opening = found.fallback
    ? `${missed} These are ${found.total > listed ? `${listed} of the` : "the"} named ${found.category} objects there:`
    : found.total > listed
      ? `${found.total} candidates for "${found.name}"; the ${listed} best:`
      : `${found.total} candidate${found.total === 1 ? "" : "s"} for "${found.name}":`
  // A list the search fell back to says already that the search did not complete.
  return [
    ...unplaced,
    ...(found.incomplete && !found.fallback
      ? ["The search could not be completed, so some candidates may be missing."]
      : []),
    opening,
    "",
    found.candidates.map(candidateLines).join("\n\n"),
  ].join("\n")
}

export const make = (permission: Permission.Interface) => ({
  name,
  // On the provider's tool list, as the built-in tools are, rather than inside Code Mode's catalog.
  options: { codemode: false },
  description,
  input: Input,
  execute: (input: typeof Input.Type, context: Tool.Context) =>
    Effect.gen(function* () {
      const failed = GeoOsm.failed(name, context)
      // Refused before GeoEngine or the user is asked, as the search itself would refuse it.
      if (!input.name.trim()) {
        return yield* failed(
          new GeoEngine.Failure({ code: "invalid-params", message: "name is empty: give the name to search for" }),
        )
      }
      yield* GeoOsm.check("search", input).pipe(Effect.catch(failed))
      // As websearch asks: allowed by the default rules, so a rule can still make it ask or hide it.
      yield* permission.assert({
        action: name,
        resources: [input.name],
        save: ["*"],
        metadata: input,
        sessionID: context.sessionID,
        agent: context.agent,
        source: { type: "tool", messageID: context.messageID, id: context.id },
      })
      const result = yield* GeoEngine.call("osm.search", input).pipe(Effect.catch(failed))
      const found = decodeFound(result)
      if (Exit.isFailure(found)) {
        return yield* failed(new GeoEngine.Failure({ code: "unreadable", message: String(found.cause) }))
      }
      return { content: answer(found.value), metadata: { found: shown(found.value) } }
    }).pipe(
      Effect.mapError((error) =>
        error instanceof ToolFailure ? error : new ToolFailure({ message: "Unable to search OpenStreetMap", error }),
      ),
    ),
})
