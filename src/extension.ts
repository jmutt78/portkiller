import * as vscode from 'vscode';
import { killPidsGracefully } from './kill';
import { getListeningPortsMacos, type ProcessInfo } from './ports.macos';

type TreeNode = PortNode | ProcessNode;

class PortNode extends vscode.TreeItem {
  readonly kind = 'port' as const;
  constructor(public readonly port: number, public readonly processes: ProcessInfo[]) {
    super(`${port}`, vscode.TreeItemCollapsibleState.Collapsed);
    const primary = processes[0];
    this.description = primary ? `${primary.command} (pid ${primary.pid})` : '';
    this.contextValue = 'portKillerPort';
  }
}

class ProcessNode extends vscode.TreeItem {
  readonly kind = 'process' as const;
  constructor(public readonly info: ProcessInfo) {
    super(`${info.command} (pid ${info.pid})`, vscode.TreeItemCollapsibleState.None);
    this.description = `${info.user ?? ''}${info.cwd ? ` · ${info.cwd}` : ''}`.trim();
    this.tooltip = new vscode.MarkdownString(
      `**PID:** ${info.pid}\n\n` +
        `**Command:** ${info.command}\n\n` +
        `**User:** ${info.user ?? 'unknown'}\n\n` +
        `**Port:** ${info.port}\n\n` +
        `**CWD:** ${info.cwd ?? 'unknown'}`
    );
    this.contextValue = 'portKillerProcess';
  }
}

class PortsTreeDataProvider implements vscode.TreeDataProvider<TreeNode> {
  private readonly onDidChangeTreeDataEmitter = new vscode.EventEmitter<void>();
  onDidChangeTreeData = this.onDidChangeTreeDataEmitter.event;

  private ports: Map<number, ProcessInfo[]> = new Map();

  getAllProcesses(): ProcessInfo[] {
    return [...this.ports.values()].flat();
  }

  refresh() {
    this.onDidChangeTreeDataEmitter.fire();
  }

  async reload() {
    this.ports = await getListeningPortsMacos();
    this.refresh();
  }

  getTreeItem(element: TreeNode): vscode.TreeItem {
    return element;
  }

  async getChildren(element?: TreeNode): Promise<TreeNode[]> {
    if (!element) {
      if (this.ports.size === 0) {
        await this.reload();
      }
      return [...this.ports.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([port, processes]) => new PortNode(port, processes));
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
  context.subscriptions.push(vscode.window.registerTreeDataProvider('portKiller.ports', provider));

  context.subscriptions.push(
    vscode.commands.registerCommand('portKiller.refresh', async () => {
      await provider.reload();
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('portKiller.killSelected', async (node?: TreeNode) => {
      if (!node) {
        vscode.window.showInformationMessage('Select a port or process to kill.');
        return;
      }

      const pids =
        node.kind === 'process' ? [node.info.pid] : [...new Set(node.processes.map((p) => p.pid))];

      await killPidsGracefully(pids);
      await provider.reload();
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

      await provider.reload();
      const pids = provider.getAllProcesses().map((p) => p.pid);
      await killPidsGracefully([...new Set(pids)]);
      await provider.reload();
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
  const normalizedDir = directory.endsWith('/') ? directory : `${directory}/`;
  const normalizedCandidate = candidate.endsWith('/') ? candidate : `${candidate}/`;
  return normalizedCandidate.startsWith(normalizedDir);
}

export function deactivate() {}
