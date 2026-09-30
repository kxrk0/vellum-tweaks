import { create } from 'zustand';
import type { ProviderErrorKind } from '@shared/types';
import type { AgentEvent, ModeId, ProviderId } from '../lib/types';
import type { ContextBreakdown, ToolDisplay } from '@shared/types';
import type { ModelMetadataMsg } from '../lib/host';
import { reduceChatEvent } from '../lib/chat-reducer';
import { useChatSessions } from './chat-sessions';
import { useGit } from './git';
import { usePR } from './pr';
import { usePreview } from './preview';
import { useReviewNotes } from './review-notes';

export { shouldStartThinkingTimer } from '../lib/chat-reducer';

// ── Draft persistence helpers ──────────────────────────────────────────────

/** localStorage key scoped to a chat session (or the transient no-session state). */
export function draftStorageKey(chatId: string | null): string {
  return chatId ? `vellum.draft.${chatId}` : 'vellum.draft.no-session';
}

/** Safe localStorage wrappers — swallow throws for private-mode / storage quota. */
export function lsGet(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
export function lsSet(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* quota / private mode */ }
}
export function lsRemove(key: string): void {
  try { localStorage.removeItem(key); } catch { /* private mode */ }
}

const DRAFT_KEY_PREFIX = 'vellum.draft.';
const DRAFT_KEY_TRANSIENT = 'vellum.draft.no-session';

/**
 * Drop draft entries whose chat session no longer exists.
 *
 * Drafts are written under `vellum.draft.<chatId>` and only removed on send.
 * When a chat is deleted (right-click → Delete, or /delete) the draft entry
 * remained orphaned in localStorage indefinitely — a slow leak that
 * eventually contended with the 5–10 MB localStorage quota for power users
 * who churn many sessions. Called once after the full session list lands.
 *
 * Returns the number of orphan keys removed (for telemetry/tests).
 */
export function cleanupOrphanDrafts(validChatIds: Set<string>): number {
  if (typeof window === 'undefined' || !window.localStorage) return 0;
  let removed = 0;
  try {
    // Snapshot the keys first — mutating localStorage while iterating shifts
    // indices and causes us to skip neighbours.
    const candidates: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(DRAFT_KEY_PREFIX) && key !== DRAFT_KEY_TRANSIENT) {
        candidates.push(key);
      }
    }
    for (const key of candidates) {
      const chatId = key.slice(DRAFT_KEY_PREFIX.length);
      if (!validChatIds.has(chatId)) {
        localStorage.removeItem(key);
        removed++;
      }
    }
  } catch {
    /* quota / private mode — silently ignore, this is best-effort cleanup */
  }
  return removed;
}

/**
 * Chat store — single source of truth for the rendered conversation.
 *
 * The shape mirrors how the agent reasons:
 *   - turns: a flat array of "turns", each carrying user input and the
 *     assistant response that followed (text + thinking + tool calls).
 *   - toolCalls keyed by id so streaming partial inputs can update them.
 *   - mode/provider/model surface as state so the picker is reactive.
 */

export type ToolStatus = 'pending' | 'running' | 'success' | 'error';

export interface ToolCallView {
  id: string;
  name: string;
  /** Live JSON string accumulated from input_json_delta. Parsed in finalInput. */
  partialJson: string;
  finalInput?: Record<string, unknown>;
  status: ToolStatus;
  result?: string;
  isError?: boolean;
  /** Live stdout tail accumulated from tool-output-chunk while the tool runs
   *  (execute_command). Capped to the last ~16 KB. Lets the card show a live
   *  terminal stream instead of a black-box spinner until completion. */
  liveOutput?: string;
  /** Wall-clock when this call first appeared (tool-use-start). Lets the card
   *  hold its "Creating/Editing …" state briefly even when the whole tool
   *  lifecycle lands in one render. Absent on history-replayed cards. */
  createdAt?: number;
  /** Structured render payload from the tool (live sessions only — not
   *  persisted, so history-replayed cards render from result text instead). */
  display?: ToolDisplay;
}

