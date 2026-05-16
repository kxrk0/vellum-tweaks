import {
  createElement as h,
  useEffect,
  useMemo,
  useRef,
  useState,
  Fragment,
  type ReactElement,
} from 'react';
import { Box, Static, Text, useApp } from 'ink';
import { WelcomeBox } from './WelcomeBox';
import { Prompt } from './Prompt';
import { Hint } from './Hint';
import { ToolCard } from './ToolCard';
import { ThinkingBlock } from './ThinkingBlock';
import { DiffPrompt } from './DiffPrompt';
import { SetupWizard } from './SetupWizard';
import { ProviderDialog } from './ProviderDialog';
import { ModelDialog } from './ModelDialog';
import type { AgentEvent } from '../../main/agent/agent';
import type { AgentBridge } from '../bridge/agent-bridge';
import type { DiffRequest } from '../bridge/diff-handler';
import { createSlashDispatcher } from '../bridge/slash-dispatcher';
import type { SlashContext } from '../bridge/cli-slash-commands';
import { expandMentions } from '../bridge/mention-expander';
import { hasKey } from '../bridge/secret-store';
import type { ChatOptions, ProviderId } from '../types';

export interface AppProps {
  version: string;
  workspace: string;
  provider?: string | undefined;
  model?: string | undefined;
  org?: string | undefined;
  whatsNew?: string[] | undefined;
  subsystems?: string | undefined;
  bridge?: AgentBridge | undefined;
  bridgeError?: string | undefined;
  /** Builds a bridge after the wizard collects provider+model+key. */
  bridgeFactory?: (opts: ChatOptions) => Promise<AgentBridge>;
}

type StaticItem =
  | { kind: 'welcome' }
  | { kind: 'user'; id: string; text: string }
  | { kind: 'assistant'; id: string; text: string }
  | { kind: 'thinking'; id: string; text: string }
  | { kind: 'tool'; id: string; name: string; state: 'done' | 'error'; preview?: string | undefined }
  | { kind: 'error'; id: string; text: string }
  | { kind: 'notice'; id: string; text: string; color?: string };

interface LiveTool {
  id: string;
  name: string;
  state: 'running' | 'done' | 'error';
  preview?: string | undefined;
}

interface LiveTurn {
  assistant: string;
  thinking: string;
  tools: LiveTool[];
}

const EMPTY_LIVE: LiveTurn = { assistant: '', thinking: '', tools: [] };

/**
 * App — root Ink component.
 *
 * Layout (top → bottom):
 *   1. <Static> stream — welcome card + committed turns (frozen scrollback)
 *   2. Live in-progress turn — streaming assistant text + active tools
 *   3. Prompt input
 *   4. Hint bar
 *
 * Static is append-only; once an item flushes, Ink never re-renders it.
 * The live region (item 2) re-renders on every agent event, which is
 * where streaming text and "tool running…" status surface. When the
 * agent emits `turn-end`, the live state is split into Static items
 * (assistant text + each tool) and the live buffer resets.
 */
