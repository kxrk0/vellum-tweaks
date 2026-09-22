import { spawn } from 'node:child_process';
import { cjsFilename } from '../core/module-dir';
import { guardChild } from '../core/watch-guard';
import type { ChildProcess } from 'node:child_process';
import * as path from 'node:path';
import * as fs from 'node:fs';
import { createRequire } from 'node:module';

// ── Protocol types ───────────────────────────────────────────────────────────

export interface NavigationTree {
  text: string;
  kind: string;
  kindModifiers: string;
  spans: Array<{ start: { line: number; offset: number }; end: { line: number; offset: number } }>;
  nameSpan?: { start: { line: number; offset: number }; end: { line: number; offset: number } };
  childItems?: NavigationTree[];
}

export interface NavigationItem {
  name: string;
  kind: string;
  kindModifiers: string;
  matchKind: string;
  isCaseSensitive: boolean;
  file: string;
  start: { line: number; offset: number };
  end: { line: number; offset: number };
  containerName?: string;
  containerKind?: string;
}

export interface DefinitionInfo {
  file: string;
  start: { line: number; offset: number };
  end: { line: number; offset: number };
  contextStart?: { line: number; offset: number };
  contextEnd?: { line: number; offset: number };
}

export interface ReferenceInfo {
  file: string;
  start: { line: number; offset: number };
  end: { line: number; offset: number };
  lineText: string;
  isWriteAccess: boolean;
  isDefinition: boolean;
}

export interface QuickInfo {
  kind: string;
  kindModifiers: string;
  start: { line: number; offset: number };
  end: { line: number; offset: number };
  displayString: string;
  documentation?: Array<{ text: string; kind: string }>;
  tags?: Array<{ name: string; text?: Array<{ text: string; kind: string }> }>;
}

export interface TextChange {
  start: { line: number; offset: number };
  end: { line: number; offset: number };
  newText: string;
}

export interface RenameLocation {
  file: string;
  locs: Array<{
    start: { line: number; offset: number };
    end: { line: number; offset: number };
    prefixText?: string;
    suffixText?: string;
    contextStart?: { line: number; offset: number };
    contextEnd?: { line: number; offset: number };
  }>;
}

export interface CallHierarchyItem {
  name: string;
  kind: string;
  file: string;
  span: { start: { line: number; offset: number }; end: { line: number; offset: number } };
  selectionSpan: { start: { line: number; offset: number }; end: { line: number; offset: number } };
}

export interface CallHierarchyIncomingCall {
  from: CallHierarchyItem;
  fromSpans: Array<{ start: { line: number; offset: number }; end: { line: number; offset: number } }>;
}

export interface CallHierarchyOutgoingCall {
  to: CallHierarchyItem;
  fromSpans: Array<{ start: { line: number; offset: number }; end: { line: number; offset: number } }>;
}

export interface FileDiagnostic {
  /** 1-based line. */
  line: number;
  text: string;
  code?: number;
}

// ── TsServerHost ─────────────────────────────────────────────────────────────

type PendingEntry = {
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
  command: string;
};

/**
 * A path inside the app's OWN package, for `createRequire` to walk up from
 * when this module is loaded as ESM and `__filename` does not exist.
 *
 * `VELLUM_RESOURCES_DIR` is `<app>/resources`, so its parent is the package
 * root and `node_modules` sits beside it — in a published install that is
 * where npm put `typescript`, which this package depends on outright.
 */
function appPackageAnchor(): string | null {
  const resources = process.env['VELLUM_RESOURCES_DIR'];
  return resources ? path.join(path.dirname(resources), 'package.json') : null;
}

export class TsServerHost {
  private proc: ChildProcess | null = null;
  /**
   * The tsserver this host actually spawned.
   *
   * Which COPY answered is the fact that was wrong: the workspace's own and
   * the one the app ships are both valid, and under ESM the second could not
   * be resolved at all while the failure looked exactly like a project with
   * no TypeScript. `vellum doctor` reports it for that reason.
   */
  private resolvedPath: string | null = null;
  private seq = 0;
  private pending = new Map<number, PendingEntry>();
  private buffer = '';
  private workspaceRoot: string | null = null;

  // ── Lifecycle ──────────────────────────────────────────────────────────────

