import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { X, GitPullRequest, Workflow, Layers, SquareTerminal } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useChat } from '@/stores/chat';
import { useTerminal } from '@/stores/terminal';
import { useSpend } from '@/stores/spend';
import { useDiff } from '@/stores/diff';
import { useBackground } from '@/stores/background';
import { useSubagents } from '@/stores/subagents';
import { host } from '@/lib/host';
import { formatSpendCost } from '@/lib/format-cost';
import type { MCPServerStatus } from '@shared/types';
import { t, useT, pluralKey } from '@/i18n';

/**
 * ConversationStatusBar — sticky 24px bar above the virtualised list.
 *
 * State machine:
 *   busy=false + no streaming turn                   → "idle"   (hidden)
 *   busy=true  + no text, no thinking, no tools      → "thinking"
 *   busy=true  + thinking streaming, no text         → "thinking"
 *   busy=true  + text streaming                      → "writing"
 *   busy=true  + a tool in "running" state           → "calling <tool>"
 *   latest turn ended with ask_followup_question     → "waiting"
 *   latest turn ended with attempt_completion        → "done" (1.5s flash)
 *
 * Token tally: if tokenUsage is available we show input+output for this turn.
 */

type BarState =
  | 'idle'
  | 'thinking'
  | 'writing'
  | { kind: 'calling'; toolName: string; startedAt: number | undefined }
  | 'waiting'
  | 'done';

function useBarState(): BarState {
  const busy = useChat((s) => s.busy);
  const turns = useChat((s) => s.turns);
  const toolCalls = useChat((s) => s.toolCalls);

  // Derive from the last assistant turn only.
  const lastTurn = turns.length > 0 ? turns[turns.length - 1] : null;
  const lastAssistant = lastTurn?.kind === 'assistant' ? lastTurn.turn : null;

  if (!busy && !lastAssistant?.streaming) {
    if (!lastAssistant) return 'idle';
    // Check if last turn ended on ask_followup_question
    const lastToolId = lastAssistant.toolCallIds[lastAssistant.toolCallIds.length - 1];
    if (lastToolId) {
      const tool = toolCalls[lastToolId];
      if (tool?.name === 'ask_followup_question') return 'waiting';
      if (tool?.name === 'attempt_completion') return 'done';
    }
    return 'idle';
  }

  if (!lastAssistant?.streaming) return 'idle';

  // Check for a running tool
  for (const toolId of lastAssistant.toolCallIds) {
    const tool = toolCalls[toolId];
    if (tool?.status === 'running') {
      return { kind: 'calling', toolName: tool.name, startedAt: tool.createdAt };
    }
  }

  // Thinking active
  if (lastAssistant.thinkingStartedAt && !lastAssistant.thinkingEndedAt) {
    return 'thinking';
  }

  // Text streaming
  if (lastAssistant.text) return 'writing';

  // No content yet — model hasn't produced anything
  if (!lastAssistant.text && !lastAssistant.thinking && lastAssistant.toolCallIds.length === 0) {
    return 'thinking';
  }

  return 'writing';
}

function useTokenTally(): string | null {
  const tokenUsage = useChat((s) => s.tokenUsage);
  if (!tokenUsage) return null;
  const total = tokenUsage.current;
  if (!total) return null;
  if (total >= 1000) return `${(total / 1000).toFixed(1)}k tok`;
  return `${total} tok`;
}

const tokenFmt = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

// ---------------------------------------------------------------------------
// Background tasks badge — shows count of pending/running tasks. Click opens
// the Hub Tasks pane (HubSidebar listens for vellum:open-tasks-panel).
// ---------------------------------------------------------------------------

/** Bottom-terminal toggle — gilt when the panel is open. Mirrors Ctrl+`. */
function TerminalToggle() {
  const tt = useT();
  const open = useTerminal((s) => s.open);
  const toggle = useTerminal((s) => s.toggle);
  return (
    <button
      type="button"
      className={cn('vlm-terminal-toggle', open && 'is-active')}
      onClick={toggle}
      title={tt('status.terminalTitle')}
      aria-pressed={open}
    >
      <SquareTerminal className="h-3 w-3" strokeWidth={1.75} />
    </button>
  );
}

