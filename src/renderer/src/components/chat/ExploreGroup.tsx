import { memo } from 'react';
import { ChevronRight, FilePlus2, Pencil, TerminalSquare, AlertCircle, FileText } from 'lucide-react';
import { useChat, type ToolCallView } from '@/stores/chat';
import { useInspect } from '@/stores/inspect';
import { cn } from '@/lib/cn';
import { peekFile } from '@/lib/file-peek';
import { toolIdsOf, type ActivityMember } from '@/lib/activity-run';
import { summarizeRun, dominantClass, RUN_CLASS_ICON } from '@/lib/run-summary';
import { describeToolEvent, TOOL_ICONS } from '../ToolCallCard';
import { PlanChecklist } from './PlanChecklist';
import { parseDiffPreview, countDiff } from './diff-preview';
import { pluralKey, useT } from '@/i18n';

/**
 * ExploreGroup — one stretch of work is ONE line (user call 2026-09-05,
 * mock v4):
 *
 *   ▷ Ran 3 commands, listed a folder — creating test_file_3.txt   inspect ›
 *      + Created test_file_1.txt, test_file_2.txt                 +2
 *      ! exit 1  New-Item : Could not find a part of the path …
 *
 * The line is a sentence of counts; while a call is in flight it ends with
 * what that call is doing and its icon leads the line — the icon is the
 * live state. Nothing opens in place: the line opens the stretch in the
 * rail's Inspect tab, where every step and its body live. Only three things
 * surface under the line, one row each: the files it created, the files it
 * edited, and a command that failed (exit code + first line). Reads, lists,
 * searches, dispatches and plan updates stay inside the sentence — a plan's
 * checklist is the one exception, because it is the user's map.
 */
interface Props {
  members: ActivityMember[];
}

const isLive = (t: ToolCallView): boolean => t.status === 'pending' || t.status === 'running';
const MAX_FAILURE_ROWS = 2;

function statOf(tool: ToolCallView): { added: number; removed: number } {
  return countDiff(parseDiffPreview(tool.name as 'write_to_file' | 'replace_in_file', tool.finalInput, tool.partialJson).lines);
}

function pathOf(tool: ToolCallView): string | null {
  const p = tool.finalInput?.['path'];
  return typeof p === 'string' && p ? p : null;
}

