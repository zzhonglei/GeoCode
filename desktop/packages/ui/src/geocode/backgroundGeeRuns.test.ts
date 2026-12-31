import { beforeEach, describe, expect, test } from 'bun:test';

import { readWorktreeUse } from '@/lib/worktrees/worktreeUse';
import { opencodeClient } from '@/lib/opencode/client';
import { routeWireEvent } from '@/lib/opencode/events';
import type { Session } from '@/lib/opencode/model';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { ChildStoreManager } from '@/sync/child-store';
import {
  applyGlobalSessionStatusEvents,
  applyGlobalSessionStatusSnapshot,
  replaceGlobalSessionStatusById,
} from '@/sync/global-session-status';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { useUIStore } from '@/stores/useUIStore';
import { readHostBlockingRequestsSnapshot } from '@/sync/global-blocking-requests';
import { runSessionWorkAutoDone } from '@/sync/session-work-auto-done';
import { resetSessionActivityTiming, useSessionActivityTimingStore } from '@/sync/session-activity-timing';
import { directoryUse } from '@/sync/location-release';
import { createEventRoutingIndex, handleEvent } from '@/sync/sync-context';

import { applyGeeRuns, hasRunningGeeRun, resetGeeRuns } from './backgroundGeeRuns';

const worktree = '/repo/worktrees/roads';
const run = { id: 'job_1', sessionID: 'ses_1', description: '计算台北 2025 年 NDVI', startedAt: 1000, directory: worktree };
const listed = (revision: number, running: boolean) => ({ revision, runs: running ? [run] : [] });
const timed = () => useSessionActivityTimingStore.getState().startedAt.has('ses_1');
const busy = () =>
  applyGlobalSessionStatusEvents('/repo', [
    { type: 'session.status', properties: { sessionID: 'ses_1', status: { type: 'busy' }, turnStart: { at: 1000, source: 'live' } } },
  ]);
const idle = () => {
  applyGlobalSessionStatusEvents('/repo', [{ type: 'session.idle', properties: { sessionID: 'ses_1' } }]);
  applyGlobalSessionStatusSnapshot('/repo', {}, ['ses_1']);
};

beforeEach(() => {
  resetGeeRuns();
  replaceGlobalSessionStatusById(new Map());
  resetSessionActivityTiming();
});

describe('GeoCode: Earth Engine runs in the background', () => {
  // Guards against the kernel's list reaching the stream but not the interface.
  test("the kernel's event lists the run, and a later one takes it off", () => {
    const childStores = new ChildStoreManager();
    const receive = (revision: number, running: boolean) => {
      const routed = routeWireEvent({
        id: `evt_${revision}`,
        created: 1000,
        location: { directory: '/repo' },
        type: 'rpc.geocode.geeruns.changed',
        data: listed(revision, running),
      });
      for (const { directory, event } of routed) {
        handleEvent(directory, event, childStores, createEventRoutingIndex(), getRuntimeKey());
      }
    };
    receive(1, true);
    expect(hasRunningGeeRun('ses_1')).toBe(true);
    receive(2, false);
    expect(hasRunningGeeRun('ses_1')).toBe(false);
    childStores.disposeAll();
  });

  // Guards against the turn timer stopping while the run goes on in the background, or going on after it.
  test("keeps the session's turn timed while its run goes on after the turn, as a command does", () => {
    busy();
    applyGeeRuns(listed(1, true));
    idle();
    expect(timed()).toBe(true);
    applyGeeRuns(listed(2, false));
    expect(timed()).toBe(false);
  });

  // Guards against archiving a worktree, and with it the run's folder and session, while the run goes on there.
  test('keeps the worktree of a session whose run goes on in the background in use', async () => {
    // SAFETY: readWorktreeUse reads a session's id and directory alone.
    useGlobalSessionsStore.setState({ activeSessions: [{ id: 'ses_1', directory: worktree } as Session] });
    const statuses = opencodeClient.getActiveSessionStatuses;
    opencodeClient.getActiveSessionStatuses = async () => ({});
    try {
      applyGeeRuns(listed(1, true));
      expect(await readWorktreeUse(worktree)).toBe('busy');
    } finally {
      opencodeClient.getActiveSessionStatuses = statuses;
      useGlobalSessionsStore.setState({ activeSessions: [] });
    }
  });

  // Guards against a run found through the active sessions alone: archiving its session takes the session out of
  // them while the run goes on, and a background command's worktree is kept by where it runs.
  test('keeps the worktree in use by where the run goes on, after its session is archived', async () => {
    const statuses = opencodeClient.getActiveSessionStatuses;
    opencodeClient.getActiveSessionStatuses = async () => ({});
    try {
      applyGeeRuns(listed(1, true));
      expect(await readWorktreeUse(worktree)).toBe('busy');
      expect(await readWorktreeUse('/repo/worktrees/rivers')).toBe('free');
    } finally {
      opencodeClient.getActiveSessionStatuses = statuses;
    }
  });

  // Guards against the interface asking the kernel to drop the location of a directory a run goes on in, as it keeps
  // a background command's.
  test('keeps the location of the directory the run goes on in', () => {
    const state = { session_status: {}, permission: {}, form: {} };
    expect(directoryUse(worktree, state)).toBe('free');
    applyGeeRuns(listed(1, true));
    expect(directoryUse(worktree, state)).toBe('busy');
    expect(directoryUse('/repo/worktrees/rivers', state)).toBe('free');
  });

  // Guards against In work's automatic Done taking a session whose only work is a run: it can take hours, and the
  // session's turn has ended long before.
  test('keeps its session in work, however long the session has been quiet', async () => {
    const now = 1_750_000_000_000;
    const quiet = now - 10 * 86_400_000;
    const session: Session = {
      id: 'ses_1', projectID: 'project', directory: worktree, title: 'NDVI export', cost: 0,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      time: { created: quiet, updated: quiet, idle: quiet },
      metadata: { openchamber: { work: { state: 'open', openedAt: quiet, openedBy: 'auto' } } },
    };
    await readHostBlockingRequestsSnapshot(async () => ({ sessions: {}, pending: {}, serverTime: now }), () => null);
    useGlobalSessionsStore.getState().applySnapshot([session], []);
    useUIStore.setState({ sessionWorkEnabled: true, sessionWorkAutoDoneDays: 3 });
    try {
      applyGeeRuns(listed(1, true));
      expect(await runSessionWorkAutoDone({ force: true, now })).toEqual({ completedIds: [], failedIds: [], skippedReason: 'no-candidates' });
    } finally {
      useUIStore.setState({ sessionWorkEnabled: false, sessionWorkAutoDoneDays: 0 });
      useGlobalSessionsStore.setState({ activeSessions: [] });
    }
  });
});
