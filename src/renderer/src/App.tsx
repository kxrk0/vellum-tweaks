import { useEffect, useState, useCallback, lazy, Suspense, useRef } from 'react';
import { RotateCcw } from 'lucide-react';
import { host, type HostMessage } from '@/lib/host';
import type { AgentEvent } from '@/lib/types';
import { useWorkspaceSettings } from '@/stores/workspaceSettings';
import { FeatureTour, isTourCompleted } from './components/onboarding/FeatureTour';
import { mergeDeltas } from '@/lib/merge-deltas';
import { useChat } from '@/stores/chat';
import { useTerminal } from '@/stores/terminal';
import { useStarred } from '@/stores/starred';
import { useLayout } from '@/stores/layout';
import { bootstrapBackground } from '@/stores/background';
import { bootstrapSubagents } from '@/stores/subagents';
import { useChatSessions } from '@/stores/chat-sessions';
import { useAttention } from './stores/attention';
import { isBackgroundEvent } from '@/lib/event-route';
import { useContextStore } from '@/stores/context';
import { useProjects } from '@/stores/projects';
import { DiffPreviewOverlay } from './components/diff/DiffPreviewOverlay';
import { useDiff } from '@/stores/diff';
import { anyOverlayOpen } from '@/stores/overlay-stack';
import { ComposerOverlay } from './components/composer/ComposerOverlay';
import { ToolApprovalOverlay } from './components/permissions/ToolApprovalOverlay';
import { ContextInspectorOverlay } from './components/context/ContextInspectorOverlay';
import { CommandPaletteOverlay } from './components/CommandPaletteOverlay';
import { PRDetailOverlay } from './components/pr/PRDetailOverlay';
import { WatcherToast } from './components/watcher/WatcherToast';
import { handleDeepLink } from '@/lib/deep-link-handler';
import { registerBuiltInCommands } from '@/lib/command-bootstrap';
import { useSnapshots } from '@/stores/snapshots';
import { undoOnce } from '@/lib/undo-redo';
import { t, useLocaleStore } from '@/i18n';
import { RecipePalette } from './components/recipes/RecipePalette';
import { UpdateCard } from './components/updater/UpdateCard';
import { HubLayout } from './components/hub/HubLayout';
import { ShortcutOverlay } from './components/overlays/ShortcutOverlay';
import { ConversationSearchOverlay } from './components/overlays/ConversationSearchOverlay';
import { QuickFileOverlay } from './components/overlays/QuickFileOverlay';
import { FileOpenListener } from './components/listeners/FileOpenListener';
import { WorkspaceSwitcherOverlay } from './components/overlays/WorkspaceSwitcherOverlay';
import { GitHubRepoOverlay } from './components/hub/GitHubRepoOverlay';
import { McpConnectionsOverlay } from './components/overlays/McpConnectionsOverlay';
import { ErrorBoundary } from './components/error/ErrorBoundary';
import { HooksFiredListener } from './components/listeners/HooksFiredListener';
import { DialogFocusGuard } from './components/DialogFocusGuard';
import { KeyHealthListener } from './components/listeners/KeyHealthListener';
import { SettingsImportModal } from './components/SettingsImportModal';
import { SpendBlockedModal } from './components/SpendBlockedModal';
import { SlashHelpOverlay } from './components/SlashHelpOverlay';
import { ToastOverlay } from './components/ToastOverlay';
import { ConfirmHost } from './components/ConfirmDialog';

// Rarely-open, heavy surfaces load on first use instead of padding the boot
// bundle: Settings drags in 20+ tab components, onboarding only ever shows
// once, and the graph/debate overlays are power-user features.
// Opened by an event, never at first paint: their chunks load after it.
const TaskPlanOverlay = lazy(() =>
  import('./components/hub/TaskPlanOverlay').then((m) => ({ default: m.TaskPlanOverlay }))
);
const LessonsOverlay = lazy(() =>
  import('./components/hub/LessonsOverlay').then((m) => ({ default: m.LessonsOverlay }))
);
const SentinelOverlay = lazy(() =>
  import('./components/overlays/SentinelOverlay').then((m) => ({ default: m.SentinelOverlay }))
);
const AutomationsOverlay = lazy(() =>
  import('./components/overlays/AutomationsOverlay').then((m) => ({ default: m.AutomationsOverlay }))
);
const Settings = lazy(() =>
  import('./components/Settings').then((m) => ({ default: m.Settings }))
);
const OnboardingWizard = lazy(() =>
  import('./components/onboarding/OnboardingWizard').then((m) => ({ default: m.OnboardingWizard }))
);
const ConversationGraph = lazy(() =>
  import('./components/timetravel/ConversationGraph').then((m) => ({ default: m.ConversationGraph }))
);