  async start(workspaceRoot: string): Promise<void> {
    this.workspaceRoot = workspaceRoot;

    // Resolve tsserver path — prefer the workspace's own TypeScript (matches
    // the project's language version), fall back to the copy the app ships.
    // require.resolve walks node_modules up from the BUNDLED main file, so it
    // stays correct wherever electron-vite puts __dirname (the old relative
    // ../../.. walk broke after bundling and silently killed the fallback).
    const tsserverPaths = [
      path.join(workspaceRoot, 'node_modules', 'typescript', 'lib', 'tsserver.js'),
    ];
    // `cjsFilename()` and not `__filename`: the CLI loads this module as ESM,
    // where the bare global is a ReferenceError that lands in the catch below
    // — so the copy the app ships was never found there, under a comment
    // blaming a bundle without typescript.
    // Where to walk node_modules up FROM, under both builds.
    //
    // The `cjsFilename()` guard above stopped a ReferenceError and did NOT
    // restore the fallback: it answers null under ESM, so the whole branch was
    // skipped and the copy the app ships stayed unreachable from a terminal.
    // Measured once the CLI actually built an `LspHost` — in a project with
    // its own TypeScript the outline came back; in one without, `read_file`
    // cut 1,200 lines and offered no shape at all, because tsserver never
    // started.
    //
    // TOLD, not guessed, the rule `bundledResourcesDir` states for the same
    // question one subsystem over: the CLI's bin shim declares
    // `VELLUM_RESOURCES_DIR` beside the app's own `package.json`, and
    // `createRequire` needs only a path to derive a directory from — the file
    // itself need not exist.
    const here = cjsFilename() ?? appPackageAnchor();
    if (here) {
      try {
        tsserverPaths.push(createRequire(here).resolve('typescript/lib/tsserver.js'));
      } catch {
        /* app bundle without typescript — workspace copy is the only option */
      }
    }

    const tsserverPath = tsserverPaths.find((p) => fs.existsSync(p));
    if (!tsserverPath) {
      throw new Error('tsserver not found — install typescript in the project.');
    }
    this.resolvedPath = tsserverPath;

    this.proc = guardChild(
      spawn(process.execPath, [tsserverPath, '--useInferredProjectPerProjectRoot'], {
      cwd: workspaceRoot,
      stdio: ['pipe', 'pipe', 'pipe'],
      // process.execPath is Electron here, not node — without
      // ELECTRON_RUN_AS_NODE it boots as a GUI app (single-instance lock
      // kicks in) and exits immediately instead of running tsserver.
      env: { ...process.env, TSS_LOG: '', ELECTRON_RUN_AS_NODE: '1' }
    }),
      'tsserver'
    );

    this.proc.stdout?.setEncoding('utf-8');
    this.proc.stdout?.on('data', (chunk: string) => this.onData(chunk));
    this.proc.stderr?.on('data', () => {
      // tsserver writes diagnostic noise to stderr — swallow it.
    });

    this.proc.on('exit', () => {
      // Reject all pending requests.
      for (const [, entry] of this.pending) {
        entry.reject(new Error('tsserver process exited'));
      }
      this.pending.clear();
      this.proc = null;
    });

    // Handshake: configure the server.
    await this.send('configure', {
      hostInfo: 'vellum-code',
      preferences: {
        includeInlayParameterNameHints: 'none',
        includeCompletionsForModuleExports: false,
        allowIncompleteCompletions: false
      }
    });

    await this.send('compilerOptionsForInferredProjects', {
      options: {
        target: 'ES2022',
        module: 'CommonJS',
        strict: true,
        esModuleInterop: true,
        allowJs: true,
        checkJs: false,
        resolveJsonModule: true
      }
    });
  }

  async stop(): Promise<void> {
    // Captured BEFORE the await, because the `exit` request below is what
    // makes the process leave — and its own close handler nulls the field
    // while this is still suspended. Reading `this.proc` in the `finally`
    // therefore threw `Cannot read properties of null (reading 'kill')` on
    // the ORDINARY path, measured against a server that was still running
    // a millisecond earlier. Both callers swallow it — `LspHost.stop` and
    // `restart` each `.catch(() => undefined)` — which is why it never
    // surfaced and why a restart could not tell a real failure from this.
    const proc = this.proc;
    if (!proc) return;
    try {
      await this.send('exit', {}).catch(() => undefined);
    } finally {
      proc.kill();
      this.proc = null;
    }
  }

