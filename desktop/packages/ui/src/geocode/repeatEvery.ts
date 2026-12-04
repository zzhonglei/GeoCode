import { afterDelay } from '@/lib/timing/afterDelay';

/** Runs `run` every `ms`, the first time `ms` from now, until the returned function is called. */
export const repeatEvery = (ms: number, run: () => void): (() => void) => {
  let stopped = false;
  let cancel = () => {};
  const next = () => {
    cancel = afterDelay(ms, () => {
      if (stopped) return;
      run();
      if (!stopped) next();
    });
  };
  next();
  return () => {
    stopped = true;
    cancel();
  };
};
