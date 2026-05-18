import { memo, useCallback, useState } from 'react';
import { Eye, Pencil, Terminal, ChevronDown, AlertCircle } from 'lucide-react';
import { useChat } from '@/stores/chat';
import { cn } from '@/lib/cn';

/**
 * ToolCallSummary — compact folded strip when an assistant turn has 3+ tool
 * calls and ALL of them are completed (no pending/running).
 *
 * Renders a "Read 4 · Wrote 2 · Ran 3 — show details ▾" chip strip.
 * Click → expands to pass-through rendering of the full ToolCallCard list.
 *
 * While any tool is in progress, renders null (caller renders cards directly).
 */

type Category = 'read' | 'write' | 'shell' | 'other';

const CATEGORY_MAP: Record<string, Category> = {
  read_file: 'read',
  list_files: 'read',
  search_files: 'read',
  write_to_file: 'write',
  replace_in_file: 'write',
  execute_command: 'shell',
  open_terminal: 'shell',
};

function categorise(name: string): Category {
  return CATEGORY_MAP[name] ?? 'other';
}

const CATEGORY_ICON: Record<Category, typeof Eye> = {
  read: Eye,
  write: Pencil,
  shell: Terminal,
  other: Eye
};

const CATEGORY_LABEL: Record<Category, string> = {
  read: 'Read',
  write: 'Wrote',
  shell: 'Ran',
  other: 'Other'
};

interface Props {
  toolCallIds: string[];
  children: React.ReactNode;
}

function ToolCallSummaryInner({ toolCallIds, children }: Props) {
  const toolCalls = useChat((s) => s.toolCalls);
  const [expanded, setExpanded] = useState(false);

  const tools = toolCallIds.map((id) => toolCalls[id]).filter(Boolean);

  // Only fold when 3+ calls AND all are done (no pending/running)
  const allDone = tools.length >= 3 && tools.every(
    (t) => t && (t.status === 'success' || t.status === 'error')
  );

  const toggleExpanded = useCallback(() => setExpanded((v) => !v), []);

  if (!allDone) {
    // Render children directly — live cards
    return <>{children}</>;
  }

  if (expanded) {
    return (
      <div>
        <button
          type="button"
          onClick={toggleExpanded}
          className="vlm-chat-summary-toggle"
          aria-expanded={true}
        >
          <ChevronDown className="h-3 w-3 rotate-180 transition-transform duration-200" />
          <span>Hide details</span>
        </button>
        {children}
      </div>
    );
  }

  // Build counts per category
  const counts = new Map<Category, number>();
  for (const t of tools) {
    if (!t) continue;
    const cat = categorise(t.name);
    counts.set(cat, (counts.get(cat) ?? 0) + 1);
  }
  // Error count is independent of category — a failed read still counts as
  // "Read 1" so totals stay honest; the failed chip surfaces it separately.
  const errorCount = tools.reduce(
    (n, t) => (t && (t.status === 'error' || t.isError) ? n + 1 : n),
    0,
  );

  const orderedCategories: Category[] = ['read', 'write', 'shell', 'other'];
  const chips = orderedCategories
    .filter((cat) => (counts.get(cat) ?? 0) > 0)
    .map((cat) => {
      const Icon = CATEGORY_ICON[cat];
      const n = counts.get(cat)!;
      return (
        <span key={cat} className="vlm-chat-summary-chip">
          <Icon className="h-2.5 w-2.5" />
          {CATEGORY_LABEL[cat]} {n}
        </span>
      );
    });

  if (errorCount > 0) {
    chips.push(
      <span
        key="failed"
        className="vlm-chat-summary-chip"
        style={{ color: 'var(--danger)' }}
        title={`${errorCount} tool call${errorCount === 1 ? '' : 's'} failed — expand to inspect.`}
      >
        <AlertCircle className="h-2.5 w-2.5" />
        Failed {errorCount}
      </span>,
    );
  }

  return (
    <div className="vlm-chat-summary-bar animate-rise">
      <div className="vlm-chat-summary-chips">
        {chips.map((chip, i) => (
          <span key={i}>
            {i > 0 && <span className="vlm-chat-summary-sep">·</span>}
            {chip}
          </span>
        ))}
      </div>
      <button
        type="button"
        onClick={toggleExpanded}
        className={cn('vlm-chat-summary-toggle')}
        aria-expanded={false}
      >
        show details
        <ChevronDown className="h-3 w-3 transition-transform duration-200" />
      </button>
    </div>
  );
}

export const ToolCallSummary = memo(ToolCallSummaryInner);
