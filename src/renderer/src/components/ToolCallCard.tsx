import { memo, useState, useCallback, useMemo, useEffect, useRef } from 'react';
import {
  ChevronRight,
  Loader2,
  AlertCircle,
  FileText,
  FilePlus2,
  Pencil,
  Search,
  FolderTree,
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
import { useTerminal } from '@/stores/terminal';
import { useLayout } from '@/stores/layout';
import { useEditor } from '@/stores/editor';
import { host } from '@/lib/host';
import { StreamingFilePreview } from './StreamingFilePreview';
import { parseDiffPreview, countDiff, type DiffLine } from './chat/diff-preview';
import { AskFollowupCard } from './AskFollowupCard';
import { AttemptCompletionCard } from './AttemptCompletionCard';
import type { VerifyStage } from '@shared/types';

// ── CountUp — animated integer that ticks 0 → value on first paint ────────────
// Used for the diff +/- stat so a change "lands" visibly. Respects reduced motion.
function CountUp({ value, durationMs }: { value: number; durationMs?: number }) {
  const [shown, setShown] = useState(value <= 0 ? value : 0);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  useEffect(() => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce) { setShown(value); return; }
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
  }, [value, durationMs]);
  return <>{shown}</>;
}

// ── Open a side-by-side HEAD-vs-working diff (Cursor-style red/green) ──────────
// Falls back to a plain file open when there's no git baseline difference (the
// DiffEditor would otherwise render two identical panes, which reads as "nothing
// happened"). Monaco's DiffEditor auto-scrolls to the first change, so the view
// lands on the written region without an explicit goto.
async function openDiffInEditor(filePath: string, line: number | null): Promise<void> {
  if (!filePath) return;
  useLayout.getState().setEditorOpen(true);
  try {
    const [head, file] = await Promise.all([
      window.api.git.getFileAtHead(filePath).catch(() => ''),
      window.api.editor.openFile(filePath)
    ]);
    if (head === file.content) {
      // No tracked change vs HEAD (e.g. already committed, or non-git workspace):
      // open the file directly and jump to the written line instead.
      useEditor.getState().openTab(file);
      if (line && line > 0) {
        setTimeout(() => {
          window.dispatchEvent(new CustomEvent('vlm:goto-line', { detail: { line } }));
        }, 120);
      }
      return;
    }
    useEditor.getState().openLiveDiffTab({
      path: filePath,
      original: head,
      modified: file.content,
      language: file.language
    });
  } catch {
    // File no longer readable (deleted/renamed after the write) — no-op.
  }
}

