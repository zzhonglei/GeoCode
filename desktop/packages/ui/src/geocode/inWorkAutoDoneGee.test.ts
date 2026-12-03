import { afterAll, expect, test } from 'bun:test';
import type { Session } from '@/lib/opencode/model';
import { useBackgroundGeeRuns } from '@/geocode/backgroundGeeRuns';
import { readHostBlockingRequestsSnapshot } from '@/sync/global-blocking-requests';
import { runSessionWorkAutoDone } from '@/sync/session-work-auto-done';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { useUIStore } from '@/stores/useUIStore';

const DAY_MS = 86_400_000;
const NOW = 1_750_000_000_000;
const quiet = NOW - 10 * DAY_MS;
// In work and quiet for ten days, as upstream's tests of the candidates build one.
const session: Session = {
  id: 'ses_ndvi_export',
  projectID: 'proj-1',
  directory: '/landcover',
  title: 'NDVI export',
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: quiet, updated: quiet, idle: quiet },
  metadata: { openchamber: { work: { state: 'open', openedAt: quiet, openedBy: 'auto' } } },
};

afterAll(() => {
  useBackgroundGeeRuns.setState({ runs: [], sessionIds: new Set() });
  useUIStore.setState({ sessionWorkEnabled: false, sessionWorkAutoDoneDays: 0 });
});

// Guards against In work's automatic Done, new in v2.8.2, taking a session whose only work is an Earth Engine run: the run
// can take hours, and the session's turn has ended long before.
test('GeoCode: a session with an Earth Engine run in the background stays in work', async () => {
  await readHostBlockingRequestsSnapshot(async () => ({ sessions: {}, pending: {}, serverTime: NOW }), () => null);
  useGlobalSessionsStore.getState().applySnapshot([session], []);
  useUIStore.setState({ sessionWorkEnabled: true, sessionWorkAutoDoneDays: 3 });
  useBackgroundGeeRuns.setState({ runs: [], sessionIds: new Set([session.id]) });
  expect(await runSessionWorkAutoDone({ force: true, now: NOW })).toEqual({ completedIds: [], failedIds: [], skippedReason: 'no-candidates' });
});
