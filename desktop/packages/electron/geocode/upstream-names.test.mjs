import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

const read = (relative) => fs.readFileSync(new URL(relative, import.meta.url), 'utf8');
const constant = (source, name) => new RegExp(`const ${name} = ([^;]+);`).exec(source)?.[1];

// Guards against a merge bringing OpenChamber's name back where the user or the system sees it: the window data's
// browser profiles, the temporary directory, a file in the user's repository, and the macOS permission prompts.
test('GeoCode: the places the app writes and the prompts it shows carry its own name', () => {
  const main = read('../main.mjs');
  const pane = read('../../ui/src/components/browser/BrowserPane.tsx');
  assert.equal(constant(main, 'BROWSER_AGENT_PARTITION'), "'persist:geocode-browser-agent'");
  assert.equal(constant(pane, 'AGENT_BROWSER_PARTITION'), "'persist:geocode-browser-agent'");
  assert.match(constant(main, 'BROWSER_UPLOAD_ROOT') ?? '', /'geocode-browser-uploads'/);
  assert.equal(constant(read('../../web/server/lib/git/service.js'), 'REBASE_PARENT_FILE'), "'geocode-parent.json'");
  const info = JSON.parse(read('../package.json')).build.mac.extendInfo;
  assert.deepEqual(Object.entries(info).filter(([, text]) => /openchamber/i.test(String(text))), []);
});
