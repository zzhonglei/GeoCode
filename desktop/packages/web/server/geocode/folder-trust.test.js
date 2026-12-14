import { afterAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { assessOpenCodeConfig } from '../lib/opencode-trust/assessment.js';
import { kernelConfigDir } from './kernel-paths.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'geocode-folder-trust-'));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

const folder = (name, files) => {
  const directory = path.join(root, name);
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(directory, file)), { recursive: true });
    fs.writeFileSync(path.join(directory, file), text);
  }
  fs.mkdirSync(directory, { recursive: true });
  return directory;
};

const mcp = JSON.stringify({ mcp: { tiles: { type: 'local', command: ['node', 'tiles.js'] } } });
const kinds = async (directory) => (await assessOpenCodeConfig(directory)).items.map((item) => `${item.kind} ${item.source}`);

// Guards against the trust question missing what the kernel runs from a folder, or asking for what it never runs:
// the kernel reads geocode.json(c) and .geocode/ of the folder itself, and loads no project plugin.
describe('GeoCode: folder trust', () => {
  it("asks for the commands in the folder's own kernel configuration", async () => {
    expect(await kinds(folder('own', { 'geocode.json': mcp, '.geocode/geocode.jsonc': JSON.stringify({ formatter: { r: { command: ['styler'] } } }) })))
      .toEqual(['formatter .geocode/geocode.jsonc', 'mcp geocode.json']);
  });

  // Guards against a server added on the settings page, which writes it under mcp.servers, running unasked.
  it('asks for a server written under mcp.servers', async () => {
    const servers = JSON.stringify({ mcp: { servers: { tiles: { type: 'local', command: ['node', 'tiles.js'] } } } });
    expect(await kinds(folder('servers', { 'geocode.json': servers }))).toEqual(['mcp geocode.json']);
    const named = JSON.stringify({ mcp: { servers: { type: 'local', command: ['node', 'tiles.js'] } } });
    expect(await kinds(folder('named-servers', { 'geocode.json': named }))).toEqual(['mcp geocode.json']);
  });

  it("does not ask for another product's configuration", async () => {
    expect(await kinds(folder('other', { 'opencode.json': mcp, '.opencode/opencode.json': mcp, '.opencode/plugins/tool.js': '' }))).toEqual([]);
  });

  it('does not ask for a configuration above the folder', async () => {
    folder('parent', { 'geocode.json': mcp });
    expect(await kinds(folder('parent/child', {}))).toEqual([]);
  });

  it('does not ask for plugins, which the kernel loads from the managed configuration alone', async () => {
    expect(await kinds(folder('plugins', { 'geocode.json': JSON.stringify({ plugin: ['./tool.js'] }), 'tool.js': '', '.geocode/plugins/tool.js': '' }))).toEqual([]);
  });

  it("treats the kernel's global configuration directory as the user's own", async () => {
    const directory = kernelConfigDir();
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, 'geocode.json'), mcp);
    try {
      expect(await kinds(directory)).toEqual([]);
    } finally {
      fs.rmSync(path.join(directory, 'geocode.json'));
    }
  });

  // Guards against reading the user's rules where OpenCode keeps them, which the kernel never reads.
  it("reads the user's own rules from the kernel's global directory alone", async () => {
    const home = folder('home', { 'opencode.json': JSON.stringify({ permission: { bash: 'ask' } }), '.opencode/opencode.json': JSON.stringify({ permission: { bash: 'ask' } }) });
    const read = [];
    // The file functions the assessment calls, each noting the path it was given.
    const fsPromises = Object.fromEntries(['lstat', 'readFile', 'readdir', 'realpath', 'stat'].map((name) => [name, (file, ...rest) => {
      read.push(String(file));
      return fs.promises[name](file, ...rest);
    }]));
    await assessOpenCodeConfig(folder('rules', { 'geocode.json': JSON.stringify({ permission: { bash: 'allow' } }) }), { fsPromises, homeDirectory: home, globalConfigDirectories: [path.join(root, 'global')] });
    expect(read.filter((file) => file === home || file.startsWith(`${home}${path.sep}`))).toEqual([]);
  });
});

// Guards against the refusal of a folder not yet trusted sending the user to OpenChamber, as upstream's small-model
// client words it: the Git view shows it as it is when it writes a commit message.
describe('GeoCode: the refusal of a folder not yet trusted', () => {
  it('names GeoCode and the kernel', async () => {
    const { configureOpenCodeRuntimeProviders, getSmallModelClient, getTrustRefusal } = await import('../lib/small-model/client.js');
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(JSON.stringify({ code: 'opencode_trust_required', directory: '/maps' }), { status: 403, headers: { 'content-type': 'application/json' } });
    configureOpenCodeRuntimeProviders({ buildOpenCodeUrl: () => 'http://kernel.test', getOpenCodeAuthHeaders: () => ({}) });
    try {
      const refused = await getSmallModelClient('/maps').model.default().then(() => null, (error) => error);
      // What the route answers with, as routes.ts reads the refusal.
      expect(getTrustRefusal(refused)?.message).toBe("The kernel is paused for /maps until you let it run the code in the folder's configuration. Allow it in GeoCode, then try again.");
    } finally {
      globalThis.fetch = realFetch;
      configureOpenCodeRuntimeProviders(null);
    }
  });
});
