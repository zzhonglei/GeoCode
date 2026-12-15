import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, test } from 'node:test';

import { startWipe, wipeAfterExit, wipeAllData, wipePlaces } from './wipe-data.mjs';

const VARIABLES = ['HOME', 'USERPROFILE', 'TMPDIR', 'TEMP', 'TMP', 'NODE_OPTIONS'];
const saved = Object.fromEntries(VARIABLES.map((name) => [name, process.env[name]]));
const folders = [];

afterEach(() => {
  for (const name of VARIABLES) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
  for (const folder of folders.splice(0)) fs.rmSync(folder, { recursive: true, force: true });
});

// A home and a temporary folder of the test's own, which the kernel's paths and os.tmpdir() then name.
const scene = () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wipe-data-')));
  folders.push(root);
  const home = path.join(root, 'home');
  const tmp = path.join(root, 'tmp');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(tmp, { recursive: true });
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.env.TMPDIR = tmp;
  process.env.TEMP = tmp;
  process.env.TMP = tmp;
  const put = (...parts) => {
    const file = path.join(root, ...parts);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'x');
    return file;
  };
  return { root, put };
};

const ended = async () => {
  const child = spawn(process.execPath, ['-e', '']);
  await once(child, 'exit');
  return child.pid;
};

// Guards the boundary with the user's other software: clearing GeoCode must leave OpenCode's, OpenChamber's, the
// user's and other programs' files, even those named like GeoCode's, where they are.
test("GeoCode: clearing all data removes GeoCode's places and nothing else", async () => {
  const { root, put } = scene();
  const ours = [
    put('home', '.config', 'geocode', 'geocode.json'),
    put('home', '.local', 'share', 'geocode', 'geocode.db'),
    put('home', '.local', 'share', 'geocode', 'python', 'base.json'),
    put('home', '.cache', 'geocode', 'preview', 'tile'),
    put('home', '.local', 'state', 'geocode', 'locks', 'meta.json'),
    put('tmp', 'geocode', 'attachments', 'paste.png'),
    put('userData', 'Local State'),
    put('logs', 'main.log'),
  ];
  const theirs = [
    put('home', '.config', 'opencode', 'opencode.json'),
    put('home', '.config', 'openchamber', 'settings.json'),
    put('home', '.local', 'share', 'opencode', 'opencode.db'),
    put('home', '.config', 'earthengine', 'credentials'),
    put('home', '.config', 'geocodekit', 'notes'),
    put('home', 'projects', 'demo', '.geocode', 'geocode.json'),
    put('tmp', 'opencode-1', 'file'),
    put('tmp', '.bun-501-1.dylib'),
    put('tmp', 'mygeocode-notes.txt'),
  ];

  const places = wipePlaces({ userData: path.join(root, 'userData'), logs: path.join(root, 'logs') });
  wipeAfterExit({ fs, childProcess: null, pid: await ended(), places, preferences: null });

  assert.deepEqual(ours.filter((file) => fs.existsSync(file)), []);
  assert.deepEqual(theirs.filter((file) => !fs.existsSync(file)), []);
});

// Guards the source the app hands its wiping process: it must run on its own, with nothing from this module, whatever
// NODE_OPTIONS the user's shell gave the app. Otherwise the app quits with nothing removed.
test('GeoCode: the process that wipes runs on its own', async () => {
  const { root, put } = scene();
  const file = put('userData', 'Preferences');
  const pid = await ended();
  process.env.NODE_OPTIONS = '--an-option-no-node-takes';
  const child = await startWipe({ pid, places: [path.join(root, 'userData')], preferences: null });
  const [code] = await once(child, 'exit');
  assert.equal(code, 0);
  assert.ok(!fs.existsSync(file));
});

// Guards against clearing on anything but the confirming button.
test('GeoCode: cancelling clears nothing and does not quit', async () => {
  scene();
  const calls = { started: 0, quit: 0 };
  await wipeAllData('en', {
    app: { getPath: () => path.join(os.tmpdir(), 'userData') },
    dialog: { showMessageBox: async () => ({ response: 1 }) },
    appId: 'io.github.zzhonglei.geocode',
    logs: () => path.join(os.tmpdir(), 'logs'),
    quit: () => { calls.quit += 1; },
    start: async () => { calls.started += 1; },
  });
  assert.deepEqual(calls, { started: 0, quit: 0 });
});
