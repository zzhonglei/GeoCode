import React from 'react';
import { z } from 'zod';

import { runtimeFetch } from '@/lib/runtime-fetch';
import { fetchStartupDiagnostics, type StartupDiagnostics } from '@/lib/startupDiagnostics';
import { withAbortDeadline } from '@/lib/timing/withAbortDeadline';
import type { InitFailure } from '@/stores/useConfigStore';

import { repeatEvery } from './repeatEvery';

export type StartupCause = 'kernel' | 'settings' | 'service' | 'install' | 'geoengine' | 'python';

/** What the local service reports outranks what the interface guessed from its own failed step. */
export const startupCause = (step: InitFailure['step'] | undefined, reported: StartupDiagnostics | null): StartupCause => {
  // A kernel that was started and failed has a path; one that was never found has none.
  if (reported && !reported.binary) return 'install';
  if (step === 'serverUnreachable') return 'service';
  if (step === 'loadAgents' && !reported) return 'settings';
  return 'kernel';
};

const DIAGNOSTICS_REQUEST_MS = 5000;

export const readStartupDiagnostics = async (signal: AbortSignal): Promise<StartupDiagnostics | null> => {
  try {
    return await withAbortDeadline(DIAGNOSTICS_REQUEST_MS, (deadline) => fetchStartupDiagnostics(AbortSignal.any([signal, deadline])));
  } catch {
    return null;
  }
};

// Set by the local service once the initial launch has failed, until the kernel comes up (web/server/runtime.ts).
const startFailedSchema = z.object({ geocodeKernelStartFailed: z.boolean().optional() });

const fetchKernelStartFailed = async (signal: AbortSignal): Promise<boolean> => {
  const response = await runtimeFetch('/health', { signal, headers: { Accept: 'application/json' }, cache: 'no-store' });
  return response.ok && startFailedSchema.parse(await response.json()).geocodeKernelStartFailed === true;
};

const START_FAILURE_POLL_MS = 3000;

/**
 * Whether the local service reports that the kernel failed to start. Upstream shows its recovery screen only after
 * about two minutes of retries; the service knows as soon as the initial launch has failed. The service keeps retrying:
 * a kernel that comes up while the interface still retries its own start takes the page away, and one that comes up
 * after the interface has given up waits for Retry, as upstream's screen does.
 */
export const useKernelStartFailed = (watching: boolean): boolean => {
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    if (!watching) {
      setFailed(false);
      return;
    }
    const controller = new AbortController();
    const poll = async () => {
      const reported = await fetchKernelStartFailed(controller.signal).catch(() => false);
      if (reported && !controller.signal.aborted) setFailed(true);
    };
    const stopPolling = repeatEvery(START_FAILURE_POLL_MS, () => { void poll(); });
    return () => {
      controller.abort();
      stopPolling();
    };
  }, [watching]);

  return failed;
};
