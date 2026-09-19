import chokidar from 'chokidar';
import { guardWatcher } from '../core/watch-guard';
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
  /** Serialises graph mutations. Each watcher event used to read `this.graph`
   *  as a snapshot and overwrite it when its async updateFile resolved — so
   *  concurrent file changes (a branch switch, a bulk edit) raced and the
   *  last writer CLOBBERED every other file's update. Chaining makes each task
   *  build on the latest graph. */
  private updateChain: Promise<void> = Promise.resolve();
  /** Trailing-debounce timer so a burst of file changes broadcasts the full
   *  graph to the renderer ONCE, not once per changed file. */
  private broadcastTimer: ReturnType<typeof setTimeout> | null = null;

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
   * The workspace's most-imported files — the repo's load-bearing walls.
   * Cheap centrality (in-degree over the import graph) that gives the agent
   * an Aider-style "start here" signal without a full symbol map's token
   * cost. Returns "path ← N importers" lines, highest first.
   */
  coreFiles(limit = 8): string[] {
    if (!this.graph) return [];
    const inDegree = new Map<string, number>();
    for (const e of this.graph.edges) {
      inDegree.set(e.to, (inDegree.get(e.to) ?? 0) + 1);
    }
    return [...inDegree.entries()]
      .filter(([, n]) => n >= 2)
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([file, n]) => `${file} ← ${n} importers`);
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

    this.watcher = guardWatcher(
      chokidar.watch(root, {
      ignored: [
        /(^|[/\\])\../,                    // dotfiles
        /node_modules/,
        /\.git/,
      ],
      ignoreInitial: true,
      depth: 12,
    }),
      'dependency graph'
    );

    const handleChange = (filePath: string): void => {
      this.enqueue((g) => this.parser.updateFile(filePath, g));
    };

    const handleRemove = (filePath: string): void => {
      const relPath = path.relative(root, filePath).replace(/\\/g, '/');
      this.enqueue((g) => ({
        ...g,
        nodes: g.nodes.filter((n) => n.id !== relPath),
        edges: g.edges.filter((e) => e.from !== relPath && e.to !== relPath),
      }));
    };

    this.watcher
      .on('change', handleChange)
      .on('add', handleChange)
      .on('unlink', handleRemove);
  }

  dispose(): void {
    this.watcher?.close().catch(() => undefined);
    this.watcher = undefined;
    if (this.broadcastTimer) {
      clearTimeout(this.broadcastTimer);
      this.broadcastTimer = null;
    }
  }

  /** Apply a graph mutation on the serialised chain, then debounce-broadcast. */
  private enqueue(
    task: (g: DependencyGraph) => DependencyGraph | Promise<DependencyGraph>
  ): void {
    this.updateChain = this.updateChain.then(async () => {
      if (!this.graph) return;
      try {
        this.graph = await task(this.graph);
        this.scheduleBroadcast();
      } catch {
        /* a single file's parse failure must not break the chain */
      }
    });
  }

  /** Trailing debounce — coalesce a burst of mutations into one broadcast. */
  private scheduleBroadcast(): void {
    if (this.broadcastTimer) clearTimeout(this.broadcastTimer);
    this.broadcastTimer = setTimeout(() => {
      this.broadcastTimer = null;
      this.broadcast();
    }, 300);
  }

  private broadcast(): void {
    if (this.mainWindow.isDestroyed()) return;
    this.mainWindow.webContents.send(IPC.Graph.Updated, this.graph);
  }
}
