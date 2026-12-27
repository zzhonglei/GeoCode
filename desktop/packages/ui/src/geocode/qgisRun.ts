import { z } from 'zod';

import type { ToolPart } from '@/lib/opencode/model';

import type { Locale } from '@/lib/i18n';

import { qgisAlgorithm, qgisAlgorithmText, qgisRunTitle } from './geoTools';
import { descriptionOf, failureLines, type Line, linesOf, type Tone } from './runLines';

/** The levels QGIS gives its messages; one it may add later shows as plain text. */
const level = z.enum(['info', 'warning', 'error', 'command', 'console']).catch('info');

/** The kernel's account of a run, in the call's metadata: kept as it was when the user stops the run. */
const runMetadata = z.object({
  /** When the run began, after the user answered: the call itself began before the wait. */
  started: z.number().optional().catch(undefined),
  algorithm: qgisAlgorithm.optional().catch(undefined),
  notes: z.array(z.string()).catch([]),
  messages: z.array(z.object({ level, text: z.string() })).catch([]),
  percent: z.number().optional().catch(undefined),
  outcome: z.enum(['finished', 'failed', 'timeout', 'stopped', 'crashed', 'refused']).optional().catch(undefined), // As Outcome in kernel/packages/core/src/geocode/qgisrun.ts
  ending: z.string().optional().catch(undefined),
});

/** By QGIS's level, never by the words. */
const LEVELS = {
  info: 'plain',
  warning: 'warning',
  error: 'error',
  command: 'command',
  console: 'command',
} as const satisfies Record<z.infer<typeof level>, Tone>;

const looksLikePath = (value: string) => value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value);

const endingLines = (outcome: string | undefined, ending: string, start?: number, end?: number): Line[] => {
  if (outcome === 'finished') {
    const listed = ending.split('\n').filter((line) => line.startsWith('- '));
    if (!listed.length) return linesOf(ending.split('\n')[0] ?? ending, 'success', true);
    return listed.map((line) => {
      const entry = line.slice(2);
      const at = entry.indexOf(': ');
      const value = at < 0 ? entry : entry.slice(at + 2);
      return {
        text: looksLikePath(value) ? value : entry,
        tone: 'success',
        icon: true,
      };
    });
  }
  // Each reason's first line says why; the rest says what to do instead.
  if (outcome === 'refused') {
    return ending.split('\n\n').flatMap((reason) =>
      reason.split('\n').map(
        (line, index): Line => ({
          text: line,
          tone: index === 0 ? 'error' : 'plain',
          icon: index === 0,
        }),
      ),
    );
  }
  const at = ending.indexOf('\nThese outputs may be incomplete:');
  const why = at < 0 ? ending : ending.slice(0, at);
  const left = at < 0 ? [] : ending.slice(at + 1).split('\n');
  return [
    ...(outcome === undefined ? failureLines(why, start, end) : linesOf(why, 'error', true)),
    ...left.map(
      (line, index): Line => ({
        text: line.replace(/^- /, ''),
        tone: 'warning',
        icon: index === 0,
        // The layer name distinguishing two outputs can be at the end of a long path.
        wrap: line.startsWith('- '),
      }),
    ),
  ];
};

export const qgisRunView = (part: ToolPart, locale: Locale) => {
  const state = part.state;
  const running = state.status === 'pending' || state.status === 'running';
  const metadata = runMetadata.safeParse('metadata' in state ? (state.metadata ?? {}) : {}).data;
  // Counted from the run, not the call: nothing while the user is asked, nor for a run that never began.
  const start = metadata?.started;
  const end = 'time' in state && 'end' in state.time ? state.time.end : undefined;
  const error = state.status === 'error' ? state.error : undefined;
  const outcome = metadata?.outcome;
  // On shutdown the list of incomplete outputs can come in the error alone.
  const ending = outcome ? metadata?.ending : error;
  const lines: Line[] = [
    ...(metadata?.notes ?? []).flatMap((note) => linesOf(note, 'plain', false)),
    ...(metadata?.messages ?? []).flatMap((message) => {
      const tone = LEVELS[message.level];
      return linesOf(message.text, tone, tone === 'warning' || tone === 'error');
    }),
    ...(ending ? endingLines(outcome, ending, start, end) : []),
  ];
  return {
    title: descriptionOf(state.input) ?? qgisRunTitle(locale),
    running,
    bad: (outcome !== undefined && outcome !== 'finished') || error !== undefined,
    algorithm: metadata?.algorithm && qgisAlgorithmText(metadata.algorithm, locale),
    percent: running ? metadata?.percent : undefined,
    start,
    end: running ? undefined : end,
    lines,
  };
};
