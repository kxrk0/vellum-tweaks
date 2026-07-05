import { useCallback, useEffect, useRef, useState } from 'react';
import { GitPullRequest, Workflow, Layers, TriangleAlert } from 'lucide-react';
import { useChat } from '@/stores/chat';
import { useSpend } from '@/stores/spend';
import { useDiff } from '@/stores/diff';
import { useBackground } from '@/stores/background';
import { useSubagents } from '@/stores/subagents';
import { formatSpendCost } from '@/lib/format-cost';
import type { MCPServerStatus } from '@shared/types';
import { t, pluralKey } from '@/i18n';

/**
 * ComposerStatusLine — the quiet single line under the composer card.
 *
 * Replaces the old sticky ConversationStatusBar: instead of a 24px bar over
 * the timeline, ambient state lives below the input where the eye already
 * rests. Everything is conditional — the line renders nothing at all when
 * there's nothing worth knowing:
 *   - context fill pill      → only at ≥70% (click = compact now)
 *   - pending diff count     → only when >0 (click = focus diff overlay)
 *   - background task count  → only when >0 (click = tasks panel)
 *   - live subagent count    → only when >0 (click = scroll to row)
 *   - MCP health             → only when servers are configured (click = settings)
 *   - today's tokens/cost    → whenever spend data exists
 */

const tokenFmt = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

function ContextPill() {
  const tokenUsage = useChat((s) => s.tokenUsage);
  const busy = useChat((s) => s.busy);
  if (!tokenUsage || tokenUsage.max <= 0 || busy) return null;
  const ratio = tokenUsage.current / tokenUsage.max;
  if (ratio < 0.7) return null;
  const pct = Math.round(ratio * 100);
  const danger = ratio >= (tokenUsage.autoCompactAt ?? 0.85);
  return (
    <button
      type="button"
      onClick={() => { void window.api?.context?.compactNow({ reason: 'manual' }); }}
      title={t('status.compactTitle', { pct, auto: Math.round((tokenUsage.autoCompactAt ?? 0.85) * 100) })}
      className="vlm-csl-item vlm-csl-btn"
      style={danger ? { color: 'var(--warning)' } : undefined}
    >
      {t('status.compact', { pct })}
    </button>
  );
}

/**
 * DiagChip — new TypeScript errors the agent's edits introduced, fed by the
 * LSP pre-flight broadcast (Cursor's lint-loop register). Accumulates per
 * file across a turn, resets when the next user turn starts, and clicking
 * it drops a "fix these" prompt straight into the composer.
 */
function DiagChip() {
  const busy = useChat((s) => s.busy);
  const [byFile, setByFile] = useState<Record<string, { count: number; preview: string[] }>>({});
  const prevBusyRef = useRef(busy);

  useEffect(() => {
    const unsub = window.api?.diagnostics?.onPreflight?.((f) => {
      setByFile((prev) => ({ ...prev, [f.path]: { count: f.count, preview: f.preview } }));
    });
    return () => { unsub?.(); };
  }, []);

  // New user turn (idle → busy) starts a fresh slate.
  useEffect(() => {
    if (!prevBusyRef.current && busy) setByFile({});
    prevBusyRef.current = busy;
  }, [busy]);

  const files = Object.entries(byFile);
  const total = files.reduce((sum, [, v]) => sum + v.count, 0);
  if (total === 0) return null;

  const title = files
    .map(([p, v]) => `${p}\n${v.preview.map((l) => `  ${l}`).join('\n')}`)
    .join('\n');

  const fixAll = (): void => {
    const detail = files
      .map(([p, v]) => `${p}:\n${v.preview.map((l) => `- ${l}`).join('\n')}`)
      .join('\n');
    window.dispatchEvent(
      new CustomEvent('vlm:fill-chat-input', {
        detail: { text: `Fix the ${total} TypeScript error(s) your last edits introduced:\n${detail}` },
      }),
    );
    setByFile({});
  };

  return (
    <button
      type="button"
      className="vlm-csl-item vlm-csl-btn"
      style={{ color: 'var(--warning)' }}
      title={title}
      onClick={fixAll}
    >
      <TriangleAlert size={11} aria-hidden />
      {total} ts
    </button>
  );
}

