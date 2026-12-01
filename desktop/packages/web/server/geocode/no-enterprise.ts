import type { EnterprisePolicy } from '../lib/enterprise-mode.js';

// With nothing pinned, env-runtime.ts runs the bundled kernel.
export const noEnterprisePolicy = (): EnterprisePolicy => ({
  enterpriseMode: false,
  source: null,
  organization: null,
  policyError: null,
  relayUrl: null,
  jev: null,
  allowNetworkAccess: false,
  allowedExtensions: [],
  allowLocalExtensions: false,
  opencodeBinary: null,
  hideBuiltinSkillCatalogs: false,
});
