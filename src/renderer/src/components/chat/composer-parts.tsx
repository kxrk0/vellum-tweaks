import React, { memo, useEffect, useRef, useState } from 'react';
import { Plus, FileText, X, Mic, MicOff, Loader2, Infinity as InfinityIcon, Palette, ListTodo } from 'lucide-react';
import { cn } from '@/lib/cn';
import { draftStorageKey, lsGet, lsSet, lsRemove, useChat } from '@/stores/chat';
import type { ModeId } from '@/lib/types';

/**
 * Composer parts — split out of ChatInput (slice 4 of the chat-surface file
 * split): attachment types + ingestion, the localStorage draft persistence
 * hook, the diff-as-spec sniffer, and the small toolbar widgets (EffortPill,
 * AttachPlusButton, AttachmentChip, MicButton) plus buildMessageText.
 */

export interface AttachmentImage {
  id: string;
  kind: 'image';
  name: string;
  mediaType: string;
  base64: string;
  /** Bytes — used to display size label. */
  size: number;
}

export interface AttachmentFile {
  id: string;
  kind: 'file';
  name: string;
  content: string;
  size: number;
}

export type Attachment = AttachmentImage | AttachmentFile;

// ── Plan-first ────────────────────────────────────────────────────────────────

// ── Diff-as-spec detection ────────────────────────────────────────────────────

/** Returns true when the text looks like a unified diff header. */
export function looksLikeDiff(text: string): boolean {
  if (!text) return false;
  const lines = text.split('\n');
  // Must have at least one diff header line near the top.
  for (let i = 0; i < Math.min(lines.length, 6); i++) {
    const line = lines[i] ?? '';
    if (
      line.startsWith('diff --git ') ||
      line.startsWith('--- a/') ||
      line.startsWith('+++ b/')
    ) {
      return true;
    }
  }
  return false;
}

// ── Draft persistence ──────────────────────────────────────────────────────

const DRAFT_MAX_BYTES = 50 * 1024; // 50 KB cap

/**
 * Debounced localStorage persistence for the draft, scoped to the active
 * chat session. Returns a boolean indicating whether the draft was restored
 * from storage on mount (used to show the "Restored unsent draft" hint).
 */
