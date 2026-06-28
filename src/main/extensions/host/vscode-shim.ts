/**
 * vscode API shim — the module a VS Code extension gets when it does
 * `require('vscode')` inside Vellum's extension host. It implements the
 * commonly-used surface concretely and falls back to benign no-ops for the
 * rest (via a Proxy) so an extension that touches an unimplemented corner
 * degrades instead of throwing.
 *
 * Runs INSIDE the extension-host process (Node context). Outbound effects
 * (status bar, notifications, command registration, clipboard, …) are sent to
 * the main process through the injected `send`/`request` bridge; inbound state
 * (active editor, workspace, config) is pushed in via `dispatch`.
 */
import * as nodeFs from 'node:fs';
import * as nodePath from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

export interface ShimBridge {
  /** Fire-and-forget message to the main process. */
  send(type: string, payload: unknown): void;
  /** Request/response round-trip to the main process. */
  request(type: string, payload: unknown): Promise<unknown>;
}

interface EditorState {
  path: string;
  languageId: string;
  selections?: Array<{ anchorLine: number; anchorCh: number; activeLine: number; activeCh: number }>;
}
interface WorkspaceState {
  folders: Array<{ path: string; name: string }>;
  name?: string;
}

// ── Disposable + EventEmitter ───────────────────────────────────────────────

class Disposable {
  static from(...items: Array<{ dispose(): unknown }>): Disposable {
    return new Disposable(() => { for (const i of items) { try { i.dispose(); } catch { /* ignore */ } } });
  }
  constructor(private readonly callOnDispose: () => unknown) {}
  dispose(): void { try { this.callOnDispose(); } catch { /* ignore */ } }
}

class EventEmitter<T> {
  private listeners = new Set<(e: T) => unknown>();
  event = (listener: (e: T) => unknown): Disposable => {
    this.listeners.add(listener);
    return new Disposable(() => this.listeners.delete(listener));
  };
  fire(data: T): void {
    for (const l of [...this.listeners]) { try { l(data); } catch { /* extension listener threw */ } }
  }
  dispose(): void { this.listeners.clear(); }
}

// ── Uri ─────────────────────────────────────────────────────────────────────

