---
description: Configure claude-hud as your statusline
allowed-tools: Bash, Read, Edit, AskUserQuestion
---

**Note**: Placeholders like `{RUNTIME_PATH}`, `{SOURCE}`, and `{GENERATED_COMMAND}` should be substituted with actual detected values.

## Step 0: Detect Ghost Installation (Run First)

Check for inconsistent plugin state that can occur after failed installations:

**macOS/Linux**:
```bash
# Check 1: Cache exists?
CLAUDE_DIR="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
CACHE_EXISTS=$(ls -d "$CLAUDE_DIR/plugins/cache/claude-hud" 2>/dev/null && echo "YES" || echo "NO")

# Check 2: Registry entry exists?
REGISTRY_EXISTS=$(grep -q "claude-hud" "$CLAUDE_DIR/plugins/installed_plugins.json" 2>/dev/null && echo "YES" || echo "NO")

# Check 3: Temp files left behind?
TEMP_FILES=$(ls -d "$CLAUDE_DIR/plugins/cache/temp_local_"* 2>/dev/null | head -1)

echo "Cache: $CACHE_EXISTS | Registry: $REGISTRY_EXISTS | Temp: ${TEMP_FILES:-none}"
```

**Windows (PowerShell)**:
```powershell
$claudeDir = if ($env:CLAUDE_CONFIG_DIR) { $env:CLAUDE_CONFIG_DIR } else { Join-Path $HOME ".claude" }
$cache = Test-Path (Join-Path $claudeDir "plugins\cache\claude-hud")
$registry = (Get-Content (Join-Path $claudeDir "plugins\installed_plugins.json") -ErrorAction SilentlyContinue) -match "claude-hud"
$temp = Get-ChildItem (Join-Path $claudeDir "plugins\cache\temp_local_*") -ErrorAction SilentlyContinue
Write-Host "Cache: $cache | Registry: $registry | Temp: $($temp.Count) files"
```

### Interpreting Results

| Cache | Registry | Meaning | Action |
|-------|----------|---------|--------|
| YES | YES | Normal install (may still be broken) | Continue to Step 1 |
| YES | NO | Ghost install - cache orphaned | Clean up cache |
| NO | YES | Ghost install - registry stale | Clean up registry |
| NO | NO | Not installed | Continue to Step 1 |

If **temp files exist**, a previous install was interrupted. Clean them up.

### Cleanup Commands

If ghost installation detected, ask user if they want to reset. If yes:

**macOS/Linux**:
```bash
CLAUDE_DIR="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"

# Remove orphaned cache
rm -rf "$CLAUDE_DIR/plugins/cache/claude-hud"

# Remove temp files from failed installs
rm -rf "$CLAUDE_DIR/plugins/cache/temp_local_"*

# Reset registry (removes ALL plugins - warn user first!)
# Only run if user confirms they have no other plugins they want to keep:
echo '{"version": 2, "plugins": {}}' > "$CLAUDE_DIR/plugins/installed_plugins.json"
```

**Windows (PowerShell)**:
```powershell
$claudeDir = if ($env:CLAUDE_CONFIG_DIR) { $env:CLAUDE_CONFIG_DIR } else { Join-Path $HOME ".claude" }

# Remove orphaned cache
Remove-Item -Recurse -Force (Join-Path $claudeDir "plugins\cache\claude-hud") -ErrorAction SilentlyContinue

# Remove temp files
Remove-Item -Recurse -Force (Join-Path $claudeDir "plugins\cache\temp_local_*") -ErrorAction SilentlyContinue

# Reset registry (removes ALL plugins - warn user first!)
'{"version": 2, "plugins": {}}' | Set-Content (Join-Path $claudeDir "plugins\installed_plugins.json")
```

After cleanup, tell user to **restart Claude Code** and run `/plugin install claude-hud` again.

### Linux: Cross-Device Filesystem Check

