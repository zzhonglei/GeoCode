import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { CLOSED_PATHS, CLOSED_PATTERNS, CLOSED_ROUTES } from './closed-surface.js';

// The shell server as the app starts it, before a kernel that answers anything. What upstream adds to it is open
// to whoever reaches it until GeoCode decides otherwise, and nothing fails when it does: these tests ask the server
// itself for its routes, so that an addition is decided on instead of found out later.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'geocode-shell-server-'));
let kernel;
let server;
let base;
let port;
let token;
let recorded;

beforeAll(async () => {
  kernel = http.createServer((_req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end('{}');
  });
  await new Promise((resolve) => kernel.listen(0, '127.0.0.1', resolve));
  const dataDir = path.join(root, 'data');
  const interfaceDir = path.join(root, 'interface');
  for (const directory of [dataDir, interfaceDir]) fs.mkdirSync(directory);
  fs.writeFileSync(path.join(interfaceDir, 'index.html'), '<!doctype html>');
  Object.assign(process.env, {
    OPENCODE_SKIP_START: 'true',
    OPENCODE_HOST: `http://127.0.0.1:${kernel.address().port}`,
    OPENCHAMBER_DATA_DIR: dataDir,
    OPENCHAMBER_DIST_DIR: interfaceDir,
    OPENCHAMBER_RELAY_HOST: 'off',
  });
  const { createRemoteClientAuthRuntime } = await import('../lib/client-auth/remote-clients.js');
  const clients = createRemoteClientAuthRuntime({ fsPromises: fs.promises, path, crypto, storePath: path.join(dataDir, 'remote-clients.json') });
  recorded = (await clients.createClient({ label: 'Phone' })).token;
  const { issueDesktopLocalClientToken } = await import('../lib/client-auth/desktop-local-token.js');
  token = issueDesktopLocalClientToken();
  const { startWebUiServer } = await import('../index.js');
  // As electron/main.mjs starts it: the desktop's configuration is what the realtime proxy is installed for.
  server = await startWebUiServer({
    port: 0,
    host: '127.0.0.1',
    uiPassword: 'password',
    attachSignals: false,
    exitOnShutdown: false,
    apiOnly: false,
    getDesktopRuntimeConfig: () => ({ apiBaseUrl: '', requestHeaders: {} }),
  });
  port = server.getPort();
  base = `http://127.0.0.1:${port}`;
}, 60000);

afterAll(async () => {
  await server?.stop({ exitProcess: false });
  await new Promise((resolve) => kernel.close(resolve));
  fs.rmSync(root, { recursive: true, force: true });
});