class Uri {
  scheme: string; authority: string; path: string; query: string; fragment: string;
  private constructor(scheme: string, authority: string, path: string, query: string, fragment: string) {
    this.scheme = scheme; this.authority = authority; this.path = path; this.query = query; this.fragment = fragment;
  }
  get fsPath(): string {
    try { return this.scheme === 'file' ? fileURLToPath(this.toString()) : this.path; }
    catch { return this.path; }
  }
  static file(p: string): Uri {
    const u = new URL(pathToFileURL(p).toString());
    return new Uri('file', '', decodeURIComponent(u.pathname), '', '');
  }
  static parse(value: string): Uri {
    try {
      const u = new URL(value);
      return new Uri(u.protocol.replace(/:$/, ''), u.host, decodeURIComponent(u.pathname), u.search.replace(/^\?/, ''), u.hash.replace(/^#/, ''));
    } catch {
      return new Uri('file', '', value, '', '');
    }
  }
  static joinPath(base: Uri, ...segs: string[]): Uri {
    return Uri.file(nodePath.join(base.fsPath, ...segs));
  }
  with(change: Partial<{ scheme: string; authority: string; path: string; query: string; fragment: string }>): Uri {
    return new Uri(change.scheme ?? this.scheme, change.authority ?? this.authority, change.path ?? this.path, change.query ?? this.query, change.fragment ?? this.fragment);
  }
  toString(): string {
    if (this.scheme === 'file') return pathToFileURL(this.path).toString();
    let s = `${this.scheme}://${this.authority}${this.path}`;
    if (this.query) s += `?${this.query}`;
    if (this.fragment) s += `#${this.fragment}`;
    return s;
  }
  toJSON(): unknown { return { scheme: this.scheme, path: this.path, fsPath: this.fsPath }; }
}

// ── Geometry ────────────────────────────────────────────────────────────────

class Position {
  constructor(public readonly line: number, public readonly character: number) {}
  translate(dl = 0, dc = 0): Position { return new Position(this.line + dl, this.character + dc); }
  with(line = this.line, character = this.character): Position { return new Position(line, character); }
  isBefore(o: Position): boolean { return this.line < o.line || (this.line === o.line && this.character < o.character); }
  isAfter(o: Position): boolean { return o.isBefore(this); }
  isEqual(o: Position): boolean { return this.line === o.line && this.character === o.character; }
  compareTo(o: Position): number { return this.isBefore(o) ? -1 : this.isAfter(o) ? 1 : 0; }
}
class Range {
  start: Position; end: Position;
  constructor(a: Position | number, b: Position | number, c?: number, d?: number) {
    if (a instanceof Position && b instanceof Position) { this.start = a; this.end = b; }
    else { this.start = new Position(a as number, b as number); this.end = new Position(c!, d!); }
  }
  get isEmpty(): boolean { return this.start.isEqual(this.end); }
  get isSingleLine(): boolean { return this.start.line === this.end.line; }
  contains(p: Position): boolean { return !p.isBefore(this.start) && !p.isAfter(this.end); }
  with(start = this.start, end = this.end): Range { return new Range(start, end); }
}
class Selection extends Range {
  anchor: Position; active: Position;
  constructor(a: Position | number, b: Position | number, c?: number, d?: number) {
    super(a as Position, b as Position, c, d);
    this.anchor = this.start; this.active = this.end;
  }
}
class Location {
  constructor(public uri: Uri, public range: Range) {}
}

// ── enums ───────────────────────────────────────────────────────────────────

const StatusBarAlignment = { Left: 1, Right: 2 } as const;
const ViewColumn = { Active: -1, Beside: -2, One: 1, Two: 2, Three: 3 } as const;
const ExtensionMode = { Production: 1, Development: 2, Test: 3 } as const;
const ConfigurationTarget = { Global: 1, Workspace: 2, WorkspaceFolder: 3 } as const;
const EndOfLine = { LF: 1, CRLF: 2 } as const;
const DiagnosticSeverity = { Error: 0, Warning: 1, Information: 2, Hint: 3 } as const;
const TextEditorRevealType = { Default: 0, InCenter: 1, InCenterIfOutsideViewport: 2, AtTop: 3 } as const;
const CompletionItemKind = { Text: 0, Method: 1, Function: 2, Constructor: 3, Field: 4, Variable: 5, Class: 6, Interface: 7, Module: 8, Property: 9, Unit: 10, Value: 11, Enum: 12, Keyword: 13, Snippet: 14, Color: 15, File: 16, Reference: 17, Folder: 18 } as const;
const UIKind = { Desktop: 1, Web: 2 } as const;

// ── factory ─────────────────────────────────────────────────────────────────

export function createVscode(bridge: ShimBridge) {
  let editor: EditorState | null = null;
  let workspace: WorkspaceState = { folders: [], name: undefined };
  let config: Record<string, unknown> = {};

  const onDidChangeActiveTextEditor = new EventEmitter<TextEditor | undefined>();
  const onDidChangeTextEditorSelection = new EventEmitter<unknown>();
  const onDidChangeConfiguration = new EventEmitter<{ affectsConfiguration: (s: string) => boolean }>();
  const onDidChangeWorkspaceFolders = new EventEmitter<unknown>();
  const onDidOpenTextDocument = new EventEmitter<TextDocument>();
  const onDidCloseTextDocument = new EventEmitter<TextDocument>();
  const onDidChangeTextDocument = new EventEmitter<{ document: TextDocument; contentChanges: unknown[] }>();
  const onDidSaveTextDocument = new EventEmitter<TextDocument>();
  const onDidChangeWindowState = new EventEmitter<{ focused: boolean }>();

  const commandHandlers = new Map<string, (...args: unknown[]) => unknown>();
  let sbSeq = 0;
  const statusBarItems = new Map<string, StatusBarItem>();

  // ── TextDocument / TextEditor (lazily reads file via node fs) ──────────────
  class TextDocument {
    uri: Uri;
    fileName: string;
    languageId: string;
    version = 1;
    isUntitled = false;
    isDirty = false;
    isClosed = false;
    eol = EndOfLine.LF;
    private _text: string | null = null;
    constructor(p: string, languageId: string) {
      this.uri = Uri.file(p); this.fileName = p; this.languageId = languageId;
    }
    private text(): string {
      if (this._text == null) { try { this._text = nodeFs.readFileSync(this.fileName, 'utf8'); } catch { this._text = ''; } }
      return this._text;
    }
    getText(range?: Range): string {
      const t = this.text();
      if (!range) return t;
      const lines = t.split('\n');
      return lines.slice(range.start.line, range.end.line + 1).join('\n');
    }
    get lineCount(): number { return this.text().split('\n').length; }
    lineAt(lineOrPos: number | Position): { lineNumber: number; text: string; range: Range; isEmptyOrWhitespace: boolean; firstNonWhitespaceCharacterIndex: number } {
      const line = typeof lineOrPos === 'number' ? lineOrPos : lineOrPos.line;
      const text = this.text().split('\n')[line] ?? '';
      return {
        lineNumber: line, text,
        range: new Range(line, 0, line, text.length),
        isEmptyOrWhitespace: text.trim().length === 0,
        firstNonWhitespaceCharacterIndex: text.length - text.trimStart().length,
      };
    }
    offsetAt(p: Position): number {
      const lines = this.text().split('\n');
      let off = 0; for (let i = 0; i < p.line; i++) off += (lines[i]?.length ?? 0) + 1;
      return off + p.character;
    }
    positionAt(offset: number): Position {
      const lines = this.text().split('\n');
      let rem = offset;
      for (let i = 0; i < lines.length; i++) { const len = (lines[i]?.length ?? 0) + 1; if (rem < len) return new Position(i, rem); rem -= len; }
      return new Position(lines.length - 1, 0);
    }
    getWordRangeAtPosition(): Range | undefined { return undefined; }
    validateRange(r: Range): Range { return r; }
    validatePosition(p: Position): Position { return p; }
    async save(): Promise<boolean> { return true; }
  }

  class TextEditor {
    document: TextDocument;
    selection: Selection;
    selections: Selection[];
    viewColumn = ViewColumn.One;
    constructor(doc: TextDocument) {
      this.document = doc;
      this.selection = new Selection(0, 0, 0, 0);
      this.selections = [this.selection];
    }
    edit(_cb: unknown): Promise<boolean> { return Promise.resolve(true); }
    revealRange(): void { /* no-op */ }
    setDecorations(): void { /* no-op */ }
  }

  function currentEditor(): TextEditor | undefined {
    if (!editor) return undefined;
    return new TextEditor(new TextDocument(editor.path, editor.languageId));
  }

  // ── StatusBarItem ──────────────────────────────────────────────────────────
  class StatusBarItem {
    id = `sb-${++sbSeq}`;
    text = '';
    tooltip: string | undefined;
    command: string | undefined;
    color: string | undefined;
    private _alignment: number;
    private _priority: number;
    private _visible = false;
    constructor(alignment: number, priority: number) { this._alignment = alignment; this._priority = priority; statusBarItems.set(this.id, this); }
    get alignment(): number { return this._alignment; }
    get priority(): number { return this._priority; }
    private sync(): void {
      bridge.send('statusBar:update', {
        id: this.id, text: this.text, tooltip: this.tooltip, command: this.command, color: this.color,
        alignment: this._alignment === StatusBarAlignment.Right ? 'right' : 'left',
        priority: this._priority, visible: this._visible,
      });
    }
    show(): void { this._visible = true; this.sync(); }
    hide(): void { this._visible = false; this.sync(); }
    dispose(): void { this._visible = false; statusBarItems.delete(this.id); bridge.send('statusBar:remove', { id: this.id }); }
  }
  // Re-sync property writes by wrapping in a Proxy per instance.
  function makeStatusBarItem(alignment: number, priority: number): StatusBarItem {
    const item = new StatusBarItem(alignment, priority);
    return new Proxy(item, {
      set(t, prop, value) {
        (t as unknown as Record<string | symbol, unknown>)[prop] = value;
        if (prop === 'text' || prop === 'tooltip' || prop === 'command' || prop === 'color') {
          if ((t as unknown as { _visible?: boolean })._visible) {
            (t as unknown as { show(): void }).show();
          }
        }
        return true;
      },
    });
  }

  class OutputChannel {
    constructor(public name: string) {}
    append(v: string): void { bridge.send('output:append', { name: this.name, value: v }); }
    appendLine(v: string): void { bridge.send('output:append', { name: this.name, value: v + '\n' }); }
    replace(v: string): void { bridge.send('output:replace', { name: this.name, value: v }); }
    clear(): void { bridge.send('output:clear', { name: this.name }); }
    show(): void { /* no-op */ }
    hide(): void { /* no-op */ }
    dispose(): void { /* no-op */ }
  }

  // ── WorkspaceConfiguration ─────────────────────────────────────────────────
  function getConfiguration(section?: string): unknown {
    const prefix = section ? section + '.' : '';
    const cfg: Record<string, unknown> = {
      get: (key: string, dflt?: unknown) => {
        const full = prefix + key;
        return full in config ? config[full] : (key in config ? config[key] : dflt);
      },
      has: (key: string) => (prefix + key) in config || key in config,
      inspect: (key: string) => ({
        key: prefix + key,
        defaultValue: undefined,
        globalValue: config[prefix + key],
        workspaceValue: undefined,
        workspaceFolderValue: undefined,
      }),
      update: async (key: string, value: unknown) => {
        config[prefix + key] = value;
        bridge.send('config:update', { key: prefix + key, value });
      },
    };
    // VS Code exposes contributed keys as direct properties too
    // (e.g. `getConfiguration('discord').workspaceExcludePatterns`), not just
    // via .get(). Mirror that so property-style reads return real values.
    for (const fullKey of Object.keys(config)) {
      if (prefix && !fullKey.startsWith(prefix)) continue;
      const leaf = prefix ? fullKey.slice(prefix.length) : fullKey;
      if (!leaf || leaf.includes('.')) continue;
      if (leaf === 'get' || leaf === 'has' || leaf === 'inspect' || leaf === 'update') continue;
      cfg[leaf] = config[fullKey];
    }
    return cfg;
  }

  // ── namespaces ─────────────────────────────────────────────────────────────
  const commands = {
    registerCommand: (id: string, cb: (...a: unknown[]) => unknown) => {
      commandHandlers.set(id, cb);
      bridge.send('command:register', { command: id });
      return new Disposable(() => { commandHandlers.delete(id); bridge.send('command:unregister', { command: id }); });
    },
    registerTextEditorCommand: (id: string, cb: (...a: unknown[]) => unknown) => commands.registerCommand(id, cb),
    executeCommand: async (id: string, ...args: unknown[]): Promise<unknown> => {
      const local = commandHandlers.get(id);
      if (local) return local(...args);
      return bridge.request('command:execute', { command: id, args });
    },
    getCommands: async (): Promise<string[]> => [...commandHandlers.keys()],
  };

  const window = {
    get activeTextEditor(): TextEditor | undefined { return currentEditor(); },
    get visibleTextEditors(): TextEditor[] { const e = currentEditor(); return e ? [e] : []; },
    get activeTerminal() { return undefined; },
    get terminals() { return []; },
    state: { focused: true, active: true },
    onDidChangeActiveTextEditor: onDidChangeActiveTextEditor.event,
    onDidChangeTextEditorSelection: onDidChangeTextEditorSelection.event,
    onDidChangeVisibleTextEditors: new EventEmitter<unknown>().event,
    onDidChangeWindowState: onDidChangeWindowState.event,
    onDidChangeActiveColorTheme: new EventEmitter<unknown>().event,
    showInformationMessage: (message: string, ...rest: unknown[]) => showMessage('info', message, rest),
    showWarningMessage: (message: string, ...rest: unknown[]) => showMessage('warning', message, rest),
    showErrorMessage: (message: string, ...rest: unknown[]) => showMessage('error', message, rest),
    setStatusBarMessage: (text: string) => { bridge.send('statusBar:message', { text }); return new Disposable(() => {}); },
    createStatusBarItem: (a?: number, b?: number) => {
      const alignment = typeof a === 'number' ? a : StatusBarAlignment.Left;
      const priority = typeof b === 'number' ? b : 0;
      return makeStatusBarItem(alignment, priority);
    },
    createOutputChannel: (name: string) => new OutputChannel(name),
    createTextEditorDecorationType: () => ({ key: `dec-${Math.random()}`, dispose() {} }),
    showQuickPick: async (items: unknown) => {
      const arr = await Promise.resolve(items as unknown[]);
      const picked = await bridge.request('window:quickPick', { items: arr });
      return picked;
    },
    showInputBox: async (opts?: unknown) => bridge.request('window:inputBox', { opts }),
    withProgress: async (_opts: unknown, task: (p: { report: (v: unknown) => void }, token: unknown) => Promise<unknown>) =>
      task({ report: () => {} }, { isCancellationRequested: false, onCancellationRequested: new EventEmitter<unknown>().event }),
    createWebviewPanel: () => ({ webview: { html: '', postMessage: async () => false, onDidReceiveMessage: new EventEmitter<unknown>().event, asWebviewUri: (u: Uri) => u, cspSource: '' }, onDidDispose: new EventEmitter<unknown>().event, reveal() {}, dispose() {} }),
    registerWebviewViewProvider: () => new Disposable(() => {}),
    createTerminal: () => ({ sendText() {}, show() {}, hide() {}, dispose() {}, name: 'ext' }),
    registerTreeDataProvider: () => new Disposable(() => {}),
    createTreeView: () => ({ dispose() {}, onDidChangeVisibility: new EventEmitter<unknown>().event, visible: false, reveal: async () => {} }),
    showTextDocument: async () => currentEditor(),
  };

  async function showMessage(level: 'info' | 'warning' | 'error', message: string, rest: unknown[]): Promise<unknown> {
    // rest may start with an options object, then string action items.
    const actions = rest.filter((r) => typeof r === 'string') as string[];
    const chosen = await bridge.request('window:message', { level, message, actions });
    return chosen;
  }

  const workspaceNs = {
    get workspaceFolders() {
      return workspace.folders.length
        ? workspace.folders.map((f, index) => ({ uri: Uri.file(f.path), name: f.name, index }))
        : undefined;
    },
    get name() { return workspace.name; },
    get rootPath() { return workspace.folders[0]?.path; },
    get textDocuments(): TextDocument[] { return editor ? [new TextDocument(editor.path, editor.languageId)] : []; },
    get isTrusted() { return true; },
    onDidChangeWorkspaceFolders: onDidChangeWorkspaceFolders.event,
    onDidChangeConfiguration: onDidChangeConfiguration.event,
    onDidOpenTextDocument: onDidOpenTextDocument.event,
    onDidCloseTextDocument: onDidCloseTextDocument.event,
    onDidChangeTextDocument: onDidChangeTextDocument.event,
    onDidSaveTextDocument: onDidSaveTextDocument.event,
    onWillSaveTextDocument: new EventEmitter<unknown>().event,
    onDidCreateFiles: new EventEmitter<unknown>().event,
    onDidDeleteFiles: new EventEmitter<unknown>().event,
    onDidRenameFiles: new EventEmitter<unknown>().event,
    getConfiguration,
    getWorkspaceFolder: (uri: Uri) => {
      const f = workspace.folders.find((x) => uri.fsPath.startsWith(x.path));
      return f ? { uri: Uri.file(f.path), name: f.name, index: 0 } : undefined;
    },
    asRelativePath: (p: string | Uri) => {
      const fp = typeof p === 'string' ? p : p.fsPath;
      const root = workspace.folders[0]?.path;
      return root && fp.startsWith(root) ? nodePath.relative(root, fp) : fp;
    },
    openTextDocument: async (arg: unknown) => {
      const p = typeof arg === 'string' ? arg : (arg as Uri)?.fsPath ?? '';
      return new TextDocument(p, 'plaintext');
    },
    createFileSystemWatcher: () => ({
      onDidCreate: new EventEmitter<unknown>().event,
      onDidChange: new EventEmitter<unknown>().event,
      onDidDelete: new EventEmitter<unknown>().event,
      dispose() {},
    }),
    findFiles: async () => [],
    saveAll: async () => true,
    applyEdit: async () => true,
    fs: {
      readFile: async (uri: Uri) => new Uint8Array(nodeFs.readFileSync(uri.fsPath)),
      writeFile: async (uri: Uri, content: Uint8Array) => nodeFs.writeFileSync(uri.fsPath, Buffer.from(content)),
      stat: async (uri: Uri) => { const s = nodeFs.statSync(uri.fsPath); return { type: s.isDirectory() ? 2 : 1, ctime: s.ctimeMs, mtime: s.mtimeMs, size: s.size }; },
      readDirectory: async (uri: Uri) => nodeFs.readdirSync(uri.fsPath, { withFileTypes: true }).map((d) => [d.name, d.isDirectory() ? 2 : 1]),
      createDirectory: async (uri: Uri) => nodeFs.mkdirSync(uri.fsPath, { recursive: true }),
      delete: async (uri: Uri) => nodeFs.rmSync(uri.fsPath, { recursive: true, force: true }),
      rename: async (a: Uri, b: Uri) => nodeFs.renameSync(a.fsPath, b.fsPath),
      copy: async (a: Uri, b: Uri) => nodeFs.copyFileSync(a.fsPath, b.fsPath),
    },
  };

  const languages = {
    registerCompletionItemProvider: () => new Disposable(() => {}),
    registerHoverProvider: () => new Disposable(() => {}),
    registerDefinitionProvider: () => new Disposable(() => {}),
    registerReferenceProvider: () => new Disposable(() => {}),
    registerDocumentSymbolProvider: () => new Disposable(() => {}),
    registerCodeActionsProvider: () => new Disposable(() => {}),
    registerCodeLensProvider: () => new Disposable(() => {}),
    registerDocumentFormattingEditProvider: () => new Disposable(() => {}),
    registerDocumentRangeFormattingEditProvider: () => new Disposable(() => {}),
    registerSignatureHelpProvider: () => new Disposable(() => {}),
    registerRenameProvider: () => new Disposable(() => {}),
    registerFoldingRangeProvider: () => new Disposable(() => {}),
    registerDocumentLinkProvider: () => new Disposable(() => {}),
    registerColorProvider: () => new Disposable(() => {}),
    createDiagnosticCollection: (name?: string) => ({
      name: name ?? 'ext', set() {}, delete() {}, clear() {}, dispose() {}, get: () => [], has: () => false, forEach() {},
    }),
    getDiagnostics: () => [],
    setLanguageConfiguration: () => new Disposable(() => {}),
    registerInlayHintsProvider: () => new Disposable(() => {}),
    registerSemanticTokensProvider: () => new Disposable(() => {}),
    match: () => 10,
  };

  const env = {
    appName: 'Vellum',
    appRoot: process.cwd(),
    appHost: 'desktop',
    uriScheme: 'vellum',
    language: 'en',
    machineId: 'vellum-machine',
    sessionId: `vellum-${Date.now()}`,
    isNewAppInstall: false,
    isTelemetryEnabled: false,
    onDidChangeTelemetryEnabled: new EventEmitter<boolean>().event,
    uiKind: UIKind.Desktop,
    remoteName: undefined,
    shell: process.env.SHELL || process.env.ComSpec || '',
    clipboard: {
      readText: async () => String(await bridge.request('clipboard:read', {})),
      writeText: async (t: string) => { bridge.send('clipboard:write', { text: t }); },
    },
    openExternal: async (uri: Uri) => { bridge.send('env:openExternal', { url: uri.toString() }); return true; },
    asExternalUri: async (uri: Uri) => uri,
  };

  const extensionsApi = {
    all: [] as unknown[],
    getExtension: (_id: string) => undefined,
    onDidChange: new EventEmitter<unknown>().event,
  };

  const debug = {
    registerDebugConfigurationProvider: () => new Disposable(() => {}),
    registerDebugAdapterDescriptorFactory: () => new Disposable(() => {}),
    onDidStartDebugSession: new EventEmitter<unknown>().event,
    onDidTerminateDebugSession: new EventEmitter<unknown>().event,
    onDidChangeActiveDebugSession: new EventEmitter<unknown>().event,
    onDidReceiveDebugSessionCustomEvent: new EventEmitter<unknown>().event,
    activeDebugSession: undefined,
    breakpoints: [] as unknown[],
    addBreakpoints() {}, removeBreakpoints() {},
    startDebugging: async () => true,
    registerDebugAdapterTrackerFactory: () => new Disposable(() => {}),
  };

  // The assembled module.
  const api: Record<string, unknown> = {
    version: '1.95.0',
    Uri, Disposable, EventEmitter, Position, Range, Selection, Location,
    CancellationTokenSource: class { token = { isCancellationRequested: false, onCancellationRequested: new EventEmitter<unknown>().event }; cancel() { this.token.isCancellationRequested = true; } dispose() {} },
    CompletionItem: class { constructor(public label: unknown, public kind?: number) {} },
    CompletionItemKind,
    CodeLens: class { constructor(public range: Range, public command?: unknown) {} },
    Hover: class { constructor(public contents: unknown) {} },
    MarkdownString: class { value = ''; constructor(v?: string) { this.value = v ?? ''; } appendText(v: string) { this.value += v; return this; } appendMarkdown(v: string) { this.value += v; return this; } appendCodeblock(v: string) { this.value += '\n```\n' + v + '\n```\n'; return this; } },
    Diagnostic: class { constructor(public range: Range, public message: string, public severity?: number) {} },
    DiagnosticSeverity,
    ThemeIcon: class { constructor(public id: string) {} },
    ThemeColor: class { constructor(public id: string) {} },
    StatusBarAlignment, ViewColumn, ExtensionMode, ConfigurationTarget, EndOfLine, TextEditorRevealType, UIKind,
    RelativePattern: class { constructor(public base: unknown, public pattern: string) {} },
    commands,
    window,
    workspace: workspaceNs,
    languages,
    env,
    extensions: extensionsApi,
    debug,
    l10n: { t: (s: string) => s, bundle: undefined },
    tasks: { registerTaskProvider: () => new Disposable(() => {}), onDidStartTask: new EventEmitter<unknown>().event, onDidEndTask: new EventEmitter<unknown>().event, taskExecutions: [] },
    scm: { createSourceControl: () => ({ dispose() {}, createResourceGroup: () => ({ dispose() {} }) }) },
  };

  // Proxy fallback — any namespace/member the extension reaches for that we
  // didn't implement returns a benign stub instead of undefined.
  const safe = new Proxy(api, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      return noopAny;
    },
  });

