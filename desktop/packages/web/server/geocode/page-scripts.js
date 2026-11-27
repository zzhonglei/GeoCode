// Whether the scripts of a page geocode_render shows compile, checked before the page is shown. Upstream shows a page
// whatever its scripts hold; a script that does not compile never runs, so a map page is left an empty frame while the
// agent hears it was shown. A page refused here is not drawn: the chat draws a page once its call ends well
// (renderedPage in packages/ui/src/lib/opencode/tools.ts), save one that waits for an answer, drawn while its call
// runs and so for the moment this check takes. The agent hears the errors, as upstream tells it those of a ui program
// it could not draw. The shell's server runs in Electron's main process, on the V8 of the page's frame,
// so what compiles here compiles there.

import vm from 'node:vm';

import { OpenChamberControlError } from '../lib/openchamber-control/error.js';

export const PAGE_NOT_SHOWN_NOTE =
  'The page was not shown, and the user saw nothing: its scripts do not parse, so the browser would not run them. Fix them from the errors below and call again.';

// An inline script ends at the first closing tag, as the browser ends it, whatever the script's strings hold. What an
// HTML comment or an element of plain text holds is no script, as upstream's blankNonMarkup in
// packages/ui/src/components/chat/message/parts/htmlRender.ts reads a page; nor is what an SVG holds checked, its
// scripts being read as XML, CDATA and entities undone, before they run.
const SCRIPT =
  /<!--[\s\S]*?(?:-->|$)|<(style|textarea|title|template|noscript|svg)\b[\s\S]*?(?:<\/\1\s*>|$)|<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const TYPE = /(?:^|\s)type\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i;
const SOURCE = /(?:^|\s)src\s*=/i;
// The types a browser runs as a classic script: none, or a JavaScript MIME type. Any other, as application/json, is
// data the page reads.
const CLASSIC = /^(?:|(?:text|application)\/(?:x-)?(?:javascript|ecmascript)|text\/javascript1\.[0-5]|text\/(?:jscript|livescript))$/;
// Node compiles a module alone only behind a flag, so a module's code is compiled as the body of a strict async
// function, where its top-level await and its declarations hold as they do in it. Imports and exports do not, so a
// module with them is left unchecked rather than refused: a page loads no other script for them to name.
const MODULE_ONLY = /^\s*(?:import(?:\s*[{*'"]|\s+[\w$])|export\b)|\bimport\s*\.\s*meta\b/m;

/** The script's error as the agent reads it, with its line in the page; null when it compiles. */
const compileError = (code, line, module) => {
  const wrapped = module ? `(async function () { "use strict";\n${code}\n})` : code;
  try {
    new vm.Script(wrapped, { filename: 'page', lineOffset: line - (module ? 2 : 1) });
    return null;
  } catch (error) {
    const at = /^page:(\d+)/.exec(String(error?.stack))?.[1];
    return `${at ? `line ${at}: ` : ''}${error?.message ?? String(error)}`;
  }
};

/**
 * Refuses a page whose inline scripts do not compile, as a call the agent can fix: it hears each script's first error.
 */
export const refuseBrokenPageScripts = (html) => {
  const errors = [];
  for (const match of html.matchAll(SCRIPT)) {
    const [found, plain, attributes, code] = match;
    if (found.startsWith('<!--') || plain || SOURCE.test(attributes)) continue;
    const typed = TYPE.exec(attributes);
    const type = (typed?.[1] ?? typed?.[2] ?? typed?.[3] ?? '').trim().toLowerCase();
    const module = type === 'module';
    if (!module && !CLASSIC.test(type)) continue;
    if (module && MODULE_ONLY.test(code)) continue;
    const start = match.index + match[0].indexOf('>') + 1;
    const line = html.slice(0, start).split('\n').length;
    const error = compileError(code, line, module);
    if (error) errors.push(error);
  }
  if (errors.length > 0) throw new OpenChamberControlError([PAGE_NOT_SHOWN_NOTE, ...errors].join('\n'), 400);
};