function BackgroundTasksBadge() {
  const tasks = useBackground((s) => s.tasks);
  // Hooks must run unconditionally — onClick was previously declared after an
  // early return, violating rules-of-hooks.
  const onClick = useCallback(() => {
    window.dispatchEvent(new CustomEvent('vellum:open-tasks-panel'));
  }, []);
  const live = tasks.filter((t) => t.status === 'pending' || t.status === 'running');
  if (live.length === 0) return null;

  const title = live
    .map((t) => `${t.status === 'running' ? '●' : '○'} ${t.prompt.slice(0, 60)}`)
    .join('\n');

  return (
    <button
      type="button"
      className="vlm-chat-status-tasks-badge"
      title={title}
      onClick={onClick}
    >
      <Workflow size={11} aria-hidden />
      <span className="vlm-chat-status-tasks-badge__count">{live.length}</span>
    </button>
  );
}

// ---------------------------------------------------------------------------
// Subagent running badge — count of in-flight subagents dispatched from the
// active turn. Hidden when nothing is running. Click scrolls the first live
// SubagentRow into view (rows are virtualised but inline beneath their parent
// tool card; the badge is the persistent indicator when they're off-screen).
// ---------------------------------------------------------------------------

function SubagentRunningBadge() {
  const subagents = useSubagents((s) => s.subagents);
  const live = subagents.filter((s) => s.status === 'running' || s.status === 'pending');
  if (live.length === 0) return null;

  const title = live
    .map((s) => `${s.status === 'running' ? '●' : '○'} ${s.agentType} · ${s.prompt.slice(0, 60)}`)
    .join('\n');

  const onClick = (): void => {
    const target = live[0];
    if (!target) return;
    const el = document.querySelector(`[data-subagent-id="${target.id}"]`);
    if (el instanceof HTMLElement) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  return (
    <button
      type="button"
      className="vlm-chat-status-tasks-badge"
      title={title}
      onClick={onClick}
      aria-label={t(pluralKey('status.subagentsRunning', live.length), { count: live.length })}
    >
      <Layers size={11} aria-hidden />
      <span className="vlm-chat-status-tasks-badge__count">{live.length}</span>
    </button>
  );
}

// ---------------------------------------------------------------------------
// API server running indicator — shows a small pill when /serve is up.
// Click toasts the URL for quick copy-into-script. Hidden when off.
// ---------------------------------------------------------------------------

function ApiServerBadge() {
  const [running, setRunning] = useState<{ port: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function tick(): Promise<void> {
      try {
        const status = await window.api?.apiServer?.status();
        if (cancelled) return;
        if (status?.running && typeof status.port === 'number') {
          setRunning({ port: status.port });
        } else {
          setRunning(null);
        }
      } catch {
        if (!cancelled) setRunning(null);
      }
    }
    void tick();
    // Poll every 5s — server lifecycle is rare; tight polling is unnecessary.
    const id = setInterval(() => void tick(), 5_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  if (!running) return null;
  const url = `http://127.0.0.1:${running.port}`;
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard.writeText(url);
        window.dispatchEvent(new CustomEvent('vlm:toast', {
          detail: { tone: 'info', message: t('status.copiedUrl', { url }) },
        }));
      }}
      className="vlm-chat-status-cost-pill"
      title={t('status.apiTitle', { url })}
    >
      api :{running.port}
    </button>
  );
}

// ---------------------------------------------------------------------------
// MCP status pill
// ---------------------------------------------------------------------------

type McpMap = Record<string, MCPServerStatus>;

function useMcpStatus(): McpMap {
  const [statuses, setStatuses] = useState<McpMap>({});
  const didInit = useRef(false);

  useEffect(() => {
    if (didInit.current) return;
    didInit.current = true;

    if (typeof window === 'undefined' || !window.api) return;
    const api = window.api;

    // Seed from config list so we know all configured names immediately.
    api.mcp.listServers().then((servers) => {
      setStatuses((prev) => {
        const next = { ...prev };
        for (const s of servers) {
          if (!next[s.name]) {
            next[s.name] = { name: s.name, state: 'disconnected', toolCount: 0 };
          }
        }
        return next;
      });
    }).catch(() => {});

    // Live status stream.
    const unsub = api.mcp.onStatusUpdate((status: MCPServerStatus) => {
      setStatuses((prev) => ({ ...prev, [status.name]: status }));
    });

    return () => { unsub(); };
  }, []);

  return statuses;
}

