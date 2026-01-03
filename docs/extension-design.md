# Port Killer — Extension Design (Quick Doc)

## Goal

Provide a **Docker-extension-like** experience for managing local dev ports:

- Show **all listening ports**.
- Show **what is using each port** (process name, PID, user, cwd).
- Provide safe, explicit actions to **kill** selected processes:
  - Kill selected
  - Kill all (visible/discovered)
  - Kill “directory exclusive” (kill only processes whose cwd is under a chosen folder or the current workspace folder)

## UX / Visual Model (inspired by Docker)

### Placement

- **Activity Bar container**: “Port Killer”
- **Primary view**: “Ports”

### Tree Structure

- Top-level nodes: one node per **port** (sorted ascending)
  - Label: `3000`
  - Description: `node (pid 12345)` (first owning process)
  - Icon: default tree icon (can be customized later)
- Child nodes: one per **process** bound to that port
  - Label: `node (pid 12345)`
  - Description: `username · /path/to/cwd` (when available)
  - Tooltip: PID, command, user, port, cwd

### Actions

- View title actions:
  - **Refresh**
  - **Kill All Listening Ports** (modal confirmation)
  - **Kill Listening Ports In Workspace** (modal confirmation)
- Context menu actions:
  - On a **process** node: Kill Selected
  - On a **port** node: Kill Selected (kills all processes owning that port)

### Safety

- Bulk destructive operations always require a **modal confirmation**.
- Killing is performed as:
  - `SIGTERM` then (after short delay) best-effort `SIGKILL` if still running.
- Permission failures show a warning indicating which PIDs could not be killed.

## “Directory Exclusive” Definition

A process is considered “in directory” if its resolved working directory `cwd` is under the chosen directory path.

- If `cwd` cannot be resolved, directory-scoped kill **skips** that process.
- Matching is prefix-based on normalized paths.

## Implementation Plan

### Data Sources

- macOS: `lsof`
  - Listening ports: `lsof -nP -iTCP -sTCP:LISTEN`
  - Best-effort cwd: `lsof -a -p <pid> -d cwd -Fn`
- Linux (later): `ss -ltnp` or `lsof`
- Windows (later): `netstat -ano` + process query

### Extension Components

- Tree view via `TreeDataProvider`
- Commands:
  - `portKiller.refresh`
  - `portKiller.killSelected`
  - `portKiller.killAll`
  - `portKiller.killInWorkspace`
  - `portKiller.killInDirectory`

### Non-goals (initial MVP)

- No port forwarding, tunneling, or container integration
- No custom theming beyond VS Code defaults
- No background polling (manual refresh only)
