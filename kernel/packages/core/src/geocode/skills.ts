export * as GeoSkills from "./skills.js"

import { define } from "@opencode/plugin/effect/plugin"
import { Skill } from "@opencode/schema/skill"
import { Effect } from "effect"
import { AbsolutePath } from "../schema.js"

/**
 * Runs after SkillPlugin, whose built-in report skill files an issue on OpenCode's repository with OpenCode's
 * diagnostics. A report skill of the user's own comes from their config, which is applied after this.
 *
 * The built-in opencode skill goes by GeoCode's name, which the model calls it by and the context sources show; its
 * description and content are still upstream's. The editor carries no skill files: upstream adds them only with the
 * opencode_api flag, off in a release build.
 */
export const Plugin = define({
  id: "geocode.skill",
  effect: Effect.fn("GeoSkills.Plugin")(function* (ctx) {
    yield* ctx.skill.transform((editor) => {
      editor.remove("report")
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
