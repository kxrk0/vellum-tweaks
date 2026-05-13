import { useState, useCallback, useMemo, useEffect } from 'react';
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
} from 'lucide-react';
import { cn } from '@/lib/cn';
import { useChat, type ToolCallView } from '@/stores/chat';
import { useTerminal } from '@/stores/terminal';
import { StreamingFilePreview } from './StreamingFilePreview';
import { parseDiffPreview, countDiff } from './chat/diff-preview';
import { AskFollowupCard } from './AskFollowupCard';
import { AttemptCompletionCard } from './AttemptCompletionCard';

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
export function ToolCallCard({ toolId }: Props) {
  const tool = useChat((s) => s.toolCalls[toolId]);
  const activeTerminalId = useTerminal((s) => s.activeId);
  // All tool cards start collapsed — the header line ("Created x", "+154")
  // is enough at a glance; click the bar to disclose the diff / output.
  const [open, setOpen] = useState(false);
  const toggleOpen = useCallback(() => setOpen((o) => !o), []);
  // Bumped when the in-progress "hold" (below) expires, to force a re-render.
  const [, bumpHold] = useState(0);

  // Parsed file-mutation diff (when this tool is a write/replace). Memoised
  // off `tool` so it only re-derives when a new chunk arrives.
  const fileDiff = useMemo(() => {
    if (!tool || (tool.name !== 'write_to_file' && tool.name !== 'replace_in_file')) return null;
    return parseDiffPreview(
      tool.name,
      tool.finalInput as Record<string, unknown> | undefined,
      tool.partialJson
    );
  }, [tool]);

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
  const showError = tool.isError || tool.status === 'error';
  const diffStat = fileDiff ? countDiff(fileDiff.lines) : null;
  // Only show the disclosure chevron when there's a body worth opening.
  const hasBody =
    tool.result !== undefined ||
    !!tool.finalInput ||
    !!tool.partialJson;

  return (
    <div className="vlm-tool-event animate-rise">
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
          <Loader2 className="vlm-tool-event-spinner" strokeWidth={2} />
        )}
        {showError && !live && (
          <AlertCircle className="vlm-tool-event-error" strokeWidth={2} />
        )}
        {diffStat && (diffStat.added > 0 || diffStat.removed > 0) && (
          <span
            className="vlm-tool-event-diffstat"
            aria-label={`${diffStat.added} added, ${diffStat.removed} removed`}
          >
            {diffStat.added > 0 && <span className="vlm-diff-stat-add">+{diffStat.added}</span>}
            {diffStat.removed > 0 && <span className="vlm-diff-stat-del">-{diffStat.removed}</span>}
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
            <div className="vlm-tool-event-result group">
              {!tool.isError && activeTerminalId && (
                <button
                  type="button"
                  onClick={() => handleSendToTerminal(tool.result!)}
                  className="vlm-tool-event-result-action"
                  title="Send result to active terminal"
                  aria-label="Send to terminal"
                >
                  Send to terminal →
                </button>
              )}
              <pre
                className={cn(
                  'vlm-tool-event-output',
                  tool.isError && 'is-error'
                )}
              >
                {tool.result}
              </pre>
            </div>
          )}
            </div>
          </div>
        </div>
      )}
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
