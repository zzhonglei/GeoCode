import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';

import { createDevTunnelRuntime } from '../lib/dev-tunnel/runtime.js';

// Guards against the dev tunnel taking WebSocket upgrades: it connects a caller to a dev server on this machine, for
// phones, relays and remote hosts, and as an upgrade it is never seen by the closed routes.
describe('GeoCode: no dev tunnel', () => {
  it('leaves the server without an upgrade handler', () => {
    const server = new EventEmitter();
    createDevTunnelRuntime({
      server,
      discoverDevServers: async () => ({ ok: true, servers: [{ port: 5173 }] }),
      uiAuthController: null,
      isRequestOriginAllowed: async () => true,
      rejectWebSocketUpgrade: () => {},
      logger: { warn: () => {} },
    });
    expect(server.listenerCount('upgrade')).toBe(0);
  });
});