  async restart(): Promise<void> {
    const root = this.workspaceRoot;
    await this.stop();
    if (root) await this.start(root);
  }

  // ── Low-level transport ────────────────────────────────────────────────────

  private onData(chunk: string): void {
    this.buffer += chunk;
    // tsserver framing: "Content-Length: N\r\n\r\n{json}\n"
    while (true) {
      const headerEnd = this.buffer.indexOf('\r\n\r\n');
      if (headerEnd === -1) break;

      const header = this.buffer.slice(0, headerEnd);
      const lenMatch = /Content-Length:\s*(\d+)/.exec(header);
      if (!lenMatch) {
        // Malformed — discard everything up to the next possible header.
        this.buffer = this.buffer.slice(headerEnd + 4);
        continue;
      }

      const contentLength = parseInt(lenMatch[1] ?? '0', 10);
      const bodyStart = headerEnd + 4;
      if (this.buffer.length < bodyStart + contentLength) break; // need more data

      const body = this.buffer.slice(bodyStart, bodyStart + contentLength);
      this.buffer = this.buffer.slice(bodyStart + contentLength);

      try {
        const msg = JSON.parse(body) as {
          type: string;
          request_seq?: number;
          success?: boolean;
          body?: unknown;
          message?: string;
        };

        if (msg.type === 'response' && typeof msg.request_seq === 'number') {
          const entry = this.pending.get(msg.request_seq);
          if (entry) {
            this.pending.delete(msg.request_seq);
            if (msg.success === false) {
              entry.reject(new Error(msg.message ?? `tsserver error for ${entry.command}`));
            } else {
              entry.resolve(msg.body ?? null);
            }
          }
        }
        // Events (e.g. 'semanticDiag') are intentionally ignored.
      } catch {
        // Unparseable body — skip.
      }
    }
  }

