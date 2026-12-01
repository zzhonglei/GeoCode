import type { Application } from '../lib/shared/http-contracts.js';

export const createInertRelayService = () => ({
  registerRoutes: (_app: Application) => {},
  startIfEnabled: async () => {},
  reconcile: async () => {},
  stop: () => {},
  getStatus: async () => ({ enabled: false, state: 'disabled', serverId: null, connectedClients: 0, relayUrl: null, relayUrlLocked: false }),
  getServerId: async () => null,
  getPairingCandidate: async () => null,
  ensureEnabledForPairing: async () => null,
});
