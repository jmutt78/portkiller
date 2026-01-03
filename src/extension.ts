import * as vscode from 'vscode';
import * as os from 'node:os';
import * as path from 'node:path';
import { killPidsGracefully } from './kill';
import { getListeningPortsMacos, type ProcessInfo } from './ports.macos';

type ScopeKey = 'workspace' | 'outside' | 'unknown';
type TreeNode = ScopeNode | CommandNode | PortNode | ProcessNode;

class ScopeNode extends vscode.TreeItem {
  readonly kind = 'scope' as const;
  constructor(
    public readonly scopeKey: ScopeKey,
    public readonly commandCount: number,
    public readonly portCount: number,
    public readonly processCount: number,
    workspaceAvailable: boolean
  ) {
    const label =
      scopeKey === 'workspace'
        ? workspaceAvailable
          ? 'Workspace'
          : 'Workspace (none open)'
        : scopeKey === 'outside'
        ? 'Outside'
        : 'Unknown CWD';

    super(label, vscode.TreeItemCollapsibleState.Collapsed);
    this.description = `${portCount} port${portCount === 1 ? '' : 's'} · ${processCount} proc${
      processCount === 1 ? '' : 's'
    }`;
    this.contextValue = 'portKillerScope';

    this.iconPath =
      scopeKey === 'workspace'
        ? new vscode.ThemeIcon('folder')
        : scopeKey === 'outside'
        ? new vscode.ThemeIcon('cloud')
        : new vscode.ThemeIcon('question');
  }
}

class CommandNode extends vscode.TreeItem {
  readonly kind = 'command' as const;
  constructor(
    public readonly scopeKey: ScopeKey,
    public readonly commandName: string,
    public readonly portCount: number,
    public readonly processCount: number,
    public readonly dirSummary: string
  ) {
    super(commandName, vscode.TreeItemCollapsibleState.Collapsed);
    this.description = `${dirSummary} · ${portCount} port${
      portCount === 1 ? '' : 's'
    } · ${processCount} proc${processCount === 1 ? '' : 's'}`;
    this.contextValue = 'portKillerCommand';
    this.iconPath = new vscode.ThemeIcon('terminal');
  }
}

class PortNode extends vscode.TreeItem {
  readonly kind = 'port' as const;
  constructor(
    public readonly scopeKey: ScopeKey,
    public readonly commandName: string,
    public readonly port: number,
    public readonly processes: ProcessInfo[],
    public readonly dirSummary: string
  ) {
    super(`:${port}`, vscode.TreeItemCollapsibleState.Collapsed);
    const count = processes.length;
    this.description = `${dirSummary} · ${count} proc${count === 1 ? '' : 's'}`;
    this.contextValue = 'portKillerPort';
    this.iconPath = new vscode.ThemeIcon('plug');
  }
}

class ProcessNode extends vscode.TreeItem {
  readonly kind = 'process' as const;
  constructor(public readonly info: ProcessInfo) {
    super(`pid ${info.pid}`, vscode.TreeItemCollapsibleState.None);
    this.description = `${info.user ?? ''}${info.cwd ? ` · ${formatCwd(info.cwd)}` : ''}`.trim();
    this.tooltip = new vscode.MarkdownString(
      `**PID:** ${info.pid}\n\n` +
        `**Command:** ${info.command}\n\n` +
        `**User:** ${info.user ?? 'unknown'}\n\n` +
        `**Port:** ${info.port}\n\n` +
        `**CWD:** ${info.cwd ?? 'unknown'}`
    );
    this.contextValue = 'portKillerProcess';
    this.iconPath = new vscode.ThemeIcon('gear');
  }
}

class PortsTreeDataProvider implements vscode.TreeDataProvider<TreeNode> {
  private readonly onDidChangeTreeDataEmitter = new vscode.EventEmitter<void>();
  onDidChangeTreeData = this.onDidChangeTreeDataEmitter.event;

  private readonly scopeOrder: ScopeKey[] = ['workspace', 'outside', 'unknown'];
  private byScope: Map<ScopeKey, Map<string, Map<number, ProcessInfo[]>>> = new Map();
  private workspaceRoots: string[] = [];

  getAllProcesses(): ProcessInfo[] {
    return [...this.byScope.values()].flatMap((byCommand) =>
      [...byCommand.values()].flatMap((byPort) => [...byPort.values()].flat())
    );
  }

  getProcessesForCommand(scopeKey: ScopeKey, commandName: string): ProcessInfo[] {
    const byCommand = this.byScope.get(scopeKey);
    const ports = byCommand?.get(commandName);
    if (!ports) return [];
    return [...ports.values()].flat();
  }

  hasWorkspace(): boolean {
    return this.workspaceRoots.length > 0;
  }

  refresh() {
    this.onDidChangeTreeDataEmitter.fire();
  }

