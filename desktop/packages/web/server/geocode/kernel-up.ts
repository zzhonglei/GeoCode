import { setTimeout as delay } from 'node:timers/promises';

// Longer than lib/opencode/proxy.ts holds a request, whose callers retry; under the 30 s a page gives its images
// (PAGE_IMAGES_DEADLINE_MS in ui/src/components/chat/message/parts/renderPageImages.ts).
const LONGEST_WAIT_MS = 15_000;
const POLL_MS = 75;

type BuildKernelUrl = (route: string, prefix: string) => string;

const isUp = (buildKernelUrl: BuildKernelUrl) => {
  try {
    buildKernelUrl('/', '');
    return true;
  } catch {
    return false;
  }
};

/**
 * Waits while the kernel starts: until then the server has no port for it, and building a URL to it throws. The window
 * shows a restored conversation before the kernel is up and asks for its local images once, without a retry, on a route
 * the proxy's hold does not cover. Past the wait the caller goes on, and fails as it did.
 */
export const kernelUp = async (buildKernelUrl: BuildKernelUrl) => {
  const deadline = Date.now() + LONGEST_WAIT_MS;
  while (!isUp(buildKernelUrl) && Date.now() < deadline) await delay(POLL_MS);
};
