
# Claude HUD

A Claude Code plugin that shows what's happening — context usage, active tools, running agents, todo progress, and cost. Always visible below your input.

[![License](https://img.shields.io/github/license/501ego/claude-hud?v=2)](LICENSE)

## Install

Inside a Claude Code instance:

**Step 1: Add the marketplace**
```
/plugin marketplace add 501ego/claude-hud
```

**Step 2: Install the plugin**

<details>
<summary><strong>⚠️ Linux users: Click here first</strong></summary>

On Linux, `/tmp` is often a separate filesystem (tmpfs), which causes plugin installation to fail with:
```
EXDEV: cross-device link not permitted
```

**Fix**: Set TMPDIR before installing:
```bash
mkdir -p ~/.cache/tmp && TMPDIR=~/.cache/tmp claude
```

Then run the install command below in that session. This is a [Claude Code platform limitation](https://github.com/anthropics/claude-code/issues/14799).

</details>

```
/plugin install claude-hud
```

**Step 3: Configure the statusline**
```
/claude-hud:setup
```

<details>
<summary><strong>⚠️ Windows users: Click here if setup says no JavaScript runtime was found</strong></summary>

Install Node.js LTS first:
```powershell
winget install OpenJS.NodeJS.LTS
```
Then restart your shell and run `/claude-hud:setup` again.

</details>

Restart Claude Code to load the new statusLine config — the HUD will appear.

---

## What You See

### Default layout
```
my-project git:(main*) │ [Opus 5.6] │ Context ██████░░░░ 60%
[5h] ⣿⣿⡇⠄⠄⠄⠄⠄ 33% ↺ 1h58m │ [wk] ⣿⣿⣿⣿⣿⣿⡇⠄ 84% ↺ 1d1h
Session $0.42 · $2/h
2 CLAUDE.md │ 4 rules │ 3 MCPs │ 7 hooks
◐ Edit 21s: src/auth.ts
◐ explore [haiku]: Finding auth code (21s)
▸ Fix authentication bug ██░░░ 1/3
```

Each line appears only when it has something to show. The weekly window appears
from 80% by default (`display.sevenDayThreshold`). When they fit the terminal
width, usage and context share the first line.

### Compact layout (`"lineLayout": "compact"`)
```
[Opus 5.6] ██████░░░░ 60% │ my-project git:(main*) │ $0.42 │ Usage ⣿⣿⣿⡇⠄⠄⠄⠄⠄⠄ 33% ↺ 1h58m
```

### With optional details enabled
```
my-project main* #123 ✓ │ [Opus 5.6] high │ Context █████░░░┊░ 60% (90k/200k) ◑
[5h] ⣿⣿⡇⠄⠄⠄⠄⠄ 33% ↺ 1h58m → 55% │ [wk] ⣿⣿⣿⠄⠄⠄⠄⠄ 40% ↺ 5d → 140%
auth work │ 12m │ $0.42 · $2/h ▁▁▁▁ │ +120 -30
2 CLAUDE.md │ 3 MCPs ⚠ github
```

- `→ 140%` (`display.showUsagePace`): where the window ends up at its reset if
  you keep your average pace. Dim below 90%, amber from 90%, red above 100%. It
  waits for 10% of use and 10% of the window. The weekly window then also shows
  below its threshold when it is heading to 90% or more.
- `⚠ github` (`display.showMcpFailures`): MCP servers Claude Code could not
  connect to. A tool that answers with an error does not count as a failure.

### HUD Pet (optional)

Off by default; turn it on with `pet.enabled: true`. An animated pixel-art pet
lives beside the HUD. It patrols while you're idle,
watches Claude work, and reacts to real session telemetry: context pressure,
token burn speed, quota alerts, tool errors, completed todos. It speaks —
short utterances beside its head, alert messages below it (`5h almost out!`,
`burning fast!`, `context full!`) — and levels up with lifetime token usage:
egg → kitten (2M) → adult (50M) → legend (800M).

- Two styles: `cat` (british shorthair, default) and `claude` (Clawd, the
  terracotta CLI mascot) — `pet.style` in config.json.
- Pet it with `/claude-hud:pet` (or the optional `pet` terminal command) for
  a kawaii reaction.
- Rendered as 24x6-px truecolor quadrant pixel art in a 12x3-cell strip;
  auto-hides below 80 columns.
- Idle animation requires `statusLine.refreshInterval: 1` in settings.json
  (`/claude-hud:setup` sets it when you enable the pet).

---

## Configuration

Run the unified setup command anytime to configure or reconfigure:

```
/claude-hud:setup
```

Or edit `~/.claude/plugins/claude-hud/config.json` directly (under `$CLAUDE_CONFIG_DIR` when that is set).

### Options

**Layout**

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `lineLayout` | `expanded` \| `compact` | `expanded` | Layout mode |
| `showSeparators` | boolean | false | Rule between the status lines and the activity lines |
| `pathLevels` | 1-3 | 2 | Directory levels in project path |
| `elementOrder` | string[] | see below | Element order (expanded only); omitted elements are hidden |
| `terminalWidth` | number | auto-detect | Override terminal width; leave unset unless detection fails |

**Git**

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `gitStatus.enabled` | boolean | true | Show git branch |
| `gitStatus.showDirty` | boolean | true | Show `*` for uncommitted changes |
| `gitStatus.showAheadBehind` | boolean | true | Show commits ahead of / behind the upstream |
| `gitStatus.pushWarningThreshold` | number | 0 | Warning color at N unpushed commits (0 = off) |
| `gitStatus.pushCriticalThreshold` | number | 0 | Critical color at N unpushed commits (0 = off) |
| `gitStatus.showFileStats` | boolean | false | Most recently changed files on their own line; the compact layout shows counts |
| `gitStatus.compact` | boolean | false | Show the branch as `main*` instead of `git:(main*)` |
| `display.showPr` | boolean | false | Open PR / MR badge next to the branch (expanded only) |

**Project and model**

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `display.showProject` | boolean | true | Project path |
| `display.showModel` | boolean | true | Model badge `[Opus]` |
| `display.modelFormat` | `full` \| `compact` \| `short` | `full` | `compact` drops the context-window suffix, `short` also drops the `Claude ` prefix |
| `display.modelOverride` | string | `""` | Text shown instead of the model name (max 80 chars) |
| `display.showEffort` | boolean | false | Effort level beside the model (expanded only) |
| `display.customLine` | string | `""` | Extra custom text (max 80 chars) |

**Context**

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `display.showContextBar` | boolean | true | Context bar; when off, only the value shows |
| `display.contextBarFrom` | 0-100 | 0 | Context percent from which the bar is drawn |
| `display.contextValue` | `percent` \| `tokens` \| `remaining` \| `both` | `percent` | Context format |
| `display.showTokenBreakdown` | boolean | true | Token details from 85% context |
| `display.autocompactBuffer` | `enabled` \| `disabled` | `enabled` | Count the autocompact buffer in the context percent |
| `display.showAutocompactMarker` | boolean | false | Mark the autocompact point on the context bar |
| `display.showCacheGlyph` | boolean | false | Prompt-cache glyph and cache-expiry warning |
| `display.showCompactEta` | boolean | false | `compact in ~Xm` estimate (expanded only) |

**Usage limits**

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `display.showUsage` | boolean | true | Subscriber usage limits |
| `display.usageBarEnabled` | boolean | true | Usage as visual bar |
| `display.usageThreshold` | 0-100 | 0 | Below it, the 5-hour window shrinks to `5h 33%`; the compact layout hides usage instead |
| `display.sevenDayThreshold` | 0-100 | 80 | Show the 7-day window from this percent |
| `display.showUsageForecast` | boolean | true | `limit in ~Xm` when the 5-hour quota is projected to run out before it resets (expanded only) |
| `display.showUsagePace` | boolean | false | `→ 140%`: percent each window reaches at its reset at the current average pace |

**Session**

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `display.showCost` | boolean | true | Session cost: the one Claude Code reports, or an estimate from tokens (`~$` = approximate model rate) |
| `display.showDuration` | boolean | false | Session duration |
| `display.showSessionName` | boolean | false | Session name (expanded only) |
| `display.showLinesChanged` | boolean | false | Lines added/removed this session (expanded only) |
| `display.showSparkline` | boolean | false | Token burn-rate sparkline (expanded only) |
| `display.showBurnHeat` | boolean | false | Color the token count by burn rate |
| `display.showSessionTokens` | boolean | false | Session token totals (compact only) |

**Activity and environment**

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `display.showTools` | boolean | true | Tools activity line |
| `display.showAgents` | boolean | true | Agents activity line |
| `display.showTodos` | boolean | true | Todos progress line |
| `display.showConfigCounts` | boolean | true | CLAUDE.md, rules, MCPs, hooks counts |
| `display.environmentThreshold` | 0-100 | 0 | Hide those counts while their total is below this |
| `display.showMcpFailures` | boolean | false | Name the MCP servers that failed to connect, even with the counts hidden |
| `display.showOutputStyle` | boolean | false | Active output style (expanded only) |
| `display.showMemoryUsage` | boolean | false | System RAM usage (expanded only) |

**Pet**

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `pet.enabled` | boolean | false | Animated pixel-art pet beside the HUD |
| `pet.style` | `cat` \| `claude` | `cat` | Cat or Clawd |
| `pet.position` | `left` \| `right` | `right` | Side of the HUD the pet anchors to |
| `pet.minWidth` | number | 80 | Hide the pet below this terminal width |
| `pet.rightMargin` | number | 8 | Columns kept free at the right edge |
| `pet.roamWidth` | number | 26 | Width of the pet strip (sprite + patrol room), 13 or more |
| `pet.debug` | boolean | false | Append a width-diagnostic line |

**Colors**

`colors.<key>` accepts a name, a 256-color number (`0-255`) or a hex value (`#rrggbb`).

**Default element order:** `["project","context","usage","session","memory","environment","tools","agents","todos"]`

**Color keys:** `model`, `project`, `git`, `gitBranch`, `context`, `usage`, `warning`, `usageWarning`, `critical`, `label`, `tools`, `custom`, `burnLow`, `burnHigh`

**Supported color names:** `dim`, `red`, `green`, `yellow`, `magenta`, `cyan`, `brightBlue`, `brightMagenta`.

### Example config

Every key is optional; anything left out keeps its default.

```json
{
  "pathLevels": 1,
  "gitStatus": { "compact": true },
  "display": {
    "showDuration": true,
    "showSessionName": true,
    "showPr": true,
    "sevenDayThreshold": 0
  },
  "colors": { "model": "#f4a7b9", "label": "dim" }
}
```

### Subagent rows (optional)

claude-hud can also render the rows of Claude Code's agent panel. See
"Subagent rows" in [commands/setup.md](commands/setup.md).

---

## How It Works

Claude HUD uses Claude Code's native **statusline API** — no separate window, no tmux required.

```
Claude Code → stdin JSON → claude-hud → stdout → displayed in your terminal
           ↘ transcript JSONL (tools, agents, todos)
```

- Native token data from Claude Code (not estimated)
- Parses transcript for tool/agent/todo activity
- Re-runs on session events, plus every 15 s through `statusLine.refreshInterval`

### What it runs and touches

- **Network:** none. It has no runtime dependencies and sends nothing anywhere.
- **Programs:** `git` (status, line counts, remote URL) and, on macOS with
  `showMemoryUsage`, `/usr/bin/vm_stat`. No background process stays behind.
- **Reads:** what Claude Code sends on stdin, the session transcript, and your
  Claude settings and rules to count them. It never opens `.credentials.json`.
- **Writes:** caches and samples in `<config dir>/plugins/claude-hud/`, a folder
  only your user can open. They include file names, task titles and the first 30
  characters of recent commands. Files unused for a week are deleted.
- **Untrusted repos:** a cloned repo can carry a git config that runs commands.
  The HUD switches those off for its own calls, and strips terminal control
  sequences from any text it prints. If a repo filter cannot be switched off, only the
  branch is shown.

---

## Requirements

- Claude Code v1.0.80+
- Node.js 18+ or Bun
- git 2.26+ for the dirty marker and file stats (older versions show the branch only)

---

## Development

```bash
git clone https://github.com/501ego/claude-hud
cd claude-hud
npm ci && npm test
```

`dist/` is committed because the plugin runs it without a build step: rebuild and
commit it with every source change. Architecture and conventions are in
[CLAUDE.md](CLAUDE.md), the testing approach in [TESTING.md](TESTING.md).

Test with sample stdin:
```bash
echo '{"model":{"display_name":"Opus"},"context_window":{"current_usage":{"input_tokens":45000},"context_window_size":200000}}' | node dist/index.js
```

---

## Credits

Maintained by [Diego (501ego)](https://github.com/501ego). Based on the original [claude-hud](https://github.com/jarrodwatts/claude-hud) by Jarrod Watts.

---

## License

MIT — see [LICENSE](LICENSE)