function DiffBadge() {
  // Start with 1 if there's already an active diff when this mounts.
  const initialActive = useDiff.getState().active;
  const [count, setCount] = useState<number>(initialActive !== null ? 1 : 0);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.api) return;
    const unsubReq = window.api.diff.onRequest(() => setCount((c) => c + 1));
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

  if (count === 0) return null;
  return (
    <button
      type="button"
      className="vlm-csl-item vlm-csl-btn"
      title={t(pluralKey('status.pendingDiffs', count), { count })}
      onClick={() => document.dispatchEvent(new CustomEvent('vlm:focus-diff-overlay'))}
    >
      <GitPullRequest size={11} aria-hidden />
      {count}
    </button>
  );
}

function TasksBadge() {
  const tasks = useBackground((s) => s.tasks);
  const onClick = useCallback(() => {
    window.dispatchEvent(new CustomEvent('vellum:open-tasks-panel'));
  }, []);
  const live = tasks.filter((t) => t.status === 'pending' || t.status === 'running');
  if (live.length === 0) return null;
  const title = live
    .map((t) => `${t.status === 'running' ? '●' : '○'} ${t.prompt.slice(0, 60)}`)
    .join('\n');
  return (
    <button type="button" className="vlm-csl-item vlm-csl-btn" title={title} onClick={onClick}>
      <Workflow size={11} aria-hidden />
      {live.length}
    </button>
  );
}

function SubagentBadge() {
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
    if (el instanceof HTMLElement) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  return (
    <button
      type="button"
      className="vlm-csl-item vlm-csl-btn"
      title={title}
      onClick={onClick}
      aria-label={t(pluralKey('status.subagentsRunning', live.length), { count: live.length })}
    >
      <Layers size={11} aria-hidden />
      {live.length}
    </button>
  );
}

type McpMap = Record<string, MCPServerStatus>;

function useMcpStatus(): McpMap {
  const [statuses, setStatuses] = useState<McpMap>({});
  const didInit = useRef(false);

  useEffect(() => {
    if (didInit.current) return;
    didInit.current = true;
    if (typeof window === 'undefined' || !window.api) return;
    const api = window.api;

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

    const unsub = api.mcp.onStatusUpdate((status: MCPServerStatus) => {
      setStatuses((prev) => ({ ...prev, [status.name]: status }));
    });
    return () => { unsub(); };
  }, []);

  return statuses;
}

function McpBadge() {
  const statuses = useMcpStatus();
  const all = Object.values(statuses);
  if (all.length === 0) return null;

  const connected = all.filter((s) => s.state === 'connected').length;
  const hasError = all.some((s) => s.state === 'error');
  const label = connected < all.length ? `${connected}/${all.length} MCP` : `${all.length} MCP`;
  const dotColor = hasError
    ? 'var(--danger)'
    : connected === all.length
      ? 'var(--success)'
      : 'var(--text-muted)';
  const title = all
    .map((s) => `${s.state === 'connected' ? '●' : s.state === 'error' ? '✕' : '○'} ${s.name} — ${s.state}`)
    .join('\n');

  return (
    <button
      type="button"
      className="vlm-csl-item vlm-csl-btn"
      title={title}
      onClick={() =>
        document.dispatchEvent(new CustomEvent('vlm:open-settings', { detail: { tab: 'mcp' } }))
      }
    >
      <span aria-hidden className="vlm-csl-dot" style={{ background: dotColor }} />
      {label}
    </button>
  );
}

function CostLabel() {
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

  const costLabel = formatSpendCost(status.usage.todayUsd);
  const titleText =
    t('status.costTitle', { input: input.toLocaleString(), output: output.toLocaleString() }) +
    (status.usage.todayUsd === undefined ? ` · ${t('status.costHint')}` : '');

  return (
    <span className="vlm-csl-item" title={titleText}>
      {tokenFmt.format(total)} tok{costLabel ? ` · ${costLabel}` : ''}
    </span>
  );
}

export function ComposerStatusLine() {
  return (
    <div className="vlm-composer-status-line" aria-hidden={false}>
      <ContextPill />
      <DiagChip />
      <DiffBadge />
      <TasksBadge />
      <SubagentBadge />
      <McpBadge />
      <CostLabel />
    </div>
  );
}