**On Linux only**, if install keeps failing, check for EXDEV issue:
```bash
[ "$(df --output=source ~ /tmp 2>/dev/null | tail -2 | uniq | wc -l)" = "2" ] && echo "CROSS_DEVICE"
```

If this outputs `CROSS_DEVICE`, `/tmp` and home are on different filesystems. This causes `EXDEV: cross-device link not permitted` during installation. Workaround:
```bash
mkdir -p ~/.cache/tmp && TMPDIR=~/.cache/tmp claude /plugin install claude-hud
```

This is a [Claude Code platform limitation](https://github.com/anthropics/claude-code/issues/14799).

---

## Step 1: Detect Platform, Shell, and Runtime

**IMPORTANT**: Use the environment context values (`Platform:` and `Shell:`), not `uname -s` or ad-hoc checks. The Bash tool may report MINGW/MSYS on Windows, so branch only by the context values.

| Platform | Shell | Command Format |
|----------|-------|----------------|
| `darwin` | any | bash (macOS instructions) |
| `linux` | any | bash (Linux instructions) |
| `win32` | `bash` (Git Bash, MSYS2) | bash - use macOS/Linux instructions. Never use PowerShell commands with bash. |
| `win32` | `powershell`, `pwsh`, or `cmd` | PowerShell (use Windows + PowerShell instructions) |

---

**macOS/Linux** (Platform: `darwin` or `linux`):

1. Get plugin path (sorted by dotted numeric version, not modification time):
   ```bash
   ls -d "${CLAUDE_CONFIG_DIR:-$HOME/.claude}"/plugins/cache/claude-hud/claude-hud/*/ 2>/dev/null | awk -F/ '{ print $(NF-1) "\t" $(0) }' | sort -t. -k1,1n -k2,2n -k3,3n -k4,4n | tail -1 | cut -f2-
   ```
   If empty, the plugin is not installed. Go back to Step 0 to check for ghost installation or EXDEV issues. If Step 0 was clean, ask the user to install via `/plugin install claude-hud` first.

2. Get runtime absolute path:
   - On `darwin` or `linux`, prefer bun for performance and fall back to node:
     ```bash
     command -v bun 2>/dev/null || command -v node 2>/dev/null
     ```
   - On `win32` + `bash`, prefer node first and only fall back to bun because Bun is currently unstable for frequent statusLine invocations on Windows:
     ```bash
     command -v node 2>/dev/null || command -v bun 2>/dev/null
     ```

   If empty, stop setup and explain that the current shell cannot find `bun` or `node`.
   - On **Windows + Git Bash/MSYS2**, explicitly explain that the current Git Bash session could not find `bun` or `node`, even if Claude Code itself is installed.
   - If `winget` is available, recommend:
     ```bash
     winget install OpenJS.NodeJS.LTS
     ```
   - Otherwise ask the user to install one of these:
     - Node.js LTS from https://nodejs.org/ (recommended on Windows)
     - Bun from https://bun.sh/
   - After installation, ask the user to restart their shell and re-run `/claude-hud:setup`.

3. Verify the runtime exists:
   ```bash
   ls -la {RUNTIME_PATH}
   ```
   If it doesn't exist, re-detect or ask user to verify their installation.

4. Install the launcher. It lives outside the versioned plugin directory and resolves the newest installed version at every render, so plugin updates never break the statusline and no shell pipeline runs per render:
   ```bash
   mkdir -p "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/scripts"
   cp "{PLUGIN_DIR}/scripts/claude-hud-launcher.mjs" "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/scripts/claude-hud-launcher.mjs"
   ```
   (`{PLUGIN_DIR}` is the path found in step 1.)

5. Generate command. `{CLAUDE_DIR}` is the absolute expansion of `${CLAUDE_CONFIG_DIR:-$HOME/.claude}` (quotes around paths handle spaces):

   **When runtime is bun** - add `--env-file /dev/null` to prevent Bun from auto-loading project `.env` files:
   ```
   "{RUNTIME_PATH}" --env-file /dev/null "{CLAUDE_DIR}/scripts/claude-hud-launcher.mjs"
   ```

   **When runtime is node**:
   ```
   "{RUNTIME_PATH}" "{CLAUDE_DIR}/scripts/claude-hud-launcher.mjs"
   ```

**Windows + Git Bash** (Platform: `win32`, Shell: `bash`):

Use the macOS/Linux bash command format above, but on Windows prefer `node` first and only fall back to `bun`. Do not use PowerShell commands when the shell is bash. Claude Code invokes statusLine commands through bash, which will interpret PowerShell variables like `$env` and `$p` before PowerShell ever sees them.

**Windows + PowerShell** (Platform: `win32`, Shell: `powershell`, `pwsh`, or `cmd`):

1. Get plugin path:
   ```powershell
   $claudeDir = if ($env:CLAUDE_CONFIG_DIR) { $env:CLAUDE_CONFIG_DIR } else { Join-Path $HOME ".claude" }
   (Get-ChildItem (Join-Path $claudeDir "plugins\cache\claude-hud\claude-hud") -Directory | Where-Object { $_.Name -match '^\d+(\.\d+)+$' } | Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1).FullName
   ```
   If empty or errors, the plugin is not installed. Ask the user to install via marketplace first.

2. Get runtime absolute path (prefer node, fallback to bun on Windows):
   ```powershell
   if (Get-Command node -ErrorAction SilentlyContinue) { (Get-Command node).Source } elseif (Get-Command bun -ErrorAction SilentlyContinue) { (Get-Command bun).Source } else { Write-Error "Neither node nor bun found" }
   ```

   If neither found, stop setup and explain that the current PowerShell session cannot find `bun` or `node`.
   - If `winget` is available, recommend:
     ```powershell
     winget install OpenJS.NodeJS.LTS
     ```
   - Otherwise ask the user to install either Node.js LTS or Bun, then restart PowerShell and re-run `/claude-hud:setup`.
   - On Windows, prefer Node.js when both are available because Bun is currently unstable for repeated statusLine execution.

3. Install the launcher (resolves the newest installed version at every render — plugin updates never break the statusline, and no PowerShell process spawns per render):
   ```powershell
   $claudeDir = if ($env:CLAUDE_CONFIG_DIR) { $env:CLAUDE_CONFIG_DIR } else { Join-Path $HOME ".claude" }
   New-Item -ItemType Directory -Force (Join-Path $claudeDir "scripts") | Out-Null
   Copy-Item (Join-Path "{PLUGIN_DIR}" "scripts/claude-hud-launcher.mjs") (Join-Path $claudeDir "scripts/claude-hud-launcher.mjs") -Force
   ```
   (`{PLUGIN_DIR}` is the path found in step 1.)

4. Generate command. `{CLAUDE_DIR}` is the resolved `$claudeDir` absolute path (forward slashes are fine and avoid escaping issues):

   **When runtime is bun** - add `--env-file NUL` to prevent Bun from auto-loading project `.env` files:
   ```
   "{RUNTIME_PATH}" --env-file NUL "{CLAUDE_DIR}/scripts/claude-hud-launcher.mjs"
   ```

   **When runtime is node**:
   ```
   "{RUNTIME_PATH}" "{CLAUDE_DIR}/scripts/claude-hud-launcher.mjs"
   ```

**WSL (Windows Subsystem for Linux)**: If running in WSL, use the macOS/Linux instructions. Ensure the plugin is installed in the Linux environment (`${CLAUDE_CONFIG_DIR:-$HOME/.claude}/plugins/...`), not the Windows side.

After platform and runtime detection, detect the Python binary for use in later steps:

```bash
if command -v python3 >/dev/null 2>&1; then
  PYTHON_BIN=$(command -v python3)
elif command -v python >/dev/null 2>&1; then
  PYTHON_BIN=$(command -v python)
elif command -v py >/dev/null 2>&1; then
  PYTHON_BIN="py -3"
else
  echo "No python found — install Python 3 and re-run setup"; exit 1
fi
```

`$PYTHON_BIN` is used in Steps 3 and 5 wherever Python is invoked.

## Step 2: Test Command

Run the generated command. It should produce output (the HUD lines) within a few seconds.

- If it errors, do not proceed to Step 3.
- If it hangs for more than a few seconds, cancel and debug.
- This test catches issues like broken runtime binaries, missing plugins, or path problems.

## Step 3: Apply Configuration

Read the settings file and merge in the statusLine config, preserving all existing settings:
- **Platform `darwin` or `linux`, or Platform `win32` + Shell `bash`**: `${CLAUDE_CONFIG_DIR:-$HOME/.claude}/settings.json`
- **Platform `win32` + Shell `powershell`, `pwsh`, or `cmd`**: `settings.json` inside `$env:CLAUDE_CONFIG_DIR` when set, otherwise `Join-Path $HOME ".claude"`

If the file doesn't exist, create it. If it contains invalid JSON, report the error and do not overwrite.
If a write fails with `File has been unexpectedly modified`, re-read the file and retry the merge once.

**CRITICAL — JSON safety**: The generated command contains single quotes, double quotes, and backslashes. You MUST use a Python one-liner to write the settings file — never use the Edit tool or string concatenation, as they will corrupt the JSON.

Use this pattern to merge and write:

```bash
$PYTHON_BIN << 'PYEOF'
import json, os
path = os.path.expandvars('${CLAUDE_CONFIG_DIR:-' + os.path.expanduser('~') + '/.claude}') + '/settings.json'
try:
    with open(path) as f:
        data = json.load(f)
except FileNotFoundError:
    data = {}
data['statusLine'] = {'type': 'command', 'command': r'GENERATED_COMMAND_PLACEHOLDER', 'refreshInterval': 1}
with open(path, 'w') as f:
    json.dump(data, f, indent=2)
print('written')
PYEOF
```

Replace `GENERATED_COMMAND_PLACEHOLDER` with the actual command string (use raw string `r'...'` or escape carefully). This guarantees valid JSON regardless of what the command contains.

**`refreshInterval: 1` is required**: it makes Claude Code re-run the statusline every second so the HUD pet animates while idle (patrol, blinking). Without it the statusline only refreshes on session events.


After successfully writing the config, tell the user:

> ✅ Config written. **Please restart Claude Code now** — quit and run `claude` again in your terminal.
> Once restarted, run `/claude-hud:setup` again to complete Step 4 and verify the HUD is working.

**Windows note**: Keep the restart guidance separate from runtime installation guidance.
- If the user just installed Node.js or Bun, they should restart their shell first so `bun` or `node` is available in `PATH`.
- After `statusLine` is written successfully, they should fully quit Claude Code and launch a fresh session before judging whether the HUD setup worked.

**Note**: The generated command dynamically finds and runs the latest installed plugin version. Updates are automatic - no need to re-run setup after plugin updates. If the HUD suddenly stops working, re-run `/claude-hud:setup` to verify the plugin is still installed.

## Step 4: Optional Features

After the statusLine is applied, ask the user if they'd like to enable additional HUD features beyond the default 2-line display.

Use AskUserQuestion:
- header: "Extras"
- question: "Enable any optional HUD features? (all hidden by default)"
- multiSelect: true
- options:
  - "Tools activity" — Shows running/completed tools (◐ Edit: file.ts | ✓ Read ×3)
  - "Agents & Todos" — Shows subagent status and todo progress
  - "Session cost" — Shows estimated session cost ($0.42)
  - "Session info" — Shows session duration and config counts (CLAUDE.md, rules, MCPs)
  - "Session name" — Shows session slug or custom title from /rename
  - "Custom line" — Display a custom phrase in the HUD

**If user selects any options**, write `plugins/claude-hud/config.json` inside the Claude config directory (`${CLAUDE_CONFIG_DIR:-$HOME/.claude}` on bash, `$env:CLAUDE_CONFIG_DIR` or `Join-Path $HOME ".claude"` on PowerShell). Create directories if needed:

| Selection | Config keys |
|-----------|------------|
| Tools activity | `display.showTools: true` |
| Agents & Todos | `display.showAgents: true, display.showTodos: true` |
| Session cost | `display.showCost: true` |
| Session info | `display.showDuration: true, display.showConfigCounts: true` |
| Session name | `display.showSessionName: true` |
| Custom line | `display.customLine: "<user's text>"` — ask user for the text (max 80 chars) |

Merge with existing config if the file already exists. Only write keys the user selected — don't write `false` for unselected items (defaults handle that).

**If user selects nothing** (or picks "Other" and says skip/none), do not create a config file. The defaults are fine.

---

## Step 4.5: HUD Pet

The HUD ships with a pixel-art pet enabled by default: it patrols the statusline, reacts to session telemetry (working, errors, context pressure, quota alerts) and levels up with lifetime token usage. Two styles exist: `cat` (default) and `claude` (Clawd, the terracotta CLI mascot).

Use AskUserQuestion:
- header: "Pet"
- question: "The HUD includes an animated pet (enabled by default). Which style do you want?"
- options:
  - "Cat (default)" — british shorthair pixel cat
  - "Clawd" — the Claude Code terracotta mascot
  - "Disable the pet"

Write the choice into `plugins/claude-hud/config.json` (merge, same as Step 4): `pet.style: "claude"` for Clawd, `pet.enabled: false` to disable, nothing for the default cat.

**Petting**: inside Claude Code the user can run `/claude-hud:pet` (ships with the plugin, no install needed) — the pet reacts with a kawaii face.

**Optionally install the terminal `pet` command** (skip if the user disabled the pet, ask before installing). It does the same from any plain terminal:

**macOS/Linux** (and Windows + Git Bash):
```bash
mkdir -p "$HOME/bin"
cp "{PLUGIN_DIR}/scripts/pet" "$HOME/bin/pet"
chmod +x "$HOME/bin/pet"
command -v pet >/dev/null 2>&1 || echo 'NOTE: add $HOME/bin to PATH to use the `pet` command'
```

**Windows + PowerShell**:
```powershell
$claudeDir = if ($env:CLAUDE_CONFIG_DIR) { $env:CLAUDE_CONFIG_DIR } else { Join-Path $HOME ".claude" }
$petDir = Join-Path $claudeDir "plugins\claude-hud"
New-Item -ItemType Directory -Force $petDir | Out-Null
Copy-Item (Join-Path "{PLUGIN_DIR}" "scripts/pet.bat") (Join-Path $petDir "pet.bat") -Force
$userPath = [Environment]::GetEnvironmentVariable('Path','User')
if ($userPath -notlike "*claude-hud*") { [Environment]::SetEnvironmentVariable('Path', ($userPath.TrimEnd(';') + ';' + $petDir), 'User'); Write-Host "added to user PATH (new terminals only)" }
```

Tell the user: type `pet` in any terminal (new terminals on Windows) and watch the HUD.

---

## Step 5: Usage-Reset Notifications (Optional)

Claude HUD can fire a desktop notification + sound when your 5-hour or 7-day token quota refreshes.

Ask the user if they'd like to set up usage-reset notifications.

**If yes**, run these steps automatically (do not ask the user to run them manually):

1. Copy the notification script to `~/.claude/scripts/`:
   ```bash
   mkdir -p "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/scripts"
   plugin_dir=$(ls -d "${CLAUDE_CONFIG_DIR:-$HOME/.claude}"/plugins/cache/claude-hud/claude-hud/*/ 2>/dev/null | awk -F/ '{ print $(NF-1) "\t" $(0) }' | sort -t. -k1,1n -k2,2n -k3,3n -k4,4n | tail -1 | cut -f2-)
   cp "${plugin_dir}scripts/claude-notify.py" "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/scripts/claude-notify.py"
   ```

2. Schedule the notifier every minute (skip if already present):

   **Linux/macOS** — crontab:
   ```bash
   crontab -l 2>/dev/null | grep -q "claude-notify.py" || (crontab -l 2>/dev/null; echo "* * * * * $PYTHON_BIN $HOME/.claude/scripts/claude-notify.py") | crontab -
   ```

   **Windows** — per-user scheduled task (no Administrator needed; run it yourself, do not ask the user). Use `pythonw.exe` so no console window flashes; resolve it next to the detected `python.exe` and fall back to `python.exe` if missing:
   ```powershell
   $py = (Get-Command python).Source
   $pyw = Join-Path (Split-Path $py) "pythonw.exe"
   if (-not (Test-Path $pyw)) { $pyw = $py }
   $script = Join-Path $HOME ".claude\scripts\claude-notify.py"
   $action = New-ScheduledTaskAction -Execute $pyw -Argument "`"$script`""
   $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 1)
   $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 5) -Hidden
   Register-ScheduledTask -TaskName "claude-hud-notify" -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
   ```
   Verify with `Get-ScheduledTask -TaskName "claude-hud-notify"` (State should be `Ready`), then fire a test notification:
   ```powershell
   python "$HOME\.claude\scripts\claude-notify.py" --test
   ```

3. Enable notifications in `~/.claude/plugins/claude-hud/config.json`. The `methods` list is platform-dependent:
   ```bash
   if [ "$PLATFORM" = "linux" ]; then
     NOTIFY_METHODS='["notify-send","bell"]'
   elif [ "$PLATFORM" = "win32" ]; then
     NOTIFY_METHODS='["notify-send"]'
   else
     NOTIFY_METHODS='[]'
   fi
   ```
   Write the config using `$PYTHON_BIN`:
   ```bash
   $PYTHON_BIN << PYEOF
   import json, os
   path = os.path.join(os.path.expanduser("~"), ".claude", "plugins", "claude-hud", "config.json")
   os.makedirs(os.path.dirname(path), exist_ok=True)
   try:
       with open(path) as f:
           data = json.load(f)
   except FileNotFoundError:
       data = {}
   import sys
   methods = json.loads(os.environ.get("NOTIFY_METHODS", '["notify-send","bell"]'))
   data.setdefault("notifications", {}).update({"enabled": True, "onUsageReset": True, "methods": methods, "minutesBefore": 0})
   with open(path, "w") as f:
       json.dump(data, f, indent=2)
   print("written")
   PYEOF
   ```

**Platform notes:**
- **Linux**: requires `notify-send` (`sudo apt install libnotify-bin`) and `paplay`/`aplay` for sound
- **macOS**: uses `osascript` (built-in) — no extra install needed
- **Windows**: `notify-send` maps to a native toast notification via PowerShell — no extra install needed. Avoid `bell` alone: the scheduled task runs under `pythonw`, which has no terminal to ring

**If no**: skip this step.

---

## Step 6: Verify & Finish

**First, confirm the user has restarted Claude Code** since Step 3 wrote the config. If they haven't, ask them to restart before proceeding — the HUD cannot appear in the same session where setup was run.
 
Use AskUserQuestion:
- Question: "Setup complete! The HUD should appear below your input field. Is it working?"
- Options: "Yes, it's working" / "No, something's wrong"

**If yes**: Ask the user if they'd like to ⭐ star the claude-hud repository on GitHub to support the project. If they agree and `gh` CLI is available, first check whether their `gh` version supports `gh repo star`. If it does, run `gh repo star 501ego/claude-hud`. Otherwise fall back to `gh api -X PUT /user/starred/501ego/claude-hud`. Only run the star command if they explicitly say yes.

**If no**: Debug systematically:

1. **Restart Claude Code** (most common cause on macOS):
    - The statusLine config requires a restart to take effect
    - Quit Claude Code completely and run `claude` again, then re-run `/claude-hud:setup` to verify
    - If you've already restarted, continue below

2. **Verify config was applied**:
   - Read settings file (`${CLAUDE_CONFIG_DIR:-$HOME/.claude}/settings.json` on bash, or `settings.json` inside `$env:CLAUDE_CONFIG_DIR` when set, otherwise `Join-Path $HOME ".claude"` on PowerShell)
   - Check statusLine.command exists and looks correct
   - If command contains a hardcoded version path (not using the dynamic version-lookup command), it may be a stale config from a previous setup

3. **Test the command manually** and capture error output:
   ```bash
   {GENERATED_COMMAND} 2>&1
   ```

4. **Common issues to check**:

   **"command not found" or empty output**:
   - Runtime path might be wrong: `ls -la {RUNTIME_PATH}`
   - On macOS with mise/nvm/asdf: the absolute path may have changed after a runtime update
   - Symlinks may be stale: `command -v node` often returns a symlink that can break after version updates
   - Solution: re-detect with `command -v bun` or `command -v node`, and verify with `realpath {RUNTIME_PATH}` (or `readlink -f {RUNTIME_PATH}`) to get the true absolute path

   **"No such file or directory" for plugin**:
   - Plugin might not be installed: `ls "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/plugins/cache/claude-hud/"`
   - Solution: reinstall plugin via marketplace

   **Windows shell mismatch (for example, "bash not recognized")**:
   - Command format does not match `Platform:` + `Shell:`
   - Solution: re-run Step 1 branch logic and use the matching variant

   **Windows: PowerShell execution policy error**:
   - Run: `Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned`

   **Permission denied**:
   - Runtime not executable: `chmod +x {RUNTIME_PATH}`

   **WSL confusion**:
   - If using WSL, ensure plugin is installed in Linux environment, not Windows
   - Check: `ls "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/plugins/cache/claude-hud/"`

5. **If still stuck**: Show the user the exact command that was generated and the error, so they can report it or debug further

---

## Manual Configuration Reference

Configure claude-hud by editing `~/.claude/plugins/claude-hud/config.json` (under `$CLAUDE_CONFIG_DIR` when that is set).

### Fields

#### `lineLayout`

**Type:** `'compact' | 'expanded'`
**Default:** `'expanded'`

Controls the overall layout mode.

- `expanded` — multi-line layout with separate lines for context, usage, tools, agents, and todos.
- `compact` — single dense line: `[Model] project git:(branch) │ ctx% │ $cost │ duration`

#### `display.showDuration`

**Type:** `boolean`
**Default:** `false`

When `true`, appends the session duration (e.g. `2h 14m`) to the status line.

#### `display.showTools`

**Type:** `boolean`
**Default:** `true`

When `false`, hides it. When `true`, renders a tools activity line showing running and recently completed tools.

#### `display.showAgents`

**Type:** `boolean`
**Default:** `true`

When `false`, hides it. When `true`, renders an agents line showing active subagent tasks.

#### `display.showTodos`

**Type:** `boolean`
**Default:** `true`

When `false`, hides it. When `true`, renders a todos line showing the current in-progress todo item.

#### `display.showConfigCounts`

**Type:** `boolean`
**Default:** `true`

When `false`, hides it. When `true`, displays counts of CLAUDE.md files, rules, MCPs, and hooks in the environment.

#### `display.showCost`

**Type:** `boolean`
**Default:** `true`

Shows the session cost. Claude Code's own `cost.total_cost_usd` is used when it is on stdin; otherwise the HUD estimates it from transcript tokens and its pricing table, prefixed `~$` when the model could only be matched by family name.

#### `display.showSessionName`

**Type:** `boolean`
**Default:** `false`

When `true`, prefixes the Session line with the session name (`/rename`, `--name`, or the AI-generated title).

#### `display.showLinesChanged`

**Type:** `boolean`
**Default:** `false`

When `true`, appends `+added -removed` lines changed this session to the Session line.

#### `display.showPr`

**Type:** `boolean`
**Default:** `false`

When `true`, shows the open pull request (`#123`) or GitLab merge request (`!123`) next to the git branch, linked and marked with its review state.

