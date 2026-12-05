import { afterEach, describe, expect, it, vi } from 'vitest';
import path from 'node:path';

import { createSessionActivityProbe } from '../lib/opencode/session-activity.js';
import { createSessionGoalRuntime } from '../lib/session-goal/runtime.js';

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

// Guards against a goal that audits its turn and goes on while an Earth Engine run in the background still exports:
// the kernel lists the run as a shell started when it began, which a goal stops waiting on after 30 minutes, or at once
// when it began before the round.
describe('GeoCode: a goal and a background Earth Engine run', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('waits while the run goes on, however long ago it began', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const session = 'ses_goal';
    const user = { id: 'msg_u1', sessionID: session, type: 'user', text: 'Export the NDVI composite', time: { created: 5 } };
    const reply = { id: 'msg_a1', sessionID: session, type: 'assistant', agent: 'geoagent', model: { providerID: 'deepseek', id: 'deepseek-flash' }, content: [{ type: 'text', text: 'The export runs in the background.' }], finish: 'stop', tokens: { input: 100, output: 50, reasoning: 0, cache: { read: 0, write: 0 } }, time: { created: 10, completed: 20 } };
    const run = { id: 'job_gee', kind: 'shell', sessionID: session, status: 'running', time: { started: 2 }, command: 'geerun task_1: NDVI composite' };
    let jobReads = 0;
    const scoped = (data) => Response.json({ location: { directory: '/repo' }, data });
    vi.stubGlobal('fetch', vi.fn(async (input) => {
      const { pathname } = new URL(String(input));
      if (pathname === '/api/session/active') return Response.json({ data: {} });
      if (pathname === '/api/session') return scoped({ data: [], cursor: {} });
      if (pathname === '/api/experimental/job') {
        jobReads += 1;
        return Response.json({ data: [run] });
      }
      if (pathname.endsWith('/message')) return scoped({ data: [reply, user], cursor: null });
      if (pathname === `/api/session/${session}`) return scoped({ id: session, location: { directory: '/repo' } });
      return scoped({});
    }));
    vi.useFakeTimers({ now: 5 + 31 * 60 * 1000 });
    const goal = { id: 'goal_1', objective: 'Export the composite', status: 'active', turnsUsed: 0, createdAt: 1, updatedAt: 1 };
    const audit = vi.fn(async () => ({ text: JSON.stringify({ all_done: true, remaining: false, needs_user: false }) }));
    const persistSessionGoal = vi.fn(async () => undefined);
    const runtime = createSessionGoalRuntime({
      buildOpenCodeUrl: (route) => `http://kernel${route}`,
      getOpenCodeAuthHeaders: () => ({}),
      getSmallModelService: async () => ({ generateSmallModelText: audit }),
      emitGoalNotification: vi.fn(),
      isEnabled: () => true,
      getChecker: () => 'classifier',
      readSessionMetadata: async () => ({ openchamber: { goal } }),
      persistSessionGoal,
      idleQuietMs: 1,
      kickoffQuietMs: 1,
      recheckMs: 5,
    });
    try {
      await runtime.notifyGoalChanged(session, '/repo', { openchamber: { goal } });
      await vi.advanceTimersByTimeAsync(100);
      // A goal that waits reads the job list again on each recheck; one that stopped waiting audits instead.
      expect(jobReads).toBeGreaterThan(3);
      expect(audit).not.toHaveBeenCalled();
      expect(persistSessionGoal).not.toHaveBeenCalled();
    } finally {
      runtime.stop();
    }
  });
});
