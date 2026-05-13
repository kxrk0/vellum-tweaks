/**
 * debug-session.ts — manages a single active DAP debug session.
 *
 * Lifecycle:
 *   1. Caller creates DebugSession with a LaunchConfig.
 *   2. start() spawns the adapter, handshakes, sets breakpoints, launches/attaches.
 *   3. Event callbacks (onState, onStopped, onOutput, onBreakpointChanged) fire
 *      from DAP events. Caller wires these to the IPC broadcast mechanism.
 *   4. stop() sends disconnect, kills the adapter process.
 *
 * Single-thread only in v1 — always uses the first thread returned by threads.
 */

import * as path from 'node:path';
import { DapClient } from './dap-client';
import { resolveAdapter } from './adapter-registry';
import type { BreakpointStore } from './breakpoint-store';
import type {
  LaunchConfig,
  DebugSessionState,
  DebugFrame,
  DebugScope,
  DebugVariable,
  DebugThread,
  DebugOutputEvent,
  DebugBreakpointEvent,
  Breakpoint,
} from '@shared/types';

// ── DAP response shapes (internal only — not exported to shared) ───────────────

interface DapInitializeBody {
  supportsConfigurationDoneRequest?: boolean;
  supportsSetVariable?: boolean;
  supportsEvaluateForHovers?: boolean;
}

interface DapThreadsBody {
  threads: Array<{ id: number; name: string }>;
}

interface DapStackTraceBody {
  stackFrames: Array<{
    id: number;
    name: string;
    source?: { path?: string };
    line: number;
    column: number;
  }>;
}

interface DapScopesBody {
  scopes: Array<{
    name: string;
    variablesReference: number;
    expensive: boolean;
  }>;
}

interface DapVariablesBody {
  variables: Array<{
    name: string;
    value: string;
    type?: string;
    variablesReference: number;
  }>;
}

interface DapSetBreakpointsBody {
  breakpoints: Array<{ verified: boolean; line?: number; message?: string }>;
}

interface DapEvaluateBody {
  result: string;
  type?: string;
  variablesReference: number;
}

interface DapStoppedBody {
  reason: string;
  threadId?: number;
  allThreadsStopped?: boolean;
}

interface DapBreakpointEventBody {
  reason: string;
  breakpoint: {
    verified: boolean;
    source?: { path?: string };
    line?: number;
  };
}

interface DapOutputBody {
  category?: string;
  output: string;
  source?: { path?: string };
  line?: number;
}

// ── Callbacks ────────────────────────────────────────────────────────────────

export type SessionCallbacks = {
  onState: (state: DebugSessionState) => void;
  onStopped: (threadId: number, reason: string, filePath?: string, line?: number) => void;
  onOutput: (event: DebugOutputEvent) => void;
  onBreakpointChanged: (event: DebugBreakpointEvent) => void;
};

// ── DebugSession ─────────────────────────────────────────────────────────────

export class DebugSession {
  private client: DapClient;
  private state: DebugSessionState = { status: 'idle' };
  private activeThreadId: number | null = null;
  private capabilitiesSupportsConfigDone = false;

  constructor(
    private readonly config: LaunchConfig,
    private readonly breakpointStore: BreakpointStore,
    private readonly callbacks: SessionCallbacks
  ) {
    const adapter = resolveAdapter(config);
    this.client = new DapClient(adapter.command, adapter.args);
  }

  // ── Public API ────────────────────────────────────────────────────────────