/** Ordered render block — a text run or a coalesced group of consecutive tool
 *  calls, in the exact order they streamed. Lets the UI place activity in the
 *  conversation flow (model speaks, acts, speaks) instead of hoisting every
 *  tool above or below the answer text. */
export type TurnBlock =
  | { kind: 'text'; text: string }
  | { kind: 'tools'; ids: string[] }
  /** A reasoning run, in the position the model produced it. A turn that
   *  thinks, acts, then thinks again has TWO of these — folding them into one
   *  field, as this store used to, appended the second onto the first and lost
   *  the order the reader is trying to follow. */
  | { kind: 'thinking'; text: string; startedAt: number; endedAt?: number };

export interface AssistantTurn {
  id: string;
  thinking: string;
  text: string;
  toolCallIds: string[];
  /** Ordered body — text runs interleaved with tool groups in stream order.
   *  `text` and `toolCallIds` are kept as flat mirrors for title generation,
   *  retry, token counting, etc.; `body` drives the in-flow render. */
  body: TurnBlock[];
  /** True while the model is still streaming this turn. */
  streaming: boolean;
  /** Reason emitted by stop event, used to drive UI state cleanup. */
  stopReason?: string;
  /** Wall-clock for the first thinking delta — used to render the
   *  "Thought for Xs" badge. */
  thinkingStartedAt?: number;
  /** Wall-clock for when thinking visibly ended (first non-thinking
   *  event arrived, or the turn ended). */
  thinkingEndedAt?: number;
  /** Error message from the host (network failure, auth, model
   *  rejected, etc). When set, AssistantMessage renders an inline
   *  error pill instead of the empty placeholder so the user knows
   *  something actually went wrong. */
  error?: string;
  /** The provider failure's class, and whose it was, when the host knew:
   *  the error row says it in the reader's language and offers the one
   *  action that fits (settings for a key, another model for an empty
   *  account, a retry for a moment's trouble). */
  errorKind?: ProviderErrorKind;
  errorProvider?: string;
  /** True if the user explicitly aborted this turn — distinguishes
   *  "I cancelled" from "it errored out". */
  aborted?: boolean;
  /** Wall-clock when the turn opened / finalised — drives the "Worked Xs ·
   *  N tools" footer. Absent on history-replayed turns (no footer). */
  startedAt?: number;
  endedAt?: number;
  /** Set when the run failed over to the fallback provider mid-turn —
   *  renders an inline notice row so the switch is visible in the timeline. */
  failover?: { providerName: string; model: string };
  /** The context was made smaller during this turn — the last time, if twice. */
  compacted?: { kind: 'pruned' | 'summarised'; beforeTokens: number; afterTokens: number; keptTurns: number; forgottenFiles?: number };
}

export interface UserTurn {
  id: string;
  text: string;
  /** Wall-clock timestamp for display. */
  ts: number;
  /** Images the reader attached to this message. The bubble showed
   *  "[image: image.png]" — a filename, where the composer had just shown the
   *  picture itself (user screenshot 2026-09-14). What was sent is part of
   *  what was said, so the turn carries it. */
  images?: Array<{ mediaType: string; base64: string; name?: string }>;
}

export type Turn =
  | { kind: 'user'; turn: UserTurn }
  | { kind: 'assistant'; turn: AssistantTurn };

