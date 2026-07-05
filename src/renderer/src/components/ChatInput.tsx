import { memo, useDeferredValue, useEffect, useRef, useState, useCallback } from 'react';
import { ArrowUp, Mic, MicOff, Loader2, Plus, FileText, X, ListChecks, Download, Gauge } from 'lucide-react';
import { cn } from '@/lib/cn';
import { detectSecret } from '@/lib/secret-detect';
import { planFirstPrompt } from '@/lib/plan-prompt';
import { isVisionCapable } from '@/lib/vision-gate';
import { usePermissions } from '@/stores/permissions';
import { confirm as confirmDialog } from '@/components/ConfirmDialog';
import { useChat, draftStorageKey, lsGet, lsSet, lsRemove } from '@/stores/chat';
import { useChatSessions } from '@/stores/chat-sessions';
import { applyScope, useScope } from '@/stores/scope';
import { t, useT } from '@/i18n';
import { host } from '@/lib/host';
import { ModelPicker } from './ModelPicker';
import { PermissionModePill } from './chat/PermissionModePill';
import { HubWorkspacePill } from './hub/HubWorkspacePill';
import { SlashDropdown } from './SlashDropdown';
import type { SlashDropdownNav } from './SlashDropdown';
import { MentionDropdown, CODEBASE_MENTION } from './MentionDropdown';
import { ComposerStatusLine } from './chat/ComposerStatusLine';
import type { MentionDropdownNav } from './MentionDropdown';
import { slashCommands } from '@/lib/slash-commands';
import type { SlashCommand } from '@/lib/slash-commands';
import type { RichContentBlock } from '@shared/types';

// ── Types ──────────────────────────────────────────────────────────────────

interface AttachmentImage {
  id: string;
  kind: 'image';
  name: string;
  mediaType: string;
  base64: string;
  /** Bytes — used to display size label. */
  size: number;
}

interface AttachmentFile {
  id: string;
  kind: 'file';
  name: string;
  content: string;
  size: number;
}

type Attachment = AttachmentImage | AttachmentFile;

// ── Plan-first ────────────────────────────────────────────────────────────────

// ── Diff-as-spec detection ────────────────────────────────────────────────────

