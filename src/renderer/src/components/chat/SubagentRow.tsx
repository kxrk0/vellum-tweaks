import { memo, useEffect, useState, type ReactElement } from 'react';
import ReactMarkdown from 'react-markdown';
import { t } from '@/i18n';
import {
  ChevronRight,
  Layers,
  Loader2,
  Check,
  AlertCircle,
  Ban,
  FileText,
  FilePlus2,
  Pencil,
  Search,
  FolderTree,
  Terminal,
  Flag,
  HelpCircle,
  Wrench,
  Copy,
  X,
} from 'lucide-react';
import { confirm } from '@/components/ConfirmDialog';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/cn';
import { useSubagents } from '@/stores/subagents';
import type { SubagentSummary } from '@shared/types';
import type { ChatTimelineState } from '@/lib/chat-reducer';
import type { ToolCallView } from '@/stores/chat';

/**
 * SubagentRow — one collapsible row per dispatched subagent, rendered beneath
 * the `new_task` tool card. Collapsed it reads "🗂 <agent> · <task title> ✓ 12s";
 * expanded it shows the subagent's live transcript (its thinking, text, tool
 * calls) so you can follow what it's doing — same disclosure feel as the
 * thinking block.
 */

const TOOL_ICON: Record<string, typeof FileText> = {
  read_file: FileText,
  write_to_file: FilePlus2,
  replace_in_file: Pencil,
  search_files: Search,
  list_files: FolderTree,
  execute_command: Terminal,
  open_terminal: Terminal,
  attempt_completion: Flag,
  ask_followup_question: HelpCircle,
};

function firstLine(s: string): string {
  const line = s.split('\n').find((l) => l.trim().length > 0)?.trim() ?? s.trim();
  return line.length > 64 ? line.slice(0, 63) + '…' : line;
}

/**
 * Compact a model id down to its distinctive tail so a long string like
 * "claude-opus-4-7-20251115" becomes "opus-4-7". Strips the leading
 * provider/family prefix when present and caps to 14 chars so the badge
 * doesn't overflow the row header.
 */
function shortenModel(id: string): string {
  // Drop a leading "provider/" segment if present (openrouter routes).
  const slash = id.lastIndexOf('/');
  const tail = slash >= 0 ? id.slice(slash + 1) : id;
  // Drop the trailing -YYYYMMDD date snapshot if present.
  const noDate = tail.replace(/-\d{8}$/, '');
  // Drop common family prefixes for brevity.
  const stripped = noDate
    .replace(/^(claude|gpt|gemini|qwen|llama|mistral|deepseek)-?/i, '')
    .replace(/^-/, '');
  const out = stripped || noDate;
  return out.length > 14 ? out.slice(0, 13) + '…' : out;
}

function elapsed(start: number, end?: number): string {
  const sec = Math.max(0, Math.floor(((end ?? Date.now()) - start) / 1000));
  if (sec < 60) return `${sec}s`;
  return `${Math.floor(sec / 60)}m ${sec % 60}s`;
}

function toolLabel(tc: ToolCallView): string {
  // Same dictionary-backed verbs as the main timeline's describeToolEvent —
  // subagent rows read identically to parent rows in every language.
  const live = tc.status === 'pending' || tc.status === 'running';
  const tense = live ? 'live' : 'done';
  const verb = (base: string, vars?: Record<string, string | number>): string =>
    t(`${base}.${tense}` as Parameters<typeof t>[0], vars);
  const inp = (tc.finalInput ?? {}) as Record<string, unknown>;
  const path = typeof inp['path'] === 'string' ? inp['path'] : '';
  const cmd = typeof inp['command'] === 'string' ? inp['command'] : '';
  const pat = typeof inp['pattern'] === 'string' ? inp['pattern'] : '';
  switch (tc.name) {
    case 'read_file':
      return verb('tool.read', { target: path || t('tool.target.file') });
    case 'write_to_file':
      return verb('tool.create', { target: path || t('tool.target.file') });
    case 'replace_in_file':
      return verb('tool.edit', { target: path || t('tool.target.file') });
    case 'search_files':
      return pat ? verb('tool.searchFor', { q: pat }) : verb('tool.searchFiles');
    case 'list_files':
      return verb('tool.list', { target: path || t('tool.target.files') });
    case 'execute_command':
    case 'open_terminal':
      return verb('tool.run', { target: cmd ? cmd.slice(0, 50) : t('tool.target.command') });
    case 'attempt_completion':
      return live ? t('done.wrapping') : t('status.done');
    default: {
      const arg = path || cmd || pat;
      return arg ? `${tc.name} ${arg.slice(0, 40)}` : tc.name;
    }
  }
}

