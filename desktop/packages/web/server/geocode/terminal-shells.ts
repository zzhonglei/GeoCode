import { getTerminalShellLoginArgs } from '../lib/terminal/shells.js';
import type { createTerminalShellResolver } from '../lib/terminal/shells.js';

type ShellResolver = Pick<ReturnType<typeof createTerminalShellResolver>, 'list' | 'resolve'>;

// On Windows bash is usually WSL's launcher, which opens a Linux where the project's paths, the app's variables and
// the geo software are not what they are on Windows.
const WINDOWS_SHELLS = Object.freeze(['cmd', 'powershell', 'pwsh']);

// The resolver both lists the shells and picks the one a terminal starts, so a shell left out is neither offered nor
// run: any other choice runs as auto does, among the shells kept.
export const withWindowsShells = (resolver: ShellResolver, platform: NodeJS.Platform = process.platform): ShellResolver => {
  if (platform !== 'win32') return resolver;
  const kept = async () => (await resolver.list()).filter((shell) => WINDOWS_SHELLS.includes(shell.id));
  const resolve: ShellResolver['resolve'] = async (preference) => {
    const shells = await kept();
    const chosen = shells.find((shell) => shell.id === String(preference ?? '').trim().toLowerCase());
    if (chosen?.executable && chosen.id !== 'auto') return { id: chosen.id, executables: [chosen.executable] };
    const executables = new Set(shells.flatMap((shell) => (shell.executable ? [shell.executable.toLowerCase()] : [])));
    const auto = await resolver.resolve('auto');
    const allowed = async function* () {
      for await (const executable of auto.executables) if (executables.has(executable.toLowerCase())) yield executable;
    };
    return { id: 'auto', executables: allowed() };
  };
  const firstOf = async (executables: AsyncIterable<string> | string[]) => {
    for await (const executable of executables) return executable;
    return null;
  };
  const list: ShellResolver['list'] = async () => {
    const [auto, shells] = await Promise.all([resolve('auto'), kept()]);
    const executable = await firstOf(auto.executables);
    const supportsLogin = Boolean(executable && getTerminalShellLoginArgs(executable, platform));
    return [{ id: 'auto', name: 'Auto', executable, supportsLogin }, ...shells];
  };
  return { list, resolve };
};
