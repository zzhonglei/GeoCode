import { expect, test } from 'bun:test';

import type { ToolState } from '@/lib/opencode/model';
import { renderedPage } from '@/lib/opencode/tools';

// The shell refuses a page whose scripts do not compile (web/server/geocode/page-scripts.ts), and the refusal keeps
// it out of the chat only as long as the chat draws a page once its call has ended well.
const input = { action: 'render.page', html: '<script>await x</script>', title: 'Map' };
const refused = { openchamber: { ok: false } };

test('GeoCode: a page the shell refused is not drawn', () => {
  const state: ToolState = { status: 'completed', input, output: '', metadata: refused, time: { start: 1, end: 2 } };
  // Guards against a page with dead scripts drawn in the chat while the agent is told to fix it.
  expect(renderedPage('geocode_render', state)).toBeNull();
});

test('GeoCode: a page that waits is drawn while its call runs, before the shell has checked it', () => {
  const waiting = { ...input, awaitAnswer: true };
  // The one exception to the above, for the moment the check takes; a change here changes what the user sees of it.
  expect(renderedPage('geocode_render', { status: 'running', input: waiting, time: { start: 1 } })?.ask).toEqual({ kind: 'waiting' });
  expect(renderedPage('geocode_render', { status: 'completed', input: waiting, output: '', metadata: refused, time: { start: 1, end: 2 } })).toBeNull();
});
