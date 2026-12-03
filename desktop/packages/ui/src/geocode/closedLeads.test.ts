import { expect, test } from 'bun:test';

import type { Session } from '@/lib/opencode/model';
import { getLeadDigest, isLeadSession } from '@/lib/sessionLead';

// Guards against the interface showing a lead's badge, digest or brief for a session marked as one.
test('GeoCode: no session is shown as a lead', () => {
  const marked = { id: 's', metadata: { openchamber: { lead: { at: 1, digest: { needsYou: [], now: ['x'], news: [], suggestions: [], updatedAt: 1 } } } } } as unknown as Session;
  expect(isLeadSession(marked)).toBe(false);
  expect(getLeadDigest(marked)).toBeNull();
});
