import type { NextFunction, Request, Response } from '../lib/shared/http-contracts.js';

// Answered here because an unmatched /api path would fall through to the kernel's proxy.
export const CLOSED_PATHS = Object.freeze([
  '/api/client-auth',
  '/api/auth/reset',
  '/api/system/dev-shutdown',
  '/api/openchamber/relay',
  '/api/openchamber/tunnel',
  '/api/openchamber/update-check',
  '/api/openchamber/update-install',
  '/api/opencode/upgrade',
  '/api/opencode/upgrade-status',
  '/api/opencode/install-v2',
  '/api/push/subscribe',
  '/api/push/apns-token',
  '/api/push/vapid-public-key',
  '/api/push/delivery',
  // The kernel's push to phones; its sender is replaced as well.
  '/api/experimental/push',
  // The kernel's pairing with other computers; its flag is kept off as well.
  '/api/experimental/machine',
  // For the kernel's own terminal interface, which the app does not have: values its clients share, the tools a client
  // offers the agent as an MCP server, and the traffic of a browser OpenCode's desktop app attaches.
  '/api/experimental/space',
  '/api/experimental/client-mcp',
  '/api/experimental/browser/tunnel',
  '/api/passkeys',
  '/auth/passkey',
  '/connect',
  '/manifest.webmanifest',
  '/api/linear',
  '/linear/oauth',
  '/api/guests',
  '/api/guest-files',
  '/api/routing',
  '/api/config/plugins',
  '/api/plugin/check',
  '/api/plugin/update',
  '/api/magic-prompts',
  '/api/config/snippets',
  '/api/openchamber/spaces',
  '/api/spaces',
  '/api/config/skills/catalog/source',
  '/api/pair',
  '/api/openchamber/workflows',
  '/api/openchamber/secret',
  '/api/openchamber/space-task-title',
  '/api/experimental/persistent-pty/handoff',
  '/api/dev-servers',
  // Reads and writes the plugin list of an OpenCode installed beside the app.
  '/api/config/external-opencode-plugin',
  // Fetched from OpenChamber's servers, for the closed About page and update toast.
  '/api/openchamber/release-notes',
  // For a browser on another machine, and unauthenticated; a sign-in here returns to the kernel's own loopback listener.
  '/api/mcp/oauth',
  // Sends the caller's Authorization, with the audio, to an address the caller names; the interface never calls it.
  '/api/stt',
]);

// One method on the exact path only: other methods, and the paths below, address a skill of that name.
export const CLOSED_ROUTES: readonly (readonly [string, string])[] = Object.freeze([
  ['GET', '/api/config/skills/catalog'],
  ['POST', '/api/config/skills/scan'],
  ['POST', '/api/config/skills/install'],
]);

// One method on paths that carry an id; the project's and the terminal's other routes stay open.
export const CLOSED_PATTERNS: readonly (readonly [string, RegExp])[] = Object.freeze([
  ['PUT', /^\/api\/projects\/[^/]+\/config\/shared$/],
  ['POST', /^\/api\/pty\/[^/]+\/connect-token$/],
  ['POST', /^\/api\/experimental\/persistent-pty\/[^/]+\/connect-token$/],
  // The kernel's persistent terminals, which the app does not use; the kernel's plugins can only read a terminal.
  ['POST', /^\/api\/experimental\/session\/[^/]+\/terminal$/],
]);

// What cannot be decoded the kernel cannot route either.
const decoded = (path: string) => {
  try {
    return decodeURI(path);
  } catch {
    return path;
  }
};

// Compared as Express (any case, HEAD as GET) and the kernel's router (cut at `;`, decoded, repeated slashes folded)
// read a path, so a variant such as `/api/pair;x` or `/api//pair` reaches no closed route.
const isClosed = (req: Request) => {
  const path = decoded(req.path.split(';', 1)[0] ?? '').replace(/\/{2,}/g, '/').toLowerCase();
  // The proxy resolves `.` and `..` when it rewrites a request's directory, after this check: `/api/x/../pair` reaches `/api/pair`.
  if (req.path.split(/[/\\]/).some((segment) => ['.', '..'].includes(decoded(segment)))) return true;
  if (CLOSED_PATHS.some((closed) => path === closed || path.startsWith(`${closed}/`))) return true;
  const method = req.method === 'HEAD' ? 'GET' : req.method;
  const route = path.replace(/\/+$/, '');
  return CLOSED_ROUTES.some(([closedMethod, closed]) => method === closedMethod && route === closed)
    || CLOSED_PATTERNS.some(([closedMethod, pattern]) => method === closedMethod && pattern.test(route));
};

export const closedSurface = (req: Request, res: Response, next: NextFunction) => {
  if (!isClosed(req)) {
    next();
    return;
  }
  res.status(404).json({ error: 'Not available in this app' });
};
