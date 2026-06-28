import chokidar from 'chokidar';
import * as path from 'node:path';
import type { BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { DependencyGraph } from './parser';
import { DependencyGraphParser } from './parser';

export { DependencyGraphParser };
export type { DependencyGraph };

export class DependencyGraphStore {
  private graph: DependencyGraph | null = null;
  private watcher: ReturnType<typeof chokidar.watch> | undefined;
  private buildPromise: Promise<void> | null = null;

  constructor(
    private parser: DependencyGraphParser,
    private mainWindow: BrowserWindow
  ) {}

  async build(workspaceRoot: string): Promise<void> {
    // Coalesce concurrent build requests
    if (this.buildPromise) {
      await this.buildPromise;
      return;
    }
    this.buildPromise = this.parser.build().then((g) => {
      this.graph = g;
      this.broadcast();
    }).finally(() => {
      this.buildPromise = null;
    });
    await this.buildPromise;
    // workspaceRoot is used to (re)start the watcher
    void workspaceRoot; // referenced to keep param
  }

  current(): DependencyGraph | null {
    return this.graph;
  }

  /**
   * All files that depend (import) `relPath`, directly or transitively.
   */
  dependents(relPath: string, transitive = true): string[] {
    if (!this.graph) return [];
    const g = this.graph;

    if (!transitive) {
      return g.edges.filter((e) => e.to === relPath).map((e) => e.from);
    }

    // BFS backwards through the edge set
    const visited = new Set<string>();
    const queue = [relPath];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      for (const edge of g.edges) {
        if (edge.to === curr && !visited.has(edge.from)) {
          visited.add(edge.from);
          queue.push(edge.from);
        }
      }
    }
    return [...visited];
  }

  /**
   * All files that `relPath` depends on (imports), directly or transitively.
   */
  dependencies(relPath: string, transitive = true): string[] {
    if (!this.graph) return [];
    const g = this.graph;

    if (!transitive) {
      return g.edges.filter((e) => e.from === relPath).map((e) => e.to);
    }

    const visited = new Set<string>();
    const queue = [relPath];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      for (const edge of g.edges) {
        if (edge.from === curr && !visited.has(edge.to)) {
          visited.add(edge.to);
          queue.push(edge.to);
        }
      }
    }
    return [...visited];
  }

  watch(): void {
    const root = this.graph?.workspaceRoot;
    if (!root) return;

    this.watcher?.close().catch(() => undefined);

    this.watcher = chokidar.watch(root, {
      ignored: [
        /(^|[/\\])\../,                    // dotfiles
        /node_modules/,
        /\.git/,
      ],
      ignoreInitial: true,
      depth: 12,
    });

    const handleChange = (filePath: string): void => {
      if (!this.graph) return;
      this.parser.updateFile(filePath, this.graph).then((updated) => {
        this.graph = updated;
        this.broadcast();
      }).catch(() => undefined);
    };

    const handleRemove = (filePath: string): void => {
      if (!this.graph) return;
      const relPath = path.relative(root, filePath).replace(/\\/g, '/');
      this.graph = {
        ...this.graph,
        nodes: this.graph.nodes.filter((n) => n.id !== relPath),
        edges: this.graph.edges.filter((e) => e.from !== relPath && e.to !== relPath),
      };
      this.broadcast();
    };

    this.watcher
      .on('change', handleChange)
      .on('add', handleChange)
      .on('unlink', handleRemove);
  }

  dispose(): void {
    this.watcher?.close().catch(() => undefined);
    this.watcher = undefined;
  }

  private broadcast(): void {
    if (this.mainWindow.isDestroyed()) return;
    this.mainWindow.webContents.send(IPC.Graph.Updated, this.graph);
  }
}
