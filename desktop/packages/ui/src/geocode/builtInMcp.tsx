import React from 'react';

import { runBackgroundNetworkTask } from '@/lib/background-network';
import { hasLoadedMcpConfigsForDirectory, selectMcpServersForDirectory, useMcpConfigStore } from '@/stores/useMcpConfigStore';
import { useMcpStore } from '@/stores/useMcpStore';

/**
 * Whether an MCP server the kernel runs is one no config file defines: in GeoCode, the browser built into the app
 * (kernel/packages/core/src/geocode/browser.ts). Its switch could only disconnect it until the kernel starts the
 * project again, so it stays as it is and does nothing; a server of the user's under the same name is in their config
 * and keeps a working switch. Until the directory's config is read, every switch works.
 */
export function useBuiltInMcp(directory: string | null): (name: string) => boolean {
  const loadMcpConfigs = useMcpConfigStore((state) => state.loadMcpConfigs);
  const loaded = useMcpConfigStore((state) => hasLoadedMcpConfigsForDirectory(state, directory));
  const configured = useMcpConfigStore((state) => selectMcpServersForDirectory(state, directory));
  // The servers the kernel runs, by name: one that comes or goes, as when the user edits the config by hand, has the
  // config read again, past its cache.
  const running = useMcpStore((state) => Object.keys(state.getStatusForDirectory(directory)).sort().join('\n'));
  const seen = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!directory) return;
    const changed = seen.current !== null && seen.current !== running;
    seen.current = running;
    // As the section asks for the servers' status: in the background, behind what the chat needs first.
    void runBackgroundNetworkTask(() => loadMcpConfigs({ directory, force: changed }));
  }, [directory, loadMcpConfigs, running]);
  return React.useCallback(
    (name: string) => loaded && !configured.some((server) => server.name === name),
    [configured, loaded],
  );
}
