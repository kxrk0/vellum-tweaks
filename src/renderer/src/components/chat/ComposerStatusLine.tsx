import { useCallback, useEffect, useRef, useState } from 'react';
import { GitPullRequest, Workflow, Layers, TriangleAlert, Bookmark, KeyRound, ShieldOff } from 'lucide-react';
import { useChat } from '@/stores/chat';
import { useDiff } from '@/stores/diff';
import { useBackground } from '@/stores/background';
import { useSubagents } from '@/stores/subagents';
import { t, pluralKey } from '@/i18n';
import { toast } from '@/lib/toast';
import { unwrapIpcError } from '@/lib/ipc-error';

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
 *   (MCP health moved to the /mcp connections panel on 2026-09-14: a
 *    permanent `0/1 MCP` pill spent a line of chrome on a number, could
 *    only open settings, and assumed disconnected until a broadcast landed)
 */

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

/**
 * TurnCheckChip — the project's own verification, after a turn that wrote files.
 *
 * `runPostTurnCheck` (ipc/chat.ts) has been running the configured auto-stages
 * — typecheck by default — after every file-writing turn, once the turn has
 * fully settled. It broadcasts ONLY on failure, and only to the renderer: the
 * model is deliberately never told, because the three end-of-turn mechanisms
 * removed in 2026-08-17 each sent it back to work and bought a second summary.
 * "The check itself was never the problem; feeding the result back was."
 *
 * Nothing in the renderer had ever subscribed. The check ran, found the broken
 * build, and the result died at the last hop — so the one thing that separates
 * an agent that hands you working code from one that hands you a claim was
 * invisible. `DiffPreviewOverlay` renders VerifyResult, but that overlay never
 * opens in the app's default `bypass-permissions` mode.
 *
 * Clicking is the USER deciding to feed it back, which is a different act from
 * the harness steering — the same shape as DiagChip beside it.
 */
function TurnCheckChip() {
  const busy = useChat((s) => s.busy);
  const [failure, setFailure] = useState<{ stage: string; errorCount: number | null } | null>(null);
  const prevBusyRef = useRef(busy);

  useEffect(() => {
    const unsub = window.api?.verify?.onTurnCheck?.((p) => {
      setFailure({ stage: p.stage, errorCount: p.errorCount });
    });
    return () => { unsub?.(); };
  }, []);

  // A new user turn starts a fresh slate: the last turn's build is not this
  // turn's news, and the check will run again if this turn writes anything.
  useEffect(() => {
    if (!prevBusyRef.current && busy) setFailure(null);
    prevBusyRef.current = busy;
  }, [busy]);

  if (!failure) return null;

  const label =
    failure.errorCount === null
      ? t('status.turnCheckFailed', { stage: failure.stage })
      : t(pluralKey('status.turnCheckErrors', failure.errorCount), {
          stage: failure.stage,
          count: failure.errorCount,
        });

  const askForAFix = (): void => {
    window.dispatchEvent(
      new CustomEvent('vlm:fill-chat-input', {
        detail: { text: t('status.turnCheckFixPrompt', { stage: failure.stage }) },
      })
    );
    setFailure(null);
  };

  return (
    <button
      type="button"
      className="vlm-csl-item vlm-csl-btn"
      style={{ color: 'var(--warning)' }}
      title={t('status.turnCheckTitle', { stage: failure.stage })}
      onClick={askForAFix}
    >
      <TriangleAlert size={11} aria-hidden />
      {label}
    </button>
  );
}

/**
 * MissingServerChip — the languages the agent is editing blind.
 *
 * `previewDiagnostics` is the agent's edit-time feedback loop, and it returns
 * `null` when there is no language server for the file's language: nobody
 * looked. `ServerRegistry` has always known this and always said so —
 * `onMissingServer` fires once per language per workspace with the exact
 * install command — and the broadcast reached nobody, so a Python or Go or
 * Rust project got a harness that checked nothing and never mentioned it.
 *
 * Clicking types the install command onto the terminal's prompt line, the same
 * way the terminal's own ask bar does: the command arrives where a typed one
 * would, editable, and Enter is the user's. A suggestion that installs
 * software by itself is not a suggestion.
 */
