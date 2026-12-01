import os from 'node:os';
import path from 'node:path';

// Fixed under the home directory whatever the XDG variables say, as kernel/packages/util/src/global.ts and
// global-roots.ts place them.
const KERNEL_APP = 'geocode';

export const kernelConfigDir = () => path.join(os.homedir(), '.config', KERNEL_APP);
export const kernelDataDir = () => path.join(os.homedir(), '.local', 'share', KERNEL_APP);
export const kernelStateDir = () => path.join(os.homedir(), '.local', 'state', KERNEL_APP);
export const kernelCacheDir = () => path.join(os.homedir(), '.cache', KERNEL_APP);
export const kernelTmpDir = () => path.join(os.tmpdir(), KERNEL_APP);

// The file name scripts/stage-kernel.sh gives the kernel, and so the process name the system shows.
export const KERNEL_PROCESS = 'geocode-kernel';
export const KERNEL_BINARY = process.platform === 'win32' ? `${KERNEL_PROCESS}.exe` : KERNEL_PROCESS;

// Where the staged kernel can be: the folder the dev launcher names (electron/scripts/electron-dev.mjs), or the
// packaged app's resources (extraResources in electron/package.json).
export const bundledKernelCandidates = () => {
  const desktopProcess: NodeJS.Process & { resourcesPath?: string } = process;
  return [process.env.OPENCHAMBER_BUNDLED_OPENCODE_CLI_DIR?.trim(), desktopProcess.resourcesPath ? path.join(desktopProcess.resourcesPath, 'opencode-cli') : '']
    .filter((folder): folder is string => Boolean(folder))
    .map((folder) => path.join(folder, KERNEL_BINARY));
};

// As kernel/packages/core/src/config/discovery.ts and project.ts name them.
export const KERNEL_CONFIG_JSON = 'geocode.json';
export const KERNEL_CONFIG_JSONC = 'geocode.jsonc';
export const KERNEL_PROJECT_DIR = '.geocode';
export const KERNEL_PROJECT_ID_FILE = 'geocode';
