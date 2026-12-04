import { describe, expect, it } from 'vitest';
import path from 'node:path';

import { createSessionActivityProbe } from '../lib/opencode/session-activity.js';

const rivers = path.resolve('/projects/rivers');
const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

// A kernel with one command and two Earth Engine runs in the background, one of them in another folder.
const kernel = async (url, init) => {
  if (String(url).includes('/api/shell')) {
    return json([{ status: 'running', command: 'make', time: { started: 1 }, metadata: { sessionID: 'ses_shell' } }]);
  }
  if (String(url).includes('/api/rpc/geocode.geeruns/list')) {
    // A request naming no folder makes the kernel start the user's home as a location.
    if (decodeURIComponent(init.headers['x-opencode-directory'] ?? '') !== rivers) return new Response('', { status: 400 });
    return json({
      output: {
        revision: 3,
        runs: [
          { id: 'a', sessionID: 'ses_gee', description: 'NDVI composite', startedAt: 2, directory: rivers },
          { id: 'b', sessionID: 'ses_other', description: 'Land cover', startedAt: 3, directory: path.resolve('/projects/roads') },
        ],
      },
    });
  }
  if (String(url).includes('/api/experimental/job')) {
    return json([
      { kind: 'shell', sessionID: 'ses_gee', status: 'running', command: 'geerun task_1: NDVI composite', time: { started: 1 } },
      { kind: 'shell', sessionID: 'ses_gee', status: 'running', command: 'make', time: { started: 1 } },
    ]);
  }
  return new Response('', { status: 404 });
};

// Guards against goals and scheduled tasks no longer waiting on an Earth Engine run in the background, which the
// kernel's shell list does not hold.
describe('GeoCode: background Earth Engine runs', () => {
  it('count as commands running in their folder', async () => {
    const probe = createSessionActivityProbe({ buildOpenCodeUrl: (route) => `http://kernel${route}`, getOpenCodeAuthHeaders: () => ({}), fetchImpl: kernel });
    const running = await probe.fetchRunningShells(rivers);
    expect(running?.map((entry) => entry.sessionID)).toEqual(['ses_shell', 'ses_gee']);
  });

  // Guards against a goal that stops waiting on a long export, as on a server left running, and continues every round
  // until its limit while the run goes on.
  it('read as started now, so a goal waits for a long run to end', async () => {
    const probe = createSessionActivityProbe({ buildOpenCodeUrl: (route) => `http://kernel${route}`, getOpenCodeAuthHeaders: () => ({}), fetchImpl: kernel });
    const asked = Date.now();
    const gee = (await probe.fetchRunningShells(rivers))?.find((entry) => entry.sessionID === 'ses_gee');
    expect(gee?.startedAt).toBeGreaterThanOrEqual(asked);
  });

  // Guards against a goal or the end-of-turn notice that reads the kernel's job list, where a run is a shell started
  // long ago, and stops waiting on a long export.
  it('read as started now among the kernel\'s background jobs', async () => {
    const probe = createSessionActivityProbe({ buildOpenCodeUrl: (route) => `http://kernel${route}`, getOpenCodeAuthHeaders: () => ({}), fetchImpl: kernel });
    const asked = Date.now();
    const jobs = await probe.fetchRunningBackgroundJobs('ses_gee');
    expect(jobs?.find((job) => job.command?.startsWith('geerun'))?.startedAt).toBeGreaterThanOrEqual(asked);
    expect(jobs?.find((job) => job.command === 'make')?.startedAt).toBe(1);
  });
});
