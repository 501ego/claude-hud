import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, mkdir, utimes, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { getGitStatus, parsePorcelainV2 } from '../dist/git.js';
import { lookupRateInfo, getReportedCost } from '../dist/pricing.js';
import { getUsageFromStdin } from '../dist/stdin.js';
import { renderUsageLine } from '../dist/render/lines/usage.js';
import { renderProjectLine } from '../dist/render/lines/project.js';
import { renderSessionStatsLine } from '../dist/render/lines/session.js';
import { buildCacheGlyph } from '../dist/render/session-line.js';
import { parseTranscript } from '../dist/transcript.js';
import { countConfigs } from '../dist/config-reader.js';
import { sweepStaleCaches } from '../dist/state/cache-sweep.js';
import { mergeConfig } from '../dist/config.js';

const strip = (s) => (s ?? '').replace(/\x1b\[[0-9;]*m/g, '').replace(/\x1b\]8;;[^\x1b]*\x1b\\/g, '');

function gitInit(dir) {
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@test.com'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir, stdio: 'ignore' });
}

async function withTempDir(prefix, fn) {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function withConfigDir(fn) {
  return withTempDir('claude-hud-cfg-', async (dir) => {
    const previous = process.env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CONFIG_DIR = dir;
    try {
      return await fn(dir);
    } finally {
      if (previous === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = previous;
    }
  });
}

function renderCtx(stdin, display = {}, extra = {}) {
  return {
    stdin,
    transcript: { tools: [], agents: [], todos: [] },
    sessionDuration: '',
    gitStatus: null,
    usageData: null,
    terminalWidth: 200,
    config: mergeConfig({ display }),
    ...extra,
  };
}

// --- git ---

test('getGitStatus reports the branch of a repo with no commits yet', async () => {
  await withTempDir('claude-hud-unborn-', async (dir) => {
    gitInit(dir);
    await writeFile(path.join(dir, 'a.txt'), 'x');
    const result = await getGitStatus(dir);
    assert.equal(result?.branch, 'main');
    assert.equal(result?.isDirty, true);
    assert.equal(result?.fileStats?.untracked, 1);
    assert.equal(result?.lineDiff, undefined);
  });
});

test('getGitStatus builds branchUrl from stdin repo identity without an origin remote', async () => {
  await withTempDir('claude-hud-repo-', async (dir) => {
    gitInit(dir);
    execFileSync('git', ['commit', '--allow-empty', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
    const result = await getGitStatus(dir, { repo: { host: 'gitlab.com', owner: 'group/sub', name: 'svc' } });
    assert.equal(result?.branchUrl, 'https://gitlab.com/group/sub/svc/tree/main');
  });
});

test('getGitStatus skips line diffs when numstat is off', async () => {
  await withTempDir('claude-hud-numstat-', async (dir) => {
    gitInit(dir);
    await writeFile(path.join(dir, 'f.txt'), 'one\n');
    execFileSync('git', ['add', 'f.txt'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'add'], { cwd: dir, stdio: 'ignore' });
    await writeFile(path.join(dir, 'f.txt'), 'two\n');
    const result = await getGitStatus(dir, { numstat: false });
    assert.equal(result?.fileStats?.modified, 1);
    assert.equal(result?.lineDiff, undefined);
  });
});

test('parsePorcelainV2 reads ahead/behind, renames, detached HEAD and paths with spaces', () => {
  const output = [
    '# branch.oid 0123456789abcdef0123456789abcdef01234567',
    '# branch.head (detached)',
    '# branch.ab +3 -2',
    '1 .M N... 100644 100644 100644 aaa bbb dir/my file.ts',
    '2 R. N... 100644 100644 100644 aaa bbb R100 new name.ts',
    'old name.ts',
    '? scratch.txt',
    '',
  ].join('\0');
  const result = parsePorcelainV2(output);
  assert.equal(result.branch, '0123456');
  assert.equal(result.onBranch, false);
  assert.equal(result.ahead, 3);
  assert.equal(result.behind, 2);
  assert.equal(result.fileStats?.modified, 2);
  assert.equal(result.fileStats?.untracked, 1);
  assert.deepEqual(result.fileStats?.trackedFiles.map((f) => f.fullPath), ['dir/my file.ts', 'new name.ts']);
});

// --- pricing ---

test('lookupRateInfo uses current 5.x list prices', () => {
  assert.deepEqual(lookupRateInfo('claude-opus-5-5').rate, { inputPerMTok: 4, outputPerMTok: 20, cacheReadPerMTok: 0.2, cacheWritePerMTok: 5 });
  assert.equal(lookupRateInfo('claude-sonnet-5-5').rate.inputPerMTok, 2);
  assert.equal(lookupRateInfo('claude-fable-5-1').rate.cacheReadPerMTok, 0.25);
  assert.equal(lookupRateInfo('claude-fable-5').rate.cacheReadPerMTok, 1.0);
  assert.equal(lookupRateInfo('claude-opus-5-5').known, true);
});

test('lookupRateInfo marks a family-name guess as not known', () => {
  const info = lookupRateInfo('Opus (1M context)');
  assert.equal(info.known, false);
  assert.equal(info.rate.inputPerMTok, 4);
});

test('getReportedCost returns the stdin session cost or null', () => {
  assert.equal(getReportedCost({ cost: { total_cost_usd: 1.25 } }), 1.25);
  assert.equal(getReportedCost({ cost: { total_cost_usd: null } }), null);
  assert.equal(getReportedCost({}), null);
});

// --- spend limit ---

test('getUsageFromStdin parses a gateway spend limit, allowing over 100%', () => {
  const usage = getUsageFromStdin({
    rate_limits: { spend_limit: { used_percentage: 104.6, resets_at: 1740787200, used_usd: 523.4, limit_usd: 500, period: 'monthly' } },
  });
  assert.equal(usage?.fiveHour, null);
  assert.equal(usage?.spend?.percent, 105);
  assert.equal(usage?.spend?.limitUsd, 500);
  assert.equal(usage?.spend?.period, 'monthly');
});

test('renderUsageLine appends the spend segment with dollar amounts', () => {
  const stdin = { rate_limits: { five_hour: { used_percentage: 40 }, spend_limit: { used_percentage: 62.8, used_usd: 314.12, limit_usd: 500 } } };
  const ctx = renderCtx(stdin);
  ctx.usageData = getUsageFromStdin(stdin);
  const line = strip(renderUsageLine(ctx));
  assert.ok(line.includes('[5h]'), line);
  assert.ok(line.includes('[$]'), line);
  assert.ok(line.includes('63%'), line);
  assert.ok(line.includes('$314/$500'), line);
});

test('renderUsageLine shows spend alone when no subscription windows exist', () => {
  const stdin = { rate_limits: { spend_limit: { used_percentage: 10 } } };
  const ctx = renderCtx(stdin);
  ctx.usageData = getUsageFromStdin(stdin);
  const line = strip(renderUsageLine(ctx));
  assert.ok(line.startsWith('[$]'), line);
  assert.ok(!line.includes('$/'), line);
});

// --- PR badge, session name, lines changed, prompt cache ---

test('renderProjectLine shows a linked PR badge when showPr is on', () => {
  const stdin = { cwd: 'C:/work/app', pr: { number: 1234, url: 'https://github.com/o/r/pull/1234', review_state: 'approved' } };
  const raw = renderProjectLine(renderCtx(stdin, { showPr: true }));
  assert.ok(strip(raw).includes('#1234 \u2713'), strip(raw));
  assert.ok(raw.includes('https://github.com/o/r/pull/1234'));
  assert.ok(!strip(renderProjectLine(renderCtx(stdin))).includes('#1234'));
});

test('renderProjectLine marks a GitLab merge request with !', () => {
  const stdin = { cwd: '/w/app', pr: { number: 7, kind: 'mr' } };
  assert.ok(strip(renderProjectLine(renderCtx(stdin, { showPr: true }))).includes('!7'));
});

test('renderProjectLine links the project with an RFC 8089 file URL', () => {
  const raw = renderProjectLine(renderCtx({ cwd: process.cwd() }));
  assert.ok(raw.includes('file:///') || raw.includes('file://' + process.cwd()), raw);
  assert.ok(!raw.includes('file://C:\\'), raw);
});

test('renderSessionStatsLine shows session name, reported cost and lines changed', () => {
  const ctx = renderCtx(
    { session_name: 'fix login', cost: { total_cost_usd: 2.5, total_lines_added: 156, total_lines_removed: 23 } },
    { showSessionName: true, showLinesChanged: true, showCost: true },
    { transcript: { tools: [], agents: [], todos: [], modelUsage: { 'claude-opus-5-5': { inputTokens: 10, outputTokens: 10, cacheCreationTokens: 0, cacheReadTokens: 0 } } } },
  );
  const line = strip(renderSessionStatsLine(ctx));
  assert.ok(line.includes('fix login'), line);
  assert.ok(line.startsWith('fix login │'), `named session drops the label: ${line}`);
  assert.ok(line.includes('$2.50') && !line.includes('tok'), line);
  assert.ok(!line.includes('\u2248'), line);
  assert.ok(line.includes('+156 -23'), line);
});

test('renderSessionStatsLine shows the reported cost before the transcript has any tokens', () => {
  for (const transcript of [
    { tools: [], agents: [], todos: [] },
    { tools: [], agents: [], todos: [], modelUsage: {} },
  ]) {
    const ctx = renderCtx({ cost: { total_cost_usd: 3.21, total_duration_ms: 30 * 60 * 1000 } }, { showCost: true }, { transcript });
    const line = strip(renderSessionStatsLine(ctx) ?? '');
    assert.ok(line.includes('$3.21') && line.includes('$6/h'), line);
    assert.equal(line.split('$3.21').length, 2, `cost shown once: ${line}`);
  }
  const off = renderCtx({ cost: { total_cost_usd: 3.21 } }, { showCost: false }, { transcript: { tools: [], agents: [], todos: [] } });
  assert.ok(!strip(renderSessionStatsLine(off) ?? '').includes('$3.21'));
});

test('buildCacheGlyph prefers session prompt_cache stats over the last call', () => {
  const lastCallCold = { cache_read_input_tokens: 0, input_tokens: 1000 };
  assert.equal(buildCacheGlyph({ stdin: { prompt_cache: { warm: true, hit_ratio: 0.91 }, context_window: { current_usage: lastCallCold } } }, true), '');
  assert.equal(buildCacheGlyph({ stdin: { prompt_cache: { warm: true, hit_ratio: 0.6 } } }, true), ' \u25d1 ');
  assert.equal(buildCacheGlyph({ stdin: { prompt_cache: { warm: false, hit_ratio: 0.99 } } }, true), ' \u25cb ');
});

// --- transcript ---

test('parseTranscript takes the agent model from toolUseResult.resolvedModel', async () => {
  await withConfigDir(async (dir) => {
    const transcriptPath = path.join(dir, 't.jsonl');
    const lines = [
      { type: 'assistant', timestamp: '2026-10-05T10:00:00Z', message: { content: [{ type: 'tool_use', id: 'a1', name: 'Agent', input: { subagent_type: 'auditor', model: 'sonnet' } }] } },
      { type: 'user', timestamp: '2026-10-05T10:00:01Z', toolUseResult: { resolvedModel: 'claude-sonnet-5-5' }, message: { content: [{ type: 'tool_result', tool_use_id: 'a1' }] } },
    ];
    await writeFile(transcriptPath, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
    const result = await parseTranscript(transcriptPath);
    assert.equal(result.agents[0]?.model, 'claude-sonnet-5-5');
  });
});

// --- config counts ---

test('countConfigs counts hook handlers, not event keys', async () => {
  await withConfigDir(async (dir) => {
    await writeFile(path.join(dir, 'settings.json'), JSON.stringify({
      hooks: {
        PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'a' }, { type: 'command', command: 'b' }] }],
        Stop: [],
      },
    }));
    const counts = await countConfigs(undefined);
    assert.equal(counts.hooksCount, 2);
  });
});

// --- cache sweep ---

test('sweepStaleCaches removes stale config-cache files and keeps fresh ones', async () => {
  await withConfigDir(async (dir) => {
    const cacheDir = path.join(dir, 'plugins', 'claude-hud', 'config-cache');
    await mkdir(cacheDir, { recursive: true });
    await writeFile(path.join(cacheDir, 'old.json'), '{}');
    await writeFile(path.join(cacheDir, 'fresh.json'), '{}');
    const old = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    await utimes(path.join(cacheDir, 'old.json'), old, old);

    sweepStaleCaches();

    assert.deepEqual(await readdir(cacheDir), ['fresh.json']);
  });
});

test('renderAgentsLine shortens resolved model ids and keeps aliases', async () => {
  const { renderAgentsLine } = await import('../dist/render/agents-line.js');
  const agent = (id, model) => ({ id, type: 'auditor', model, status: 'running', startTime: new Date() });
  const line = strip(renderAgentsLine({ transcript: { agents: [agent('a', 'claude-opus-5-5[1m]'), agent('b', 'haiku')] }, config: {} }));
  assert.ok(line.includes('[Opus 5.5]'), line);
  assert.ok(line.includes('[haiku]'), line);
});

test('compact session line shows spend instead of an empty 5h bar for gateway-only users', async () => {
  const { renderSessionLine } = await import('../dist/render/session-line.js');
  const stdin = { model: { display_name: 'Opus' }, rate_limits: { spend_limit: { used_percentage: 10 } } };
  const ctx = renderCtx(stdin);
  ctx.usageData = getUsageFromStdin(stdin);
  ctx.claudeMdCount = 0; ctx.rulesCount = 0; ctx.mcpCount = 0; ctx.hooksCount = 0;
  const line = strip(renderSessionLine(ctx));
  assert.ok(!line.includes('--'), line);
  assert.ok(line.includes('$ '), line);
  assert.ok(line.includes('10%'), line);
});

// --- UX pass ---

test('parseTranscript keeps an async agent running until its task-notification', async () => {
  await withConfigDir(async (dir) => {
    const transcriptPath = path.join(dir, 'async.jsonl');
    const launch = [
      { type: 'assistant', timestamp: '2026-10-05T10:00:00Z', message: { content: [{ type: 'tool_use', id: 'toolu_bg1', name: 'Agent', input: { subagent_type: 'auditor' } }] } },
      { type: 'user', timestamp: '2026-10-05T10:00:01Z', toolUseResult: { isAsync: true, resolvedModel: 'claude-fable-5-1' }, message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_bg1' }] } },
    ];
    await writeFile(transcriptPath, launch.map((l) => JSON.stringify(l)).join('\n') + '\n');
    const running = await parseTranscript(transcriptPath);
    assert.equal(running.agents[0]?.status, 'running');

    const notice = { type: 'queue-operation', timestamp: '2026-10-05T10:12:00Z', content: '<task-notification>\n<task-id>a1</task-id>\n<tool-use-id>toolu_bg1</tool-use-id>\n<status>completed</status>\n</task-notification>' };
    await writeFile(transcriptPath, [...launch, notice].map((l) => JSON.stringify(l)).join('\n') + '\n');
    const done = await parseTranscript(transcriptPath);
    assert.equal(done.agents[0]?.status, 'completed');
    assert.equal(done.agents[0]?.endTime?.toISOString(), '2026-10-05T10:12:00.000Z');
  });
});

test('renderAgentsLine hides agents stuck running for hours', async () => {
  const { renderAgentsLine } = await import('../dist/render/agents-line.js');
  const agent = { id: 'old', type: 'stale', status: 'running', startTime: new Date(Date.now() - 7 * 60 * 60 * 1000) };
  assert.equal(renderAgentsLine({ transcript: { agents: [agent] }, config: {} }), null);
});

test('renderSessionStatsLine grades the quota forecast and hides a lone "via" model', () => {
  const usage = { 'claude-opus-5-5': { inputTokens: 1, outputTokens: 1, cacheCreationTokens: 0, cacheReadTokens: 0 } };
  const transcript = { tools: [], agents: [], todos: [], modelUsage: usage };
  const far = renderSessionStatsLine(renderCtx({}, {}, { transcript, fiveHourExhaustMin: 45 }));
  const near = renderSessionStatsLine(renderCtx({}, {}, { transcript, fiveHourExhaustMin: 10 }));
  assert.ok(far.includes('\x1b[38;2;245;200;122mlimit in ~45m'), far); // warning color
  assert.ok(near.includes('\x1b[38;2;240;112;144mlimit in ~10m'), near); // critical color
  assert.ok(!strip(far).includes('via'), strip(far));
});

test('renderSessionStatsLine draws the burn sparkline with block glyphs', () => {
  const usage = { 'claude-opus-5-5': { inputTokens: 100, outputTokens: 100, cacheCreationTokens: 0, cacheReadTokens: 0 } };
  const ctx = renderCtx({}, { showSparkline: true }, { transcript: { tools: [], agents: [], todos: [], modelUsage: usage }, burnTrend: [1, 5, 2, 9] });
  assert.match(strip(renderSessionStatsLine(ctx)), /[\u2581-\u2587]{4}/);
});

test('renderProjectLine shows effort as a word next to the model', () => {
  const ctx = renderCtx({ cwd: '/w/app', model: { display_name: 'Opus 5.5' } }, { showEffort: true }, { effortLevel: 'xhigh' });
  assert.ok(strip(renderProjectLine(ctx)).includes('[Opus 5.5] xhigh'));
});

// --- UX pass 2 ---

test('renderToolsLine shows the start of a running Bash command, not a fake path', async () => {
  const { renderToolsLine } = await import('../dist/render/tools-line.js');
  const tools = [
    { id: 't1', name: 'Bash', target: 'git -C C:/Users/x/Projects/app st...', status: 'running', startTime: new Date() },
    { id: 't2', name: 'Read', target: 'C:/Users/x/Projects/app/src/very/deep/file.ts', status: 'running', startTime: new Date() },
  ];
  const line = strip(renderToolsLine({ transcript: { tools }, config: {} }));
  assert.ok(line.includes('Bash: git -C C:/Users/x/Projects/ap\u2026'), line);
  assert.ok(line.includes('Read: .../file.ts'), line);
});

test('renderAgentsLine drops completed agents after ten minutes', async () => {
  const { renderAgentsLine } = await import('../dist/render/agents-line.js');
  const done = (id, minutesAgo) => ({ id, type: id, status: 'completed', startTime: new Date(Date.now() - (minutesAgo + 1) * 60000), endTime: new Date(Date.now() - minutesAgo * 60000) });
  const line = strip(renderAgentsLine({ transcript: { agents: [done('old', 30), done('fresh', 2)] }, config: {} }));
  assert.ok(line.includes('fresh'), line);
  assert.ok(!line.includes('old'), line);
});

test('renderSessionStatsLine gives the session name more room on wide terminals', () => {
  const name = 'Claude HUD plugin rendimiento y mejoras visuales';
  const narrow = strip(renderSessionStatsLine(renderCtx({ session_name: name }, { showSessionName: true }, { terminalWidth: 80 })));
  const wide = strip(renderSessionStatsLine(renderCtx({ session_name: name }, { showSessionName: true }, { terminalWidth: 200 })));
  assert.ok(narrow.includes('\u2026') && !narrow.includes('visuales'), narrow);
  assert.ok(wide.includes(name), wide);
});

test('formatCacheExpiry warns only in the last two minutes of a warm cache', async () => {
  const { formatCacheExpiry } = await import('../dist/render/lines/identity.js');
  const now = 1_800_000_000_000;
  const at = (secondsLeft, warm = true) => ({ stdin: { prompt_cache: { warm, expires_at: now / 1000 + secondsLeft } } });
  assert.equal(formatCacheExpiry(at(90), now), 'cache 2m');
  assert.equal(formatCacheExpiry(at(40), now), 'cache 40s');
  assert.equal(formatCacheExpiry(at(600), now), null);
  assert.equal(formatCacheExpiry(at(40, false), now), null);
});

test('renderIdentityLine grades the compact ETA', async () => {
  const { renderIdentityLine } = await import('../dist/render/lines/identity.js');
  const stdin = { context_window: { context_window_size: 1000000, used_percentage: 50 } };
  const at = (eta) => renderIdentityLine(renderCtx(stdin, { showCompactEta: true }, { compactEtaMin: eta }));
  assert.ok(at(3).includes('\x1b[38;2;240;112;144m compact in ~3m'), at(3));
  assert.ok(at(10).includes('\x1b[38;2;245;200;122m compact in ~10m'), at(10));
});

test('renderSubagentLines emits one id/content JSON line per task', async () => {
  const { renderSubagentLines } = await import('../dist/subagent-line.js');
  const now = Date.parse('2026-10-05T12:00:00Z');
  const lines = renderSubagentLines({
    columns: 120,
    tasks: [
      { id: 'a1', name: 'auditor', status: 'running', description: 'Code review', startTime: now - 125000, model: 'claude-fable-5-1', effort: 'high', contextWindowSize: 1000000, tokenCount: 250000 },
      { id: 'a2', type: 'Explore', status: 'completed', startTime: '2026-10-05T11:59:50Z' },
      { name: 'no-id' },
    ],
  }, mergeConfig({}), now);
  assert.equal(lines.length, 2);
  const first = JSON.parse(lines[0]);
  assert.equal(first.id, 'a1');
  const text = strip(first.content);
  for (const part of ['auditor', '[Fable 5.1]', 'high', '25%', '250k tok', '2m5s', ': Code review']) {
    assert.ok(text.includes(part), `${part} missing in ${text}`);
  }
  assert.ok(strip(JSON.parse(lines[1]).content).includes('Explore'));
});

test('renderSubagentLines cuts rows to the panel width', async () => {
  const { renderSubagentLines } = await import('../dist/subagent-line.js');
  const lines = renderSubagentLines({ columns: 30, tasks: [{ id: 'x', name: 'auditor', description: 'a very long description that cannot fit' }] }, mergeConfig({}), Date.now());
  assert.ok(strip(JSON.parse(lines[0]).content).length <= 30);
});

test('renderSubagentLines titles a real 2.1.289 task by its description and shows its activity', async () => {
  const { renderSubagentLines } = await import('../dist/subagent-line.js');
  const now = 1791219409920 + 61000;
  const task = { id: 'a5c', type: 'local_agent', status: 'running', description: 'Audit vc-flow', label: 'Reviewing Figure 1', startTime: 1791219409920, model: 'claude-opus-5-5[1m]', contextWindowSize: 1000000, tokenCount: 154549, tokenSamples: [154549] };
  const text = strip(JSON.parse(renderSubagentLines({ columns: 157, tasks: [task] }, mergeConfig({}), now)[0]).content);
  assert.ok(text.startsWith('◐ Audit vc-flow [Opus 5.5]'), text);
  assert.ok(text.includes('15% 155k tok 1m1s: Reviewing Figure 1'), text);
  assert.ok(!text.includes('local_agent'), text);
});

// --- batch 3 ---

test('renderToolsLine shows how long a tool has been running and counts failures', async () => {
  const { renderToolsLine } = await import('../dist/render/tools-line.js');
  const tools = [
    { id: 'r', name: 'Bash', target: 'npm test', status: 'running', startTime: new Date(Date.now() - 192000) },
    { id: 'q', name: 'Read', target: 'a.ts', status: 'running', startTime: new Date() },
    { id: 'c1', name: 'Bash', status: 'completed', startTime: new Date() },
    { id: 'c2', name: 'Bash', status: 'error', startTime: new Date() },
    { id: 'c3', name: 'Bash', status: 'error', startTime: new Date() },
  ];
  const line = strip(renderToolsLine({ transcript: { tools }, config: {} }));
  assert.ok(line.includes('Bash 3m12s: npm test'), line);
  assert.ok(line.includes('Read: a.ts'), line);
  assert.ok(line.endsWith('Bash 2\u2717'), line);
  assert.ok(!line.includes('\u00d7'), line);
});

test('countActiveSessions counts transcript caches touched in the last five minutes', async () => {
  const { countActiveSessions } = await import('../dist/state/active-sessions.js');
  await withConfigDir(async (dir) => {
    const cacheDir = path.join(dir, 'plugins', 'claude-hud', 'transcript-cache');
    await mkdir(cacheDir, { recursive: true });
    for (const name of ['a.json', 'b.json', 'old.json']) await writeFile(path.join(cacheDir, name), '{}');
    const old = new Date(Date.now() - 10 * 60 * 1000);
    await utimes(path.join(cacheDir, 'old.json'), old, old);
    assert.equal(countActiveSessions(), 2);
  });
});

test('renderUsageLine names concurrent sessions from two upward', () => {
  const stdin = { rate_limits: { five_hour: { used_percentage: 40 } } };
  const usageData = getUsageFromStdin(stdin);
  const many = strip(renderUsageLine(renderCtx(stdin, {}, { usageData, activeSessions: 3 })));
  const one = strip(renderUsageLine(renderCtx(stdin, {}, { usageData, activeSessions: 1 })));
  assert.ok(many.endsWith('\u2502 3 sessions'), many);
  assert.ok(!one.includes('sessions'), one);
});

test('the esbuild bundles expose the launcher entry points', async () => {
  const hud = await import('../dist/bundle/index.js');
  const sub = await import('../dist/bundle/subagent-line.js');
  assert.equal(typeof hud.main, 'function');
  assert.equal(typeof sub.mainSubagents, 'function');
});

// --- batch 4 ---

test('renderSessionStatsLine adds the spend rate once the session is ten minutes old', () => {
  const usage = { 'claude-opus-5-5': { inputTokens: 10, outputTokens: 10, cacheCreationTokens: 0, cacheReadTokens: 0 } };
  const transcript = { tools: [], agents: [], todos: [], modelUsage: usage };
  const long = strip(renderSessionStatsLine(renderCtx({ cost: { total_cost_usd: 44, total_duration_ms: 90 * 60 * 1000 } }, { showCost: true }, { transcript })));
  const short = strip(renderSessionStatsLine(renderCtx({ cost: { total_cost_usd: 1, total_duration_ms: 5 * 60 * 1000 } }, { showCost: true }, { transcript })));
  assert.ok(long.includes('$44.00 \u00b7 $29/h'), long);
  assert.ok(!short.includes('/h'), short);
});

test('renderProjectLine colors the PR badge by review state', () => {
  const at = (review_state) => renderProjectLine(renderCtx({ cwd: '/w/app', pr: { number: 9, review_state } }, { showPr: true }));
  assert.ok(at('approved').includes('\x1b[32m#9 \u2713'), at('approved'));
  assert.ok(at('changes_requested').includes('\x1b[31m#9 \u2717'), at('changes_requested'));
  assert.ok(at('draft').includes('\x1b[2m#9 \u270e'), at('draft'));
});

test('renderProjectLine names the linked worktree next to the branch', () => {
  const ctx = renderCtx({ cwd: '/w/app', workspace: { git_worktree: 'feature-xyz' } }, {}, {
    gitStatus: { branch: 'feature', isDirty: false, ahead: 0, behind: 0 },
  });
  assert.ok(strip(renderProjectLine(ctx)).includes('feature wt:feature-xyz'));
});

test('renderSubagentRow shows the token growth trend of a running agent', async () => {
  const { renderSubagentLines } = await import('../dist/subagent-line.js');
  const task = { id: 'a', description: 'Audit', status: 'running', tokenCount: 4000, tokenSamples: [0, 1000, 3000, 3000, 4000] };
  const text = strip(JSON.parse(renderSubagentLines({ columns: 120, tasks: [task] }, mergeConfig({}), Date.now())[0]).content);
  assert.match(text, /[\u2581-\u2587]{4}/);
  const done = strip(JSON.parse(renderSubagentLines({ columns: 120, tasks: [{ ...task, status: 'completed' }] }, mergeConfig({}), Date.now())[0]).content);
  assert.doesNotMatch(done, /[\u2581-\u2587]/);
});

test('renderTodosLine draws a progress bar for the todo list', async () => {
  const { renderTodosLine } = await import('../dist/render/todos-line.js');
  const todos = [
    { content: 'a', status: 'completed' }, { content: 'b', status: 'completed' }, { content: 'c', status: 'in_progress' },
    { content: 'd', status: 'pending' }, { content: 'e', status: 'pending' },
  ];
  const line = strip(renderTodosLine({ transcript: { todos }, config: {} }));
  assert.ok(line.includes('c \u2588\u2588\u2591\u2591\u2591 2/5'), line);
});

// --- declutter ---

test('mergeConfig keeps threshold defaults when the keys are absent', () => {
  const display = mergeConfig({ display: {} }).display;
  assert.equal(display.sevenDayThreshold, 80);
  assert.equal(mergeConfig({ display: { sevenDayThreshold: 50 } }).display.sevenDayThreshold, 50);
});

test('renderUsageLine hides the weekly window below its threshold by default', () => {
  const stdin = { rate_limits: { five_hour: { used_percentage: 64 }, seven_day: { used_percentage: 61 } } };
  const ctx = renderCtx(stdin);
  ctx.usageData = getUsageFromStdin(stdin);
  assert.ok(!strip(renderUsageLine(ctx)).includes('[wk]'));
});

// --- simple 5 ---

test('renderToolsLine forgets failures older than ten minutes', async () => {
  const { renderToolsLine } = await import('../dist/render/tools-line.js');
  const ago = (min) => new Date(Date.now() - min * 60000);
  const tools = [
    { id: 'old', name: 'Bash', status: 'error', startTime: ago(31), endTime: ago(30) },
    { id: 'new', name: 'Grep', status: 'error', startTime: ago(3), endTime: ago(2) },
  ];
  const line = strip(renderToolsLine({ transcript: { tools }, config: {} }));
  assert.equal(line, 'Grep 1\u2717');
  assert.equal(renderToolsLine({ transcript: { tools: [tools[0]] }, config: {} }), null);
});

test('gitStatus.compact drops the git:( ) wrapper', () => {
  const gitStatus = { branch: 'main', isDirty: true, ahead: 0, behind: 0 };
  const plain = renderCtx({ cwd: '/w/app' }, {}, { gitStatus });
  const compact = renderCtx({ cwd: '/w/app' }, {}, { gitStatus });
  compact.config = mergeConfig({ gitStatus: { compact: true } });
  assert.ok(strip(renderProjectLine(plain)).includes('git:(main*)'));
  const compactLine = strip(renderProjectLine(compact));
  assert.ok(compactLine.includes('app main*') && !compactLine.includes('git:('), compactLine);
});

test('display.contextBarFrom shows only the number below the threshold', async () => {
  const { renderIdentityLine } = await import('../dist/render/lines/identity.js');
  const at = (pct) => strip(renderIdentityLine(renderCtx({ context_window: { context_window_size: 1000000, used_percentage: pct } }, { contextBarFrom: 50 })));
  assert.equal(at(22), 'Context 22%');
  assert.match(at(61), /Context [\u2588\u2591]+ 61%/);
});

test('renderUsageLine keeps 5h compact below its threshold, with the session count', () => {
  const stdin = { rate_limits: { five_hour: { used_percentage: 41 } } };
  const ctx = renderCtx(stdin, { usageThreshold: 50 }, { activeSessions: 3 });
  ctx.usageData = getUsageFromStdin(stdin);
  assert.equal(strip(renderUsageLine(ctx)), '5h 41% │ 3 sessions');
});

test('renderUsageLine drops the session count when usage is off', () => {
  const stdin = { rate_limits: { five_hour: { used_percentage: 41 } } };
  const ctx = renderCtx(stdin, { showUsage: false }, { activeSessions: 3 });
  ctx.usageData = getUsageFromStdin(stdin);
  assert.equal(renderUsageLine(ctx), null);
});

test('renderUsageLine applies a separate threshold to each quota window', () => {
  const stdin = { rate_limits: { five_hour: { used_percentage: 41 }, seven_day: { used_percentage: 21 } } };
  const ctx = renderCtx(stdin, { usageThreshold: 50, sevenDayThreshold: 0 });
  ctx.usageData = getUsageFromStdin(stdin);
  const line = strip(renderUsageLine(ctx));
  assert.ok(line.startsWith('5h 41% │ [wk]') && line.includes('21%'), line);
  assert.ok(!line.includes('[5h]'), `5h below its threshold stays compact: ${line}`);
});