/** First line number that was added/removed in a parsed diff, for goto-line. */
function firstChangedLine(lines: readonly DiffLine[]): number | null {
  for (const l of lines) {
    if ((l.kind === 'add' || l.kind === 'del') && typeof l.no === 'number') return l.no;
  }
  return null;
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
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleCopy = useCallback(async () => {
    if (copied) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      timerRef.current = setTimeout(() => setCopied(false), 1500);
      window.dispatchEvent(
        new CustomEvent('vlm:toast', { detail: { tone: 'success', message: 'Copied tool result' } })
      );
    } catch {
      window.dispatchEvent(
        new CustomEvent('vlm:toast', { detail: { tone: 'error', message: 'Copy failed' } })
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
      title="Copy result to clipboard"
      aria-label="Copy tool result"
    >
      {copied ? (
        <Check size={12} strokeWidth={2} className="vlm-check-in" />
      ) : (
        <Copy size={12} strokeWidth={2} />
      )}
      <span>{copied ? 'Copied' : 'Copy'}</span>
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
function ToolCallCardInner({ toolId }: Props) {
  const tool = useChat((s) => s.toolCalls[toolId]);
  const activeTerminalId = useTerminal((s) => s.activeId);
  const livePreview = useLayout((s) => s.livePreview);
  // Fires once per card so the completion retarget can't re-trigger on re-render.
  const autoPreviewedRef = useRef(false);
  // HEAD blob cached per file so streaming frames don't re-fetch every chunk.
  const liveHeadRef = useRef<{ path: string; head: string } | null>(null);
  // Throttle stamp + last-pushed length for streaming diff pushes (Monaco
  // diff recompute is not free — skip redundant and oversized frames).
  const lastPushRef = useRef(0);
  const lastLenRef = useRef(-1);
  // All tool cards start collapsed — the header line ("Created x", "+154")
  // is enough at a glance; click the bar to disclose the diff / output.
  // Exception: errors auto-expand on the transition into the error state so
  // the user reads the failure inline without one extra click. Toggling
  // re-collapses fine — the effect only fires when isError flips to true.
  const [open, setOpen] = useState(false);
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
  const [diffOpen, setDiffOpen] = useState(false);
  const toggleDiff = useCallback(() => setDiffOpen((o) => !o), []);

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

  // Live Preview: when the composer toggle is on, the single live diff tab
  // mirrors the file being written — live AS it streams (Cursor-style), then a
  // disk-accurate pass on completion. `createdAt != null` admits only writes
  // made this session (history-replayed cards lack it, so reopening a chat
  // never auto-jumps the editor).
  useEffect(() => {
    if (!livePreview) return;
    if (tool?.createdAt == null) return;
    if (tool?.status === 'error') return;
    const fp = fileDiff?.filePath;
    if (!fp) return;

    // Streaming frames — full-content writes reconstruct cleanly from the parsed
    // add-lines; replace/multi-edit can't be rebuilt mid-stream, so they wait
    // for the completion pass below.
    if (isInFlight) {
      if (tool?.name !== 'write_to_file') return;
      const now = Date.now();
      if (now - lastPushRef.current < 70) return;
      const modified = fileDiff.lines.map((l) => l.text).join('\n');
      // Skip frames with no growth, and very large files (Monaco diff over a
      // 120KB document every frame stutters) — completion still renders them.
      if (modified.length === lastLenRef.current) return;
      if (modified.length > 120_000) return;
      lastPushRef.current = now;
      lastLenRef.current = modified.length;
      if (liveHeadRef.current?.path !== fp) {
        liveHeadRef.current = { path: fp, head: '' };
        useLayout.getState().setEditorOpen(true);
        void window.api.git.getFileAtHead(fp)
          .then((h) => { if (liveHeadRef.current?.path === fp) liveHeadRef.current.head = h; })
          .catch(() => {});
      }
      useEditor.getState().openLiveDiffTab({
        path: fp,
        original: liveHeadRef.current?.head ?? '',
        modified,
        language: ''
      });
      return;
    }

    // Completion — disk-accurate diff (handles replace_in_file too), once.
    if (autoPreviewedRef.current) return;
    autoPreviewedRef.current = true;
    void openDiffInEditor(fp, firstChangedLine(fileDiff.lines));
  }, [livePreview, isInFlight, fileDiff, tool?.createdAt, tool?.status, tool?.name]);

  const handleSendToTerminal = useCallback(
    (result: string) => {
      if (!activeTerminalId) return;
      void window.api.terminal.write(activeTerminalId, result + '\n');
    },
    [activeTerminalId]
  );

  if (!tool) return null;

  // Specialised renders for tools whose output is interactive UI.
  if (tool.name === 'ask_followup_question') {
    return <AskFollowupCard tool={tool} />;
  }
  if (tool.name === 'attempt_completion') {
    return <AttemptCompletionCard tool={tool} />;
  }

  const Icon = TOOL_ICONS[tool.name] ?? FileText;
  const label = describeToolEvent(tool, live, fileDiff?.filePath);
  const diffStat = fileDiff ? countDiff(fileDiff.lines) : null;
  // Only show the disclosure chevron when there's a body worth opening.
  const hasBody =
    tool.result !== undefined ||
    !!tool.finalInput ||
    !!tool.partialJson;

  return (
    <div className="vlm-tool-event">
      <button
        type="button"
        onClick={() => { if (hasBody) toggleOpen(); }}
        aria-label={`${open ? 'Collapse' : 'Expand'} ${tool.name} details`}
        aria-expanded={open}
        disabled={!hasBody}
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
            aria-label={`${diffStat.added} added, ${diffStat.removed} removed`}
          >
            {diffStat.added > 0 && <span className="vlm-diff-stat-add">+<CountUp value={diffStat.added} /></span>}
            {diffStat.removed > 0 && <span className="vlm-diff-stat-del">-<CountUp value={diffStat.removed} /></span>}
          </span>
        )}
        {hasBody && (
          <ChevronRight
            className={cn('vlm-tool-event-chev', open && 'is-open')}
            strokeWidth={2}
          />
        )}
      </button>

      {hasBody && (
        <div
          className={cn('vlm-tool-event-collapse', open && 'is-open')}
          aria-hidden={!open}
        >
          <div className="vlm-tool-event-collapse-inner">
            <div className="vlm-tool-event-body">
          {/* File-mutation tools render a Monaco-flavoured line-by-line diff
             preview instead of the raw JSON dump. */}
          {fileDiff ? (
            <StreamingFilePreview
              diff={fileDiff}
              streaming={!!tool.partialJson && !tool.finalInput}
            />
          ) : (
            <>
              {tool.finalInput && Object.keys(tool.finalInput).length > 0 && (
                <pre className="vlm-tool-event-json">
                  {JSON.stringify(tool.finalInput, null, 2)}
                </pre>
              )}
              {tool.partialJson && !tool.finalInput && (
                <pre className="vlm-tool-event-json is-partial">
                  {tool.partialJson}
                </pre>
              )}
            </>
          )}
          {tool.result !== undefined && (
            <ToolResultPreview
              toolName={tool.name}
              result={tool.result}
              isError={tool.isError}
              activeTerminalId={activeTerminalId ?? null}
              onSendToTerminal={handleSendToTerminal}
              finalInput={tool.finalInput as Record<string, unknown> | undefined}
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
      {fileDiff && fileDiff.lines.length > 0 && !live && (
        <InlineDiffBlock
          toolName={tool.name}
          lines={fileDiff.lines}
          filePath={fileDiff.filePath}
          open={diffOpen}
          onToggle={toggleDiff}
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
}

function InlineDiffBlock({ toolName: _toolName, lines, open, onToggle }: InlineDiffBlockProps) {
  const truncated = lines.length > WRITE_LINE_LIMIT;
  const visibleLines = truncated ? lines.slice(0, WRITE_LINE_LIMIT) : lines;
  const hiddenCount = lines.length - visibleLines.length;

  return (
    <div className="vlm-tool-diff-wrapper">
      <div className="vlm-tool-diff-actions">
        <button
          type="button"
          onClick={onToggle}
          className="vlm-tool-diff-toggle"
          aria-expanded={open}
        >
          {open ? 'Hide diff' : 'Show diff'}
        </button>
      </div>
      {open && (
        <div className="vlm-tool-diff-block" aria-label="File diff">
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
                {'  '}... ({hiddenCount} more line{hiddenCount !== 1 ? 's' : ''})
              </div>
            )}
          </pre>
        </div>
      )}
    </div>
  );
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
const COLLAPSIBLE_TOOLS = new Set([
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
]);

// Tools for which CopyResultButton is shown. Includes all COLLAPSIBLE_TOOLS
// plus the file-mutation tools (copy their result text, or finalInput.content
// for write_to_file when the final file content is available).
const COPYABLE_TOOLS = new Set([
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
]);

const FOLD_THRESHOLD = 50; // lines above this get folded
const FOLD_HEAD = 20;      // lines shown before the fold
const FOLD_TAIL = 20;      // lines shown after the fold

interface ToolResultBodyProps {
  text: string;
  isError: boolean | undefined;
}

function ToolResultBody({ text, isError }: ToolResultBodyProps) {
  const [expanded, setExpanded] = useState(false);

  const lines = useMemo(() => text.split('\n'), [text]);
  const shouldFold = lines.length > FOLD_THRESHOLD;

  if (!shouldFold || expanded) {
    return (
      <>
        <pre className={cn('vlm-tool-event-output', isError && 'is-error')}>
          {text}
        </pre>
        {shouldFold && expanded && (
          <button
            type="button"
            onClick={() => setExpanded(false)}
            className="vlm-tool-result-trigger"
          >
            Collapse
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
      <pre className={cn('vlm-tool-event-output', isError && 'is-error')}>
        {head}
      </pre>
      <button
        type="button"
        onClick={() => setExpanded(true)}
        className="vlm-tool-result-fold"
        aria-label={`Show ${hidden} hidden lines`}
      >
        <span className="vlm-tool-result-fold__count">{hidden} lines hidden</span>
        <span className="vlm-tool-result-fold__action">Show full output</span>
      </button>
      <pre className={cn('vlm-tool-event-output', isError && 'is-error')}>
        {tail}
      </pre>
    </>
  );
}

interface ToolResultPreviewProps {
  toolName: string;
  result: string;
  isError: boolean | undefined;
  activeTerminalId: string | null;
  onSendToTerminal: (result: string) => void;
  /** finalInput from the ToolCallView — used to source write_to_file file content for copy. */
  finalInput?: Record<string, unknown>;
}

function ToolResultPreview({ toolName, result, isError, activeTerminalId, onSendToTerminal, finalInput }: ToolResultPreviewProps) {
  const [fixSent, setFixSent] = useState(false);
  const [retrySent, setRetrySent] = useState(false);
  const { display, fix } = useMemo(() => parseVerifyFixMarker(result), [result]);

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
    const truncatedErr = display.split(/\r?\n/).slice(0, 4).join('\n').slice(0, 280);
    host.send({
      type: 'send-message',
      text:
        `The previous \`${toolName}\` call failed:\n\n\`\`\`\n${truncatedErr}\n\`\`\`\n\n` +
        `Diagnose the cause and retry (or call \`ask_followup_question\` if you need information you don't have).`,
    });
  }, [retrySent, toolName, display]);

  const useCollapse = COLLAPSIBLE_TOOLS.has(toolName);

  // Determine copy text:
  // - write_to_file: prefer the final file content from finalInput.content
  // - all others: use the display text (verify-fix marker already stripped)
  // - suppress copy entirely when result is empty or non-string (edge guard)
  const copyText = useMemo((): string | null => {
    if (!display.trim()) return null;
    if (toolName === 'write_to_file' && typeof finalInput?.['content'] === 'string') {
      const content = finalInput['content'] as string;
      return content.trim() ? content : display;
    }
    return display;
  }, [toolName, display, finalInput]);

  // Show copy button for COPYABLE_TOOLS, or any unknown tool that produced a
  // non-empty result (generic MCP tools, run_tsc, etc.)
  const showCopy = copyText !== null && (COPYABLE_TOOLS.has(toolName) || !COLLAPSIBLE_TOOLS.has(toolName));

  return (
    <div className="vlm-tool-event-result group">
      <div className="vlm-tool-event-result-actions">
        {!isError && activeTerminalId && (
          <button
            type="button"
            onClick={() => onSendToTerminal(display)}
            className="vlm-tool-event-result-action"
            title="Send result to active terminal"
            aria-label="Send to terminal"
          >
            Send to terminal →
          </button>
        )}
        {showCopy && <CopyResultButton text={copyText!} />}
      </div>
      {useCollapse ? (
        <ToolResultBody text={display} isError={isError} />
      ) : (
        <pre className={cn('vlm-tool-event-output', isError && 'is-error')}>
          {display}
        </pre>
      )}
      {fix && !fixSent && (
        <button
          type="button"
          onClick={handleFix}
          className="vlm-verify-fix-btn"
          aria-label={`Fix verify failures in ${fix.path}`}
        >
          <Wrench size={12} strokeWidth={2} />
          <span>
            Fix {fix.failures.map((f) => {
              const count = f.errorCount != null ? ` ${f.errorCount}` : '';
              return `${f.stage}${count}`;
            }).join(' · ')} errors
          </span>
          <span className="vlm-verify-fix-path">{fix.path}</span>
        </button>
      )}
      {showRetry && (
        <button
          type="button"
          onClick={handleRetry}
          className="mt-1.5 inline-flex items-center gap-1.5 self-start rounded-md border border-border-faint bg-bg-elevated px-2 py-1 font-mono text-[10.5px] uppercase tracking-[0.08em] text-text-tertiary transition-colors hover:border-border hover:text-text-primary"
          aria-label={`Retry the failed ${toolName} call`}
          title={`Ask the agent to diagnose and retry the failed ${toolName} call`}
        >
          <RefreshCw size={11} />
          Retry tool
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
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<RerunResult[]>([]);

  const handleRerun = useCallback(async () => {
    if (running) return;
    setRunning(true);
    try {
      const res = await window.api.terminal.run(command);
      setResults((prev) => [...prev, { output: res.output, code: res.code }]);
      const label = truncate(`Re-ran: ${command}`, 60);
      window.dispatchEvent(
        new CustomEvent('vlm:toast', { detail: { tone: 'info', message: label } })
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      window.dispatchEvent(
        new CustomEvent('vlm:toast', { detail: { tone: 'error', message: `Re-run failed: ${msg}` } })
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
        title={`Re-run: ${command}`}
        aria-label="Run command again"
      >
        {running ? (
          <Loader2 size={12} strokeWidth={2} className="vlm-tool-rerun-btn-spinner" />
        ) : (
          <RefreshCw size={12} strokeWidth={2} />
        )}
        <span>Run again</span>
      </button>
      {results.map((r, idx) => (
        <div key={idx} className="vlm-tool-rerun-output">
          <div className="vlm-tool-rerun-output-header">
            Re-run output (exit {r.code ?? '?'})
          </div>
          <pre className="vlm-tool-rerun-output-body">{r.output || '(no output)'}</pre>
        </div>
      ))}
    </div>
  );
}

/**
 * Verb-led, human-readable description of a tool call. The model
 * triggers `read_file({path:"src/foo.ts"})` and the user reads
 * "Read src/foo.ts" — no JSON, no `read_file` literal, no path-arg
 * gymnastics. Falls back to the bare tool name when input shape is
 * unfamiliar (e.g. an MCP tool we don't know about).
 */
function describeToolEvent(tool: ToolCallView, live: boolean, pathOverride?: string): string {
  const input = tool.finalInput ?? {};
  // For file mutations the caller passes the path parsed from the (possibly
  // still-streaming) input, so "Creating <path>" shows the real path the
  // moment it arrives — not "Creating file" until the call finishes.
  const path = pathOverride || (typeof input.path === 'string' ? input.path : '');
  const cmd = typeof input.command === 'string' ? input.command : '';
  const pattern = typeof input.pattern === 'string' ? input.pattern : '';
  // `live` true → present tense ("Creating x", "Editing x", "Running …") so
  // the spinner reads as an in-progress action; false → past tense.
  switch (tool.name) {
    case 'read_file': {
      const v = live ? 'Reading' : 'Read';
      return path ? `${v} ${shortenPath(path)}` : `${v} file`;
    }
    case 'write_to_file': {
      const v = live ? 'Creating' : 'Created';
      return path ? `${v} ${shortenPath(path)}` : `${v} file`;
    }
    case 'replace_in_file': {
      const v = live ? 'Editing' : 'Edited';
      return path ? `${v} ${shortenPath(path)}` : `${v} file`;
    }
    case 'search_files': {
      const v = live ? 'Searching for' : 'Searched for';
      return pattern ? `${v} "${truncate(pattern, 36)}"` : live ? 'Searching files' : 'Searched files';
    }
    case 'list_files': {
      const v = live ? 'Listing' : 'Listed';
      return path ? `${v} ${shortenPath(path)}` : `${v} files`;
    }
    case 'execute_command':
    case 'open_terminal': {
      const v = live ? 'Running' : 'Ran';
      return cmd ? `${v} ${truncate(cmd, 60)}` : `${v} command`;
    }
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
