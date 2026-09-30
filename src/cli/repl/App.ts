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
import { ApprovalPrompt } from './ApprovalPrompt';
import { ProviderDialog } from './ProviderDialog';
import { ModelDialog } from './ModelDialog';
import { KeyDialog } from './KeyDialog';
import { renderInlineMarkdown } from './Markdown';
import { noticeForEvent } from './event-notices';
import type { AgentEvent } from '../../main/agent/agent';
import type { AgentBridge } from '../bridge/agent-bridge';
import type { DiffRequest } from '../bridge/diff-handler';
import type { ToolApprovalRequest } from '@shared/types';
import { createSlashDispatcher } from '../bridge/slash-dispatcher';
import type { SlashContext } from '../bridge/cli-slash-commands';
import { expandMentions } from '../bridge/mention-expander';
import { hasKey, saveSecret } from '../bridge/secret-store';
import { detectSecret, readPrefs } from '../bridge/prefs-store';
import { getScope } from '../bridge/scope-store';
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
  const [activeAsk, setActiveAsk] = useState<ToolApprovalRequest | null>(null);
  const [askPendingCount, setAskPendingCount] = useState(0);
  const [diffPendingCount, setDiffPendingCount] = useState(0);
  const [files, setFiles] = useState<string[]>([]);
  const [thinkingExpanded, setThinkingExpanded] = useState(false);
  const [multilineMode, setMultilineMode] = useState(false);
  // Per-turn stats — last turn duration in ms (visible below hint bar).
  const [lastTurnMs, setLastTurnMs] = useState<number | null>(null);
  const turnStartRef = useRef<number | null>(null);
  // Bridge lives in state so the chained provider/key/model pickers
  // can rebuild it after the user assembles a complete config.
  const [bridge, setBridge] = useState<AgentBridge | undefined>(props.bridge);
  const [building, setBuilding] = useState(false);
  const [buildError, setBuildError] = useState<string | null>(null);
  // OpenCode-style chained dialogs — only one input surface visible
  // at a time. On first launch (no bridge), the provider picker
  // auto-opens; subsequent /provider or /model slashes drive the
  // same flow.
  const [providerPickerOpen, setProviderPickerOpen] = useState(
    !props.bridge && Boolean(props.bridgeFactory)
  );
  const [keyDialogProvider, setKeyDialogProvider] = useState<ProviderId | null>(null);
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

  // ── Subscribe to permission questions ──────────────────────
  // The agent parks a catastrophe-class call here and waits. Nothing
  // else in the REPL can answer it, so losing this subscription would
  // hang the turn rather than run the command — which is the safe
  // direction, and still worth not doing.
  useEffect(() => {
    if (!bridge) return;
    const off = bridge.approvals.on((active, n) => {
      setActiveAsk(active);
      setAskPendingCount(n);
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
      case 'turn-started':
        turnStartRef.current = Date.now();
        break;
      case 'text-delta':
        setLive((l) => ({ ...l, assistant: l.assistant + event.text }));
        break;
      case 'text-replace-tail':
        // Weak-model leak salvage repairs the already-streamed tail (see
        // salvageCompletionLeak). Exact-suffix match keeps it a no-op if the
        // accumulated text ever diverges from the agent's.
        setLive((l) =>
          l.assistant.endsWith(event.find)
            ? {
                ...l,
                assistant:
                  l.assistant.slice(0, l.assistant.length - event.find.length) + event.replace,
              }
            : l
        );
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
        if (turnStartRef.current !== null) {
          setLastTurnMs(Date.now() - turnStartRef.current);
          turnStartRef.current = null;
        }
        // Terminal bell on completion when pref enabled.
        try {
          const prefs = readPrefs();
          if (prefs.bell) process.stdout.write('');
        } catch {
          /* never let a pref read crash the loop */
        }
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
      case 'failover':
      case 'context-compacted':
      case 'user-injected': {
        // Two facts the user cannot get from the stream: the answer
        // finished on a different provider, and the harness — not they —
        // told the model to carry on. See event-notices.ts.
        const notice = noticeForEvent(event);
        if (notice) setStaticItems((items) => [...items, notice]);
        break;
      }
      default: {
        /**
         * The events with no surface of their own here — named, not implied.
         *
         * This used to be a bare `break` under a comment listing them, and
         * the comment was the whole gate: adding a member to `AgentEvent`
         * and leaving it to this branch is how `failover` and
         * `user-injected` were lost, and the note saying so could only ask
         * the next author to weigh it. The assignment makes the COMPILER
         * ask. In `default` TypeScript has narrowed `event` to exactly the
         * members no `case` above matched, so an eighteenth event that
         * nobody routed fails here by name instead of vanishing.
         */
        const noSurfaceHere:
          | 'message-start'
          | 'tool-use-start'
          | 'tool-use-stop'
          | 'tool-input-delta'
          | 'tool-output-chunk'
          | 'token-usage' = event.type;
        void noSurfaceHere;
        break;
      }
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
    if (hasKey(id)) {
      // Key already on file. If a bridge already exists, swap providers in
      // place; either way, move on to the model picker. Ollama used to skip
      // this check on the belief it was a local daemon — it authenticates
      // like the rest, so skipping it only moved the failure to the first
      // request.
      if (bridge && bridge.provider !== id) {
        bridge.setProvider(id).catch((err: Error) =>
          pushNotice(`/provider failed: ${err.message}`, 'red')
        );
      }
      setModelPickerProvider(id);
    } else {
      // No key yet — chain into the focused API-key dialog.
      setKeyDialogProvider(id);
    }
  }

  function handleKeyEntered(key: string): void {
    const provider = keyDialogProvider;
    setKeyDialogProvider(null);
    if (!provider) return;
    try {
      saveSecret(provider, key);
    } catch (err) {
      pushNotice(`saving key failed: ${(err as Error).message}`, 'red');
      return;
    }
    setModelPickerProvider(provider);
  }

  async function handleModelPicked(model: string): Promise<void> {
    const provider = modelPickerProvider;
    setModelPickerProvider(null);
    if (!provider) return;

    if (bridge) {
      // Bridge already exists — switch in place. `setProvider` is
      // async because it re-resolves the key; `setModel` is sync.
      try {
        if (bridge.provider !== provider) await bridge.setProvider(provider);
        bridge.setModel(model);
        pushNotice(`switched to ${provider} · ${model}`, 'white');
      } catch (err) {
        pushNotice(`/model failed: ${(err as Error).message}`, 'red');
      }
      return;
    }

    // First-launch path — build a fresh bridge.
    if (!props.bridgeFactory) return;
    setBuilding(true);
    setBuildError(null);
    try {
      const newBridge = await props.bridgeFactory({
        workspace: props.workspace,
        provider,
        model,
      });
      setBridge(newBridge);
      pushNotice(
        `Configured ${provider} · ${model}. Type a message to begin.`,
        'white'
      );
    } catch (err) {
      setBuildError((err as Error).message);
    } finally {
      setBuilding(false);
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
        setMultilineMode: (on) => setMultilineMode(on),
        openSetup: () => {
          // `/setup` is now an alias for the provider picker — same
          // chained flow handles first-launch onboarding.
          setProviderPickerOpen(true);
        },
        openProviderPicker: () => setProviderPickerOpen(true),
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

    // Prepend the per-chat scope (sticky context preamble) if set.
    const scope = bridge.chatId ? getScope(bridge.chatId) : '';
    // Expand `@<path>` mentions into an attachment preamble + surface
    // any workspace-escape attempts as a yellow warning.
    let payload = scope ? `[Scope]\n${scope}\n\n${text}` : text;
    if (text.includes('@')) {
      try {
        const result = await expandMentions(text, bridge.fs);
        payload = scope ? `[Scope]\n${scope}\n\n${result.payload}` : result.payload;
        if (result.traversalRejections.length > 0) {
          pushNotice(
            `⚠ skipped (workspace-escape): ${result.traversalRejections.join(', ')}`,
            'yellow'
          );
        }
      } catch {
        // expansion failures shouldn't block the message
      }
    }

    // Secret-in-prompt guard — opt-out via prefs.allowSecrets = true.
    const prefs = readPrefs();
    if (!prefs.allowSecrets) {
      const kind = detectSecret(payload);
      if (kind) {
        pushNotice(
          `⚠ This message contains what looks like a ${kind}. Set \`/prefs allow-secrets on\` to silence — message NOT sent.`,
          'red'
        );
        return;
      }
    }

    setBusy(true);
    setLive(EMPTY_LIVE);
    bridge.submit(payload).catch(async (err: Error) => {
      const msg = err.message ?? String(err);
      // Single auto-retry on the common transient errors. Surfaces a
      // gray notice so the user knows what happened.
      const transient = /429|503|ECONNRESET|ETIMEDOUT|fetch failed/i.test(msg);
      if (transient) {
        pushNotice(`transient error (${msg.slice(0, 60)}) — retrying once…`, 'gray');
        try {
          await new Promise((r) => setTimeout(r, 1500));
          await bridge.submit(payload);
          return;
        } catch (retryErr) {
          pushNotice(`retry failed: ${(retryErr as Error).message}`, 'red');
        }
      } else {
        pushNotice(msg, 'red');
      }
      setBusy(false);
    });
  }

  // Pull live values from the bridge when present so /provider /model
  // /mode updates reflect in the hint bar immediately. Fall back to
  // launch-time props when no bridge is wired (welcome-only mode).
  const liveModel = bridge?.model ?? props.model;
  const liveMode = bridge?.modeId ?? 'ask';

  // Best-effort context-window estimate per model family. Anthropic
  // Claude tops out around 200K, GPT-4 / Gemini around 128K, smaller
  // models fall to 32K. Used only for the hint-bar ▰▰▰▱▱ fill bar;
  // accuracy is not critical (the agent's own auto-compact is the
  // safety net).
  function contextWindowFor(model: string): number {
    if (/claude/i.test(model)) return 200_000;
    if (/(gpt-5|gpt-4|gemini)/i.test(model)) return 128_000;
    if (/sonnet|haiku|opus/i.test(model)) return 200_000;
    return 32_000;
  }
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
        chatId: bridge?.chatId ?? undefined,
        contextWindow: bridge?.contextStats().contextWindow,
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
        renderInlineMarkdown(it.text)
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
    // Error row. Default = single-line preview; `/prefs set verbose-errors on`
    // flips it to render the full stack.
    const prefs = readPrefs();
    const errBody = prefs.verboseErrors ? it.text : it.text.split('\n')[0];
    return h(
      Box,
      { key: it.id, paddingX: 1 },
      h(Text, { color: 'red' }, `error: ${errBody}`)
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
          renderInlineMarkdown(live.assistant)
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
  // Ahead of the diff prompt on purpose: both capture the keyboard, and
  // this one is the only thing standing between the model and the tree.
  const showAskPrompt = activeAsk !== null && bridge !== undefined;

  // Modal precedence: provider picker > key dialog > model picker
  // > diff approval > regular prompt. Only one `useInput` consumer
  // is allowed at a time in Ink.
  const showProviderPicker = providerPickerOpen;
  const showKeyDialog = keyDialogProvider !== null && !providerPickerOpen;
  const showModelPicker =
    modelPickerProvider !== null && !providerPickerOpen && keyDialogProvider === null;
  const noDialog = !showProviderPicker && !showKeyDialog && !showModelPicker;

  return h(
    Fragment,
    null,
    h(Static, { items: staticItems, children: renderStaticItem }),
    liveBlocks.length > 0 && h(Box, { flexDirection: 'column' }, ...liveBlocks),
    showProviderPicker &&
      h(ProviderDialog, {
        active: bridge?.provider,
        onSelect: handleProviderPicked,
        onCancel: () => setProviderPickerOpen(false),
      }),
    showKeyDialog &&
      h(KeyDialog, {
        provider: keyDialogProvider!,
        onSubmit: handleKeyEntered,
        onCancel: () => setKeyDialogProvider(null),
      }),
    showModelPicker &&
      h(ModelDialog, {
        provider: modelPickerProvider!,
        active: bridge?.model,
        onSelect: handleModelPicked,
        onCancel: () => setModelPickerProvider(null),
      }),
    building &&
      h(
        Box,
        { paddingX: 1, marginTop: 1 },
        h(Text, { dimColor: true, italic: true }, 'building bridge…')
      ),
    buildError &&
      h(
        Box,
        { paddingX: 1 },
        h(Text, { color: 'red' }, `bridge build failed: ${buildError}`)
      ),
    noDialog && showAskPrompt &&
      h(ApprovalPrompt, {
        request: activeAsk!,
        pendingCount: askPendingCount,
        handler: bridge!.approvals,
      }),
    noDialog && !showAskPrompt && showDiffPrompt &&
      h(DiffPrompt, {
        request: activeDiff!,
        pendingCount: diffPendingCount,
        handler: bridge!.diff,
      }),
    noDialog && !showAskPrompt && !showDiffPrompt &&
      h(
        Box,
        { marginTop: 1, flexDirection: 'column' },
        h(Prompt, { busy, files, multilineMode, onSubmit: handleSubmit }),
        h(Hint, {
          permissionMode: liveMode,
          modelShort,
          busy,
          contextFill: bridge
            ? Math.min(1, bridge.contextStats().estTokens / contextWindowFor(bridge.model))
            : undefined,
        }),
        lastTurnMs !== null &&
          h(
            Box,
            { paddingX: 1 },
            h(
              Text,
              { dimColor: true },
              `last turn: ${(lastTurnMs / 1000).toFixed(2)}s`,
              bridge ? `  ·  ctx ~${bridge.contextStats().estTokens} tok` : ''
            )
          ),
        confirmExit &&
          h(
            Box,
            { paddingX: 1 },
            h(Text, { color: 'yellow' }, 'Press Ctrl+C again to exit')
          )
      )
  );
}