export function useDraftPersistence(
  draft: string,
  setDraft: (s: string) => void,
  activeChatId: string | null
): { wasRestored: boolean; truncated: boolean } {
  const restoredRef = useRef(false);
  const truncatedRef = useRef(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Track the chatId we loaded a draft from so we don't re-restore after the
  // user clears it manually.
  const loadedForRef = useRef<string | null>(undefined as unknown as null);

  // On mount and on chatId change: stash the outgoing chat's in-progress
  // draft to its own key, then load the incoming chat's stored draft (or
  // empty when none). Skipping the load when the current draft was non-
  // empty was a leak — the previous session's text would bleed into the
  // new session's textarea until the next debounced save overwrote the
  // *new* session's stored draft with that bleed.
  useEffect(() => {
    if (loadedForRef.current === activeChatId) return;

    // Save the outgoing session's draft first. loadedForRef.current is
    // undefined on the first run (component just mounted) — skip that
    // case so we don't clobber any draft restored from a hot reload.
    const prevId = loadedForRef.current;
    if (prevId !== (undefined as unknown as null)) {
      const prevKey = draftStorageKey(prevId);
      if (draft) {
        const encoded = new TextEncoder().encode(draft);
        const out =
          encoded.length > DRAFT_MAX_BYTES
            ? new TextDecoder().decode(encoded.slice(0, DRAFT_MAX_BYTES))
            : draft;
        lsSet(prevKey, out);
      } else {
        lsRemove(prevKey);
      }
    }

    loadedForRef.current = activeChatId;

    // Load incoming. Unconditional — chatId change means we're showing a
    // different conversation; the textarea content must reflect *that*
    // session, not stale state from the one we just left.
    const stored = lsGet(draftStorageKey(activeChatId));
    if (stored && stored.length > 0) {
      restoredRef.current = true;
      truncatedRef.current = false;
      setDraft(stored);
    } else {
      restoredRef.current = false;
      truncatedRef.current = false;
      if (draft !== '') setDraft('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeChatId]);

  // Debounced write on every draft change.
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      const key = draftStorageKey(activeChatId);
      if (!draft) {
        lsRemove(key);
      } else {
        // Encode to UTF-8 to get true byte count.
        const encoded = new TextEncoder().encode(draft);
        if (encoded.length > DRAFT_MAX_BYTES) {
          // Decode the first 50 KB (safe slice at char boundary via decode).
          const slice = encoded.slice(0, DRAFT_MAX_BYTES);
          const truncated = new TextDecoder().decode(slice);
          lsSet(key, truncated);
          truncatedRef.current = true;
        } else {
          lsSet(key, draft);
          truncatedRef.current = false;
        }
      }
    }, 500);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, activeChatId]);

  return { wasRestored: restoredRef.current, truncated: truncatedRef.current };
}

// ── Helpers ────────────────────────────────────────────────────────────────

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

const MAX_TEXT_FILE_BYTES = 256 * 1024; // 256 KB

export async function readFileAsAttachment(file: File): Promise<Attachment | 'rejected'> {
  const id = `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  if (file.type.startsWith('image/')) {
    const base64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = reader.result as string;
        // strip the data-url prefix: "data:image/png;base64,..."
        resolve(result.split(',')[1] ?? '');
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    return { id, kind: 'image', name: file.name, mediaType: file.type, base64, size: file.size };
  }

  if (file.type.startsWith('text/') || file.name.endsWith('.md') || file.name.endsWith('.json') || file.name.endsWith('.ts') || file.name.endsWith('.tsx') || file.name.endsWith('.js') || file.name.endsWith('.jsx') || file.name.endsWith('.py') || file.name.endsWith('.rs') || file.name.endsWith('.go')) {
    if (file.size > MAX_TEXT_FILE_BYTES) return 'rejected';
    const content = await file.text();
    return { id, kind: 'file', name: file.name, content, size: file.size };
  }

  return 'rejected';
}

/**
 * Task-queue split: when EVERY non-empty line of a draft is a list item
 * ("- x", "* x", "1. x", "2) x", optionally with a "[ ]"/"[x]" checkbox),
 * return the items — each becomes its own fleet task. Any other shape
 * returns null (single task). Requires 2+ items so a lone bullet stays one.
 */
const TASK_LINE_RE = /^(?:[-*]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+)$/;

export function splitTaskList(text: string): string[] | null {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const items = lines
    .map((l) => TASK_LINE_RE.exec(l)?.[1]?.trim())
    .filter((s): s is string => !!s);
  return items.length === lines.length && items.length >= 2 ? items : null;
}

/**
 * ModePill — the three CORE modes as a quiet cycle button in the composer.
 * Design mode was slash-only (a GUI-first violation for a GUI-first app);
 * this restores a visible surface without resurrecting the old 12-mode
 * picker. Persona/tone modes stay reachable via /design-style slashes.
 * `plan` here is the real read-only plan mode (MODES.plan, [PLAN_READY]) —
 * distinct from the composer's "plan first" prompt-wrapper toggle.
 */
const CORE_MODES: ReadonlyArray<{ id: ModeId; label: string; icon: React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }> }> = [
  { id: 'agent', label: 'Agent', icon: InfinityIcon },
  { id: 'design', label: 'Design', icon: Palette },
  { id: 'plan', label: 'Plan', icon: ListTodo },
];

export const ModePill = memo(function ModePill() {
  const mode = useChat((s) => s.mode);
  const setMode = useChat((s) => s.setMode);
  const current = CORE_MODES.find((m) => m.id === mode) ?? CORE_MODES[0]!;

  const cycle = (): void => {
    const idx = CORE_MODES.findIndex((m) => m.id === current.id);
    const next = CORE_MODES[(idx + 1) % CORE_MODES.length]!;
    setMode(next.id);
    void window.api.chat.changeMode(next.id).catch(() => {});
  };

  const Icon = current.icon;
  return (
    <button
      type="button"
      className="vlm-ctx-pill shrink-0"
      onClick={cycle}
      title={`Mode: ${current.label} — click to cycle (Agent / Design / Plan)`}
      aria-label={`Mode ${current.label}`}
      data-tour="mode-pill"
    >
      <Icon size={12} strokeWidth={1.75} aria-hidden />
      <span className="font-mono text-[10.5px] uppercase">{current.label}</span>
    </button>
  );
});

/**
 * Codex-style "+" attach button — single affordance that opens the native
 * file picker. Replaces the old @/#// chip strip plus the paperclip; the
 * user types @ # / directly in the textarea (their dropdowns still fire),
 * so the toolbar stays uncluttered.
 */
export const AttachPlusButton = memo(function AttachPlusButton({
  onFiles,
}: {
  onFiles: (files: FileList | File[]) => Promise<void>;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        title="Attach files"
        aria-label="Attach files"
        onClick={() => inputRef.current?.click()}
        className="vlm-input-plus-btn"
      >
        <Plus className="h-3.5 w-3.5" strokeWidth={2} />
      </button>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept="image/*,text/*,.md,.ts,.tsx,.js,.jsx,.py,.rs,.go,.json,.yaml,.yml,.toml,.sh"
        className="sr-only"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void onFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />
    </>
  );
});

export function AttachmentChip({ att, onRemove }: { att: Attachment; onRemove: () => void }) {
  // Only non-image attachments reach this chip — images render as thumbnails.
  return (
    <div className="vlm-attachment-chip group">
      <FileText className="h-3 w-3 shrink-0 text-text-tertiary" />
      <span className="min-w-0 max-w-[120px] truncate text-[11px] text-text-secondary">
        {att.name}
      </span>
      <span className="shrink-0 text-[10px] text-text-muted">{formatBytes(att.size)}</span>
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${att.name}`}
        className="ml-0.5 shrink-0 rounded text-text-muted transition-colors hover:text-text-primary"
      >
        <X className="h-3 w-3" />
      </button>
    </div>
  );
}