type McpPillVariant = 'ok' | 'warn' | 'err' | 'idle';

function mcpVariant(statuses: McpMap): McpPillVariant {
  const all = Object.values(statuses);
  if (all.length === 0) return 'idle';
  if (all.some((s) => s.state === 'error')) return 'err';
  if (all.some((s) => s.state === 'connecting')) return 'warn';
  if (all.every((s) => s.state === 'connected')) return 'ok';
  return 'idle';
}

function McpStatusPill() {
  const tt = useT();
  const statuses = useMcpStatus();
  const containerRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [busyName, setBusyName] = useState<string | null>(null);
  const all = Object.values(statuses);

  // Close on outside click + Esc when open.
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent): void => {
      if (!containerRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        // Consume Escape so it only closes this popover — otherwise it also
        // reaches App's global Escape, which aborts a running agent when busy.
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const toggleServer = useCallback(async (name: string, currentState: string) => {
    setBusyName(name);
    try {
      if (currentState === 'connected' || currentState === 'connecting') {
        await window.api.mcp.stop(name);
      } else {
        await window.api.mcp.start(name);
      }
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      window.dispatchEvent(new CustomEvent('vlm:toast', { detail: { tone: 'error', message: reason } }));
    } finally {
      setBusyName(null);
    }
  }, []);

  const openSettings = useCallback(() => {
    setOpen(false);
    document.dispatchEvent(new CustomEvent('vlm:open-settings', { detail: { tab: 'mcp' } }));
  }, []);

  if (all.length === 0) return null;

  const connected = all.filter((s) => s.state === 'connected').length;
  const total = all.length;
  const variant = mcpVariant(statuses);
  const label = connected < total ? `${connected}/${total} MCP` : `${total} MCP`;
  const sortedServers = [...all].sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div ref={containerRef} className="vlm-chat-status-mcp-container">
      <button
        type="button"
        className={`vlm-chat-status-mcp-pill vlm-chat-status-mcp-pill--${variant}`}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <span aria-hidden className="vlm-chat-status-mcp-pill__dot" />
        {label}
      </button>
      {open && (
        <div className="vlm-mcp-dropdown" role="menu">
          <div className="vlm-mcp-dropdown__title">{tt('status.mcpTitle')}</div>
          <ul className="vlm-mcp-dropdown__list">
            {sortedServers.map((s) => {
              const stateColor = s.state === 'connected' ? 'ok'
                : s.state === 'connecting' ? 'warn'
                : s.state === 'error' ? 'err' : 'idle';
              const isBusy = busyName === s.name;
              const isOn = s.state === 'connected' || s.state === 'connecting';
              return (
                <li key={s.name} className="vlm-mcp-dropdown__row">
                  <span className={`vlm-mcp-dropdown__dot vlm-mcp-dropdown__dot--${stateColor}`} aria-hidden />
                  <span className="vlm-mcp-dropdown__name" title={s.lastError ?? undefined}>
                    {s.name}
                  </span>
                  <span className="vlm-mcp-dropdown__state">{s.state}</span>
                  <button
                    type="button"
                    className={`vlm-mcp-dropdown__toggle ${isOn ? 'is-on' : 'is-off'}`}
                    onClick={() => void toggleServer(s.name, s.state)}
                    disabled={isBusy}
                  >
                    {isBusy ? '…' : isOn ? tt('settings.apiServerStop') : tt('settings.apiServerStart')}
                  </button>
                </li>
              );
            })}
          </ul>
          <button
            type="button"
            className="vlm-mcp-dropdown__footer-btn"
            onClick={openSettings}
          >
            {tt('status.mcpManage')}
          </button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Diff queue badge
// ---------------------------------------------------------------------------

function useDiffQueueCount(): number {
  // Start with 1 if there's already an active diff when this mounts.
  const initialActive = useDiff.getState().active;
  const [count, setCount] = useState<number>(initialActive !== null ? 1 : 0);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.api) return;

    // Each inbound diff request bumps the counter.
    const unsubReq = window.api.diff.onRequest(() => {
      setCount((c) => c + 1);
    });

    // When the overlay clears the active diff (after respond), decrement.
    const unsubStore = useDiff.subscribe((state, prev) => {
      if (prev.active !== null && state.active === null) {
        setCount((c) => Math.max(0, c - 1));
      }
    });

    return () => {
      unsubReq();
      unsubStore();
    };
  }, []);

  return count;
}

function DiffQueueBadge() {
  const count = useDiffQueueCount();

  const handleClick = useCallback(() => {
    document.dispatchEvent(new CustomEvent('vlm:focus-diff-overlay'));
  }, []);

  if (count === 0) return null;

  return (
    <button
      type="button"
      className={`vlm-chat-status-diff-badge vlm-chat-status-diff-badge--has-pending`}
      title={t(pluralKey('status.pendingDiffs', count), { count })}
      onClick={handleClick}
    >
      <GitPullRequest className="h-3 w-3" aria-hidden />
      <span className="vlm-chat-status-diff-badge__count">{count}</span>
    </button>
  );
}

function CostPill() {
  const status = useSpend((s) => s.status);
  const init = useSpend((s) => s.init);

  useEffect(() => {
    let unsub: (() => void) | undefined;
    init().then((fn) => { unsub = fn; }).catch(() => {});
    return () => { unsub?.(); };
  }, [init]);

  if (!status) return null;

  const { input, output, total } = status.usage.today;
  if (total === 0) return null;

  // Real cost from the spend manager's per-model price table — 0 for local/free
  // models (Ollama has no price entry), undefined when no price table is set.
  // Showing tokens alone in that case beats the old hard-coded Claude-rate
  // estimate, which fabricated a dollar cost for every non-Claude model.
  const costLabel = formatSpendCost(status.usage.todayUsd);
  const tokLabel = tokenFmt.format(total);
  const titleText =
    t('status.costTitle', { input: input.toLocaleString(), output: output.toLocaleString() }) +
    (status.usage.todayUsd === undefined ? ` · ${t('status.costHint')}` : '');

  return (
    <span
      className="vlm-chat-status-cost-pill"
      title={titleText}
    >
      {tokLabel}{costLabel ? ` · ${costLabel}` : ''}
    </span>
  );
}

/**
 * Live "N tok/s" label. Isolated into its own leaf so the streamingTokenRate
 * value (rewritten ~60x/s during a stream) only re-renders this span instead
 * of the entire status bar (CostPill, badges, McpStatusPill, token tally …).
 */
function StreamingRateLabel() {
  const rate = useChat((s) => s.streamingTokenRate);
  const busy = useChat((s) => s.busy);
  if (!busy || rate < 1) return null;
  return (
    <span className="vlm-chat-status-tok-rate">{`${Math.round(rate)} tok/s`}</span>
  );
}

function stateLabel(state: BarState): string {
  if (state === 'idle') return t('status.idle');
  if (state === 'thinking') return t('status.thinking');
  if (state === 'writing') return t('status.writing');
  if (state === 'waiting') return t('status.waiting');
  if (state === 'done') return t('status.done');
  if (typeof state === 'object' && state.kind === 'calling') {
    return t('status.calling', { tool: state.toolName });
  }
  return '';
}

/**
 * Live "· 1.2s" label rendered next to the state label while a tool is
 * actively executing. Isolated into its own component so the 100ms ticker
 * only re-renders this span — without the isolation, the entire status bar
 * (CostPill, badges, McpStatusPill, etc.) re-rendered 10x/sec during every
 * tool call, which competed for compositor time during user scroll.
 */
function ElapsedLabel({ startedAt }: { startedAt: number | undefined }) {
  // Initial `now` snaps to startedAt so the first render produces 0ms
  // instead of (mountTime - lateStartedAt) which could be negative when
  // startedAt arrives after mount.
  const [now, setNow] = useState(() => startedAt ?? Date.now());
  useEffect(() => {
    if (startedAt === undefined) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(id);
  }, [startedAt]);
  if (startedAt === undefined) return null;
  const ms = Math.max(0, now - startedAt);
  if (ms < 100) return null;
  const text =
    ms < 60_000
      ? `${(ms / 1000).toFixed(1)}s`
      : (() => {
          const totalSec = Math.floor(ms / 1000);
          const m = Math.floor(totalSec / 60);
          const s = totalSec % 60;
          return `${m}m ${s.toString().padStart(2, '0')}s`;
        })();
  return (
    <span className="ml-1.5 font-mono text-text-muted tabular-nums">· {text}</span>
  );
}

/**
 * CompactSoonPill — surfaces a compact-now CTA when the context fill ratio
 * crosses 75% (matches the auto-compact trigger). Click fires the same
 * /compact slash path used by power users. Hidden when tokenUsage is null,
 * busy (mid-stream — compacting would mid-stream the request), or ratio < 0.7.
 */
function CompactSoonPill() {
  const tokenUsage = useChat((s) => s.tokenUsage);
  const busy = useChat((s) => s.busy);
  if (!tokenUsage || tokenUsage.max <= 0 || busy) return null;
  const ratio = tokenUsage.current / tokenUsage.max;
  if (ratio < 0.7) return null;
  const pct = Math.round(ratio * 100);
  const danger = ratio >= (tokenUsage.autoCompactAt ?? 0.85);
  const onClick = (): void => {
    void window.api?.context?.compactNow({ reason: 'manual' });
  };
  return (
    <button
      type="button"
      onClick={onClick}
      title={t('status.compactTitle', { pct, auto: Math.round((tokenUsage.autoCompactAt ?? 0.85) * 100) })}
      className={cn(
        'vlm-focus-ring vlm-press inline-flex h-5 items-center gap-1 rounded px-1.5 font-mono text-[10px] uppercase tracking-[0.08em] transition-colors',
        danger
          ? 'border border-[rgba(245,166,35,0.35)] bg-[rgba(245,166,35,0.08)] text-[var(--warning)] hover:bg-[rgba(245,166,35,0.16)]'
          : 'border border-border-faint text-text-tertiary hover:border-border hover:text-text-primary',
      )}
    >
      {t('status.compact', { pct })}
    </button>
  );
}

function ConversationStatusBarInner() {
  const tt = useT();
  const barState = useBarState();
  const tokenTally = useTokenTally();
  const busy = useChat((s) => s.busy);

  // "Done" flashes for 1.5s then returns to idle.
  const [showDone, setShowDone] = useState(false);
  useEffect(() => {
    if (barState === 'done') {
      setShowDone(true);
      const t = setTimeout(() => setShowDone(false), 1500);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [barState]);

  const handleAbort = useCallback(() => {
    host.send({ type: 'abort' });
  }, []);

  const visible = barState !== 'idle' || showDone;
  const displayState = showDone && barState === 'idle' ? 'done' : barState;
  const callingStartedAt =
    typeof displayState === 'object' && displayState.kind === 'calling'
      ? displayState.startedAt
      : undefined;

  if (!visible) return null;

  const label = stateLabel(displayState);
  const isPulsing =
    displayState === 'thinking' ||
    displayState === 'writing' ||
    (typeof displayState === 'object' && displayState.kind === 'calling');

  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className="vlm-chat-status-bar"
    >
      {/* Breathing dot */}
      <span
        aria-hidden
        className={`vlm-chat-status-dot ${isPulsing ? 'is-pulsing' : ''} ${displayState === 'done' ? 'is-done' : ''} ${displayState === 'waiting' ? 'is-waiting' : ''}`}
      />

      {/* State label */}
      <span className="vlm-chat-status-label">
        {label}
        <ElapsedLabel startedAt={callingStartedAt} />
      </span>

      {/* Right side */}
      <span className="vlm-chat-status-right">
        <TerminalToggle />
        <StreamingRateLabel />
        <CostPill />
        <ApiServerBadge />
        <McpStatusPill />
        <BackgroundTasksBadge />
        <SubagentRunningBadge />
        <DiffQueueBadge />
        <CompactSoonPill />
        {tokenTally && (
          <span className="vlm-chat-status-tokens">{tokenTally}</span>
        )}
        {busy && (
          <button
            type="button"
            onClick={handleAbort}
            className="vlm-chat-status-cancel"
            aria-label={tt('status.cancelAria')}
            title={tt('common.cancel')}
          >
            <X className="h-2.5 w-2.5" />
            {tt('common.cancel')}
          </button>
        )}
      </span>
    </div>
  );
}

export const ConversationStatusBar = memo(ConversationStatusBarInner);
