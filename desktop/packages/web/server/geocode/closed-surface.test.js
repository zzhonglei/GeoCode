import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';

import { CLOSED_PATHS, CLOSED_PATTERNS, CLOSED_ROUTES, closedSurface } from './closed-surface.js';

// Guards against a closed endpoint staying reachable through a path variant
// that Express still routes to the upstream handler.
describe('GeoCode: closedSurface', () => {
  let server;
  let baseUrl;

  beforeAll(async () => {
    const app = express();
    app.use(closedSurface);
    for (const route of ['/api/openchamber/update-check', '/api/push/subscribe', '/connect', '/api/client-auth/clients', '/api/push/visibility', '/api/plugin', '/api/plugin/check', '/api/magic-prompts/:id', '/api/config/snippets/expand', '/api/openchamber/spaces/switch', '/api/spaces/:id/session', '/api/config/skills/catalog/source', '/api/config/skills/:name', '/api/config/skills/:name/files/*filePath', '/api/projects/:projectId/config', '/api/projects/:projectId/config/shared', '/api/experimental/session/:sessionId/terminal', '/api/guest-files/:grant/*filePath']) {
      app.all(route, (_req, res) => res.status(200).send('upstream'));
    }
    // What Express does not serve goes on to the kernel.
    app.use((_req, res) => res.status(200).send('kernel'));
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  const statusOf = async (path, method = 'GET') => (await fetch(`${baseUrl}${path}`, { method })).status;

  it('refuses closed endpoints in any case and with a trailing slash', async () => {
    for (const path of ['/api/openchamber/update-check', '/API/OpenChamber/Update-Check', '/api/push/subscribe/', '/api/experimental/push/device/d1', '/api/experimental/machine/link', '/api/push/delivery', '/api/stt/transcribe', '/CONNECT', '/API/Client-Auth/Clients', '/API/Plugin/Check', '/API/Magic-Prompts/git.commit.generate.visible', '/API/Config/Snippets/Expand', '/API/OpenChamber/Spaces/Switch', '/API/Spaces/space-1/session', '/API/Config/Skills/Catalog/Source/', '/API/Guest-Files/grant_1/index.html']) {
      expect(await statusOf(path)).toBe(404);
    }
  });

  it('leaves the endpoints the app still uses to upstream', async () => {
    expect(await statusOf('/api/push/visibility')).toBe(200);
    expect(await statusOf('/api/plugin')).toBe(200);
  });

  // Guards against a closed kernel route reached through a form only the kernel's router reads as that route.
  it('refuses closed kernel routes cut at a semicolon, percent-encoded or with doubled slashes', async () => {
    for (const [path, method] of [['/api/pair;x', 'GET'], ['/api//pair', 'GET'], ['/api/plugin/update;x', 'POST'], ['/api/pty/pty_1/connect%2Dtoken', 'POST'], ['/api/experimental/session//ses_1/terminal', 'POST'], ['/api/experimental/session/ses_1/terminal;x', 'POST']]) {
      expect(await statusOf(path, method)).toBe(404);
    }
    expect(await statusOf('/api/plugin;x')).toBe(200);
  });

  // Guards against a closed route reached through `.` or `..`, which the proxy resolves after this check. fetch would
  // resolve them before sending, so the path goes out as written.
  it('refuses paths with dot segments, not names with dots in them', async () => {
    const rawStatusOf = (path) => new Promise((resolve, reject) => {
      http.request(`${baseUrl}/`, { path }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject).end();
    });
    for (const path of ['/api/x/../pair', '/api/x/%2E%2E/experimental/push', '/api/./pair']) {
      expect(await rawStatusOf(path)).toBe(404);
    }
    expect(await rawStatusOf('/api/config/skills/geo.v2')).toBe(200);
  });

  it('refuses the skill catalog read and the scan and install posts, not a skill of those names', async () => {
    for (const [path, method] of [['/api/config/skills/catalog', 'GET'], ['/API/Config/Skills/Catalog/', 'HEAD'], ['/api/config/skills/scan', 'POST'], ['/API/Config/Skills/Install/', 'POST']]) {
      expect(await statusOf(path, method)).toBe(404);
    }
    for (const [path, method] of [['/api/config/skills/scan', 'GET'], ['/API/Config/Skills/Install', 'PATCH'], ['/api/config/skills/scan', 'DELETE'], ['/api/config/skills/install/files/notes.md', 'PUT'], ['/api/config/skills/catalog', 'POST'], ['/api/config/skills/catalog', 'DELETE'], ['/api/config/skills/catalog/files/notes.md', 'GET'], ['/api/config/skills/geo', 'POST']]) {
      expect(await statusOf(path, method)).toBe(200);
    }
  });

  it('refuses writing the team-shared project setup, not the personal one', async () => {
    for (const path of ['/api/projects/path_L3JlcG8/config/shared', '/API/Projects/path_L3JlcG8/Config/Shared/']) {
      expect(await statusOf(path, 'PUT')).toBe(404);
    }
    expect(await statusOf('/api/projects/path_L3JlcG8/config', 'PUT')).toBe(200);
    expect(await statusOf('/api/projects/path_L3JlcG8/config/shared', 'GET')).toBe(200);
  });

  // Guards against a browser on another machine finishing an MCP sign-in through the shell, by a route that skips the
  // token check, or against closing the kernel's own sign-in start with it, which every MCP sign-in goes through.
  it('refuses the MCP sign-in callback and the release notes, not the start of a sign-in', async () => {
    for (const path of ['/api/mcp/oauth/github/callback', '/API/MCP/OAuth/github/callback/', '/api/openchamber/release-notes']) {
      expect(await statusOf(path)).toBe(404);
    }
    expect(await statusOf('/api/integration/mcp-github/connect/oauth', 'POST')).toBe(200);
  });

  // The route is the kernel's: taken from its API description, so a move upstream fails here rather than reopening it.
  it('refuses creating a persistent terminal, not listing them', async () => {
    const api = JSON.parse(fs.readFileSync(new URL('../../../../../kernel/packages/protocol/openapi.json', import.meta.url), 'utf8'));
    const [route] = Object.entries(api.paths)
      .filter(([, operations]) => operations.post?.operationId === 'experimental.persistentPty.create')
      .map(([template]) => template.replace('{sessionID}', 'ses_1'));
    expect(await statusOf(route, 'POST')).toBe(404);
    expect(await statusOf(`${route.toUpperCase()}/`, 'POST')).toBe(404);
    expect(await statusOf(route, 'GET')).toBe(200);
  });
});

// Guards against upstream renaming or moving a closed endpoint, which reopens it under its new path with nothing failing,
// however often a comment still names the old one.
describe('GeoCode: the closed endpoints', () => {
  const served = (source) => [
    ...[...source.matchAll(/\.(?:get|post|put|patch|delete|all|use)\(\s*(['"`])(\/[^'"`]*)\1/g)].map((match) => match[2]),
    ...[...source.matchAll(/const [A-Z_]+ = '(\/[^']*)'/g)].map((match) => match[1]),
  ];
  const server = new URL('..', import.meta.url);
  const shell = fs.readdirSync(server, { recursive: true })
    .filter((file) => /\.[jt]s$/.test(file) && !/\.(test|d)\.[jt]s$/.test(file) && !file.startsWith('geocode'))
    .flatMap((file) => served(fs.readFileSync(new URL(file, server), 'utf8')));
  const kernel = Object.keys(JSON.parse(fs.readFileSync(new URL('../../../../../kernel/packages/protocol/openapi.json', import.meta.url), 'utf8')).paths);
  const routes = [...shell, ...kernel].map((route) => route.toLowerCase());

  it('each name a route the shell server or the kernel serves', () => {
    const unknown = [
      ...CLOSED_PATHS.filter((closed) => !routes.some((route) => route === closed || route.startsWith(`${closed}/`))),
      ...CLOSED_ROUTES.map(([, closed]) => closed).filter((closed) => !routes.includes(closed)),
      ...CLOSED_PATTERNS.map(([, pattern]) => pattern).filter((pattern) => !routes.some((route) => pattern.test(route))),
    ];
    expect(unknown).toEqual([]);
  });
});
