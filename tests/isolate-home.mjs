// Preloaded into the test runner and every test process (`npm test`): code
// under test writes HUD state (transcript-cache, trend and burn samples, the
// sweep marker) under the home directory, and a suite run against the
// developer's real ~/.claude inflated the live "N sessions" count for five
// minutes. Tests that set HOME or CLAUDE_CONFIG_DIR themselves still win.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

if (!process.env.CLAUDE_HUD_TEST_HOME) {
  const home = mkdtempSync(path.join(tmpdir(), 'claude-hud-test-home-'));
  process.env.CLAUDE_HUD_TEST_HOME = home;
  process.on('exit', () => rmSync(home, { recursive: true, force: true }));
}
process.env.HOME = process.env.CLAUDE_HUD_TEST_HOME;
delete process.env.CLAUDE_CONFIG_DIR;
