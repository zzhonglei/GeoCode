import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createOpenCodeEnvRuntime } from '../lib/opencode/env-runtime.js';
import { KERNEL_BINARY } from './kernel-paths.js';

const VARIABLES = ['PATH', 'OPENCODE_BINARY', 'OPENCHAMBER_BUNDLED_OPENCODE_CLI_DIR', 'OPENCHAMBER_BUNDLED_OPENCODE_SERVER_DIR'];
const OPENCODE = process.platform === 'win32' ? 'opencode.exe' : 'opencode';

describe('GeoCode: the shell starts its own kernel and no other OpenCode', () => {
  const saved = Object.fromEntries(VARIABLES.map((name) => [name, process.env[name]]));
  const directories = [];
  const folder = () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'geocode-kernel-launch-'));
    directories.push(directory);
    return directory;
  };
  const executable = (directory, name) => {
    const file = path.join(directory, name);
    fs.writeFileSync(file, '#!/bin/sh\n', { mode: 0o755 });
    return file;
  };
  afterEach(() => {
    for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
    for (const name of VARIABLES) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  });

  // Every place upstream finds an OpenCode holds one: its own bundled server, PATH, a well-known install and the login shell.
  const runtimeWithOpenCodeEverywhere = (settings = {}) => {
    const kernelFolder = folder();
    process.env.OPENCHAMBER_BUNDLED_OPENCODE_CLI_DIR = kernelFolder;
    const server = folder();
    executable(server, 'serve.mjs');
    process.env.OPENCHAMBER_BUNDLED_OPENCODE_SERVER_DIR = server;
    const onPath = folder();
    const userOpenCode = executable(onPath, OPENCODE);
    process.env.PATH = `${onPath}${path.delimiter}${saved.PATH ?? ''}`;
    delete process.env.OPENCODE_BINARY;
    const runtime = createOpenCodeEnvRuntime({
      state: {},
      normalizeDirectoryPath: (value) => value,
      readSettingsFromDiskMigrated: async () => settings,
      wellKnownOpencodePaths: [userOpenCode],
      spawnSync: () => ({ status: 0, stdout: `${userOpenCode}\n` }),
    });
    return { runtime, kernelFolder, userOpenCode };
  };

  // Guards against the app running whatever OpenCode it finds when its own kernel is missing.
  it('finds nothing without its kernel, and refuses to start one', () => {
    const { runtime } = runtimeWithOpenCodeEverywhere();
    expect(runtime.resolveOpencodeCliPath()).toBe(null);
    expect(runtime.ensureOpencodeCliEnv()).toBe(null);
    expect(() => runtime.resolveManagedOpenCodeLaunchSpec(null)).toThrow('The kernel bundled with GeoCode is missing.');
  });

  // Guards against the kernel's folder or path reaching terminals and the kernel's shells through the environment.
  it('runs its kernel as an executable, leaving PATH and OPENCODE_BINARY as they were', () => {
    const { runtime, kernelFolder } = runtimeWithOpenCodeEverywhere();
    const kernel = executable(kernelFolder, KERNEL_BINARY);
    const pathBefore = process.env.PATH;
    expect(runtime.ensureOpencodeCliEnv()).toBe(kernel);
    expect(process.env.PATH).toBe(pathBefore);
    expect(process.env.OPENCODE_BINARY).toBe(undefined);
    const launch = runtime.resolveManagedOpenCodeLaunchSpec(kernel);
    expect(launch.binary).toBe(kernel);
    expect(launch.env?.ELECTRON_RUN_AS_NODE).toBe(undefined);
  });

  // Guards against the packaged app missing its kernel: there no launcher names a folder, and the kernel lies in the app's
  // resources, where extraResources in electron/package.json puts it (the packaged app's checks run that end).
  it("finds its kernel in the packaged app's resources", () => {
    const { runtime } = runtimeWithOpenCodeEverywhere();
    delete process.env.OPENCHAMBER_BUNDLED_OPENCODE_CLI_DIR;
    const resources = folder();
    fs.mkdirSync(path.join(resources, 'opencode-cli'));
    const kernel = executable(path.join(resources, 'opencode-cli'), KERNEL_BINARY);
    process.resourcesPath = resources;
    try {
      expect(runtime.ensureOpencodeCliEnv()).toBe(kernel);
    } finally {
      delete process.resourcesPath;
    }
  });

  // Guards against an OpenCode path stored in settings.json replacing the kernel.
  it('ignores an OpenCode path in the settings', async () => {
    const { runtime, userOpenCode } = runtimeWithOpenCodeEverywhere({ opencodeBinary: '' });
    expect(await runtime.applyOpencodeBinaryFromSettings({ strict: true })).toBe(null);
    const pinned = runtimeWithOpenCodeEverywhere({ opencodeBinary: userOpenCode });
    expect(await pinned.runtime.applyOpencodeBinaryFromSettings({ strict: true })).toBe(null);
    expect(process.env.OPENCODE_BINARY).toBe(undefined);
  });
});
