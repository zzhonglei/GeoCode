import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { resolveAgentToolAction } from '../lib/openchamber-control/actions.js';
import { registerMarkdownImageGrantRoutes } from '../lib/markdown-image-grants/routes.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');

// The tools themselves are checked in given-to-kernel.test.js: here, the server's own code that knows them by name.
describe('GeoCode: agent tools', () => {
  it('resolves a bare action through the name of the tool that asked', () => {
    // `delete` belongs to both the schedule and the memory actions, so only the tool's name settles it.
    expect(resolveAgentToolAction('delete', 'geocode_memory')).toEqual({ action: 'memory.delete' });
    expect(resolveAgentToolAction('delete', 'geocode_schedule')).toEqual({ action: 'schedule.delete' });
    expect(resolveAgentToolAction('delete', 'openchamber_memory').action).toBeUndefined();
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