/** Returns true when the text looks like a unified diff header. */
function looksLikeDiff(text: string): boolean {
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
function useDraftPersistence(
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

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

const MAX_TEXT_FILE_BYTES = 256 * 1024; // 256 KB

async function readFileAsAttachment(file: File): Promise<Attachment | 'rejected'> {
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
 * Chat input — composer card.
 *
 * The action row collapses progressively as the panel narrows:
 *   - wide  (≥560px): chips + divider + mic + full-label pickers
 *   - mid   (480–560px): chips + divider drop; mic stays; pickers full-label
 *   - narrow(400–480px): mic also drops; pickers full-label, model truncates to 12
 *   - tight (<400px):   defensive floor; pickers still full-label, model truncates to 10
 *
 * Pickers are ALWAYS full-label — compact mode is never activated from here.
 * Width tracking uses a ResizeObserver bound to the panel's outer wrapper.
 */
export function ChatInput() {
  const draft = useChat((s) => s.draft);
  const setDraft = useChat((s) => s.setDraft);
  const busy = useChat((s) => s.busy);
  const appendUserTurn = useChat((s) => s.appendUserTurn);
  const model = useChat((s) => s.model);
  const provider = useChat((s) => s.provider);
  const configuredProviders = useChat((s) => s.configuredProviders);
  const activeChatId = useChatSessions((s) => s.activeChatId);
  const ref = useRef<HTMLTextAreaElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  // Shell-style ↑/↓ recall of this session's prior user messages.
  // historyPosRef: -1 = live draft; otherwise an index into the user-message
  // list. stashedDraftRef holds the in-progress draft while browsing.
  const historyPosRef = useRef<number>(-1);
  const stashedDraftRef = useRef<string>('');
  const slashNavRef = useRef<SlashDropdownNav | null>(null);
  const mentionNavRef = useRef<MentionDropdownNav | null>(null);
  const [width, panelRef] = usePanelWidth();
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [dragging, setDragging] = useState(false);
  // "Plan first" — armed by the `/plan` command (store-backed so the slash
  // handler can set it). When armed, the next message is wrapped so the agent
  // writes a plan to approve before executing ([PLAN_READY] → PlanReviewCard).
  const planFirst = useChat((s) => s.planFirst);
  const setPlanFirst = useChat((s) => s.setPlanFirst);
  const queuedSteering = useChat((s) => s.queuedSteering);
  const incrementQueuedSteering = useChat((s) => s.incrementQueuedSteering);
  const clearQueuedSteering = useChat((s) => s.clearQueuedSteering);
  const tt = useT();
  const resumeSuggested = useChat((s) => s.resumeSuggested);
  const setResumeSuggested = useChat((s) => s.setResumeSuggested);
  const dragCounterRef = useRef(0);

  // ── Draft persistence (localStorage, debounced 500ms) ─────────────
  const { wasRestored, truncated } = useDraftPersistence(draft, setDraft, activeChatId);

  // Reset ↑/↓ history browsing when the active session changes.
  useEffect(() => {
    historyPosRef.current = -1;
    stashedDraftRef.current = '';
  }, [activeChatId]);
  // Show the "Restored unsent draft" hint only while wasRestored is true and
  // the user hasn't typed a character or dismissed it yet.
  const [restoredHintVisible, setRestoredHintVisible] = useState(false);
  const hintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Surface the hint the first time wasRestored flips to true.
  useEffect(() => {
    if (wasRestored) {
      setRestoredHintVisible(true);
      if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
      hintTimerRef.current = setTimeout(() => setRestoredHintVisible(false), 4000);
    }
    return () => {
      if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wasRestored]);

  // ── Diff-as-spec state ────────────────────────────────────────────
  const [diffDetected, setDiffDetected] = useState(false);

  // Cmd+. / Ctrl+. — focus the chat input from anywhere in the app.
  // Skipped when the user is already in a text-entry field (otherwise
  // typing a literal period with the modifier would steal focus from
  // a settings input, Monaco's quick fix menu, etc.). Also skipped
  // when any modal overlay is open — the user is mid-task elsewhere.
  //
  // Ctrl+/ is the a11y "skip-to-chat" sibling — no modifier conflict with
  // browser/editor defaults, screen-reader users can land focus without
  // having to tab past every sidebar control first.
  useEffect(() => {
    function focusInput(): void {
      const el = ref.current;
      if (!el) return;
      el.focus();
      const len = el.value.length;
      try { el.setSelectionRange(len, len); } catch { /* read-only / unmounted */ }
    }

    function onKeyDown(e: KeyboardEvent): void {
      const target = e.target;
      const inMonaco =
        target instanceof HTMLElement && !!target.closest('.monaco-editor');

      // Cmd/Ctrl + .
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key === '.') {
        if (target === ref.current) return;
        if (inMonaco) return; // Monaco binds Cmd+. to Quick Fix.
        if (!ref.current) return;
        e.preventDefault();
        focusInput();
        return;
      }

      // (Ctrl+/ skip-to-chat removed — it collided with the ShortcutOverlay's
      //  Ctrl+/ toggle, firing both. Ctrl+. above is the skip-to-chat binding.)

      // Cmd/Ctrl + E  — toggle every thinking block expanded/collapsed.
      // We track the target state in a closure: count currently-expanded
      // blocks; if any are open, the press collapses all; otherwise expand.
      // Skipped when typing — Cmd+E in macOS is "Use selection for Find" in
      // some apps; here it's free.
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === 'e' || e.key === 'E')) {
        const inTextField =
          target instanceof HTMLElement &&
          (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || target.isContentEditable);
        if (inTextField || inMonaco) return;
        e.preventDefault();
        // Inspect the DOM for any expanded thinking block — using the
        // existing data-state convention on .vlm-cot-collapse.is-open
        // would also work but counting headers with aria-expanded=true
        // is more reliable across the various ThinkingBlock variants.
        const any = !!document.querySelector('button[aria-expanded="true"][aria-label*="thinking" i]');
        window.dispatchEvent(
          new CustomEvent('vlm:toggle-thinking', { detail: { open: !any } }),
        );
        return;
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // ── vlm:fill-chat-input — the app-wide "put this in the composer" bus ──
  // Slash templates, Ctrl+P @-mentions, FilePeek, the diagnostics chip and
  // ~40 other call sites dispatch this event. Appends to a non-empty draft
  // (mention flows), replaces when empty (template flows), then focuses with
  // the caret at the end.
  useEffect(() => {
    const onFill = (e: Event): void => {
      const text = (e as CustomEvent<{ text?: string }>).detail?.text;
      if (typeof text !== 'string' || !text) return;
      const current = useChat.getState().draft;
      const next = current ? `${current}${current.endsWith(' ') || current.endsWith('\n') ? '' : ' '}${text}` : text;
      setDraft(next);
      requestAnimationFrame(() => {
        const el = ref.current;
        if (!el) return;
        el.focus();
        try { el.selectionStart = el.selectionEnd = el.value.length; } catch { /* unmounted */ }
      });
    };
    window.addEventListener('vlm:fill-chat-input', onFill);
    return () => window.removeEventListener('vlm:fill-chat-input', onFill);
  }, [setDraft]);

  // ── vlm:preview-capture — PreviewPane screenshots land as attachments ──
  useEffect(() => {
    const onCapture = (e: Event): void => {
      const dataUrl = (e as CustomEvent<{ dataUrl?: string }>).detail?.dataUrl;
      if (typeof dataUrl !== 'string') return;
      const m = /^data:(image\/[\w+.-]+);base64,(.+)$/.exec(dataUrl);
      if (!m) return;
      const [, mediaType, base64] = m;
      if (!mediaType || !base64) return;
      setAttachments((prev) => [
        ...prev,
        {
          id: `cap-${Date.now()}`,
          kind: 'image',
          name: 'preview-capture.png',
          mediaType,
          base64,
          size: Math.floor((base64.length * 3) / 4),
        },
      ]);
    };
    window.addEventListener('vlm:preview-capture', onCapture);
    return () => window.removeEventListener('vlm:preview-capture', onCapture);
  }, []);

  // ── @diff mention state ───────────────────────────────────────────
  // True while the `git diff HEAD` fetch is in-flight (after @diff detected).
  const [diffExpanding, setDiffExpanding] = useState(false);
  const diffExpandTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── @web mention state ────────────────────────────────────────────
  // The @web token is rewritten into a model-facing instruction —
  // no renderer-side fetch. The agent's web_fetch_markdown tool does
  // the actual download autonomously during the next turn.
  const webExpandTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── @symbol mention state ─────────────────────────────────────────
  // True while the LSP workspace symbol lookup is in-flight.
  const [symbolExpanding, setSymbolExpanding] = useState(false);
  const symbolExpandTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── @error mention state ──────────────────────────────────────────
  // No expansion is async (store read only); the timer just debounces
  // mid-typing so we don't replace while the user keeps writing.
  const errorExpandTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── @last / @assistant mention state ──────────────────────────────
  const turnRecallExpandTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── @memory / @rule mention state ─────────────────────────────────
  const [resourceFetching, setResourceFetching] = useState(false);
  const resourceFetchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── @todo mention state ───────────────────────────────────────────
  const [todoExpanding, setTodoExpanding] = useState(false);
  const todoExpandTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── @chat <id-prefix> mention state ───────────────────────────────
  const [chatRecallExpanding, setChatRecallExpanding] = useState(false);
  const chatRecallExpandTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── Voice recording state ─────────────────────────────────────────
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  const startRecording = useCallback(async () => {
    if (isRecording || isTranscribing) return;

    // API key precheck — show requesting-permission state while IPC resolves.
    setIsTranscribing(true);
    let configured: string[] = [];
    try {
      configured = await window.api.secrets.listConfigured();
    } catch {
      // If the IPC itself fails, treat as no keys configured.
    } finally {
      setIsTranscribing(false);
    }
    if (!configured.includes('openai')) {
      flashError('Voice transcription needs an OpenAI API key — opening settings.');
      window.dispatchEvent(new CustomEvent('vlm:open-settings', { detail: { tab: 'providers' } }));
      return;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      flashError('Microphone permission denied');
      return;
    }
    mediaStreamRef.current = stream;
    audioChunksRef.current = [];
    // Prefer webm; fall back to browser default (e.g. Safari uses audio/mp4).
    const opts: MediaRecorderOptions = MediaRecorder.isTypeSupported('audio/webm')
      ? { mimeType: 'audio/webm' }
      : {};
    const mr = new MediaRecorder(stream, opts);
    mr.ondataavailable = (e) => {
      if (e.data.size > 0) audioChunksRef.current.push(e.data);
    };
    mediaRecorderRef.current = mr;
    mr.start();
    setIsRecording(true);
  }, [isRecording, isTranscribing]); // eslint-disable-line react-hooks/exhaustive-deps

  const stopRecording = useCallback(() => {
    const mr = mediaRecorderRef.current;
    if (!mr || mr.state === 'inactive') return;
    // Capture the resolved format before the recorder is nulled out.
    const resolvedFormat: 'webm' | 'mp3' | 'wav' = mr.mimeType.includes('webm') ? 'webm' : 'wav';
    mr.onstop = async () => {
      const stream = mediaStreamRef.current;
      stream?.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
      mediaRecorderRef.current = null;

      const blobType = resolvedFormat === 'webm' ? 'audio/webm' : 'audio/wav';
      const blob = new Blob(audioChunksRef.current, { type: blobType });
      audioChunksRef.current = [];
      if (blob.size === 0) {
        setIsRecording(false);
        flashError('No audio captured — try again.');
        return;
      }

      setIsRecording(false);
      setIsTranscribing(true);
      try {
        const ab = await blob.arrayBuffer();
        const base64 = btoa(String.fromCharCode(...new Uint8Array(ab)));
        const transcript = await window.api.voice.transcribe(base64, resolvedFormat);
        if (transcript) {
          const cur = ref.current?.value ?? '';
          setDraft(cur ? cur + ' ' + transcript : transcript);
          flashError(`Transcribed ${transcript.length} chars`);
        }
      } catch {
        flashError('Voice transcription failed. Check your OpenAI API key.');
      } finally {
        setIsTranscribing(false);
      }
    };
    mr.stop();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Slash command state ────────────────────────────────────────────
  const [slashOpen, setSlashOpen] = useState(false);
  const [slashQuery, setSlashQuery] = useState('');

  // ── Mention (@) state ─────────────────────────────────────────────
  const [mentionOpen, setMentionOpen] = useState(false);
  const [mentionQuery, setMentionQuery] = useState('');
  // Cursor position where the current `@` trigger starts (used to
  // replace the `@partial` text when the user picks a file).
  const mentionStartRef = useRef<number>(-1);

  // Inline error flash — "Unknown command: /xyz"
  const [cmdError, setCmdError] = useState<string | null>(null);
  const errorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showMic = width >= 480;

  // Deferred copy of `draft` — React schedules updates to this value at low
  // priority. Slash / mention / diff detection all read from it instead of
  // the live draft, so fast typing never blocks the keystroke commit on
  // dropdown filtering.
  const deferredDraft = useDeferredValue(draft);

  // ── @codebase detection ───────────────────────────────────────────
  // True when the draft contains a completed `@codebase <query>` token
  // (i.e. `@codebase` followed by at least one non-whitespace character).
  const codebaseActive = /@codebase\s+\S/.test(deferredDraft);

  // ── @diff token expansion ─────────────────────────────────────────
  // When the draft contains a completed `@diff` token (bare word — not
  // `@diffusion` etc.), fetch `git diff HEAD` and inline it as a fenced
  // code block. The 150ms debounce prevents a fetch on every keystroke
  // while the user is still typing the word.
  const DIFF_MAX_BYTES = 12 * 1024; // 12 KB hard cap
  useEffect(() => {
    const diffPattern = /(^|\s)@diff(\s|$)/;
    if (!diffPattern.test(deferredDraft)) return;
    if (diffExpanding) return; // already fetching

    if (diffExpandTimerRef.current) clearTimeout(diffExpandTimerRef.current);
    diffExpandTimerRef.current = setTimeout(async () => {
      setDiffExpanding(true);
      try {
        const rawDiff = await window.api.git.getDiff();
        let diffContent: string;
        if (!rawDiff || rawDiff.trim() === '') {
          diffContent = '(working tree clean — no diff)';
        } else {
          const encoder = new TextEncoder();
          const bytes = encoder.encode(rawDiff).length;
          if (bytes > DIFF_MAX_BYTES) {
            const sliced = encoder.encode(rawDiff).slice(0, DIFF_MAX_BYTES);
            diffContent = `${new TextDecoder().decode(sliced)}\n... (truncated; ${bytes - DIFF_MAX_BYTES} more chars)`;
          } else {
            diffContent = rawDiff;
          }
        }
        const replacement = `\`\`\`\ndiff\n${diffContent}\n\`\`\``;
        // Preserve any leading/trailing whitespace around the token.
        const next = deferredDraft.replace(/(^|\s)@diff(\s|$)/, (_match, pre, post) => `${pre}${replacement}${post}`);
        setDraft(next);
      } catch (err) {
        flashError(`@diff failed: ${err instanceof Error ? err.message : String(err)}`);
        // Leave the @diff token in place so the user can see what went wrong.
      } finally {
        setDiffExpanding(false);
      }
    }, 150);

    return () => {
      if (diffExpandTimerRef.current) clearTimeout(diffExpandTimerRef.current);
    };
    // diffExpanding is intentionally omitted — it's an in-flight guard, not
    // a reactive trigger. Only deferredDraft drives re-runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deferredDraft]);

  // ── @error token expansion ────────────────────────────────────────
  // When the draft contains a bare `@error` token, walk the current chat
  // store in reverse for the most recent failed tool call (isError, or
  // status==='error', or success-with-error-keyword) and inject its
  // result as a fenced markdown block. 150ms debounce so we don't
  // replace mid-typing.
  const ERROR_MAX_BYTES = 2 * 1024;
  useEffect(() => {
    const pattern = /(^|\s)@error(\s|$)/;
    if (!pattern.test(deferredDraft)) return;

    if (errorExpandTimerRef.current) clearTimeout(errorExpandTimerRef.current);
    errorExpandTimerRef.current = setTimeout(() => {
      const { turns, toolCalls } = useChat.getState();
      let failed: { name: string; result: string } | null = null;
      outer: for (let i = turns.length - 1; i >= 0; i--) {
        const t = turns[i];
        if (!t || t.kind !== 'assistant') continue;
        const ids = t.turn.toolCallIds;
        for (let j = ids.length - 1; j >= 0; j--) {
          const id = ids[j];
          if (!id) continue;
          const tool = toolCalls[id];
          if (!tool || tool.result === undefined) continue;
          const r = String(tool.result);
          const looksError =
            tool.isError === true ||
            tool.status === 'error' ||
            (tool.status === 'success' && /\b(error|failed)\b/i.test(r));
          if (looksError) {
            failed = { name: tool.name, result: r };
            break outer;
          }
        }
      }
      if (!failed) {
        flashError('@error: no recent failed tool call in this chat');
        return;
      }
      let body = failed.result;
      if (body.length > ERROR_MAX_BYTES) {
        body = `${body.slice(0, ERROR_MAX_BYTES)}\n... (truncated; ${body.length - ERROR_MAX_BYTES} more chars)`;
      }
      const replacement = `Last error from \`${failed.name}\`:\n\`\`\`\n${body}\n\`\`\``;
      const next = deferredDraft.replace(pattern, (_match, pre, post) => `${pre}${replacement}${post}`);
      setDraft(next);
    }, 150);

    return () => {
      if (errorExpandTimerRef.current) clearTimeout(errorExpandTimerRef.current);
    };
  }, [deferredDraft]);

  // ── @last + @assistant token expansion ────────────────────────────
  // `@last` injects the most recent USER message text; `@assistant`
  // injects the most recent ASSISTANT message text. Both drawn from
  // useChat.turns. Capped to keep prompts manageable. 150ms debounce.
  const TURN_RECALL_MAX_BYTES = 4 * 1024;
  useEffect(() => {
    const lastPattern = /(^|\s)@last(\s|$)/;
    const asstPattern = /(^|\s)@assistant(\s|$)/;
    const wantLast = lastPattern.test(deferredDraft);
    const wantAsst = asstPattern.test(deferredDraft);
    if (!wantLast && !wantAsst) return;

    if (turnRecallExpandTimerRef.current) clearTimeout(turnRecallExpandTimerRef.current);
    turnRecallExpandTimerRef.current = setTimeout(() => {
      const { turns } = useChat.getState();
      let next = deferredDraft;

      if (wantLast) {
        let lastUserText: string | null = null;
        for (let i = turns.length - 1; i >= 0; i--) {
          const t = turns[i];
          if (t && t.kind === 'user') {
            lastUserText = t.turn.text;
            break;
          }
        }
        if (lastUserText === null) {
          flashError('@last: no previous user message in this chat');
          return;
        }
        const body = lastUserText.length > TURN_RECALL_MAX_BYTES
          ? `${lastUserText.slice(0, TURN_RECALL_MAX_BYTES)}\n... (truncated)`
          : lastUserText;
        const replacement = `Previous user message:\n> ${body.replace(/\n/g, '\n> ')}`;
        next = next.replace(lastPattern, (_match, pre, post) => `${pre}${replacement}${post}`);
      }

      if (wantAsst) {
        let lastAsstText: string | null = null;
        for (let i = turns.length - 1; i >= 0; i--) {
          const t = turns[i];
          if (t && t.kind === 'assistant') {
            lastAsstText = t.turn.text;
            break;
          }
        }
        if (lastAsstText === null) {
          flashError('@assistant: no previous assistant message in this chat');
          return;
        }
        const body = lastAsstText.length > TURN_RECALL_MAX_BYTES
          ? `${lastAsstText.slice(0, TURN_RECALL_MAX_BYTES)}\n... (truncated)`
          : lastAsstText;
        const replacement = `Previous assistant response:\n${body}`;
        next = next.replace(asstPattern, (_match, pre, post) => `${pre}${replacement}${post}`);
      }

      if (next !== deferredDraft) setDraft(next);
    }, 150);

    return () => {
      if (turnRecallExpandTimerRef.current) clearTimeout(turnRecallExpandTimerRef.current);
    };
  }, [deferredDraft]);

  // ── @memory <id> / @rule <name> token expansion ───────────────────
  // Fetch a single memory entry or rule by id and inline its body as a
  // fenced block. 200ms debounce + in-flight guard.
  useEffect(() => {
    const memoryPattern = /(^|\s)@memory\s+([^\s]+)(\s|$)/;
    const rulePattern = /(^|\s)@rule\s+([^\s]+)(\s|$)/;
    const memMatch = memoryPattern.exec(deferredDraft);
    const ruleMatch = rulePattern.exec(deferredDraft);
    if (!memMatch && !ruleMatch) return;
    if (resourceFetching) return;

    if (resourceFetchTimerRef.current) clearTimeout(resourceFetchTimerRef.current);
    resourceFetchTimerRef.current = setTimeout(async () => {
      setResourceFetching(true);
      try {
        let next = deferredDraft;
        if (memMatch) {
          const id = memMatch[2]!;
          const entry = await window.api.memory.get(id).catch(() => null);
          if (!entry) {
            flashError(`@memory: no entry "${id}"`);
            return;
          }
          const replacement = `Memory \`${entry.id}\` (${entry.type}):\n${entry.body}`;
          next = next.replace(memoryPattern, (_m, pre, post) => `${pre}${replacement}${post}`);
        }
        if (ruleMatch) {
          const id = ruleMatch[2]!;
          const rule = await window.api.rules.get(id).catch(() => null);
          if (!rule) {
            flashError(`@rule: no rule "${id}"`);
            return;
          }
          const replacement = `Rule \`${rule.id}\` (${rule.name}):\n${rule.body}`;
          next = next.replace(rulePattern, (_m, pre, post) => `${pre}${replacement}${post}`);
        }
        if (next !== deferredDraft) setDraft(next);
      } finally {
        setResourceFetching(false);
      }
    }, 200);

    return () => {
      if (resourceFetchTimerRef.current) clearTimeout(resourceFetchTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deferredDraft]);

  // ── @todo token expansion ─────────────────────────────────────────
  // Uses workspace.search() to locate TODO / FIXME / XXX comments and
  // inlines the top hits as a markdown list. 250ms debounce + guard.
  useEffect(() => {
    const pattern = /(^|\s)@todo(\s|$)/;
    if (!pattern.test(deferredDraft)) return;
    if (todoExpanding) return;

    if (todoExpandTimerRef.current) clearTimeout(todoExpandTimerRef.current);
    todoExpandTimerRef.current = setTimeout(async () => {
      setTodoExpanding(true);
      try {
        const results = await window.api.workspace
          .search({ pattern: '\\b(TODO|FIXME|XXX)\\b' })
          .catch(() => []);
        if (!results || results.length === 0) {
          flashError('@todo: no TODO / FIXME / XXX markers in workspace');
          return;
        }
        const shown = results.slice(0, 25);
        const lines = shown.map((hit) => {
          const text = (hit.preview ?? '').trim().slice(0, 140);
          return `- \`${hit.path}:${hit.line}\` — ${text}`;
        });
        const more = results.length > shown.length ? `\n\n(+${results.length - shown.length} more)` : '';
        const replacement = `Open TODOs (${results.length}):\n${lines.join('\n')}${more}`;
        const next = deferredDraft.replace(pattern, (_m, pre, post) => `${pre}${replacement}${post}`);
        setDraft(next);
      } finally {
        setTodoExpanding(false);
      }
    }, 250);

    return () => {
      if (todoExpandTimerRef.current) clearTimeout(todoExpandTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deferredDraft]);

  // ── @scope token expansion ────────────────────────────────────────
  // Replaces the bare `@scope` token with the current chat's pinned scope
  // text (set via /scope). Silently no-ops when no scope is set so the
  // user sees their typed @scope stay in place — they can /scope it
  // first, then re-issue the message.
  useEffect(() => {
    const pattern = /(^|\s)@scope(\s|$)/;
    if (!pattern.test(deferredDraft)) return;
    const scope = activeChatId
      ? useScope.getState().get(activeChatId).trim()
      : '';
    if (!scope) {
      flashError('@scope: no scope set on this chat — try /scope <text>');
      return;
    }
    const next = deferredDraft.replace(pattern, (_match, pre, post) =>
      `${pre}_Scope: ${scope}_${post}`
    );
    if (next !== deferredDraft) setDraft(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deferredDraft]);

  // ── @chat <id-prefix> token expansion ─────────────────────────────
  // Inline the recent transcript of another saved chat. The id prefix
  // matches against ChatSession.id (uuid-ish); first match wins. Caps
  // the inlined transcript at ~4 KB to bound the prompt budget.
  useEffect(() => {
    const pattern = /(^|\s)@chat\s+([a-zA-Z0-9_-]+)(\s|$)/;
    const match = pattern.exec(deferredDraft);
    if (!match) return;
    if (chatRecallExpanding) return;

    if (chatRecallExpandTimerRef.current) clearTimeout(chatRecallExpandTimerRef.current);
    chatRecallExpandTimerRef.current = setTimeout(async () => {
      setChatRecallExpanding(true);
      try {
        const prefix = match[2]!.toLowerCase();
        const sessions = useChatSessions.getState().sessions;
        const target = sessions.find((s) => s.id.toLowerCase().startsWith(prefix));
        if (!target) {
          flashError(`@chat: no session matches "${prefix}"`);
          return;
        }
        let history;
        try {
          history = await window.api.chatSessions.getHistory(target.id);
        } catch (err) {
          flashError(`@chat: ${err instanceof Error ? err.message : String(err)}`);
          return;
        }
        const CAP = 4 * 1024;
        const lines: string[] = [`Chat \`${target.title}\` (${target.id.slice(0, 8)}):`];
        let totalLen = lines[0]!.length;
        for (const turn of history) {
          if (turn.kind !== 'user' && turn.kind !== 'assistant') continue;
          const header = turn.kind === 'user' ? 'You' : 'Vellum';
          const body = turn.text.trim();
          if (!body) continue;
          const snippet = body.length > 400 ? `${body.slice(0, 400)}…` : body;
          const piece = `\n\n**${header}:** ${snippet}`;
          if (totalLen + piece.length > CAP) {
            lines.push('\n\n_(transcript truncated — load full via /run-recipe or read_chat tool)_');
            break;
          }
          lines.push(piece);
          totalLen += piece.length;
        }
        const replacement = lines.join('');
        const next = deferredDraft.replace(pattern, (_m, pre, post) => `${pre}${replacement}${post}`);
        if (next !== deferredDraft) setDraft(next);
      } finally {
        setChatRecallExpanding(false);
      }
    }, 200);

    return () => {
      if (chatRecallExpandTimerRef.current) clearTimeout(chatRecallExpandTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deferredDraft]);

  // ── @symbol token expansion ───────────────────────────────────────
  // When the draft contains a completed `@symbol <name>` token (name is
  // at least one non-whitespace character), call LSP workspaceSymbol and
  // replace the token with the top-3 results as a markdown block.
  // 200ms debounce — matches the spec requirement and avoids triggering
  // mid-word while the user is still typing the symbol name.
  //
  // tsserver kind strings (already human-readable — no numeric mapping needed):
  // "function" | "class" | "method" | "var" | "const" | "interface" |
  // "enum" | "type" | "module" | "alias" | "let" | "parameter" | …
  // We capitalise the first letter for display polish.
  useEffect(() => {
    const symbolPattern = /(^|\s)@symbol\s+([^\s]+)(\s|$)/;
    const match = symbolPattern.exec(deferredDraft);
    if (!match) return;
    if (symbolExpanding) return; // already in-flight

    const symbolName = match[2]!;

    if (symbolExpandTimerRef.current) clearTimeout(symbolExpandTimerRef.current);
    symbolExpandTimerRef.current = setTimeout(async () => {
      setSymbolExpanding(true);
      try {
        const results = await window.api.lsp.workspaceSymbol(symbolName);
        if (!results || results.length === 0) {
          flashError(`No symbol named "${symbolName}"`);
          // Leave the token in place — user can correct the name.
          return;
        }

        const top = results.slice(0, 3);
        const lines = top.map((sym) => {
          const kindDisplay = sym.kind
            ? sym.kind.charAt(0).toUpperCase() + sym.kind.slice(1)
            : 'Symbol';
          // path is absolute; show just the last two segments for readability.
          const displayPath = sym.path.replace(/\\/g, '/').split('/').slice(-2).join('/');
          return `- \`${displayPath}:${sym.line}\` — ${kindDisplay} \`${sym.name}\``;
        });

        const header = top.length === 1
          ? `Symbol \`${top[0]!.name}\` (${top[0]!.kind ?? 'symbol'}):`
          : `Symbol \`${symbolName}\` — top ${top.length} matches:`;

        const replacement = `${header}\n${lines.join('\n')}`;

        const next = deferredDraft.replace(
          /(^|\s)@symbol\s+([^\s]+)(\s|$)/,
          (_m, pre, _name, post) => `${pre}${replacement}${post}`
        );
        setDraft(next);
      } catch (err) {
        flashError(`@symbol failed: ${err instanceof Error ? err.message : String(err)}`);
        // Leave the token — user can retry.
      } finally {
        setSymbolExpanding(false);
      }
    }, 200);

    return () => {
      if (symbolExpandTimerRef.current) clearTimeout(symbolExpandTimerRef.current);
    };
    // symbolExpanding is an in-flight guard, not a reactive trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deferredDraft]);

  // ── @web <url> token rewrite ──────────────────────────────────────
  // No renderer-side fetch: the token is rewritten into a model-facing
  // instruction so the agent's web_fetch_markdown tool does the actual
  // download autonomously during its next turn. This keeps the fetch
  // logic centralised in the agent's tool registry instead of bypassing
  // its permission / audit / redaction pipeline.
  useEffect(() => {
    const webPattern = /(^|\s)@web\s+(https?:\/\/[^\s]+)(\s|$)/;
    if (!webPattern.test(deferredDraft)) return;

    if (webExpandTimerRef.current) clearTimeout(webExpandTimerRef.current);
    webExpandTimerRef.current = setTimeout(() => {
      const next = deferredDraft.replace(
        /(^|\s)@web\s+(https?:\/\/[^\s]+)(\s|$)/,
        (_m, pre, url, post) =>
          `${pre}Use the \`web_fetch_markdown\` tool to fetch <${url}> and base your answer on its content.${post}`
      );
      if (next !== deferredDraft) setDraft(next);
    }, 150);

    return () => {
      if (webExpandTimerRef.current) clearTimeout(webExpandTimerRef.current);
    };
  }, [deferredDraft]);

  // Auto-grow up to ~14 lines (280px). The "auto" + scrollHeight pattern
  // forces a synchronous layout in the keystroke event handler — the single
  // most expensive thing the browser can do. Two fixes:
  //   1. Defer to the next animation frame so the keystroke commits to the
  //      DOM first; the relayout is batched with paint instead of blocking it.
  //   2. Skip the write when the height already matches — avoids a redundant
  //      style mutation that would trigger another layout pass downstream.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let raf = 0;
    raf = requestAnimationFrame(() => {
      const prev = el.style.height;
      el.style.height = 'auto';
      const target = `${Math.min(el.scrollHeight, 280)}px`;
      if (target === prev) {
        el.style.height = prev;
      } else {
        el.style.height = target;
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [draft]);

  // Slash / mention / diff detection run against the deferred draft, off the
  // keystroke critical path. With a typical 5–10ms keystroke commit budget,
  // this lets React paint each character first and update the dropdowns
  // afterwards — no perceptible lag while typing fast.
  useEffect(() => {
    setDiffDetected(looksLikeDiff(deferredDraft));
    updateSlashState(deferredDraft);
    if (!deferredDraft.startsWith('/') || mentionOpen) {
      const cursor = ref.current?.selectionStart ?? deferredDraft.length;
      updateMentionState(deferredDraft, cursor);
    }
    if (mentionOpen) {
      setSlashOpen(false);
    }
    // mentionOpen / updaters are stable — only deferredDraft drives reruns
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deferredDraft]);

  // ── Slash detection ─────────────────────────────────────────────
  // Only fire for content that starts at position 0.
  const updateSlashState = useCallback((value: string): void => {
    if (!value.startsWith('/')) {
      setSlashOpen(false);
      setSlashQuery('');
      return;
    }
    // Leading word = everything between the "/" and the first space.
    const firstSpace = value.indexOf(' ');
    const word = firstSpace === -1 ? value.slice(1) : value.slice(1, firstSpace);
    // If there's already a space, the user has typed args — keep dropdown
    // closed (they've committed to a command) unless there are zero chars
    // in the word (bare "/" with a space = not a command invocation).
    if (firstSpace !== -1 && word.length === 0) {
      setSlashOpen(false);
      return;
    }
    if (firstSpace !== -1) {
      // Word is committed; args are being typed — dropdown stays closed.
      setSlashOpen(false);
      return;
    }
    setSlashQuery(word);
    setSlashOpen(true);
  }, []);

  // ── Mention (@) detection ────────────────────────────────────────
  // Scans backwards from cursor position for an `@` trigger not
  // immediately followed by whitespace. Only one popover open at a time.
  const updateMentionState = useCallback(
    (value: string, cursorPos: number): void => {
      // Walk back from cursor to find a bare `@`.
      let triggerIdx = -1;
      for (let i = cursorPos - 1; i >= 0; i--) {
        const ch = value.charAt(i);
        if (ch === '@') {
          // Found a candidate — ignore if immediately preceded by a
          // non-whitespace character (e.g. user typed `foo@bar`, which
          // is an email, not a mention).
          const before = i > 0 ? value.charAt(i - 1) : ' ';
          if (/\s/.test(before) || i === 0) {
            triggerIdx = i;
          }
          break;
        }
        // Stop scanning if we hit whitespace — the `@` is too far back.
        if (/\s/.test(ch)) break;
      }

      if (triggerIdx === -1) {
        setMentionOpen(false);
        setMentionQuery('');
        mentionStartRef.current = -1;
        return;
      }

      const query = value.slice(triggerIdx + 1, cursorPos);
      // If the query contains a space we've left the mention token.
      if (/\s/.test(query)) {
        setMentionOpen(false);
        setMentionQuery('');
        mentionStartRef.current = -1;
        return;
      }

      mentionStartRef.current = triggerIdx;
      setMentionQuery(query);
      setMentionOpen(true);
    },
    []
  );

  const acceptMention = (filePath: string | typeof CODEBASE_MENTION): void => {
    const el = ref.current;
    const triggerIdx = mentionStartRef.current;
    if (triggerIdx === -1) return;

    const cursorPos = el?.selectionStart ?? draft.length;

    if (filePath === CODEBASE_MENTION) {
      // Insert `@codebase ` and leave cursor after it so the user types the query.
      const token = '@codebase ';
      const next = draft.slice(0, triggerIdx) + token + draft.slice(cursorPos);
      setDraft(next);
      setMentionOpen(false);
      setMentionQuery('');
      mentionStartRef.current = -1;
      requestAnimationFrame(() => {
        el?.focus();
        const newCursor = triggerIdx + token.length;
        if (el) el.selectionStart = el.selectionEnd = newCursor;
      });
      return;
    }

    // Replace from `@` up to the current cursor with `@<full-path> `.
    const token = `@${filePath} `;
    const next = draft.slice(0, triggerIdx) + token + draft.slice(cursorPos);
    setDraft(next);
    setMentionOpen(false);
    setMentionQuery('');
    mentionStartRef.current = -1;

    requestAnimationFrame(() => {
      el?.focus();
      const newCursor = triggerIdx + token.length;
      if (el) el.selectionStart = el.selectionEnd = newCursor;
    });
  };

  // ── Attachment ingestion ──────────────────────────────────────────

  const flashError = (msg: string): void => {
    setCmdError(msg);
    if (errorTimerRef.current) clearTimeout(errorTimerRef.current);
    errorTimerRef.current = setTimeout(() => setCmdError(null), 2000);
  };

  const ingestFiles = useCallback(async (files: FileList | File[]): Promise<void> => {
    const arr = Array.from(files);
    const results = await Promise.all(arr.map(readFileAsAttachment));
    const accepted: Attachment[] = [];
    let rejected = 0;
    for (const r of results) {
      if (r === 'rejected') { rejected++; } else { accepted.push(r); }
    }
    if (rejected > 0) {
      flashError(`${rejected} file${rejected > 1 ? 's' : ''} skipped — only images and text files under 256 KB are supported.`);
    }
    if (accepted.length > 0) {
      setAttachments((prev) => [...prev, ...accepted]);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const removeAttachment = (id: string): void => {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  };

  // ── Drag-drop ────────────────────────────────────────────────────

  const onDragEnter = (e: React.DragEvent): void => {
    e.preventDefault();
    dragCounterRef.current++;
    if (dragCounterRef.current === 1) setDragging(true);
  };

  const onDragLeave = (e: React.DragEvent): void => {
    e.preventDefault();
    dragCounterRef.current--;
    if (dragCounterRef.current === 0) setDragging(false);
  };

  const onDragOver = (e: React.DragEvent): void => {
    e.preventDefault();
  };

  const onDrop = (e: React.DragEvent): void => {
    e.preventDefault();
    dragCounterRef.current = 0;
    setDragging(false);

    // OS-level drop (drag from Finder/Explorer or screenshot paste): browser
    // exposes File objects directly. Most attachments arrive this way.
    if (e.dataTransfer.files.length > 0) {
      void ingestFiles(e.dataTransfer.files);
      return;
    }

    // Internal drop: payload is a workspace-relative path as text/plain
    // (e.g. from the file picker). The DataTransfer's `files` array stays
    // empty for in-app drags, so we read the file ourselves through the IPC
    // bridge and attach its content.
    const internalPath = e.dataTransfer.getData('text/plain');
    if (internalPath && internalPath.trim().length > 0) {
      void ingestWorkspacePath(internalPath.trim());
    }
  };

  const ingestWorkspacePath = useCallback(async (relPath: string): Promise<void> => {
    try {
      const opened = await window.api.editor.openFile(relPath);
      // Skip if we already attached this file (drag fired twice, etc.).
      const name = relPath.replace(/\\/g, '/').split('/').pop() ?? relPath;
      const id = `ws:${relPath}`;
      setAttachments((prev) => {
        if (prev.some((a) => a.id === id)) return prev;
        const att: Attachment = {
          id,
          kind: 'file',
          name,
          content: opened.content,
          size: new Blob([opened.content]).size
        };
        return [...prev, att];
      });
    } catch (err) {
      flashError(`Couldn't read ${relPath}: ${err instanceof Error ? err.message : String(err)}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Paste handler ────────────────────────────────────────────────

  const onPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>): void => {
    const imageItems = Array.from(e.clipboardData.items).filter(
      (item) => item.kind === 'file' && item.type.startsWith('image/')
    );
    if (imageItems.length > 0) {
      e.preventDefault();
      const files = imageItems.map((item) => item.getAsFile()).filter((f): f is File => f !== null);
      void ingestFiles(files);
      return;
    }

    // Secret detection — if the pasted text looks like an API key, GitHub
    // token, AWS access key, or PEM private key, block the paste and warn.
    // Defer to a confirm() so the user can still choose to proceed (some
    // workflows legitimately paste their own keys into chat for context).
    const pastedText = e.clipboardData.getData('text/plain');
    if (!pastedText) return;
    const secretKind = detectSecret(pastedText);
    if (secretKind) {
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart ?? draft.length;
      const end = el.selectionEnd ?? draft.length;
      void (async () => {
        const ok = await confirmDialog({
          title: 'Possible secret detected in paste',
          body: `The clipboard appears to contain a ${secretKind}. Pasting it into chat would put it in your local history and (when sent) the LLM provider's logs. Paste anyway?`,
          confirmLabel: 'Paste anyway',
          cancelLabel: 'Discard',
          danger: true,
        });
        if (!ok) return;
        const next = draft.slice(0, start) + pastedText + draft.slice(end);
        setDraft(next);
        requestAnimationFrame(() => {
          try { el.selectionStart = el.selectionEnd = start + pastedText.length; } catch {}
        });
      })();
      return;
    }

    // Auto-fence pasted multi-line code: when the clipboard text looks like
    // code (≥3 lines, ≥80 chars, and matches a few language-ish signals),
    // wrap it in ``` so the model sees structured code instead of a smeared
    // blob. Skip when the user is already inside a fence in their current
    // draft — overlapping fences would break the markdown.
    if (pastedText.length < 80) return;
    const lines = pastedText.split(/\r?\n/);
    if (lines.length < 3) return;

    const hasCodeSignals =
      /[{}();]/.test(pastedText) ||
      /^\s{2,}\S/m.test(pastedText) ||                      // indented blocks
      /^(import|from|const|let|var|function|class|def|fn|use|package|public|private|return|if|for|while)\b/m.test(pastedText) ||
      /^[ \t]*\w+\s*=\s*/m.test(pastedText) ||              // assignment lines
      /^\s*#include|^\s*#define/m.test(pastedText);
    if (!hasCodeSignals) return;

    // Don't double-wrap if we're already inside an unclosed fence in the draft.
    const fenceCount = (draft.match(/```/g) ?? []).length;
    if (fenceCount % 2 !== 0) return;

    // Crude language guess for the fence marker — shiki / markdown renderers
    // ignore unknown specifiers, so an off-by-one is harmless.
    const guess =
      /\b(import|from|const|let|var|function|class|interface|type|enum|export|async|await)\b/.test(pastedText)
        ? (/\bjsx|tsx|<[A-Z]\w+/.test(pastedText) ? 'tsx' : 'ts')
        : /^\s*def |->/.test(pastedText) ? 'py'
        : /^\s*func \w|package main/.test(pastedText) ? 'go'
        : /^\s*fn \w|impl |let mut/.test(pastedText) ? 'rs'
        : /^#!\/|^\s*echo \b/.test(pastedText) ? 'sh'
        : '';

    e.preventDefault();
    const el = e.currentTarget;
    const start = el.selectionStart ?? draft.length;
    const end = el.selectionEnd ?? draft.length;
    const fenced = `\`\`\`${guess}\n${pastedText.replace(/\n+$/, '')}\n\`\`\`\n`;
    const next = draft.slice(0, start) + fenced + draft.slice(end);
    setDraft(next);
    // Restore caret just past the closing fence.
    requestAnimationFrame(() => {
      const ref = el;
      try {
        ref.selectionStart = ref.selectionEnd = start + fenced.length;
      } catch {
        /* mounted/read-only edge case — caret will reset on next render */
      }
    });
  };

  // ── Send ─────────────────────────────────────────────────────────

  const send = (): void => {
    const text = draft.trim();
    const hasContent = !!text || attachments.length > 0;
    if (!hasContent) return;

    // Mid-run steering: while the agent is working, Enter queues the message —
    // main injects it at the next iteration boundary and the timeline gets the
    // bubble via the 'user-injected' event (so no local appendUserTurn here).
    if (busy) {
      // Steering text goes straight into the model's context, so it needs the
      // same sticky-scope note a normal send gets. The injected timeline
      // bubble echoes the scoped text — acceptable transparency.
      const scoped = applyScope(activeChatId, text);
      let payload: string | RichContentBlock[];
      if (attachments.length === 0) {
        payload = scoped;
      } else {
        const blocks: RichContentBlock[] = [];
        const messageText = buildMessageText(scoped, attachments);
        if (messageText) blocks.push({ type: 'text', text: messageText });
        for (const att of attachments) {
          if (att.kind === 'image') {
            blocks.push({
              type: 'image',
              source: { type: 'base64', media_type: att.mediaType, data: att.base64 }
            });
          }
        }
        payload = blocks;
      }
      void window.api.chat.queueUserMessage(payload).then(({ queued }) => {
        if (queued) {
          incrementQueuedSteering();
          return;
        }
        // The turn ended between the busy check and the queue call — fall
        // back to a normal send so the message isn't dropped.
        appendUserTurn(text || '[attachment]');
        if (typeof payload === 'string') {
          host.send({ type: 'send-message', text: payload });
        } else {
          host.send({ type: 'send-rich-message', blocks: payload });
        }
      });
      lsRemove(draftStorageKey(activeChatId));
      setDraft('');
      historyPosRef.current = -1;
      setAttachments([]);
      return;
    }

    // API-key guard. Provider setup lives in Settings, not onboarding, so a
    // user can reach the composer with no key. Nudge them to Settings instead
    // of firing a request that would just fail.
    if (!configuredProviders.includes(provider)) {
      flashError(`Add a ${provider} API key in Settings to start chatting.`);
      window.dispatchEvent(new CustomEvent('vlm:open-settings', { detail: { tab: 'providers' } }));
      return;
    }

    // Vision guard.
    const hasImages = attachments.some((a) => a.kind === 'image');
    if (hasImages && !isVisionCapable(model)) {
      flashError('This model doesn\'t support image inputs. Switch to a vision-capable model (claude-*, gpt-4o, gemini-1.5+).');
      return;
    }

    // Build display text for user turn.
    const displayParts: string[] = [];
    if (text) displayParts.push(text);
    for (const att of attachments) {
      if (att.kind === 'file') displayParts.push(`[file: ${att.name}]`);
      else displayParts.push(`[image: ${att.name}]`);
    }
    appendUserTurn(displayParts.join('\n'));

    // Per-chat scope sticky: prepend the saved scope note to the outgoing
    // text so the agent sees it on every turn, without polluting the
    // rendered user-turn display.
    const scopedText = applyScope(activeChatId, text);
    // "Plan first" toggle: wrap the outgoing text so the agent writes a plan
    // ending in [PLAN_READY] and waits for approval before it touches files.
    // Display text (appendUserTurn above) stays the raw prompt.
    const outgoing = planFirst ? planFirstPrompt(scopedText) : scopedText;

    if (attachments.length === 0) {
      host.send({ type: 'send-message', text: outgoing });
    } else {
      // Build RichContentBlock array.
      const blocks: RichContentBlock[] = [];
      // Text block first (may be empty if only attachments).
      const messageText = buildMessageText(outgoing, attachments);
      if (messageText) blocks.push({ type: 'text', text: messageText });
      // Image blocks.
      for (const att of attachments) {
        if (att.kind === 'image') {
          blocks.push({
            type: 'image',
            source: { type: 'base64', media_type: att.mediaType, data: att.base64 }
          });
        }
      }
      host.send({ type: 'send-rich-message', blocks });
    }

    // Clear the persisted draft now that the message has been dispatched.
    lsRemove(draftStorageKey(activeChatId));
    setDraft('');
    historyPosRef.current = -1;
    setAttachments([]);
    setPlanFirst(false);
  };

  const executeSlashCommand = async (cmd: SlashCommand, rawArgs: string): Promise<void> => {
    setSlashOpen(false);
    await cmd.handler({
      rawArgs,
      closeDropdown: () => setSlashOpen(false),
      clearDraft: () => {
        setDraft('');
        setSlashOpen(false);
        setSlashQuery('');
      }
    });
    // Return focus to textarea after any async work.
    requestAnimationFrame(() => ref.current?.focus());
  };

  const handleDropdownSelect = (cmd: SlashCommand): void => {
    setSlashOpen(false);
    if (cmd.args && cmd.args.length > 0) {
      // Insert command name + space so the user can type args.
      const inserted = `/${cmd.id} `;
      setDraft(inserted);
      setSlashQuery('');
      requestAnimationFrame(() => {
        const el = ref.current;
        if (!el) return;
        el.focus();
        el.selectionStart = el.selectionEnd = inserted.length;
      });
    } else {
      // No args needed — execute immediately.
      void executeSlashCommand(cmd, '');
    }
  };

  // Replace the composer with a recalled history entry and park the caret at
  // its end (shared by the ↑ and ↓ recall paths below).
  const applyHistoryDraft = (text: string): void => {
    setDraft(text);
    requestAnimationFrame(() => {
      const el = ref.current;
      if (!el) return;
      el.focus();
      try { el.selectionStart = el.selectionEnd = el.value.length; } catch { /* unmounted */ }
    });
  };

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    // ── Mention dropdown navigation (higher priority than slash) ────
    if (mentionOpen) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        mentionNavRef.current?.navigate(1);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        mentionNavRef.current?.navigate(-1);
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        mentionNavRef.current?.confirm();
        return;
      }
      if (e.key === 'Tab') {
        // Tab inserts the highlighted mention without submitting.
        e.preventDefault();
        mentionNavRef.current?.confirm();
        return;
      }
      if (e.key === 'Escape') {
        setMentionOpen(false);
        return;
      }
    }

    // ── Slash dropdown navigation ────────────────────────────────
    if (slashOpen) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        slashNavRef.current?.navigate(1);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        slashNavRef.current?.navigate(-1);
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        slashNavRef.current?.confirm();
        return;
      }
      if (e.key === 'Tab') {
        // Tab inserts the highlighted slash command without submitting.
        e.preventDefault();
        slashNavRef.current?.confirm();
        return;
      }
      if (e.key === 'Escape') {
        setSlashOpen(false);
        return;
      }
    }

    // ── Session history recall (↑/↓, shell-style) ────────────────
    // ↑ with an empty draft or the caret on the first line recalls the
    // previous user message in this session; ↓ walks forward, restoring the
    // in-progress draft once past the newest entry. A real keystroke
    // (onChange) drops back to live editing.
    if (
      (e.key === 'ArrowUp' || e.key === 'ArrowDown') &&
      !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey
    ) {
      const el = ref.current;
      const caret = el?.selectionStart ?? draft.length;
      const collapsed = el ? el.selectionStart === el.selectionEnd : true;
      const inHistory = historyPosRef.current !== -1;
      const caretOnFirstLine = !draft.slice(0, caret).includes('\n');

      if (e.key === 'ArrowUp' && collapsed && (inHistory || caretOnFirstLine)) {
        const msgs: string[] = [];
        for (const tn of useChat.getState().turns) {
          if (tn.kind === 'user') msgs.push(tn.turn.text);
        }
        if (msgs.length === 0) return;
        e.preventDefault();
        if (!inHistory) stashedDraftRef.current = draft;
        const pos = inHistory ? Math.max(0, historyPosRef.current - 1) : msgs.length - 1;
        historyPosRef.current = pos;
        applyHistoryDraft(msgs[pos] ?? '');
        return;
      }

      if (e.key === 'ArrowDown' && collapsed && inHistory) {
        e.preventDefault();
        const msgs: string[] = [];
        for (const tn of useChat.getState().turns) {
          if (tn.kind === 'user') msgs.push(tn.turn.text);
        }
        const pos = historyPosRef.current + 1;
        if (pos >= msgs.length) {
          historyPosRef.current = -1;
          applyHistoryDraft(stashedDraftRef.current);
        } else {
          historyPosRef.current = pos;
          applyHistoryDraft(msgs[pos] ?? '');
        }
        return;
      }
    }

    // ── Slash command execution on Enter ─────────────────────────
    if (e.key === 'Enter' && !e.shiftKey) {
      const text = draft.trim();
      if (text.startsWith('/')) {
        e.preventDefault();
        const spaceIdx = text.indexOf(' ');
        const cmdName = spaceIdx === -1 ? text.slice(1) : text.slice(1, spaceIdx);
        const rawArgs = spaceIdx === -1 ? '' : text.slice(spaceIdx + 1).trim();
        const cmd = slashCommands.find((c) => c.id === cmdName);
        if (cmd) {
          void executeSlashCommand(cmd, rawArgs);
        } else {
          flashError(`Unknown command: /${cmdName}`);
        }
        return;
      }
      e.preventDefault();
      send();
    }
  };

  const canQueue = busy && (!!draft.trim() || attachments.length > 0);
  const canSend = busy ? canQueue : !!draft.trim() || attachments.length > 0;

  const cancelQueuedSteering = (): void => {
    void window.api.chat.cancelQueuedMessages().then(() => clearQueuedSteering());
  };

  return (
    <div ref={panelRef} className="bg-transparent">
      <div className="mx-auto w-full max-w-[720px] px-3 pb-3 pt-2">
        {resumeSuggested && !busy && (
          <div className="mb-1.5 flex items-center justify-between gap-2 rounded-xl border border-[var(--vlm-soft-border)] bg-[var(--vlm-soft-bg)] px-3 py-1.5">
            <span className="vlm-mono-caps text-text-tertiary">{tt('chat.resumeBanner')}</span>
            <span className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setResumeSuggested(false);
                  appendUserTurn(tt('chat.resumeAction'));
                  host.send({ type: 'send-message', text: t('chat.resumePrompt') });
                }}
                className="vlm-focus-ring vlm-mono-caps rounded-full border border-[var(--vlm-soft-border)] px-2 py-0.5 text-text-primary hover:border-[var(--vlm-soft-border-hover)]"
              >
                {tt('chat.resumeAction')}
              </button>
              <button
                type="button"
                onClick={() => setResumeSuggested(false)}
                className="vlm-focus-ring vlm-mono-caps rounded-full px-2 py-0.5 text-text-muted hover:text-text-secondary"
              >
                {tt('chat.resumeDismiss')}
              </button>
            </span>
          </div>
        )}
        {queuedSteering > 0 && (
          <div className="mb-1.5 flex items-center justify-end gap-2 pr-1">
            <span className="vlm-mono-caps text-text-tertiary">
              {tt('chat.queuedCount', { count: queuedSteering })}
            </span>
            <button
              type="button"
              onClick={cancelQueuedSteering}
              className="vlm-focus-ring vlm-mono-caps rounded-full border border-[var(--vlm-soft-border)] px-2 py-0.5 text-text-secondary [transition:color_160ms_var(--ease-out-soft),border-color_160ms_var(--ease-out-soft)] hover:border-[var(--vlm-soft-border-hover)] hover:text-text-primary"
              title={tt('chat.queuedCancelTitle')}
            >
              {tt('chat.queuedCancel')}
            </button>
          </div>
        )}
        {/*
         * Anchor wrapper — SlashDropdown renders via portal but needs an
         * anchorEl to place itself above. We wrap the whole composer card
         * so the popover aligns to its top edge.
         */}
        <div ref={wrapperRef} className="relative">
          <SlashDropdown
            open={slashOpen}
            query={slashQuery}
            anchorEl={wrapperRef.current}
            onSelect={handleDropdownSelect}
            onOpenChange={setSlashOpen}
            navRef={slashNavRef}
          />
          <MentionDropdown
            open={mentionOpen}
            query={mentionQuery}
            anchorEl={wrapperRef.current}
            onSelect={(item) => {
              if (item === CODEBASE_MENTION) {
                acceptMention(CODEBASE_MENTION);
              } else {
                acceptMention(item.path);
              }
            }}
            onOpenChange={(open) => {
              setMentionOpen(open);
              if (!open) {
                setMentionQuery('');
                mentionStartRef.current = -1;
              }
            }}
            navRef={mentionNavRef}
          />

          {/* Soft composer surface — transparent gray, soft border, large radius */}
          <div
            className={cn(
              'vlm-soft-card-lg relative flex flex-col overflow-hidden',
              dragging &&
                'shadow-[0_0_0_1.5px_rgba(255,255,255,0.22),0_0_28px_-8px_rgba(255,255,255,0.4)]'
            )}
            onDragEnter={onDragEnter}
            onDragLeave={onDragLeave}
            onDragOver={onDragOver}
            onDrop={onDrop}
          >
            {/* @codebase retrieval badge */}
            {codebaseActive && (
              <div
                className="flex items-center gap-1.5 px-[18px] py-2"
                style={{ borderBottom: '1px solid var(--vlm-soft-border)' }}
              >
                <span
                  className="inline-flex items-center gap-1 rounded-[8px] border border-white/10 bg-white/[0.06] px-2 py-0.5 font-mono text-[10px] font-medium text-text-secondary"
                >
                  <svg width="9" height="9" viewBox="0 0 16 16" fill="none" aria-hidden>
                    <circle cx="7" cy="7" r="5" stroke="currentColor" strokeWidth="1.6" />
                    <path d="M11 11l3 3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                  </svg>
                  Will retrieve top 5 matches before sending
                </span>
              </div>
            )}

            {/* @diff expanding badge — shown while git diff is in-flight */}
            {diffExpanding && (
              <div
                className="flex items-center gap-1.5 px-[18px] py-2"
                style={{ borderBottom: '1px solid var(--vlm-soft-border)' }}
              >
                <span
                  className="inline-flex items-center gap-1 rounded-[8px] border border-white/10 bg-white/[0.06] px-2 py-0.5 font-mono text-[10px] font-medium text-text-secondary"
                >
                  <svg width="9" height="9" viewBox="0 0 16 16" fill="none" aria-hidden className="animate-spin">
                    <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.8" strokeDasharray="28" strokeDashoffset="10" strokeLinecap="round" />
                  </svg>
                  Fetching git diff…
                </span>
              </div>
            )}

            {/* @symbol expanding badge — shown while LSP workspace symbol lookup is in-flight */}
            {symbolExpanding && (
              <div
                className="flex items-center gap-1.5 px-[18px] py-2"
                style={{ borderBottom: '1px solid var(--vlm-soft-border)' }}
              >
                <span
                  className="inline-flex items-center gap-1 rounded-[8px] border border-white/10 bg-white/[0.06] px-2 py-0.5 font-mono text-[10px] font-medium text-text-secondary"
                >
                  <svg width="9" height="9" viewBox="0 0 16 16" fill="none" aria-hidden className="animate-spin">
                    <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.8" strokeDasharray="28" strokeDashoffset="10" strokeLinecap="round" />
                  </svg>
                  Looking up symbol…
                </span>
              </div>
            )}

            {/* Diff-as-spec chip */}
            {diffDetected && (
              <div
                className="flex items-center gap-2 px-[18px] py-2"
                style={{ borderBottom: '1px solid var(--vlm-soft-border)' }}
              >
                <button
                  type="button"
                  className="vlm-diff-as-spec-chip flex items-center gap-1.5 rounded-[10px] border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[10px] font-medium text-text-secondary hover:border-white/20 hover:text-text-primary"
                  onClick={() => {
                    const body = draft.trim();
                    const wrapped =
                      `[DIFF_AS_SPEC]\nApply the pattern from this diff to the relevant scope:\n\n${body}`;
                    setDraft(wrapped);
                    setDiffDetected(false);
                    requestAnimationFrame(() => ref.current?.focus());
                  }}
                  title="Treat this diff as a pattern and apply it across the workspace"
                >
                  <svg width="10" height="10" viewBox="0 0 16 16" fill="none" aria-hidden>
                    <path d="M2 4h12M2 8h8M2 12h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                  </svg>
                  Diff detected — Apply as pattern
                </button>
                <button
                  type="button"
                  onClick={() => setDiffDetected(false)}
                  className="ml-auto text-[10px] text-text-muted hover:text-text-tertiary"
                  aria-label="Dismiss diff chip"
                >
                  Dismiss
                </button>
              </div>
            )}

            {/* Image thumbnail row — 60×60 previews for pasted/attached images */}
            {attachments.some((a) => a.kind === 'image') && (
              <div
                className="vlm-image-attachments"
                style={{
                  display: 'flex',
                  flexDirection: 'row',
                  flexWrap: 'nowrap',
                  overflowX: 'auto',
                  gap: '8px',
                  padding: '10px 14px 0',
                  scrollbarWidth: 'none',
                }}
              >
                {(attachments.filter((a) => a.kind === 'image') as AttachmentImage[]).map((img) => (
                  <div
                    key={img.id}
                    className="vlm-image-attachment"
                    style={{
                      position: 'relative',
                      flexShrink: 0,
                      width: '60px',
                      height: '60px',
                      borderRadius: '10px',
                      border: '1px solid var(--vlm-soft-border)',
                      overflow: 'hidden',
                      boxShadow: 'var(--shadow-panel)',
                    }}
                  >
                    <img
                      className="vlm-image-attachment__img"
                      src={`data:${img.mediaType};base64,${img.base64}`}
                      alt={img.name}
                      style={{
                        width: '100%',
                        height: '100%',
                        objectFit: 'cover',
                        display: 'block',
                      }}
                    />
                    <button
                      type="button"
                      className="vlm-image-attachment__remove"
                      onClick={() => removeAttachment(img.id)}
                      aria-label={`Remove ${img.name}`}
                      style={{
                        position: 'absolute',
                        top: '3px',
                        right: '3px',
                        width: '16px',
                        height: '16px',
                        borderRadius: '50%',
                        background: 'rgba(0,0,0,0.72)',
                        border: '1px solid rgba(255,255,255,0.18)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        cursor: 'pointer',
                        color: 'rgba(255,255,255,0.85)',
                        lineHeight: 1,
                        padding: 0,
                      }}
                    >
                      <X style={{ width: '8px', height: '8px' }} strokeWidth={3} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Attachment strip — name/size chips for non-image files only.
                Images get the 60×60 thumbnail row above; a second chip for the
                same image was redundant. */}
            {attachments.some((a) => a.kind !== 'image') && (
              <div className="vlm-attachment-strip">
                {attachments
                  .filter((a) => a.kind !== 'image')
                  .map((att) => (
                    <AttachmentChip key={att.id} att={att} onRemove={() => removeAttachment(att.id)} />
                  ))}
              </div>
            )}

            {/* Drag overlay hint — tinted backdrop + centered tip so the
                drop zone is unambiguous regardless of where the textarea is
                scrolled to. */}
            {dragging && (
              <div
                className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 rounded-[18px]"
                style={{
                  background: 'rgba(20,20,20,0.55)',
                  backdropFilter: 'blur(4px)',
                }}
              >
                <Download size={20} strokeWidth={1.75} className="text-text-secondary" aria-hidden />
                <span className="text-[13px] font-medium tracking-tight text-text-primary">
                  Drop files to attach
                </span>
                <span className="text-[11px] text-text-tertiary">
                  Images, code, anything textual
                </span>
              </div>
            )}

            {/* Restored-draft hint — shown for 4s after mount-restore */}
            {restoredHintVisible && (
              <div className="vlm-restored-draft-hint flex items-center justify-between px-[18px] py-1.5">
                <span className="text-[11px] text-text-muted">
                  {truncated ? 'Restored truncated draft' : 'Restored unsent draft'}
                </span>
                <button
                  type="button"
                  aria-label="Dismiss restored draft hint"
                  onClick={() => setRestoredHintVisible(false)}
                  className="ml-2 shrink-0 text-text-muted transition-colors hover:text-text-secondary"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}

            {/* Composer textarea */}
            <textarea
              ref={ref}
              // Stable hook for code that needs to focus the composer (the
              // ask_followup "edit" path, the feature tour). Querying by
              // placeholder text broke once already when the copy changed.
              data-composer-input=""
              data-tour="chat"
              value={draft}
              onChange={(e) => {
                const value = e.target.value;
                // Hot path — only the store update happens synchronously so
                // the textarea reflects the new char without a cursor jump.
                // Slash / mention / diff detection are non-urgent: a single
                // useEffect below picks them up against the *deferred* value,
                // letting React paint the keystroke first and run the side
                // effects in idle time.
                setDraft(value);
                // A real keystroke exits ↑/↓ history browsing.
                historyPosRef.current = -1;
                // Dismiss the "Restored draft" hint on first new keystroke.
                if (restoredHintVisible) setRestoredHintVisible(false);
              }}
              onKeyDown={onKey}
              onPaste={onPaste}
              rows={3}
              placeholder={busy ? tt('chat.placeholderBusy') : tt('chat.placeholder')}
              className="block w-full resize-none bg-transparent px-[20px] pt-[16px] pb-2 text-[15px] leading-[1.6] text-text-primary outline-none placeholder:text-text-muted"
              style={{ maxHeight: '280px' }}
            />

            {/* Action row (Codex register). Left: + (attach) + agent mode.
               Right: model + mic + send. The @/#// shortcut chips were
               dropped — the user types those characters directly and the
               mention/slash dropdowns still trigger on those keystrokes. */}
            <div className="flex min-w-0 items-center gap-1.5 px-2.5 pb-2.5">
              <AttachPlusButton onFiles={ingestFiles} />
              <PermissionModePill />
              {planFirst && (
                <span
                  className="vlm-plan-armed"
                  title="Plan mode — your next message is sent plan-first for approval. Type or press × to cancel."
                >
                  <span className="vlm-plan-armed__dot" aria-hidden="true" />
                  <ListChecks size={12} strokeWidth={1.75} aria-hidden="true" />
                  Plan mode
                  <button
                    type="button"
                    className="vlm-plan-armed__x"
                    onClick={() => {
                      setPlanFirst(false);
                      void usePermissions.getState().exitPlanMode();
                    }}
                    aria-label="Cancel plan mode"
                  >
                    <X size={11} strokeWidth={2} aria-hidden="true" />
                  </button>
                </span>
              )}

              <div className="min-w-0 flex-1" />

              {busy && (
                <span
                  aria-hidden
                  className="vlm-input-busy-spinner mr-0.5"
                  title="Working…"
                />
              )}

              <EffortPill />
              <ModelPicker className="min-w-0" />

              {showMic && (
                <MicButton
                  isRecording={isRecording}
                  isTranscribing={isTranscribing}
                  busy={busy}
                  onStart={startRecording}
                  onStop={stopRecording}
                />
              )}

              {busy ? (
                <>
                  {canQueue && (
                    <button
                      type="button"
                      onClick={send}
                      className="vlm-focus-ring vlm-press ml-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[var(--vlm-soft-border)] bg-transparent text-text-secondary [transition:background_160ms_var(--ease-out-soft),border-color_160ms_var(--ease-out-soft),color_160ms_var(--ease-out-soft)] hover:border-[var(--vlm-soft-border-hover)] hover:bg-[var(--vlm-soft-bg)] hover:text-text-primary"
                      aria-label="Queue message for the running agent"
                      title="Queue message (Enter)"
                    >
                      <ArrowUp className="h-3.5 w-3.5" strokeWidth={2.5} />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => host.send({ type: 'abort' })}
                    className="vlm-focus-ring vlm-press group ml-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[var(--vlm-soft-border)] bg-[var(--vlm-soft-bg)] text-text-secondary [transition:background_160ms_var(--ease-out-soft),border-color_160ms_var(--ease-out-soft),color_160ms_var(--ease-out-soft)] hover:border-[var(--vlm-soft-border-hover)] hover:bg-[var(--vlm-soft-bg-hover)] hover:text-text-primary"
                    aria-label="Stop generation"
                    title="Stop (Esc)"
                  >
                    <span
                      aria-hidden
                      className="block h-2.5 w-2.5 rounded-[1.5px] bg-current"
                    />
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={send}
                  disabled={!canSend}
                  className={cn(
                    'vlm-focus-ring vlm-press ml-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition-all',
                    canSend
                      ? 'bg-[var(--text-primary)] text-bg-base'
                      : 'cursor-not-allowed bg-bg-elevated text-text-muted'
                  )}
                  aria-label="Send"
                  title="Send (Enter)"
                >
                  <ArrowUp className="h-3.5 w-3.5" strokeWidth={2.5} />
                </button>
              )}
            </div>

            {/* Bound-folder row — internal bottom section of the composer card. */}
            <HubWorkspacePill />
          </div>{/* /composer surface */}
        </div>{/* /wrapperRef */}

        {/* Ambient state — quiet line under the card (context %, diffs, MCP, cost) */}
        <ComposerStatusLine />

        {/* Error flash — shown 2s for unknown commands or file-type rejections */}
        {cmdError && (
          <div
            role="alert"
            aria-live="assertive"
            className="mt-1 px-1 text-[11px]"
            style={{ color: 'var(--danger)' }}
          >
            {cmdError}
          </div>
        )}

      </div>
    </div>
  );
}

// ── Sub-components ─────────────────────────────────────────────────────────

/**
 * EffortPill — reasoning-effort dial (Claude Code "ultrathink" idea in one
 * quiet control). Click cycles low → medium → high; the value persists via
 * AppSettings and the agent reads it per turn (Anthropic: thinking budget
 * off / 4k / 12k; other providers ignore it). Letter-coded to stay small.
 */
const EFFORT_ORDER = ['low', 'medium', 'high'] as const;
type EffortLevel = (typeof EFFORT_ORDER)[number];

const EffortPill = memo(function EffortPill() {
  const [effort, setEffort] = useState<EffortLevel>('medium');

  useEffect(() => {
    void window.api.appSettings
      .get()
      .then((s) => {
        const v = (s as { reasoningEffort?: EffortLevel | null }).reasoningEffort;
        if (v && EFFORT_ORDER.includes(v)) setEffort(v);
      })
      .catch(() => {});
  }, []);

  const cycle = (): void => {
    const next = EFFORT_ORDER[(EFFORT_ORDER.indexOf(effort) + 1) % EFFORT_ORDER.length]!;
    setEffort(next);
    void window.api.appSettings.set({ reasoningEffort: next }).catch(() => {});
  };

  return (
    <button
      type="button"
      className="vlm-ctx-pill shrink-0"
      onClick={cycle}
      title={`Reasoning effort: ${effort} — click to cycle`}
      aria-label={`Reasoning effort ${effort}`}
    >
      <Gauge size={12} strokeWidth={1.75} aria-hidden />
      <span className="font-mono text-[10.5px] uppercase">{effort[0]}</span>
    </button>
  );
});

/**
 * Codex-style "+" attach button — single affordance that opens the native
 * file picker. Replaces the old @/#// chip strip plus the paperclip; the
 * user types @ # / directly in the textarea (their dropdowns still fire),
 * so the toolbar stays uncluttered.
 */
const AttachPlusButton = memo(function AttachPlusButton({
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

function AttachmentChip({ att, onRemove }: { att: Attachment; onRemove: () => void }) {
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
const MicButton = memo(function MicButton({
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
function buildMessageText(userText: string, attachments: Attachment[]): string {
  const parts: string[] = [];
  if (userText.trim()) parts.push(userText.trim());
  for (const att of attachments) {
    if (att.kind === 'file') {
      parts.push(`[file: ${att.name}]\n\`\`\`\n${att.content}\n\`\`\``);
    }
  }
  return parts.join('\n\n');
}

/**
 * Track the rendered width of the input panel so the action row can
 * collapse responsively. Returns the current width (initially 0) and
 * a ref to attach to the element being measured.
 *
 * We start at 0 deliberately — the first render will compute the
 * narrowest possible layout (icon-only pickers, no chips, no mic),
 * then ResizeObserver fires within a frame and we promote to the
 * appropriate breakpoint. This avoids a flash of wide-mode layout
 * inside a narrow panel.
 */
function usePanelWidth(): readonly [number, (el: HTMLDivElement | null) => void] {
  const [width, setWidth] = useState(0);
  const elRef = useRef<HTMLDivElement | null>(null);
  const roRef = useRef<ResizeObserver | null>(null);

  const setRef = (el: HTMLDivElement | null): void => {
    if (elRef.current === el) return;
    if (roRef.current) {
      roRef.current.disconnect();
      roRef.current = null;
    }
    elRef.current = el;
    if (el && typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (entry) setWidth(Math.round(entry.contentRect.width));
      });
      ro.observe(el);
      roRef.current = ro;
      // Seed with current width so the first paint isn't stuck at 0.
      setWidth(Math.round(el.getBoundingClientRect().width));
    }
  };

  // Cleanup on unmount.
  useEffect(() => {
    return () => {
      roRef.current?.disconnect();
      roRef.current = null;
    };
  }, []);

  return [width, setRef] as const;
}
