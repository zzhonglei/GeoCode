import { spawn } from 'node:child_process';
import os from 'node:os';

import { kernelCacheDir, kernelConfigDir, kernelDataDir, kernelStateDir, kernelTmpDir } from '@openchamber/web/server/geocode/kernel-paths.js';

const TEXT = {
  en: {
    label: 'Clear All Data…',
    title: "Clear all of GeoCode's data?",
    detail: 'GeoCode will quit and delete everything it keeps on this computer: conversations, sign-ins, settings, your instructions, agents, commands and skills, memories, the built-in Python environment, caches and logs.\n\nFiles made in conversations outside a project and uncommitted changes in worktrees are deleted with them. Your project folders, QGIS and your Earth Engine sign-in are not touched.\n\nThis cannot be undone.',
    confirm: 'Clear and Quit',
    cancel: 'Cancel',
    failed: 'GeoCode could not clear its data',
  },
  'zh-CN': {
    label: '清除所有数据…',
    title: '清除 GeoCode 的所有数据？',
    detail: 'GeoCode 将退出，并删除它在这台电脑上保存的全部内容：对话、登录、设置、你写的指示、agent、命令与技能、记忆、内置的 Python 环境、缓存与日志。\n\n不属于项目的对话里生成的文件，以及工作树里未提交的改动，也会一并删除。你的项目文件夹、QGIS 与 Earth Engine 的登录不受影响。\n\n此操作无法撤销。',
    confirm: '清除并退出',
    cancel: '取消',
    failed: 'GeoCode 无法清除数据',
  },
  'zh-TW': {
    label: '清除所有資料…',
    title: '清除 GeoCode 的所有資料？',
    detail: 'GeoCode 將退出，並刪除它在這台電腦上儲存的全部內容：對話、登入、設定、你寫的指示、agent、命令與技能、記憶、內建的 Python 環境、快取與日誌。\n\n不屬於專案的對話裡產生的檔案，以及工作樹裡未提交的變更，也會一併刪除。你的專案資料夾、QGIS 與 Earth Engine 的登入不受影響。\n\n此操作無法復原。',
    confirm: '清除並退出',
    cancel: '取消',
    failed: 'GeoCode 無法清除資料',
  },
};

const textOf = (locale) => TEXT[locale] ?? TEXT.en;

/**
 * Where the app keeps its data on this computer: the kernel's folders, which also hold the shell's data and the
 * built-in Python environment, the temporary folder, the window data and the logs. The short-lived `geocode-…` files
 * beside the temporary folder are left to the system.
 */
export const wipePlaces = ({ userData, logs }) => [
  kernelConfigDir(),
  kernelDataDir(),
  kernelCacheDir(),
  kernelStateDir(),
  kernelTmpDir(),
  userData,
  logs,
];

/**
 * Runs in a process of its own, given as source (see startWipe), so it may use nothing outside its own body. It waits
 * for the app to have exited: until then the kernel, GeoEngine and Chromium hold these files, and Chromium writes some
 * of them back as it quits. Nothing can report a failure: the logs are among the places.
 */
export function wipeAfterExit({ fs, childProcess, pid, places, preferences }) {
  const alive = () => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return error.code === 'EPERM';
    }
  };
  if (alive()) {
    setTimeout(() => wipeAfterExit({ fs, childProcess, pid, places, preferences }), 200);
    return;
  }
  for (const place of places) {
    try {
      // The retries ride out a file Windows still holds for a moment after the app's own process has ended.
      fs.rmSync(place, { recursive: true, force: true, maxRetries: 5 });
    } catch {
      // Left as it is: the next place may still go.
    }
  }
  // macOS keeps an app's preferences in cfprefsd, which would write a removed file back.
  if (preferences) childProcess.spawnSync('defaults', ['delete', preferences], { stdio: 'ignore' });
}

/**
 * Settles with the process that wipes once it has started, so the app quits only when the data will go. It runs the
 * app's own executable as Node, as web/server/lib/git/helper-launch.ts does for the git credential helper, so both
 * platforms run the same code; it starts in
 * the home folder, as Windows cannot remove a folder a process runs in. NODE_OPTIONS from the user's shell is left
 * out: an option Electron's Node does not take would end the process before it removes anything, the app quitting
 * all the same.
 */
export const startWipe = (options) => new Promise((resolve, reject) => {
  const source = `(${wipeAfterExit})({ fs: require('node:fs'), childProcess: require('node:child_process'), ...${JSON.stringify(options)} })`;
  const child = spawn(process.execPath, ['-e', source], {
    cwd: os.homedir(),
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '' },
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.once('error', reject);
  child.once('spawn', () => {
    child.unref();
    resolve(child);
  });
});

/**
 * Asks, has the data removed once the app has exited, and quits. `quit` is the app's confirmed quit, which stops the
 * kernel and GeoEngine and flushes Chromium's storage first.
 */
export const wipeAllData = async (locale, { app, dialog, appId, logs, quit, platform = process.platform, start = startWipe }) => {
  const text = textOf(locale);
  const { response } = await dialog.showMessageBox({
    type: 'warning',
    title: text.title,
    message: text.title,
    detail: text.detail,
    buttons: [text.confirm, text.cancel],
    defaultId: 1,
    cancelId: 1,
  });
  if (response !== 0) return;
  try {
    await start({
      pid: process.pid,
      places: wipePlaces({ userData: app.getPath('userData'), logs: logs() }),
      preferences: platform === 'darwin' ? appId : null,
    });
  } catch (error) {
    dialog.showErrorBox(text.failed, error instanceof Error ? error.message : String(error));
    return;
  }
  quit();
};

/** The menu item, in both app menus under Restart. */
export const wipeDataMenuItem = (locale, options) => ({
  label: textOf(locale).label,
  click: () => void wipeAllData(locale, options),
});
