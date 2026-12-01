import fsPromises from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createHiddenSessionRegistry } from '../lib/opencode/hidden-sessions.js';
import { createAgentMemoryRuntime } from '../lib/agent-memory/runtime.js';
import { createMemoryDreaming } from '../lib/agent-memory/dreaming.js';

const PROJECT_DIR = '/work/maps';
const PROJECT = { scope: 'project', projectId: 'path_maps' };

let rootDir;
let memory;
beforeEach(async () => {
  rootDir = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'geocode-dreaming-'));
  let id = 0;
  memory = createAgentMemoryRuntime({ fsPromises, path, userConfigRoot: path.join(rootDir, 'config'), projectsDirPath: path.join(rootDir, 'config', 'projects'), createId: () => `mem-${++id}` });
  for (const word of ['amber', 'basalt', 'cobalt', 'dune', 'ember', 'fjord', 'granite', 'harbor', 'indigo', 'jasper', 'kelp', 'lagoon']) {
    await memory.create(PROJECT, { title: `About ${word}`, body: `${word} ${word}stone ${word}field` });
  }
});
afterEach(() => fsPromises.rm(rootDir, { recursive: true, force: true }));

/** A stand-in kernel that records the requests of a pass, as upstream's dreaming tests stand one in. */
const kernel = () => {
  const calls = [];
  let looks = 0;
  const fetchImpl = async (url, init = {}) => {
    const { pathname } = new URL(url);
    const method = init.method ?? 'GET';
    calls.push({ method, pathname, body: init.body ? JSON.parse(init.body) : null });
    const json = (value) => new Response(JSON.stringify(value), { status: 200 });
    // The pass's session reads as running for one look after its prompt, then as finished.
    if (pathname === '/api/session/active') {
      const prompted = calls.some((call) => call.pathname.endsWith('/prompt'));
      looks += prompted ? 1 : 0;
      return json({ data: prompted && looks === 1 ? { ses_dream: { type: 'running' } } : {} });
    }
    if (method === 'GET' && pathname === '/api/session') return json({ data: [] });
    if (method === 'POST' && pathname === '/api/session') return json({ data: { id: 'ses_dream' } });
    if (pathname.endsWith('/message')) return json({ data: [{ type: 'assistant', content: [{ type: 'text', text: 'Done.' }] }] });
    return json({ data: {} });
  };
  return { calls, fetchImpl };
};

// Guards against background tidying never running in GeoCode, or running without the tool it tidies with: the memory
// tool is on unless the user turns it off, and it is geocode_memory, not upstream's openchamber_memory.
describe('GeoCode: memory tidying', () => {
  it('runs with the memory tool on by default, and may use it', async () => {
    const { calls, fetchImpl } = kernel();
    await createMemoryDreaming({
      agentMemoryRuntime: memory,
      readSettings: async () => ({ agentMemoryDreamingEnabled: true, projects: [{ id: 'maps', path: PROJECT_DIR }] }),
      resolveProjectId: async () => PROJECT.projectId,
      measureIndex: () => ({ budget: 8000, used: 100, omitted: 0 }),
      hiddenSessions: createHiddenSessionRegistry(),
      buildOpenCodeUrl: (pathname) => `http://kernel.test${pathname}`,
      getOpenCodeAuthHeaders: () => ({}),
      resolveSessionDefaults: () => ({ providerID: 'zai', modelID: 'glm', variant: null }),
      fetchImpl,
      pollIntervalMs: 1,
      log: () => {},
    }).check();
    const session = calls.find((call) => call.method === 'POST' && call.pathname === '/api/session');
    expect(session?.body.permissions).toContainEqual({ action: 'geocode_*', resource: '*', effect: 'allow' });
    const prompt = calls.find((call) => call.pathname.endsWith('/prompt'));
    expect(JSON.stringify(prompt?.body)).toContain('only through the geocode_memory tool');
  });
});
