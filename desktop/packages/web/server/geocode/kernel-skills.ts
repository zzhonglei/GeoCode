import path from 'node:path';

import { OPENCODE_CONFIG_DIR, SKILL_SCOPE } from '../lib/opencode/config-files.js';
import { parseMdFileAsync } from '../lib/opencode/markdown-files.js';
import { addSkillFromMdFile, walkSkillMdFiles } from '../lib/opencode/skill-files.js';
import type { DiscoveredSkill } from '../lib/opencode/skill-files.js';
import type { ListedSkill } from '../lib/opencode/skills.js';
import { KERNEL_PROJECT_DIR } from './kernel-paths.js';
import { storeFolder } from './skill-store.js';

// In the kernel's order: a later root wins a duplicate name.
const kernelSkillRoots = (workingDirectory: string | null | undefined) => [
  ...['skill', 'skills'].map((name) => ({ root: path.join(OPENCODE_CONFIG_DIR, name), scope: SKILL_SCOPE.USER })),
  ...(workingDirectory
    ? ['skill', 'skills'].map((name) => ({ root: path.join(workingDirectory, KERNEL_PROJECT_DIR, name), scope: SKILL_SCOPE.PROJECT }))
    : []),
];

// The store's skills come first, as the kernel adds them before the user's own (GeoSkills.Plugin), and are listed even
// while one is switched off, which the kernel then leaves out of its own list: the Skills page still shows it as the
// store's. They are only listed: writes go only where isKernelSkillPath allows.
export const discoverKernelSkills = async (workingDirectory: string | null | undefined): Promise<ListedSkill[]> => {
  const skills = new Map<string, DiscoveredSkill>();
  for (const { root, scope } of [{ root: storeFolder(), scope: SKILL_SCOPE.USER }, ...kernelSkillRoots(workingDirectory)]) {
    for (const skillMdPath of await walkSkillMdFiles(root)) {
      addSkillFromMdFile(skills, skillMdPath, await parseMdFileAsync(skillMdPath).catch(() => null), scope, 'opencode');
    }
  }
  return Array.from(skills.values());
};

export const isSkillFolderName = (name: string) => Boolean(name) && name !== '.' && name !== '..' && !/[\\/]/.test(name);

export const isKernelSkillPath = (filePath: string, workingDirectory: string | null | undefined) =>
  kernelSkillRoots(workingDirectory).some(({ root }) => {
    const relative = path.relative(root, path.resolve(filePath));
    return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  });
