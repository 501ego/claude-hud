import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { getGitStatusCached, gitStamp } from '../dist/state/git-cache.js';

function fakeRepo() {
  const root = mkdtempSync(path.join(tmpdir(), 'claude-hud-gitcache-'));
  mkdirSync(path.join(root, '.git', 'logs'), { recursive: true });
  writeFileSync(path.join(root, '.git', 'index'), 'i');
  writeFileSync(path.join(root, '.git', 'logs', 'HEAD'), 'h');
  mkdirSync(path.join(root, 'src'));
  return root;
}

function counter() {
  let calls = 0;
  const fetcher = async () => ({ branch: `b${++calls}`, isDirty: false, ahead: 0, behind: 0 });
  return { fetcher, calls: () => calls };
}

test('getGitStatusCached reuses the status for 30 s while the git files are unchanged', async () => {
  const root = fakeRepo();
  try {
    const { fetcher, calls } = counter();
    let t = 1_000_000;
    const now = () => t;
    await getGitStatusCached(path.join(root, 'src'), fetcher, now);
    t += 29_000;
    const second = await getGitStatusCached(path.join(root, 'src'), fetcher, now);
    assert.equal(calls(), 1);
    assert.equal(second.branch, 'b1');
    t += 2_000;
    await getGitStatusCached(path.join(root, 'src'), fetcher, now);
    assert.equal(calls(), 2, 'past the TTL git runs again');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('getGitStatusCached refreshes at once when the index or HEAD log changes', async () => {
  const root = fakeRepo();
  try {
    const { fetcher, calls } = counter();
    const now = () => 5_000_000;
    await getGitStatusCached(root, fetcher, now);
    utimesSync(path.join(root, '.git', 'index'), new Date(), new Date(Date.now() + 5_000));
    await getGitStatusCached(root, fetcher, now);
    assert.equal(calls(), 2, 'a stage or commit shows without waiting for the TTL');
    utimesSync(path.join(root, '.git', 'logs', 'HEAD'), new Date(), new Date(Date.now() + 9_000));
    await getGitStatusCached(root, fetcher, now);
    assert.equal(calls(), 3, 'a checkout or reset shows without waiting for the TTL');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('getGitStatusCached spawns nothing outside a repository', async () => {
  const outside = mkdtempSync(path.join(tmpdir(), 'claude-hud-nogit-'));
  try {
    const { fetcher, calls } = counter();
    assert.equal(await getGitStatusCached(outside, fetcher), null);
    assert.equal(calls(), 0);
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
});

test('getGitStatusCached retries a partial status (timed-out git) after 5 s, not 30 s', async () => {
  const root = fakeRepo();
  try {
    let calls = 0;
    const fetcher = async () => ({ branch: 'main', isDirty: false, ahead: 0, behind: 0, partial: ++calls === 1 });
    let t = 9_000_000;
    const now = () => t;
    await getGitStatusCached(root, fetcher, now);
    t += 4_000;
    await getGitStatusCached(root, fetcher, now);
    assert.equal(calls, 1);
    t += 1_500;
    const full = await getGitStatusCached(root, fetcher, now);
    assert.equal(calls, 2);
    assert.equal(full.partial, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('gitStamp follows a linked worktree .git file and is null outside a repo', () => {
  const root = fakeRepo();
  const wt = mkdtempSync(path.join(tmpdir(), 'claude-hud-wt-'));
  const outside = mkdtempSync(path.join(tmpdir(), 'claude-hud-nogit-'));
  try {
    writeFileSync(path.join(wt, '.git'), `gitdir: ${path.join(root, '.git')}\n`);
    assert.equal(gitStamp(wt), gitStamp(root));
    assert.notEqual(gitStamp(root), null);
    assert.equal(gitStamp(outside), null);
  } finally {
    for (const d of [root, wt, outside]) rmSync(d, { recursive: true, force: true });
  }
});
