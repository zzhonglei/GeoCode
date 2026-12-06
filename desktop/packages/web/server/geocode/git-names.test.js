import { afterAll, describe, expect, inject, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { runSnapshotRef } from '@openchamber/ui/lib/multirun/keep';

// Guards against a merge bringing OpenChamber's name back to what the app leaves in a user's repository.
// The git modules launch git from the temporary folder they find when they load. On Windows the folder git ran in
// stays locked for a while after it exits, at times longer than any retry waits; the web suite's setup fails when it
// cannot remove its per-file folder. So the temporary folder is one of this file's own before they load, and this file
// removes it only as far as it can: what stays is in the home folder scripts/test.mjs makes for the run and removes.
const base = fs.mkdtempSync(path.join(inject('webTestTemporaryDirectory'), 'geocode-git-names-'));
for (const key of process.platform === 'win32' ? ['TMPDIR', 'TMP', 'TEMP'] : ['TMPDIR']) process.env[key] = base;
const { archiveWorktree, getWorktrees, isWorktreeDirectoryPinned, markGeneratedBranchName, setWorktreePinned, setWorktreeTaskTitle, snapshotWorktree } = await import('../lib/git/service.js');
const { setLinkedTaskTitle } = await import('../lib/git/task-title-session.js');
const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', HOME: cwd } });

const repository = () => {
  const repo = fs.mkdtempSync(path.join(base, 'repo-'));
  git(repo, ['init', '-q', '-b', 'main']);
  fs.writeFileSync(path.join(repo, 'README.md'), '# Demo\n');
  git(repo, ['add', '.']);
  git(repo, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'init']);
  return repo;
};

afterAll(() => {
  try {
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    // Still locked on Windows; see above.
  }
});

describe('GeoCode: git names', () => {
  it('keeps run snapshots under refs/geocode, with no upstream name on them', async () => {
    const repo = repository();
    fs.writeFileSync(path.join(repo, 'README.md'), '# Changed\n');
    const ref = 'refs/geocode/runs/group-1/ses_abc';
    const result = await snapshotWorktree(repo, { ref });
    expect(git(repo, ['rev-parse', ref]).trim()).toBe(result.commit);
    expect(git(repo, ['log', '-1', '--format=%an %ae %cn %ce %s', result.commit])).not.toMatch(/openchamber/i);
  });

  // Guards against the interface naming a run's snapshot in a way the server refuses, which fails every snapshot of a run.
  it('takes a snapshot under the ref the interface names for a run', async () => {
    const repo = repository();
    fs.writeFileSync(path.join(repo, 'README.md'), '# Changed\n');
    const ref = runSnapshotRef({ key: 'run', groupSlug: 'Taipei NDVI, 2026', lanes: [], fusions: [] }, 'ses_01K/abc');
    const result = await snapshotWorktree(repo, { ref });
    expect(git(repo, ['rev-parse', ref]).trim()).toBe(result.commit);
  });

  it('keeps archived worktrees under refs/geocode, with no upstream name on them', async () => {
    const repo = repository();
    const worktree = `${repo}-roads`;
    git(repo, ['worktree', 'add', '-q', '-b', 'agile-chipmunk', worktree]);
    fs.writeFileSync(path.join(worktree, 'roads.geojson'), '{}\n');
    await archiveWorktree(repo, { id: 'arch_1', directory: worktree });
    expect(git(repo, ['for-each-ref', '--format=%(refname)', 'refs/']).trim().split('\n').filter((ref) => !ref.startsWith('refs/heads/'))).toEqual(['refs/geocode/archive/arch_1']);
    // The record names the worktree's folder, which lies in the test run's temporary folder: only the rest is GeoCode's.
    const record = git(repo, ['log', '-1', '--format=%an %ae %cn %ce %B', 'refs/geocode/archive/arch_1']).replace(/"path":"[^"]*"/, '');
    expect(record).not.toMatch(/openchamber/i);
  });

  it("names the task and the generated branch under GeoCode's keys", async () => {
    const repo = repository();
    git(repo, ['switch', '-q', '-c', 'issue-180-agile-chipmunk']);
    await markGeneratedBranchName(repo, 'issue-180-agile-chipmunk', 'issue-180-');
    await setWorktreeTaskTitle(repo, { title: 'Road network', by: 'agent' });
    expect(git(repo, ['config', '--local', '--name-only', '--get-regexp', '^branch\\.']).trim().split('\n').sort()).toEqual([
      'branch.issue-180-agile-chipmunk.description',
      'branch.issue-180-agile-chipmunk.geocodeagenttitle',
      'branch.issue-180-agile-chipmunk.geocodegeneratedname',
      'branch.issue-180-agile-chipmunk.geocodegeneratedprefix',
    ]);
  });

  it("links a task title copied from a session under GeoCode's key", async () => {
    const repo = repository();
    const worktree = `${repo}-coast`;
    git(repo, ['worktree', 'add', '-q', '-b', 'agile-heron', worktree]);
    await setLinkedTaskTitle(worktree, { title: 'Coastline change', by: 'agent', session: 'ses_coast' });
    expect(git(repo, ['config', '--local', '--name-only', '--get-regexp', '^branch\\.']).trim().split('\n').sort()).toEqual([
      'branch.agile-heron.description',
      'branch.agile-heron.geocodeagenttitle',
      'branch.agile-heron.geocodetitlesession',
    ]);
  });

  it("pins a worktree under GeoCode's key, and reads the pin back", async () => {
    const repo = repository();
    const worktree = `${repo}-rivers`;
    git(repo, ['worktree', 'add', '-q', '-b', 'agile-otter', worktree]);
    await setWorktreePinned(worktree, true, null, 1_700_000_000_000);
    expect(git(repo, ['config', '--local', '--get-regexp', '^branch\\.']).trim()).toBe('branch.agile-otter.geocodepinned 1700000000000');
    const listed = await getWorktrees(repo);
    expect(listed.find((entry) => entry.branch === 'agile-otter')?.pinnedAt).toBe(1_700_000_000_000);
    expect(await isWorktreeDirectoryPinned(worktree)).toBe(true);
  });
});
