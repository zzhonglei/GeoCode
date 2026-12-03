import { expect, test } from 'bun:test';

import type { Session } from '@/lib/opencode/model';
import { getLeadDigest, isLeadSession } from '@/lib/sessionLead';

// A root session carrying a lead's mark and digest, as upstream's lead test builds one.
const marked: Session = {
  id: 'ses_1', projectID: 'project', directory: '/repo', title: 'Lead', cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 1, updated: 1 },
  metadata: { openchamber: { lead: { at: 1, digest: { needsYou: [], now: ['x'], news: [], suggestions: [], updatedAt: 1 } } } },
};

// Guards against the interface showing a lead's badge, digest or brief for a session marked as one.
test('GeoCode: no session is shown as a lead', () => {
  expect(isLeadSession(marked)).toBe(false);
  expect(getLeadDigest(marked)).toBeNull();
});
