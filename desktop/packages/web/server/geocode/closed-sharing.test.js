import { describe, expect, it } from 'vitest';

import { isSharingAvailable } from '../lib/share-pages/relay-client.js';
import { buildKnowledgeEntries } from '../lib/session-knowledge/runtime.js';

describe('GeoCode: sharing and running a reply', () => {
  // Guards against the render tool offering share, or a pasted share link being opened: either sends page content
  // through OpenChamber's relay, and data goes only where the user chooses.
  it('shares no page and receives none', () => {
    expect(isSharingAvailable()).toBe(false);
  });

  // Guards against the agent being told to put commands in a block with a Run button, which the app does not draw.
  it('tells the agent of no Run button', () => {
    const entries = buildKnowledgeEntries({
      notes: '',
      plans: '',
      memory: { global: [], project: [], enabled: false, complete: true },
      linking: true,
      rendering: true,
    });
    expect(Object.values(entries).join('\n')).not.toMatch(/Run button|```bash/);
  });
});