  async start(): Promise<void> {
    const adapter = resolveAdapter(this.config);
    if (!adapter.available) {
      throw new Error(
        `Debug adapter not available for type "${this.config.type}". Install hint: ${adapter.installHint ?? 'unknown'}`
      );
    }

    this._setState({ status: 'starting', configName: this.config.name });

    // Wire DAP events before start so nothing is missed.
    this.client.on('event', (eventName: string, body: unknown) => {
      this._handleEvent(eventName, body);
    });

    this.client.on('exit', () => {
      if (this.state.status !== 'idle' && this.state.status !== 'terminating') {
        this._setState({ status: 'error', errorMessage: 'Debug adapter exited unexpectedly' });
      }
    });

    this.client.on('adapter-error', (err: Error) => {
      this._setState({ status: 'error', errorMessage: `Adapter error: ${err.message}` });
    });

    this.client.start();

    // DAP handshake.
    const caps = await this.client.request<DapInitializeBody>('initialize', {
      adapterID: this.config.type,
      clientID: 'vellum-code',
      clientName: 'Vellum Code',
      locale: 'en',
      linesStartAt1: true,
      columnsStartAt1: true,
      pathFormat: 'path',
      supportsRunInTerminalRequest: false,
      supportsVariableType: true,
    });

    this.capabilitiesSupportsConfigDone = caps?.supportsConfigurationDoneRequest ?? false;

    // Set all persisted breakpoints before launch so they're ready on first stop.
    await this._sendAllBreakpoints();

    // Launch or attach.
    if (this.config.request === 'launch') {
      const cwd = this.config.cwd ?? process.cwd();
      const launchArgs: Record<string, unknown> = {
        noDebug: false,
        cwd,
      };

      if (this.config.type === 'node') {
        launchArgs['type'] = 'pwa-node';
        launchArgs['program'] = this.config.program ?? '';
        launchArgs['args'] = this.config.args ?? [];
        launchArgs['env'] = this.config.env ?? {};
        launchArgs['stopOnEntry'] = false;
      } else if (this.config.type === 'python') {
        launchArgs['module'] = undefined;
        launchArgs['program'] = this.config.program ?? '';
        launchArgs['args'] = this.config.args ?? [];
        launchArgs['env'] = this.config.env ?? {};
        launchArgs['justMyCode'] = true;
        launchArgs['stopOnEntry'] = false;
      } else {
        // custom: pass everything through
        launchArgs['program'] = this.config.program ?? '';
        launchArgs['args'] = this.config.args ?? [];
        launchArgs['env'] = this.config.env ?? {};
      }

      await this.client.request('launch', launchArgs);
    } else {
      // attach
      await this.client.request('attach', {
        host: this.config.host ?? '127.0.0.1',
        port: this.config.port ?? 5678,
      });
    }

    if (this.capabilitiesSupportsConfigDone) {
      await this.client.request('configurationDone', {});
    }

    this._setState({ status: 'running', configName: this.config.name });
  }

  async stop(): Promise<void> {
    this._setState({ status: 'terminating' });
    try {
      await this.client.request('disconnect', { restart: false, terminateDebuggee: true });
    } catch {
      // Adapter may already be dead.
    }
    this.client.stop();
    this._setState({ status: 'idle' });
  }

  async continue(): Promise<void> {
    const threadId = this.activeThreadId ?? 1;
    await this.client.request('continue', { threadId });
    this._setState({ ...this.state, status: 'running' });
  }

  async stepOver(): Promise<void> {
    const threadId = this.activeThreadId ?? 1;
    await this.client.request('next', { threadId });
    this._setState({ ...this.state, status: 'running' });
  }

  async stepIn(): Promise<void> {
    const threadId = this.activeThreadId ?? 1;
    await this.client.request('stepIn', { threadId });
    this._setState({ ...this.state, status: 'running' });
  }

  async stepOut(): Promise<void> {
    const threadId = this.activeThreadId ?? 1;
    await this.client.request('stepOut', { threadId });
    this._setState({ ...this.state, status: 'running' });
  }

  async pause(): Promise<void> {
    const threadId = this.activeThreadId ?? 1;
    await this.client.request('pause', { threadId });
  }

  async getThreads(): Promise<DebugThread[]> {
    const body = await this.client.request<DapThreadsBody>('threads', {});
    return (body?.threads ?? []).map((t) => ({ id: t.id, name: t.name }));
  }

  async getStackTrace(threadId: number): Promise<DebugFrame[]> {
    const body = await this.client.request<DapStackTraceBody>('stackTrace', {
      threadId,
      startFrame: 0,
      levels: 20,
    });
    return (body?.stackFrames ?? []).map((f) => ({
      id: f.id,
      name: f.name,
      filePath: f.source?.path,
      line: f.line,
      column: f.column,
    }));
  }

  async getScopes(frameId: number): Promise<DebugScope[]> {
    const body = await this.client.request<DapScopesBody>('scopes', { frameId });
    return (body?.scopes ?? []).map((s) => ({
      name: s.name,
      variablesReference: s.variablesReference,
      expensive: s.expensive,
    }));
  }

  async getVariables(reference: number): Promise<DebugVariable[]> {
    const body = await this.client.request<DapVariablesBody>('variables', {
      variablesReference: reference,
    });
    return (body?.variables ?? []).map((v) => ({
      name: v.name,
      value: v.value,
      type: v.type,
      variablesReference: v.variablesReference,
    }));
  }

