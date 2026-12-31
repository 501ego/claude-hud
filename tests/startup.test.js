import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { segmentGraphemes } from '../dist/render/index.js';

// Loading is most of what a render costs, and every render is a new process.

const STDIN = JSON.stringify({
  model: { display_name: 'Opus' },
  context_window: { current_usage: { input_tokens: 45000 }, context_window_size: 200000 },
});

/** Render through the bundle in a fresh process that runs `before` first and `after` last. */
function renderInNewProcess(before, after = '') {
  const bundle = new URL('../dist/bundle/index.js', import.meta.url).href;
  const script = `${before}; const hud = await import(${JSON.stringify(bundle)}); await hud.main(); ${after}`;
  return spawnSync(process.execPath, ['--input-type=module', '-e', script], { input: STDIN, encoding: 'utf8' });
}

test('an ordinary render never creates an Intl.Segmenter', () => {
  const result = renderInNewProcess('Intl.Segmenter = class { constructor() { throw new Error("created"); } }');
  assert.match(result.stdout, /Opus/);
  assert.doesNotMatch(result.stdout, /Error/);
});

test('child_process is not loaded when no git command is needed', { skip: !Array.isArray(process.moduleLoadList) }, () => {
  const loaded = 'process.stderr.write(String(process.moduleLoadList.includes("NativeModule child_process")))';
  assert.equal(renderInNewProcess('', loaded).stderr, 'false');
});

test('splitting text without the segmenter gives the same graphemes', () => {
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  const expected = (text) => Array.from(segmenter.segment(text), (s) => s.segment);
  const differing = [];
  for (let code = 0; code <= 0xffff; code++) {
    if (code >= 0xd800 && code <= 0xdfff) continue;
    const char = String.fromCharCode(code);
    for (const text of [`a${char}b`, `${char}${char}`]) {
      if (segmentGraphemes(text).join('|') !== expected(text).join('|')) differing.push(code.toString(16));
    }
  }
  assert.deepEqual(differing, []);
  for (const text of ['⚠\ufe0f x', 'e\u0301', '👩‍💻', '🇨🇱', '▸ ñandú ⣿⣿⡇ → 55% │ …']) {
    assert.deepEqual(segmentGraphemes(text), expected(text), text);
  }
});
