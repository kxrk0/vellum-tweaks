import { memo, useState, useCallback, useMemo, useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type CSSProperties } from 'react';
import {
  ChevronRight,
  Loader2,
  AlertCircle,
  FileText,
  FilePlus2,
  Pencil,
  Search,
  FolderTree,
  Folder,
  File as FileIcon,
  Terminal,
  TerminalSquare,
  HelpCircle,
  Flag,
  Wrench,
  RefreshCw,
  Copy,
  Check,
} from 'lucide-react';
import { cn } from '@/lib/cn';
import { useChat, type ToolCallView } from '@/stores/chat';
import { host } from '@/lib/host';
import { peekFile } from '@/lib/file-peek';
import { hasAnsi, parseAnsi } from '@/lib/ansi';
import { isExploreTool } from '@/lib/explore-tools';
import { autoExpandShell, autoExpandDiffs, SHELL_TOOLS, DIFF_TOOLS } from '@/lib/tool-view-prefs';
import { isPreviewablePath, previewHtml } from '@/lib/html-preview';
import { StreamingFilePreview } from './StreamingFilePreview';
import { parseDiffPreview, countDiff, type DiffLine } from './chat/diff-preview';
import { AskFollowupCard } from './AskFollowupCard';
import { GitDiffText } from './chat/GitDiffText';
import { AttemptCompletionCard } from './AttemptCompletionCard';
import { PlanCard } from './chat/PlanCard';
import type { VerifyStage, ToolDisplay } from '@shared/types';
import { t, useT, pluralKey } from '@/i18n';

// ── CountUp — animated integer that ticks 0 → value on first paint ────────────
// Used for the diff +/- stat so a change "lands" visibly. Respects reduced motion.
/**
 * @param instant skip the animation and track the value exactly. Set while a
 *   write is STREAMING: the counter is reporting real progress, and an eased
 *   climb of ~9ms per line restarts on every chunk, so the badge finished its
 *   run long after the model had — the number stopped meaning "written so far"
 *   and started meaning "animating toward a number from a while ago".
 */
function CountUp({ value, durationMs, instant }: { value: number; durationMs?: number; instant?: boolean }) {
  const [shown, setShown] = useState(value <= 0 ? value : 0);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  useEffect(() => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce || instant) { setShown(value); return; }
    const from = shownRef.current;
    if (from === value) return;
    // Climb from the currently-shown number (not always 0) so the badge
    // chases real streaming progress 1→N as lines arrive, and settles when
    // the write completes. Duration scales with the distance covered so a
    // 600-line write visibly counts longer than a 3-line tweak.
    const span = Math.abs(value - from);
    const dur = durationMs ?? Math.min(1600, Math.max(260, span * 9));
    let raf = 0;
    let start = 0;
    const tick = (t: number): void => {
      if (!start) start = t;
      const p = Math.min(1, (t - start) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      setShown(Math.round(from + (value - from) * eased));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, durationMs, instant]);
  return <>{shown}</>;
}

// ── verify-fix marker parsing ─────────────────────────────────────────────────
//
// The file-ops tools (write_to_file / replace_in_file / multi_edit_file) append
// this HTML comment to the tool result when post-write typecheck/lint finds
// failures. We parse it here, strip it from the displayed text, and render a
// "Fix these errors" button below the result.
//
// Marker format (must match autoVerifyAfterWrite in file-ops.ts):
//   <!--vlm:verify-fix\n{JSON}\n-->
// where JSON is: { path: string; failures: { stage: VerifyStage; errorCount?: number }[] }

interface VerifyFixData {
  path: string;
  failures: Array<{ stage: VerifyStage; errorCount: number | undefined }>;
}

function parseVerifyFixMarker(result: string): { display: string; fix: VerifyFixData | null } {
  const markerRe = /\n\n<!--vlm:verify-fix\n([\s\S]*?)\n-->/;
  const match = markerRe.exec(result);
  if (!match) return { display: result, fix: null };
  try {
    const fix = JSON.parse(match[1] ?? '') as VerifyFixData;
    if (!fix.path || !Array.isArray(fix.failures)) return { display: result, fix: null };
    const display = result.slice(0, match.index);
    return { display, fix };
  } catch {
    return { display: result, fix: null };
  }
}

function buildFixPrompt(fix: VerifyFixData): string {
  const lines = fix.failures.map((f) => {
    const count = f.errorCount != null ? ` (${f.errorCount} error${f.errorCount !== 1 ? 's' : ''})` : '';
    return `- ${f.stage}${count}`;
  });
  return (
    `The verify run after my last edit to \`${fix.path}\` reported failures:\n\n` +
    lines.join('\n') +
    `\n\nRead the file, run \`run_tsc\` to see specifics, then fix the errors.`
  );
}

// ── CopyResultButton ──────────────────────────────────────────────────────────
//
// Clipboard copy for tool result text. Renders a small button with a Copy icon
// that briefly swaps to a Check icon + "Copied" label on success, then reverts
// after 1.5 s. Errors are surfaced via the vlm:toast event bus. Placed in the
// same action row as "Send to terminal →" inside ToolResultPreview.

interface CopyResultButtonProps {
  text: string;
}

function CopyResultButton({ text }: CopyResultButtonProps) {
  const tt = useT();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleCopy = useCallback(async () => {
    if (copied) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      timerRef.current = setTimeout(() => setCopied(false), 1500);
      window.dispatchEvent(
        new CustomEvent('vlm:toast', { detail: { tone: 'success', message: t('card.copiedToast') } })
      );
    } catch {
      window.dispatchEvent(
        new CustomEvent('vlm:toast', { detail: { tone: 'error', message: t('card.copyFailed') } })
      );
    }
  }, [copied, text]);

  // Clear pending timer on unmount to avoid setState-after-unmount.
  useEffect(() => {
    return () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, []);

  return (
    <button
      type="button"
      onClick={() => { void handleCopy(); }}
      className={cn('vlm-tool-copy-btn', copied && 'vlm-tool-copy-btn--copied')}
      title={tt('card.copyTitle')}
      aria-label={tt('card.copyAria')}
    >
      {copied ? (
        <Check size={12} strokeWidth={2} className="vlm-check-in" />
      ) : (
        <Copy size={12} strokeWidth={2} />
      )}
      <span>{copied ? tt('common.copied') : tt('card.copy')}</span>
    </button>
  );
}

// ── ToolElapsed ───────────────────────────────────────────────────────────────
//
// Tiny ticking badge that shows elapsed time while a tool is in-flight.
// Appears only after the tool has been running for ≥ 1 second so fast tools
// never flash a "0s" badge. Formats as "Xs" under a minute, "Ym Zs" above.
// The component is self-contained: it reads wall-clock on mount and ticks
// via a 1 s interval. Clears the interval on unmount.
//
// `startedAt` should be `tool.createdAt` (ms epoch). When absent (history
// replay), the ref fallback records `Date.now()` at mount time so the timer
// still ticks correctly — it just starts from 0 rather than the real origin.

interface ToolElapsedProps {
  startedAt: number | undefined;
}

function ToolElapsed({ startedAt }: ToolElapsedProps) {
  const mountRef = useRef(Date.now());
  const origin = startedAt ?? mountRef.current;
  const [elapsed, setElapsed] = useState(() => Date.now() - origin);

  useEffect(() => {
    const id = setInterval(() => setElapsed(Date.now() - origin), 1000);
    return () => clearInterval(id);
  }, [origin]);

  if (elapsed < 1000) return null;

  const totalSecs = Math.floor(elapsed / 1000);
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  const label = mins > 0 ? `${mins}m ${secs}s` : `${totalSecs}s`;

  return <span className="vlm-tool-elapsed">{label}</span>;
}

// ── LiveOutputTail ────────────────────────────────────────────────────────────
//
// Streams a tool's stdout into a capped, auto-scrolling terminal pane while the
// tool is in flight (execute_command). Replaces the black-box spinner — the user
// watches the build / test run unfold instead of waiting blind for up to 10 min.
// Auto-scroll pins to the bottom only when the user is already near it, so
// scrolling up to read earlier output isn't yanked back down by new chunks.

interface LiveOutputTailProps {
  text: string;
}

function LiveOutputTail({ text }: LiveOutputTailProps) {
  const ref = useRef<HTMLPreElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    if (nearBottom) el.scrollTop = el.scrollHeight;
  }, [text]);
  return (
    <div className="vlm-tool-live">
      <pre ref={ref} className="vlm-tool-live-output" aria-label={t('card.liveOutputAria')}>
        {renderTerminalText(text)}
      </pre>
    </div>
  );
}

// ── AnsiText ──────────────────────────────────────────────────────────────────
//
// Renders terminal output with its ANSI SGR colours as styled spans (vitest
// green/red, tsc errors, npm warnings) instead of raw escape-code soup.
// Callers pre-check with hasAnsi() so plain output skips the parse entirely.

