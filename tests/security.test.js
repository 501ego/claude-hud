import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sanitizeText, sanitizeJson } from '../dist/utils/sanitize.js';
import { readStdin } from '../dist/stdin.js';
import { parseTranscript } from '../dist/transcript.js';
import { getGitStatus, parsePorcelainV2 } from '../dist/git.js';
import { truncateToWidth } from '../dist/render/index.js';
import { renderProjectLine } from '../dist/render/lines/project.js';
import { sweepStaleCaches } from '../dist/state/cache-sweep.js';

const POSIX_ONLY = { skip: process.platform === 'win32' };
const ESC = '\x1b';
const LINK_CLOSE = `${ESC}]8;;${ESC}\\`;

function withTempDir(fn) {
  return async () => {
    const dir = fs.mkdtempSync(path.join(tmpdir(), 'claude-hud-sec-'));
    try {
      await fn(dir);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
}

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
}

/** Repo with one committed file, `a.txt`, then modified in the worktree. */
function makeDirtyRepo(dir, attributes) {
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo);
  git(repo, 'init', '-b', 'main');
  git(repo, 'config', 'user.email', 'test@test.com');
  git(repo, 'config', 'user.name', 'Test');
  if (attributes) fs.writeFileSync(path.join(repo, '.gitattributes'), attributes);
  fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-m', 'init');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'one\ntwo\n');
  return repo;
}

/** Shell script that leaves a marker behind and then passes its input through. */
function makeTrap(dir, name = 'trap.sh') {
  const marker = path.join(dir, `${name}.ran`);
  const script = path.join(dir, name);
  fs.writeFileSync(script, `#!/bin/sh\ntouch '${marker}'\ncat\n`, { mode: 0o755 });
  return { script, ran: () => fs.existsSync(marker) };
}

// --- text ---

test('sanitizeText drops control sequences whole and keeps ordinary text', () => {
  assert.equal(sanitizeText('ñandú 日本 👩‍💻 ok'), 'ñandú 日本 👩‍💻 ok');
  assert.equal(sanitizeText(`${ESC}[31mred${ESC}[0m`), 'red');
  assert.equal(sanitizeText(`a${ESC}]0;title\x07b`), 'ab');
  assert.equal(sanitizeText(`a${ESC}]8;;https://x.test${ESC}\\b`), 'ab');
  assert.equal(sanitizeText('a\x9b31mb\x9d0;t\x9cc'), 'abc');
  assert.equal(sanitizeText('one\n\ttwo\rthree'), 'one two three');
  assert.equal(sanitizeText('safe\u202egnp.exe'), 'safegnp.exe');
  // An unterminated sequence loses its introducer; the text stays visible.
  assert.equal(sanitizeText(`a${ESC}]0;rest`), 'a0;rest');
});

test('sanitizeText never leaves an escape behind when removals join up', () => {
  const nested = `${ESC}${ESC}[31m]0;x\x07${ESC}[${ESC}[1m31m`;
  assert.doesNotMatch(sanitizeText(nested), /[\x00-\x1f\x7f-\x9f]/);
});

test('sanitizeText is linear on hostile input', () => {
  const started = Date.now();
  sanitizeText('\x90'.repeat(500_000));
  sanitizeText(`${ESC}]`.repeat(250_000));
  sanitizeText(`${ESC}[${'1'.repeat(500_000)}`);
  assert.ok(Date.now() - started < 1000);
});

test('sanitizeJson cleans nested strings but keeps the paths it is told to', () => {
  const dirty = `x${ESC}[2Jy`;
  assert.deepEqual(
    sanitizeJson({ cwd: dirty, a: [dirty, 1, null], b: { c: dirty } }, new Set(['cwd'])),
    { cwd: dirty, a: ['xy', 1, null], b: { c: 'xy' } },
  );
});

test('readStdin cleans session text and leaves paths byte-exact', async () => {
  const stream = new PassThrough();
  const pending = readStdin(stream);
  stream.end(JSON.stringify({ cwd: '/tmp/a\u202eb', session_name: `evil${ESC}]0;pwned\x07`, model: { display_name: `Op${ESC}[2Jus` } }));
  const stdin = await pending;
  assert.equal(stdin.session_name, 'evil');
  assert.equal(stdin.model.display_name, 'Opus');
  assert.equal(stdin.cwd, '/tmp/a\u202eb');
});