#### Spend limit

Behind a Claude apps gateway with a spend limit, the usage line adds a `[$]` segment (percent, and `$used/$limit` once Claude Code v2.1.284+ sends the amounts). No setting needed.

#### `display.showUsage`

**Type:** `boolean`
**Default:** `true`

When `false`, hides the rate limit usage bars.

#### `display.showContextBar`

**Type:** `boolean`
**Default:** `true`

When `false`, hides the context usage bar.

#### `display.showModel`

**Type:** `boolean`
**Default:** `true`

When `false`, hides the model name badge.

#### `display.showProject`

**Type:** `boolean`
**Default:** `true`

When `false`, hides the project path.

#### `display.showTokenBreakdown`

**Type:** `boolean`
**Default:** `true`

When `false`, suppresses the token breakdown shown at high context usage (>85%).

### Example

```json
{
  "lineLayout": "compact",
  "display": {
    "showDuration": true,
    "showTools": true,
    "showAgents": false,
    "showTodos": true,
    "showConfigCounts": false,
    "showCost": true
  }
}
```

Place this file at `~/.claude/plugins/claude-hud/config.json`. Changes take effect on the next statusline refresh.

### Layout reference

| Value | Description |
|-------|-------------|
| `expanded` | Multi-line; each element on its own line |
| `compact` | Single line with `│` separators |

