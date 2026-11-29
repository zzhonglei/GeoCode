import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { bundleOf, createBrowserIcons } from './browser-icons.mjs';

// Guards against reading anything but the bundle a macOS executable runs from, whose Resources hold its icon.
test('GeoCode: a macOS browser is drawn by its own bundle', () => {
  assert.equal(bundleOf('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'), '/Applications/Google Chrome.app');
  assert.equal(bundleOf('/usr/bin/chromium'), null);
});

// Guards the macOS path, from the icon the bundle's Info.plist names to a PNG, and against reading any file but the
// executables GeoEngine reports.
test('GeoCode: the icon on macOS is the one the bundle names, converted to PNG', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'geocode-browser-icons-'));
  try {
    const bundle = path.join(folder, 'Google Chrome.app');
    fs.mkdirSync(path.join(bundle, 'Contents', 'Resources'), { recursive: true });
    fs.writeFileSync(path.join(bundle, 'Contents', 'Resources', 'app.icns'), '');
    const calls = [];
    const exec = async (command, args) => {
      calls.push(command);
      if (command === 'plutil') return { stdout: 'app\n' };
      assert.equal(args.at(-3), path.join(bundle, 'Contents', 'Resources', 'app.icns'));
      fs.writeFileSync(args.at(-1), 'png');
      return { stdout: '' };
    };
    const icons = createBrowserIcons({ platform: 'darwin', exec, tmpdir: folder });
    // Spelled as macOS spells it on any platform the test runs on: path.join would use Windows's separators there.
    const executable = `${bundle}/Contents/MacOS/Google Chrome`;
    assert.deepEqual(await icons({ executables: { chrome: executable } }), {
      chrome: `data:image/png;base64,${Buffer.from('png').toString('base64')}`,
    });
    // Kept for the app's run: asked again, nothing is converted again.
    await icons({ executables: { chrome: executable } });
    assert.deepEqual(calls, ['plutil', 'sips']);
    assert.deepEqual(await icons(undefined), {});
    assert.deepEqual(fs.readdirSync(folder), ['Google Chrome.app']);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

// Guards the Windows branch, which only Windows would run otherwise: the system's icon of the executable.
test('GeoCode: the icon on Windows is the system’s icon of the executable', async () => {
  const asked = [];
  const getFileIcon = async (file, options) => {
    asked.push([file, options.size]);
    return { isEmpty: () => file.endsWith('msedge.exe'), toDataURL: () => 'data:image/png;base64,AA==' };
  };
  const icons = createBrowserIcons({ platform: 'win32', getFileIcon });
  const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
  assert.deepEqual(await icons({ executables: { chrome, msedge: edge } }), { chrome: 'data:image/png;base64,AA==', msedge: null });
  assert.deepEqual(asked, [[chrome, 'large'], [edge, 'large']]);
});