function Transcript({ transcript }: { transcript: ChatTimelineState }): ReactElement {
  return (
    <div className="vlm-subagent-tr">
      {transcript.turns.map((tn) => {
        if (tn.kind !== 'assistant') {
          return (
            <div key={tn.turn.id} className="vlm-subagent-tr-user">
              {tn.turn.text}
            </div>
          );
        }
        const a = tn.turn;
        return (
          <div key={a.id} className="vlm-subagent-tr-turn">
            {a.thinking && <div className="vlm-subagent-tr-thinking">{a.thinking}</div>}
            {a.text && (
              <div className="vlm-subagent-tr-text">
                <ReactMarkdown>{a.text}</ReactMarkdown>
              </div>
            )}
            {a.toolCallIds.map((id) => {
              const t = transcript.toolCalls[id];
              if (!t) return null;
              const Icon = TOOL_ICON[t.name] ?? Wrench;
              const live = t.status === 'pending' || t.status === 'running';
              return (
                <div key={id} className={cn('vlm-subagent-tr-tool', `is-${t.status}`)}>
                  <Icon className="vlm-subagent-tr-tool-icon" strokeWidth={1.7} />
                  <span className="vlm-subagent-tr-tool-label">{toolLabel(t)}</span>
                  {live ? (
                    <Loader2 className="vlm-subagent-tr-tool-spin" strokeWidth={2.2} />
                  ) : t.isError ? (
                    <AlertCircle className="vlm-subagent-tr-tool-err" strokeWidth={2.2} />
                  ) : (
                    <Check className="vlm-subagent-tr-tool-ok" strokeWidth={2.4} />
                  )}
                </div>
              );
            })}
            {a.error && <div className="vlm-subagent-tr-err">{a.error}</div>}
          </div>
        );
      })}
    </div>
  );
}