/**
 * Top-level app shell — Hub-only (GUI-first agent surface).
 *
 * Renders <HubLayout /> as the sole UI. The legacy IDE 3-column layout
 * (FileTree + Monaco + Terminal + ChatTimeline) was retired — Hub is now
 * the only mode. All shared overlays (diff approval, tool approval,
 * onboarding, settings) are still rendered above the Hub shell.
 */
export function App() {
  // Subscribed at the root so a language switch re-renders the whole tree once:
  // more than twenty components read `t()` at render without `useT()`, and would
  // otherwise keep the language they last painted in until something else
  // changed. A memoised component still needs `useT()` of its own.
  useLocaleStore((s) => `${s.locale}:${s.rev}`);
  const initialised = useChat((s) => s.initialised);
  const setInit = useChat((s) => s.setInit);
  const setBusy = useChat((s) => s.setBusy);
  const setMode = useChat((s) => s.setMode);
  const setModel = useChat((s) => s.setModel);
  const setConfiguredProviders = useChat((s) => s.setConfiguredProviders);
  const setWorkspaceRoot = useChat((s) => s.setWorkspaceRoot);

  /** The scratch folder, when main says the current root IS it. Kept in a ref
   *  so the effect below can skip registering it as one of the user's repos. */
  const scratchRootRef = useRef<string | null>(null);

  // Main can bind a workspace on its own: the first time the agent writes with
  // no project open it adopts the default working folder. Without this the UI
  // would keep offering "Choose a project" while the work happened elsewhere.
  useEffect(() => {
    const unsub = window.api?.workspace?.onRootChanged?.((root, isScratch) => {
      scratchRootRef.current = isScratch ? root : null;
      setWorkspaceRoot(root, !!isScratch);
    });
    return unsub;
  }, [setWorkspaceRoot]);
  const setModels = useChat((s) => s.setModels);
  const applyAgentEvent = useChat((s) => s.applyAgentEvent);
  const workspaceRoot = useChat((s) => s.workspaceRoot);
  const ensureProjectForRoot = useProjects((s) => s.ensureProjectForRoot);
  const refreshWorkspaceSettings = useWorkspaceSettings((s) => s.refresh);
  const resetWorkspaceSettings = useWorkspaceSettings((s) => s.reset);

  const conversationGraphOpen     = useLayout((s) => s.conversationGraphOpen);
  const setConversationGraphOpen  = useLayout((s) => s.setConversationGraphOpen);
  const toggleConversationGraph   = useLayout((s) => s.toggleConversationGraphOpen);
  const recipePaletteOpen         = useLayout((s) => s.recipePaletteOpen);
  const setRecipePaletteOpen      = useLayout((s) => s.setRecipePaletteOpen);
  const toggleRecipePalette       = useLayout((s) => s.toggleRecipePalette);

  // Modal fallback — used when no workspace is open (no EditorPane to embed into).
  const [showSettings, setShowSettings] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<'providers' | 'memory' | 'rules' | 'hooks' | 'spend-limits' | undefined>(undefined);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [onboardingDone, setOnboardingDone] = useState(
    () => localStorage.getItem('vellum.onboarding.complete') === '1'
  );
  // FeatureTour kicks in once the user finishes the OnboardingWizard for
  // the first time. Subsequent boots skip it (tracked in localStorage).
  const [tourOpen, setTourOpen] = useState(false);

  // Deep-link routing — subscribe to vellum:// protocol activations from main.
  useEffect(() => {
    const off = window.api.protocol?.onDeepLink?.((link) => { handleDeepLink(link); });
    return () => { off?.(); };
  }, []);

  // Snapshot store — used for double-Esc rollback.
  const activeChatId = useChatSessions((s) => s.activeChatId);
  const bootstrapSnapshots = useSnapshots((s) => s.bootstrap);

  // Hub mode has no editor surface, so Settings always opens as a top-level
  // modal regardless of workspace state. The tab selectors below preserve
  // deep-link routing (e.g. IndexProgressChip → settings:index).
  const openSettings = useCallback(() => {
    setSettingsInitialTab(undefined);
    setShowSettings(true);
  }, []);

  const openConversationGraph = useCallback(() => setConversationGraphOpen(true), [setConversationGraphOpen]);

  const openRecipePalette = useCallback(() => setRecipePaletteOpen(true), [setRecipePaletteOpen]);

  // Register built-in commands once on mount.
  useEffect(() => {
    return registerBuiltInCommands({ openSettings, openConversationGraph, openRecipePalette });
  }, [openSettings, openConversationGraph, openRecipePalette]);

  // The advisory post-turn typecheck no longer toasts (user call 2026-09-14).
  // It fired on every turn that left the tree red — which, mid-task, is most
  // of them — and a banner over the composer saying "tsc errors" is noise
  // when the agent is three steps from fixing them. Main still runs the check
  // and still broadcasts; nothing in the transcript claims otherwise, and the
  // rail's Changes tab and `/verify` are where a human asks on purpose.

  // Hub sidebar settings shortcut — dispatch vlm:open-settings to open Settings modal.
  useEffect(() => {
    function onHubOpenSettings(e: Event) {
      const detail = (e as CustomEvent<{ tab?: string }>).detail;
      setSettingsInitialTab(
        (detail?.tab as typeof settingsInitialTab) ?? undefined
      );
      setShowSettings(true);
    }
    window.addEventListener('vlm:open-settings', onHubOpenSettings);
    return () => window.removeEventListener('vlm:open-settings', onHubOpenSettings);
  }, []);

  // Focus-diff-overlay event — fired by the diff badge in ComposerStatusLine.
  // If a diff is currently pending the overlay is already visible (fixed-position); a
  // no-op is correct. When the queue is empty we surface a brief info toast instead.
  useEffect(() => {
    function onFocusDiffOverlay() {
      if (useDiff.getState().active !== null) return;
      window.dispatchEvent(
        new CustomEvent('vlm:toast', { detail: { tone: 'info', message: 'No diff request is currently active.' } })
      );
    }
    window.addEventListener('vlm:focus-diff-overlay', onFocusDiffOverlay);
    return () => window.removeEventListener('vlm:focus-diff-overlay', onFocusDiffOverlay);
  }, []);

  // Bootstrap background task manager — fetch initial list + subscribe to updates.
  useEffect(() => {
    let unsub: (() => void) | undefined;
    let gone = false;
    // The bootstrap is async and StrictMode runs the effect twice: the first
    // cleanup fired before the promise resolved, so its subscription leaked —
    // two listeners, every delta applied twice, every word doubled in the
    // subagent transcript (user screenshot 2026-09-02).
    bootstrapBackground().then((fn) => { if (gone) fn(); else unsub = fn; }).catch(() => {/* no-op — main may not have the handler yet */});
    return () => { gone = true; unsub?.(); };
  }, []);

  // Bootstrap subagent dock — mirror of main's SubagentManager (Multitask mode).
  useEffect(() => {
    let unsub: (() => void) | undefined;
    let gone = false;
    // The bootstrap is async and StrictMode runs the effect twice: the first
    // cleanup fired before the promise resolved, so its subscription leaked —
    // two listeners, every delta applied twice, every word doubled in the
    // subagent transcript (user screenshot 2026-09-02).
    bootstrapSubagents().then((fn) => { if (gone) fn(); else unsub = fn; }).catch(() => {/* no-op */});
    return () => { gone = true; unsub?.(); };
  }, []);

  // Prefetch snapshots for the active chat so rewind/double-Esc can act immediately.
  useEffect(() => {
    if (activeChatId) void bootstrapSnapshots(activeChatId);
  }, [activeChatId, bootstrapSnapshots]);

  // A compaction belongs to the conversation it compacted. Both of these are
  // read by the context inspector, and neither was cleared on a switch — so
  // the panel reported another chat's compaction, and a compaction running in
  // the chat you left showed its progress bar in the one you opened.
  useEffect(() => {
    useContextStore.setState({ compactProgress: null, lastCompactResult: null });
  }, [activeChatId]);

  // Refresh per-workspace settings whenever the path changes.
  //
  // It also used to push the path onto a localStorage list of recent
  // workspaces. Nothing read that list: the switcher's recents come from
  // main's `loadRecents`, which stats every path and drops the ones that are
  // gone. A read-modify-write per workspace switch, into a store with no
  // reader.
  useEffect(() => {
    if (workspaceRoot) {
      void refreshWorkspaceSettings(workspaceRoot);
      // Binding a repo registers it as a project so it shows in the sidebar
      // immediately — the first chat under it then nests automatically.
      // NOT the scratch folder: the agent adopts it on its own when a chat
      // has no project, and filing it under Repositories put a folder the
      // user never chose in the list of folders they did.
      if (workspaceRoot !== scratchRootRef.current) {
        void ensureProjectForRoot(workspaceRoot);
      }
    } else {
      resetWorkspaceSettings();
    }
  }, [workspaceRoot, refreshWorkspaceSettings, resetWorkspaceSettings, ensureProjectForRoot]);

  // Reflect the active workspace + chat title in the window title bar so
  // OS task-switchers / dock previews surface the right context.
  const activeChatTitle = useChatSessions(
    (s) => s.sessions.find((sess) => sess.id === s.activeChatId)?.title ?? null
  );
  useEffect(() => {
    const parts: string[] = ['Vellum Code'];
    if (workspaceRoot) {
      const name = workspaceRoot.split(/[/\\]/).filter(Boolean).pop() ?? workspaceRoot;
      parts.push(name);
    }
    if (activeChatTitle) parts.push(activeChatTitle);
    document.title = parts.join(' · ');
  }, [workspaceRoot, activeChatTitle]);

  // Rewind toast listener — fired by the double-Esc handler above. It reports
  // what the undo DID (files restored, or nothing to undo) rather than naming
  // a turn: the old text said "Restored to turn N" about the turn it was
  // already on, which is both wrong and the opposite of reassuring.
  const [rewindToast, setRewindToast] = useState<{
    restored: number | null;
    failed?: number;
  } | null>(null);
  useEffect(() => {
    function onRewindToast(e: Event) {
      const detail = (e as CustomEvent<{ restored: number | null; failed?: number }>).detail;
      setRewindToast(detail);
      setTimeout(() => setRewindToast(null), 2800);
    }
    window.addEventListener('vlm:rewind-toast', onRewindToast);
    return () => window.removeEventListener('vlm:rewind-toast', onRewindToast);
  }, []);

  // Global keyboard shortcuts — Hub-only set.
  //   Cmd/Ctrl+Shift+P — command palette
  //   Cmd/Ctrl+Shift+G — conversation graph
  //   Cmd/Ctrl+Shift+D — debate overlay
  //   Cmd/Ctrl+Shift+R — recipe palette
  //   Cmd/Ctrl+,       — settings modal
  //   Double-Esc       — undo the last turn (same path as /undo)
  useEffect(() => {
    let lastEscAt = 0;

    function onKeyDown(e: KeyboardEvent) {
      const isModifier = e.metaKey || e.ctrlKey;

      if (e.key === 'Escape' && !isModifier) {
        // Stand down when a modal/approval overlay is open. Those overlays keep
        // the agent busy and run their OWN window-level Escape handler; App
        // registered first, so without this gate App's abort would fire before
        // the overlay's reject — Escape-to-reject-one-diff would kill the run.
        // The overlay's own handler still closes just itself.
        if (anyOverlayOpen()) return;
        // Single Esc stops a running agent — the Stop button's "Stop (Esc)"
        // tooltip promised this but nothing was wired. Read busy fresh from the
        // store so we don't need it in the effect deps.
        if (useChat.getState().busy) {
          host.send({ type: 'abort' });
          return;
        }
        const now = Date.now();
        const active = document.activeElement;
        const isInputFocused =
          active instanceof HTMLInputElement ||
          active instanceof HTMLTextAreaElement ||
          (active instanceof HTMLElement && active.isContentEditable);
        if (!isInputFocused && now - lastEscAt < 400) {
          lastEscAt = 0;
          if (activeChatId) {
            /**
             * The same `undoOnce` the card's Undo and `/undo` go through.
             *
             * This used to call `snapshots.restore(getLatestSnapshot(...))`
             * directly, and that was wrong twice over. The NEWEST snapshot is
             * the tree as it stood after the last turn — so the gesture did
             * not undo that turn at all; it threw away whatever had changed
             * SINCE, which on a machine where the user edits their own files
             * is the user's own work. And a raw restore captures no redo
             * target, so there was nothing to go back to.
             *
             * Two presses of Escape is not a gesture anyone means twice, and
             * the toast said "Restored to turn N" about a turn it had not
             * moved off. `undoOnce` walks one turn back, captures the current
             * tree first, and repeats walk backwards — which is what the
             * shortcut was always described as doing.
             */
            void undoOnce(activeChatId)
              .then((r) => {
                window.dispatchEvent(new CustomEvent('vlm:rewind-toast', {
                  detail: r.ok
                    ? { restored: r.restored, failed: r.failed, depth: r.depth }
                    : { restored: null },
                }));
              })
              .catch((err: unknown) => {
                // A refusal has a reason worth reading — the snapshot belongs
                // to a folder that is no longer the open one. Swallowed, the
                // gesture looked like it had done nothing.
                window.dispatchEvent(new CustomEvent('vlm:toast', {
                  detail: { tone: 'error', message: err instanceof Error ? err.message : String(err) },
                }));
              });
          }
          return;
        }
        lastEscAt = now;
        return;
      }

      if (isModifier && e.shiftKey && e.key === 'P') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
        return;
      }
      if (isModifier && e.shiftKey && (e.key === 'G' || e.key === 'g')) {
        e.preventDefault();
        toggleConversationGraph();
        return;
      }
      if (isModifier && e.shiftKey && (e.key === 'R' || e.key === 'r')) {
        e.preventDefault();
        toggleRecipePalette();
        return;
      }
      if (isModifier && e.shiftKey && (e.key === 'W' || e.key === 'w')) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('vellum:open-workspace-switcher'));
        return;
      }
      if (isModifier && e.shiftKey && (e.key === 'S' || e.key === 's')) {
        // Star the last assistant turn — quick "save this answer" keystroke.
        e.preventDefault();
        const { turns } = useChat.getState();
        let lastAssistantIdx = -1;
        for (let i = turns.length - 1; i >= 0; i--) {
          if (turns[i]?.kind === 'assistant') { lastAssistantIdx = i; break; }
        }
        if (lastAssistantIdx >= 0) {
          const chatId = useChatSessions.getState().activeChatId;
          useStarred.getState().toggle(chatId, lastAssistantIdx);
          const isNowStarred = useStarred.getState().isStarred(chatId, lastAssistantIdx);
          window.dispatchEvent(new CustomEvent('vlm:toast', {
            detail: { tone: 'success', message: isNowStarred ? 'Starred last response.' : 'Unstarred last response.' },
          }));
        }
        return;
      }
      if (isModifier && !e.shiftKey && e.key === ',') {
        e.preventDefault();
        openSettings();
        return;
      }
      // Ctrl/Cmd+` — toggle the bottom terminal panel (VS Code parity).
      if (isModifier && !e.shiftKey && e.key === '`') {
        e.preventDefault();
        useTerminal.getState().toggle();
        return;
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    toggleConversationGraph,
    toggleRecipePalette,
    activeChatId,
    openSettings,
  ]);

  useEffect(() => {
    // Agent-event coalescing buffer. Streaming providers fire text-delta /
    // thinking-delta / tool-input-delta events at network speed (often
    // 50–200/s for fast providers). Applying each one synchronously
    // triggered a Zustand mutation → React render → ReactMarkdown reparse
    // → rail-rerender storm that locked the UI for the full duration of
    // long responses. We buffer the deltas and flush them on the next
    // animation frame, capping the render rate at ~60Hz regardless of the
    // upstream chunk rate. Non-streaming events (turn-started, tool-use,
    // execute, errors, etc.) are flushed immediately so spinners and
    // approval prompts don't lag behind.
    const eventQueue: AgentEvent[] = [];
    let flushRaf = 0;
    let flushTimer: ReturnType<typeof setTimeout> | undefined;

    const flushEvents = (): void => {
      if (flushRaf) cancelAnimationFrame(flushRaf);
      if (flushTimer) clearTimeout(flushTimer);
      flushRaf = 0;
      flushTimer = undefined;
      if (eventQueue.length === 0) return;
      // Drain into Zustand as FEW set() calls as the queue allows. React 18
      // batches the renders either way — what it does not batch is the store
      // itself: every applyAgentEvent is a set(), and every set() re-runs all
      // ~85 live useChat selectors in the tree. A fast provider put 200
      // events in a frame, which is 17,000 selector runs to paint one frame
      // (user report 2026-09-14). Merged, the same frame is a handful.
      const drained = mergeDeltas(eventQueue.splice(0));
      for (const e of drained) applyAgentEvent(e);
    };

    const queueDelta = (e: AgentEvent): void => {
      eventQueue.push(e);
      if (flushRaf || flushTimer) return;
      flushRaf = requestAnimationFrame(flushEvents);
      // Chromium stops serving animation frames to a hidden or fully occluded
      // window — the app behind a fullscreen game gets none at all. Without a
      // second clock the whole turn's deltas sat in this queue and painted in
      // one burst the moment the window came forward, which is exactly what
      // "the model answers all at once" looks like. The timer drains at a
      // slower rate when frames stop coming; whichever fires first wins and
      // cancels the other.
      flushTimer = setTimeout(flushEvents, 100);
    };

    const isDelta = (e: AgentEvent): boolean =>
      e.type === 'text-delta' ||
      e.type === 'thinking-delta' ||
      e.type === 'tool-input-delta' ||
      // Live stdout fires per raw PTY chunk (uncoalesced) — batch it at 60Hz
      // with the other deltas so a chatty build doesn't storm the renderer.
      // Accumulation in the reducer is additive, so batching preserves order.
      e.type === 'tool-output-chunk';

    const off = host.subscribe(onHostMessage);
    host.send({ type: 'request-init' });
    return () => {
      off();
      if (flushRaf) cancelAnimationFrame(flushRaf);
      if (flushTimer) clearTimeout(flushTimer);
    };

    function onHostMessage(msg: HostMessage) {
      switch (msg.type) {
        case 'init':
          setInit(msg.state);
          // GUI-first agentic app — the agent always runs at full autonomy.
          // There is no agent-mode picker; coerce any persisted or
          // workspace-default mode back to 'agent'.
          if (msg.state.mode !== 'agent') {
            setMode('agent');
            host.send({ type: 'change-mode', mode: 'agent' });
          }
          return;
        case 'state-patch':
          if (msg.patch.busy !== undefined) setBusy(msg.patch.busy);
          if (msg.patch.mode) {
            setMode('agent');
            if (msg.patch.mode !== 'agent') host.send({ type: 'change-mode', mode: 'agent' });
          }
          if (msg.patch.provider && msg.patch.model)
            setModel(msg.patch.provider, msg.patch.model);
          if (msg.patch.configuredProviders)
            setConfiguredProviders(msg.patch.configuredProviders);
          if ('workspaceRoot' in msg.patch)
            setWorkspaceRoot(msg.patch.workspaceRoot ?? null);
          return;
        case 'agent-event': {
          const e = msg.event;
          // Cross-session guard: an event stamped with a chatId that is NOT
          // the active session must never mutate the visible timeline — and
          // with no active session, none is (lib/event-route.ts). Track its
          // running state for the sidebar dot instead; the full transcript is
          // persisted and replays on switch.
          if (msg.chatId) {
            const activeId = useChatSessions.getState().activeChatId;
            if (isBackgroundEvent(msg.chatId, activeId)) {
              const sessions = useChatSessions.getState();
              const attention = useAttention.getState();
              if (e.type === 'turn-started') {
                sessions.setRunning(msg.chatId, true);
                sessions.resetLiveTail(msg.chatId);
                attention.noteTurnStarted(msg.chatId);
              } else if ((e.type === 'turn-end' && e.final !== false) || e.type === 'error' || e.type === 'aborted') {
                sessions.setRunning(msg.chatId, false);
                // What the chat is waiting on, for the attention list.
                if (e.type === 'error') attention.noteFailed(msg.chatId, e.message);
                else if (e.type === 'aborted') attention.forget(msg.chatId);
                else attention.noteTurnEnded(msg.chatId);
              } else if (e.type === 'tool-execute-start' && e.name === 'ask_followup_question') {
                const question = e.input['question'];
                attention.noteQuestion(msg.chatId, typeof question === 'string' ? question : '');
              } else if (e.type === 'text-delta') {
                // Feed the sidebar hover preview — the background chat's
                // last streamed words, so the dot answers "doing what?".
                sessions.appendLiveTail(msg.chatId, e.text);
              }
              return;
            }
            if (e.type === 'turn-started') {
              useChatSessions.getState().setRunning(msg.chatId, true);
            } else if ((e.type === 'turn-end' && e.final !== false) || e.type === 'error' || e.type === 'aborted') {
              useChatSessions.getState().setRunning(msg.chatId, false);
            }
          }
          if (isDelta(e)) {
            queueDelta(e);
          } else {
            // Drain pending deltas first so ordering stays intact, then
            // apply this urgent event in the same microtask.
            flushEvents();
            applyAgentEvent(e);
            // Toast provider errors so the user notices even when they
            // weren't watching the bubble. Action button switches to
            // Ollama (no key, no quota) so they can keep working.
            if (e.type === 'error' && e.message) {
              const errMsg = String(e.message);
              const isAuth = /api key|unauthori[zs]ed|401/i.test(errMsg);
              const isQuota = /quota|429|rate.?limit|exceeded/i.test(errMsg);
              // Auth is NOT handled here. `KeyHealthListener` owns it: it is
              // the same agent event, and it already names the provider
              // properly, clears the provider's "last validated" marker and
              // speaks through the dictionary. Both fired, so one rejected key
              // arrived as two stacked red toasts — "google: auth failed" and
              // "Google API key was rejected" — on top of the line the
              // transcript already showed, three surfaces for one fact
              // (user screenshot 2026-09-17). Quota has no other owner, so it
              // stays.
              if (isQuota && !isAuth) {
                void import('./lib/toast').then(({ toast }) => {
                  void import('./stores/chat').then(({ useChat }) => {
                    const provider = useChat.getState().provider;
                    if (provider === 'ollama') {
                      toast.error(`Ollama: ${errMsg.slice(0, 80)}`);
                      return;
                    }
                    // Recovery routes to Providers settings — the old "Switch to
                    // Ollama" hardcoded a local llama3.2 tag that usually isn't
                    // pulled, so it just failed again. Fixing the key (or picking
                    // another provider) there always works.
                    toast.error(`${provider}: quota / rate limit`, {
                      label: 'Open Settings',
                      onClick: () => {
                        window.dispatchEvent(
                          new CustomEvent('vlm:open-settings', { detail: { tab: 'providers' } }),
                        );
                      },
                    });
                  });
                });
              }
            }
          }
          return;
        }
        case 'configured-providers':
          setConfiguredProviders(msg.providers);
          return;
        case 'models-list':
          setModels(msg.provider, msg.models);
          return;
        case 'toast':
          // eslint-disable-next-line no-console
          console.log(`[${msg.tone}] ${msg.message}`);
          return;
      }
    }
  }, [
    setInit,
    setBusy,
    setMode,
    setModel,
    setConfiguredProviders,
    setWorkspaceRoot,
    setModels,
    applyAgentEvent
  ]);

  if (!initialised) {
    return (
      <div className="flex h-full items-center justify-center bg-bg-base">
        <div className="text-[12px] text-text-tertiary tracking-[0.18em] uppercase font-mono">
          Loading…
        </div>
      </div>
    );
  }

  // Overlays mounted above the Hub shell — agent events fire regardless of
  // which surface is focused. QuickFile / Symbol / Goto-line overlays were
  // removed with the IDE retirement; they targeted the editor pane.
  const sharedOverlays = (
    <>
      <ContextInspectorOverlay />
      <DiffPreviewOverlay />
      <ToolApprovalOverlay />
      <ComposerOverlay />
      <WatcherToast />
      <UpdateCard />
      {conversationGraphOpen && (
        <Suspense fallback={null}>
          <ConversationGraph open={conversationGraphOpen} onClose={() => setConversationGraphOpen(false)} />
        </Suspense>
      )}
      <PRDetailOverlay />
      <CommandPaletteOverlay open={paletteOpen} onClose={() => setPaletteOpen(false)} />
      <RecipePalette open={recipePaletteOpen} onClose={() => setRecipePaletteOpen(false)} />
      {rewindToast !== null && (
        <div className="vlm-rewind-toast" role="status" aria-live="polite">
          <RotateCcw className="h-3 w-3 shrink-0" />
          {rewindToast.restored === null
            ? t('turn.nothingToUndo')
            : rewindToast.failed
              ? `${t('turn.undone', { count: rewindToast.restored })} ${t('turn.undonePartial', { count: rewindToast.failed })}`
              : t('turn.undone', { count: rewindToast.restored })}
        </div>
      )}
      {!onboardingDone && (
        <Suspense fallback={null}>
          <OnboardingWizard onComplete={() => {
            setOnboardingDone(true);
            // FeatureTour internally waits for the changelog to close before
            // it paints, so a plain delayed open is safe here.
            if (!isTourCompleted()) setTimeout(() => setTourOpen(true), 350);
          }} />
        </Suspense>
      )}
      <FeatureTour open={tourOpen} onClose={() => setTourOpen(false)} />
      {showSettings && (
        <Suspense fallback={null}>
          <Settings
            onClose={() => { setShowSettings(false); setSettingsInitialTab(undefined); }}
            initialTab={settingsInitialTab}
          />
        </Suspense>
      )}
      {/* Each overlay gets its own ErrorBoundary so a single overlay
          crashing doesn't take down the rest of the renderer. */}
      <ErrorBoundary fallback={() => null}><ShortcutOverlay /></ErrorBoundary>
      <ErrorBoundary fallback={() => null}><ConversationSearchOverlay /></ErrorBoundary>
      <ErrorBoundary fallback={() => null}><QuickFileOverlay /></ErrorBoundary>
      <ErrorBoundary fallback={() => null}><FileOpenListener /></ErrorBoundary>
      <ErrorBoundary fallback={() => null}><WorkspaceSwitcherOverlay /></ErrorBoundary>
      <ErrorBoundary fallback={() => null}><GitHubRepoOverlay /></ErrorBoundary>
      <ErrorBoundary fallback={() => null}><McpConnectionsOverlay /></ErrorBoundary>
      <ErrorBoundary fallback={() => null}><Suspense fallback={null}><AutomationsOverlay /></Suspense></ErrorBoundary>
      <ErrorBoundary fallback={() => null}><Suspense fallback={null}><SentinelOverlay /></Suspense></ErrorBoundary>
      <ErrorBoundary fallback={() => null}><Suspense fallback={null}><TaskPlanOverlay /></Suspense></ErrorBoundary>
      <ErrorBoundary fallback={() => null}><Suspense fallback={null}><LessonsOverlay /></Suspense></ErrorBoundary>
      {/* One trap for every role="dialog" in the window. Nineteen panels
          promised aria-modal and none of them held focus. */}
      <ErrorBoundary fallback={() => null}><DialogFocusGuard /></ErrorBoundary>
      <ErrorBoundary fallback={() => null}><HooksFiredListener /></ErrorBoundary>
      <ErrorBoundary fallback={() => null}><KeyHealthListener /></ErrorBoundary>
      <ErrorBoundary fallback={() => null}><SettingsImportModal workspaceRoot={workspaceRoot} /></ErrorBoundary>
      <ErrorBoundary fallback={() => null}><SpendBlockedModal /></ErrorBoundary>
      <ErrorBoundary fallback={() => null}><SlashHelpOverlay /></ErrorBoundary>
      <ErrorBoundary fallback={() => null}><ToastOverlay /></ErrorBoundary>
      <ErrorBoundary fallback={() => null}><ConfirmHost /></ErrorBoundary>
    </>
  );

  return <HubLayout overlays={sharedOverlays} />;
}