function AnsiText({ text }: { text: string }) {
  const spans = useMemo(() => parseAnsi(text), [text]);
  return (
    <>
      {spans.map((s, i) => {
        const style: CSSProperties = {};
        if (s.color) style.color = s.color;
        if (s.bold) style.fontWeight = 600;
        if (s.dim) style.opacity = 0.65;
        if (s.italic) style.fontStyle = 'italic';
        if (s.underline) style.textDecoration = 'underline';
        return Object.keys(style).length > 0 ? (
          <span key={i} style={style}>{s.text}</span>
        ) : (
          <span key={i}>{s.text}</span>
        );
      })}
    </>
  );
}

/** Terminal-ish text for a <pre> body — ANSI-styled when escapes are present. */
function renderTerminalText(text: string) {
  return hasAnsi(text) ? <AnsiText text={text} /> : text;
}

const TOOL_ICONS: Record<string, typeof FileText> = {
  read_file: FileText,
  write_to_file: FilePlus2,
  replace_in_file: Pencil,
  search_files: Search,
  list_files: FolderTree,
  execute_command: Terminal,
  open_terminal: TerminalSquare,
  ask_followup_question: HelpCircle,
  attempt_completion: Flag,
};

interface Props {
  toolId: string;
}

/**
 * Tool call as a Codex-style timeline event row. Flat, transparent,
 * no chrome — the row reads as "the agent did X" not "here's a JSON
 * transaction record". Status is implicit on success (the row simply
 * appears done); only error and in-flight loading get an indicator.
 *
 * Click anywhere on the header to disclose the input+result body,
 * which renders into a subtly indented column so the visual flow stays
 * top-to-bottom rather than nested-card-inside-bubble.
 */
/**
 * ExploreLineCard — the bodyless one-liner for a standalone explore-class
 * call. Icon + verb label + result meta ("12 matches") + spinner while live;
 * no chevron, no disclosure. A path-carrying call opens FilePeek on click.
 * Errors surface as an excerpt line below (there is no body to hide them in).
 */
function ExploreLineCard({ tool, live }: { tool: ToolCallView; live: boolean }) {
  const tt = useT();
  const Icon = TOOL_ICONS[tool.name] ?? FileText;
  const isError = tool.isError === true || tool.status === 'error';
  const label = describeToolEvent(tool, live);
  const path = typeof tool.finalInput?.['path'] === 'string' ? (tool.finalInput['path'] as string) : '';
  const clickable = !!path && !live;
  const meta =
    tool.display?.kind === 'search-results'
      ? tt(pluralKey('explore.matches', tool.display.total), { count: tool.display.total })
      : tool.display?.kind === 'file-tree'
        ? tt(tool.display.truncated ? 'explore.entriesMore' : 'explore.entries', {
            count: tool.display.entries.length,
          })
        : null;
  const errorExcerpt =
    isError && tool.result ? tool.result.split('\n')[0]!.slice(0, 160) : null;

  return (
    <div className="vlm-tool-event">
      <div
        className={cn('vlm-tool-event-header', clickable && 'vlm-loc-link')}
        {...(clickable
          ? {
              role: 'button',
              tabIndex: 0,
              title: tt('turn.previewFile', { path }),
              onClick: () => peekFile(path),
              onKeyDown: (e: ReactKeyboardEvent) => { if (e.key === 'Enter') peekFile(path); },
            }
          : {})}
      >
        <Icon className="vlm-tool-event-icon" strokeWidth={1.6} />
        <span className={cn('vlm-tool-event-label', live && 'vlm-thinking-shimmer')}>{label}</span>
        {meta && <span className="vlm-explore-row-meta">{meta}</span>}
        {live && (
          <>
            <Loader2 className="vlm-tool-event-spinner" strokeWidth={2} />
            <ToolElapsed startedAt={tool.createdAt} />
          </>
        )}
        {isError && !live && <AlertCircle className="vlm-tool-event-error" strokeWidth={2} />}
      </div>
      {errorExcerpt && <div className="vlm-explore-row-error">{errorExcerpt}</div>}
    </div>
  );
}