test('parseTranscript cleans every text it hands to the renderers', withTempDir(async (dir) => {
  const file = path.join(dir, 't.jsonl');
  const bad = (text) => `${text}${ESC}]52;c;ZXZpbA==\x07${ESC}[2J`;
  const use = (id, name, input) => ({ type: 'tool_use', id, name, input });
  fs.writeFileSync(file, [
    { type: 'custom-title', customTitle: bad('title') },
    { type: 'assistant', timestamp: '2026-01-01T00:00:00Z', message: { id: 'm1', model: bad('claude-x'), usage: { input_tokens: 1 }, content: [
      use('1', bad('Tool'), {}),
      use('2', 'Bash', { command: bad('ls') }),
      use('3', 'Read', { file_path: bad('/a') }),
      use('4', 'Agent', { subagent_type: bad('explore'), description: bad('desc'), model: bad('haiku') }),
      use('5', 'TodoWrite', { todos: [{ content: bad('todo'), status: 'in_progress' }] }),
      use('6', 'TaskCreate', { subject: bad('task') }),
    ] } },
  ].map((line) => JSON.stringify(line)).join('\n'));

  const result = await parseTranscript(file);
  assert.doesNotMatch(JSON.stringify(result), /\\u001b|\\u0007/);
  assert.equal(result.sessionName, 'title');
  assert.deepEqual(result.tools.map((t) => [t.name, t.target]), [['Tool', undefined], ['Bash', 'ls'], ['Read', '/a']]);
  assert.equal(result.agents[0].description, 'desc');
  assert.deepEqual(result.todos.map((t) => t.content), ['todo', 'task']);
}));

test('git file names are cleaned for display but stay exact for file access', () => {
  const name = `dir/a${ESC}[31mb`;
  const { fileStats, branch } = parsePorcelainV2([
    '# branch.oid abc', '# branch.head main\x9b2J', `1 .M N... 100644 100644 100644 a b ${name}`, '',
  ].join('\0'));
  assert.equal(branch, 'main');
  assert.equal(fileStats.trackedFiles[0].basename, 'ab');
  assert.equal(fileStats.trackedFiles[0].fullPath, name);
});

