/**
 * Extension host entry — runs as an Electron utilityProcess (Node context, so
 * extensions get real fs/net/sockets, e.g. Discord IPC). It:
 *   1. patches `require('vscode')` to resolve to our shim,
 *   2. loads each enabled extension's `main`,
 *   3. builds an ExtensionContext and calls `activate(context)`,
 *   4. bridges shim effects ↔ the main process over parentPort.
 *
 * Bundled by electron-vite as a second main entry → out/main/extensionHost.js.
 */
import Module from 'node:module';
import * as nodePath from 'node:path';
import { createVscode, type ShimBridge } from './vscode-shim';

interface ParentPort {
  on(event: 'message', cb: (e: { data: HostInbound }) => void): void;
  postMessage(msg: HostOutbound): void;
  start?(): void;
}
const parentPort: ParentPort = (process as unknown as { parentPort: ParentPort }).parentPort;

type HostInbound =
  | { kind: 'init'; extensions: ExtToActivate[]; workspace: unknown; config: Record<string, unknown>; editor: unknown }
  | { kind: 'dispatch'; type: string; payload: unknown }
  | { kind: 'invoke'; id: number; command: string; args: unknown[] }
  | { kind: 'response'; id: number; ok: boolean; value?: unknown; error?: string };

type HostOutbound =
  | { kind: 'effect'; type: string; payload: unknown }
  | { kind: 'request'; id: number; type: string; payload: unknown }
  | { kind: 'activation'; id: string; displayName: string; status: 'active' | 'failed'; error?: string; activationMs?: number }
  | { kind: 'invokeResult'; id: number; ok: boolean; value?: unknown; error?: string }
  | { kind: 'log'; level: 'info' | 'warn' | 'error'; message: string };

interface ExtToActivate {
  id: string;
  displayName: string;
  rootDir: string;
  main: string;
  globalStoragePath: string;
  storagePath: string;
}

// ── request/response correlation for shim bridge.request ────────────────────
let reqSeq = 0;
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: unknown) => void }>();

const bridge: ShimBridge = {
  send(type, payload) { parentPort.postMessage({ kind: 'effect', type, payload }); },
  request(type, payload) {
    const id = ++reqSeq;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      parentPort.postMessage({ kind: 'request', id, type, payload });
    });
  },
};

const { vscode, dispatch } = createVscode(bridge);

// ── patch require('vscode') everywhere ──────────────────────────────────────
const origLoad = (Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown })._load;
(Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown })._load = function (request, parent, isMain) {
  if (request === 'vscode') return vscode;
  return origLoad.call(this, request, parent, isMain);
};

// ── in-memory Memento (persisted opportunistically via effect messages) ─────
function makeMemento(scope: string, seed: Record<string, unknown>) {
  const store: Record<string, unknown> = { ...seed };
  return {
    keys: () => Object.keys(store),
    get: (key: string, dflt?: unknown) => (key in store ? store[key] : dflt),
    update: async (key: string, value: unknown) => {
      if (value === undefined) delete store[key]; else store[key] = value;
      bridge.send('memento:update', { scope, key, value });
    },
    setKeysForSync: () => {},
  };
}

function makeSecrets(extId: string) {
  return {
    get: async (key: string) => bridge.request('secrets:get', { extId, key }),
    store: async (key: string, value: string) => { bridge.send('secrets:store', { extId, key, value }); },
    delete: async (key: string) => { bridge.send('secrets:delete', { extId, key }); },
    onDidChange: () => ({ dispose() {} }),
  };
}

const activated = new Map<string, { exports: unknown; deactivate?: () => unknown }>();