function ToolCallCardInner({ toolId }: Props) {
  const tt = useT();
  const tool = useChat((s) => s.toolCalls[toolId]);
  // Cards start collapsed — the header line ("Created x", "+154") is enough
  // at a glance; click the bar to disclose the diff / output. Two exceptions:
  // errors auto-expand on the transition into the error state, and the user
  // can opt shell output in via the auto-expand preference (opencode's
  // toolDefaultOpen register).
  const [open, setOpen] = useState<boolean>(
    () => !!tool && SHELL_TOOLS.has(tool.name) && autoExpandShell()
  );
  const toggleOpen = useCallback(() => setOpen((o) => !o), []);
  const isError = tool?.isError === true || tool?.status === 'error';
  useEffect(() => {
    if (isError) setOpen(true);
  }, [isError]);
  // Bumped when the in-progress "hold" (below) expires, to force a re-render.
  const [, bumpHold] = useState(0);

  // Parsed file-mutation diff (when this tool is a write/replace). Memoised
  // off `tool` so it only re-derives when a new chunk arrives.
  const fileDiff = useMemo(() => {
    if (!tool) return null;
    if (tool.name === 'write_to_file' || tool.name === 'replace_in_file') {
      return parseDiffPreview(
        tool.name,
        tool.finalInput as Record<string, unknown> | undefined,
        tool.partialJson
      );
    }
    if (tool.name === 'multi_edit_file') {
      const input = tool.finalInput;
      if (!input) return null;
      const filePath = typeof input['path'] === 'string' ? input['path'] : '';
      const edits = Array.isArray(input['edits'])
        ? (input['edits'] as Array<Record<string, unknown>>)
        : [];
      if (edits.length === 0) return null;
      const lines: DiffLine[] = [];
      edits.forEach((edit, idx) => {
        if (idx > 0) lines.push({ no: null, kind: 'sep', text: '' });
        const oldText = typeof edit['old'] === 'string' ? edit['old'] : '';
        const newText = typeof edit['new'] === 'string' ? edit['new'] : '';
        oldText.split('\n').forEach((text, i) => lines.push({ no: i + 1, kind: 'del', text }));
        newText.split('\n').forEach((text, i) => lines.push({ no: i + 1, kind: 'add', text }));
      });
      return { filePath, lines };
    }
    return null;
  }, [tool]);

  // Per-card diff expansion state — stays local, never lifted to the store.
  // Starts open when the user opted diffs in via the auto-expand preference.
  const [diffOpen, setDiffOpen] = useState<boolean>(
    () => !!tool && DIFF_TOOLS.has(tool.name) && autoExpandDiffs()
  );
  const toggleDiff = useCallback(() => setDiffOpen((o) => !o), []);

  // A streaming write reports itself through the header's live +/− counter,
  // which ticks up as the content arrives. The diff body used to pop open on
  // its own for the same reason — but a file being written is hundreds of
  // green lines unrolling over the conversation, and the counter says the same
  // thing in two characters. The body stays behind its toggle (or the
  // auto-expand preference, for users who want it every time).
  const isStreamingWrite =
    !!tool && DIFF_TOOLS.has(tool.name) && !!tool.partialJson && !tool.finalInput;

  // A file write often streams the whole tool call AND completes the write
  // inside a single React commit, so the "Creating x …" frame would never
  // paint — the card would jump straight to "Created x". Hold the in-progress
  // look (label + spinner) for a short beat after the card first appears.
  // Live cards carry `createdAt` (set at tool-use-start); history-replayed
  // cards don't, so they skip the hold entirely.
  const HOLD_MS = 1100;
  const isFileMutation = tool?.name === 'write_to_file' || tool?.name === 'replace_in_file';
  const isInFlight = !!tool && (tool.status === 'pending' || tool.status === 'running');
  const heldUntil =
    isFileMutation && tool?.status !== 'error' && tool?.createdAt != null
      ? tool.createdAt + HOLD_MS
      : 0;
  const live = isInFlight || (heldUntil > 0 && Date.now() < heldUntil);
  useEffect(() => {
    if (isInFlight || heldUntil === 0) return;
    const remaining = heldUntil - Date.now();
    if (remaining <= 0) return;
    const t = setTimeout(() => bumpHold((n) => n + 1), remaining);
    return () => clearTimeout(t);
  }, [isInFlight, heldUntil]);

  if (!tool) return null;

  // Specialised renders for tools whose output is interactive UI.
  if (tool.name === 'ask_followup_question') {
    return <AskFollowupCard tool={tool} />;
  }
  if (tool.name === 'attempt_completion') {
    return <AttemptCompletionCard tool={tool} />;
  }
  if (tool.name === 'update_plan') {
    return <PlanCard tool={tool} />;
  }
  // Explore-class calls render BODYLESS — a single line, no disclosure. The
  // output is agent-facing (it already read it); a human who wants the file
  // opens the peek overlay from the line instead. Consecutive runs of these
  // are grouped upstream into ExploreGroup; this is the standalone case.
  if (isExploreTool(tool.name)) {
    return <ExploreLineCard tool={tool} live={live} />;
  }

  const Icon = TOOL_ICONS[tool.name] ?? FileText;
  const label = describeToolEvent(tool, live, fileDiff?.filePath);
  const diffStat = fileDiff ? countDiff(fileDiff.lines) : null;
  // Error/warning counts for the header when the tool reported diagnostics
  // (run_tsc / run_eslint / get_diagnostics) — visible without disclosure.
  const diagStat =
    tool.display?.kind === 'diagnostics' && tool.display.rows.length > 0
      ? {
          errors: tool.display.rows.filter((r) => r.severity === 'error').length,
          warnings: tool.display.rows.filter((r) => r.severity === 'warning').length,
        }
      : null;
  // A body exists only when there's something worth disclosing — a result or
  // a file diff. Raw input JSON no longer counts: the label + arg chips carry
  // the inputs, so an input-only card stays a plain line. A clean edit
  // success is boring too ("wrote N lines"): the diffstat + Show diff toggle
  // already tell the story, so those cards drop the disclosure entirely and
  // keep it only for errors and verify-fix follow-ups (opencode's
  // single-toggle edit card).
  // One-line confirmations ("Deleted index.html.") say everything in the
  // header already — a disclosure that reveals the same sentence is noise.
  // Errors keep their body (the message matters there).
  const trivialConfirmSuccess =
    TRIVIAL_CONFIRM_TOOLS.has(tool.name) &&
    !isError &&
    tool.result !== undefined &&
    tool.result.length < 200;
  const boringEditSuccess =
    DIFF_TOOLS.has(tool.name) &&
    !isError &&
    tool.result !== undefined &&
    !tool.result.includes('<!--vlm:verify-fix');
  const hasBody = (tool.result !== undefined || !!fileDiff) && !boringEditSuccess && !trivialConfirmSuccess;
  // Generic / MCP calls get key=value chips in the header instead of a JSON
  // body dump — same register as opencode's GenericTool.
  const inputChips = KNOWN_VERB_TOOLS.has(tool.name) ? [] : genericInputChips(tool.finalInput);

  return (
    <div className="vlm-tool-event">
      <button
        type="button"
        onClick={() => { if (hasBody && !live) toggleOpen(); }}
        aria-label={tt(open ? 'card.collapseDetails' : 'card.expandDetails', { tool: tool.name })}
        aria-expanded={open}
        disabled={!hasBody || live}
        className="vlm-tool-event-header"
      >
        <Icon className="vlm-tool-event-icon" strokeWidth={1.6} />
        <span className="vlm-tool-event-label">{label}</span>
        {live && (
          <>
            <Loader2 className="vlm-tool-event-spinner" strokeWidth={2} />
            <ToolElapsed startedAt={tool.createdAt} />
          </>
        )}
        {isError && !live && (
          <AlertCircle className="vlm-tool-event-error" strokeWidth={2} />
        )}
        {diffStat && (diffStat.added > 0 || diffStat.removed > 0) && (
          <span
            className="vlm-tool-event-diffstat"
            aria-label={tt('card.diffstatAria', { added: diffStat.added, removed: diffStat.removed })}
          >
            {diffStat.added > 0 && (
              <span className="vlm-diff-stat-add">+<CountUp value={diffStat.added} instant={isStreamingWrite} /></span>
            )}
            {diffStat.removed > 0 && (
              <span className="vlm-diff-stat-del">-<CountUp value={diffStat.removed} instant={isStreamingWrite} /></span>
            )}
          </span>
        )}
        {diagStat && (
          <span
            className="vlm-tool-event-diffstat"
            aria-label={tt('card.diagAria', { errors: diagStat.errors, warnings: diagStat.warnings })}
          >
            {diagStat.errors > 0 && <span className="vlm-diff-stat-del">{tt('card.errShort', { count: diagStat.errors })}</span>}
            {diagStat.warnings > 0 && <span className="vlm-diag-stat-warn">{tt('card.warnShort', { count: diagStat.warnings })}</span>}
          </span>
        )}
        {inputChips.map((chip, i) => (
          <span key={i} className="vlm-explore-row-arg">{chip}</span>
        ))}
        {hasBody && !live && (
          <ChevronRight
            className={cn('vlm-tool-event-chev', open && 'is-open')}
            strokeWidth={2}
          />
        )}
      </button>

      {/* Live stdout while the command runs — disappears once the result
          lands (status flips, `live` false) and the collapsed body owns the
          full output. Only meaningful for streaming tools. */}
      {live && tool.liveOutput && tool.result === undefined && (
        <LiveOutputTail text={tool.liveOutput} />
      )}

      {hasBody && (
        <div
          className={cn('vlm-tool-event-collapse', open && 'is-open')}
          aria-hidden={!open}
        >
          <div className="vlm-tool-event-collapse-inner">
            <div className="vlm-tool-event-body">
          {/* File-mutation tools render a Monaco-flavoured line-by-line diff
             preview. Raw input JSON is never dumped — the header label + arg
             chips already carry the call's inputs. */}
          {fileDiff && (
            <StreamingFilePreview
              diff={fileDiff}
              streaming={!!tool.partialJson && !tool.finalInput}
            />
          )}
          {tool.result !== undefined && (
            <ToolResultPreview
              toolName={tool.name}
              result={tool.result}
              isError={tool.isError}
              finalInput={tool.finalInput as Record<string, unknown> | undefined}
              display={tool.display}
            />
          )}
          {(tool.name === 'execute_command' || tool.name === 'open_terminal') &&
            tool.result !== undefined &&
            typeof tool.finalInput?.['command'] === 'string' &&
            tool.finalInput['command'].length > 0 && (
              <ExecuteCommandRerunBlock command={tool.finalInput['command'] as string} />
            )}
            </div>
          </div>
        </div>
      )}

      {/* Inline diff expansion — only for completed file-mutation calls with
          usable diff content. Rendered outside the disclosure body so the
          toggle is always visible regardless of whether the user has opened
          the details panel. */}
      {/* Rendered during `live` too — that IS the live-writing view: the
          streamed partial input parses into growing add-lines, so the user
          watches the file being written instead of a spinner. */}
      {fileDiff && fileDiff.lines.length > 0 && (
        <InlineDiffBlock
          toolName={tool.name}
          lines={fileDiff.lines}
          filePath={fileDiff.filePath}
          open={diffOpen}
          onToggle={toggleDiff}
          streaming={isStreamingWrite}
          previewHtmlContent={
            tool.name === 'write_to_file' &&
            isPreviewablePath(fileDiff.filePath) &&
            typeof tool.finalInput?.['content'] === 'string'
              ? (tool.finalInput['content'] as string)
              : undefined
          }
        />
      )}
    </div>
  );
}

/**
 * ToolCallCard — memoized. The component already subscribes to its own slice
 * of toolCalls via Zustand selector, so a sibling tool's update won't trigger
 * its render. memo prevents the parent (AssistantMessage) re-rendering from
 * calling the function tree at all when the toolId prop hasn't changed.
 */
export const ToolCallCard = memo(ToolCallCardInner);

// ── InlineDiffBlock ───────────────────────────────────────────────────────────
//
// Expandable before/after diff for write_to_file, replace_in_file, and
// multi_edit_file. Renders below the tool event row, outside the main
// disclosure body. Toggle state is local (useState) — never lifted to the store.
//
// CSS classes for the consumer to style:
//   vlm-tool-diff-toggle      — the "Show diff" / "Hide diff" button
//   vlm-tool-diff-block       — the outer container (max-height + overflow-y: auto)
//   vlm-tool-diff-line-add    — addition line  (green tint bg, white text)
//   vlm-tool-diff-line-del    — deletion line  (red tint bg, white text)
//   vlm-tool-diff-line-context — context line  (no tint, dimmer text)
//   vlm-tool-diff-line-sep    — hunk separator (dimmer, centered ellipsis)

const WRITE_LINE_LIMIT = 200;

interface InlineDiffBlockProps {
  toolName: string;
  lines: readonly DiffLine[];
  filePath: string;
  open: boolean;
  onToggle: () => void;
  /** Full written markup when the file is previewable (.html/.svg). */
  previewHtmlContent?: string;
  /** True while the tool input is still streaming — follow the tail. */
  streaming?: boolean;
}

function InlineDiffBlock({ toolName: _toolName, lines, filePath, open, onToggle, previewHtmlContent, streaming }: InlineDiffBlockProps) {
  const tt = useT();
  const truncated = lines.length > WRITE_LINE_LIMIT;
  const visibleLines = truncated ? lines.slice(0, WRITE_LINE_LIMIT) : lines;
  const hiddenCount = lines.length - visibleLines.length;

  // While streaming, keep the newest written lines in view — the block is
  // height-capped with overflow, so without this the live tail scrolls out
  // of sight immediately.
  const blockRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!streaming || !open) return;
    const el = blockRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines.length, streaming, open]);

  return (
    <div className="vlm-tool-diff-wrapper">
      <div className="vlm-tool-diff-actions">
        <button
          type="button"
          onClick={onToggle}
          className="vlm-tool-diff-toggle"
          aria-expanded={open}
        >
          {open ? tt('card.hideDiff') : tt('card.showDiff')}
        </button>
        {previewHtmlContent !== undefined && (
          <button
            type="button"
            onClick={() => previewHtml(previewHtmlContent, filePath)}
            className="vlm-tool-diff-toggle"
            title={tt('peek.renderedPreview')}
          >
            {tt('card.preview')}
          </button>
        )}
      </div>
      {open && (
        <div ref={blockRef} className="vlm-tool-diff-block" aria-label={tt('card.fileDiffAria')}>
          <pre>
            {visibleLines.map((line, idx) => {
              if (line.kind === 'sep') {
                return (
                  <div key={idx} className="vlm-tool-diff-line-sep">
                    {'···'}
                  </div>
                );
              }
              const prefix = line.kind === 'add' ? '+ ' : line.kind === 'del' ? '- ' : '  ';
              const cls =
                line.kind === 'add'
                  ? 'vlm-tool-diff-line-add'
                  : line.kind === 'del'
                    ? 'vlm-tool-diff-line-del'
                    : 'vlm-tool-diff-line-context';
              return (
                <div key={idx} className={cls}>
                  {prefix}{line.text}
                </div>
              );
            })}
            {truncated && (
              <div className="vlm-tool-diff-line-context">
                {'  '}{tt(pluralKey('card.diffMore', hiddenCount), { count: hiddenCount })}
              </div>
            )}
          </pre>
        </div>
      )}
    </div>
  );
}

