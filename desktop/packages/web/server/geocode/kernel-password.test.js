import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { createOpenCodeAuthStateRuntime } from '../lib/opencode/auth-state-runtime.js';

describe('GeoCode: the kernel password', () => {
  // Guards against the shell's children, the terminal and the agent's commands among them, inheriting the password.
  it('stays out of the shell environment and still authorizes its requests to the kernel', async () => {
    let password = null;
    const env = {};
    const runtime = createOpenCodeAuthStateRuntime({
      crypto,
      process: { env },
      getAuthPassword: () => password,
      setAuthPassword: (value) => { password = value; },
      getAuthSource: () => null,
      setAuthSource: () => {},
      getUserProvidedPassword: () => null,
      syncToHmrState: () => {},
    });
    const generated = await runtime.ensureLocalOpenCodeServerPassword();
    expect(generated).toBeTruthy();
    expect(env).not.toHaveProperty('OPENCODE_SERVER_PASSWORD');
    expect(runtime.getOpenCodeAuthHeaders()).toEqual({ Authorization: `Basic ${Buffer.from(`opencode:${generated}`).toString('base64')}` });
  });
});
