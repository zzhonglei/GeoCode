export * as GeoSkills from "./skills.js"

import path from "path"
import { define } from "@opencode/plugin/effect/plugin"
import { Skill } from "@opencode/schema/skill"
import { FSUtil } from "@opencode/util/fs-util"
import { Global } from "@opencode/util/global"
import { Effect, Stream } from "effect"
import { SkillFile } from "../config/plugin/skill-file.js"
import { SkillScan } from "../config/plugin/skill-scan.js"
import { Watcher } from "../filesystem/watcher.js"
import { AbsolutePath } from "../schema.js"

/**
 * Runs after SkillPlugin, whose built-in report skill files an issue on OpenCode's repository with OpenCode's
 * diagnostics; a report skill of the user's own comes from their config, applied after this. The built-in opencode
 * skill goes by GeoCode's name, which the model calls it by and the context sources show; its description and content
 * are still upstream's. The editor carries no skill files: upstream adds them only with the opencode_api flag, off in a
 * release build.
 *
 * It also adds the skills the shell installs from GeoCode's skill store into the data directory's skill-store folder
 * (web/server/geocode/skill-store.ts writes it). Added here, before ConfigSkillPlugin, a skill of the user's own with
 * the same name replaces the store's. The folder is watched, so an install or removal applies without a restart; the
 * shell downloads into a hidden folder, which the scan skips, and moves it in whole.
 */
export const Plugin = define({
  id: "geocode.skill",
  effect: Effect.fn("GeoSkills.Plugin")(function* (ctx) {
    const fs = yield* FSUtil.Service
    const watcher = yield* Watcher.Service
    const store = path.join((yield* Global.Service).data, "skill-store")
    yield* fs
      .ensureDir(store)
      .pipe(Effect.catchCause((cause) => Effect.logWarning("failed to create the skill store folder", { cause })))

    const load = Effect.fn("GeoSkills.load")(function* () {
      const skills: Skill.Info[] = []
      for (const file of yield* SkillScan.scan(store)) {
        const content = yield* fs.readFileStringSafe(file).pipe(Effect.orElseSucceed(() => undefined))
        if (!content) continue
        const parsed = SkillFile.parse(store, file, content)
        if (parsed._tag === "Parsed") skills.push(parsed.skill)
      }
      return skills
    })

    // Subscribed before the first scan, so an install in between still triggers a rescan.
    const changes = yield* watcher.subscribe({ path: store, type: "directory", ignore: SkillScan.ignore })
    const installed = { skills: yield* load() }
    yield* changes.pipe(
      Stream.debounce("100 millis"),
      Stream.runForEach(() =>
        load().pipe(
          Effect.tap((skills) => Effect.sync(() => (installed.skills = skills))),
          Effect.andThen(ctx.skill.reload()),
        ),
      ),
      Effect.forkScoped({ startImmediately: true }),
    )

    yield* ctx.skill.transform((editor) => {
      editor.remove("report")
      for (const skill of installed.skills) editor.add(skill)
      const builtIn = editor.get("opencode")
      if (!builtIn) return
      editor.remove("opencode")
      editor.add({
        ...builtIn,
        id: Skill.ID.make("geocode"),
        name: Skill.Name.make("GeoCode"),
        path: AbsolutePath.make("skill://geocode/SKILL.md"),
      })
    })
  }),
})