  private send<T>(command: string, args: object): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (!this.proc?.stdin?.writable) {
        reject(new Error('tsserver not running'));
        return;
      }
      const seq = ++this.seq;
      this.pending.set(seq, { resolve: resolve as (v: unknown) => void, reject, command });
      const msg = JSON.stringify({ seq, type: 'request', command, arguments: args });
      this.proc.stdin.write(msg + '\n');
    });
  }

  // ── High-level helpers ─────────────────────────────────────────────────────

  async openFile(filePath: string, fileContent?: string): Promise<void> {
    const args: { file: string; fileContent?: string; scriptKindName?: string } = { file: filePath };
    if (fileContent !== undefined) args.fileContent = fileContent;
    // Detect JSX/TSX.
    if (filePath.endsWith('.tsx') || filePath.endsWith('.jsx')) args.scriptKindName = 'TSX';
    await this.send('open', args);
  }

  async closeFile(filePath: string): Promise<void> {
    await this.send('close', { file: filePath });
  }

  /**
   * Fire-and-forget open/close. tsserver's `open`/`close` commands produce
   * NO response message, so the promise-based send() would park an entry in
   * `pending` forever. These write the request and return — stdin is
   * processed in order, so a subsequent *Sync request is guaranteed to see
   * the buffer state these established.
   */
  notifyOpen(filePath: string, fileContent?: string): void {
    if (!this.proc?.stdin?.writable) return;
    const args: { file: string; fileContent?: string; scriptKindName?: string } = { file: filePath };
    if (fileContent !== undefined) args.fileContent = fileContent;
    if (filePath.endsWith('.tsx') || filePath.endsWith('.jsx')) args.scriptKindName = 'TSX';
    const seq = ++this.seq;
    this.proc.stdin.write(JSON.stringify({ seq, type: 'request', command: 'open', arguments: args }) + '\n');
  }

  notifyClose(filePath: string): void {
    if (!this.proc?.stdin?.writable) return;
    const seq = ++this.seq;
    this.proc.stdin.write(JSON.stringify({ seq, type: 'request', command: 'close', arguments: { file: filePath } }) + '\n');
  }

  /**
   * Synchronous semantic diagnostics for one file (buffer state — pair with
   * notifyOpen(file, content) to check content that is not on disk yet).
   */
  async semanticDiagnostics(filePath: string): Promise<FileDiagnostic[]> {
    const body = await this.send<Array<{ start?: { line?: number }; text?: string; code?: number }>>(
      'semanticDiagnosticsSync',
      { file: filePath },
    );
    return (Array.isArray(body) ? body : []).map((d) => ({
      line: d.start?.line ?? 0,
      text: String(d.text ?? ''),
      code: d.code,
    }));
  }

  /** Synchronous syntax diagnostics — catches parse-breaking edits. */
  async syntacticDiagnostics(filePath: string): Promise<FileDiagnostic[]> {
    const body = await this.send<Array<{ start?: { line?: number }; text?: string; code?: number }>>(
      'syntacticDiagnosticsSync',
      { file: filePath },
    );
    return (Array.isArray(body) ? body : []).map((d) => ({
      line: d.start?.line ?? 0,
      text: String(d.text ?? ''),
      code: d.code,
    }));
  }

  async navTree(filePath: string): Promise<NavigationTree> {
    const body = await this.send<{ childItems?: NavigationTree[] }>('navtree', { file: filePath });
    // navtree wraps results in a root node; we normalise by returning the root.
    return body as unknown as NavigationTree;
  }

  async navtoSearch(query: string): Promise<NavigationItem[]> {
    const root = this.workspaceRoot ?? '';
    const body = await this.send<NavigationItem[]>('navto', { searchValue: query, maxResultCount: 30, file: root });
    return Array.isArray(body) ? body : [];
  }

  async definition(filePath: string, line: number, col: number): Promise<DefinitionInfo[]> {
    const body = await this.send<{ definitions?: DefinitionInfo[] }>('definition', {
      file: filePath,
      line,
      offset: col
    });
    return (body as { definitions?: DefinitionInfo[] })?.definitions ?? [];
  }

  async references(filePath: string, line: number, col: number): Promise<ReferenceInfo[]> {
    const body = await this.send<{ refs?: ReferenceInfo[] }>('references', {
      file: filePath,
      line,
      offset: col
    });
    return (body as { refs?: ReferenceInfo[] })?.refs ?? [];
  }

  async quickInfo(filePath: string, line: number, col: number): Promise<QuickInfo> {
    const body = await this.send<QuickInfo>('quickinfo', {
      file: filePath,
      line,
      offset: col
    });
    return body;
  }

  async renameLocations(
    filePath: string,
    line: number,
    col: number
  ): Promise<{ info: { canRename: boolean; displayName: string; fullDisplayName: string }; locs: RenameLocation[] }> {
    const body = await this.send<{
      info: { canRename: boolean; displayName: string; fullDisplayName: string };
      locs: RenameLocation[];
    }>('rename', {
      file: filePath,
      line,
      offset: col,
      findInComments: false,
      findInStrings: false
    });
    return body;
  }

  async prepareCallHierarchy(filePath: string, line: number, col: number): Promise<CallHierarchyItem[]> {
    const body = await this.send<CallHierarchyItem[]>('prepareCallHierarchy', {
      file: filePath,
      line,
      offset: col
    });
    return Array.isArray(body) ? body : [];
  }

  async incomingCalls(filePath: string, line: number, col: number): Promise<CallHierarchyIncomingCall[]> {
    const body = await this.send<CallHierarchyIncomingCall[]>('provideCallHierarchyIncomingCalls', {
      file: filePath,
      line,
      offset: col
    });
    return Array.isArray(body) ? body : [];
  }

  async outgoingCalls(filePath: string, line: number, col: number): Promise<CallHierarchyOutgoingCall[]> {
    const body = await this.send<CallHierarchyOutgoingCall[]>('provideCallHierarchyOutgoingCalls', {
      file: filePath,
      line,
      offset: col
    });
    return Array.isArray(body) ? body : [];
  }

  async supertypes(filePath: string, line: number, col: number): Promise<NavigationTree[]> {
    const body = await this.send<NavigationTree[]>('supertypes', {
      file: filePath,
      line,
      offset: col
    });
    return Array.isArray(body) ? body : [];
  }

  async subtypes(filePath: string, line: number, col: number): Promise<NavigationTree[]> {
    const body = await this.send<NavigationTree[]>('subtypes', {
      file: filePath,
      line,
      offset: col
    });
    return Array.isArray(body) ? body : [];
  }

  /** The tsserver that answered, or null when none has. */
  tsserverPath(): string | null {
    return this.proc ? this.resolvedPath : null;
  }

  isRunning(): boolean {
    return this.proc !== null;
  }
}
