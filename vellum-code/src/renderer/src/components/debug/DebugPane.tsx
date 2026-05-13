/**
 * DebugPane.tsx — top-level debug sidebar tab.
 *
 * Mounts in the left sidebar when leftPaneTab === 'debug'.
 * Subscribes to all DAP IPC broadcasts and wires them to the debug store.
 * Renders: toolbar → call stack → variables → watch → breakpoints → console.
 */

import { useEffect, useCallback, type ReactElement } from 'react';
import { useDebug } from '@/stores/debug';
import { useLayout } from '@/stores/layout';
import { DebugToolbar } from './DebugToolbar';
import { CallStackPanel } from './CallStackPanel';
import { VariablesPanel } from './VariablesPanel';
import { WatchPanel } from './WatchPanel';
import { BreakpointsPanel } from './BreakpointsPanel';
import { DebugConsole } from './DebugConsole';
import { AdapterMissingBanner } from './AdapterMissingBanner';

export function DebugPane(): ReactElement {
  const setSession = useDebug((s) => s.setSession);
  const setThreads = useDebug((s) => s.setThreads);
  const setFrames = useDebug((s) => s.setFrames);
  const setScopes = useDebug((s) => s.setScopes);
  const setActiveFrameId = useDebug((s) => s.setActiveFrameId);
  const clearInspection = useDebug((s) => s.clearInspection);
  const appendConsole = useDebug((s) => s.appendConsole);
  const setAdapterMissing = useDebug((s) => s.setAdapterMissing);
  const setWatchResult = useDebug((s) => s.setWatchResult);
  const watches = useDebug((s) => s.watches);
  const session = useDebug((s) => s.session);
  const activeFrameId = useDebug((s) => s.activeFrameId);
  const setConfigs = useDebug((s) => s.setConfigs);
  const updateBreakpointVerified = useDebug((s) => s.updateBreakpointVerified);

  // ── Load configs on mount ─────────────────────────────────────────────────

  useEffect(() => {
    window.api.workspace.getCurrent().then((root) => {
      if (!root) return;
      window.api.debug.listConfigs(root).then(setConfigs).catch(() => setConfigs([]));
    });
  }, [setConfigs]);

  // ── Subscribe to IPC broadcasts ───────────────────────────────────────────

  useEffect(() => {
    const offState = window.api.debug.onStateChanged((state) => {
      setSession(state);
      // On idle/error, clear inspection data.
      if (state.status === 'idle' || state.status === 'error') {
        clearInspection();
      }
    });

    const offStopped = window.api.debug.onStopped(async (payload) => {
      // Fetch threads + stack trace on stop.
      try {
        const threads = await window.api.debug.getThreads();
        setThreads(threads);

        const frames = await window.api.debug.getStackTrace(payload.threadId);
        setFrames(frames);

        const topFrame = frames[0];
        if (topFrame) {
          setActiveFrameId(topFrame.id);
          const scopes = await window.api.debug.getScopes(topFrame.id);
          setScopes(scopes);
        }
      } catch {
        // Adapter may have resumed by the time we fetched — ignore.
      }
    });

    const offOutput = window.api.debug.onOutput((event) => {
      appendConsole(event);
    });

    const offAdapterMissing = window.api.debug.onAdapterMissing((hint) => {
      setAdapterMissing(hint);
    });

    const offBreakpointChanged = window.api.debug.onBreakpointChanged((event) => {
      updateBreakpointVerified(event.breakpoint.filePath, event.breakpoint.line, event.breakpoint.verified ?? false);
    });

    return () => {
      offState();
      offStopped();
      offOutput();
      offAdapterMissing();
      offBreakpointChanged();
    };
  }, [setSession, setThreads, setFrames, setScopes, setActiveFrameId, clearInspection, appendConsole, setAdapterMissing, updateBreakpointVerified]);

  // ── Re-evaluate watches when frame changes ────────────────────────────────

  useEffect(() => {
    if (session.status !== 'paused' || activeFrameId === null || watches.length === 0) return;
    for (const expr of watches) {
      window.api.debug.evaluate(expr, activeFrameId)
        .then((result) => setWatchResult(expr, result))
        .catch(() => {
          setWatchResult(expr, { name: expr, value: '<error>', variablesReference: 0 });
        });
    }
  }, [activeFrameId, session.status, watches, setWatchResult]);

  // ── Frame selection ───────────────────────────────────────────────────────

  const onSelectFrame = useCallback(async (frameId: number) => {
    setActiveFrameId(frameId);
    try {
      const scopes = await window.api.debug.getScopes(frameId);
      setScopes(scopes);
    } catch {
      // Frame may no longer be valid.
    }
  }, [setActiveFrameId, setScopes]);

  // ── Jump to file ──────────────────────────────────────────────────────────

  const openEditor = useLayout((s) => s.setLeftPaneTab);
  const openFile = useCallback((filePath: string, line: number) => {
    window.api.editor.openFile(filePath).then(() => {
      // Switch to files pane so the editor is visible.
      openEditor('files');
      // Scroll Monaco to the line via custom event (picked up by EditorPane).
      window.dispatchEvent(new CustomEvent('vlm:debug-goto', { detail: { filePath, line } }));
    }).catch(() => undefined);
  }, [openEditor]);

  return (
    <div className="vlm-debug-pane">
      <AdapterMissingBanner />
      <DebugToolbar />
      <div className="vlm-debug-scroll">
        <CallStackPanel onSelectFrame={onSelectFrame} onOpenFile={openFile} />
        <VariablesPanel />
        <WatchPanel />
        <BreakpointsPanel onOpenFile={openFile} />
        <DebugConsole />
      </div>
    </div>
  );
}