function SubagentRowInner({ subagent }: { subagent: SubagentSummary }): ReactElement {
  const transcript = useSubagents((s) => s.transcripts[subagent.id]);
  const live = subagent.status === 'running' || subagent.status === 'pending';
  // Default collapsed — even when running. Surface the activity through
  // the status accent bar + livePreview teaser instead, so a dispatched
  // batch of subagents doesn't push every other tool card off-screen.
  // Manual click toggles via openOverride.
  const [openOverride, setOpenOverride] = useState<boolean>(false);
  const open = openOverride;
  const [, tick] = useState(0);
  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [live]);

  const hasTranscript =
    !!transcript && (transcript.turns.length > 0 || Object.keys(transcript.toolCalls).length > 0);

  // Live preview suppressed by default now that the row auto-opens during
  // run — the full transcript is visible inline. Kept around in case the
  // user collapsed mid-stream: same teaser drops in beneath the header.
  const livePreview: string = (() => {
    if (open || !live || !transcript) return '';
    const lastAssistant = [...transcript.turns]
      .reverse()
      .find((t) => t.kind === 'assistant');
    if (!lastAssistant || lastAssistant.kind !== 'assistant') return '';
    const txt = lastAssistant.turn.text.trim();
    if (!txt) return '';
    const lines = txt.split('\n');
    const tail = lines.slice(-4).join('\n');
    return tail.length > 200 ? '…' + tail.slice(-199) : tail;
  })();

  return (
    <div
      className="vlm-tool-event vlm-subagent-event group"
      data-status={subagent.status}
      data-subagent-id={subagent.id}
    >
      <button
        type="button"
        className="vlm-tool-event-header"
        onClick={() => setOpenOverride((o) => !o)}
        aria-expanded={open}
        aria-label={t(open ? 'card.collapseDetails' : 'card.expandDetails', {
          tool: `subagent ${subagent.agentType}`,
        })}
      >
        <Layers className="vlm-tool-event-icon" strokeWidth={1.6} />
        <span className="vlm-subagent-event-type">{subagent.agentType}</span>
        {/* Model badge — shows which model this subagent is actually running
            on (inherited from parent unless the agent definition overrides
            with `fast` or a literal model id). Helps the user verify their
            ModelPicker selection actually flowed through. */}
        {subagent.model && (
          <span
            className="rounded border border-border-faint px-1 py-px font-mono text-[9px] uppercase tracking-[0.06em] text-text-muted"
            title={`Model: ${subagent.model} · Mode: ${subagent.mode}`}
          >
            {shortenModel(subagent.model)}
          </span>
        )}
        <span className="vlm-tool-event-label">{firstLine(subagent.prompt)}</span>
        {live ? (
          <Loader2 className="vlm-tool-event-spinner" strokeWidth={2} />
        ) : subagent.status === 'completed' ? (
          <Check className="vlm-subagent-event-ok" strokeWidth={2.4} />
        ) : subagent.status === 'error' ? (
          <AlertCircle className="vlm-tool-event-error" strokeWidth={2} />
        ) : (
          <Ban className="vlm-subagent-event-aborted" strokeWidth={2} />
        )}
        <span className="vlm-subagent-event-time">{elapsed(subagent.startedAt, subagent.endedAt)}</span>
        {live && (
          <span
            role="button"
            tabIndex={0}
            aria-label={t('sub.abortAria')}
            title={t('sub.abortTitle')}
            onClick={async (e) => {
              e.stopPropagation();
              const ok = await confirm({
                title: t('sub.abortConfirmTitle', { type: subagent.agentType }),
                body: t('sub.abortConfirmBody'),
                confirmLabel: t('sub.abort'),
                danger: true,
              });
              if (!ok) return;
              try {
                await window.api.subagents.abort(subagent.id);
                toast.info(t('sub.aborted', { type: subagent.agentType }));
              } catch (err) {
                toast.error(err instanceof Error ? err.message : t('sub.abortFailed'));
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                (e.currentTarget as HTMLSpanElement).click();
              }
            }}
            className="vlm-focus-ring vlm-press grid h-4 w-4 cursor-pointer place-items-center rounded text-text-muted hover:bg-bg-overlay hover:text-danger"
          >
            <X className="h-2.5 w-2.5" strokeWidth={2.4} />
          </span>
        )}
        <ChevronRight className={cn('vlm-tool-event-chev', open && 'is-open')} strokeWidth={2} />
      </button>

      {livePreview && (
        <div
          className="ml-7 mr-2 mb-1 whitespace-pre-wrap font-mono text-[10.5px] leading-relaxed text-text-muted"
          aria-label="Latest subagent output"
        >
          {livePreview}
        </div>
      )}

      {/* Collapsed-state error preview — keeps the row glanceable when a
          subagent fails. First line of the error sits beneath the header in
          a danger-tinted strip so the user doesn't have to expand to learn
          why. Expanded mode shows the full message inside the body. */}
      {!open && subagent.status === 'error' && subagent.error && (
        <div
          className="ml-7 mr-2 mb-1 truncate font-mono text-[10.5px] leading-relaxed"
          style={{ color: 'var(--danger)' }}
          aria-label="Subagent error"
          title={subagent.error}
        >
          {firstLine(subagent.error)}
        </div>
      )}

      <div className={cn('vlm-tool-event-collapse', open && 'is-open')} aria-hidden={!open}>
        <div className="vlm-tool-event-collapse-inner">
          <div className="vlm-tool-event-body vlm-subagent-event-body">
            {hasTranscript ? (
              <Transcript transcript={transcript!} />
            ) : (
              <div className="vlm-subagent-empty">{live ? t('sub.starting') : t('sub.noTranscript')}</div>
            )}
            {subagent.result && (
              <div className="vlm-subagent-result relative">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void navigator.clipboard.writeText(subagent.result ?? '')
                      .then(() => toast.success(t('sub.resultCopied')))
                      .catch(() => toast.error(t('card.copyFailed')));
                  }}
                  title={t('sub.copyResult')}
                  aria-label={t('sub.copyResult')}
                  className="vlm-focus-ring vlm-press absolute right-1 top-1 inline-flex items-center gap-1 rounded border border-border-faint bg-bg-elevated/80 px-1.5 py-0.5 font-mono text-[10px] text-text-tertiary opacity-0 transition-opacity hover:border-border hover:text-text-primary group-hover:opacity-100"
                >
                  <Copy className="h-2.5 w-2.5" />
                  copy
                </button>
                <ReactMarkdown>{subagent.result}</ReactMarkdown>
              </div>
            )}
            {subagent.error && <div className="vlm-subagent-error">{subagent.error}</div>}
          </div>
        </div>
      </div>
    </div>
  );
}

// Rendered in a .map inside the streaming AssistantMessage — memoise so it
// doesn't re-render on every delta of the active turn.
export const SubagentRow = memo(SubagentRowInner);
