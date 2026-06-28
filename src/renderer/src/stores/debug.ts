/**
 * debug.ts — Zustand store for the DAP debugger pane.
 *
 * State:
 *   - session: current session status + pause info
 *   - breakpoints: per-file breakpoint sets (source of truth for the renderer)
 *   - threads / frames / scopes / variables: inspection data
 *   - watches: user-defined expressions
 *   - consoleOutput: debuggee stdout/stderr + adapter messages
 *   - configs: available launch configurations
 *   - adapterMissing: install hint when adapter not found
 */

import { create } from 'zustand';
import type {
  DebugSessionState,
  DebugFrame,
  DebugScope,
  DebugVariable,
  DebugThread,
  DebugOutputEvent,
  Breakpoint,
  LaunchConfig,
  DebugAdapterHint,
} from '@shared/types';

export interface ConsoleEntry {
  id: string;
  ts: number;
  category: string;
  text: string;
  source?: string;
  line?: number;
}

interface DebugState {
  // ── Session ───────────────────────────────────────────────────────────────
  session: DebugSessionState;
  configs: LaunchConfig[];
  activeConfig: LaunchConfig | null;
  adapterMissing: DebugAdapterHint | null;

  // ── Inspection ────────────────────────────────────────────────────────────
  threads: DebugThread[];
  frames: DebugFrame[];
  activeFrameId: number | null;
  scopes: DebugScope[];
  /** variablesReference → children (lazy-loaded) */
  variables: Map<number, DebugVariable[]>;

  // ── Breakpoints ───────────────────────────────────────────────────────────
  /** filePath → Breakpoint[] */
  breakpoints: Map<string, Breakpoint[]>;

  // ── Watch expressions ─────────────────────────────────────────────────────
  watches: string[];
  watchResults: Map<string, DebugVariable>;

  // ── Console ───────────────────────────────────────────────────────────────
  consoleEntries: ConsoleEntry[];
  consoleInput: string;

  // ── Actions ───────────────────────────────────────────────────────────────
  setSession: (state: DebugSessionState) => void;
  setConfigs: (configs: LaunchConfig[]) => void;
  setActiveConfig: (config: LaunchConfig | null) => void;
  setAdapterMissing: (hint: DebugAdapterHint | null) => void;

  setThreads: (threads: DebugThread[]) => void;
  setFrames: (frames: DebugFrame[]) => void;
  setActiveFrameId: (id: number | null) => void;
  setScopes: (scopes: DebugScope[]) => void;
  setVariables: (reference: number, vars: DebugVariable[]) => void;
  clearInspection: () => void;

  setBreakpointsForFile: (filePath: string, breakpoints: Breakpoint[]) => void;
  removeBreakpoint: (filePath: string, line: number) => void;
  toggleBreakpoint: (filePath: string, line: number) => void;
  /** Replace a single breakpoint's verified state (from adapter callback). */
  updateBreakpointVerified: (filePath: string, line: number, verified: boolean) => void;

  addWatch: (expression: string) => void;
  removeWatch: (expression: string) => void;
  setWatchResult: (expression: string, result: DebugVariable) => void;

  appendConsole: (event: DebugOutputEvent) => void;
  clearConsole: () => void;
  setConsoleInput: (input: string) => void;
}

let _entrySeq = 0;

export const useDebug = create<DebugState>((set) => ({
  session: { status: 'idle' },
  configs: [],
  activeConfig: null,
  adapterMissing: null,

  threads: [],
  frames: [],
  activeFrameId: null,
  scopes: [],
  variables: new Map(),

  breakpoints: new Map(),

  watches: [],
  watchResults: new Map(),

  consoleEntries: [],
  consoleInput: '',

  // ── Session ───────────────────────────────────────────────────────────────

  setSession: (state) => set({ session: state }),

  setConfigs: (configs) => set({ configs }),

  setActiveConfig: (config) => set({ activeConfig: config }),

  setAdapterMissing: (hint) => set({ adapterMissing: hint }),

  // ── Inspection ────────────────────────────────────────────────────────────

  setThreads: (threads) => set({ threads }),

  setFrames: (frames) => set({ frames }),

  setActiveFrameId: (id) => set({ activeFrameId: id }),

  setScopes: (scopes) => set({ scopes }),

  setVariables: (reference, vars) =>
    set((s) => {
      const next = new Map(s.variables);
      next.set(reference, vars);
      return { variables: next };
    }),

  clearInspection: () =>
    set({
      threads: [],
      frames: [],
      activeFrameId: null,
      scopes: [],
      variables: new Map(),
      watchResults: new Map(),
    }),

  // ── Breakpoints ───────────────────────────────────────────────────────────

  setBreakpointsForFile: (filePath, breakpoints) =>
    set((s) => {
      const next = new Map(s.breakpoints);
      if (breakpoints.length === 0) {
        next.delete(filePath);
      } else {
        next.set(filePath, breakpoints);
      }
      return { breakpoints: next };
    }),

  removeBreakpoint: (filePath, line) =>
    set((s) => {
      const existing = s.breakpoints.get(filePath);
      if (!existing) return {};
      const next = new Map(s.breakpoints);
      const filtered = existing.filter((b) => b.line !== line);
      if (filtered.length === 0) {
        next.delete(filePath);
      } else {
        next.set(filePath, filtered);
      }
      return { breakpoints: next };
    }),

  toggleBreakpoint: (filePath, line) =>
    set((s) => {
      const existing = s.breakpoints.get(filePath) ?? [];
      const next = new Map(s.breakpoints);
      const bp = existing.find((b) => b.line === line);
      if (bp) {
        next.set(
          filePath,
          existing.map((b) => (b.line === line ? { ...b, enabled: !b.enabled } : b))
        );
      }
      return { breakpoints: next };
    }),

  updateBreakpointVerified: (filePath, line, verified) =>
    set((s) => {
      const existing = s.breakpoints.get(filePath);
      if (!existing) return {};
      const next = new Map(s.breakpoints);
      next.set(
        filePath,
        existing.map((b) => (b.line === line ? { ...b, verified } : b))
      );
      return { breakpoints: next };
    }),

  // ── Watch ─────────────────────────────────────────────────────────────────

  addWatch: (expression) =>
    set((s) =>
      s.watches.includes(expression) ? {} : { watches: [...s.watches, expression] }
    ),

  removeWatch: (expression) =>
    set((s) => {
      const watches = s.watches.filter((w) => w !== expression);
      const watchResults = new Map(s.watchResults);
      watchResults.delete(expression);
      return { watches, watchResults };
    }),

  setWatchResult: (expression, result) =>
    set((s) => {
      const next = new Map(s.watchResults);
      next.set(expression, result);
      return { watchResults: next };
    }),

  // ── Console ───────────────────────────────────────────────────────────────

  appendConsole: (event) =>
    set((s) => {
      const entry: ConsoleEntry = {
        id: `dbg-${++_entrySeq}`,
        ts: Date.now(),
        category: event.category,
        text: event.output,
        source: event.source,
        line: event.line,
      };
      // Cap at 5000 entries.
      const entries = s.consoleEntries.length >= 5000
        ? [...s.consoleEntries.slice(-4999), entry]
        : [...s.consoleEntries, entry];
      return { consoleEntries: entries };
    }),

  clearConsole: () => set({ consoleEntries: [] }),

  setConsoleInput: (input) => set({ consoleInput: input }),
}));