interface ChatState {
  // Connection state
  initialised: boolean;
  version: string;
  busy: boolean;
  /**
   * A session is being opened and is NOT yet showable.
   *
   * Opening one is three steps — rebind the workspace, read the
   * transcript, then `switch`, which rebuilds the agent and can take
   * 200ms+ when a key check round-trips DPAPI. Painting after step two
   * put the old conversation on screen and let the finish card arrive
   * afterwards (user screenshot 2026-09-22). This holds the centre column
   * until all three are done.
   */
  sessionLoading: boolean;
  // Settings dump (host-driven)
  mode: ModeId;
  provider: ProviderId;
  model: string;
  configuredProviders: ProviderId[];
  workspaceRoot: string | null;
  /** True when the bound root is the agent's scratch folder rather than a
   *  project the user chose. The bar names it differently. */
  workspaceIsScratch: boolean;
  /** Live model catalogue per provider — populated lazily by the
   *  ModelPicker component when the user opens it (sends 'list-models'
   *  to the host). Reset when a provider's API key changes. */
  modelsByProvider: Partial<Record<ProviderId, ModelMetadataMsg[]>>;
  // Conversation
  turns: Turn[];
  toolCalls: Record<string, ToolCallView>;
  /** Bumped whenever the conversation is REPLACED — a new chat, or a session
   *  switch. A number, so a subscriber can react to "the context changed"
   *  without subscribing to `turns` and re-rendering on every text delta. */
  contextEpoch: number;
  /** Currently composing input (textarea state). Lives here so we can
   *  preserve it across re-renders cleanly. */
  draft: string;
  /** Armed by the `/plan` command: the next message is wrapped in a plan-first
   *  instruction so the agent writes a plan to approve before executing. Lives
   *  in the store (not local composer state) so the slash command can set it.
   *  Cleared after the message is dispatched. */
  planFirst: boolean;
  // Context engineering
  /** Live token accounting — null until the first usage update fires. */
  tokenUsage: ContextBreakdown | null;
  /** Whether the ContextInspectorOverlay is shown. */
  contextInspectorOpen: boolean;
  /** Rolling tokens/sec estimate during active streaming. 0 when not streaming.
   *  Computed from a 3-second sliding window of char deltas; chars / 4 ≈ tokens. */
  streamingTokenRate: number;
  /** Steering messages accepted by main but not yet injected into the run.
   *  Drives the composer's "queued" chip; decremented on 'user-injected',
   *  cleared when the turn ends/aborts (main drops its queue then too). */
  queuedSteering: number;

  // Mutators
  incrementQueuedSteering(): void;
  clearQueuedSteering(): void;
  setDraft(s: string): void;
  setPlanFirst(v: boolean): void;
  setMode(m: ModeId): void;
  setModel(provider: ProviderId, model: string): void;
  setBusy(b: boolean): void;
  setSessionLoading(v: boolean): void;
  setConfiguredProviders(p: ProviderId[]): void;
  setWorkspaceRoot(root: string | null, isScratch?: boolean): void;
  setModels(provider: ProviderId, models: ModelMetadataMsg[]): void;
  /** Drop the cached model list for a provider so the next picker
   *  open refetches against the (possibly new) API key. */
  clearProviderModels(provider: ProviderId): void;
  setInit(state: { version: string; mode: ModeId; provider: ProviderId; model: string; configuredProviders: ProviderId[]; workspaceRoot: string | null; busy: boolean }): void;

  appendUserTurn(text: string, images?: UserTurn['images']): void;
  /** Record the reader's answer on the pending ask_followup_question call
   *  instead of opening a user bubble: the answer belongs to the question,
   *  and the run that asked it continues (user call 2026-09-06). */
  answerQuestion(text: string): void;
  applyAgentEvent(event: AgentEvent): void;
  resetChat(): void;
  /** Replace the entire turn list (and the tool-call map that backs the
   *  rendered tool events) — used when switching into a persisted chat
   *  session via the Hub sidebar. */
  loadTurns(turns: Turn[], toolCalls: Record<string, ToolCallView>): void;
  /** Rejoin a turn that is still running after a session switch. The painted
   *  transcript holds every committed iteration; `partial` is the one still
   *  streaming, and the last assistant turn REOPENS rather than a second one
   *  appearing beneath a finish card that was never earned. */
  resumeLiveTurn(partial: string): void;
  /** Drop all turns from turnIndex onward and append a fresh user turn with text. */
  editTurnAt(turnIndex: number, text: string): void;
  setTokenUsage(b: ContextBreakdown | null): void;
  setContextInspectorOpen(open: boolean): void;
  toggleContextInspector(): void;
  /** Push a char count into the sliding-window rate estimator. Called on
   *  every text-delta / thinking-delta by applyAgentEvent. */
  _pushStreamingChars(charCount: number): void;
  /** Reset the rate to 0 — called on turn-end / error / aborted. */
  _resetStreamingRate(): void;
}

