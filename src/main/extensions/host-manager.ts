/**
 * ExtensionHostManager — owns the extension-host utilityProcess and bridges it
 * to the rest of the app. Spawns the host, sends the set of code-running
 * extensions to activate, services the API requests they make (clipboard,
 * secrets, command execution, notifications), and keeps an aggregate
 * ExtHostState (activations / status-bar items / commands) for the renderer.
 */
import { app, clipboard, shell, utilityProcess, type UtilityProcess } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { logger } from '../core/logger';
import type {
  InstalledExtension,
  ExtHostState,
  ExtHostStatusBarItem,
  ExtHostCommand,
  ExtHostActivation,
} from '../../shared/types';
import type { SecretStore } from '../secrets';
import { isExtensionTrusted } from '../core/extension-trust';

interface HostDeps {
  /** Push the latest aggregate state to the renderer. */
  onState: (state: ExtHostState) => void;
  /** Surface an extension notification (showInformationMessage etc.). */
  onNotify: (n: { level: 'info' | 'warning' | 'error'; message: string; extensionId?: string }) => void;
  /** Append to an extension output channel (renderer may display it). */
  onOutput: (name: string, value: string) => void;
}

interface EditorSnapshot { path: string; languageId: string }

export class ExtensionHostManager {
  private child: UtilityProcess | null = null;
  private deps: HostDeps | null = null;
  private starting = false;
  private invokeSeq = 0;
  private invokePending = new Map<number, { resolve: (v: unknown) => void; reject: (e: unknown) => void }>();

  // Aggregate state
  private activations = new Map<string, ExtHostActivation>();
  private statusBarItems = new Map<string, ExtHostStatusBarItem>();
  private commands = new Map<string, ExtHostCommand>();
  // command id → contributed { title, category, extensionId } (for palette display)
  private commandMeta = new Map<string, { title: string; category?: string; extensionId: string }>();

  // Last-known context so a (re)start can seed the host.
  private workspace: { folders: Array<{ path: string; name: string }>; name?: string } = { folders: [] };
  private config: Record<string, unknown> = {};
  private editor: EditorSnapshot | null = null;

  constructor(private secrets: SecretStore) {}

  init(deps: HostDeps): void { this.deps = deps; }

  get running(): boolean { return this.child != null; }

  /** Start the host and activate the given extensions (only those with a `main`). */
  start(extensions: InstalledExtension[]): void {
    if (this.starting || this.child) return;
    this.starting = true;
    this.activations.clear();
    this.statusBarItems.clear();
    this.commands.clear();
    this.commandMeta.clear();

    const toActivate = extensions
      .filter((e) => e.enabled && e.manifest.main)
      .flatMap((e) => {
        const id = `${e.manifest.publisher}.${e.manifest.name}`.toLowerCase();
        const displayName = e.manifest.displayName || e.manifest.name;
        // A `main` entry runs code with full Node access. Only activate it if
        // the user has explicitly trusted this extension; otherwise mark it
        // blocked and skip — the code never runs until trust is granted.
        if (!isExtensionTrusted(id)) {
          this.activations.set(id, {
            id,
            displayName,
            status: 'blocked',
            error: 'This extension runs code. Grant trust in Extensions to activate it.',
          });
          return [];
        }
        for (const cmd of e.manifest.contributes?.commands ?? []) {
          this.commandMeta.set(cmd.command, { title: cmd.title, category: cmd.category, extensionId: id });
        }
        const globalStoragePath = path.join(app.getPath('userData'), 'ext-storage', 'global', id);
        const storagePath = path.join(app.getPath('userData'), 'ext-storage', 'workspace', id);
        fs.mkdirSync(globalStoragePath, { recursive: true });
        fs.mkdirSync(storagePath, { recursive: true });
        this.activations.set(id, { id, displayName, status: 'activating' });
        return [{
          id,
          displayName,
          rootDir: e.rootDir,
          main: e.manifest.main!,
          globalStoragePath,
          storagePath,
        }];
      });

    // Nothing trusted to run — surface any blocked activations to the renderer
    // but don't fork an idle host.
    if (toActivate.length === 0) {
      this.starting = false;
      this.broadcast();
      return;
    }

    const entry = path.join(__dirname, 'extensionHost.js');
    if (!fs.existsSync(entry)) {
      logger.warn('[exthost] entry not found, host disabled:', entry);
      this.starting = false;
      return;
    }

    try {
      this.child = utilityProcess.fork(entry, [], {
        serviceName: 'vellum-extension-host',
        stdio: 'pipe',
      });
    } catch (err) {
      logger.error('[exthost] fork failed:', err);
      this.starting = false;
      return;
    }

    this.child.stdout?.on('data', (d) => logger.info('[exthost:stdout]', d.toString().trimEnd()));
    this.child.stderr?.on('data', (d) => logger.warn('[exthost:stderr]', d.toString().trimEnd()));

    this.child.on('message', (msg: unknown) => this.onHostMessage(msg));
    this.child.on('exit', (code) => {
      logger.info('[exthost] exited', code);
      this.child = null;
      this.starting = false;
      this.broadcast();
    });

    // Seed configuration defaults from every enabled extension's manifest so
    // `getConfiguration().get('x')` returns the contributed default (VS Code
    // behaviour) instead of undefined. User-set values override defaults.
    const configDefaults: Record<string, unknown> = {};
    for (const e of extensions.filter((x) => x.enabled)) {
      Object.assign(configDefaults, extractConfigDefaults(e.manifest.contributes?.configuration));
    }

    this.child.on('spawn', () => {
      this.starting = false;
      this.post({
        kind: 'init',
        extensions: toActivate,
        workspace: this.workspace,
        config: { ...configDefaults, ...this.config },
        editor: this.editor,
      });
      this.broadcast();
    });
  }

