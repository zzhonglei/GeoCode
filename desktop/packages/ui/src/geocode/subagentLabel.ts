import { agentLabel } from '@/lib/agentLabel';
import { useConfigStore } from '@/stores/useConfigStore';

/**
 * What a subagent's row and its tab call the subagent: its name, as the settings show it, so that OSM Downloader is not
 * shown as its ID capitalized; the ID capitalized, as before, while the agent is unknown. As AgentName finds an agent.
 */
export const useSubagentLabel = (id: string): string => {
  const agent = useConfigStore((state) => state.agents.find((entry) => entry.name === id));
  return agentLabel(agent ?? { name: id, displayName: '' });
};