function activateOne(ext: ExtToActivate): void {
  if (activated.has(ext.id)) return;
  const started = Date.now();
  try {
    const mainPath = nodePath.join(ext.rootDir, ext.main);
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = origLoad.call(Module, mainPath, null, false) as {
      activate?: (ctx: unknown) => unknown;
      deactivate?: () => unknown;
    };
    const subscriptions: Array<{ dispose(): unknown }> = [];
    const context = {
      subscriptions,
      extensionPath: ext.rootDir,
      extensionUri: (vscode as { Uri: { file(p: string): unknown } }).Uri.file(ext.rootDir),
      asAbsolutePath: (rel: string) => nodePath.join(ext.rootDir, rel),
      storagePath: ext.storagePath,
      globalStoragePath: ext.globalStoragePath,
      storageUri: (vscode as { Uri: { file(p: string): unknown } }).Uri.file(ext.storagePath),
      globalStorageUri: (vscode as { Uri: { file(p: string): unknown } }).Uri.file(ext.globalStoragePath),
      logUri: (vscode as { Uri: { file(p: string): unknown } }).Uri.file(ext.globalStoragePath),
      globalState: makeMemento('global:' + ext.id, {}),
      workspaceState: makeMemento('workspace:' + ext.id, {}),
      secrets: makeSecrets(ext.id),
      environmentVariableCollection: { persistent: false, replace() {}, append() {}, prepend() {}, get: () => undefined, forEach() {}, delete() {}, clear() {} },
      extensionMode: 1,
      extension: { id: ext.id, extensionPath: ext.rootDir, isActive: true, packageJSON: {}, exports: undefined },
    };
    const result = mod.activate ? mod.activate(context) : undefined;
    const finish = (): void => {
      activated.set(ext.id, { exports: result, deactivate: mod.deactivate });
      parentPort.postMessage({ kind: 'activation', id: ext.id, displayName: ext.displayName, status: 'active', activationMs: Date.now() - started });
    };
    if (result && typeof (result as Promise<unknown>).then === 'function') {
      (result as Promise<unknown>).then(finish, (err) => fail(ext, err, started));
    } else {
      finish();
    }
  } catch (err) {
    fail(ext, err, started);
  }
}

function fail(ext: ExtToActivate, err: unknown, started: number): void {
  const message = err instanceof Error ? (err.stack ?? err.message) : String(err);
  parentPort.postMessage({ kind: 'activation', id: ext.id, displayName: ext.displayName, status: 'failed', error: message, activationMs: Date.now() - started });
}

// ── message loop ─────────────────────────────────────────────────────────────
parentPort.on('message', (e) => {
  const msg = e.data;
  try {
    if (msg.kind === 'init') {
      dispatch('workspace:set', msg.workspace);
      dispatch('config:set', msg.config);
      dispatch('editor:active', msg.editor);
      for (const ext of msg.extensions) activateOne(ext);
    } else if (msg.kind === 'dispatch') {
      dispatch(msg.type, msg.payload);
    } else if (msg.kind === 'invoke') {
      Promise.resolve(dispatch('command:invoke', { command: msg.command, args: msg.args }))
        .then((value) => parentPort.postMessage({ kind: 'invokeResult', id: msg.id, ok: true, value }))
        .catch((err) => parentPort.postMessage({ kind: 'invokeResult', id: msg.id, ok: false, error: err instanceof Error ? err.message : String(err) }));
    } else if (msg.kind === 'response') {
      const p = pending.get(msg.id);
      if (p) { pending.delete(msg.id); msg.ok ? p.resolve(msg.value) : p.reject(new Error(msg.error)); }
    }
  } catch (err) {
    parentPort.postMessage({ kind: 'log', level: 'error', message: err instanceof Error ? err.message : String(err) });
  }
});

parentPort.start?.();
parentPort.postMessage({ kind: 'log', level: 'info', message: 'extension host ready' });

// Surface uncaught extension errors instead of killing the host.
process.on('uncaughtException', (err) => {
  parentPort.postMessage({ kind: 'log', level: 'error', message: 'uncaught: ' + (err?.stack ?? String(err)) });
});
process.on('unhandledRejection', (err) => {
  parentPort.postMessage({ kind: 'log', level: 'error', message: 'unhandledRejection: ' + String(err) });
});
