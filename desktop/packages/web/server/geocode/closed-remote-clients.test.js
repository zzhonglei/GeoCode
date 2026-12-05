import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { issueDesktopLocalClientToken } from '../lib/client-auth/desktop-local-token.js';
import { createRemoteClientAuthRuntime } from '../lib/client-auth/remote-clients.js';

const directories = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => fs.rm(directory, { recursive: true, force: true })));
});

const runtimeIn = async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'geocode-remote-clients-'));
  directories.push(directory);
  return createRemoteClientAuthRuntime({ fsPromises: fs, path, crypto, storePath: path.join(directory, 'remote-clients.json') });
};

const fromThisComputer = { headers: {}, socket: { remoteAddress: '127.0.0.1' } };

// Guards against a remote client getting in with a token recorded in remote-clients.json, as an older build wrote it:
// GeoCode supports no remote clients, and the routes that issue them are closed.
describe('GeoCode: no remote clients', () => {
  it('refuses a recorded client token, and lets the window in with its own', async () => {
    const runtime = await runtimeIn();
    const recorded = await runtime.createClient({ label: 'Phone' });
    expect(await runtime.authenticateBearerToken(recorded.token, fromThisComputer)).toBeNull();
    const window = issueDesktopLocalClientToken();
    expect((await runtime.authenticateBearerToken(window, fromThisComputer))?.clientId).toBe('desktop-local');
  });
});
