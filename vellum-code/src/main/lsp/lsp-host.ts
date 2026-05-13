/**
 * lsp-host.ts — single routing facade for all language-intelligence requests.
 *
 * TS/JS/TSX/JSX files → TsServerHost (existing, mature tsserver wrapper).
 * All other registered extensions → LspClient via ServerRegistry.
 *
 * The IPC handlers in ipc/lsp.ts call LspHost exclusively; they are unaware
 * of whether a request is routed to tsserver or a standard LSP server.
 */

import * as path from 'node:path';
import * as url from 'node:url';
import { TsServerHost } from './tsserver';
import type {
  DefinitionInfo,
  ReferenceInfo,
  QuickInfo,
  RenameLocation,
  NavigationTree,
  NavigationItem
} from './tsserver';
import { ServerRegistry } from './server-registry';
import type { MissingServerHint } from './server-registry';
import type { LspLocation, LspLocationLink } from './lsp-client';

// Extensions owned exclusively by tsserver.
const TS_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts']);

// ── Normalised result types (same shape the IPC layer already understands) ────

export interface HostDefinition {
  path: string;
  line: number;
  col: number;
}

export interface HostReference {
  path: string;
  line: number;
  col: number;
}

export interface HostHover {
  displayString: string;
  documentation?: string;
}

export interface HostRenameResult {
  canRename: boolean;
  locations: Array<{ path: string; line: number; col: number; length: number }>;
}

// ── LspHost ───────────────────────────────────────────────────────────────────

export class LspHost {
  private readonly ts: TsServerHost;
  private readonly registry: ServerRegistry;
  private workspaceRoot: string | null = null;

  constructor() {
    this.ts = new TsServerHost();
    this.registry = new ServerRegistry();
  }

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  async start(workspaceRoot: string): Promise<void> {
    this.workspaceRoot = workspaceRoot;
    this.registry.setWorkspace(workspaceRoot);
    await this.ts.start(workspaceRoot);
  }

  async stop(): Promise<void> {
    await Promise.all([
      this.ts.stop().catch(() => undefined),
      this.registry.stopAll().catch(() => undefined)
    ]);
    this.workspaceRoot = null;
  }

  async restart(): Promise<void> {
    const root = this.workspaceRoot;
    await this.stop();
    if (root) await this.start(root);
  }

  isRunning(): boolean {
    return this.ts.isRunning();
  }

  // ── Missing-server callbacks (forwarded from registry) ────────────────────

  onMissingServer(fn: (hint: MissingServerHint) => void): void {
    this.registry.onMissingServer(fn);
  }

  // ── Routing helpers ───────────────────────────────────────────────────────

  private _isTsFile(filePath: string): boolean {
    return TS_EXTENSIONS.has(path.extname(filePath).toLowerCase());
  }

  /** Convert an absolute path to a file:// URI suitable for LSP. */
  private _toUri(filePath: string): string {
    return url.pathToFileURL(filePath).href;
  }

  /**
   * LSP positions are 0-based; tsserver / our IPC layer is 1-based.
   * IPC callers pass 1-based — convert before forwarding to LspClient.
   */
  private _lspLine(oneBased: number): number {
    return Math.max(0, oneBased - 1);
  }

  private _lspChar(oneBased: number): number {
    return Math.max(0, oneBased - 1);
  }

  // ── Definition (F12) ──────────────────────────────────────────────────────

  async definition(filePath: string, line: number, col: number): Promise<HostDefinition[]> {
    if (this._isTsFile(filePath)) {
      const defs = await this.ts.definition(filePath, line, col);
      return defs.map((d: DefinitionInfo) => ({ path: d.file, line: d.start.line, col: d.start.offset }));
    }

    const client = await this.registry.clientForFile(filePath);
    if (!client) return [];

    const results = await client.definition(
      this._toUri(filePath),
      this._lspLine(line),
      this._lspChar(col)
    );

    return results.map((r): HostDefinition => {
      if ('targetUri' in r) {
        const link = r as LspLocationLink;
        return {
          path: url.fileURLToPath(link.targetUri),
          line: link.targetSelectionRange.start.line + 1,
          col: link.targetSelectionRange.start.character + 1
        };
      }
      const loc = r as LspLocation;
      return {
        path: url.fileURLToPath(loc.uri),
        line: loc.range.start.line + 1,
        col: loc.range.start.character + 1
      };
    });
  }

