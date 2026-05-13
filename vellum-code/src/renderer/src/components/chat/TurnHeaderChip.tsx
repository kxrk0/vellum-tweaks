import { memo } from 'react';
import { useChat } from '@/stores/chat';

/**
 * TurnHeaderChip — replaces the vlm-rail-dot with a role-stamped chip per turn.
 *
 * User turn:      right-aligned "you" mono-caps + relative/absolute time.
 * Assistant turn: left-aligned "vellum · <model>" mono-caps + relative/absolute time.
 * The currently streaming turn has a live-pulse animation on its chip.
 */

interface UserChipProps {
  ts: number;
  isLatest: boolean;
}

interface AssistantChipProps {
  model: string;
  streaming: boolean;
}

function relativeTime(ts: number): string {
  const diff = Math.floor((Date.now() - ts) / 1000);
  if (diff < 10) return 'just now';
  if (diff < 60) return `${diff}s`;
  const m = Math.floor(diff / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} hr`;
  const d = Math.floor(h / 24);
  return `${d}d`;
}

function absoluteTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function UserChipInner({ ts, isLatest }: UserChipProps) {
  const rel = relativeTime(ts);
  const abs = absoluteTime(ts);
  return (
    <div className="vlm-chat-turn-header vlm-chat-turn-header--user">
      {!isLatest && (
        <span className="vlm-chat-time-chip" title={abs}>
          {rel}
        </span>
      )}
      <span className="vlm-chat-role-chip vlm-chat-role-chip--user">
        you
      </span>
    </div>
  );
}

/** Trim provider catalogues' verbose model ids to a glanceable token.
 *  Examples:
 *    "claude-sonnet-4-6"           → "sonnet 4.6"
 *    "minimax/minimax-m2.5:free"   → "minimax m2.5"
 *    "openrouter/anthropic/claude-3.5-sonnet" → "claude 3.5 sonnet"
 *    "gpt-4o"                      → "gpt-4o"
 *  Anything that's already short stays as-is. */
function shortenModel(raw: string): string {
  if (!raw) return '';
  let id = raw.toLowerCase();
  // Strip OpenRouter prefix paths and free-tier markers.
  id = id.replace(/:free$/, '').replace(/:beta$/, '');
  // Take the last `/` segment if there is one (e.g. "minimax/minimax-m2.5").
  const slash = id.lastIndexOf('/');
  if (slash >= 0) id = id.slice(slash + 1);
  // Drop a redundant leading "claude-" / "anthropic-" / etc.
  id = id.replace(/^(claude|anthropic|openai|gemini|google)-/, '');
  // "sonnet-4-6" → "sonnet 4.6"
  id = id.replace(/-(\d+)-(\d+)/g, ' $1.$2');
  // Final hyphen → space tidy.
  id = id.replace(/-/g, ' ');
  return id;
}

function AssistantChipInner({ model, streaming }: AssistantChipProps) {
  const shortModel = shortenModel(model);
  return (
    <div className="vlm-chat-turn-header vlm-chat-turn-header--assistant">
      <span
        className={`vlm-chat-role-chip vlm-chat-role-chip--assistant ${streaming ? 'is-streaming' : ''}`}
        title={model}
      >
        vellum{shortModel ? ` · ${shortModel}` : ''}
      </span>
    </div>
  );
}

export const UserChip = memo(UserChipInner);

function AssistantChipWrapper({ streaming }: { streaming: boolean }) {
  const model = useChat((s) => s.model);
  return <AssistantChipInner model={model} streaming={streaming} />;
}

export const AssistantChip = memo(AssistantChipWrapper);
