# Port Killer (VS Code extension)

Port Killer lists listening TCP ports, shows which process owns them, and lets you kill selected processes or bulk-kill within a directory/workspace.

> Status: early scaffold (macOS implementation first).

## Features

- Ports view (Activity Bar) showing active TCP listeners
- Per-port expansion to see owning process(es)
- Kill selected process or all processes for a port
- Kill all listeners
- Kill listeners scoped to workspace folder or a chosen directory (best-effort; relies on discovering process cwd)
- Optional auto-refresh while the Ports view is visible (configurable)

## Development

```bash
npm install
npm run compile
```

Run the extension:
- Open this folder in VS Code
- Press `F5` (Run Extension)

## Notes

- Port detection uses `lsof` on macOS.
- Process `cwd` is best-effort and may require permissions; if `cwd` cannot be determined, directory-scoped kill will skip that process.

## Settings

- `portKiller.autoRefreshIntervalMs`: Auto-refresh interval (ms) while the Ports view is visible. Set to `0` to disable.
