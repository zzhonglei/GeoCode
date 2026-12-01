import { afterEach, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { ptySocketEnvironment } from './pty-socket.js';

// Each case gets its own short folder in /tmp: a socket path must stay short, and the real /tmp/geocode-<uid> may be
// in use by a running GeoCode.
const roots = [];
const makeRoot = () => {
  const root = fs.mkdtempSync('/tmp/gct-');
  roots.push(root);
  return root;
};
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

const silent = () => {};

// The daemon the kernel runs, as the kernel's install has it.
const daemonBinary = () => {
  const store = path.resolve(import.meta.dirname, '../../../../../kernel/node_modules/.bun');
  const name = `pty-${process.platform}-${process.arch}`;
  const folder = fs.readdirSync(store).find((entry) => entry.startsWith(`@opencode+${name}@`));
  if (!folder) throw new Error(`no @opencode/${name} in the kernel's install`);
  return path.join(store, folder, 'node_modules', '@opencode', name, 'bin', 'opencode-pty');
};

const until = async (check, ms = 10000) => {
  const started = Date.now();
  while (Date.now() - started < ms) {
    const value = check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('timed out');
};

describe.skipIf(process.platform === 'win32')('the kernel daemon socket folder', () => {
  // Guards against the folder being left open to other users of the machine.
  it('makes /tmp/geocode-<uid> for this user alone and names it', () => {
    const root = makeRoot();
    const directory = path.join(root, `geocode-${process.getuid()}`);
    expect(ptySocketEnvironment({ root, warn: silent })).toEqual({ OPENCODE_PTY_SOCKET_DIR: directory });
    const stats = fs.lstatSync(directory);
    expect(stats.isDirectory()).toBe(true);
    expect(stats.mode & 0o777).toBe(0o700);
  });

  // Guards against a folder of this user's that others can read staying that way.
  it('narrows an existing folder of this user to the user alone', () => {
    const root = makeRoot();
    const directory = path.join(root, `geocode-${process.getuid()}`);
    fs.mkdirSync(directory);
    fs.chmodSync(directory, 0o755);
    expect(ptySocketEnvironment({ root, warn: silent })).toEqual({ OPENCODE_PTY_SOCKET_DIR: directory });
    expect(fs.lstatSync(directory).mode & 0o777).toBe(0o700);
  });

  // Guards against following a link someone put in the folder's place, or using a file there.
  it('names no folder when the place holds a link or a file', () => {
    for (const plant of [
      (directory, root) => fs.symlinkSync(fs.mkdtempSync(path.join(root, 'elsewhere-')), directory),
      (directory) => fs.writeFileSync(directory, ''),
    ]) {
      const root = makeRoot();
      const directory = path.join(root, `geocode-${process.getuid()}`);
      plant(directory, root);
      const warnings = [];
      expect(ptySocketEnvironment({ root, warn: (message) => warnings.push(message) })).toEqual({});
      expect(warnings).toHaveLength(1);
    }
  });

  // Guards against a path the daemon cannot listen on: a Unix socket path has a limit of about 104 bytes on macOS.
  it('lets the kernel\'s daemon listen in the folder', async () => {
    const root = makeRoot();
    const environment = ptySocketEnvironment({ root, warn: silent });
    const runtime = path.join(root, 'runtime');
    const daemon = spawn(daemonBinary(), ['daemon', '--name', 'check', '--runtime-dir', runtime], {
      env: { PATH: process.env.PATH, HOME: root, ...environment },
      stdio: 'ignore',
    });
    try {
      const registration = path.join(runtime, 'check', 'service.json');
      const { socket } = await until(() => fs.existsSync(registration) && JSON.parse(fs.readFileSync(registration, 'utf8')));
      expect(socket.startsWith(path.join(environment.OPENCODE_PTY_SOCKET_DIR, `opencode-pty-${process.getuid()}`) + path.sep)).toBe(true);
      expect(Buffer.byteLength(fs.realpathSync(socket))).toBeLessThan(104);
      await new Promise((resolve, reject) => {
        const connection = net.connect(socket, () => {
          connection.end();
          resolve();
        });
        connection.on('error', reject);
      });
    } finally {
      daemon.kill();
    }
  });
});
