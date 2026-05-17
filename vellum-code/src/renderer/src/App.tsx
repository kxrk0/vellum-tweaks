import { useEffect, useState, useCallback } from 'react';
import { RotateCcw } from 'lucide-react';
import { host, type HostMessage } from '@/lib/host';
import type { AgentEvent } from '@/lib/types';
import { pushRecentWorkspace } from '@/lib/recent-workspaces';
import { useWorkspaceSettings } from '@/stores/workspaceSettings';
import { OnboardingWizard } from './components/onboarding/OnboardingWizard';
import { FeatureTour, isTourCompleted } from './components/onboarding/FeatureTour';
import { useChat } from '@/stores/chat';
import { useStarred } from '@/stores/starred';
import { useLayout } from '@/stores/layout';
import { bootstrapBackground } from '@/stores/background';
import { bootstrapSubagents } from '@/stores/subagents';
import { bootstrapTimelineEvents } from '@/stores/timeline-events';
import { useChatSessions } from '@/stores/chat-sessions';
import { OnboardingFlow } from './components/OnboardingFlow';
import { Settings } from './components/Settings';
import { useEditor } from '@/stores/editor';
import { DiffPreviewOverlay } from './components/diff/DiffPreviewOverlay';
import { useDiff } from '@/stores/diff';
import { ComposerOverlay } from './components/composer/ComposerOverlay';
import { ToolApprovalOverlay } from './components/permissions/ToolApprovalOverlay';
import { ContextInspectorOverlay } from './components/context/ContextInspectorOverlay';
import { CommandPaletteOverlay } from './components/CommandPaletteOverlay';
import { DebateOverlay } from './components/debate/DebateOverlay';
import { ConversationGraph } from './components/timetravel/ConversationGraph';
import { PRDetailOverlay } from './components/pr/PRDetailOverlay';
import { PreCommitChecklist } from './components/precommit/PreCommitChecklist';
import { WatcherToast } from './components/watcher/WatcherToast';
import { handleDeepLink } from '@/lib/deep-link-handler';
import { ChatSharePlaceholder } from './components/share/ChatSharePlaceholder';
import { registerBuiltInCommands } from '@/lib/command-bootstrap';
import { useSnapshots } from '@/stores/snapshots';
import { RecipePalette } from './components/recipes/RecipePalette';
import { CodemodWizard } from './components/codemod/CodemodWizard';
import { UpdateBanner } from './components/updater/UpdateBanner';
import { HubLayout } from './components/hub/HubLayout';
import { ShortcutOverlay } from './components/overlays/ShortcutOverlay';
import { ConversationSearchOverlay } from './components/overlays/ConversationSearchOverlay';
import { QuickFileOverlay } from './components/overlays/QuickFileOverlay';
import { WorkspaceSwitcherOverlay } from './components/overlays/WorkspaceSwitcherOverlay';
import { ErrorBoundary } from './components/error/ErrorBoundary';
import { HooksFiredListener } from './components/listeners/HooksFiredListener';
import { SpendBlockedModal } from './components/SpendBlockedModal';
import { SlashHelpOverlay } from './components/SlashHelpOverlay';
import { ToastOverlay } from './components/ToastOverlay';
import { ConfirmHost } from './components/ConfirmDialog';
import { ShareOverlay } from './components/share/ShareOverlay';
import { serializeTurnsToMarkdown } from './lib/slash-commands';

/**
 * Top-level app shell — Hub-only (GUI-first agent surface).
 *
 * Renders <HubLayout /> as the sole UI. The legacy IDE 3-column layout
 * (FileTree + Monaco + Terminal + ChatTimeline) was retired — Hub is now
 * the only mode. All shared overlays (diff approval, tool approval,
 * onboarding, settings) are still rendered above the Hub shell.
 */
