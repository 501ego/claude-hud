import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULT_CONFIG, DEFAULT_ELEMENT_ORDER } from '../dist/config.js';

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const readme = read('README.md');

/** Options without a literal default in the table. */
const SPECIAL = new Set(['elementOrder', 'terminalWidth']);

function documentedDefaults() {
  const rows = new Map();
  for (const [, key, rest] of readme.matchAll(/^\| `([\w.]+)` \| (.+)$/gm)) {
    const cells = rest.split(/(?<!\\)\|/).map((cell) => cell.trim());
    rows.set(key, cells[1].replaceAll('`', '').replace(/^""$/, ''));
  }
  return rows;
}

function actualDefaults() {
  const flat = new Map();
  for (const [key, value] of Object.entries(DEFAULT_CONFIG)) {
    if (key === 'colors' || SPECIAL.has(key)) continue;
    if (typeof value === 'object') {
      for (const [sub, subValue] of Object.entries(value)) flat.set(`${key}.${sub}`, String(subValue));
    } else {
      flat.set(key, String(value));
    }
  }
  return flat;
}

test('README options table matches DEFAULT_CONFIG', () => {
  const documented = documentedDefaults();
  for (const key of SPECIAL) assert.ok(documented.delete(key), `${key} is not documented`);
  const sorted = (map) => Object.fromEntries([...map].sort(([a], [b]) => a.localeCompare(b)));
  assert.deepEqual(sorted(documented), sorted(actualDefaults()));
});

test('README lists the element order and every color key', () => {
  assert.ok(readme.includes(`**Default element order:** \`${JSON.stringify(DEFAULT_ELEMENT_ORDER)}\``));
  const colorLine = /^\*\*Color keys:\*\* (.+)$/m.exec(readme)?.[1] ?? '';
  const keys = [...colorLine.matchAll(/`(\w+)`/g)].map((match) => match[1]);
  assert.deepEqual(keys.sort(), Object.keys(DEFAULT_CONFIG.colors).sort());
});

test('all manifests carry the same version', () => {
  const { version } = JSON.parse(read('package.json'));
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.version, version);
  assert.equal(lock.packages[''].version, version);
  assert.equal(JSON.parse(read('.claude-plugin/plugin.json')).version, version);
  assert.equal(JSON.parse(read('.claude-plugin/marketplace.json')).metadata.version, version);
});