  // ── References (Shift+F12) ────────────────────────────────────────────────

  async references(filePath: string, line: number, col: number): Promise<HostReference[]> {
    if (this._isTsFile(filePath)) {
      const refs = await this.ts.references(filePath, line, col);
      return refs.map((r: ReferenceInfo) => ({ path: r.file, line: r.start.line, col: r.start.offset }));
    }

    const client = await this.registry.clientForFile(filePath);
    if (!client) return [];

    const results = await client.references(
      this._toUri(filePath),
      this._lspLine(line),
      this._lspChar(col)
    );

    return results.map((r: LspLocation): HostReference => ({
      path: url.fileURLToPath(r.uri),
      line: r.range.start.line + 1,
      col: r.range.start.character + 1
    }));
  }

  // ── Hover / quickInfo ─────────────────────────────────────────────────────

  async hover(filePath: string, line: number, col: number): Promise<HostHover | null> {
    if (this._isTsFile(filePath)) {
      const info = await this.ts.quickInfo(filePath, line, col);
      if (!info) return null;
      const documentation = (info as QuickInfo).documentation?.map((d) => d.text).join('').trim();
      return {
        displayString: (info as QuickInfo).displayString,
        ...(documentation ? { documentation } : {})
      };
    }

    const client = await this.registry.clientForFile(filePath);
    if (!client) return null;

    const result = await client.hover(
      this._toUri(filePath),
      this._lspLine(line),
      this._lspChar(col)
    );
    if (!result) return null;

    const rawContents = result.contents;
    const displayString =
      typeof rawContents === 'string'
        ? rawContents
        : rawContents.value;

    return { displayString };
  }

  // ── Rename (F2) ───────────────────────────────────────────────────────────

  async renameLocations(filePath: string, line: number, col: number): Promise<HostRenameResult> {
    if (this._isTsFile(filePath)) {
      const result = await this.ts.renameLocations(filePath, line, col);
      if (!result?.info?.canRename) return { canRename: false, locations: [] };
      const locations: HostRenameResult['locations'] = [];
      for (const fileLocs of result.locs as RenameLocation[]) {
        for (const loc of fileLocs.locs) {
          locations.push({
            path: fileLocs.file,
            line: loc.start.line,
            col: loc.start.offset,
            length: loc.end.offset - loc.start.offset
          });
        }
      }
      return { canRename: true, locations };
    }

    // Standard LSP doesn't have a pre-rename check in the same way;
    // return canRename: true and empty locations as a no-op.
    return { canRename: false, locations: [] };
  }

  // ── Workspace symbol search (Cmd+T) ───────────────────────────────────────

  async workspaceSymbol(query: string): Promise<Array<{ name: string; kind: string; path: string; line: number; col: number }>> {
    // tsserver navto handles TS/JS symbols; no equivalent in the LSP clients yet.
    const items = await this.ts.navtoSearch(query);
    return (items as NavigationItem[]).map((item) => ({
      name: item.name,
      kind: item.kind,
      path: item.file,
      line: item.start.line,
      col: item.start.offset
    }));
  }

  // ── Nav tree (breadcrumbs / outline) ─────────────────────────────────────

  async navTree(filePath: string): Promise<NavigationTree | null> {
    if (this._isTsFile(filePath)) {
      return this.ts.navTree(filePath);
    }
    // Non-TS files: documentSymbol via LSP; navTree is tsserver-specific.
    // Returning null lets the renderer fall back to filename-only breadcrumbs.
    return null;
  }

  // ── Direct tsserver pass-through (call-hierarchy, supertypes, etc.) ───────

  get tsserver(): TsServerHost {
    return this.ts;
  }
}