export function App() {
  const initialised = useChat((s) => s.initialised);
  const setInit = useChat((s) => s.setInit);
  const setBusy = useChat((s) => s.setBusy);
  const setMode = useChat((s) => s.setMode);
  const setModel = useChat((s) => s.setModel);
  const setConfiguredProviders = useChat((s) => s.setConfiguredProviders);
  const setWorkspaceRoot = useChat((s) => s.setWorkspaceRoot);
  const setModels = useChat((s) => s.setModels);
  const applyAgentEvent = useChat((s) => s.applyAgentEvent);
  const configured = useChat((s) => s.configuredProviders);
  const workspaceRoot = useChat((s) => s.workspaceRoot);
  const refreshWorkspaceSettings = useWorkspaceSettings((s) => s.refresh);
  const resetWorkspaceSettings = useWorkspaceSettings((s) => s.reset);

  const conversationGraphOpen     = useLayout((s) => s.conversationGraphOpen);
  const setConversationGraphOpen  = useLayout((s) => s.setConversationGraphOpen);
  const toggleConversationGraph   = useLayout((s) => s.toggleConversationGraphOpen);
  const recipePaletteOpen         = useLayout((s) => s.recipePaletteOpen);
  const setRecipePaletteOpen      = useLayout((s) => s.setRecipePaletteOpen);
  const toggleRecipePalette       = useLayout((s) => s.toggleRecipePalette);
  const codemodWizardOpen         = useLayout((s) => s.codemodWizardOpen);
  const setCodemodWizardOpen      = useLayout((s) => s.setCodemodWizardOpen);

  // Modal fallback — used when no workspace is open (no EditorPane to embed into).
  const [showSettings, setShowSettings] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<'providers' | 'memory' | 'rules' | 'hooks' | 'editor' | 'snippets' | 'terminal' | 'index' | 'dna' | 'spend-limits' | undefined>(undefined);
  const openVirtualTab = useEditor((s) => s.openVirtualTab);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [debateOpen, setDebateOpen] = useState(false);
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

  // Share route — detect #/share/{id} hash and render the placeholder overlay.
  const [shareId, setShareId] = useState<string | null>(() => {
    const m = window.location.hash.match(/^#\/share\/(.+)$/);
    return m?.[1] ?? null;
  });
  useEffect(() => {
    function onHashChange() {
      const m = window.location.hash.match(/^#\/share\/(.+)$/);
      setShareId(m?.[1] ?? null);
    }
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // Snapshot store — used for double-Esc rollback.
  const activeChatId = useChatSessions((s) => s.activeChatId);
  const getLatestSnapshot = useSnapshots((s) => s.getLatestSnapshot);
  const bootstrapSnapshots = useSnapshots((s) => s.bootstrap);

  // Hub mode has no editor surface, so Settings always opens as a top-level
  // modal regardless of workspace state. The tab selectors below preserve
  // deep-link routing (e.g. IndexProgressChip → settings:index).
  const openSettings = useCallback(() => {
    setSettingsInitialTab(undefined);
    setShowSettings(true);
  }, []);

  const openDebate = useCallback(() => setDebateOpen(true), []);
  const openConversationGraph = useCallback(() => setConversationGraphOpen(true), [setConversationGraphOpen]);

  const openRecipePalette = useCallback(() => setRecipePaletteOpen(true), [setRecipePaletteOpen]);
  const openCodemodWizard = useCallback(() => setCodemodWizardOpen(true), [setCodemodWizardOpen]);

  // Register built-in commands once on mount.
  useEffect(() => {
    return registerBuiltInCommands({ openSettings, openDebate, openConversationGraph, openRecipePalette, openCodemodWizard });
  }, [openSettings, openDebate, openConversationGraph, openRecipePalette, openCodemodWizard]);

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

  // Focus-diff-overlay event — fired by the diff-approval badge in ConversationStatusBar.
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
    bootstrapBackground().then((fn) => { unsub = fn; }).catch(() => {/* no-op — main may not have the handler yet */});
    return () => { unsub?.(); };
  }, []);

  // Bootstrap subagent dock — mirror of main's SubagentManager (Multitask mode).
  useEffect(() => {
    let unsub: (() => void) | undefined;
    bootstrapSubagents().then((fn) => { unsub = fn; }).catch(() => {/* no-op */});
    return () => { unsub?.(); };
  }, []);

  // Inline timeline events — compaction + MCP status. Surfaces silent
  // activity (auto-compaction, MCP server crashes) as collapsible rows
  // beneath the chat, per feedback_inline_status_ui.
  useEffect(() => {
    const off = bootstrapTimelineEvents();
    return () => { off(); };
  }, []);

  // Prefetch snapshots for the active chat so rewind/double-Esc can act immediately.
  useEffect(() => {
    if (activeChatId) void bootstrapSnapshots(activeChatId);
  }, [activeChatId, bootstrapSnapshots]);

  // Track recent workspaces and refresh per-workspace settings whenever the path changes.
  useEffect(() => {
    if (workspaceRoot) {
      pushRecentWorkspace(workspaceRoot);
      void refreshWorkspaceSettings(workspaceRoot);
    } else {
      resetWorkspaceSettings();
    }
  }, [workspaceRoot, refreshWorkspaceSettings, resetWorkspaceSettings]);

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

  // Agent-driven focus-file: when the agent calls show_file_to_user, main
  // broadcasts editor:focus. We load the file via the existing editor IPC
  // and mount it as a tab so the user immediately sees what the agent is
  // pointing at.
  useEffect(() => {
    const unsub = window.api.editor.onFocus(async (req) => {
      try {
        const opened = await window.api.editor.openFile(req.path);
        useEditor.getState().openTab(opened);
        // Future: scroll Monaco to req.line. Tabs API doesn't expose that
        // hook today; the file is open + selected, which is the main win.
      } catch {
        window.dispatchEvent(new CustomEvent('vlm:toast', {
          detail: { tone: 'error', message: `Could not open ${req.path}` }
        }));
      }
    });
    return unsub;
  }, []);

  // Rewind toast listener — fired by the double-Esc handler above.
  const [rewindToast, setRewindToast] = useState<{ turnIndex: number } | null>(null);
  useEffect(() => {
    function onRewindToast(e: Event) {
      const detail = (e as CustomEvent<{ turnIndex: number }>).detail;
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
  //   Double-Esc       — instant rollback to latest snapshot
  useEffect(() => {
    let lastEscAt = 0;

    function onKeyDown(e: KeyboardEvent) {
      const isModifier = e.metaKey || e.ctrlKey;

      if (e.key === 'Escape' && !isModifier) {
        const now = Date.now();
        const active = document.activeElement;
        const isInputFocused =
          active instanceof HTMLInputElement ||
          active instanceof HTMLTextAreaElement ||
          (active instanceof HTMLElement && active.isContentEditable);
        if (!isInputFocused && now - lastEscAt < 400) {
          lastEscAt = 0;
          if (activeChatId) {
            const snap = getLatestSnapshot(activeChatId);
            if (snap) {
              void window.api.snapshots?.restore(snap.id).then(() => {
                window.dispatchEvent(new CustomEvent('vlm:rewind-toast', {
                  detail: { turnIndex: snap.turnIndex }
                }));
              });
            }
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
      if (isModifier && e.shiftKey && (e.key === 'D' || e.key === 'd')) {
        e.preventDefault();
        setDebateOpen((o) => !o);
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
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    setDebateOpen,
    toggleConversationGraph,
    toggleRecipePalette,
    activeChatId,
    getLatestSnapshot,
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

    const flushEvents = (): void => {
      flushRaf = 0;
      if (eventQueue.length === 0) return;
      // Drain into Zustand: each call is a sync set(), and Zustand batches
      // listener notifications across the synchronous block. React 18
      // batches the resulting renders into one commit, so the entire queue
      // costs us a single ChatTimeline + active-bubble render.
      const drained = eventQueue.splice(0);
      for (const e of drained) applyAgentEvent(e);
    };

    const queueDelta = (e: AgentEvent): void => {
      eventQueue.push(e);
      if (!flushRaf) flushRaf = requestAnimationFrame(flushEvents);
    };

    const isDelta = (e: AgentEvent): boolean =>
      e.type === 'text-delta' ||
      e.type === 'thinking-delta' ||
      e.type === 'tool-input-delta';

    const off = host.subscribe(onHostMessage);
    host.send({ type: 'request-init' });
    return () => {
      off();
      if (flushRaf) cancelAnimationFrame(flushRaf);
    };

    function onHostMessage(msg: HostMessage) {
      switch (msg.type) {
        case 'init':
          setInit(msg.state);
          return;
        case 'state-patch':
          if (msg.patch.busy !== undefined) setBusy(msg.patch.busy);
          if (msg.patch.mode) setMode(msg.patch.mode);
          if (msg.patch.provider && msg.patch.model)
            setModel(msg.patch.provider, msg.patch.model);
          if (msg.patch.configuredProviders)
            setConfiguredProviders(msg.patch.configuredProviders);
          if ('workspaceRoot' in msg.patch)
            setWorkspaceRoot(msg.patch.workspaceRoot ?? null);
          return;
        case 'agent-event': {
          const e = msg.event;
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
              if (isAuth || isQuota) {
                void import('./lib/toast').then(({ toast }) => {
                  void import('./stores/chat').then(({ useChat }) => {
                    void import('./lib/host').then(({ host }) => {
                      const provider = useChat.getState().provider;
                      if (provider === 'ollama') {
                        toast.error(`Ollama: ${errMsg.slice(0, 80)}`);
                        return;
                      }
                      toast.error(`${provider}: ${isAuth ? 'auth failed' : 'quota / rate limit'}`, {
                        label: 'Switch to Ollama',
                        onClick: () => {
                          useChat.getState().setModel('ollama', 'llama3.2');
                          host.send({ type: 'change-model', provider: 'ollama', model: 'llama3.2' });
                        },
                      });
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

  const hasKey = configured.length > 0;

  // Overlays mounted above the Hub shell — agent events fire regardless of
  // which surface is focused. QuickFile / Symbol / Goto-line overlays were
  // removed with the IDE retirement; they targeted the editor pane.
  const sharedOverlays = (
    <>
      <ContextInspectorOverlay />
      <DiffPreviewOverlay />
      <ToolApprovalOverlay />
      <ComposerOverlay />
      <PreCommitChecklist />
      <WatcherToast />
      <UpdateBanner />
      <DebateOverlay open={debateOpen} onClose={() => setDebateOpen(false)} />
      <ConversationGraph open={conversationGraphOpen} onClose={() => setConversationGraphOpen(false)} />
      <PRDetailOverlay />
      <CommandPaletteOverlay open={paletteOpen} onClose={() => setPaletteOpen(false)} />
      <RecipePalette open={recipePaletteOpen} onClose={() => setRecipePaletteOpen(false)} />
      <CodemodWizard open={codemodWizardOpen} onClose={() => setCodemodWizardOpen(false)} />
      {rewindToast !== null && (
        <div className="vlm-rewind-toast" role="status" aria-live="polite">
          <RotateCcw className="h-3 w-3 shrink-0" />
          Restored to turn {rewindToast.turnIndex + 1}
        </div>
      )}
      {!onboardingDone && (
        <OnboardingWizard onComplete={() => {
          setOnboardingDone(true);
          if (!isTourCompleted()) {
            setTimeout(() => setTourOpen(true), 350);
          }
        }} />
      )}
      {!hasKey && !showSettings && onboardingDone && <OnboardingFlow />}
      <FeatureTour open={tourOpen} onClose={() => setTourOpen(false)} />
      {showSettings && (
        <Settings
          onClose={() => { setShowSettings(false); setSettingsInitialTab(undefined); }}
          initialTab={settingsInitialTab}
        />
      )}
      {shareId !== null && <ChatSharePlaceholder shareId={shareId} />}
      {/* Each overlay gets its own ErrorBoundary so a single overlay
          crashing doesn't take down the rest of the renderer. */}
      <ErrorBoundary fallback={() => null}><ShortcutOverlay /></ErrorBoundary>
      <ErrorBoundary fallback={() => null}><ConversationSearchOverlay /></ErrorBoundary>
      <ErrorBoundary fallback={() => null}><QuickFileOverlay /></ErrorBoundary>
      <ErrorBoundary fallback={() => null}><WorkspaceSwitcherOverlay /></ErrorBoundary>
      <ErrorBoundary fallback={() => null}><HooksFiredListener /></ErrorBoundary>
      <ErrorBoundary fallback={() => null}><SpendBlockedModal /></ErrorBoundary>
      <ErrorBoundary fallback={() => null}><SlashHelpOverlay /></ErrorBoundary>
      <ErrorBoundary fallback={() => null}><ToastOverlay /></ErrorBoundary>
      <ErrorBoundary fallback={() => null}><ConfirmHost /></ErrorBoundary>
      <ErrorBoundary fallback={() => null}><ShareOverlay serialize={serializeTurnsToMarkdown} /></ErrorBoundary>
    </>
  );

  return <HubLayout overlays={sharedOverlays} />;
}
