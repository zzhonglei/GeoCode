import path from 'node:path';
import { z } from 'zod';

import { unwrapOpenCodeResponse } from '../lib/opencode/response-envelope.js';
import type { RunningSessionShell, SessionReadFetch } from '../lib/opencode/session-activity.js';

// As kernel/packages/core/src/geocode/geerun-rpc.ts lists them; ui/src/geocode/geeRunsRpc.ts reads the same.
const runsSchema = z.object({
  output: z.object({
    runs: z.array(z.object({ sessionID: z.string(), description: z.string(), directory: z.string() })),
  }),
});

interface KernelRequest {
  buildOpenCodeUrl(route: string, directory: string): string | URL;
  getOpenCodeAuthHeaders(): Record<string, string>;
  fetchImpl?: SessionReadFetch;
  requestSignal: () => AbortSignal;
}

/**
 * Adds the kernel's Earth Engine runs in the background to a directory's running commands: an agent waits on one as on
 * a command. A run reads as started now, so a goal and the worktree cleanup wait for it to end rather than taking it
 * for a server left running; GeoEngine stops a run that goes quiet. Null when either list cannot be read.
 */
export const withRunningGeeRuns = (
  fetchRunningShells: (directory: string) => Promise<RunningSessionShell[] | null>,
  { buildOpenCodeUrl, getOpenCodeAuthHeaders, fetchImpl = fetch, requestSignal }: KernelRequest,
) => async (directory: string): Promise<RunningSessionShell[] | null> => {
  const shells = await fetchRunningShells(directory);
  if (!shells) return null;
  const response = await fetchImpl(buildOpenCodeUrl('/api/rpc/geocode.geeruns/list', ''), {
    method: 'POST',
    // A request naming no location makes the kernel start in the user's home with its MCP servers; any location lists every run.
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'x-opencode-directory': encodeURIComponent(directory),
      ...getOpenCodeAuthHeaders(),
    },
    body: JSON.stringify({ input: {} }),
    signal: requestSignal(),
  }).catch(() => null);
  if (!response?.ok) return null;
  const parsed = runsSchema.safeParse(unwrapOpenCodeResponse(await response.json().catch(() => null)));
  if (!parsed.success) return null;
  const runs = parsed.data.output.runs.filter((run) => path.relative(path.resolve(run.directory), path.resolve(directory)) === '');
  const now = Date.now();
  return [...shells, ...runs.map((run) => ({ sessionID: run.sessionID, command: run.description, startedAt: now }))];
};
