import { describe, expect, it } from 'vitest';

import { readLead } from '../lib/session-lead/metadata.js';

describe('GeoCode: leads', () => {
  // Guards against a session acting as a lead: its rules, brief, digest and sleep compaction all start from this.
  it('reads no session as a lead, even one marked as one', () => {
    expect(readLead({ openchamber: { lead: { at: 1 } } })).toBeNull();
  });
});
