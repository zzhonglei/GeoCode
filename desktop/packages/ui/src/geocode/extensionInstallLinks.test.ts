import { expect, test } from 'bun:test';

import { parseExtensionInstallLink } from '@/lib/guests/install-link';

// Guards against a link in a reply becoming an Install button for an extension, which the app does not run.
test('GeoCode: no link installs an extension', () => {
  for (const href of ['openchamber://extensions/install?url=https://github.com/example/extension', 'openchamber://extensions/install?path=/Users/me/extension']) {
    expect(parseExtensionInstallLink(href)).toBe(null);
  }
});
