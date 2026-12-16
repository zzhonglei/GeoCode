import { afterAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createInitialUIState } from '@openchamber/ui/stores/ui/initialState';
import { createManagedConfigRuntime } from '../lib/opencode/managed-config-file.js';

const instanceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'geocode-agent-tool-config-'));

afterAll(() => fs.rmSync(instanceDir, { recursive: true, force: true }));

const toolsGiven = async (settings) => {
  const asked = [];
  const runtime = createManagedConfigRuntime({
    fsPromises: fs.promises,
    path,
    instanceDir,
    env: {},
    agentToolRuntime: {
      materializePlugin: async (options) => {
        asked.push(options);
        return path.join(instanceDir, 'agent-tool');
      },
      createChildEnv: () => ({}),
    },
    readSettings: async () => settings,
  });
  await runtime.refreshManagedConfigFile();
  return asked;
};

// Guards against a merge turning memory's switch back to off.
describe('GeoCode: agent memory', () => {
  it('gives the kernel the memory tool while the setting was never touched', async () => {
    expect(await toolsGiven({})).toEqual([expect.objectContaining({ includeMemory: true })]);
  });

  it('defaults the setting to on in the interface', () => {
    expect(createInitialUIState().agentMemoryToolEnabled).toBe(true);
  });
});

// Guards against a merge giving an agent the secret, workflow, terminal, project actions or schedule tool again.
describe('GeoCode: closed agent tools', () => {
  it('gives the kernel neither the secret, the workflow, the terminal, the project actions nor the schedule tool, even when settings.json turns them on', async () => {
    expect(await toolsGiven({ agentSecretToolEnabled: true, agentWorkflowToolEnabled: true, agentTerminalToolEnabled: true, agentActionsToolEnabled: true, agentScheduleToolEnabled: true }))
      .toEqual([expect.objectContaining({ includeSecret: false, includeWorkflow: false, includeTerminal: false, includeActions: false, includeSchedule: false })]);
  });

  // Upstream turns the kernel's scheduling tools and /automation off only while a shell tool stands in for them, and
  // never the MCP event list, which only feeds their triggers.
  it('turns off the kernel\'s scheduling tools and the MCP event list also when the control tool is off', async () => {
    await toolsGiven({ agentControlToolEnabled: false });
    const config = fs.readFileSync(path.join(instanceDir, 'geocode.managed.json'), 'utf8');
    expect(config).toContain('"-opencode.tool.automation"');
    expect(config).toContain('"-opencode.tools.mcp-events"');
  });
});

// Guards against the kernel being given /new-extension and its skill, which write an extension the app cannot run.
describe('GeoCode: extension authoring', () => {
  it('gives the kernel no command or skill for writing an extension, and writes none', async () => {
    await toolsGiven({});
    const config = fs.readFileSync(path.join(instanceDir, 'geocode.managed.json'), 'utf8');
    expect(config).not.toMatch(/new-extension|openchamber-extensions/);
    expect(fs.existsSync(path.join(instanceDir, 'skills', 'openchamber-extensions'))).toBe(false);
  });
});
