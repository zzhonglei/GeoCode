// Upstream shows a page whatever its scripts hold, and a script that does not compile never runs, so a map page is left
// an empty frame while the agent hears it was shown. A refused page is not drawn: the chat draws a page once its call
// ends well (renderedPage in ui/src/lib/opencode/tools.ts). The server runs in Electron's main process, on the V8 of
// the page's frame, so what compiles here compiles there.

import vm from 'node:vm';

import { OpenChamberControlError } from '../lib/openchamber-control/error.js';

export const PAGE_NOT_SHOWN_NOTE =
  'The page was not shown, and the user saw nothing: its scripts do not parse, so the browser would not run them. Fix them from the errors below and call again.';

// Read as the browser and upstream's blankNonMarkup (ui/src/components/chat/message/parts/htmlRender.ts) read a page:
// a script ends at the first closing tag, and comments, plain-text elements and SVG (read as XML) hold none.
const SCRIPT =
  /<!--[\s\S]*?(?:-->|$)|<(style|textarea|title|template|noscript|svg)\b[\s\S]*?(?:<\/\1\s*>|$)|<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const TYPE = /(?:^|\s)type\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i;
const SOURCE = /(?:^|\s)src\s*=/i;
// Any other type, as application/json, is data the page reads.
const CLASSIC = /^(?:|(?:text|application)\/(?:x-)?(?:javascript|ecmascript)|text\/javascript1\.[0-5]|text\/(?:jscript|livescript))$/;
// Node compiles a module only behind a flag, so a module is compiled as the body of a strict async function; one with
// imports or exports, which a page has nothing for, is left unchecked rather than refused.
const MODULE_ONLY = /^\s*(?:import(?:\s*[{*'"]|\s+[\w$])|export\b)|\bimport\s*\.\s*meta\b/m;

/** The script's error as the agent reads it, with its line in the page; null when it compiles. */
const compileError = (code: string, line: number, module: boolean) => {
  const wrapped = module ? `(async function () { "use strict";\n${code}\n})` : code;
  try {
    new vm.Script(wrapped, { filename: 'page', lineOffset: line - (module ? 2 : 1) });
    return null;
  } catch (cause) {
    const at = /^page:(\d+)/.exec(cause instanceof Error ? String(cause.stack) : '')?.[1];
    return `${at ? `line ${at}: ` : ''}${cause instanceof Error ? cause.message : String(cause)}`;
  }
};

/** Refuses a page whose inline scripts do not compile, as a call the agent can fix: it hears each script's first error. */
export const refuseBrokenPageScripts = (html: string) => {
  const errors: string[] = [];
  for (const match of html.matchAll(SCRIPT)) {
    const [found, plain, attributes = '', code = ''] = match;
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
