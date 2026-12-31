import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

import { CLOSED_COMMANDS, OPEN_COMMANDS } from './closed-commands.mjs';

const read = (relative) => fs.readFileSync(new URL(relative, import.meta.url), 'utf8');
const files = fs.readdirSync(new URL('..', import.meta.url)).filter((file) => file.endsWith('.mjs') && !file.endsWith('.test.mjs'));
const main = read('../main.mjs');
const all = files.map((file) => read(`../${file}`)).join('\n');
const found = (pattern) => [...new Set([...all.matchAll(pattern)].map((match) => match[1]))].sort();

// Guards against a command upstream adds, one to eleven a version, or renames never being decided on: the main process
// opens files and programs for whatever asks it.
test('GeoCode: every command of the main process is listed as open or closed', () => {
  assert.deepEqual(found(/['"`]((?:desktop|geocode)_\w+)['"`]/g), [...OPEN_COMMANDS, ...CLOSED_COMMANDS].sort());
  assert.match(main, /const handleInvoke = async \([^\n]*\) => \{\n {2}assertDesktopCommandOpen\(command\);/);
});

// Guards against a channel that never passes handleInvoke, and so the list above.
test('GeoCode: the interface reaches the main process by these channels alone', () => {
  assert.deepEqual(found(/ipcMain\??\.(?:handle|on|once|handleOnce)\(\s*['"`]([^'"`]+)/g), [
    'openchamber:dialog:open',
    'openchamber:file:grant-existing',
    'openchamber:invoke',
    'openchamber:read-runtime-config',
    'openchamber:startup-content-ready',
    'openchamber:take-safe-start',
  ]);
  // One registered by a name kept in a constant is not among those above.
  assert.equal([...all.matchAll(/ipcMain\??\.(?:handle|on|once|handleOnce)\(/g)].length, 6);
});

// Guards against one of two copies changing alone. Apart, the agent's browser loses its sign-ins, Windows gives the
// app's notifications and taskbar button to another app, and GeoEngine misses the proxy set in the settings.
test('GeoCode: what is written in two places is the same in both', () => {
  const constant = (source, name) => new RegExp(`const ${name} = '([^']+)';`).exec(source)?.[1] ?? `no ${name}`;
  assert.equal(constant(main, 'BROWSER_AGENT_PARTITION'), constant(read('../../ui/src/components/browser/BrowserPane.tsx'), 'AGENT_BROWSER_PARTITION'));
  assert.equal(constant(read('../early-startup.mjs'), 'PACKAGED_APP_USER_MODEL_ID'), JSON.parse(read('../package.json')).build.appId);
  const store = /createEnvironmentStore\(\{\s*filePath: path\.join\([\w.]+, ('[^']+')\)/;
  assert.equal(store.exec(read('./geoengine.mjs'))?.[1] ?? 'no store', store.exec(read('../../web/server/runtime.ts'))?.[1]);
});

// Guards against Chromium being given the switch twice: it reads the last one alone, and reports the user's failed
// requests to others again.
test('GeoCode: Chromium features are turned off in one place', () => {
  assert.equal([...all.matchAll(/appendSwitch\(\s*['"`]disable-features['"`]/g)].length, 1);
});

// Guards against a permission upstream asks for in its own name.
test('GeoCode: macOS asks for permissions in the name of the app', () => {
  const info = JSON.parse(read('../package.json')).build.mac.extendInfo;
  assert.deepEqual(Object.entries(info).filter(([, text]) => /openchamber/i.test(String(text))), []);
});
