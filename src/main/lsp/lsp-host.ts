/**
 * lsp-host.ts — single routing facade for all language-intelligence requests.
 *
 * TS/JS/TSX/JSX files → TsServerHost (existing, mature tsserver wrapper).
 * All other registered extensions → LspClient via ServerRegistry.
 *
 * The IPC handlers in ipc/lsp.ts call LspHost exclusively; they are unaware
 * of whether a request is routed to tsserver or a standard LSP server.
 */

import * as fs from 'node:fs/promises';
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
import type { LspLocation, LspLocationLink, LspDiagnostic } from './lsp-client';

// Extensions owned exclusively by tsserver.
const TS_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts']);

/** FNV-1a over the content, plus its length — the cache key for a file's
 *  diagnostics. Cheap next to a tsserver round trip, and a collision needs
 *  two different texts of the SAME length to hash alike. */
function contentKey(content: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < content.length; i++) {
    hash ^= content.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${content.length}:${(hash >>> 0).toString(36)}`;
}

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
  /**
   * The last diagnostics tsserver gave for an exact file content.
   *
   * A preview is two reads — the current content, then the proposed one — and
   * each read is three tsserver round trips. On a large project that is the
   * dominant cost of every write the agent makes, and half of it is a
   * question already answered: an agent that edits the same file twice asks
   * for diagnostics of content it just had analysed, because the proposed
   * text of one edit IS the current text of the next. One entry per file,
   * keyed on the content, so a stale answer is impossible.
   */
  private readonly tsDiagCache = new Map<string, { key: string; diags: PreviewDiagnostic[] }>();
  /** The file the cache above is about; anything else empties it. */
  private tsDiagCacheFile: string | null = null;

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

  // ── Outline ───────────────────────────────────────────────────────────────

  /**
   * The file's symbols, flattened, cheapest-possible shape.
   *
   * `read_file` appends this when it could not show the whole file. A model
   * that asked for 500 lines of a 2,200-line file otherwise learns nothing
   * about the other 1,700 except that they exist — so it either guesses a
   * range or reads the rest, and reading `agent.ts` whole costs ~17,500
   * tokens against a 7,700-token average turn. The outline is the shape of
   * the file for a few hundred tokens: not a substitute for reading, a way
   * to choose what to read.
   *
   * Returns null when no server can answer — a caller must not invent
   * structure it did not get.
   *
   * `content` is the text the caller already has in hand. Passing it saves a
   * second read AND guarantees the server is asked about the same bytes the
   * model was shown; without it the file is read from disk.
   */
  async outline(
    filePath: string,
    maxDepth = 2,
    content?: string
  ): Promise<OutlineSymbol[] | null> {
    try {
      if (this._isTsFile(filePath)) {
        if (!this.ts.isRunning()) return null;
        const tree = await this.ts.navTree(filePath);
        if (!tree) return null;
        const out: OutlineSymbol[] = [];
        // The root node is the file itself — its children are the symbols.
        for (const child of tree.childItems ?? []) flattenNavTree(child, 0, maxDepth, out);
        return out;
      }

      const languageId = this.registry.languageIdForFile(filePath);
      if (!languageId) return null;
      const client = await this.registry.clientForFile(filePath);
      if (!client) return null;

      // A server answers documentSymbol out of its own document store, and
      // that store is filled by didOpen. Asking about a file it was never
      // sent returns nothing — which arrives here as an empty list and is
      // indistinguishable from a file that genuinely has no symbols. So the
      // whole non-TS outline was silently absent: `read_file` cut a Python,
      // Go or Rust file at 500 lines and then offered no shape for the rest,
      // which is the one thing that makes the cut affordable. The rule was
      // already written two functions down in `_lspPreview`; this path just
      // never followed it.
      const uri = this._toUri(filePath);
      const wasOpen = client.isDocumentOpen(uri);
      if (!wasOpen) {
        const text = content ?? (await fs.readFile(filePath, 'utf8'));
        client.openDocument(uri, languageId, text);
      }

      try {
        const symbols = await client.documentSymbol(uri);
        if (!Array.isArray(symbols) || symbols.length === 0) return null;
        const out: OutlineSymbol[] = [];
        for (const s of symbols) flattenDocumentSymbol(s, 0, maxDepth, out);
        return out;
      } finally {
        // Leave the server's view as we found it: a document the editor had
        // open must not be closed out from under it.
        if (!wasOpen) client.closeDocument(uri);
      }
    } catch {
      return null;
    }
  }

  // ── Edit preview diagnostics ──────────────────────────────────────────────

  /**
   * Errors an edit would INTRODUCE, without writing anything to disk.
   *
   * This is the agent's edit-time feedback loop: the write tools call it
   * before proposing a diff, so a broken edit comes back in the tool result
   * and the model fixes it on its next step instead of the user finding it
   * after apply. It lived in file-ops as a tsserver-only function, which meant
   * a Python, Go or Rust workspace got nothing at all — the generic client and
   * the server registry were both built and neither was reachable from here.
   *
   * Both halves diff against a baseline taken from the CURRENT content, so
   * pre-existing errors and line drift never register as new. Returns null
   * when the language has no server we can reach — a caller must be able to
   * tell "nothing is wrong" from "nobody looked".
   */
  async previewDiagnostics(
    filePath: string,
    current: string,
    proposed: string,
    timeoutMs = 4000
  ): Promise<PreviewDiagnostic[] | null> {
    try {
      if (this._isTsFile(filePath)) {
        return await this._tsPreview(filePath, current, proposed);
      }
      return await this._lspPreview(filePath, current, proposed, timeoutMs);
    } catch {
      // A cold or crashing server must never block an edit.
      return null;
    }
  }

  private async _tsPreview(
    filePath: string,
    current: string,
    proposed: string
  ): Promise<PreviewDiagnostic[] | null> {
    if (!this.ts.isRunning()) return null;
    // One file's diagnostics depend on the others — edit what it imports and
    // the same text means something different. Cache only a RUN of previews
    // on one file (the shape this exists for: a model editing the same file
    // twice); the moment attention moves, the old answers go.
    if (this.tsDiagCacheFile !== filePath) {
      this.tsDiagCache.clear();
      this.tsDiagCacheFile = filePath;
    }
    const read = async (content: string): Promise<PreviewDiagnostic[]> => {
      const key = contentKey(content);
      const cached = this.tsDiagCache.get(filePath);
      if (cached && cached.key === key) return cached.diags;

      this.ts.notifyOpen(filePath, content);
      const sem = await this.ts.semanticDiagnostics(filePath);
      const syn = await this.ts.syntacticDiagnostics(filePath);
      this.ts.notifyClose(filePath);
      // Syntax first: a parse error explains every type error under it.
      const diags = [...syn, ...sem].map((d) => ({
        line: d.line,
        text: d.text,
        ...(d.code !== undefined ? { code: d.code } : {}),
      }));
      this.tsDiagCache.set(filePath, { key, diags });
      return diags;
    };
    const baseline = await read(current);
    const shadow = await read(proposed);
    return diffDiagnostics(baseline, shadow);
  }

  private async _lspPreview(
    filePath: string,
    current: string,
    proposed: string,
    timeoutMs: number
  ): Promise<PreviewDiagnostic[] | null> {
    const languageId = this.registry.languageIdForFile(filePath);
    if (!languageId) return null;
    const client = await this.registry.clientForFile(filePath);
    if (!client) return null;

    const uri = this._toUri(filePath);
    // Half the budget per phase: baseline and shadow each need a publish.
    const phase = Math.max(500, Math.floor(timeoutMs / 2));
    // Leave the editor's document alone if it already had one open.
    const wasOpen = client.isDocumentOpen(uri);

    try {
      if (wasOpen) client.changeDocument(uri, current);
      else client.openDocument(uri, languageId, current);
      const baseline = await client.waitForDiagnostics(uri, phase);
      // No baseline at all means the server never analysed the file — usually
      // still indexing. Without one, every error it later reports would look
      // introduced by this edit, so say nothing rather than something wrong.
      if (baseline === null) return null;

      client.changeDocument(uri, proposed);
      const shadow = await client.waitForDiagnostics(uri, phase);
      // Silence here is different: the baseline proved the server is awake, and
      // many servers publish only when the set CHANGES. Treat it as unchanged.
      if (shadow === null) return [];

      return diffDiagnostics(toPreview(baseline), toPreview(shadow));
    } finally {
      // Put the server's view back on the real file either way.
      if (wasOpen) client.changeDocument(uri, current);
      else client.closeDocument(uri);
    }
  }

  // ── Direct tsserver pass-through (call-hierarchy, supertypes, etc.) ───────

  get tsserver(): TsServerHost {
    return this.ts;
  }
}

/** One symbol in a file outline, flattened with its nesting depth. */
export interface OutlineSymbol {
  /** 1-based line where the symbol starts. */
  line: number;
  name: string;
  /** Lowercase symbol kind — "function", "class", "method", … */
  kind: string;
  /** 0 for a top-level symbol, 1 for its children, and so on. */
  depth: number;
}

/** LSP SymbolKind is a number; these are the ones worth naming in an outline. */
const LSP_SYMBOL_KINDS: Record<number, string> = {
  1: 'file', 2: 'module', 3: 'namespace', 4: 'package', 5: 'class',
  6: 'method', 7: 'property', 8: 'field', 9: 'constructor', 10: 'enum',
  11: 'interface', 12: 'function', 13: 'variable', 14: 'constant',
  23: 'struct', 26: 'type',
};

function flattenNavTree(
  node: NavigationTree,
  depth: number,
  maxDepth: number,
  out: OutlineSymbol[]
): void {
  const line = node.spans?.[0]?.start?.line;
  if (typeof line === 'number' && node.text) {
    out.push({ line, name: node.text, kind: node.kind, depth });
  }
  if (depth >= maxDepth) return;
  for (const child of node.childItems ?? []) {
    flattenNavTree(child, depth + 1, maxDepth, out);
  }
}

function flattenDocumentSymbol(
  node: { name: string; kind: number; range: { start: { line: number } }; children?: unknown[] },
  depth: number,
  maxDepth: number,
  out: OutlineSymbol[]
): void {
  const line = node.range?.start?.line;
  if (typeof line === 'number' && node.name) {
    out.push({
      line: line + 1,
      name: node.name,
      kind: LSP_SYMBOL_KINDS[node.kind] ?? 'symbol',
      depth,
    });
  }
  if (depth >= maxDepth) return;
  for (const child of (node.children ?? []) as Array<Parameters<typeof flattenDocumentSymbol>[0]>) {
    flattenDocumentSymbol(child, depth + 1, maxDepth, out);
  }
}

/** A diagnostic in the one shape both backends reduce to. */
export interface PreviewDiagnostic {
  /** 1-based line. */
  line: number;
  text: string;
  code?: string | number;
}

/** LSP severity 1 is Error; warnings and hints are a linter's opinion, and an
 *  edit is not wrong for provoking one. */
const LSP_SEVERITY_ERROR = 1;

function toPreview(list: readonly LspDiagnostic[]): PreviewDiagnostic[] {
  return list
    .filter((d) => (d.severity ?? LSP_SEVERITY_ERROR) === LSP_SEVERITY_ERROR)
    .map((d) => ({
      line: d.range.start.line + 1,
      text: d.message,
      ...(d.code !== undefined ? { code: d.code } : {}),
    }));
}

/**
 * What the proposed content has that the current content did not.
 *
 * Keyed on (code, text) and NOT on position: an edit that inserts a line moves
 * every diagnostic below it, and a diff by position would report the whole
 * tail of the file as newly broken.
 */
export function diffDiagnostics(
  baseline: readonly PreviewDiagnostic[],
  shadow: readonly PreviewDiagnostic[]
): PreviewDiagnostic[] {
  const key = (d: PreviewDiagnostic): string => `${d.code ?? 0}:${d.text}`;
  const seen = new Set(baseline.map(key));
  return shadow.filter((d) => !seen.has(key(d)));
}