// Raw git diff text render lives in ./chat/GitDiffText — shared with the
// turn-level Review Changes overlay.
const DIFF_RESULT_TOOLS = new Set(['git_diff', 'git_show']);

// ── WebSearchResults ──────────────────────────────────────────────────────────
//
// Renders web_search output as a clickable result list (title → opens in the
// browser, host shown, snippet) instead of the numbered "1. title / url /
// snippet" plain-text dump. Parses the exact format web-tools.ts emits; falls
// back to raw text if the shape doesn't match (e.g. a "No results" message).

interface WebHit { title: string; url: string; snippet: string }

function parseWebSearch(text: string): WebHit[] | null {
  const blocks = text.split('\n\n');
  if (blocks.length < 2 || !/^Search results for/.test(blocks[0] ?? '')) return null;
  const hits: WebHit[] = [];
  for (const b of blocks.slice(1)) {
    const m = /^\d+\.\s+([\s\S]+?)\n\s+(https?:\/\/\S+)\n\s+([\s\S]*)$/.exec(b.trim());
    if (m) hits.push({ title: m[1]!.trim(), url: m[2]!.trim(), snippet: m[3]!.trim() });
  }
  return hits.length ? hits : null;
}

function WebSearchHitList({ hits }: { hits: WebHit[] }) {
  return (
    <div className="vlm-websearch-list">
      {hits.map((h, i) => (
        <button
          key={i}
          type="button"
          className="vlm-websearch-item"
          onClick={() => host.send({ type: 'open-external', url: h.url })}
          title={h.url}
        >
          <span className="vlm-websearch-title">{h.title}</span>
          <span className="vlm-websearch-url">{truncate(prettyHost(h.url), 60)}</span>
          {h.snippet && <span className="vlm-websearch-snippet">{h.snippet}</span>}
        </button>
      ))}
    </div>
  );
}

function WebSearchResults({ text }: { text: string }) {
  const hits = useMemo(() => parseWebSearch(text), [text]);
  if (!hits) {
    return <pre className={cn('vlm-tool-event-output')}>{text}</pre>;
  }
  return <WebSearchHitList hits={hits} />;
}

// ── DiagnosticsView ───────────────────────────────────────────────────────────
//
// Renders get_diagnostics output (`path:line:col  SEVERITY: message`) as a
// severity-coloured list — ERROR red, WARNING amber, INFO/HINT dim — instead of
// flat text, so the model's compiler/lint feedback reads at a glance. Raw
// fallback when the shape doesn't match.

type DiagSeverity = 'ERROR' | 'WARNING' | 'INFO' | 'HINT';
interface DiagRow { loc: string; severity: DiagSeverity; message: string }

function parseDiagnostics(text: string): DiagRow[] | null {
  const rows: DiagRow[] = [];
  for (const line of text.split('\n')) {
    const m = /^(.+?:\d+:\d+)\s{2}(ERROR|WARNING|INFO|HINT):\s(.+)$/.exec(line);
    if (m) rows.push({ loc: m[1]!, severity: m[2] as DiagSeverity, message: m[3]! });
  }
  return rows.length ? rows : null;
}

/** Split "path:line:col" into a peekFile target. Windows drive letters keep
 *  their colon, so parse from the RIGHT: the last two segments are line/col. */
function peekLoc(loc: string): void {
  const m = /^(.+):(\d+):(\d+)$/.exec(loc);
  if (m) peekFile(m[1]!, Number(m[2]));
  else peekFile(loc);
}