const PARAMETER = /^[:*{]/;
/** The server's routes, but for those given as a pattern, and the methods a browser cannot send. */
const routes = () => server.expressApp.router.stack
  .flatMap(({ route }) => (route ? [route.path].flat().flatMap((each) => Object.keys(route.methods).map((method) => [method === '_all' ? 'GET' : method.toUpperCase(), each])) : []))
  .filter(([method, route]) => !(route instanceof RegExp) && !['CONNECT', 'TRACE'].includes(method));
const kernelRoutes = () => Object.entries(JSON.parse(fs.readFileSync(new URL('../../../../../kernel/packages/protocol/openapi.json', import.meta.url), 'utf8')).paths)
  .flatMap(([route, methods]) => Object.keys(methods).filter((method) => /^(?:get|put|post|patch|delete)$/.test(method)).map((method) => [method.toUpperCase(), route]));
const kernelPaths = () => kernelRoutes().map(([, route]) => route);
const segments = (route) => route.split('/').filter(Boolean);
/** One of the shell's 700 routes by its first three segments: fewer would hide more beneath an open one, more would list nearly all. */
const prefixOf = (route) => `/${segments(route).slice(0, 3).map((segment) => (PARAMETER.test(segment) ? ':' : segment)).join('/')}`;
const filled = (route) => `/${segments(route).map((segment) => (PARAMETER.test(segment) ? 'x' : segment)).join('/')}`;

const ask = (route, { method = 'GET', authorization } = {}) =>
  fetch(`${base}${route}`, { method, redirect: 'manual', headers: authorization ? { Authorization: `Bearer ${authorization}` } : {} });
const saysClosed = async (response) => response.status === 404 && (await response.text()).includes('Not available in this app');
/** Asked without a token, which an open route refuses with 401: with one, each route asked would run. */
const isClosed = async (route, method = 'GET') => saysClosed(await ask(route, { method }));
/** Sent as written: fetch resolves `.` and `..` before sending, and sets the host itself. */
const statusOf = (route, headers = {}) => new Promise((resolve, reject) => {
  const request = http.request({ host: '127.0.0.1', port, path: route, headers }, (response) => {
    response.resume();
    resolve(response.statusCode);
  });
  request.on('upgrade', (_response, socket) => {
    socket.destroy();
    resolve(101);
  });
  request.on('error', reject);
  request.setTimeout(2000, () => request.destroy(new Error(`no answer from ${route}`)));
  request.end();
});

describe('GeoCode: who the shell server answers', () => {
  // Guards against any program on this computer, or a page in any browser, driving the agent and the terminal: a route
  // upstream registers before the token check, or lets through it.
  it('answers these alone without a token', async () => {
    // Were the check gone, asking every route would run each: one that only reads is asked first.
    expect((await ask('/api/config/settings')).status).toBe(401);
    const answered = [];
    for (const [method, route] of routes()) {
      const response = await ask(filled(route), { method });
      if (response.status !== 401 && !(await saysClosed(response))) answered.push(`${method} ${route} ${response.status}`);
    }
    expect(answered.sort()).toEqual([
      'GET /api/system/info 200',
      'GET /api/version 200',
      'GET /health 200',
      'GET /robots.txt 200',
      'OPTIONS /api/opencode/trust 405',
      // Asks for a secret of its own, which the git the shell runs is given.
      'POST /api/git/repository-credential 403',
    ]);
  }, 30000);

  // What the lists here cannot show by a path: judge what an addition answers, and to whom, before noting it.
  it('has no other way in than its routes, but for these', () => {
    const { stack } = server.expressApp.router;
    expect(stack.flatMap(({ route }) => (route ? [route.path].flat() : [])).filter((route) => route instanceof RegExp).map(String)).toEqual([
      // What the extensions, which are closed, are marked by.
      String.raw`/^\/api\/guests\/marks$/`,
      // Asks for the credential of the preview, which its frame is given in place of the token.
      String.raw`/^\/api\/fs\/preview\/([^/]+)\/(.+)$/`,
      // The interface's own files.
      String.raw`/^\/.*$/`,
      String.raw`/^(?!\/api|\/linear|.*\.(js|css|svg|png|jpg|jpeg|gif|ico|woff|woff2|ttf|eot|map)).*$/`,
    ]);
    expect(stack.filter(({ route }) => !route), 'a middleware was added or taken away: see what it answers by itself, and whether before the token check').toHaveLength(31);
  });

  // An upgrade passes neither the closed routes nor the token check: each handler asks for the token itself.
  it('takes no WebSocket without a token, by any of the handlers it has', async () => {
    const upgrade = { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'AAAAAAAAAAAAAAAAAAAAAA==' };
    for (const route of ['/api/global/event/ws', '/api/event/ws', '/api/terminal/ws', '/api/dictation/ws', '/api/openchamber/realtime-proxy/ws']) {
      expect([route, await statusOf(route, upgrade)]).toEqual([route, 401]);
    }
    // Those four's, and two that take nothing here: the isolated spaces', which are closed, and the extensions', of
    // which there are none.
    expect(server.httpServer.listenerCount('upgrade'), 'a WebSocket handler was added or taken away: ask its path above, without a token').toBe(6);
  });

  // Guards against a DNS-rebinding page, which sends its own host name, reading what needs no token.
  it('answers the loopback names alone', async () => {
    for (const host of ['evil.example', 'localhost.evil.example', '127.0.0.1.evil.example']) {
      expect(await statusOf('/health', { Host: `${host}:${port}` })).toBe(403);
    }
    expect(await statusOf('/health', { Host: `evil.example:${port}`, 'X-Forwarded-Host': `127.0.0.1:${port}` })).toBe(403);
    for (const host of ['127.0.0.1', 'localhost', 'LOCALHOST']) expect(await statusOf('/health', { Host: `${host}:${port}` })).toBe(200);
  });

  // Guards against a device an older build paired getting in: GeoCode has no remote clients.
  it("takes the window's token, and none recorded for another device", async () => {
    expect((await ask('/api/config/settings', { authorization: token })).status).toBe(200);
    expect((await ask('/api/config/settings', { authorization: recorded })).status).toBe(401);
  });
});

describe('GeoCode: the closed routes', () => {
  // Guards against a route upstream adds staying open because nobody looked: `/api/push/delivery` did for days. The
  // kernel's count too, as the shell hands it what it does not serve itself.
  it('leaves open only what open-routes.fixture.txt lists', async () => {
    const open = new Set(fs.readFileSync(new URL('./open-routes.fixture.txt', import.meta.url), 'utf8').split(/\r?\n/).filter(Boolean));
    const unjudged = new Set();
    const judge = async (name, method, route) => {
      if (!open.has(name) && !(await isClosed(filled(route), method))) unjudged.add(name);
    };
    for (const [method, route] of routes()) if (!route.startsWith('/api/geocode/')) await judge(prefixOf(route), method, route);
    for (const [method, route] of kernelRoutes()) await judge(`${method} ${route}`, method, route);
    expect([...unjudged].sort(), 'close these in closed-surface.ts, or add them to open-routes.fixture.txt').toEqual([]);
  }, 30000);

  // Guards against upstream renaming or moving a closed route, which opens it under its new path.
  it('each close a route the server or the kernel has', () => {
    // The first is answered by a middleware, the second by no one while inert-relay.ts stands in for the relay.
    const known = ['/api/spaces', '/api/openchamber/relay', ...routes().map(([, route]) => route), ...kernelPaths()].map((route) => route.toLowerCase());
    expect([
      ...CLOSED_PATHS.filter((closed) => !known.some((route) => route === closed || route.startsWith(`${closed}/`))),
      ...CLOSED_ROUTES.map(([, closed]) => closed).filter((closed) => !known.includes(closed)),
      ...CLOSED_PATTERNS.map(([, pattern]) => pattern).filter((pattern) => !known.some((route) => pattern.test(route))),
    ]).toEqual([]);
  });

  // Guards against a closed route reached through a form of its path that Express, the proxy or the kernel's router
  // reads as that route.
  it('stay closed however the path is written', async () => {
    for (const [route, method] of [
      ['/API/OpenChamber/Update-Check'], ['/api/push/subscribe/'], ['/CONNECT'],
      ['/api/pair;x'], ['/api//pair'], ['/api/plugin/update;x', 'POST'],
      ['/api/pty/pty_1/connect%2Dtoken', 'POST'], ['/api/experimental/session//ses_1/terminal', 'POST'], ['/api/experimental/session/ses_1/terminal;x', 'POST'],
      ['/API/Config/Skills/Catalog/'], ['/api/config/skills/scan', 'POST'], ['/API/Projects/path_L3JlcG8/Config/Shared/', 'PUT'],
    ]) expect([route, await isClosed(route, method)]).toEqual([route, true]);
    expect((await ask('/api/config/skills/catalog', { method: 'HEAD' })).status).toBe(404);
    for (const route of ['/api/x/../pair', '/api/x/%2E%2E/experimental/push', '/api/./pair']) {
      expect([route, await statusOf(route)]).toEqual([route, 404]);
    }
  });

  // Guards against closing with a route its neighbours: a skill of the name of a closed route, a project's own setup,
  // the start of an MCP sign-in.
  it('close nothing beside them', async () => {
    for (const [route, method] of [
      ['/api/plugin;x'], ['/api/config/skills/geo.v2'], ['/api/config/skills/scan'], ['/api/config/skills/install', 'PATCH'],
      ['/api/config/skills/catalog', 'DELETE'], ['/api/config/skills/catalog/files/notes.md'],
      ['/api/projects/path_L3JlcG8/config', 'PUT'], ['/api/projects/path_L3JlcG8/config/shared'],
      ['/api/integration/mcp-github/connect/oauth', 'POST'], ['/api/experimental/session/ses_1/terminal'],
    ]) expect([route, await isClosed(route, method)]).toEqual([route, false]);
  });
});