// Sliding-window state lives outside Zustand (mutable, not rendered directly).
// Each entry is [timestamp_ms, token_count] where token_count = chars / 4.
const _streamWindow: [number, number][] = [];
let _lastRateEmit = 0;
const STREAM_WINDOW_MS = 3000;

function _computeRate(): number {
  const now = Date.now();
  const cutoff = now - STREAM_WINDOW_MS;
  // Drop stale entries in-place (oldest first).
  let i = 0;
  while (i < _streamWindow.length && (_streamWindow[i]?.[0] ?? 0) < cutoff) i++;
  if (i > 0) _streamWindow.splice(0, i);
  if (_streamWindow.length === 0) return 0;
  const totalTokens = _streamWindow.reduce((sum, entry) => sum + (entry[1] ?? 0), 0);
  const windowSecs = (now - (_streamWindow[0]?.[0] ?? now)) / 1000;
  return windowSecs > 0 ? totalTokens / windowSecs : 0;
}

export const useChat = create<ChatState>((set) => ({
  initialised: false,
  version: '',
  busy: false,
  sessionLoading: false,
  mode: 'agent',
  provider: 'anthropic',
  model: 'claude-sonnet-4-6',
  configuredProviders: [],
  workspaceRoot: null,
  workspaceIsScratch: false,
  modelsByProvider: {},
  turns: [],
  toolCalls: {},
  contextEpoch: 0,
  draft: '',
  planFirst: false,
  tokenUsage: null,
  contextInspectorOpen: false,
  streamingTokenRate: 0,
  queuedSteering: 0,

  incrementQueuedSteering: () => set((s) => ({ queuedSteering: s.queuedSteering + 1 })),
  clearQueuedSteering: () => set({ queuedSteering: 0 }),

  setDraft: (s) => set({ draft: s }),
  setPlanFirst: (v) => set({ planFirst: v }),
  setMode: (mode) => set({ mode }),
  setModel: (provider, model) => set({ provider, model }),
  setBusy: (busy) => set({ busy }),
  setSessionLoading: (sessionLoading) => set({ sessionLoading }),
  setConfiguredProviders: (configuredProviders) => set({ configuredProviders }),
  setWorkspaceRoot: (workspaceRoot, workspaceIsScratch = false) =>
    set((s) => {
      // A git status describes ONE folder. The moment the root moves, the
      // cached status is not stale — it is about somewhere else, and every
      // reader of it (the composer's branch pill, the top bar crumbs, the
      // project row, the welcome line) goes on stating the previous project's
      // branch as a fact about this one. Reported on a fresh "New agent" with
      // no project bound: it still showed the last repo's branch.
      //
      // `polled` goes back to false too, so the Changes panel shows "not polled
      // yet" rather than claiming this folder has a clean tree it never read.
      //
      // Every store that describes the BOUND FOLDER is cleared here, together,
      // because they all fail the same way and they all failed it: the git
      // status, the pull requests of the repository, the preview's dev
      // servers and agent-written files, and the review notes left on the
      // Changes panel's diff lines. An audit of the rest found the others
      // safe — `snapshots` is keyed by chat id, `starred` by chat id and turn —
      // so this list is the whole of it, and the right place to add to if
      // another folder-scoped store ever appears.
      if (workspaceRoot !== s.workspaceRoot) {
        useGit.setState({ status: null, polled: false });
        usePR.getState().clearForWorkspaceChange();
        usePreview.getState().clearForWorkspaceChange();
        useReviewNotes.getState().clearForWorkspaceChange();
      }
      return { workspaceRoot, workspaceIsScratch };
    }),
  setModels: (provider, models) =>
    set((s) => ({
      modelsByProvider: { ...s.modelsByProvider, [provider]: models }
    })),
  clearProviderModels: (provider) =>
    set((s) => {
      const next = { ...s.modelsByProvider };
      delete next[provider];
      return { modelsByProvider: next };
    }),
  setInit: ({ version, mode, provider, model, configuredProviders, workspaceRoot, busy }) =>
    set({
      initialised: true,
      version,
      mode,
      provider,
      model,
      configuredProviders,
      workspaceRoot,
      busy
    }),

  setTokenUsage: (b) => set({ tokenUsage: b }),
  setContextInspectorOpen: (open) => set({ contextInspectorOpen: open }),
  toggleContextInspector: () => set((s) => ({ contextInspectorOpen: !s.contextInspectorOpen })),

  _pushStreamingChars: (charCount) => {
    const tokens = charCount / 4;
    _streamWindow.push([Date.now(), tokens]);
    set({ streamingTokenRate: _computeRate() });
  },
  _resetStreamingRate: () => {
    _streamWindow.splice(0, _streamWindow.length);
    set({ streamingTokenRate: 0 });
  },

  appendUserTurn: (text, images) => {
    const id = `u-${Date.now().toString(36)}`;
    set((s) => ({
      turns: [
        ...s.turns,
        {
          kind: 'user',
          turn: {
            id,
            text,
            ts: Date.now(),
            ...(images && images.length > 0 ? { images } : {}),
          },
        },
      ],
    }));
  },

  answerQuestion: (text) => {
    set((s) => {
      const last = s.turns[s.turns.length - 1];
      if (!last || last.kind !== 'assistant') return {};
      const id = last.turn.toolCallIds[last.turn.toolCallIds.length - 1];
      const call = id ? s.toolCalls[id] : undefined;
      if (!call || call.name !== 'ask_followup_question') return {};
      return { toolCalls: { ...s.toolCalls, [id!]: { ...call, status: 'success', result: text } } };
    });
  },

  applyAgentEvent: (event) => {
    // Compute the token-rate update first, then fold it into the reducer's
    // single set() — two set() calls per delta means two subscriber-notify
    // passes across the whole app on every streamed character.
    let rate: number | undefined;
    if (event.type === 'text-delta' || event.type === 'thinking-delta') {
      const now = Date.now();
      _streamWindow.push([now, event.text.length / 4]);
      // Throttle the rate scalar to ~4Hz. The window still captures every
      // delta for an accurate average, but emitting the scalar per-delta
      // re-rendered the rate label ~60x/s and ran _computeRate each time.
      if (now - _lastRateEmit >= 250) {
        _lastRateEmit = now;
        rate = _computeRate();
      }
    } else if (
      event.type === 'turn-end' ||
      event.type === 'error' ||
      event.type === 'aborted'
    ) {
      _streamWindow.splice(0, _streamWindow.length);
      _lastRateEmit = 0;
      rate = 0;
    }
    // Drive the global `busy` flag (composer Stop button, Esc-to-abort, spinner)
    // off the agent lifecycle. Nothing else sets it — without this it stays
    // false forever, so the Stop button never appears and there's no way to
    // halt a running turn from the UI. `turn-started` fires once per
    // sendMessage; intermediate `turn-end`s (more tool iterations coming) carry
    // `final:false` and must NOT clear it — only a final/legacy turn-end does.
    let busyUpdate: boolean | undefined;
    if (event.type === 'turn-started') {
      busyUpdate = true;
    } else if (event.type === 'error' || event.type === 'aborted') {
      busyUpdate = false;
    } else if (event.type === 'turn-end' && event.final !== false) {
      busyUpdate = false;
    } else if (event.type === 'failover') {
      // Keep the status bar truthful — the session now runs on the fallback.
      set({ provider: event.provider as ProviderId, model: event.model });
    }
    set((state) => {
      const next = reduceChatEvent(state, event);
      // Steering-queue chip bookkeeping: one down per injection; zeroed when
      // the run ends (main's queue is drained or dropped by then).
      let queuedUpdate: number | undefined;
      if (event.type === 'user-injected') {
        queuedUpdate = Math.max(0, state.queuedSteering - 1);
      } else if (
        event.type === 'aborted' ||
        event.type === 'error' ||
        (event.type === 'turn-end' && event.final !== false)
      ) {
        queuedUpdate = 0;
      }
      return {
        ...next,
        ...(rate !== undefined ? { streamingTokenRate: rate } : {}),
        ...(busyUpdate !== undefined ? { busy: busyUpdate } : {}),
        ...(queuedUpdate !== undefined ? { queuedSteering: queuedUpdate } : {}),
      };
    });
  },

  resetChat: () => {
    // Clear the persisted draft for the session that's being reset so stale
    // text doesn't surface if the user starts a new session with the same id.
    const { activeChatId } = useChatSessions.getState();
    lsRemove(draftStorageKey(activeChatId));
    set((s) => ({ turns: [], toolCalls: {}, contextEpoch: s.contextEpoch + 1 }));
  },

  // busy resets on session load: with parallel sessions, switching away from
  // a running chat must not leave the incoming (idle) chat's composer locked.
  // Returning to the running chat re-arms busy via its synthetic turn-started.
  loadTurns: (turns, toolCalls) =>
    set((s) => ({ turns, toolCalls, busy: false, contextEpoch: s.contextEpoch + 1 })),

  resumeLiveTurn: (partial) =>
    set((s) => {
      let idx = -1;
      for (let i = s.turns.length - 1; i >= 0; i--) {
        if (s.turns[i]!.kind === 'assistant') { idx = i; break; }
      }
      // Nothing of this turn is committed yet — the model is still on its
      // first iteration. Open the turn the paint had no row for.
      if (idx < 0) {
        const id = `a-resume-${Date.now().toString(36)}`;
        return {
          busy: true,
          turns: [
            ...s.turns,
            {
              kind: 'assistant' as const,
              turn: {
                id,
                thinking: '',
                text: partial,
                toolCallIds: [],
                body: partial ? [{ kind: 'text' as const, text: partial }] : [],
                streaming: true,
                startedAt: Date.now(),
              },
            },
          ],
        };
      }
      const last = s.turns[idx]!;
      if (last.kind !== 'assistant') return { busy: true };
      const turns = s.turns.slice();
      const body = last.turn.body.slice();
      // Append to the trailing text run when there is one, so the sentence the
      // model was in the middle of reads as one sentence.
      const tailBlock = body[body.length - 1];
      if (partial) {
        if (tailBlock && tailBlock.kind === 'text') {
          body[body.length - 1] = { ...tailBlock, text: tailBlock.text + partial };
        } else {
          body.push({ kind: 'text', text: partial });
        }
      }
      const { endedAt: _dropped, ...rest } = last.turn;
      turns[idx] = {
        kind: 'assistant',
        turn: { ...rest, text: last.turn.text + partial, body, streaming: true },
      };
      return { busy: true, turns };
    }),

  editTurnAt: (turnIndex, text) => {
    const id = `u-${Date.now().toString(36)}`;
    set((s) => ({
      turns: [
        ...s.turns.slice(0, turnIndex),
        { kind: 'user' as const, turn: { id, text, ts: Date.now() } }
      ]
    }));
  }
}));