function DiagnosticsView({ text }: { text: string }) {
  const tt = useT();
  const rows = useMemo(() => parseDiagnostics(text), [text]);
  if (!rows) return <pre className="vlm-tool-event-output">{text}</pre>;
  return (
    <div className="vlm-diag-list">
      {rows.map((r, i) => (
        <div key={i} className="vlm-diag-row">
          <span className={`vlm-diag-sev vlm-diag-sev--${r.severity.toLowerCase()}`}>
            {r.severity}
          </span>
          <div className="vlm-diag-body">
            <span className="vlm-diag-msg">{r.message}</span>
            <span
              className="vlm-diag-loc vlm-loc-link"
              role="button"
              tabIndex={0}
              title={tt('card.previewFileLine')}
              onClick={() => peekLoc(r.loc)}
              onKeyDown={(e) => { if (e.key === 'Enter') peekLoc(r.loc); }}
            >
              {r.loc}
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}

// ── DiagnosticsList — structured variant ─────────────────────────────────────
//
// Renders a ToolDisplay 'diagnostics' payload (run_tsc / run_eslint /
// get_diagnostics). Same visual language as DiagnosticsView but sourced from
// structure: a summary strip with per-severity counts, the rule/TS code as a
// dim chip, and a fold past DIAG_MAX_ROWS. No text parsing involved.

const DIAG_MAX_ROWS = 60;

type DiagnosticsDisplay = Extract<ToolDisplay, { kind: 'diagnostics' }>;

function DiagnosticsList({ display }: { display: DiagnosticsDisplay }) {
  const tt = useT();
  const [expanded, setExpanded] = useState(false);
  const { rows, source, truncated } = display;
  const errors = rows.filter((r) => r.severity === 'error').length;
  const warnings = rows.filter((r) => r.severity === 'warning').length;
  const other = rows.length - errors - warnings;
  const folded = rows.length > DIAG_MAX_ROWS && !expanded;
  const shown = folded ? rows.slice(0, DIAG_MAX_ROWS) : rows;
  const hidden = rows.length - DIAG_MAX_ROWS;

  const parts: string[] = [];
  if (errors > 0) parts.push(tt(pluralKey('card.errors', errors), { count: errors }));
  if (warnings > 0) parts.push(tt(pluralKey('card.warnings', warnings), { count: warnings }));
  if (other > 0) parts.push(tt('card.other', { count: other }));

  return (
    <div className="vlm-diag-structured" aria-label={tt('card.diagnosticsAria')}>
      <div className="vlm-search-summary">
        {source} · {parts.join(' · ') || tt('card.noFindings')}
        {truncated ? ` · ${tt('card.listCapped')}` : ''}
      </div>
      <div className="vlm-diag-list">
        {shown.map((r, i) => (
          <div key={i} className="vlm-diag-row">
            <span className={`vlm-diag-sev vlm-diag-sev--${r.severity}`}>
              {r.severity.toUpperCase()}
            </span>
            <div className="vlm-diag-body">
              <span className="vlm-diag-msg">
                {r.message}
                {r.code && <span className="vlm-diag-code"> {r.code}</span>}
              </span>
              <span
                className="vlm-diag-loc vlm-loc-link"
                role="button"
                tabIndex={0}
                title={tt('card.previewFileLine')}
                onClick={() => peekFile(r.file, r.line)}
                onKeyDown={(e) => { if (e.key === 'Enter') peekFile(r.file, r.line); }}
              >
                {`${r.file}:${r.line}:${r.col}`}
              </span>
            </div>
          </div>
        ))}
      </div>
      {folded && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="vlm-search-more"
        >
          {tt(pluralKey('card.showMoreFindings', hidden), { count: hidden })}
        </button>
      )}
    </div>
  );
}

// ── GitLogView ────────────────────────────────────────────────────────────────
//
// Renders git_log's JSON array as a commit list — short hash chip, first line of
// the message, author + date — instead of a raw JSON dump. Raw fallback when the
// payload isn't the expected commit array.

interface GitCommit { abbrev: string; message: string; author: string; date: string }

function parseGitLog(text: string): GitCommit[] | null {
  try {
    const arr: unknown = JSON.parse(text);
    if (!Array.isArray(arr) || arr.length === 0) return null;
    const first = arr[0] as Record<string, unknown>;
    if (typeof first?.['abbrev'] !== 'string' || typeof first?.['message'] !== 'string') return null;
    return arr.map((c: Record<string, unknown>) => ({
      abbrev: String(c['abbrev'] ?? ''),
      message: String(c['message'] ?? ''),
      author: String(c['author'] ?? ''),
      date: String(c['date'] ?? ''),
    }));
  } catch {
    return null;
  }
}

function GitLogView({ text }: { text: string }) {
  const commits = useMemo(() => parseGitLog(text), [text]);
  if (!commits) return <pre className="vlm-tool-event-output">{text}</pre>;
  return (
    <div className="vlm-gitlog-list">
      {commits.map((c, i) => (
        <div key={i} className="vlm-gitlog-row">
          <span className="vlm-gitlog-hash">{c.abbrev}</span>
          <div className="vlm-gitlog-body">
            <span className="vlm-gitlog-msg">{c.message.split('\n')[0]}</span>
            <span className="vlm-gitlog-meta">
              {c.author}{c.date ? ` · ${c.date.slice(0, 10)}` : ''}
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}

// ── FileListingView ───────────────────────────────────────────────────────────
//
// Renders read_file output (`<padded line no>\t<content>` per line) as a proper
// two-column code listing — a muted, right-aligned line-number gutter beside the
// monospace source — instead of a flat <pre> where the padded numbers and tab
// blur into the code. The stale-read NOTE banner and the truncation trailer the
// tool emits are pulled out and shown as their own annotations. Long files fold
// at FILE_LISTING_MAX_LINES behind a one-click expand. Raw fallback (returns null
// → caller renders ToolResultBody) whenever a line doesn't fit the shape, so a
// future format change degrades gracefully rather than mis-rendering.

const FILE_LISTING_MAX_LINES = 60;

interface FileListing {
  note?: string;
  rows: { num: number; text: string }[];
  trailer?: string;
}

function parseFileListing(text: string): FileListing | null {
  let body = text;
  let note: string | undefined;
  let trailer: string | undefined;
  const noteMatch = /^(\[NOTE:[^\]]*\])\n\n/.exec(body);
  if (noteMatch) {
    note = noteMatch[1];
    body = body.slice(noteMatch[0].length);
  }
  const trailerMatch = /\n\n(\[truncated[^\]]*\])\s*$/.exec(body);
  if (trailerMatch) {
    trailer = trailerMatch[1];
    body = body.slice(0, trailerMatch.index);
  }
  const rows: { num: number; text: string }[] = [];
  for (const line of body.split('\n')) {
    const m = /^\s*(\d+)\t(.*)$/.exec(line);
    if (!m) return null;
    rows.push({ num: Number(m[1]), text: m[2]! });
  }
  return rows.length ? { note, rows, trailer } : null;
}

function FileListingView({ text }: { text: string }) {
  const tt = useT();
  const [expanded, setExpanded] = useState(false);
  const parsed = useMemo(() => parseFileListing(text), [text]);
  if (!parsed) return <ToolResultBody text={text} isError={false} />;
  const { note, rows, trailer } = parsed;
  const truncated = rows.length > FILE_LISTING_MAX_LINES && !expanded;
  const shown = truncated ? rows.slice(0, FILE_LISTING_MAX_LINES) : rows;
  const hidden = rows.length - FILE_LISTING_MAX_LINES;
  return (
    <div className="vlm-tool-codelist" aria-label={tt('card.fileContentsAria')}>
      {note && <div className="vlm-tool-codelist-note">{note}</div>}
      <div className="vlm-tool-codelist-body">
        {shown.map((r) => (
          <div key={r.num} className="vlm-tool-codeline">
            <span className="vlm-tool-codeline-num">{r.num}</span>
            <span className="vlm-tool-codeline-text">{r.text || ' '}</span>
          </div>
        ))}
      </div>
      {truncated && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="vlm-tool-codelist-more"
        >
          {tt(pluralKey('card.showMoreLines', hidden), { count: hidden })}
        </button>
      )}
      {trailer && <div className="vlm-tool-codelist-trailer">{trailer}</div>}
    </div>
  );
}

// ── SearchResultsView ─────────────────────────────────────────────────────────
//
// Renders search_files output (ripgrep-style `path:line: preview` per match) as a
// grouped result list — one header per file, then its matches as a muted
// line-number gutter beside the matched line — instead of a flat <pre> where the
// path repeats on every row and the line numbers blur into the code. A summary
// strip shows the match/file totals. Long result sets fold at SEARCH_MAX_ROWS
// behind a one-click expand. Raw fallback (null) when a line doesn't fit the
// shape — e.g. the "(no matches)" sentinel — so it degrades gracefully.

const SEARCH_MAX_ROWS = 60;

interface SearchGroup { file: string; matches: { line: number; preview: string }[] }

function parseSearchResults(text: string): SearchGroup[] | null {
  const groups: SearchGroup[] = [];
  let cur: SearchGroup | null = null;
  for (const raw of text.split('\n')) {
    const m = /^(.+?):(\d+):\s?(.*)$/.exec(raw);
    if (!m) return null;
    const file = m[1]!;
    if (!cur || cur.file !== file) {
      cur = { file, matches: [] };
      groups.push(cur);
    }
    cur.matches.push({ line: Number(m[2]), preview: m[3] ?? '' });
  }
  return groups.length ? groups : null;
}

function SearchResultsList({ groups, total }: { groups: SearchGroup[]; total: number }) {
  const tt = useT();
  const [expanded, setExpanded] = useState(false);
  let shownRows = 0;
  const visible: SearchGroup[] = [];
  for (const g of groups) {
    if (!expanded && shownRows >= SEARCH_MAX_ROWS) break;
    const room = expanded ? g.matches.length : SEARCH_MAX_ROWS - shownRows;
    const matches = expanded ? g.matches : g.matches.slice(0, room);
    if (matches.length === 0) break;
    visible.push({ file: g.file, matches });
    shownRows += matches.length;
  }
  const hidden = total - shownRows;

  return (
    <div className="vlm-search-list" aria-label={tt('card.searchResultsAria')}>
      <div className="vlm-search-summary">
        {tt('card.summaryJoin', {
          matches: tt(pluralKey('explore.matches', total), { count: total }),
          files: tt(pluralKey('turn.files', groups.length), { count: groups.length }),
        })}
      </div>
      {visible.map((g, gi) => (
        <div key={gi} className="vlm-search-group">
          <div
            className="vlm-search-file vlm-loc-link"
            role="button"
            tabIndex={0}
            title={tt('card.previewFile')}
            onClick={() => peekFile(g.file)}
            onKeyDown={(e) => { if (e.key === 'Enter') peekFile(g.file); }}
          >
            {g.file}
          </div>
          {g.matches.map((mt, mi) => (
            <div
              key={mi}
              className="vlm-search-row vlm-loc-link"
              role="button"
              tabIndex={0}
              title={tt('turn.previewFile', { path: `${g.file}:${mt.line}` })}
              onClick={() => peekFile(g.file, mt.line)}
              onKeyDown={(e) => { if (e.key === 'Enter') peekFile(g.file, mt.line); }}
            >
              <span className="vlm-search-ln">{mt.line}</span>
              <span className="vlm-search-text">{mt.preview || ' '}</span>
            </div>
          ))}
        </div>
      ))}
      {hidden > 0 && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="vlm-search-more"
        >
          {tt(pluralKey('card.showMoreMatches', hidden), { count: hidden })}
        </button>
      )}
    </div>
  );
}

function SearchResultsView({ text }: { text: string }) {
  const groups = useMemo(() => parseSearchResults(text), [text]);
  if (!groups) return <pre className="vlm-tool-event-output">{text}</pre>;
  const total = groups.reduce((s, g) => s + g.matches.length, 0);
  return <SearchResultsList groups={groups} total={total} />;
}

// ── FileTreeView ──────────────────────────────────────────────────────────────
//
// Renders list_files output (a flat list of workspace-relative paths, dirs marked
// with a trailing `/`) as an indented file tree — folders before files, each row
// an icon + name at its depth — instead of a flat <pre> of 200 repeated-prefix
// paths. Intermediate directories implied by a file path are synthesised so the
// hierarchy is complete even when only leaves were listed. Long trees fold at
// TREE_MAX_ROWS behind a one-click expand. Raw fallback (null) when nothing
// parses — e.g. the "(no files found)" sentinel.

const TREE_MAX_ROWS = 80;
const TREE_INDENT_PX = 14;

interface TreeNode {
  name: string;
  path: string;
  isDir: boolean;
  children: Map<string, TreeNode>;
}
interface FlatTreeRow { name: string; path: string; depth: number; isDir: boolean }

function buildTreeRows(rawLines: readonly string[]): FlatTreeRow[] | null {
  const root: TreeNode = { name: '', path: '', isDir: true, children: new Map() };
  let count = 0;
  for (const raw of rawLines) {
    const line = raw.trim();
    // Skip the tool's sentinels: "(no files found)", "(truncated at 200)".
    if (!line || line.startsWith('(')) continue;
    const isDir = line.endsWith('/');
    const parts = (isDir ? line.slice(0, -1) : line).split('/').filter(Boolean);
    if (parts.length === 0) continue;
    count++;
    let cur = root;
    let path = '';
    for (let i = 0; i < parts.length; i++) {
      const name = parts[i]!;
      path = path ? `${path}/${name}` : name;
      const leaf = i === parts.length - 1;
      let node = cur.children.get(name);
      if (!node) {
        node = { name, path, isDir: leaf ? isDir : true, children: new Map() };
        cur.children.set(name, node);
      } else if (!leaf) {
        node.isDir = true;
      }
      cur = node;
    }
  }
  if (count === 0) return null;

  const rows: FlatTreeRow[] = [];
  const walk = (node: TreeNode, depth: number): void => {
    const kids = [...node.children.values()].sort((a, b) =>
      a.isDir !== b.isDir ? (a.isDir ? -1 : 1) : a.name.localeCompare(b.name),
    );
    for (const k of kids) {
      rows.push({ name: k.name, path: k.path, depth, isDir: k.isDir });
      if (k.children.size) walk(k, depth + 1);
    }
  };
  walk(root, 0);
  return rows.length ? rows : null;
}

function parseFileTree(text: string): FlatTreeRow[] | null {
  return buildTreeRows(text.split('\n'));
}

function FileTreeList({ rows }: { rows: FlatTreeRow[] }) {
  const tt = useT();
  const [expanded, setExpanded] = useState(false);
  const dirCount = rows.filter((r) => r.isDir).length;
  const fileCount = rows.length - dirCount;
  const truncated = rows.length > TREE_MAX_ROWS && !expanded;
  const shown = truncated ? rows.slice(0, TREE_MAX_ROWS) : rows;
  const hidden = rows.length - TREE_MAX_ROWS;

  return (
    <div className="vlm-tree-list" aria-label={tt('card.fileTreeAria')}>
      <div className="vlm-tree-summary">
        {tt(pluralKey('turn.files', fileCount), { count: fileCount })}
        {dirCount > 0 ? ` · ${tt(pluralKey('card.folders', dirCount), { count: dirCount })}` : ''}
      </div>
      <div className="vlm-tree-body">
        {shown.map((r, i) => (
          <div
            key={i}
            className={cn('vlm-tree-row', !r.isDir && 'vlm-loc-link')}
            style={{ paddingLeft: r.depth * TREE_INDENT_PX + 8 }}
            {...(!r.isDir
              ? {
                  role: 'button',
                  tabIndex: 0,
                  title: tt('turn.previewFile', { path: r.path }),
                  onClick: () => peekFile(r.path),
                  onKeyDown: (e: ReactKeyboardEvent) => { if (e.key === 'Enter') peekFile(r.path); },
                }
              : {})}
          >
            {r.isDir ? (
              <Folder size={12} strokeWidth={1.75} className="vlm-tree-icon vlm-tree-icon--dir" />
            ) : (
              <FileIcon size={12} strokeWidth={1.75} className="vlm-tree-icon" />
            )}
            <span className={cn('vlm-tree-name', r.isDir && 'vlm-tree-name--dir')}>{r.name}</span>
          </div>
        ))}
      </div>
      {truncated && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="vlm-tree-more"
        >
          {tt(pluralKey('card.showMoreEntries', hidden), { count: hidden })}
        </button>
      )}
    </div>
  );
}

function FileTreeView({ text }: { text: string }) {
  const rows = useMemo(() => parseFileTree(text), [text]);
  if (!rows) return <pre className="vlm-tool-event-output">{text}</pre>;
  return <FileTreeList rows={rows} />;
}

// ── ToolResultPreview ─────────────────────────────────────────────────────────
//
// Renders the tool result text. When the result carries a vlm:verify-fix marker,
// the marker is stripped from the display and a "Fix these errors" button appears
// below the output. Clicking the button dispatches a pre-built prompt asking the
// agent to read the file, run run_tsc, and fix the errors; the button is hidden
// immediately after click to prevent double-dispatch.
//
// For tools listed in COLLAPSIBLE_TOOLS, long output (>50 lines) is folded:
// the first 20 lines + a clickable fold indicator + the last 20 lines are shown
// by default. Clicking the fold expands to the full text. The collapse state is
// local (useState) — never lifted to the store.

// Tools whose plain-text output should be auto-collapsed when long.
// Excluded: write_to_file, replace_in_file, multi_edit_file (StreamingFilePreview),
// ask_followup_question, attempt_completion (custom card), open_terminal (short ack).
// Tools whose success result is a one-line confirmation — no body, no
// chevron. (Errors still expand.)
export const TRIVIAL_CONFIRM_TOOLS = new Set([
  'delete_file',
  'delete_directory',
  'create_directory',
  'rename_file',
  'copy_file',
  'create_file',
  'show_file_to_user',
  'save_to_memory',
  'forget_memory',
  'current_time',
  'watch_file',
  // One-line confirmations — no disclosure on success.
  'abort_background_task',
  'abort_subagent',
  'browser_click',
  'browser_type',
  'browser_navigate',
  'browser_close',
  'open_in_browser',
  'format_file',
  'format_selection',
  'compact_now',
  'git_commit',
  'git_push',
  'git_pull',
  'git_fetch',
  'git_reset',
  'git_revert',
  'git_cherry_pick',
  'handoff',
  'merge_background_branch',
]);

export const COLLAPSIBLE_TOOLS = new Set([
  'execute_command',
  'read_file',
  'search_files',
  'list_files',
  'git_diff',
  'git_status',
  'git_log',
  'git_show',
  'git_blame',
  'web_search',
  'web_fetch_markdown',
  'fetch_url',
  'get_diagnostics',
  'semantic_search',
  'find_similar_code',
  'search_chat_history',
  'read_chat',
  'read_recent_logs',
  'list_recent_chats',
  'list_capabilities',
  'get_workspace_tree',
  'read_package_json',
  'count_matches',
  'run_npm_script',
  // Report-style output: raw text, folded past the cap.
  'analyze_project',
  'update_dna',
  'coverage_report',
  'mutation_test_file',
  'query_dependency_graph',
  'validate_against_rules',
  'export_session_audit',
  'get_context_breakdown',
  'compare_turns',
  'get_outline',
  'find_symbol',
  'find_references',
  'get_call_hierarchy',
  'get_type_hierarchy',
  'get_hover',
  'go_to_definition',
  'rename_symbol',
  'npm_search',
  'npm_install',
  'npm_uninstall',
  'gh_pr_list',
  'gh_pr_view',
  'gh_pr_diff',
  'gh_pr_review',
  'pr_split',
  'codemod_run',
  'apply_recipe',
  'list_memory',
  'read_memory',
  'list_background_tasks',
  'list_subagents',
  'browser_get_html',
  'post_url',
  'check_url_status',
  'get_file_metadata',
  'get_session_info',
  'git_branch',
  'git_stash',
  'git_remote',
  'git_tag',
  'run_tsc',
  'run_eslint',
]);

// Tools for which CopyResultButton is shown. Includes all COLLAPSIBLE_TOOLS
// plus the file-mutation tools (copy their result text, or finalInput.content
// for write_to_file when the final file content is available).
export const COPYABLE_TOOLS = new Set([
  'execute_command',
  'read_file',
  'search_files',
  'list_files',
  'git_diff',
  'git_status',
  'git_log',
  'git_show',
  'git_blame',
  'web_search',
  'web_fetch_markdown',
  'fetch_url',
  'get_diagnostics',
  'semantic_search',
  'find_similar_code',
  'search_chat_history',
  'read_chat',
  'read_recent_logs',
  'list_recent_chats',
  'list_capabilities',
  'get_workspace_tree',
  'read_package_json',
  'count_matches',
  'run_npm_script',
  'write_to_file',
  'replace_in_file',
  'multi_edit_file',
  'apply_unified_diff',
  'delete_lines',
  // generic / MCP tools also get copy when they have a non-empty result string
  // Report-style output stays copyable once folded.
  'analyze_project',
  'update_dna',
  'coverage_report',
  'mutation_test_file',
  'query_dependency_graph',
  'validate_against_rules',
  'export_session_audit',
  'get_context_breakdown',
  'compare_turns',
  'get_outline',
  'find_symbol',
  'find_references',
  'get_call_hierarchy',
  'get_type_hierarchy',
  'get_hover',
  'go_to_definition',
  'rename_symbol',
  'npm_search',
  'npm_install',
  'npm_uninstall',
  'gh_pr_list',
  'gh_pr_view',
  'gh_pr_diff',
  'gh_pr_review',
  'pr_split',
  'codemod_run',
  'apply_recipe',
  'list_memory',
  'read_memory',
  'list_background_tasks',
  'list_subagents',
  'browser_get_html',
  'post_url',
  'check_url_status',
  'get_file_metadata',
  'get_session_info',
  'git_branch',
  'git_stash',
  'git_remote',
  'git_tag',
  'run_tsc',
  'run_eslint',
]);

const FOLD_THRESHOLD = 50; // lines above this get folded
const FOLD_HEAD = 20;      // lines shown before the fold
const FOLD_TAIL = 20;      // lines shown after the fold

interface ToolResultBodyProps {
  text: string;
  isError: boolean | undefined;
}

/**
 * A tool call that came back with an error.
 *
 * This is the agent's normal trial and error — a shell command with the wrong
 * flag, a SEARCH block that missed — and it usually fixes itself on the very
 * next step. It used to render as a red bordered card with `role="alert"`,
 * which announced a routine retry to the user (and to a screen reader) as
 * though something had gone wrong with the app.
 *
 * Quiet now: a hairline rule and muted ink, in the same register as the tool
 * row above it. Nothing is hidden — the headline still names what happened and
 * the full output is one click away. The model gets the error either way; this
 * only decides how loudly the user hears about it.
 */
function ToolErrorBody({ text }: { text: string }) {
  const tt = useT();
  const [showRest, setShowRest] = useState(false);
  const lines = text.split(String.fromCharCode(10));
  const headline = (lines[0] ?? '').trim() || text.slice(0, 160);
  const rest = lines.slice(1).join(String.fromCharCode(10)).trim();
  return (
    <div className="vlm-tool-error-note">
      <div className="vlm-tool-error-head">
        <AlertCircle size={11} strokeWidth={1.75} aria-hidden className="shrink-0" />
        <span className="vlm-tool-error-headline">{headline}</span>
      </div>
      {rest && !showRest && (
        <button type="button" onClick={() => setShowRest(true)} className="vlm-tool-result-trigger">
          {tt('card.showFullOutput')}
        </button>
      )}
      {rest && showRest && (
        <pre className="vlm-tool-event-output">{renderTerminalText(rest)}</pre>
      )}
    </div>
  );
}

function ToolResultBody({ text, isError }: ToolResultBodyProps) {
  const tt = useT();
  const [expanded, setExpanded] = useState(false);

  const lines = useMemo(() => text.split('\n'), [text]);
  const shouldFold = lines.length > FOLD_THRESHOLD;

  // After every hook — a conditional return above useMemo would break the
  // rules of hooks when isError flips.
  if (isError) return <ToolErrorBody text={text} />;

  if (!shouldFold || expanded) {
    return (
      <>
        <pre className="vlm-tool-event-output">
          {renderTerminalText(text)}
        </pre>
        {shouldFold && expanded && (
          <button
            type="button"
            onClick={() => setExpanded(false)}
            className="vlm-tool-result-trigger"
          >
            {tt('common.collapse')}
          </button>
        )}
      </>
    );
  }

  const head = lines.slice(0, FOLD_HEAD).join('\n');
  const tail = lines.slice(lines.length - FOLD_TAIL).join('\n');
  const hidden = lines.length - FOLD_HEAD - FOLD_TAIL;

  return (
    <>
      <pre className="vlm-tool-event-output">
        {renderTerminalText(head)}
      </pre>
      <button
        type="button"
        onClick={() => setExpanded(true)}
        className="vlm-tool-result-fold"
        aria-label={tt('msg.showLinesAria', { count: hidden })}
      >
        <span className="vlm-tool-result-fold__count">{tt(pluralKey('msg.linesHidden', hidden), { count: hidden })}</span>
        <span className="vlm-tool-result-fold__action">{tt('card.showFullOutput')}</span>
      </button>
      <pre className="vlm-tool-event-output">
        {renderTerminalText(tail)}
      </pre>
    </>
  );
}

interface ToolResultPreviewProps {
  toolName: string;
  result: string;
  isError: boolean | undefined;
  /** finalInput from the ToolCallView — used to source write_to_file file content for copy. */
  finalInput?: Record<string, unknown>;
  /** Structured render payload from the tool — preferred over text parsing. */
  display?: ToolDisplay;
}

function ToolResultPreview({ toolName, result, isError, finalInput, display }: ToolResultPreviewProps) {
  const tt = useT();
  const [fixSent, setFixSent] = useState(false);
  const [retrySent, setRetrySent] = useState(false);
  const { display: displayText, fix } = useMemo(() => parseVerifyFixMarker(result), [result]);

  const handleFix = useCallback(() => {
    if (!fix || fixSent) return;
    setFixSent(true);
    host.send({ type: 'send-message', text: buildFixPrompt(fix) });
  }, [fix, fixSent]);

  // Generic "retry the failed tool" — sends a brief instruction back to the
  // agent. Hidden when the tool has its own affordance (execute_command has
  // a Rerun block, verify-fix tools have the Fix button), or when no error.
  const showRetry =
    isError &&
    !fix &&
    !retrySent &&
    toolName !== 'execute_command' &&
    toolName !== 'ask_followup_question' &&
    toolName !== 'attempt_completion';

  const handleRetry = useCallback(() => {
    if (retrySent) return;
    setRetrySent(true);
    const truncatedErr = displayText.split(/\r?\n/).slice(0, 4).join('\n').slice(0, 280);
    host.send({
      type: 'send-message',
      text:
        `The previous \`${toolName}\` call failed:\n\n\`\`\`\n${truncatedErr}\n\`\`\`\n\n` +
        `Diagnose the cause and retry (or call \`ask_followup_question\` if you need information you don't have).`,
    });
  }, [retrySent, toolName, displayText]);

  const useCollapse = COLLAPSIBLE_TOOLS.has(toolName);

  // Structured render — when the tool attached a ToolDisplay payload, build
  // the rich view from it directly and skip text parsing entirely. Falls
  // through to the text-parsing chain when absent (history replay, old tools).
  const treeRows = useMemo(
    () => (display?.kind === 'file-tree' ? buildTreeRows(display.entries) : null),
    [display]
  );
  const structured = useMemo(() => {
    if (!display || isError) return null;
    switch (display.kind) {
      case 'diagnostics':
        return <DiagnosticsList display={display} />;
      case 'search-results':
        return <SearchResultsList groups={display.groups} total={display.total} />;
      case 'file-tree':
        return treeRows ? <FileTreeList rows={treeRows} /> : null;
      case 'web-search':
        return <WebSearchHitList hits={display.hits} />;
      case 'image':
        // Seeing-agent screenshot — the same frame the model received.
        return (
          <figure className="mt-2">
            <img
              src={`data:${display.mediaType};base64,${display.base64}`}
              alt={display.caption ?? 'screenshot'}
              className="max-h-72 w-auto max-w-full rounded-lg border border-[var(--border-faint)]"
            />
            {display.caption && (
              <figcaption className="mt-1 truncate font-mono text-[10.5px] text-text-muted">
                {display.caption}
              </figcaption>
            )}
          </figure>
        );
      default:
        return null;
    }
  }, [display, isError, treeRows]);

  // Determine copy text:
  // - write_to_file: prefer the final file content from finalInput.content
  // - all others: use the display text (verify-fix marker already stripped)
  // - suppress copy entirely when result is empty or non-string (edge guard)
  const copyText = useMemo((): string | null => {
    if (!displayText.trim()) return null;
    if (toolName === 'write_to_file' && typeof finalInput?.['content'] === 'string') {
      const content = finalInput['content'] as string;
      return content.trim() ? content : displayText;
    }
    return displayText;
  }, [toolName, displayText, finalInput]);

  // Show copy button for COPYABLE_TOOLS, or any unknown tool that produced a
  // non-empty result (generic MCP tools, run_tsc, etc.)
  const showCopy = copyText !== null && (COPYABLE_TOOLS.has(toolName) || !COLLAPSIBLE_TOOLS.has(toolName));

  return (
    <div className="vlm-tool-event-result group">
      <div className="vlm-tool-event-result-actions">
        {showCopy && <CopyResultButton text={copyText!} />}
      </div>
      {structured ? (
        structured
      ) : DIFF_RESULT_TOOLS.has(toolName) && !isError && displayText.trim() ? (
        <GitDiffText text={displayText} />
      ) : toolName === 'web_search' && !isError && displayText.trim() ? (
        <WebSearchResults text={displayText} />
      ) : toolName === 'get_diagnostics' && !isError && displayText.trim() ? (
        <DiagnosticsView text={displayText} />
      ) : toolName === 'git_log' && !isError && displayText.trim() ? (
        <GitLogView text={displayText} />
      ) : toolName === 'read_file' && !isError && displayText.trim() ? (
        <FileListingView text={displayText} />
      ) : toolName === 'search_files' && !isError && displayText.trim() ? (
        <SearchResultsView text={displayText} />
      ) : toolName === 'list_files' && !isError && displayText.trim() ? (
        <FileTreeView text={displayText} />
      ) : useCollapse ? (
        <ToolResultBody text={displayText} isError={isError} />
      ) : (
        <pre className="vlm-tool-event-output">
          {renderTerminalText(displayText)}
        </pre>
      )}
      {fix && !fixSent && (
        <button
          type="button"
          onClick={handleFix}
          className="vlm-verify-fix-btn"
          aria-label={tt('card.fixAria', { path: fix.path })}
        >
          <Wrench size={12} strokeWidth={2} />
          <span>
            {tt('card.fixErrors', {
              list: fix.failures.map((f) => {
                const count = f.errorCount != null ? ` ${f.errorCount}` : '';
                return `${f.stage}${count}`;
              }).join(' · '),
            })}
          </span>
          <span className="vlm-verify-fix-path">{fix.path}</span>
        </button>
      )}
      {showRetry && (
        <button
          type="button"
          onClick={handleRetry}
          className="vlm-tool-result-trigger self-start"
          aria-label={tt('card.retryToolAria', { tool: toolName })}
          title={tt('card.retryToolTitle', { tool: toolName })}
        >
          <RefreshCw size={11} />
          {tt('card.retryTool')}
        </button>
      )}
    </div>
  );
}

// ── ExecuteCommandRerunBlock ──────────────────────────────────────────────────
//
// Appended below the original execute_command result. Shows a "Run again"
// button that replays the exact command via window.api.terminal.run() in a
// fresh session (no sessionId → ephemeral). Each successful re-run appends a
// new output block below the previous ones — runs accumulate rather than
// replace, so the user can see progression across attempts.
//
// CSS classes (all styled in globals.css — DO NOT add inline styles here):
//   vlm-tool-rerun-btn          — the RefreshCw icon button
//   vlm-tool-rerun-output       — outer wrapper for each re-run result
//   vlm-tool-rerun-output-header — small "Re-run output (exit N)" label
//   vlm-tool-rerun-output-body  — <pre> monospace output text

interface RerunResult {
  output: string;
  code: number | null;
}

interface ExecuteCommandRerunBlockProps {
  command: string;
}

function ExecuteCommandRerunBlock({ command }: ExecuteCommandRerunBlockProps) {
  const tt = useT();
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<RerunResult[]>([]);

  const handleRerun = useCallback(async () => {
    if (running) return;
    setRunning(true);
    try {
      const res = await window.api.terminal.run(command);
      setResults((prev) => [...prev, { output: res.output, code: res.code }]);
      const label = truncate(t('card.reranToast', { command }), 60);
      window.dispatchEvent(
        new CustomEvent('vlm:toast', { detail: { tone: 'info', message: label } })
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      window.dispatchEvent(
        new CustomEvent('vlm:toast', { detail: { tone: 'error', message: t('card.rerunFailed', { message: msg }) } })
      );
    } finally {
      setRunning(false);
    }
  }, [command, running]);

  return (
    <div className="vlm-tool-rerun-root">
      <button
        type="button"
        onClick={() => { void handleRerun(); }}
        disabled={running}
        className="vlm-tool-rerun-btn"
        title={tt('card.rerunTitle', { command })}
        aria-label={tt('card.runAgainAria')}
      >
        {running ? (
          <Loader2 size={12} strokeWidth={2} className="vlm-tool-rerun-btn-spinner" />
        ) : (
          <RefreshCw size={12} strokeWidth={2} />
        )}
        <span>{tt('card.runAgain')}</span>
      </button>
      {results.map((r, idx) => (
        <div key={idx} className="vlm-tool-rerun-output">
          <div className="vlm-tool-rerun-output-header">
            {tt('card.rerunHeader', { code: r.code ?? '?' })}
          </div>
          <pre className="vlm-tool-rerun-output-body">{r.output ? renderTerminalText(r.output) : tt('card.noOutput')}</pre>
        </div>
      ))}
    </div>
  );
}

/**
 * Tools describeToolEvent knows by name — these get a verb-led label that
 * already carries the salient input, so no arg chips are added. Anything
 * else (MCP, plugin, future tools) is "generic" and gets key=value chips.
 */
const KNOWN_VERB_TOOLS: ReadonlySet<string> = new Set([
  'read_file', 'write_to_file', 'replace_in_file', 'multi_edit_file',
  'apply_unified_diff', 'delete_lines', 'search_files', 'list_files',
  'execute_command', 'open_terminal', 'git_status', 'git_diff', 'git_log',
  'git_commit', 'git_blame', 'web_search', 'fetch_url', 'web_fetch_markdown',
  'check_url_status', 'find_symbol', 'go_to_definition', 'find_references',
  'get_outline', 'semantic_search', 'find_similar_code', 'run_tsc',
  'run_eslint', 'get_diagnostics', 'new_task', 'save_to_memory',
]);

/** key=value chips for a generic tool's header — first 3 primitive inputs,
 *  minus the keys the label heuristics already surface. */
function genericInputChips(input: Record<string, unknown> | undefined): string[] {
  if (!input) return [];
  const skip = new Set(['path', 'command', 'pattern', 'query', 'url', 'symbol', 'name']);
  return Object.entries(input)
    .filter(([key]) => !skip.has(key))
    .flatMap(([key, value]) => {
      if (typeof value === 'string' && value.length > 0 && value.length <= 40) return [`${key}=${value}`];
      if (typeof value === 'number' || typeof value === 'boolean') return [`${key}=${value}`];
      return [];
    })
    .slice(0, 3);
}

/**
 * Verb-led, human-readable description of a tool call. The model
 * triggers `read_file({path:"src/foo.ts"})` and the user reads
 * "Read src/foo.ts" — no JSON, no `read_file` literal, no path-arg
 * gymnastics. Falls back to the bare tool name when input shape is
 * unfamiliar (e.g. an MCP tool we don't know about).
 */
export function describeToolEvent(tool: ToolCallView, live: boolean, pathOverride?: string): string {
  const input = tool.finalInput ?? {};
  // For file mutations the caller passes the path parsed from the (possibly
  // still-streaming) input, so "Creating <path>" shows the real path the
  // moment it arrives — not "Creating file" until the call finishes.
  const path = pathOverride || (typeof input.path === 'string' ? input.path : '');
  const cmd = typeof input.command === 'string' ? input.command : '';
  const pattern = typeof input.pattern === 'string' ? input.pattern : '';
  const query = typeof input.query === 'string' ? input.query : '';
  const url = typeof input.url === 'string' ? input.url : '';
  const symbol =
    typeof input.symbol === 'string'
      ? input.symbol
      : typeof input.name === 'string'
        ? input.name
        : '';
  // `live` true → present tense ("Creating x", "Editing x", "Running …") so
  // the spinner reads as an in-progress action; false → past tense. Labels
  // resolve through the i18n dictionary (non-reactive t() — every consumer
  // component subscribes via useT(), so a locale switch re-renders them).
  const tense = live ? 'live' : 'done';
  const verb = (base: string, vars?: Record<string, string | number>): string =>
    t(`${base}.${tense}` as Parameters<typeof t>[0], vars);
  switch (tool.name) {
    case 'read_file':
      return verb('tool.read', { target: path ? shortenPath(path) : t('tool.target.file') });
    case 'write_to_file':
      return verb('tool.create', { target: path ? shortenPath(path) : t('tool.target.file') });
    case 'replace_in_file':
    case 'multi_edit_file':
      return verb('tool.edit', { target: path ? shortenPath(path) : t('tool.target.file') });
    case 'search_files':
      return pattern
        ? verb('tool.searchFor', { q: truncate(pattern, 36) })
        : verb('tool.searchFiles');
    case 'list_files':
      return verb('tool.list', { target: path ? shortenPath(path) : t('tool.target.files') });
    case 'execute_command':
    case 'open_terminal':
      return verb('tool.run', { target: cmd ? truncate(cmd, 60) : t('tool.target.command') });
    case 'apply_unified_diff':
    case 'delete_lines':
      return verb('tool.patch', { target: path ? shortenPath(path) : t('tool.target.file') });
    case 'git_status':
      return verb('tool.gitStatus');
    case 'git_diff':
      return verb('tool.gitDiff');
    case 'git_log':
      return verb('tool.gitLog');
    case 'git_commit':
      return verb('tool.gitCommit');
    case 'git_blame':
      return path ? verb('tool.blame', { target: shortenPath(path) }) : verb('tool.blameNo');
    case 'web_search':
      return query
        ? verb('tool.webSearchFor', { q: truncate(query, 36) })
        : verb('tool.webSearch');
    case 'fetch_url':
    case 'web_fetch_markdown':
    case 'check_url_status':
      return verb('tool.fetch', {
        target: url ? truncate(prettyHost(url), 40) : t('tool.target.page'),
      });
    case 'find_symbol':
      return symbol ? verb('tool.findSymbol', { q: truncate(symbol, 36) }) : verb('tool.findSymbolNo');
    case 'go_to_definition':
      return verb('tool.goToDef');
    case 'find_references':
      return verb('tool.findRefs');
    case 'get_outline':
      return path ? verb('tool.outline', { target: shortenPath(path) }) : verb('tool.outlineNo');
    case 'semantic_search':
    case 'find_similar_code':
      return query
        ? verb('tool.codeSearchFor', { q: truncate(query, 36) })
        : verb('tool.codeSearch');
    case 'run_tsc':
      return verb('tool.tsc');
    case 'run_eslint':
      return verb('tool.lint');
    case 'get_diagnostics':
      return verb('tool.diag');
    case 'new_task':
      return verb('tool.subagent');
    case 'save_to_memory':
      return verb('tool.memorySave');
    default: {
      // Generic tool — show its name in mono so MCP / debug tools still
      // read clearly without inventing a verb we don't have data for.
      const arg = path || cmd || pattern;
      return arg ? `${tool.name} ${truncate(arg, 40)}` : tool.name;
    }
  }
}

function shortenPath(p: string): string {
  // Strip leading ./ for a tighter look. Keep absolute paths as-is so
  // the user can spot escapes outside the workspace at a glance.
  return p.replace(/^\.\//, '');
}

function truncate(s: string, max: number): string {
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

/** Host + path tail of a URL for a compact "Fetched example.com/docs" label.
 *  Falls back to the raw string when it isn't a parseable URL. */
function prettyHost(u: string): string {
  try {
    const { host, pathname } = new URL(u);
    const tail = pathname && pathname !== '/' ? pathname : '';
    return host.replace(/^www\./, '') + tail;
  } catch {
    return u.replace(/^https?:\/\//, '');
  }
}
