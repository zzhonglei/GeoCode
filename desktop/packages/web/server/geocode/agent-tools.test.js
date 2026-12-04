import { afterAll, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createAgentToolRuntime } from '../lib/agent-tool/runtime.js';
import { resolveAgentToolAction } from '../lib/openchamber-control/actions.js';
import { registerMarkdownImageGrantRoutes } from '../lib/markdown-image-grants/routes.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');

// Guards against the tool names drifting apart: the plugin registers them, the control service resolves
// actions by them, and the interface matches them by name to render calls and list permission rules.
const TOOLS = ['geocode', 'geocode_schedule', 'geocode_web', 'geocode_memory', 'geocode_knowledge', 'geocode_notify', 'geocode_render', 'geocode_image', 'geocode_usage'];
const packages = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const instanceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'geocode-agent-tools-'));

afterAll(() => fs.rmSync(instanceDir, { recursive: true, force: true }));

const pluginSource = async () => {
  const runtime = createAgentToolRuntime({ crypto, fsPromises: fs.promises, path, instanceDir, getActivePort: () => 1 });
  const directory = await runtime.materializePlugin({ includeControl: true, includeSchedule: true, includeWeb: true, includeMemory: true, includeKnowledge: true, includeNotify: true, includeUsage: true, includeRender: true, includeImage: true });
  return fs.readFileSync(path.join(directory, 'index.js'), 'utf8');
};

describe('GeoCode: agent tools', () => {
  // Guards against an upstream merge sending the agent back to the browser panel for websites: it cannot download, and
  // the agent then turned to curl or the user's own browser instead of GeoCode's browser (Playwright MCP).
  it('keeps the browser panel to the pages the agent builds, and sends it elsewhere for websites', async () => {
    const source = await pluginSource();
    const entry = source.slice(source.indexOf('name: "geocode_web"'));
    const description = JSON.parse(/description: ("(?:[^"\\]|\\.)*"),/.exec(entry)[1]);
    expect(description).toContain('for developing, debugging and testing web pages and web maps you build');
    expect(description).toContain('Do not use it to visit other websites');
    expect(description).toContain('use the playwright tools in Code Mode');
  });

  // Guards against the plugin hooking a lead's sleep summary or upstream's Plan-save note into every session: leads are
  // closed, and GeoCode's own Plan instructions say where a plan goes.
  it('hooks no lead compaction and no Plan-save note into a session', async () => {
    const source = await pluginSource();
    expect(source).not.toContain('/lead-compaction');
    expect(source).not.toMatch(/hook\(name, notePlanSaves\)/);
  });

  it('registers the tools under GeoCode names', async () => {
    const source = await pluginSource();
    expect([...source.matchAll(/tools\.add\(\{\s*name: "([^"]+)"/g)].map((match) => match[1])).toEqual(TOOLS);
  });

  it('resolves a bare action through the name of the tool that asked', () => {
    // `delete` belongs to both the schedule and the memory actions, so only the tool's name settles it.
    expect(resolveAgentToolAction('delete', 'geocode_memory')).toEqual({ action: 'memory.delete' });
    expect(resolveAgentToolAction('delete', 'geocode_schedule')).toEqual({ action: 'schedule.delete' });
    expect(resolveAgentToolAction('delete', 'openchamber_memory').action).toBeUndefined();
  });

  it('is matched under the same names by the interface', () => {
    for (const file of [
      'ui/src/components/sections/agents/agentPermissionModel.ts',
      'ui/src/components/chat/message/parts/ToolPart.tsx',
      'ui/src/components/chat/message/parts/toolPresentation.tsx',
      'ui/src/lib/toolHelpers.ts',
      'ui/src/lib/opencode/tools.ts',
      'ui/src/hooks/useAssistantStatus.ts',
    ]) {
      const source = fs.readFileSync(path.join(packages, file), 'utf8');
      // ToolPart tells the tools apart through tools.ts's isOpenChamberTool, so it names none of them itself.
      if (!file.endsWith('ToolPart.tsx')) {
        for (const tool of TOOLS) expect(source, `${file} names ${tool}`).toMatch(new RegExp(`(?:['"]${tool}['"]|\\b${tool}:)`));
      }
      // Upstream's comments still name the tools as upstream does; a name in the code is what would break.
      expect(source, file).not.toMatch(/['"]openchamber_(?:schedule|web|memory|knowledge|notify|usage|render|image)['"]|\bopenchamber_(?:schedule|web|memory|knowledge|notify|usage|render|image):/);
    }
  });

  // The server lets the chat read a file only when a call of these tools in the message made it.
  it('lets the chat show what the render and image tools made, under their names in GeoCode', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'geocode-image-grants-'));
    const files = Object.fromEntries(['page', 'made', 'upstreamPage', 'upstreamMade'].map((name) => [name, path.join(directory, `${name}.png`)]));
    try {
      for (const file of Object.values(files)) fs.writeFileSync(file, PNG);
      const made = (file) => [{ type: 'text', text: JSON.stringify({ schemaVersion: 1, ok: true, action: 'image.generate', data: { images: [{ path: file }] } }) }];
      const message = {
        id: 'msg_1',
        type: 'assistant',
        content: [
          { type: 'tool', name: 'geocode_render', id: 'call_1', state: { status: 'completed', input: { html: `<img src="${files.page}">` } } },
          { type: 'tool', name: 'geocode_image', id: 'call_2', state: { status: 'completed', input: {}, content: made(files.made) } },
          { type: 'tool', name: 'openchamber_render', id: 'call_3', state: { status: 'completed', input: { html: `<img src="${files.upstreamPage}">` } } },
          { type: 'tool', name: 'openchamber_image', id: 'call_4', state: { status: 'completed', input: {}, content: made(files.upstreamMade) } },
        ],
      };
      vi.stubGlobal('fetch', async () => Response.json(message));
      const app = express();
      registerMarkdownImageGrantRoutes(app, {
        fsPromises: fs.promises,
        path,
        os,
        crypto,
        validateDirectoryPath: async (candidate) => (candidate === directory ? { ok: true, directory } : { ok: false, error: 'Invalid directory' }),
        buildOpenCodeUrl: (route) => `http://kernel.test${route}`,
        getOpenCodeAuthHeaders: () => ({}),
      });
      const sources = Object.values(files);
      const response = await request(app)
        .post('/api/openchamber/sessions/ses_1/markdown-image-grants')
        .send({ directory, messageId: 'msg_1', sources })
        .expect(200);
      expect(response.body.results.map((result) => result.status)).toEqual(['ready', 'ready', 'error', 'error']);
    } finally {
      vi.unstubAllGlobals();
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
});