function MissingServerChip() {
  const workspaceRoot = useChat((s) => s.workspaceRoot);
  const [missing, setMissing] = useState<
    Record<string, { languageName: string; installHint: string }>
  >({});

  useEffect(() => {
    const unsub = window.api?.lsp?.onMissingServer?.((hint) => {
      setMissing((prev) => ({
        ...prev,
        [hint.languageName]: { languageName: hint.languageName, installHint: hint.installHint },
      }));
    });
    return () => { unsub?.(); };
  }, []);

  // The hint is per workspace — a registry tombstone suppresses repeats within
  // one, and a different folder is a different question.
  useEffect(() => { setMissing({}); }, [workspaceRoot]);

  const langs = Object.values(missing);
  if (langs.length === 0) return null;
  const first = langs[0]!;

  const names = langs.map((l) => l.languageName).join(', ');
  const install = (): void => {
    window.dispatchEvent(
      new CustomEvent('vlm-terminal-type', { detail: { text: first.installHint } })
    );
    // Only the one being installed leaves — the rest are still unanswered.
    setMissing((prev) => {
      const next = { ...prev };
      delete next[first.languageName];
      return next;
    });
  };

  return (
    <button
      type="button"
      className="vlm-csl-item vlm-csl-btn"
      title={t('status.noLspTitle', { language: names, command: first.installHint })}
      onClick={install}
    >
      <ShieldOff size={11} aria-hidden />
      {t('status.noLsp', { language: names })}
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
  const toolCalls = useChat((s) => s.toolCalls);
  // Children belong to the run that dispatched them, and the list from main is
  // every live child in the app. Without this the chip counted another chat's
  // subagents and its click scrolled to a row that is not in this transcript.
  const live = subagents.filter(
    (s) =>
      (s.status === 'running' || s.status === 'pending') &&
      (s.parentToolId === undefined || toolCalls[s.parentToolId] !== undefined)
  );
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

/**
 * MemoryChip — a correction-derived preference the fast model distilled from
 * the user's pushback, offered as a one-click save. Click writes it to the
 * workspace memory (type: feedback) so future system prompts carry it;
 * ignored suggestions expire quietly after a minute.
 */
function MemoryChip() {
  const [suggestion, setSuggestion] = useState<string | null>(null);

  useEffect(() => {
    const unsub = window.api?.memory?.onSuggestion?.(({ text }) => setSuggestion(text));
    return () => { unsub?.(); };
  }, []);

  useEffect(() => {
    if (!suggestion) return;
    const timer = setTimeout(() => setSuggestion(null), 60_000);
    return () => clearTimeout(timer);
  }, [suggestion]);

  if (!suggestion) return null;

  const save = async (): Promise<void> => {
    const text = suggestion;
    setSuggestion(null);
    try {
      await window.api.memory.save({
        id: `pref-${Date.now().toString(36)}`,
        name: text.slice(0, 60),
        description: text.slice(0, 120),
        type: 'feedback',
        body: text,
      });
      toast.success(t('status.memorySaved'));
    } catch (err) {
      toast.error(unwrapIpcError(err));
    }
  };

  return (
    <button
      type="button"
      onClick={() => void save()}
      title={suggestion}
      className="vlm-csl-item vlm-csl-btn"
      style={{ color: 'var(--accent, var(--text-secondary))' }}
    >
      <Bookmark size={11} aria-hidden />
      {t('status.memorySuggestion')}
    </button>
  );
}

/**
 * The provider this composer will send to has no key.
 *
 * The guard for this ran at SEND time and nowhere else (ChatInput's API-key
 * guard): a new user reached the composer, typed a whole question, pressed
 * send, and only then learned the app could not answer it. Provider setup
 * lives in Settings by deliberate choice — onboarding lets people into the app
 * first — but "later" was being enforced as "after you have already typed".
 *
 * First in the row because it is the only item here that means nothing works
 * yet, and in warning ink rather than danger: a missing key is a setup step,
 * not a fault.
 */
function NoKeyChip() {
  const provider = useChat((s) => s.provider);
  const configured = useChat((s) => s.configuredProviders);
  // The list arrives asynchronously. Before it lands it is empty, and an empty
  // list is "not known yet" rather than "nothing is configured" — warning then
  // would flash on every launch.
  const loaded = useChat((s) => s.version !== '');
  if (!loaded || configured.includes(provider)) return null;
  return (
    <button
      type="button"
      className="vlm-csl-item vlm-csl-btn vlm-csl-warn"
      title={t('status.noKeyTitle', { provider })}
      onClick={() =>
        window.dispatchEvent(
          new CustomEvent('vlm:open-settings', { detail: { tab: 'providers' } })
        )
      }
    >
      <KeyRound size={11} aria-hidden />
      {t('status.noKey', { provider })}
    </button>
  );
}

export function ComposerStatusLine() {
  return (
    <div className="vlm-composer-status-line" aria-hidden={false}>
      <NoKeyChip />
      {/* Next to DiagChip because they are the same kind of news — something
          the last turn broke — and the reader should find both in one place.
          DiagChip is per-file and arrives during the turn; this is the whole
          project, after it. */}
      <DiagChip />
      <TurnCheckChip />
      {/* After the two that are about THIS turn: a missing language server is
          a standing condition, not news, and it should not lead. */}
      <MissingServerChip />
      <MemoryChip />
      <DiffBadge />
      <TasksBadge />
      <SubagentBadge />
    </div>
  );
}
