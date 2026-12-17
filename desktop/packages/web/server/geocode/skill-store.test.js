import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

import { kernelDataDir } from './kernel-paths.js';
import { registerSkillStore } from './skill-store.js';

describe('GeoCode: the skill store installs skills for the kernel to read', () => {
  const store = path.join(kernelDataDir(), 'skill-store');
  // What the fake jsdelivr and GitHub raw serve, by path, every path asked for, and the files jsdelivr breaks off.
  const files = new Map();
  const asked = [];
  const brokenOnJsdelivr = new Set();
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
  // A file of the skill, served under the name GeoCode-Release publishes it as, which carries its content's hash.
  const published = (dest, body) => {
    const extension = path.posix.extname(dest);
    const hash = createHash('sha256').update(body).digest('hex').slice(0, 8);
    const source = `core/thematic-map/${dest.slice(0, dest.length - extension.length)}.${hash}${extension}`;
    files.set(source, body);
    return { source, dest, ref: dest === 'SKILL.md' ? 'catalog' : 'assets' };
  };
  const downloadsSince = (from) => asked.slice(from).filter((url) => url !== '/catalog.json');
  const listed = async () => (await (await fetch(api)).json()).skills[0];
  const install = () => fetch(`${api}/thematic-map`, { method: 'POST' });
  const read = (file) => fs.readFile(path.join(store, 'thematic-map', file), 'utf8');

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      asked.push(req.url);
      if (req.url === '/catalog.json') return res.end(JSON.stringify(catalog));
      const source = req.url.split('/').slice(3).join('/');
      const body = files.get(source);
      if (body === undefined) {
        res.statusCode = 404;
        return res.end();
      }
      if (req.url.startsWith('/jsd/') && brokenOnJsdelivr.has(source)) {
        res.writeHead(200, { 'content-length': body.length });
        return res.write(body.slice(0, 1), () => res.destroy());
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
    const skill = published('SKILL.md', 'skill 1');
    publish('1.0.0', [skill, published('scripts/legend.py', 'legend 1')]);
    expect((await listed()).installedVersion).toBe(null);

    expect((await install()).status).toBe(200);

    expect(await read('SKILL.md')).toBe('skill 1');
    expect(await read('scripts/legend.py')).toBe('legend 1');
    expect(asked.find((url) => url.includes('SKILL.'))).toBe(`/jsd/catalog/${skill.source}`);
    expect((await listed()).installedVersion).toBe('1.0.0');
  });

  // Guards the download counts as well: an update that fetched an unchanged SKILL.md again would count as an install.
  it('downloads on update only the files whose content changed', async () => {
    const legend = published('scripts/legend.py', 'legend 2');
    publish('1.0.1', [published('SKILL.md', 'skill 1'), legend]);
    const from = asked.length;

    expect((await install()).status).toBe(200);

    expect(downloadsSince(from)).toEqual([`/jsd/assets/${legend.source}`]);
    expect(await read('SKILL.md')).toBe('skill 1');
    expect(await read('scripts/legend.py')).toBe('legend 2');
    expect((await listed()).installedVersion).toBe('1.0.1');
  });

  // Guards an installed skill against a download that fails halfway, which would leave the kernel half a skill.
  it('leaves the installed skill as it was when a download fails', async () => {
    publish('1.0.2', [
      published('SKILL.md', 'skill 3'),
      { source: 'core/thematic-map/scripts/legend.eeeeeeee.py', dest: 'scripts/legend.py', ref: 'assets' },
    ]);

    expect((await install()).status).toBe(502);

    expect(await read('SKILL.md')).toBe('skill 1');
    expect(await read('scripts/legend.py')).toBe('legend 2');
    expect((await listed()).installedVersion).toBe('1.0.1');
  });

  // Guards an update against keeping a file changed since it was installed: beside the new version's other files it
  // would make a skill no version of it ever was.
  it('downloads on update a file changed since it was installed', async () => {
    const skill = published('SKILL.md', 'skill 4');
    const legend = published('scripts/legend.py', 'legend 2');
    publish('1.0.3', [skill, legend]);
    await fs.writeFile(path.join(store, 'thematic-map', 'scripts', 'legend.py'), 'edited');
    const from = asked.length;

    expect((await install()).status).toBe(200);

    expect(downloadsSince(from).sort()).toEqual([`/jsd/assets/${legend.source}`, `/jsd/catalog/${skill.source}`]);
    expect(await read('scripts/legend.py')).toBe('legend 2');
  });

  // Guards an install against failing when jsdelivr breaks a file off partway, as a flaky link does with a large one,
  // while GitHub raw has it whole.
  it('downloads from GitHub raw a file jsdelivr breaks off partway', async () => {
    const legend = published('scripts/legend.py', 'legend 5');
    brokenOnJsdelivr.add(legend.source);
    publish('1.0.4', [published('SKILL.md', 'skill 4'), legend]);
    const from = asked.length;

    expect((await install()).status).toBe(200);

    expect(downloadsSince(from)).toEqual([`/jsd/assets/${legend.source}`, `/raw/assets/${legend.source}`]);
    expect(await read('scripts/legend.py')).toBe('legend 5');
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
    expect(skills).toMatchObject([{ id: 'thematic-map', installedVersion: '1.0.4', removed: true }]);

    expect((await fetch(`${api}/thematic-map`, { method: 'DELETE' })).status).toBe(200);

    expect((await (await fetch(api)).json()).skills).toEqual([]);
    await expect(fs.access(path.join(store, 'thematic-map'))).rejects.toThrow();
  });
});
