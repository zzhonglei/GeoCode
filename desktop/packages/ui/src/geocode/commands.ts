// Command palette entries of closed features: running a prompt on several models in parallel.
const CLOSED_COMMANDS: ReadonlySet<string> = new Set(['open-multi-run']);

export const withoutClosedCommands = <Entry extends { id: string }>(list: Entry[]): Entry[] =>
  list.filter((entry) => !CLOSED_COMMANDS.has(entry.id));
