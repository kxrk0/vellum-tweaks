import { memo, useEffect, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { ChevronRight, Brain, FileText, Layers } from 'lucide-react';
import { useChat, type ToolCallView } from '@/stores/chat';
import { useSubagents } from '@/stores/subagents';
import { useInspect } from '@/stores/inspect';
import { cn } from '@/lib/cn';
import { peekFile } from '@/lib/file-peek';
import { formatElapsed } from '@/lib/format-elapsed';
import { runClass, RUN_CLASS_ORDER, type RunClass } from '@/lib/explore-tools';
import { toolIdsOf, type ActivityMember } from '@/lib/activity-run';
import { describeToolEvent, TOOL_ICONS } from '../ToolCallCard';
import { parseDiffPreview, countDiff } from './diff-preview';
import { pluralKey, useT, type TranslationKey } from '@/i18n';

/**
 * ExploreGroup — one stretch of work, in the Codex register (user call
 * 2026-09-05):
 *
 *   Updated the plan, created 3 files, ran 2 commands  +43  ›
 *
 * The header is a sentence of counts with the diff stat of everything the
 * stretch wrote. While a call is in flight the sentence ends with what it is
 * doing ("…, creating a file") and the rows are open; when the stretch
 * settles they close, unless the reader had opened them. Behind the chevron
 * every step sits in the order it happened as ONE line each — icon, what it
 * did, its stat or its exit code and first line of output — and no row opens
 * in place. A file name opens the file; anything with a body opens in the
 * rail's Inspect tab. Four levels of accordion used to grow the page with
 * every click; now the transcript's height is the transcript's.
 */
interface Props {
  members: ActivityMember[];
}

const RUN_KEY: Record<RunClass, 'run.plan' | 'run.command' | 'run.read' | 'run.search' | 'run.list' | 'run.create' | 'run.edit' | 'run.shot' | 'run.agent' | 'run.other'> = {
  plan: 'run.plan',
  command: 'run.command',
  read: 'run.read',
  search: 'run.search',
  list: 'run.list',
  create: 'run.create',
  edit: 'run.edit',
  shot: 'run.shot',
  agent: 'run.agent',
  other: 'run.other',
};

/** "Ran 2 commands (1 failed), read 3 files, created 1 file" */
function summarizeRun(
  tools: ToolCallView[],
  tt: (key: TranslationKey, vars?: Record<string, string | number>) => string
): string {
  if (tools.length === 0) return tt('run.thinking');
  const counts: Partial<Record<RunClass, number>> = {};
  const failed: Partial<Record<RunClass, number>> = {};
  for (const t of tools) {
    const c = runClass(t.name);
    counts[c] = (counts[c] ?? 0) + 1;
    if (t.isError || t.status === 'error') failed[c] = (failed[c] ?? 0) + 1;
  }
  const line = RUN_CLASS_ORDER.filter((c) => counts[c])
    .map((c) => {
      const n = counts[c]!;
      const f = failed[c] ?? 0;
      const part = tt(pluralKey(RUN_KEY[c], n), { count: n });
      return f > 0 ? `${part} (${tt(pluralKey('run.failed', f), { count: f })})` : part;
    })
    .join(', ');
  return line.charAt(0).toUpperCase() + line.slice(1);
}

const WRITE_TOOLS = new Set(['write_to_file', 'replace_in_file']);

function statOf(tool: ToolCallView): { added: number; removed: number } | null {
  if (!WRITE_TOOLS.has(tool.name)) return null;
  return countDiff(parseDiffPreview(tool.name as 'write_to_file' | 'replace_in_file', tool.finalInput, tool.partialJson).lines);
}

/** Lines added and removed across every write in the run, or null. */
function diffStatOf(tools: ToolCallView[]): { added: number; removed: number } | null {
  let added = 0;
  let removed = 0;
  let wrote = false;
  for (const t of tools) {
    const s = statOf(t);
    if (!s) continue;
    wrote = true;
    added += s.added;
    removed += s.removed;
  }
  return wrote ? { added, removed } : null;
}

const isLive = (t: ToolCallView): boolean => t.status === 'pending' || t.status === 'running';

/**
 * Tools whose `path` argument names a FILE. The rest take a directory
 * (list_files ".", search_files "src/") and used to render as clickable rows
 * that could only fail — clicking "Listed ." asked the previewer to open a
 * directory and stacked a "Couldn't open ." toast for every attempt.
 */
const FILE_PATH_TOOLS = new Set([
  'read_file',
  'write_to_file',
  'replace_in_file',
  'multi_edit_file',
  'apply_unified_diff',
  'delete_lines',
  'get_file_metadata',
  'format_file',
  'show_file_to_user',
]);

function rowPath(tool: ToolCallView): string | null {
  if (!FILE_PATH_TOOLS.has(tool.name)) return null;
  const p = tool.finalInput?.['path'];
  if (typeof p !== 'string' || p.length === 0) return null;
  const base = p.split(/[\\/]/).filter(Boolean).pop() ?? '';
  return base.includes('.') && base !== '.' && base !== '..' ? p : null;
}

/** Test hook — the linking rule is the part worth locking. */
export const rowPathForTest = rowPath;

/** "exit 1" and the first line of output worth reading, for a failed command. */
function failureOf(tool: ToolCallView): { code: string | null; line: string } | null {
  if (!(tool.isError || tool.status === 'error') || !tool.result) return null;
  const lines = tool.result.split('\n').map((l) => l.trim()).filter(Boolean);
  const codeMatch = /exited with code (\d+)/.exec(lines[0] ?? '');
  const rest = codeMatch ? lines.slice(1) : lines;
  const line =
    rest.find((l) => !/^(Next:|Command exited|\[|---)/.test(l) && l.length > 2) ?? rest[0] ?? '';
  return { code: codeMatch ? `exit ${codeMatch[1]}` : null, line: line.slice(0, 160) };
}

/** Result-derived suffix: "12 matches", "34 files". */
function resultMeta(
  tool: ToolCallView,
  tt: (key: TranslationKey, vars?: Record<string, string | number>) => string
): string | null {
  const d = tool.display;
  if (!d) return null;
  if (d.kind === 'search-results') return tt(pluralKey('explore.matches', d.total), { count: d.total });
  if (d.kind === 'file-tree') {
    return tt(d.truncated ? 'explore.entriesMore' : 'explore.entries', { count: d.entries.length });
  }
  return null;
}

function firstSentence(text: string, max = 110): string {
  const first = text.split('\n').find((l) => l.trim()) ?? '';
  const sentence = first.split(/(?<=[.!?])\s/)[0] ?? first;
  return sentence.length > max ? `${sentence.slice(0, max - 1)}…` : sentence;
}

function ExploreGroupInner({ members }: Props) {
  const tt = useT();
  const toolCalls = useChat((s) => s.toolCalls);
  const tools = toolIdsOf(members)
    .map((id) => toolCalls[id])
    .filter((t): t is ToolCallView => Boolean(t));

  const live = tools.find(isLive);
  // Open while the stretch runs; closed once it settles — unless the reader
  // decided, in which case the reader wins from then on.
  const [touched, setTouched] = useState<boolean | null>(null);
  const expanded = touched ?? Boolean(live);

  const hasThinking = members.some((m) => m.kind === 'thinking');
  if (tools.length === 0 && !hasThinking) return null;

  const settled = tools.filter((t) => !isLive(t));
  const livePhrase = live ? describeToolEvent(live, true) : '';
  const summary =
    settled.length === 0 && live
      ? livePhrase
      : live
        ? `${summarizeRun(settled, tt)}, ${livePhrase.charAt(0).toLowerCase()}${livePhrase.slice(1)}`
        : summarizeRun(tools, tt);
  const stat = diffStatOf(tools);

  return (
    <div className="vlm-explore-group">
      <button
        type="button"
        className="vlm-tool-event-header vlm-run-header"
        onClick={() => setTouched(!expanded)}
        aria-expanded={expanded}
        aria-label={tt('explore.ariaSteps', { title: summary, count: tools.length })}
      >
        <span className={cn('vlm-tool-event-label', live && 'vlm-thinking-shimmer')}>{summary}</span>
        {stat && (stat.added > 0 || stat.removed > 0) && (
          <span
            className="vlm-run-diffstat"
            aria-label={tt('card.diffstatAria', { added: stat.added, removed: stat.removed })}
          >
            {stat.added > 0 && <span className="vlm-run-diffstat-add">+{stat.added}</span>}
            {stat.removed > 0 && <span className="vlm-run-diffstat-del">−{stat.removed}</span>}
          </span>
        )}
        <ChevronRight className={cn('vlm-tool-event-chev', expanded && 'is-open')} />
      </button>

      <div className={cn('vlm-cot-collapse', expanded && 'is-open')} aria-hidden={!expanded}>
        <div className="overflow-hidden">
          <ActivityRows members={members} />
        </div>
      </div>
    </div>
  );
}

/**
 * ActivityRows — every member of a run, in the order it happened, one line
 * each. `bare` draws a lone step outside a run, with no indent or tree line.
 */
export function ActivityRows({ members, bare = false }: { members: ActivityMember[]; bare?: boolean }) {
  const toolCalls = useChat((s) => s.toolCalls);
  return (
    <div className={cn('vlm-explore-rows', bare && 'vlm-explore-rows--bare')}>
      {members.map((member, memberIndex) => {
        if (member.kind === 'thinking') {
          return (
            <ThinkingRow
              key={`t${memberIndex}`}
              text={member.text}
              startedAt={member.startedAt}
              endedAt={member.endedAt}
            />
          );
        }
        const tool = toolCalls[member.id];
        if (!tool) return null;
        return <StepRow key={tool.id} tool={tool} />;
      })}
    </div>
  );
}

/** One step, one line: icon, what it did, its stat or its failure. */
function StepRow({ tool }: { tool: ToolCallView }) {
  const tt = useT();
  const running = isLive(tool);
  const path = rowPath(tool);
  const stat = statOf(tool);
  const failure = failureOf(tool);
  const meta = resultMeta(tool, tt);
  const hasBody = tool.result !== undefined || !!stat;
  const openInspect = useInspect((s) => s.open);

  if (tool.name === 'new_task') return <AgentRow tool={tool} />;

  // A file name opens the file; a step with a body opens in the rail.
  const onOpen = path && !running ? () => peekFile(path) : hasBody && !running ? () => openInspect(tool.id) : null;
  const label = describeToolEvent(tool, running);

  return (
    <div className="vlm-explore-row-wrap">
      <div
        className={cn('vlm-explore-row', onOpen && 'vlm-explore-row--link')}
        {...(onOpen
          ? {
              role: 'button',
              tabIndex: 0,
              title: path ? tt('explore.preview', { path }) : tt('explore.inspect'),
              onClick: onOpen,
              onKeyDown: (e: ReactKeyboardEvent) => {
                if (e.key === 'Enter') onOpen();
              },
            }
          : {})}
      >
        <RowIcon icon={TOOL_ICONS[tool.name] ?? FileText} />
        <span className={cn('vlm-explore-row-label', running && 'vlm-thinking-shimmer')}>{label}</span>
        {stat && !running && (stat.added > 0 || stat.removed > 0) && (
          <span className="vlm-explore-row-stat">
            {stat.added > 0 && <span className="vlm-run-diffstat-add">+{stat.added}</span>}
            {stat.removed > 0 && <span className="vlm-run-diffstat-del">−{stat.removed}</span>}
          </span>
        )}
        {meta && !failure && <span className="vlm-explore-row-meta">{meta}</span>}
        {failure && (
          <>
            <span className="vlm-explore-row-exit">{failure.code ?? tt('explore.rowFailed')}</span>
            {failure.line && <span className="vlm-explore-row-excerpt">{failure.line}</span>}
          </>
        )}
      </div>
    </div>
  );
}

/**
 * A dispatch is one line: the agent's kind, how long it ran, its last
 * sentence. Its steps live in the rail's Inspect tab, not under the row.
 */
function AgentRow({ tool }: { tool: ToolCallView }) {
  const tt = useT();
  const all = useSubagents((s) => s.subagents);
  const openInspect = useInspect((s) => s.open);
  const children = all.filter((sa) => sa.parentToolId === tool.id);
  const running = isLive(tool) || children.some((c) => c.status === 'pending' || c.status === 'running');
  // The elapsed count ticks while a child runs.
  const [, tick] = useState(0);
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [running]);
  const parts = children.map((c) => {
    const elapsed = formatElapsed((c.endedAt ?? Date.now()) - c.startedAt);
    const tail = c.result?.trim() ? ` — ${firstSentence(c.result)}` : '';
    return `${c.agentType}, ${elapsed}${tail}`;
  });
  const label =
    children.length === 0
      ? describeToolEvent(tool, running)
      : tt(pluralKey('run.agentLine', children.length), { count: children.length, detail: parts.join('; ') });
  return (
    <div className="vlm-explore-row-wrap">
      <div
        className="vlm-explore-row vlm-explore-row--link"
        role="button"
        tabIndex={0}
        title={tt('explore.inspect')}
        onClick={() => openInspect(tool.id)}
        onKeyDown={(e: ReactKeyboardEvent) => {
          if (e.key === 'Enter') openInspect(tool.id);
        }}
      >
        <RowIcon icon={Layers} />
        <span className={cn('vlm-explore-row-label', running && 'vlm-thinking-shimmer')}>{label}</span>
      </div>
    </div>
  );
}

/** The step's own icon, at row weight. */
function RowIcon({ icon: Icon }: { icon: typeof FileText }) {
  return <Icon className="vlm-explore-row-icon" strokeWidth={1.7} aria-hidden />;
}

/**
 * A reasoning step — "Thinking 3s…", one line. The text opens in place: the
 * one exception to "rows never open", kept until the Inspect tab can show
 * reasoning too, because reasoning has nowhere else to go.
 */
function ThinkingRow({ text, startedAt, endedAt }: { text: string; startedAt: number; endedAt?: number }) {
  const tt = useT();
  const [open, setOpen] = useState(false);
  const secs =
    typeof endedAt === 'number' && typeof startedAt === 'number' && endedAt > startedAt
      ? Math.max(1, Math.round((endedAt - startedAt) / 1000))
      : null;
  const label = secs ? tt('msg.thinkingFor', { duration: `${secs}s` }) : tt('msg.thinking');
  const hasBody = text.trim().length > 0;

  return (
    <div className="vlm-explore-row-wrap">
      <div
        className={cn('vlm-explore-row', 'vlm-explore-row--thought', hasBody && 'vlm-explore-row--link')}
        {...(hasBody
          ? {
              role: 'button',
              tabIndex: 0,
              'aria-expanded': open,
              onClick: () => setOpen((v) => !v),
              onKeyDown: (e: ReactKeyboardEvent) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setOpen((v) => !v);
                }
              },
            }
          : {})}
      >
        {/* Only an ABSENT end means live; a replayed transcript arrives with endedAt: 0. */}
        <RowIcon icon={Brain} />
        <span className={cn('vlm-explore-row-label', endedAt === undefined && 'vlm-thinking-shimmer')}>{label}</span>
      </div>
      {open && hasBody && <div className="vlm-explore-row-thought">{text}</div>}
    </div>
  );
}

export const ExploreGroup = memo(ExploreGroupInner);
