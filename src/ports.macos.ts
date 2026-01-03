import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface ProcessInfo {
  pid: number;
  command: string;
  user?: string;
  port: number;
  cwd?: string;
}

/**
 * macOS implementation: uses lsof.
 *
 * - Lists TCP listeners: `lsof -nP -iTCP -sTCP:LISTEN`
 * - Best-effort resolves cwd: `lsof -a -p <pid> -d cwd -Fn`
 */
export async function getListeningPortsMacos(): Promise<Map<number, ProcessInfo[]>> {
  const listeners = await listTcpListeners();

  // Resolve cwd best-effort (many processes will fail due to permissions).
  for (const info of listeners) {
    info.cwd = await getCwdForPid(info.pid);
  }

  const byPort = new Map<number, ProcessInfo[]>();
  for (const info of listeners) {
    const existing = byPort.get(info.port);
    if (existing) existing.push(info);
    else byPort.set(info.port, [info]);
  }

  return byPort;
}

async function listTcpListeners(): Promise<ProcessInfo[]> {
  const { stdout } = await execFileAsync('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN']);
  const lines = stdout.split(/\r?\n/).filter(Boolean);
  if (lines.length === 0) return [];

  // Skip header row
  const rows = lines.slice(1);
  const results: ProcessInfo[] = [];

  for (const row of rows) {
    // COMMAND PID USER FD TYPE DEVICE SIZE/OFF NODE NAME
    // NAME includes the address/port like "*:3000 (LISTEN)"
    const parts = row.trim().split(/\s+/);
    if (parts.length < 9) continue;

    const command = parts[0];
    const pid = Number(parts[1]);
    const user = parts[2];
    const name = parts.slice(8).join(' ');
    const port = extractPort(name);
    if (!Number.isFinite(pid) || port === undefined) continue;

    results.push({ pid, command, user, port });
  }

  return results;
}

function extractPort(name: string): number | undefined {
  // Examples:
  // "*:3000 (LISTEN)"
  // "127.0.0.1:5173 (LISTEN)"
  // "[::1]:8000 (LISTEN)"
  const match = name.match(/:(\d+)\s*\(LISTEN\)/);
  if (!match) return undefined;
  const port = Number(match[1]);
  if (!Number.isFinite(port)) return undefined;
  return port;
}

async function getCwdForPid(pid: number): Promise<string | undefined> {
  try {
    const { stdout } = await execFileAsync('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn']);
    // Output format includes lines like:
    // p1234
    // fcwd
    // n/Users/name/project
    const line = stdout.split(/\r?\n/).find((l) => l.startsWith('n/'));
    if (!line) return undefined;
    return line.slice(1).trim();
  } catch {
    return undefined;
  }
}
