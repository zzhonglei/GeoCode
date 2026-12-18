import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { OPENCODE_CONFIG_DIR, SKILL_DIR, SKILL_SCOPE } from '../lib/opencode/config-files.js';
import { deleteSkillSupportingFile, readSkillSupportingFile, writeSkillSupportingFile } from '../lib/opencode/skill-files.js';
import { registerSkillRoutes } from '../lib/opencode/skill-routes.js';
import {
  createSkill, deleteSkill, discoverSkills, getSkillSources, isManagedSkillPath, mergeDiscoveredSkills, renameSkill, updateSkill,
} from '../lib/opencode/skills.js';
import { storeFolder } from './skill-store.js';

describe('GeoCode: the Skills page lists the skill store\'s skills and leaves them to the store', () => {
  const skill = (root, name) => {
    fs.mkdirSync(path.join(root, name), { recursive: true });
    fs.writeFileSync(path.join(root, name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name}\n---\nBody of ${name}.\n`);
    return path.join(root, name);
  };
  const own = path.join(OPENCODE_CONFIG_DIR, 'skills');
  let server;
  let api;

  // Names of their own: skill-store.test.js installs and removes skills in the same store folder, at the same time.
  beforeAll(async () => {
    skill(storeFolder(), 'store-only');
    skill(storeFolder(), 'store-shared');
    skill(own, 'store-shared');
    skill(own, 'mine');
    // Without the kernel, whose own list is then missing, as is the one of a skill it leaves out while switched off.
    const app = express();
    app.use(express.json());
    registerSkillRoutes(app, {
      fs, path, os,
      resolveProjectDirectory: async () => ({ directory: null, error: null }),
      resolveOptionalProjectDirectory: async () => ({ directory: null, error: null }),
      readSettingsFromDisk: async () => ({}),
      sanitizeSkillCatalogs: (value) => value,
      isUnsafeSkillRelativePath: () => false,
      refreshOpenCodeAfterConfigChange: async () => {},
      clientReloadDelayMs: 0,
      buildOpenCodeUrl: () => 'http://127.0.0.1:9/',
      getOpenCodeAuthHeaders: () => ({}),
      getOpenCodePort: () => 0,
      getManagedOpenCodeProcessEnv: () => ({}),
      getSkillSources, discoverSkills, mergeDiscoveredSkills, createSkill, updateSkill, deleteSkill, renameSkill, isManagedSkillPath,
      readSkillSupportingFile, writeSkillSupportingFile, deleteSkillSupportingFile,
      SKILL_SCOPE, SKILL_DIR,
      getCuratedSkillsSources: () => [],
      getCacheKey: () => 'k',
      scanWithCache: async (_key, loader) => loader(),
      parseSkillRepoSource: () => ({ ok: false }),
      scanSkillsRepository: async () => ({ ok: false }),
      installSkillsFromRepository: async () => ({ ok: false }),
      fetchGitHubRepoMetas: async () => ({}),
      getProfiles: () => [],
      getProfile: () => null,
    });
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    api = `http://127.0.0.1:${server.address().port}/api/config/skills`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  // Guards the page's view of the store's skills: marked, so the page shows them read only and as the store's, and the
  // user's own of the same name in place of the store's, as the kernel reads them.
  it("lists the store's skills marked as the store's, the user's own winning a shared name", async () => {
    const { skills } = await (await fetch(api)).json();
    const byName = Object.fromEntries(skills.map((listed) => [listed.name, listed]));

    expect(byName['store-only']).toMatchObject({ store: true });
    expect(byName.mine).toMatchObject({ store: false });
    expect(byName['store-shared']).toMatchObject({ store: false, path: path.join(own, 'store-shared', 'SKILL.md') });
  });

  // Guards a store skill's files: written from the Skills page they would be replaced on the next update, the user's
  // change lost; only the store changes them.
  it("refuses to write or delete a store skill's files, as it does the user's own", async () => {
    const file = (name, relative) => `${api}/${name}/files/${encodeURIComponent(relative)}`;
    const body = JSON.stringify({ content: 'changed' });
    const headers = { 'Content-Type': 'application/json' };
    fs.writeFileSync(path.join(storeFolder(), 'store-only', 'notes.md'), 'published');

    expect((await fetch(file('store-only', 'notes.md'), { method: 'PUT', headers, body })).status).toBe(403);
    expect((await fetch(file('store-only', 'notes.md'), { method: 'DELETE' })).status).toBe(403);
    expect(fs.readFileSync(path.join(storeFolder(), 'store-only', 'notes.md'), 'utf8')).toBe('published');

    expect((await fetch(file('mine', 'notes.md'), { method: 'PUT', headers, body })).status).toBe(200);
    expect(fs.readFileSync(path.join(own, 'mine', 'notes.md'), 'utf8')).toBe('changed');
  });

  // Guards a store skill's SKILL.md: an edit naming the skill alone finds it among the listed skills, the store's
  // included, and would rewrite it.
  it("refuses to edit a store skill's SKILL.md named alone", async () => {
    const edit = { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ description: 'changed' }) };

    expect((await fetch(`${api}/store-only`, edit)).ok).toBe(false);
    expect(fs.readFileSync(path.join(storeFolder(), 'store-only', 'SKILL.md'), 'utf8')).toContain('description: store-only');

    expect((await fetch(`${api}/mine`, edit)).ok).toBe(true);
    expect(fs.readFileSync(path.join(own, 'mine', 'SKILL.md'), 'utf8')).toContain('changed');
  });
});