  // ── inbound dispatch (main → host) ─────────────────────────────────────────
  function dispatch(type: string, payload: unknown): unknown {
    switch (type) {
      case 'editor:active': {
        editor = (payload as EditorState | null) ?? null;
        onDidChangeActiveTextEditor.fire(currentEditor());
        return;
      }
      case 'editor:selection': {
        onDidChangeTextEditorSelection.fire(payload);
        return;
      }
      case 'workspace:set': {
        workspace = payload as WorkspaceState;
        onDidChangeWorkspaceFolders.fire({});
        return;
      }
      case 'config:set': {
        config = (payload as Record<string, unknown>) ?? {};
        onDidChangeConfiguration.fire({ affectsConfiguration: () => true });
        return;
      }
      case 'document:open': onDidOpenTextDocument.fire(new TextDocument((payload as { path: string }).path, (payload as { languageId: string }).languageId)); return;
      case 'document:save': onDidSaveTextDocument.fire(new TextDocument((payload as { path: string }).path, (payload as { languageId: string }).languageId)); return;
      case 'document:change': onDidChangeTextDocument.fire({ document: new TextDocument((payload as { path: string }).path, (payload as { languageId: string }).languageId), contentChanges: [] }); return;
      case 'window:focus': onDidChangeWindowState.fire({ focused: !!(payload as { focused?: boolean })?.focused }); return;
      case 'command:invoke': {
        const { command, args } = payload as { command: string; args: unknown[] };
        const h = commandHandlers.get(command);
        return h ? h(...(args ?? [])) : undefined;
      }
      default: return;
    }
  }

  return { vscode: safe, dispatch, Uri };
}

/** A callable, indexable no-op used for unimplemented API members. */
const noopAny: unknown = new Proxy(function () { /* no-op */ } as unknown as Record<string, unknown>, {
  get(_t, prop) {
    if (prop === 'dispose') return () => {};
    if (prop === 'event') return () => ({ dispose() {} });
    if (prop === Symbol.toPrimitive || prop === 'toString') return () => '';
    return noopAny;
  },
  apply() { return noopAny; },
  construct() { return {}; },
});