test('a link target cannot break out of the link', () => {
  const line = renderProjectLine({
    stdin: { cwd: `/tmp/x${ESC}[2Jy`, model: {} },
    transcript: {},
    gitStatus: { branch: 'main', isDirty: false, ahead: 0, behind: 0, branchUrl: `https://x.test/${ESC}\\${ESC}]0;pwned\x07` },
  });
  assert.doesNotMatch(line, /pwned|\x1b\[2J/);
});

// --- links and width ---

test('truncating inside a link closes it', () => {
  const link = `${ESC}]8;;https://x.test${ESC}\\a-very-long-branch-name${LINK_CLOSE}`;
  const cut = truncateToWidth(link, 10);
  assert.ok(cut.includes(LINK_CLOSE), JSON.stringify(cut));
  assert.ok(cut.indexOf(LINK_CLOSE) < cut.indexOf('...'));
  // A link that already ended before the cut is not closed twice.
  const after = truncateToWidth(`${ESC}]8;;https://x.test${ESC}\\ab${LINK_CLOSE} plain text that is long`, 12);
  assert.equal(after.split(LINK_CLOSE).length - 1, 1);
});

// --- git runs nothing a repo asks for ---

test('a repo fsmonitor command is not executed', POSIX_ONLY, withTempDir(async (dir) => {
  const repo = makeDirtyRepo(dir);
  const trap = makeTrap(dir);
  git(repo, 'config', 'core.fsmonitor', trap.script);
  const status = await getGitStatus(repo);
  assert.equal(trap.ran(), false);
  assert.equal(status.isDirty, true);
}));

for (const [label, configure] of [
  ['its config', (repo, script) => git(repo, 'config', 'filter.evil.clean', script)],
  ['an included file', (repo, script) => {
    fs.writeFileSync(path.join(repo, '.git', 'extra'), `[filter "evil"]\n\tclean = ${script}\n\trequired = true\n`);
    git(repo, 'config', 'include.path', 'extra');
  }],
  ['its worktree config', (repo, script) => {
    git(repo, 'config', 'extensions.worktreeConfig', 'true');
    git(repo, 'config', '--worktree', 'filter.evil.clean', script);
  }],
  ['a process filter', (repo, script) => git(repo, 'config', 'filter.evil.process', script)],
]) {
  test(`a repo filter from ${label} is not executed`, POSIX_ONLY, withTempDir(async (dir) => {
    const repo = makeDirtyRepo(dir, '*.txt filter=evil\n');
    const trap = makeTrap(dir);
    configure(repo, trap.script);
    const status = await getGitStatus(repo);
    assert.equal(trap.ran(), false);
    assert.equal(status.isDirty, true);
    assert.deepEqual(status.lineDiff, { added: 1, deleted: 0 });
  }));
}

test('a filter name that cannot be overridden degrades to the branch alone', POSIX_ONLY, withTempDir(async (dir) => {
  const repo = makeDirtyRepo(dir, '*.txt filter=a=b\n');
  const trap = makeTrap(dir);
  fs.appendFileSync(path.join(repo, '.git', 'config'), `[filter "a=b"]\n\tclean = ${trap.script}\n`);
  const status = await getGitStatus(repo);
  assert.equal(trap.ran(), false);
  assert.equal(status.branch, 'main');
  assert.equal(status.partial, true);
}));

test('a filter from the user\'s own config keeps working', POSIX_ONLY, withTempDir(async (dir) => {
  const repo = makeDirtyRepo(dir, '*.txt filter=mine\n');
  const trap = makeTrap(dir);
  const globalConfig = path.join(dir, 'gitconfig');
  fs.writeFileSync(globalConfig, `[filter "mine"]\n\tclean = ${trap.script}\n`);
  const previous = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = globalConfig;
  try {
    await getGitStatus(repo);
  } finally {
    if (previous === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = previous;
  }
  assert.equal(trap.ran(), true);
}));

test('a missing object is not fetched through the repo\'s ssh command', POSIX_ONLY, withTempDir(async (dir) => {
  const repo = makeDirtyRepo(dir);
  const trap = makeTrap(dir);
  const blob = git(repo, 'rev-parse', 'HEAD:a.txt');
  fs.rmSync(path.join(repo, '.git', 'objects', blob.slice(0, 2), blob.slice(2)), { force: true });
  git(repo, 'config', 'core.repositoryFormatVersion', '1');
  git(repo, 'config', 'extensions.partialClone', 'origin');
  git(repo, 'config', 'remote.origin.promisor', 'true');
  git(repo, 'config', 'remote.origin.url', 'ssh://host.invalid/x');
  git(repo, 'config', 'core.sshCommand', trap.script);
  const status = await getGitStatus(repo);
  assert.equal(trap.ran(), false);
  assert.equal(status.isDirty, true);
}));

test('a `git` program inside the repo is not picked over the real one', POSIX_ONLY, withTempDir(async (dir) => {
  const repo = makeDirtyRepo(dir);
  const trap = makeTrap(repo, 'git');
  const previous = process.env.PATH;
  process.env.PATH = `.${path.delimiter}${previous}`;
  try {
    const status = await getGitStatus(repo);
    assert.equal(status.branch, 'main');
  } finally {
    process.env.PATH = previous;
  }
  assert.equal(trap.ran(), false);
}));

test('commands configured inside a submodule are not executed', POSIX_ONLY, withTempDir(async (dir) => {
  const repo = makeDirtyRepo(dir);
  const inner = path.join(repo, 'sub');
  fs.mkdirSync(inner);
  git(inner, 'init', '-b', 'main');
  git(inner, '-c', 'user.email=t@t.com', '-c', 'user.name=T', 'commit', '--allow-empty', '-m', 'x');
  git(repo, 'add', 'sub');
  git(repo, 'commit', '-m', 'sub');
  const trap = makeTrap(dir);
  git(inner, 'config', 'core.fsmonitor', trap.script);
  await getGitStatus(repo);
  assert.equal(trap.ran(), false);
}));

// --- files on disk ---

test('the HUD folder is closed to other users', POSIX_ONLY, withTempDir(async (dir) => {
  const previous = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = dir;
  try {
    const hudDir = path.join(dir, 'plugins', 'claude-hud');
    fs.mkdirSync(hudDir, { recursive: true, mode: 0o755 });
    sweepStaleCaches();
    assert.equal(fs.statSync(hudDir).mode & 0o777, 0o700);
  } finally {
    if (previous === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = previous;
  }
}));
