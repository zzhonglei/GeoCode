import { defineRule } from "@oxlint/plugins";

import { isPackageSource, toPosix } from "../shared/scope.ts";

const EXTERNAL_REASON = /^\s*\**\s*external:\s.*(https?:\/\/\S+|#\d+)/s;
const SAFETY_REASON = /\bSAFETY\s*:/;
const DIRECTIVE =
  /^[\s*]*(\/\s*<reference\b|(oxlint|eslint)-(disable|enable)\b|@ts-(expect-error|ignore|nocheck|check)\b|@(vitest|jest)-environment\b|[#@]__(PURE|NO_SIDE_EFFECTS)__|@vite-ignore\b|webpack[A-Z]|@jsx(ImportSource|Runtime|Frag)?\b|(c8|v8|istanbul) ignore\b)/;
const LICENSE_BANNER = /^!/;
const JSDOC_TYPE = /@(param|returns?|type|typedef|template|property|callback|import|this|satisfies|extends|implements|enum)\b/;
const PLAIN_SCRIPT = /\.[cm]?js$/;
const MESSAGE_CATALOG = /(\/i18n\/messages\/|\.i18n\.ts$)/;
// --- GeoCode: its patch markers, and what a marked region encloses, are its record of how it differs from upstream ---
const GEOCODE_MARKER = /\bGeoCode:|---\s*\/?GeoCode\b/;
const GEOCODE_REGION_OPEN = /---\s*GeoCode\b/;
const GEOCODE_REGION_CLOSE = /---\s*\/GeoCode\s*---/;
const GEOCODE_OWN_CODE = /\/packages\/[^/]+\/(?:[^/]+\/)*geocode\//; // GeoCode's own code, a package's geocode/ folder, explains its constraints and reasons in comments; not a folder above the checkout
// --- /GeoCode ---

function isAllowed(filename: string, type: string, value: string): boolean {
  if (DIRECTIVE.test(value) || EXTERNAL_REASON.test(value) || SAFETY_REASON.test(value)) return true;
  if (type !== "Block") return false;
  return LICENSE_BANNER.test(value) || (value.startsWith("*") && PLAIN_SCRIPT.test(filename) && JSDOC_TYPE.test(value));
}

export const noCommentsRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow new comments in product code, except a reference to an external cause.",
    },
    messages: {
      comment:
        "Product code takes no new comments. A comment that explains a workaround: remove the cause of the workaround instead. A comment that says what the code does: rename until the code says it. A design reason goes in the module's DOCUMENTATION.md. The one allowed form is `// external: <url or #issue>` with a line about a browser bug, upstream behavior or a spec.",
    },
  },
  createOnce(context) {
    return {
      Program() {
        const filename = toPosix(context.filename);
        if (!isPackageSource(filename) || MESSAGE_CATALOG.test(filename)) return;
        if (GEOCODE_OWN_CODE.test(filename)) return; // GeoCode: see GEOCODE_OWN_CODE
        let allowedNoteEndLine = -1;
        let inGeoCodeRegion = false; // GeoCode: see GEOCODE_MARKER
        for (const comment of context.sourceCode.getAllComments()) {
          // --- GeoCode: see GEOCODE_MARKER ---
          const opens = GEOCODE_REGION_OPEN.test(comment.value);
          const closes = GEOCODE_REGION_CLOSE.test(comment.value);
          const marked = inGeoCodeRegion || GEOCODE_MARKER.test(comment.value);
          if (opens !== closes) inGeoCodeRegion = opens;
          if (marked) {
            allowedNoteEndLine = comment.type === "Line" && !closes ? comment.loc.end.line : -1; // a region's closing line has no note to continue
            continue;
          }
          // --- /GeoCode ---
          const continuesAllowedNote = comment.type === "Line" && comment.loc.start.line === allowedNoteEndLine + 1;
          if (continuesAllowedNote || isAllowed(filename, comment.type, comment.value)) {
            allowedNoteEndLine = comment.type === "Line" ? comment.loc.end.line : -1;
            continue;
          }
          allowedNoteEndLine = -1;
          context.report({ loc: comment.loc, messageId: "comment" });
        }
      },
    };
  },
});
