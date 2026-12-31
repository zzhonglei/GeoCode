import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { createInitialUIState } from '@openchamber/ui/stores/ui/initialState';
import { createAgentToolRuntime } from '../lib/agent-tool/runtime.js';
import { createManagedConfigRuntime } from '../lib/opencode/managed-config-file.js';
import { RENDER_PAGE_GUIDANCE } from '../lib/session-knowledge/runtime.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'geocode-given-to-kernel-'));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

/** What the kernel is given under these settings: the config the shell writes, and what its plugins add to a session. */
const given = async (name, settings) => {
  const instanceDir = path.join(root, name);
  const runtime = createManagedConfigRuntime({
    fsPromises: fs.promises,
    path,
    instanceDir,
    env: {},
    agentToolRuntime: createAgentToolRuntime({ crypto, fsPromises: fs.promises, path, instanceDir, getActivePort: () => 1 }),
    readSettings: async () => settings,
  });
  await runtime.refreshManagedConfigFile();
  const config = JSON.parse(fs.readFileSync(path.join(instanceDir, 'geocode.managed.json'), 'utf8'));
  const [tools, namespaces, prompts, hooks, plugins] = [[], [], [], [], []];
  const context = {
    tool: { transform: async (edit) => edit({ add: (tool) => tools.push(tool), namespace: (space) => namespaces.push(space), remove: () => {} }) },
    agent: { transform: async (edit) => edit({ get: () => ({}), update: (_id, change) => { const agent = {}; change(agent); prompts.push(agent.system); } }) },
    session: { hook: async (hook) => hooks.push(hook) },
  };
  for (const directory of config.plugins.filter((entry) => !entry.startsWith('-'))) {
    const { default: plugin } = await import(pathToFileURL(path.join(directory, 'index.js')).href);
    plugins.push(plugin.id);
    await plugin.setup(context);
  }
  return { config, tools, namespaces, prompts, hooks, plugins };
};

describe('GeoCode: what the shell gives the kernel', () => {
  const everyTool = ['Control', 'Schedule', 'Web', 'Memory', 'Knowledge', 'Notify', 'Render', 'Image', 'Secret', 'Usage', 'Terminal', 'Actions', 'Workflow'];
  let all;
  beforeAll(async () => {
    all = await given('all', Object.fromEntries(everyTool.map((tool) => [`agent${tool}ToolEnabled`, true])));
  });

  // Guards against a closed tool reaching the agent, whatever settings.json says, or an open one under upstream's name,
  // by which neither the shell's control service nor the interface knows it.
  it('is the open tools alone, under their names in GeoCode', () => {
    expect(all.tools.map((tool) => tool.name).sort()).toEqual([
      'geocode', 'geocode_image', 'geocode_knowledge', 'geocode_memory', 'geocode_notify', 'geocode_render', 'geocode_usage', 'geocode_web',
    ]);
    expect(all.plugins.sort()).toEqual(['geocode-agent-tool', 'geocode-session-title']);
  });

  // Guards against text upstream adds to a tool telling the model of OpenChamber or OpenCode.
  it('names neither upstream in what the model reads of the tools', () => {
    expect(all.prompts).toHaveLength(1);
    const told = [...all.tools, ...all.namespaces, ...all.prompts].map((each) => JSON.stringify(each)).join('\n').replaceAll(JSON.stringify(os.tmpdir()).slice(1, -1), '');
    expect([...told.matchAll(/.{0,60}(?:openchamber|opencode).{0,40}/gi)].map(([found]) => found)).toEqual([]);
  });

  // Guards against the render tool taking upstream's own UI language, which GeoCode's guidance does not teach, or
  // sharing a page through OpenChamber's relay.
  it('lets a page be drawn from HTML alone', () => {
    const render = all.tools.find((tool) => tool.name === 'geocode_render');
    expect(Object.keys(render.input.properties.parameters.properties).sort()).toEqual(['answerLater', 'awaitAnswer', 'html', 'title']);
    expect(`${RENDER_PAGE_GUIDANCE}${render.description}${JSON.stringify(render.input)}`).not.toMatch(/openui|UI block/i);
  });

  // Guards against a hook on what every session tells the model: upstream's note on where a plan is saved, which
  // contradicts GeoCode's Plan mode, and a lead's summary.
  it('follows the prompts of a session and names it, and changes nothing else in it', () => {
    expect(all.hooks.sort()).toEqual(['prompt', 'title']);
  });

  // The kernel's own scheduling, which upstream leaves on where no tool of the shell stands in for it, and the command
  // and skill for writing an extension, which the app cannot run.
  it('holds no scheduling and no extension authoring, even with every tool off', async () => {
    const { config } = await given('none', Object.fromEntries(everyTool.map((tool) => [`agent${tool}ToolEnabled`, false])));
    for (const { plugins, commands, skills } of [config, all.config]) {
      expect(plugins).toEqual(expect.arrayContaining(['-opencode.tool.automation', '-opencode.tools.mcp-events']));
      expect({ commands, skills }).toEqual({ commands: {}, skills: [] });
    }
  });

  // Guards against the kernel giving a plugin another name, under which it is no longer turned off.
  it('turns off plugins the kernel has', () => {
    const known = fs.readFileSync(new URL('../../../../../kernel/packages/server/test/geocode/plugins.txt', import.meta.url), 'utf8').split(/\r?\n/);
    const off = all.config.plugins.filter((entry) => entry.startsWith('-')).map((entry) => entry.slice(1));
    expect(off.filter((id) => !known.includes(id))).toEqual([]);
  });

  // Guards against a merge turning memory off again for whoever never touched its switch, in the shell or on the page.
  it('includes memory unless the user turned it off', async () => {
    expect((await given('untouched', {})).tools.map((tool) => tool.name)).toContain('geocode_memory');
    expect(createInitialUIState().agentMemoryToolEnabled).toBe(true);
  });
});
