import { afterAll, describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createAgentToolRuntime } from '../lib/agent-tool/runtime.js';
import { buildKnowledgeEntries, KNOWLEDGE_ENTRY_KEYS, RENDER_PAGE_GUIDANCE } from '../lib/session-knowledge/runtime.js';
import { UI_BLOCKS_GUIDANCE } from '../lib/session-knowledge/ui-blocks-guidance.js';

const instanceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'geocode-ui-blocks-'));
afterAll(() => fs.rmSync(instanceDir, { recursive: true, force: true }));

/** The render tool as the plugin hands it to the agent: its description and its parameters' schemas. */
const renderTool = async () => {
  const runtime = createAgentToolRuntime({ crypto, fsPromises: fs.promises, path, instanceDir, getActivePort: () => 1 });
  const source = fs.readFileSync(path.join(await runtime.materializePlugin({ includeRender: true }), 'index.js'), 'utf8');
  const entry = source.slice(source.indexOf('name: "geocode_render"'));
  const description = JSON.parse(/description: ("(?:[^"\\]|\\.)*"),/.exec(entry)[1]);
  const parameters = JSON.parse(/parameters: \{ type: "object", properties: (\{.*?\}), additionalProperties: false/.exec(entry)[1]);
  return { description, parameters };
};

describe('GeoCode: the UI block guidance', () => {
  // Guards against a reply's tables and charts going unknown to the agent once the user turns the render tool off:
  // upstream tells the two together, under the render tool's switch.
  it('stays when the render tool is turned off', () => {
    const guidance = buildKnowledgeEntries({ notes: '', plans: '', memory: { global: [], project: [] }, rendering: false })[KNOWLEDGE_ENTRY_KEYS.guidance];
    expect(guidance).toContain(UI_BLOCKS_GUIDANCE);
    expect(guidance).not.toContain(RENDER_PAGE_GUIDANCE);
  });
});

describe('GeoCode: the render tool', () => {
  // Guards against an upstream merge bringing back the ui form, which the guidance no longer teaches: an agent would
  // write forms that do not draw.
  it('takes no ui', async () => {
    expect(Object.keys((await renderTool()).parameters).sort()).toEqual(['awaitAnswer', 'html', 'title']);
  });

  // Guards against an upstream merge pointing the render tool's text at UI blocks again: told together, models
  // reached for the tool to draw a block.
  it('names no UI blocks', async () => {
    const { description, parameters } = await renderTool();
    for (const text of [RENDER_PAGE_GUIDANCE, description, ...Object.values(parameters).map((parameter) => parameter.description)]) {
      expect(text).not.toMatch(/openui|UI block/i);
    }
  });
});