  async evaluate(expression: string, frameId?: number): Promise<DebugVariable> {
    const body = await this.client.request<DapEvaluateBody>('evaluate', {
      expression,
      frameId,
      context: 'repl',
    });
    return {
      name: expression,
      value: body?.result ?? '',
      type: body?.type,
      variablesReference: body?.variablesReference ?? 0,
    };
  }

  /**
   * Set breakpoints for a single file. Syncs to the adapter and updates the
   * breakpoint store with verified state.
   */
  async setBreakpoints(filePath: string, breakpoints: Breakpoint[]): Promise<Breakpoint[]> {
    this.breakpointStore.setForFile(filePath, breakpoints);
    if (!this.client.isRunning()) return breakpoints;
    return this._sendBreakpointsForFile(filePath, breakpoints);
  }

  // ── Event handling ────────────────────────────────────────────────────────

  private _handleEvent(eventName: string, body: unknown): void {
    switch (eventName) {
      case 'initialized':
        // Nothing to do here — we've already sent breakpoints and launched above.
        break;

      case 'stopped': {
        const b = body as DapStoppedBody;
        const threadId = b.threadId ?? 1;
        this.activeThreadId = threadId;
        const reason = b.reason as DebugSessionState['pausedReason'] ?? 'pause';
        this._setState({
          ...this.state,
          status: 'paused',
          threadId,
          pausedReason: reason as DebugSessionState['pausedReason'],
        });
        // We don't have file/line here — caller fetches stackTrace on Stopped broadcast.
        this.callbacks.onStopped(threadId, reason);
        break;
      }

      case 'continued':
        this._setState({ ...this.state, status: 'running', pausedReason: undefined });
        break;

      case 'exited':
      case 'terminated':
        if (this.state.status !== 'idle') {
          this._setState({ status: 'idle' });
        }
        break;

      case 'output': {
        const b = body as DapOutputBody;
        this.callbacks.onOutput({
          category: b.category ?? 'console',
          output: b.output,
          source: b.source?.path,
          line: b.line,
        });
        break;
      }

      case 'breakpoint': {
        const b = body as DapBreakpointEventBody;
        const fp = b.breakpoint.source?.path ?? '';
        const line = b.breakpoint.line ?? 0;
        // Update store verified state.
        if (fp) {
          this.breakpointStore.updateVerified(fp, [{ line, verified: b.breakpoint.verified }]);
        }
        const existing = fp ? this.breakpointStore.getForFile(fp).find((x) => x.line === line) : undefined;
        const bp: Breakpoint = existing ?? {
          filePath: fp,
          line,
          enabled: true,
          verified: b.breakpoint.verified,
        };
        this.callbacks.onBreakpointChanged({ reason: b.reason, breakpoint: bp });
        break;
      }

      case 'thread':
        // Thread start/exit — v1 ignores multi-thread management.
        break;

      default:
        break;
    }
  }

  // ── Internal helpers ──────────────────────────────────────────────────────

  private _setState(state: DebugSessionState): void {
    this.state = state;
    this.callbacks.onState(state);
  }

  /** Send all persisted breakpoints for every known file to the adapter. */
  private async _sendAllBreakpoints(): Promise<void> {
    const files = this.breakpointStore.getFiles();
    for (const fp of files) {
      const bps = this.breakpointStore.getForFile(fp);
      const enabled = bps.filter((b) => b.enabled);
      if (enabled.length === 0) continue;
      try {
        await this._sendBreakpointsForFile(fp, enabled);
      } catch {
        // Best-effort — don't block launch on breakpoint sync failure.
      }
    }
  }

  private async _sendBreakpointsForFile(
    filePath: string,
    breakpoints: Breakpoint[]
  ): Promise<Breakpoint[]> {
    const enabledBps = breakpoints.filter((b) => b.enabled);
    const body = await this.client.request<DapSetBreakpointsBody>('setBreakpoints', {
      source: { path: filePath, name: path.basename(filePath) },
      breakpoints: enabledBps.map((b) => ({
        line: b.line,
        ...(b.condition ? { condition: b.condition } : {}),
        ...(b.hitCondition ? { hitCondition: b.hitCondition } : {}),
      })),
    });

    const verifiedUpdates = (body?.breakpoints ?? []).map((r, i) => ({
      line: enabledBps[i]?.line ?? 0,
      verified: r.verified,
    }));

    this.breakpointStore.updateVerified(filePath, verifiedUpdates);

    return this.breakpointStore.getForFile(filePath);
  }
}
