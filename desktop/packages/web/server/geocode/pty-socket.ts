import fs from 'node:fs';
import path from 'node:path';

const errorCode = (cause: unknown) => (cause instanceof Error && 'code' in cause ? cause.code : undefined);
const errorText = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

/**
 * The kernel's command daemon listens under OPENCODE_PTY_SOCKET_DIR, by default /tmp/opencode-pty-<uid>, which the
 * user's own OpenCode shares; GeoCode's temporary directory is too long for a socket path on macOS (about 104 bytes),
 * so it gets /tmp/geocode-<uid>, made by and for this user alone. None when that folder cannot be made or is not this
 * user's own, as /tmp is shared: the daemon then keeps its default place rather than failing. Windows uses a named pipe.
 */
export const ptySocketEnvironment = ({ root = '/tmp', warn = console.warn }: { root?: string; warn?: (message: string) => void } = {}): NodeJS.ProcessEnv => {
  if (process.platform === 'win32' || !process.getuid) return {};
  const uid = process.getuid();
  const directory = path.join(root, `geocode-${uid}`);
  try {
    try {
      fs.mkdirSync(directory, { mode: 0o700 });
    } catch (cause) {
      if (errorCode(cause) !== 'EEXIST') throw cause;
    }
    const stats = fs.lstatSync(directory);
    if (!stats.isDirectory() || stats.uid !== uid) {
      warn(`[GeoCode] ${directory} is not this user's own directory; the kernel's command socket stays in its default place`);
      return {};
    }
    // Only its owner can replace it in the sticky /tmp, so the mode set here is the one it keeps.
    if ((stats.mode & 0o777) !== 0o700) fs.chmodSync(directory, 0o700);
    return { OPENCODE_PTY_SOCKET_DIR: directory };
  } catch (cause) {
    warn(`[GeoCode] could not prepare ${directory} for the kernel's command socket: ${errorText(cause)}`);
    return {};
  }
};