/** "exit 1" and the first line of output worth reading, for a failed call. */
export function failureOf(tool: ToolCallView): { code: string | null; line: string } | null {
  if (!(tool.isError || tool.status === 'error') || !tool.result) return null;
  const lines = tool.result.split('\n').map((l) => l.trim()).filter(Boolean);
  const codeMatch = /exited with code (\d+)/.exec(lines[0] ?? '');
  const rest = codeMatch ? lines.slice(1) : lines;
  const line = rest.find((l) => !/^(Next:|Command exited|\[|---)/.test(l) && l.length > 2) ?? rest[0] ?? '';
  return { code: codeMatch ? `exit ${codeMatch[1]}` : null, line: line.slice(0, 160) };
}

interface FileGroup {
  paths: string[];
  added: number;
  removed: number;
}

function fileGroup(tools: ToolCallView[], name: 'write_to_file' | 'replace_in_file'): FileGroup | null {
  const paths: string[] = [];
  let added = 0;
  let removed = 0;
  for (const t of tools) {
    if (t.name !== name || t.isError || t.status === 'error' || isLive(t)) continue;
    const p = pathOf(t);
    if (!p) continue;
    if (!paths.includes(p)) paths.push(p);
    const s = statOf(t);
    added += s.added;
    removed += s.removed;
  }
  return paths.length > 0 ? { paths, added, removed } : null;
}

function baseName(p: string): string {
  return p.split(/[\\/]/).filter(Boolean).pop() ?? p;
}

function ExploreGroupInner({ members }: Props) {
  const tt = useT();
  const toolCalls = useChat((s) => s.toolCalls);
  const openRun = useInspect((s) => s.openRun);
  const tools = toolIdsOf(members)
    .map((id) => toolCalls[id])
    .filter((t): t is ToolCallView => Boolean(t));

  const hasThinking = members.some((m) => m.kind === 'thinking');
  if (tools.length === 0 && !hasThinking) return null;

  const live = tools.find(isLive);
  const settled = tools.filter((t) => !isLive(t));
  const livePhrase = live ? describeToolEvent(live, true) : '';
  const sentence =
    settled.length === 0 && live
      ? livePhrase
      : live
        ? `${summarizeRun(settled, tt)} — ${livePhrase.charAt(0).toLowerCase()}${livePhrase.slice(1)}`
        : summarizeRun(tools, tt);
  // The icon is the state: the live call's mark while one runs, the mark of
  // the work that dominates the stretch once it is done.
  const Icon = live ? (TOOL_ICONS[live.name] ?? FileText) : RUN_CLASS_ICON[dominantClass(tools)];

  const created = fileGroup(tools, 'write_to_file');
  const edited = fileGroup(tools, 'replace_in_file');
  const failures = tools.filter((t) => t.isError || t.status === 'error');
  const lastPlan = [...tools].reverse().find((t) => t.name === 'update_plan' && !t.isError && t.status !== 'error');

  const inspect = (selectId?: string): void => openRun(members, selectId);

  return (
    <div className="vlm-run">
      <button
        type="button"
        className={cn('vlm-run-line', live && 'is-live')}
        onClick={() => inspect()}
        title={tt('explore.inspect')}
        aria-label={tt('explore.ariaSteps', { title: sentence, count: tools.length })}
      >
        <Icon className="vlm-run-icon" strokeWidth={1.7} aria-hidden />
        <span className={cn('vlm-run-text', live && 'vlm-thinking-shimmer')}>{sentence}</span>
        <span className="vlm-run-open" aria-hidden>
          {tt('explore.inspectShort')}
          <ChevronRight className="vlm-run-open-chev" strokeWidth={2} />
        </span>
      </button>

      {lastPlan && (
        <div className="vlm-run-plan">
          <PlanChecklist input={lastPlan.finalInput} />
        </div>
      )}

      {created && <FilesRow icon={FilePlus2} label={tt('explore.created')} group={created} />}
      {edited && <FilesRow icon={Pencil} label={tt('explore.edited')} group={edited} />}

      {failures.slice(0, MAX_FAILURE_ROWS).map((t) => {
        const f = failureOf(t);
        return (
          <button key={t.id} type="button" className="vlm-run-mark vlm-run-mark--fail" onClick={() => inspect(t.id)} title={tt('explore.inspect')}>
            {t.name === 'execute_command' ? (
              <TerminalSquare className="vlm-run-mark-icon" strokeWidth={1.7} aria-hidden />
            ) : (
              <AlertCircle className="vlm-run-mark-icon" strokeWidth={1.7} aria-hidden />
            )}
            <span className="vlm-run-exit">{f?.code ?? tt('explore.rowFailed')}</span>
            {f?.line && <span className="vlm-run-excerpt">{f.line}</span>}
          </button>
        );
      })}
      {failures.length > MAX_FAILURE_ROWS && (
        <button type="button" className="vlm-run-mark vlm-run-mark--more" onClick={() => inspect()}>
          {tt('explore.moreFailures', { count: failures.length - MAX_FAILURE_ROWS })}
        </button>
      )}
    </div>
  );
}

/** "Created package.json, tsconfig.json  +35" — each name opens the file. */
function FilesRow({ icon: Icon, label, group }: { icon: typeof FileText; label: string; group: FileGroup }) {
  const tt = useT();
  const shown = group.paths.slice(0, 4);
  const more = group.paths.length - shown.length;
  return (
    <div className="vlm-run-mark">
      <Icon className="vlm-run-mark-icon" strokeWidth={1.7} aria-hidden />
      <span className="vlm-run-mark-text">
        {label}{' '}
        {shown.map((p, i) => (
          <span key={p}>
            {i > 0 && ', '}
            <button type="button" className="vlm-run-file" onClick={() => peekFile(p)} title={p}>
              {baseName(p)}
            </button>
          </span>
        ))}
        {more > 0 && ` ${tt(pluralKey('explore.moreFiles', more), { count: more })}`}
      </span>
      <span className="vlm-run-stat">
        {group.added > 0 && <span className="vlm-run-diffstat-add">+{group.added}</span>}
        {group.removed > 0 && <span className="vlm-run-diffstat-del">−{group.removed}</span>}
      </span>
    </div>
  );
}

export const ExploreGroup = memo(ExploreGroupInner);