### All configurable display fields

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `lineLayout` | `'compact' \| 'expanded'` | `'expanded'` | Layout mode |
| `display.showDuration` | `boolean` | `false` | Session duration |
| `display.showTools` | `boolean` | `true` | Tools activity line |
| `display.showAgents` | `boolean` | `true` | Agents status line |
| `display.showTodos` | `boolean` | `true` | Todo progress line |
| `display.showConfigCounts` | `boolean` | `true` | Environment counts line |
| `display.showCost` | `boolean` | `true` | Session cost segment |
| `display.showSessionName` | `boolean` | `false` | Session name on the Session line |
| `display.showLinesChanged` | `boolean` | `false` | Lines added/removed this session |
| `display.showPr` | `boolean` | `false` | Open PR / MR badge next to the branch |
| `display.showUsage` | `boolean` | `true` | Rate limit usage bars |
| `display.showContextBar` | `boolean` | `true` | Context usage bar |
| `display.showModel` | `boolean` | `true` | Model name badge |
| `display.showProject` | `boolean` | `true` | Project path |
| `display.showTokenBreakdown` | `boolean` | `true` | Token breakdown at high context |
| `pet.enabled` | `boolean` | `true` | Animated pixel-art pet beside the HUD |
| `pet.style` | `'cat' \| 'claude'` | `'cat'` | Pet appearance (cat or Clawd, the CLI mascot) |
| `pet.position` | `'left' \| 'right'` | `'right'` | Which side of the HUD the pet anchors to |
| `pet.minWidth` | `number` | `80` | Hide the pet below this terminal width |
| `pet.rightMargin` | `number` | `8` | Columns kept free at the right edge |
| `pet.roamWidth` | `number` | `26` | Strip width (sprite + patrol room) |
| `pet.debug` | `boolean` | `false` | Append a width-diagnostic line |

## Subagent rows (optional)

Claude Code can render each row of the agent panel through a script. claude-hud ships one: the task, model, effort, a context bar with percent and tokens, elapsed time while running, and the current activity. Add to `settings.json`, using the same `node` and launcher paths as `statusLine`:

```json
"subagentStatusLine": {
  "type": "command",
  "command": "\"<node>\" \"<claude dir>/scripts/claude-hud-launcher.mjs\" --subagents"
}
```

Printing nothing for a task keeps Claude Code's default row, so a failure never hides the panel.
