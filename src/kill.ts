import * as vscode from 'vscode';

export async function killPidsGracefully(pids: number[]): Promise<void> {
  const unique = [...new Set(pids)].filter((p) => Number.isFinite(p) && p > 0);
  if (unique.length === 0) return;

  const failed: number[] = [];
  for (const pid of unique) {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      failed.push(pid);
    }
  }

  // Give processes a moment to exit, then SIGKILL remaining (best-effort)
  await delay(500);

  const stillRunning = unique.filter((pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  });

  const hardFailed: number[] = [];
  for (const pid of stillRunning) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      hardFailed.push(pid);
    }
  }

  if (failed.length > 0 || hardFailed.length > 0) {
    void vscode.window.showWarningMessage(
      `Some processes could not be killed (permissions?): ${[
        ...new Set([...failed, ...hardFailed]),
      ].join(', ')}`
    );
  }
}

function delay(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}
