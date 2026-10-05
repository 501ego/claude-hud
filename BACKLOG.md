# Backlog

## Windows notifications without PowerShell

**Status:** pending, notifications disabled on the author's machine (2026-10-05).

`scripts/claude-notify.py` shells out to `powershell` for both the Windows toast
(`notify_desktop`) and the sound (`play_sound`). On machines where PowerShell is
unavailable or blocked, the notifier exits cleanly and nothing is shown or heard.
The scheduled task `claude-hud-notify` was removed and
`notifications.enabled` set to `false` until this is solved.

Also unverified: the toast uses AppId `'Claude Code'`, which is not a registered
AppUserModelID; Windows may drop such toasts silently even when PowerShell works.

Options to evaluate:

- Python-native toast via WinRT bindings (`winrt-Windows.UI.Notifications`) —
  needs a pip dependency and a registered AppId.
- Sound via `winsound.PlaySound` (stdlib, `.wav` only) instead of PowerShell
  `MediaPlayer`; the bundled `faa.mp3` would need a `.wav` copy.
- `msg.exe` / balloon fallback for a dependency-free visible alert.

Done when: a reset notification is seen and heard on Windows with no PowerShell
process involved, and `setup.md` documents the chosen method.
