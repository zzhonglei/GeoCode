import { Glob } from "bun"
import { describe, expect, test } from "bun:test"
import path from "path"
import { Effect } from "effect"
import type { Job } from "@opencode/core/job"
import { Session } from "@opencode/core/session"
import { SessionBackground } from "@opencode/core/session/background"

describe("GeoCode: geerun in the background", () => {
  // Guards against /goal's reviewer judging a goal without the run: it waits on a run only as it does on a shell.
  test("is told to plugins as a shell of its Session is", async () => {
    const sessionID = Session.ID.make("ses_goal")
    const run: Job.Recovery = {
      kind: "geerun",
      sessionID,
      description: "Mean NDVI of the park",
      callID: "call_geerun",
    }
    const background = await Effect.runPromise(
      SessionBackground.outstanding(
        { runningBackground: Effect.succeed([run]) },
        { get: () => Effect.succeed(undefined) },
        sessionID,
      ),
    )
    expect(background.map((work) => [work.kind, work.sessionID])).toEqual([["shell", sessionID]])
  })

  // Guards against upstream reading the background work somewhere new, by its kind, where a run would silently be left
  // out: the location it goes on in is given up, or the compacted session no longer knows of it.
  test("is counted wherever the kernel reads background work", async () => {
    const root = path.join(import.meta.dir, "..", "src")
    const readers: string[] = []
    for await (const file of new Glob("**/*.ts").scan(root)) {
      const name = file.replaceAll("\\", "/")
      if (name.startsWith("geocode/")) continue
      const code = await Bun.file(path.join(root, file)).text()
      if (
        /\b(?:runningBackground|pendingBackground|backgroundJobs|recovery\.kind)\b/.test(code) &&
        !/geerun/i.test(code)
      )
        readers.push(name)
    }
    expect(readers.toSorted()).toEqual([
      // Older than geerun: it moves what an earlier kernel stored.
      "database/migration/20261030054400_job.ts",
      // Takes the session of any work that is not a subagent's.
      "location-activity.ts",
      // Reads what SessionBackground.outstanding gives, which has it as a shell.
      "session/compaction-subagents.ts",
    ])
  })
})
