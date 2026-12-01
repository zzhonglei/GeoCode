import fs from 'fs';
import path from 'path';

// The kernel runs the agent's commands in a process daemon, which listens on a Unix socket under
// OPENCODE_PTY_SOCKET_DIR/opencode-pty-<uid>/. Without the variable that is /tmp/opencode-pty-<uid>, the folder the
// user's own OpenCode uses too. GeoCode's temporary directory under $TMPDIR would be its own, but on macOS it is too
// long for a socket path (about 104 bytes, with the daemon's 32-character name), so the socket goes to a short folder
// of GeoCode's in /tmp. Windows uses a named pipe and needs none.

/**
 * The variable to give the kernel: /tmp/geocode-<uid>, made by and for this user alone. None when that folder cannot
 * be made, or is not this user's own directory: someone else could have made it first, as /tmp is shared, and the
 * daemon then keeps upstream's place rather than the kernel failing to run commands.
 */
export const ptySocketEnvironment = ({ root = '/tmp', warn = console.warn } = {}) => {
  if (process.platform === 'win32') return {};
  const uid = process.getuid();
  const directory = path.join(root, `geocode-${uid}`);
  try {
    try {
      fs.mkdirSync(directory, { mode: 0o700 });
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
    }
    const stats = fs.lstatSync(directory);
    if (!stats.isDirectory() || stats.uid !== uid) {
      warn(`[GeoCode] ${directory} is not this user's own directory; the kernel's command socket stays in its default place`);
      return {};
    }
    // Only its owner can replace it in the sticky /tmp, so the mode set here is the one the folder keeps.
    if ((stats.mode & 0o777) !== 0o700) fs.chmodSync(directory, 0o700);
    return { OPENCODE_PTY_SOCKET_DIR: directory };
  } catch (error) {
    warn(`[GeoCode] could not prepare ${directory} for the kernel's command socket: ${error?.message ?? error}`);
    return {};
  }
};
