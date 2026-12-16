import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

import { kernelDataDir } from './kernel-paths.js';
import { registerSkillStore } from './skill-store.js';

describe('GeoCode: the skill store installs skills for the kernel to read', () => {
  const store = path.join(kernelDataDir(), 'skill-store');
  // What the fake jsdelivr and GitHub raw serve, by path, and every path asked for.
  const files = new Map();
  const asked = [];
  let catalog;
  let server;
  let shell;
  let base;
  let api;

  const skillOf = (version, packageFiles) => ({
    id: 'thematic-map', displayName: 'Thematic Map', version, description: 'Maps.', author: 'GeoCode', tags: ['maps'],
    license: 'MIT', deprecated: false, downloadCount: 3, packageFiles,
  });
  const publish = (version, packageFiles) => {
    catalog = { schemaVersion: 3, refs: { catalog: `${base}/jsd/catalog`, assets: `${base}/jsd/assets` }, fallbackRefs: { catalog: `${base}/raw/catalog`, assets: `${base}/raw/assets` }, skills: [skillOf(version, packageFiles)] };
  };
  const serve = (source, body) => {
    files.set(source, body);
    return source;
  };
  const listed = async () => (await (await fetch(api)).json()).skills[0];
  const install = () => fetch(`${api}/thematic-map`, { method: 'POST' });
  const read = (file) => fs.readFile(path.join(store, 'thematic-map', file), 'utf8');

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      asked.push(req.url);
      if (req.url === '/catalog.json') return res.end(JSON.stringify(catalog));
      const body = files.get(req.url.split('/').slice(3).join('/'));
      if (body === undefined) {
        res.statusCode = 404;
        return res.end();
      }
      return res.end(body);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
    const app = express();
    registerSkillStore(app, { catalogUrls: [`${base}/catalog.json`] });
    shell = http.createServer(app);
    await new Promise((resolve) => shell.listen(0, '127.0.0.1', resolve));
    api = `http://127.0.0.1:${shell.address().port}/api/geocode/skill-store`;
  });

  afterAll(async () => {
    await new Promise((resolve) => shell.close(resolve));
    await new Promise((resolve) => server.close(resolve));
  });

  // Guards the download counts, which are jsdelivr's hits on each SKILL.md: one fetched from GitHub raw first would
  // install without being counted.
  it('installs a skill into the store folder, asking jsdelivr first', async () => {
    publish('1.0.0', [
      { source: serve('core/thematic-map/SKILL.aaaaaaaa.md', 'skill 1'), dest: 'SKILL.md', ref: 'catalog' },
      { source: serve('core/thematic-map/scripts/legend.bbbbbbbb.py', 'legend 1'), dest: 'scripts/legend.py', ref: 'assets' },
    ]);
    expect((await listed()).installedVersion).toBe(null);

    expect((await install()).status).toBe(200);

    expect(await read('SKILL.md')).toBe('skill 1');
    expect(await read('scripts/legend.py')).toBe('legend 1');
    expect(asked.find((url) => url.includes('SKILL.'))).toBe('/jsd/catalog/core/thematic-map/SKILL.aaaaaaaa.md');
    expect((await listed()).installedVersion).toBe('1.0.0');
  });

  // Guards the download counts as well: an update that fetched an unchanged SKILL.md again would count as an install.
  it('downloads on update only the files whose content changed', async () => {
    publish('1.0.1', [
      { source: 'core/thematic-map/SKILL.aaaaaaaa.md', dest: 'SKILL.md', ref: 'catalog' },
      { source: serve('core/thematic-map/scripts/legend.cccccccc.py', 'legend 2'), dest: 'scripts/legend.py', ref: 'assets' },
    ]);
    const from = asked.length;

    expect((await install()).status).toBe(200);

    expect(asked.slice(from).filter((url) => url !== '/catalog.json')).toEqual(['/jsd/assets/core/thematic-map/scripts/legend.cccccccc.py']);
    expect(await read('SKILL.md')).toBe('skill 1');
    expect(await read('scripts/legend.py')).toBe('legend 2');
    expect((await listed()).installedVersion).toBe('1.0.1');
  });

  // Guards an installed skill against a download that fails halfway, which would leave the kernel half a skill.
  it('leaves the installed skill as it was when a download fails', async () => {
    publish('1.0.2', [
      { source: serve('core/thematic-map/SKILL.dddddddd.md', 'skill 3'), dest: 'SKILL.md', ref: 'catalog' },
      { source: 'core/thematic-map/scripts/legend.eeeeeeee.py', dest: 'scripts/legend.py', ref: 'assets' },
    ]);

    expect((await install()).status).toBe(502);

    expect(await read('SKILL.md')).toBe('skill 1');
    expect(await read('scripts/legend.py')).toBe('legend 2');
    expect((await listed()).installedVersion).toBe('1.0.1');
  });

  // Guards against offering a deprecated skill to someone without it, while one who has it can still update it.
  it('lists a deprecated skill only where it is installed', async () => {
    catalog = { ...catalog, skills: [{ ...catalog.skills[0], deprecated: true }, { ...catalog.skills[0], id: 'hello-geocode', deprecated: true }] };
    expect((await (await fetch(api)).json()).skills.map((skill) => skill.id)).toEqual(['thematic-map']);
  });

  // Guards against reading a catalog of another format as if it were this one.
  it('refuses a catalog of another version', async () => {
    const kept = catalog;
    catalog = { ...catalog, schemaVersion: 2 };
    expect((await fetch(api)).status).toBe(502);
    catalog = kept;
  });

  // Guards a skill taken out of the store: still read by the kernel, it must stay listed so it can be uninstalled.
  it('lists an installed skill the store no longer has, and uninstalls it', async () => {
    catalog = { ...catalog, skills: [] };
    const skills = (await (await fetch(api)).json()).skills;
    expect(skills).toMatchObject([{ id: 'thematic-map', installedVersion: '1.0.1', removed: true }]);

    expect((await fetch(`${api}/thematic-map`, { method: 'DELETE' })).status).toBe(200);

    expect((await (await fetch(api)).json()).skills).toEqual([]);
    await expect(fs.access(path.join(store, 'thematic-map'))).rejects.toThrow();
  });
});