  async reload() {
    const byPort = await getListeningPortsMacos();
    this.workspaceRoots = getWorkspaceRoots();
    this.byScope = groupByScope(byPort, this.workspaceRoots);
    this.refresh();
  }

  getTreeItem(element: TreeNode): vscode.TreeItem {
    return element;
  }

  async getChildren(element?: TreeNode): Promise<TreeNode[]> {
    if (!element) {
      if (this.byScope.size === 0) {
        await this.reload();
      }

      return this.scopeOrder.map((scopeKey) => {
        const byCommand = this.byScope.get(scopeKey) ?? new Map();
        const commandCount = byCommand.size;
        const { portCount, processCount } = summarizeByCommand(byCommand);
        return new ScopeNode(scopeKey, commandCount, portCount, processCount, this.hasWorkspace());
      });
    }

    if (element.kind === 'scope') {
      const byCommand = this.byScope.get(element.scopeKey);
      if (!byCommand || byCommand.size === 0) return [];

      const rows = [...byCommand.entries()].map(([commandName, ports]) => {
        const portCount = ports.size;
        const processes = [...ports.values()].flat();
        const processCount = processes.length;
        const dirSummary = summarizeDirectories(processes);
        return { commandName, ports, portCount, processCount, dirSummary };
      });

      rows.sort((a, b) => {
        if (b.portCount !== a.portCount) return b.portCount - a.portCount;
        if (b.processCount !== a.processCount) return b.processCount - a.processCount;
        return a.commandName.localeCompare(b.commandName);
      });

      return rows.map(
        (r) =>
          new CommandNode(
            element.scopeKey,
            r.commandName,
            r.portCount,
            r.processCount,
            r.dirSummary
          )
      );
    }

    if (element.kind === 'command') {
      const ports = this.byScope.get(element.scopeKey)?.get(element.commandName);
      if (!ports) return [];
      return [...ports.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(
          ([port, processes]) =>
            new PortNode(
              element.scopeKey,
              element.commandName,
              port,
              processes,
              summarizeDirectories(processes)
            )
        );
    }

    if (element.kind === 'port') {
      return element.processes
        .slice()
        .sort((a, b) => a.pid - b.pid)
        .map((p) => new ProcessNode(p));
    }

    return [];
  }
}

export async function activate(context: vscode.ExtensionContext) {
  const provider = new PortsTreeDataProvider();

  const treeView = vscode.window.createTreeView('portKiller.ports', {
    treeDataProvider: provider,
  });
  context.subscriptions.push(treeView);

  let reloadPromise: Promise<void> | undefined;
  const safeReload = async () => {
    if (reloadPromise) return reloadPromise;
    reloadPromise = provider.reload().finally(() => {
      reloadPromise = undefined;
    });
    return reloadPromise;
  };

  let autoRefreshTimer: NodeJS.Timeout | undefined;
  const stopAutoRefresh = () => {
    if (autoRefreshTimer) clearInterval(autoRefreshTimer);
    autoRefreshTimer = undefined;
  };

  const startAutoRefresh = () => {
    stopAutoRefresh();
    const cfg = vscode.workspace.getConfiguration('portKiller');
    const intervalMs = cfg.get<number>('autoRefreshIntervalMs', 0);
    if (!intervalMs || intervalMs <= 0) return;
    autoRefreshTimer = setInterval(() => {
      if (!treeView.visible) return;
      void safeReload();
    }, intervalMs);
  };

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('portKiller.autoRefreshIntervalMs')) {
        if (treeView.visible) startAutoRefresh();
        else stopAutoRefresh();
      }
    })
  );

  context.subscriptions.push(
    treeView.onDidChangeVisibility((e) => {
      if (e.visible) {
        void safeReload();
        startAutoRefresh();
      } else {
        stopAutoRefresh();
      }
    })
  );

  // If the view starts out visible (rare), ensure we start polling.
  if (treeView.visible) {
    void safeReload();
    startAutoRefresh();
  }

  context.subscriptions.push(
    vscode.commands.registerCommand('portKiller.refresh', async () => {
      await safeReload();
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('portKiller.killSelected', async (node?: TreeNode) => {
      if (!node) {
        vscode.window.showInformationMessage('Select a command, port, or process to kill.');
        return;
      }

      const pids = (() => {
        if (node.kind === 'process') return [node.info.pid];
        if (node.kind === 'port') return [...new Set(node.processes.map((p) => p.pid))];
        if (node.kind === 'command') {
          return [
            ...new Set(
              provider.getProcessesForCommand(node.scopeKey, node.commandName).map((p) => p.pid)
            ),
          ];
        }
        return [];
      })();

      await killPidsGracefully(pids);
      await safeReload();
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('portKiller.killAll', async () => {
      const confirm = await vscode.window.showWarningMessage(
        'Kill ALL listening processes discovered by Port Killer?',
        { modal: true },
        'Kill All'
      );
      if (confirm !== 'Kill All') return;

      await safeReload();
      const pids = provider.getAllProcesses().map((p) => p.pid);
      await killPidsGracefully([...new Set(pids)]);
      await safeReload();
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('portKiller.killInWorkspace', async () => {
      const ws = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      if (!ws) {
        vscode.window.showInformationMessage('No workspace folder is open.');
        return;
      }
      await killByDirectory(provider, ws);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('portKiller.killInDirectory', async () => {
      const pick = await vscode.window.showOpenDialog({
        canSelectFolders: true,
        canSelectFiles: false,
        canSelectMany: false,
        openLabel: 'Kill Ports In This Directory',
      });
      if (!pick?.[0]) return;
      await killByDirectory(provider, pick[0].fsPath);
    })
  );
}

async function killByDirectory(provider: PortsTreeDataProvider, directory: string) {
  await provider.reload();
  const all = provider.getAllProcesses();
  const inDir = all.filter((p) => (p.cwd ? isUnderDirectory(p.cwd, directory) : false));
  if (inDir.length === 0) {
    vscode.window.showInformationMessage('No listening processes found in that directory.');
    return;
  }

  const confirm = await vscode.window.showWarningMessage(
    `Kill ${inDir.length} listening process(es) scoped to:\n${directory}`,
    { modal: true },
    'Kill'
  );
  if (confirm !== 'Kill') return;

  await killPidsGracefully([...new Set(inDir.map((p) => p.pid))]);
  await provider.reload();
}

function isUnderDirectory(candidate: string, directory: string) {
  const normalizedDir = normalizeDir(directory);
  const normalizedCandidate = normalizeDir(candidate);
  return normalizedCandidate.startsWith(normalizedDir);
}

function getWorkspaceRoots(): string[] {
  const folders = vscode.workspace.workspaceFolders;
  if (!folders || folders.length === 0) return [];
  return folders.map((f) => normalizeDir(f.uri.fsPath));
}

function normalizeDir(p: string): string {
  const resolved = path.resolve(p);
  return resolved.endsWith(path.sep) ? resolved : resolved + path.sep;
}

function summarizeByCommand(byCommand: Map<string, Map<number, ProcessInfo[]>>): {
  portCount: number;
  processCount: number;
} {
  let portCount = 0;
  let processCount = 0;
  for (const ports of byCommand.values()) {
    portCount += ports.size;
    for (const procs of ports.values()) processCount += procs.length;
  }
  return { portCount, processCount };
}

function groupByScope(
  byPort: Map<number, ProcessInfo[]>,
  workspaceRoots: string[]
): Map<ScopeKey, Map<string, Map<number, ProcessInfo[]>>> {
  const result = new Map<ScopeKey, Map<string, Map<number, ProcessInfo[]>>>();
  result.set('workspace', new Map());
  result.set('outside', new Map());
  result.set('unknown', new Map());

  for (const [port, processes] of byPort.entries()) {
    for (const proc of processes) {
      const scopeKey = classifyScope(proc, workspaceRoots);
      const byCommand = result.get(scopeKey)!;
      const cmd = proc.command || 'unknown';
      let ports = byCommand.get(cmd);
      if (!ports) {
        ports = new Map();
        byCommand.set(cmd, ports);
      }
      const existing = ports.get(port);
      if (existing) existing.push(proc);
      else ports.set(port, [proc]);
    }
  }

  return result;
}

function classifyScope(proc: ProcessInfo, workspaceRoots: string[]): ScopeKey {
  if (!proc.cwd) return 'unknown';
  if (workspaceRoots.length === 0) return 'outside';

  const cwdNormalized = normalizeDir(proc.cwd);
  for (const root of workspaceRoots) {
    if (cwdNormalized.startsWith(root)) return 'workspace';
  }
  return 'outside';
}

function formatCwd(cwd: string): string {
  const home = os.homedir();
  let p = cwd;
  if (home && (p === home || p.startsWith(home + path.sep))) {
    p = '~' + p.slice(home.length);
  }

  const parts = p.split(/[\\/]+/).filter(Boolean);
  if (parts.length <= 3) return p;
  const tail = parts.slice(-2).join('/');
  return `…/${tail}`;
}

function summarizeDirectories(processes: ProcessInfo[]): string {
  const cwds = processes.map((p) => p.cwd).filter((c): c is string => Boolean(c));
  if (cwds.length === 0) return 'unknown';

  const counts = new Map<string, number>();
  for (const cwd of cwds) {
    const key = formatCwd(cwd);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const sorted = [...counts.entries()].sort((a, b) => {
    if (b[1] !== a[1]) return b[1] - a[1];
    return a[0].localeCompare(b[0]);
  });

  const [topDir, topCount] = sorted[0];
  if (sorted.length === 1) return topDir;

  const total = cwds.length;
  // If one directory dominates, show it plus “+N more”.
  if (topCount / total >= 0.6) {
    return `${topDir} +${sorted.length - 1} more`;
  }

  return `${sorted.length} dirs`;
}

export function deactivate() {}
