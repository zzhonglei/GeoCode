import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

export const bundleOf = (executable) => {
  const at = executable.indexOf('.app/');
  return at === -1 ? null : executable.slice(0, at + '.app'.length);
};

/**
 * As upstream's `resolveAppIconPath` in main.mjs finds one for the "Open In" menu, whose `iconToDataUrl` the conversion
 * below follows at a larger size.
 */
const icnsOf = async (bundle, exec) => {
  const resources = path.join(bundle, 'Contents', 'Resources');
  try {
    const { stdout } = await exec('plutil', ['-extract', 'CFBundleIconFile', 'raw', '-o', '-', path.join(bundle, 'Contents', 'Info.plist')]);
    const named = stdout.trim();
    if (named) {
      const file = path.join(resources, named.endsWith('.icns') ? named : `${named}.icns`);
      await fs.access(file);
      return file;
    }
  } catch {
    // Falls back to the first .icns below.
  }
  const entries = await fs.readdir(resources).catch(() => []);
  const first = entries.find((entry) => entry.toLowerCase().endsWith('.icns'));
  return first ? path.join(resources, first) : null;
};

/**
 * For the Browser settings page: GeoCode ships no browser's logo, and draws the one the installed app carries. 64
 * pixels are sharp at the page's size on a Retina screen.
 */
export const createBrowserIcons = ({ platform = process.platform, getFileIcon, exec = run, tmpdir = os.tmpdir() }) => {
  const held = new Map();
  const read = async (executable) => {
    if (platform === 'win32') {
      const image = await getFileIcon(executable, { size: 'large' });
      return image.isEmpty() ? null : image.toDataURL();
    }
    if (platform !== 'darwin') return null;
    const bundle = bundleOf(executable);
    const icns = bundle ? await icnsOf(bundle, exec) : null;
    if (!icns) return null;
    const out = path.join(tmpdir, `geocode-icon-browser-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.png`);
    try {
      await exec('sips', ['-s', 'format', 'png', '-Z', '64', icns, '--out', out]);
      return `data:image/png;base64,${(await fs.readFile(out)).toString('base64')}`;
    } finally {
      await fs.rm(out, { force: true }).catch(() => {});
    }
  };
  const iconOf = (executable) => {
    if (!held.has(executable)) held.set(executable, read(executable).catch(() => null));
    return held.get(executable);
  };
  /**
   * `browser` is GeoEngine's browser status, whose executables are the only files read; one that cannot be read is
   * drawn without an icon.
   */
  return async (browser) => {
    const entries = await Promise.all(
      Object.entries(browser?.executables ?? {}).map(async ([name, executable]) => [name, await iconOf(executable)]),
    );
    return Object.fromEntries(entries);
  };
};

let shared;

/** The app's one reader, made at the first asking, so each icon is read once a run. */
export const browserIcons = (browser, getFileIcon) => (shared ??= createBrowserIcons({ getFileIcon }))(browser);