// ── MicButton ──────────────────────────────────────────────────────────────

/**
 * Push-to-talk mic button. States: idle → recording → transcribing → idle.
 *
 * CSS modifiers applied to the outer <button>:
 *   vlm-mic-btn                base
 *   vlm-mic-btn--recording     red glow, MicOff icon + pulsing dot
 *   vlm-mic-btn--transcribing  muted, Loader2 spinner
 *
 * The recording dot (.vlm-mic-btn__dot) sits as a sibling to the icon,
 * positioned absolutely via the relative wrapper so it doesn't push layout.
 */
export const MicButton = memo(function MicButton({
  isRecording,
  isTranscribing,
  busy,
  onStart,
  onStop,
}: {
  isRecording: boolean;
  isTranscribing: boolean;
  busy: boolean;
  onStart: () => void;
  onStop: () => void;
}) {
  const isDisabled = busy || isTranscribing;
  const label = isRecording
    ? 'Release to transcribe'
    : isTranscribing
    ? 'Transcribing…'
    : 'Hold to record voice input';

  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={isRecording}
      disabled={isDisabled}
      className={cn(
        'vlm-mic-btn relative inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition-colors',
        isRecording
          ? 'vlm-mic-btn--recording is-recording'
          : isTranscribing
          ? 'vlm-mic-btn--transcribing cursor-wait text-text-muted'
          : 'text-text-tertiary hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-30'
      )}
      onMouseDown={isDisabled ? undefined : onStart}
      onMouseUp={isRecording ? onStop : undefined}
      onMouseLeave={isRecording ? onStop : undefined}
      onTouchStart={(e) => { if (!isDisabled) { e.preventDefault(); onStart(); } }}
      onTouchEnd={(e) => { if (isRecording) { e.preventDefault(); onStop(); } }}
    >
      {isRecording ? (
        <>
          <MicOff className="h-3.5 w-3.5" />
          <span
            className="vlm-mic-btn__dot pointer-events-none absolute -right-0.5 -top-0.5 h-2 w-2 animate-pulse rounded-full bg-red-500"
            aria-hidden="true"
          />
        </>
      ) : isTranscribing ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      ) : (
        <Mic className="h-3.5 w-3.5" />
      )}
    </button>
  );
});

// ── Helpers ────────────────────────────────────────────────────────────────

/** Build the text portion of the message, appending file attachments inline. */
export function buildMessageText(userText: string, attachments: Attachment[]): string {
  const parts: string[] = [];
  if (userText.trim()) parts.push(userText.trim());
  for (const att of attachments) {
    if (att.kind === 'file') {
      parts.push(`[file: ${att.name}]\n\`\`\`\n${att.content}\n\`\`\``);
    }
  }
  return parts.join('\n\n');
}