export function App(props: AppProps): ReactElement {
  const { exit } = useApp();
  const [staticItems, setStaticItems] = useState<StaticItem[]>(() => {
    const initial: StaticItem[] = [{ kind: 'welcome' }];
    if (props.bridgeError) {
      initial.push({
        kind: 'notice',
        id: 'config-error',
        text: `Config: ${props.bridgeError}`,
        color: 'yellow',
      });
    }
    return initial;
  });
  const [live, setLive] = useState<LiveTurn>(EMPTY_LIVE);
  const liveRef = useRef<LiveTurn>(EMPTY_LIVE);
  const [busy, setBusy] = useState(false);
  const [confirmExit, setConfirmExit] = useState(false);
  const [activeDiff, setActiveDiff] = useState<DiffRequest | null>(null);
  const [diffPendingCount, setDiffPendingCount] = useState(0);
  const [files, setFiles] = useState<string[]>([]);
  const [thinkingExpanded, setThinkingExpanded] = useState(false);
  // Bridge lives in state so the setup wizard can rebuild it after
  // the user picks a provider + key + model.
  const [bridge, setBridge] = useState<AgentBridge | undefined>(props.bridge);
  const [showWizard, setShowWizard] = useState<boolean>(!props.bridge && Boolean(props.bridgeFactory));
  const [wizardInitialProvider, setWizardInitialProvider] = useState<ProviderId | undefined>(undefined);
  const [wizardBuilding, setWizardBuilding] = useState(false);
  const [wizardError, setWizardError] = useState<string | null>(null);
  // OpenCode-style modal pickers. Mutually exclusive with wizard /
  // diff prompt / regular prompt — only one input surface at a time.
  const [providerPickerOpen, setProviderPickerOpen] = useState(false);
  const [modelPickerProvider, setModelPickerProvider] = useState<ProviderId | null>(null);
  // Bumped whenever bridge.onConfigChange fires so the Hint bar
  // re-reads provider/model/mode after a /provider, /model, /mode
  // (or /ask / /yolo) slash.
  const [, setConfigRev] = useState(0);

  // Mirror state to ref so handlers triggered by agent events read
  // the latest value without React closure pinning.
  liveRef.current = live;

  // ── Ctrl+C → double-press to exit / single-press to abort if busy ─
  useEffect(() => {
    function onSigint(): void {
      if (busy && bridge) {
        bridge.abort();
        return;
      }
      if (confirmExit) {
        exit();
        process.exit(0);
        return;
      }
      setConfirmExit(true);
      setTimeout(() => setConfirmExit(false), 1500);
    }
    process.on('SIGINT', onSigint);
    return () => {
      process.off('SIGINT', onSigint);
    };
  }, [confirmExit, exit, busy, bridge]);

  // ── Subscribe to agent events ────────────────────────────────────
  useEffect(() => {
    if (!bridge) return;
    const off = bridge.on((event: AgentEvent) => {
      handleAgentEvent(event);
    });
    return off;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge]);

  // ── Subscribe to diff queue changes ──────────────────────────────
  useEffect(() => {
    if (!bridge) return;
    const off = bridge.diff.on((active, n) => {
      setActiveDiff(active);
      setDiffPendingCount(n);
    });
    return off;
  }, [bridge]);

  // ── Subscribe to bridge config (provider / model / mode) changes ──
  useEffect(() => {
    if (!bridge) return;
    return bridge.onConfigChange(() => setConfigRev((r) => r + 1));
  }, [bridge]);

  // ── Load workspace files for @-mention picker (one-shot at boot) ──
  useEffect(() => {
    if (!bridge) return;
    let cancelled = false;
    bridge.fs
      .listFiles()
      .then((list) => {
        if (!cancelled) setFiles(list);
      })
      .catch(() => {
        /* gitignore parse error etc — leave files empty */
      });
    return () => {
      cancelled = true;
    };
  }, [bridge]);

  function handleAgentEvent(event: AgentEvent): void {
    switch (event.type) {
      case 'text-delta':
        setLive((l) => ({ ...l, assistant: l.assistant + event.text }));
        break;
      case 'thinking-delta':
        setLive((l) => ({ ...l, thinking: l.thinking + event.text }));
        break;
      case 'tool-execute-start':
        setLive((l) => ({
          ...l,
          tools: [
            ...l.tools,
            { id: event.id, name: event.name, state: 'running' },
          ],
        }));
        break;
      case 'tool-execute-end':
        setLive((l) => ({
          ...l,
          tools: l.tools.map((t) =>
            t.id === event.id
              ? {
                  ...t,
                  state: event.isError ? 'error' : 'done',
                  preview: event.result,
                }
              : t
          ),
        }));
        break;
      case 'turn-end':
        flushLiveToStatic();
        setBusy(false);
        break;
      case 'error':
        setStaticItems((items) => [
          ...items,
          { kind: 'error', id: `err-${Date.now()}`, text: event.message },
        ]);
        setBusy(false);
        break;
      case 'aborted':
        setStaticItems((items) => [
          ...items,
          { kind: 'notice', id: `abort-${Date.now()}`, text: '(aborted)', color: 'yellow' },
        ]);
        setBusy(false);
        break;
      default:
        // turn-started / message-start / tool-use-start / tool-input-delta — no UI surface
        break;
    }
  }

  function flushLiveToStatic(): void {
    const snapshot = liveRef.current;
    const additions: StaticItem[] = [];
    const now = Date.now();
    if (snapshot.thinking.trim()) {
      additions.push({ kind: 'thinking', id: `t-${now}`, text: snapshot.thinking });
    }
    if (snapshot.assistant.trim()) {
      additions.push({ kind: 'assistant', id: `a-${now}`, text: snapshot.assistant });
    }
    for (const tool of snapshot.tools) {
      if (tool.state === 'running') continue; // never closed → drop
      additions.push({
        kind: 'tool',
        id: tool.id,
        name: tool.name,
        state: tool.state,
        preview: tool.preview,
      });
    }
    if (additions.length === 0) return;
    setStaticItems((items) => [...items, ...additions]);
    setLive(EMPTY_LIVE);
  }

  const slashDispatcher = useMemo(() => createSlashDispatcher(), []);

  function handleProviderPicked(id: ProviderId): void {
    setProviderPickerOpen(false);
    if (id === 'ollama' || hasKey(id)) {
      // Key on file (or local — no key needed). If a bridge already
      // exists, swap providers in place; else fall straight to model
      // picker so wizard's apikey step is skipped.
      if (bridge) {
        bridge.setProvider(id).catch((err: Error) =>
          pushNotice(`/provider failed: ${err.message}`, 'red')
        );
      }
      setModelPickerProvider(id);
    } else {
      // No key — open the wizard pre-seeded at this provider.
      setWizardError(null);
      setWizardInitialProvider(id);
      setShowWizard(true);
    }
  }

  function handleModelPicked(model: string): void {
    const provider = modelPickerProvider;
    setModelPickerProvider(null);
    if (!provider) return;
    if (bridge) {
      try {
        if (bridge.provider !== provider) {
          // Async, but we don't need to await for UI.
          void bridge.setProvider(provider);
        }
        bridge.setModel(model);
        pushNotice(`switched to ${provider} · ${model}`, 'white');
      } catch (err) {
        pushNotice(`/model failed: ${(err as Error).message}`, 'red');
      }
    } else if (props.bridgeFactory) {
      // No bridge yet — build it now.
      void handleWizardComplete({ provider, apiKey: '', model });
    }
  }

  async function handleWizardComplete(cfg: {
    provider: ProviderId;
    apiKey: string;
    model: string;
  }): Promise<void> {
    if (!props.bridgeFactory) return;
    setWizardBuilding(true);
    setWizardError(null);
    try {
      const newBridge = await props.bridgeFactory({
        workspace: props.workspace,
        provider: cfg.provider,
        model: cfg.model,
      });
      setBridge(newBridge);
      setShowWizard(false);
      pushNotice(
        `Configured ${cfg.provider} · ${cfg.model}. Type a message to begin.`,
        'white'
      );
    } catch (err) {
      setWizardError((err as Error).message);
    } finally {
      setWizardBuilding(false);
    }
  }

  function pushNotice(textArg: string[] | string, color?: string): void {
    const lines = Array.isArray(textArg) ? textArg : [textArg];
    const now = Date.now();
    const additions: StaticItem[] = lines.map((line, i) => ({
      kind: 'notice',
      id: `n-${now}-${i}`,
      text: line,
      color,
    }));
    setStaticItems((items) => [...items, ...additions]);
  }

  async function handleSubmit(text: string): Promise<void> {
    // ── Slash command path ───────────────────────────────────────
    if (text.trim().startsWith('/')) {
      const ctx: SlashContext = {
        bridge: bridge,
        workspace: props.workspace,
        exit: () => {
          exit();
          process.exit(0);
        },
        clear: () => {
          if (bridge) void bridge.reset();
          setStaticItems([{ kind: 'welcome' }]);
          setLive(EMPTY_LIVE);
        },
        notice: pushNotice,
        heading: (txt: string) => pushNotice([txt], 'white'),
        setThinkingExpanded: (expanded) => setThinkingExpanded(expanded),
        openSetup: () => {
          setWizardError(null);
          setWizardInitialProvider(undefined);
          setShowWizard(true);
        },
        openProviderPicker: () => {
          setProviderPickerOpen(true);
        },
        openModelPicker: () => {
          if (bridge) setModelPickerProvider(bridge.provider);
        },
      };
      // Echo the slash in the timeline so scrollback shows what was typed.
      setStaticItems((items) => [
        ...items,
        { kind: 'user', id: `u-${Date.now()}`, text },
      ]);
      await slashDispatcher.dispatch(text, ctx);
      return;
    }

    // ── Regular chat message path ────────────────────────────────
    setStaticItems((items) => [
      ...items,
      { kind: 'user', id: `u-${Date.now()}`, text },
    ]);

    if (!bridge) {
      const reason =
        props.bridgeError ??
        'No model configured. Use /setup to configure provider + key, or pass --provider <id> --model <id> on launch.';
      pushNotice(reason, 'yellow');
      return;
    }

    // Expand `@<path>` mentions into an attachment preamble.
    let payload = text;
    if (text.includes('@')) {
      try {
        payload = await expandMentions(text, bridge.fs);
      } catch {
        // expansion failures shouldn't block the message
      }
    }

    setBusy(true);
    setLive(EMPTY_LIVE);
    bridge.submit(payload).catch((err: Error) => {
      pushNotice(err.message, 'red');
      setBusy(false);
    });
  }

  // Pull live values from the bridge when present so /provider /model
  // /mode updates reflect in the hint bar immediately. Fall back to
  // launch-time props when no bridge is wired (welcome-only mode).
  const liveModel = bridge?.model ?? props.model;
  const liveMode = bridge?.modeId ?? 'ask';
  const modelShort = useMemo(() => {
    if (!liveModel) return 'no-model';
    if (liveModel.length <= 28) return liveModel;
    return liveModel.slice(0, 14) + '…' + liveModel.slice(-12);
  }, [liveModel]);

  // ── Static item renderer ────────────────────────────────────────
  function renderStaticItem(item: unknown, _i: number): ReactElement {
    const it = item as StaticItem;
    if (it.kind === 'welcome') {
      return h(WelcomeBox, {
        key: 'welcome',
        version: props.version,
        workspace: props.workspace,
        provider: props.provider,
        model: props.model,
        org: props.org,
        whatsNew: props.whatsNew,
        subsystems: props.subsystems,
      });
    }
    if (it.kind === 'user') {
      return h(
        Box,
        { key: it.id, paddingX: 1, marginTop: 1 },
        h(Text, { color: 'white' }, '› '),
        h(Text, null, it.text)
      );
    }
    if (it.kind === 'assistant') {
      return h(
        Box,
        { key: it.id, flexDirection: 'column', paddingX: 1, marginTop: 1 },
        h(Text, { dimColor: true }, 'vellum'),
        h(Text, null, it.text)
      );
    }
    if (it.kind === 'thinking') {
      return h(ThinkingBlock, { key: it.id, text: it.text, expanded: thinkingExpanded });
    }
    if (it.kind === 'tool') {
      return h(ToolCard, {
        key: it.id,
        name: it.name,
        state: it.state,
        preview: it.preview,
      });
    }
    if (it.kind === 'notice') {
      return h(
        Box,
        { key: it.id, paddingX: 1 },
        h(Text, { color: it.color ?? 'yellow' }, it.text)
      );
    }
    return h(
      Box,
      { key: it.id, paddingX: 1 },
      h(Text, { color: 'red' }, `error: ${it.text}`)
    );
  }

  // ── Live in-progress turn ───────────────────────────────────────
  const liveBlocks: ReactElement[] = [];
  if (busy) {
    if (live.thinking) {
      liveBlocks.push(
        h(ThinkingBlock, { key: 'live-thinking', text: live.thinking, expanded: thinkingExpanded })
      );
    }
    if (live.assistant) {
      liveBlocks.push(
        h(
          Box,
          { key: 'live-assistant', flexDirection: 'column', paddingX: 1, marginTop: 1 },
          h(Text, { dimColor: true }, 'vellum'),
          h(Text, null, live.assistant)
        )
      );
    }
    for (const tool of live.tools) {
      liveBlocks.push(
        h(ToolCard, {
          key: `live-${tool.id}`,
          name: tool.name,
          state: tool.state,
          preview: tool.preview,
        })
      );
    }
  }

  // ── Diff approval panel takes precedence over the main prompt ───
  // (single useInput is allowed at a time in Ink — we hide Prompt
  // while DiffPrompt is open).
  const showDiffPrompt = activeDiff !== null && bridge !== undefined;

  // Modal precedence: provider picker > model picker > wizard > diff > prompt.
  // Ink only allows one `useInput` consumer per render, so we hide
  // everything below the active modal.
  const showProviderPicker = providerPickerOpen && !showWizard;
  const showModelPicker = modelPickerProvider !== null && !showWizard && !showProviderPicker;

  return h(
    Fragment,
    null,
    h(Static, { items: staticItems, children: renderStaticItem }),
    liveBlocks.length > 0 && h(Box, { flexDirection: 'column' }, ...liveBlocks),
    // Provider picker — OpenCode-style overlay.
    showProviderPicker &&
      h(ProviderDialog, {
        active: bridge?.provider,
        onSelect: handleProviderPicked,
        onCancel: () => setProviderPickerOpen(false),
      }),
    showModelPicker &&
      h(ModelDialog, {
        provider: modelPickerProvider!,
        active: bridge?.model,
        onSelect: handleModelPicked,
        onCancel: () => setModelPickerProvider(null),
      }),
    // Setup wizard precedes diff + prompt when it's open.
    showWizard &&
      h(SetupWizard, {
        onComplete: handleWizardComplete,
        onCancel: () => setShowWizard(false),
        initialProvider: wizardInitialProvider,
      }),
    showWizard && wizardBuilding &&
      h(
        Box,
        { paddingX: 1, marginTop: 1 },
        h(Text, { dimColor: true, italic: true }, 'building bridge…')
      ),
    showWizard && wizardError &&
      h(
        Box,
        { paddingX: 1 },
        h(Text, { color: 'red' }, `setup error: ${wizardError}`)
      ),
    !showWizard && !showProviderPicker && !showModelPicker && showDiffPrompt &&
      h(DiffPrompt, {
        request: activeDiff!,
        pendingCount: diffPendingCount,
        handler: bridge!.diff,
      }),
    !showWizard && !showProviderPicker && !showModelPicker && !showDiffPrompt &&
      h(
        Box,
        { marginTop: 1, flexDirection: 'column' },
        h(Prompt, { busy, files, onSubmit: handleSubmit }),
        h(Hint, { permissionMode: liveMode, modelShort, busy }),
        confirmExit &&
          h(
            Box,
            { paddingX: 1 },
            h(Text, { color: 'yellow' }, 'Press Ctrl+C again to exit')
          )
      )
  );
}
