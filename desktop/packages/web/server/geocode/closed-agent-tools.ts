import type { PluginOptions } from '../lib/agent-tool/runtime.js';

/**
 * Whether the agent is given each of the shell's tools: `offered`, as the user's setting says, or the setting GeoCode
 * holds off whatever settings.json says. Every tool upstream has must stand here, so one it adds fails the type check
 * until someone decides on it, instead of reaching the agent.
 */
const TOOLS = {
  includeControl: 'offered',
  // Nobody is there to answer what a scheduled task's geo tools ask.
  includeSchedule: { setting: 'agentScheduleToolEnabled' },
  includeWeb: 'offered',
  includeMemory: 'offered',
  includeKnowledge: 'offered',
  includeNotify: 'offered',
  includeRender: 'offered',
  // Follows isSharingAvailable, which is never true here.
  includeShare: 'offered',
  includeImage: 'offered',
  includeSecret: { setting: 'agentSecretToolEnabled' },
  includeUsage: 'offered',
  includeTerminal: { setting: 'agentTerminalToolEnabled' },
  // It would run the user's project actions, whose output the terminal tool gives.
  includeActions: { setting: 'agentActionsToolEnabled' },
  includeWorkflow: { setting: 'agentWorkflowToolEnabled' },
} as const satisfies Record<keyof Required<PluginOptions>, 'offered' | { setting: string }>;

const HELD_OFF = Object.fromEntries(Object.values(TOOLS).flatMap((tool) => (tool === 'offered' ? [] : [[tool.setting, false]])));

/** The settings as the managed config reads them, with the closed tools' switched off. */
export const withClosedToolsOff = <Settings extends object>(settings: Settings | null | undefined): Partial<Settings> => ({ ...settings, ...HELD_OFF });
