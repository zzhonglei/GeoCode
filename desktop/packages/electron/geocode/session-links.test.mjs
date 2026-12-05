import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseExternalUrl } from '../external-url-policy.mjs';

// Guards against the app handing one of its own session links to the system, which opens whatever registered the
// scheme: an earlier GeoCode did.
test('GeoCode: a session link is never opened outside the app', () => {
  assert.throws(() => parseExternalUrl('geocode://session/ses_roads'));
  assert.equal(parseExternalUrl('https://www.openstreetmap.org/').hostname, 'www.openstreetmap.org');
});