  stop(): void {
    if (!this.child) return;
    try { this.child.kill(); } catch { /* already gone */ }
    this.child = null;
    this.activations.clear();
    this.statusBarItems.clear();
    this.commands.clear();
    this.broadcast();
  }

  private restartTimer: NodeJS.Timeout | null = null;

  /** Restart with a fresh extension set (after install/uninstall/enable).
   *  Debounced so a burst of extension-list changes coalesces into one cycle. */
  restart(extensions: InstalledExtension[]): void {
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      this.stop();
      setTimeout(() => this.start(extensions), 150);
    }, 250);
  }

  getState(): ExtHostState {
    return {
      running: this.running,
      activations: [...this.activations.values()],
      statusBarItems: [...this.statusBarItems.values()].filter((s) => s.visible),
      commands: [...this.commands.values()],
    };
  }

  // ── context updates (main → host) ──────────────────────────────────────────
  setWorkspace(folders: Array<{ path: string; name: string }>, name?: string): void {
    this.workspace = { folders, name };
    this.post({ kind: 'dispatch', type: 'workspace:set', payload: this.workspace });
  }
  setActiveEditor(editor: EditorSnapshot | null): void {
    this.editor = editor;
    this.post({ kind: 'dispatch', type: 'editor:active', payload: editor });
  }
  setConfig(config: Record<string, unknown>): void {
    this.config = config;
    this.post({ kind: 'dispatch', type: 'config:set', payload: config });
  }
  notifyDocumentSaved(p: string, languageId: string): void {
    this.post({ kind: 'dispatch', type: 'document:save', payload: { path: p, languageId } });
  }

  /** Invoke an extension-registered command and await its result. */
  invokeCommand(command: string, args: unknown[] = []): Promise<unknown> {
    if (!this.child) return Promise.resolve(undefined);
    const id = ++this.invokeSeq;
    return new Promise((resolve, reject) => {
      this.invokePending.set(id, { resolve, reject });
      this.post({ kind: 'invoke', id, command, args });
      setTimeout(() => {
        if (this.invokePending.has(id)) { this.invokePending.delete(id); resolve(undefined); }
      }, 15_000);
    });
  }

  // ── host → main ────────────────────────────────────────────────────────────
  private onHostMessage(msg: unknown): void {
    const m = msg as { kind: string; [k: string]: unknown };
    switch (m.kind) {
      case 'log':
        logger.info('[exthost]', m['message']);
        break;
      case 'activation': {
        const a: ExtHostActivation = {
          id: m['id'] as string,
          displayName: m['displayName'] as string,
          status: m['status'] as ExtHostActivation['status'],
          error: m['error'] as string | undefined,
          activationMs: m['activationMs'] as number | undefined,
        };
        this.activations.set(a.id, a);
        if (a.status === 'failed') logger.warn('[exthost] activation failed:', a.id, a.error);
        this.broadcast();
        break;
      }
      case 'invokeResult': {
        const p = this.invokePending.get(m['id'] as number);
        if (p) { this.invokePending.delete(m['id'] as number); (m['ok'] ? p.resolve(m['value']) : p.reject(new Error(m['error'] as string))); }
        break;
      }
      case 'effect':
        this.handleEffect(m['type'] as string, m['payload']);
        break;
      case 'request':
        void this.handleRequest(m['id'] as number, m['type'] as string, m['payload']);
        break;
      default:
        break;
    }
  }

  private handleEffect(type: string, payload: unknown): void {
    const p = payload as Record<string, unknown>;
    switch (type) {
      case 'statusBar:update': {
        const item = payload as ExtHostStatusBarItem;
        if (item.visible) this.statusBarItems.set(item.id, item); else this.statusBarItems.delete(item.id);
        this.broadcast();
        break;
      }
      case 'statusBar:remove':
        this.statusBarItems.delete(p['id'] as string);
        this.broadcast();
        break;
      case 'statusBar:message':
        // transient — surfaced as a low-key notification
        break;
      case 'command:register': {
        const cmd = p['command'] as string;
        const meta = this.commandMeta.get(cmd);
        this.commands.set(cmd, {
          command: cmd,
          title: meta?.title ?? cmd,
          category: meta?.category,
          extensionId: meta?.extensionId ?? '',
        });
        this.broadcast();
        break;
      }
      case 'command:unregister':
        this.commands.delete(p['command'] as string);
        this.broadcast();
        break;
      case 'output:append':
      case 'output:replace':
        this.deps?.onOutput(p['name'] as string, p['value'] as string);
        break;
      case 'env:openExternal':
        void shell.openExternal(p['url'] as string);
        break;
      case 'clipboard:write':
        clipboard.writeText(p['text'] as string);
        break;
      case 'memento:update':
        this.persistMemento(p['scope'] as string, p['key'] as string, p['value']);
        break;
      case 'secrets:store':
        void this.secrets.setKey(`ext:${p['extId']}:${p['key']}`, p['value'] as string);
        break;
      case 'secrets:delete':
        void this.secrets.deleteKey(`ext:${p['extId']}:${p['key']}`);
        break;
      case 'config:update':
        this.config[p['key'] as string] = p['value'];
        break;
      default:
        break;
    }
  }

  private async handleRequest(id: number, type: string, payload: unknown): Promise<void> {
    const p = payload as Record<string, unknown>;
    let value: unknown;
    try {
      switch (type) {
        case 'clipboard:read': value = clipboard.readText(); break;
        case 'secrets:get': value = (await this.secrets.getKey(`ext:${p['extId']}:${p['key']}`)) ?? undefined; break;
        case 'command:execute': value = await this.invokeCommand(p['command'] as string, (p['args'] as unknown[]) ?? []); break;
        case 'window:message':
          this.deps?.onNotify({ level: p['level'] as 'info' | 'warning' | 'error', message: p['message'] as string });
          value = undefined; // no blocking action choice in phase 1
          break;
        case 'window:quickPick': value = undefined; break;
        case 'window:inputBox': value = undefined; break;
        default: value = undefined;
      }
      this.post({ kind: 'response', id, ok: true, value });
    } catch (err) {
      this.post({ kind: 'response', id, ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  }

  private persistMemento(scope: string, key: string, value: unknown): void {
    try {
      const dir = path.join(app.getPath('userData'), 'ext-storage', 'memento');
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, scope.replace(/[^a-z0-9.-]/gi, '_') + '.json');
      let data: Record<string, unknown> = {};
      if (fs.existsSync(file)) { try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* corrupt */ } }
      if (value === undefined) delete data[key]; else data[key] = value;
      fs.writeFileSync(file, JSON.stringify(data));
    } catch { /* best-effort */ }
  }

  private post(msg: unknown): void {
    try { this.child?.postMessage(msg); } catch { /* host gone */ }
  }

  private broadcast(): void {
    this.deps?.onState(this.getState());
  }
}

/**
 * Flatten a manifest's `contributes.configuration` into a { dottedKey: default }
 * map. The contribution may be a single object or an array of them; each has a
 * `properties` record whose keys are already fully-dotted (e.g. "discord.x").
 */
function extractConfigDefaults(configuration: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!configuration) return out;
  const blocks = Array.isArray(configuration) ? configuration : [configuration];
  for (const block of blocks) {
    const props = (block as { properties?: Record<string, { default?: unknown }> })?.properties;
    if (!props) continue;
    for (const [key, spec] of Object.entries(props)) {
      if (spec && 'default' in spec) out[key] = spec.default;
    }
  }
  return out;
}
