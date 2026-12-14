import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Guards against the GitHub status check running the gh CLI and sending its token to GitHub before the user asked for
// it, as upstream does on every status check. A stand-in gh on PATH logs each run and hands out a token.
const saved = { data: process.env.OPENCHAMBER_DATA_DIR, gh: process.env.GH_CONFIG_DIR, path: process.env.PATH };
const requests = [];
let root;
let ranLog;
let accounts;

const ran = () => (fs.existsSync(ranLog) ? fs.readFileSync(ranLog, 'utf8').split('\n').filter(Boolean) : []);

beforeAll(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'geocode-gh-cli-'));
  const bin = path.join(root, 'bin');
  ranLog = path.join(root, 'ran.log');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\necho "$*" >> '${ranLog}'\necho gh-token\n`, { mode: 0o755 });
  process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
  process.env.OPENCHAMBER_DATA_DIR = path.join(root, 'data');
  process.env.GH_CONFIG_DIR = path.join(root, 'gh');
  fs.mkdirSync(process.env.OPENCHAMBER_DATA_DIR, { recursive: true });
  fs.mkdirSync(process.env.GH_CONFIG_DIR, { recursive: true });
  fs.writeFileSync(path.join(process.env.GH_CONFIG_DIR, 'hosts.yml'), 'github.com:\n    user: someone\n');
  const { createGitHubAccounts } = await import('../lib/github/accounts.js');
  accounts = createGitHubAccounts({
    createOctokit: async () => (token) => {
      requests.push(token);
      throw Object.assign(new Error('offline'), { status: 500 });
    },
    events: { connected: async () => {}, removed: async () => {}, invalidated: async () => {} },
  });
});

afterAll(() => {
  for (const [name, value] of [['OPENCHAMBER_DATA_DIR', saved.data], ['GH_CONFIG_DIR', saved.gh], ['PATH', saved.path]]) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  if (root) fs.rmSync(root, { recursive: true, force: true });
});

describe.skipIf(process.platform === 'win32')('GeoCode: the gh CLI login', () => {
  it('is offered on the GitHub card without running gh or sending its token', async () => {
    const status = await accounts.status({ instance: 'github.com' });
    expect(status.cli).toMatchObject({ available: true, disabled: true, active: false });
    expect(ran()).toEqual([]);
    expect(requests).toEqual([]);
  });

  it('is read once the user enables it on the card', async () => {
    await accounts.setCliDisabled({ instance: 'github.com', disabled: false });
    await accounts.status({ instance: 'github.com' });
    expect(ran().some((args) => args.startsWith('auth token'))).toBe(true);
    expect(requests).toContain('gh-token');
  });
});
