/**
 * Compactor — context engineering Pillar I.
 *
 * Responsibilities:
 *   1. buildBreakdown()    — structured token accounting for the Inspector.
 *   2. compact()           — summarise older turns, shrink history in-place.
 *   3. shouldAutoCompact() — threshold guard (current/max ≥ 0.75 by default).
 *   4. broadcastUsage()    — push a fresh breakdown to the renderer after each turn.
 */

import type { BrowserWindow } from 'electron';
import type { Agent } from './agent';
import type { Provider, Message } from '../providers/types';
import type {
  CompactRequest,
  CompactResult,
  CompactProgress,
  ContextBreakdown,
  ContextSection,
  ContextCategory
} from '@shared/types';
import { IPC } from '@shared/ipc-channels';
import { buildSystemPrompt } from './prompts/system';
import { COMPACTION_SYSTEM, COMPACTION_MARKER, buildCompactionPrompt } from './prompts/tasks';
import { streamWithRetry } from '../providers/retry';
import { toolsForMode } from '../tools/registry';
import { getProvider } from '../providers/registry';
import { tokenizerFor, estimateMessageTokens, estimateContentBlockTokens, type EstimateOptions } from './tokenize';
import { pruneToolResults, readFilePaths, skillIds } from './prune';
import type { TokenizeFn } from './tokenize';
import type { ModeConfig } from './modes';
import type { WorkspaceService } from '../workspace/service';
import type { ClaudeMdLoader } from './claudemd-loader';
import type { RulesLoader } from '../rules/loader';
import type { MemoryStore } from '../memory/store';
import type { HookManager } from '../hooks/manager';
import type { FileStateTracker } from './file-state-tracker';

/** How many of the most-recent turns to keep verbatim during compaction. */
const PRESERVE_RECENT_TURNS = 8;
/** Recent file reads (lastTouched within this window) are pulled out of
 *  the middle block and kept verbatim through compaction. */
const RECENT_READ_PROTECTION_MS = 2 * 60 * 60 * 1000;
/** At what context-fill ratio (0..1) auto-compact fires. */
const AUTO_COMPACT_THRESHOLD = 0.75;
/**
 * The absolute ceiling, alongside the ratio.
 *
 * The ratio alone is structurally dead on a model that declares a very large
 * window — the same failure `PRUNE_FLOOR_TOKENS` was added to fix one tier
 * down, and it was only ever fixed there. `deepseek-flash` declares 1,000,000,
 * so 75% is 750,000 and nothing ever reached it: measured on this machine's
 * own audit log, one conversation of 377 requests climbed 8k → 231k with ZERO
 * drops over 30k. Compaction never fired once. The same log shows every Ollama
 * model sitting at a p50 of 13k, which is what the transcript costs when a
 * gate is actually reachable.
 *
 * 150,000 is not a taste: it is what 0.75 already means on the LARGEST
 * ordinary window in this app's catalogue (200k). Every other declared window
 * — 128k, 131k, the 131k Ollama default — reaches its own ratio first, so this
 * changes nothing for any of them and bites only the declarations big enough
 * to have switched the gate off.
 */
const AUTO_COMPACT_CEILING_TOKENS = 150_000;

/**
 * The fill ratio at which auto-compact actually fires for a given window.
 *
 * ONE expression, because the gate and the gauge reading it must not be able
 * to disagree. `buildBreakdown` reported the flat 0.75 and the meter drew it,
 * so on a 1,000,000-token declaration the app said "16% used, calm" at the
 * exact moment the harness compacted.
 *
 * Equivalent to "the ratio OR the ceiling, whichever comes first": on a 1M
 * window `min(0.75, 0.15)` is 0.15, so it fires at 150k; on 128k
 * `min(0.75, 1.17)` is 0.75, so the ratio still decides; on 200k the two are
 * the same number by construction.
 */
export function autoCompactRatioFor(maxTokens: number): number {
  if (!Number.isFinite(maxTokens) || maxTokens <= 0) return AUTO_COMPACT_THRESHOLD;
  return Math.min(AUTO_COMPACT_THRESHOLD, AUTO_COMPACT_CEILING_TOKENS / maxTokens);
}
/** Tier-1 (LLM-free prune) fires here — well before the summarising tier. */
const PRUNE_THRESHOLD = 0.6;

/** Tier-1's second trigger: absolute size, because fill ratio measures
 *  capacity and the bill measures tokens. Against a 131k window the 60% gate
 *  is 78k — across 1,057 audited requests the heaviest chat ever seen peaked
 *  at 51k, so the prune tier was structurally dead: late-chat requests rode
 *  25-36k of history (mostly stale tool bodies) into every call and nothing
 *  ever clipped them. 20k clears the fixed prefix (~6.6k) plus a normal
 *  short chat with room to spare, so only chats that have actually
 *  accumulated bulk pay the pass. */
const PRUNE_FLOOR_TOKENS = 20_000;
/**
 * The largest a summary may be, as a fraction of the block it replaces.
 *
 * Nothing downstream checked this. Compaction assumes the summariser returns
 * something much smaller than its input, which holds for a frontier model and
 * does NOT hold for a verbose local one — it can hand back a "summary" nearly
 * the size of the transcript. That lands in history at full cost, the fill
 * ratio barely moves, and the next turn compacts again: a loop that spends a
 * model call per turn to accomplish nothing.
 */
const MAX_SUMMARY_RATIO = 0.5;
/** Floor for the ratio cap, so compacting a small middle block still works. */
const MIN_SUMMARY_TOKENS = 400;

/**
 * Trim a summary to a token budget at a paragraph or line boundary.
 *
 * Cutting mid-sentence would hand the next agent a truncated fact it cannot
 * tell is truncated, so the cut lands on the last blank line before the
 * budget, then the last newline, and only slices raw text as a last resort.
 * The marker is not decoration — it tells the reader the record is partial.
 */
export function capSummary(
  summary: string,
  maxTokens: number,
  tokenize: TokenizeFn
): string {
  if (!summary || tokenize(summary) <= maxTokens) return summary;

  // Binary-search the longest prefix that fits: tokenize is not linear in
  // characters (a tokenizer counts words, punctuation, code differently).
  let lo = 0;
  let hi = summary.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (tokenize(summary.slice(0, mid)) <= maxTokens) lo = mid;
    else hi = mid - 1;
  }

  const head = summary.slice(0, lo);
  // Prefer a paragraph break, then a line break, within the last 30% of what
  // fits — further back than that throws away more than the cut saves.
  const floor = Math.floor(head.length * 0.7);
  const para = head.lastIndexOf('\n\n');
  const line = head.lastIndexOf('\n');
  const cut = para >= floor ? para : line >= floor ? line : head.length;

  return `${head.slice(0, cut).trimEnd()}\n\n[summary truncated — the summariser returned more than the compaction budget allowed]`;
}

export interface CompactDeps {
  agent: Agent;
  /** Resolves the model used for summarisation. Called fresh per compact()
   *  call so the user's current selection wins even after a mid-session
   *  provider/model switch. Returns null when no key is configured. */
  summariser: () => Promise<{
    provider: Provider;
    model: string;
    apiKey: string;
  } | null>;
  mainWindow: BrowserWindow;
  /** Active mode config — needed for system-prompt tokenisation. */
  mode: () => ModeConfig;
  workspace: WorkspaceService;
  /** CLAUDE.md cascade loader — optional; absent when no workspace is open. */
  claudemd?: ClaudeMdLoader;
  /** Path-scoped rules engine — optional; absent until wired by chat handler. */
  rules?: RulesLoader;
  /** Memory store — optional; used for the Inspector's memory section. */
  memory?: MemoryStore;
  /** Hook manager — optional; fires PreCompact / PostCompact events. */
  hooks?: HookManager;
  /** File-state tracker — used to populate lastAccessed / decayWeight on
   *  file-related context sections. */
  fileStateTracker?: FileStateTracker;
}

export class Compactor {
  /** True while a compact pass is in flight — guards concurrent invocations. */
  private compacting = false;
  /** What the last tier-1 pass did, read by the agent to say so in the transcript. */
  lastPrune: { beforeTokens: number; afterTokens: number; keptTurns: number; forgottenFiles: number } | null = null;
  /** Per-section mute state. Phase 4: cosmetic only. */
  private mutedSections = new Map<string, boolean>();
  /** Cached memory sections — refreshed asynchronously in broadcastUsage. */
  private cachedMemorySections: ContextSection[] = [];

  constructor(private deps: CompactDeps) {}

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  /**
   * Fire a compaction pass on the agent's current history.
   * - Preserves last PRESERVE_RECENT_TURNS turns verbatim.
   * - Preserves first 2 user turns (original task framing).
   * - Summarises the middle block via the fast model.
   * - Replaces history in-place on the agent.
   */
  /** Tier-1 compaction: clip stale tool bodies WITHOUT an LLM call (the last
   *  PRESERVE_RECENT_TURNS messages stay untouched). Cheap, loss-minimal, and
   *  it defers the summarising tier-2 pass — often past the end of the
   *  session entirely. Returns true when history shrank.
   *
   *  Two triggers: 60% fill (the window is getting tight) OR
   *  PRUNE_FLOOR_TOKENS absolute (the bulk is worth money even when a big
   *  window makes the ratio look fine). Above the auto-compact threshold
   *  tier-2 owns the problem. Prefix caching survives this: the clip point
   *  only ever advances — a body becomes stale by ageing past the preserved
   *  tail — so everything before it stays byte-identical between requests. */
  maybePrunePass(): boolean {
    if (this.compacting) return false;
    const b = this.buildBreakdown();
    if (b.max <= 0) return false;
    const ratio = b.current / b.max;
    if (ratio >= AUTO_COMPACT_THRESHOLD) return false;
    if (ratio < PRUNE_THRESHOLD && b.current < PRUNE_FLOOR_TOKENS) return false;
    const history = this.deps.agent.getHistory() as Message[];
    const { messages: pruned, forgottenReads, forgottenSkills } = pruneToolResults(
      history,
      PRESERVE_RECENT_TURNS,
      { keepLatestSkillBodies: true }
    );
    const changed = pruned.some((m, i) => m !== history[i]);
    if (!changed) return false;
    this.deps.agent.replaceHistory(pruned);
    // The preserved tail is untouched by this pass, so a file read there is
    // still in front of the model however old the clipped copy was.
    const tail = history.slice(Math.max(0, history.length - PRESERVE_RECENT_TURNS));
    const forgottenFiles = this.forgetPrunedReads(forgottenReads, tail);
    this.forgetPrunedSkills(forgottenSkills, tail);
    this.lastPrune = { beforeTokens: b.current, afterTokens: this.buildBreakdown().current, keptTurns: PRESERVE_RECENT_TURNS, forgottenFiles };
    return true;
  }

  /** Clipping a read_file body takes the file out of the model's context;
   *  the read-before-edit invariant has to stop vouching for it.
   *
   *  `survivors` are the messages still in history afterwards: a file read
   *  twice, once in the clipped region and once in a turn that was kept, is
   *  still legible and must not be forgotten. */
  private forgetPrunedReads(paths: readonly string[], survivors: readonly Message[] = []): number {
    const kept = new Set(readFilePaths(survivors));
    const gone = [...new Set(paths)].filter((p) => !kept.has(p));
    const tracker = this.deps.fileStateTracker;
    if (tracker) for (const p of gone) tracker.forgetRead(p);
    return gone.length;
  }

  /** Clipping a `run_skill` body takes the protocol out of the model's
   *  context; the write gate has to stop vouching for it. Same rule as
   *  `forgetPrunedReads`, including the survivor subtraction — a skill loaded
   *  twice, once in the clipped region and once in a kept turn, is still
   *  legible. */
  private forgetPrunedSkills(ids: readonly string[], survivors: readonly Message[] = []): void {
    if (ids.length === 0) return;
    const kept = new Set(skillIds(survivors));
    for (const id of ids) {
      if (!kept.has(id)) this.deps.agent.forgetSkill(id);
    }
  }

  async compact(req: CompactRequest): Promise<CompactResult> {
    if (this.compacting) {
      throw new Error('A compaction pass is already in flight.');
    }
    this.compacting = true;
    const startMs = Date.now();

    try {
      this.broadcast<CompactProgress>(IPC.Context.CompactProgress, {
        stage: 'preparing',
        percent: 0,
        label: 'Preparing compaction…'
      });

      const history = [...this.deps.agent.getHistory()] as Message[];
      const tokenize = this.makeTokenizeFn();
      const beforeTokens = estimateMessageTokens(history, tokenize, this.estimateOptions());

      // PreCompact hook — fire before summarisation begins.
      void this.deps.hooks?.fire('PreCompact', { reason: req.reason, beforeTokens });

      // Nothing meaningful to compact below a certain size.
      if (history.length <= PRESERVE_RECENT_TURNS + 2) {
        const trivial: CompactResult = {
          beforeTokens,
          afterTokens: beforeTokens,
          preservedTurns: history.length,
          summary: '',
          durationMs: Date.now() - startMs
        };
        this.broadcast<CompactProgress>(IPC.Context.CompactProgress, {
          stage: 'done',
          percent: 100,
          label: 'Nothing to compact.'
        });
        this.broadcast(IPC.Context.CompactDone, trivial);
        return trivial;
      }

      // Split the history:
      //   [0..headEnd)        — always preserved (first 2 user-turn framing)
      //   [headEnd..tailStart) — candidate for summarisation
      //   [tailStart..]        — always preserved verbatim (recent context)
      //
      // A `tool_use` (assistant) and its matching `tool_result` (the very next
      // user message) are an atomic pair: every provider rejects a tool_use
      // with no following tool_result, or an orphan tool_result. The naive
      // fixed-index cut splits these pairs at the head/middle and middle/tail
      // boundaries, so after the first auto-compaction the whole session
      // becomes unsendable. Snap both cut points off any tool_result message
      // so a pair is never severed.
      const headCount = 2;
      const tailCount = PRESERVE_RECENT_TURNS;

      let headEnd = Math.min(headCount, history.length);
      // If the boundary lands on a tool_result, its tool_use is the last
      // message already in head — pull the result into head to keep the pair.
      while (headEnd < history.length && isToolResultMessage(history[headEnd])) {
        headEnd++;
      }

      let tailStart = Math.max(history.length - tailCount, headEnd);
      // If the tail would start on a tool_result, its tool_use sits in the
      // middle (about to be summarised) — pull the boundary back so the pair
      // stays together in the verbatim tail.
      while (tailStart > headEnd && isToolResultMessage(history[tailStart])) {
        tailStart--;
      }

      const headMessages = history.slice(0, headEnd);
      const middleMessages = history.slice(headEnd, tailStart);
      const tailMessages = history.slice(tailStart);

      // Protect recent file reads from summarisation. Without this the
      // model re-reads the same files on the next turn — paying tokens twice.
      const { stale: middleToSummarise, protectedPairs } = splitProtectedReads(
        middleMessages,
        this.deps.fileStateTracker,
        RECENT_READ_PROTECTION_MS
      );

      // Cheap pre-pass: shrink stale tool_result bodies (old file dumps,
      // command output) with zero LLM cost. For an AUTO compaction that alone
      // often brings the context back under threshold — skip the summarise
      // call entirely and keep the (pruned) turns verbatim: less latency, no
      // summarisation loss, no spend. Manual /compact still always summarises
      // (the user asked for a real squeeze).
      // The prune-only branch below KEEPS this middle, so a skill's newest body
      // stays whole in it (prune.ts `keepLatestSkillBodies`); the summarise
      // branch discards the middle and forgets its skills on its own.
      const { messages: prunedMiddle, forgottenReads, forgottenSkills } =
        pruneToolResults(middleToSummarise, 0, { keepLatestSkillBodies: true });
      // Whatever this pass does to the middle — clip it or summarise it away —
      // the survivors are the same three blocks, so the subtraction set is too.
      const survivors: Message[] = [...headMessages, ...protectedPairs, ...tailMessages];
      if (req.reason === 'auto' && middleToSummarise.length > 0) {
        const prospective: Message[] = [
          ...headMessages,
          ...prunedMiddle,
          ...protectedPairs,
          ...tailMessages
        ];
        const prospectiveTokens = estimateMessageTokens(prospective, tokenize, this.estimateOptions());
        const window = this.deps.agent.getContextWindow();
        // The margin under the trigger threshold buys real headroom before the
        // next auto-compact would fire (system prompt + tools aren't counted
        // here, hence the extra slack).
        if (window > 0 && prospectiveTokens / window < AUTO_COMPACT_THRESHOLD - 0.15) {
          this.deps.agent.replaceHistory(prospective);
          this.forgetPrunedReads(forgottenReads, survivors);
          this.forgetPrunedSkills(forgottenSkills, survivors);
          const afterTokens = prospectiveTokens;
          const result: CompactResult = {
            beforeTokens,
            afterTokens,
            preservedTurns: prospective.length,
            summary: '',
            durationMs: Date.now() - startMs
          };
          this.broadcast<CompactProgress>(IPC.Context.CompactProgress, {
            stage: 'done',
            percent: 100,
            label: `Pruned stale tool output — ${beforeTokens - afterTokens} tokens reclaimed without summarising.`
          });
          this.broadcastUsage();
          return result;
        }
      }

      this.broadcast<CompactProgress>(IPC.Context.CompactProgress, {
        stage: 'summarising',
        percent: 40,
        label: 'Summarising older turns…'
      });

      // Summarise the PRUNED middle — the model reads less input for the
      // same summary, so even the fallback path gets cheaper.
      const rawSummary =
        prunedMiddle.length > 0
          ? await this.summarise(prunedMiddle, req.focus)
          : '';

      // A summary that does not shrink the history is not a summary. Cap it
      // against what it replaces so a verbose summariser cannot hand back the
      // transcript and leave the fill ratio where it was.
      const summary = capSummary(
        rawSummary,
        Math.max(
          MIN_SUMMARY_TOKENS,
          Math.floor(estimateMessageTokens(middleToSummarise, tokenize, this.estimateOptions()) * MAX_SUMMARY_RATIO)
        ),
        tokenize
      );

      this.broadcast<CompactProgress>(IPC.Context.CompactProgress, {
        stage: 'rebuilding',
        percent: 80,
        label: 'Rebuilding context…'
      });

      // [head] → [summary of stale] → [recently-read files] → [tail]
      const newHistory: Message[] = [...headMessages];
      if (summary) {
        newHistory.push({
          role: 'user',
          content:
            `${COMPACTION_MARKER}, replacing ${middleToSummarise.length} turns]` +
            `\n\n${summary}`
        });
      }
      newHistory.push(...protectedPairs, ...tailMessages);
      this.deps.agent.replaceHistory(newHistory);
      // The middle is gone entirely now, not merely clipped — so every file it
      // read is unreadable, not just the ones the prune pass touched.
      this.forgetPrunedReads(readFilePaths(middleToSummarise), survivors);
      // ...and every skill it loaded: the body the write gate vouches for was
      // in that middle. This path forgot reads and never skills, so after a
      // real compaction the gate still opened on a protocol nobody held.
      this.forgetPrunedSkills(skillIds(middleToSummarise), survivors);

      const afterTokens = estimateMessageTokens(newHistory, tokenize, this.estimateOptions());

      const result: CompactResult = {
        beforeTokens,
        afterTokens,
        preservedTurns: headMessages.length + tailMessages.length,
        summary,
        durationMs: Date.now() - startMs
      };

      this.broadcast<CompactProgress>(IPC.Context.CompactProgress, {
        stage: 'done',
        percent: 100,
        label: `Compacted: ${beforeTokens.toLocaleString()} → ${afterTokens.toLocaleString()} tokens`
      });
      this.broadcast(IPC.Context.CompactDone, result);

      // PostCompact hook — fire after history has been rebuilt.
      void this.deps.hooks?.fire('PostCompact', { result });

      return result;
    } finally {
      this.compacting = false;
    }
  }

  /** Build the structured Inspector breakdown from current agent state. */
  buildBreakdown(): ContextBreakdown {
    const tokenize = this.makeTokenizeFn();
    const history = [...this.deps.agent.getHistory()] as Message[];
    const mode = this.deps.mode();
    const provider = this.deps.agent.getProviderId();
    const model = this.deps.agent.getModelId();
    const contextWindow = this.deps.agent.getContextWindow();

    // 1. System prompt
    const systemText = buildSystemPrompt({
      mode,
      workspaceRoot: this.deps.workspace.getRoot() ?? undefined,
    });
    const systemTokens = tokenize(systemText);
    const now = Date.now();
    const systemSection: ContextSection = {
      id: 'system',
      label: 'System prompt',
      category: 'system' as ContextCategory,
      tokens: systemTokens,
      muted: this.mutedSections.get('system'),
      preview: systemText.slice(0, 80),
      reason: 'system prompt',
      lastAccessed: now,
      decayWeight: 1
    };

    // 2. CLAUDE.md cascade.
    // The claudemd content is NOT compacted away — it is re-injected via
    // buildSystemPrompt on every turn, so the compactor never needs to
    // summarise or evict it. The section here is purely for token accounting
    // in the Inspector overlay.
    const loadedCascade = this.deps.claudemd?.getCached();
    let claudemdSection: ContextSection;
    if (loadedCascade && loadedCascade.fragments.length > 0) {
      claudemdSection = {
        id: 'claudemd',
        label: 'CLAUDE.md cascade',
        category: 'claudemd' as ContextCategory,
        tokens: loadedCascade.totalTokens,
        muted: this.mutedSections.get('claudemd'),
        preview: `${loadedCascade.fragments.length} file(s) loaded`,
        reason: 'loaded from CLAUDE.md cascade',
        lastAccessed: now,
        decayWeight: 1,
        children: loadedCascade.fragments.map((f) => {
          const filename = f.path.split(/[\\/]/).pop() ?? f.path;
          return {
            id: f.path,
            label: `${filename} (${f.source})`,
            category: 'claudemd' as ContextCategory,
            tokens: f.tokens,
            muted: this.mutedSections.get(f.path),
            preview: f.body.slice(0, 80),
            reason: `loaded from CLAUDE.md cascade (${f.source}: ${f.path})`,
            lastAccessed: now,
            decayWeight: 1
          } satisfies ContextSection;
        })
      };
    } else {
      claudemdSection = {
        id: 'claudemd',
        label: 'CLAUDE.md cascade',
        category: 'claudemd' as ContextCategory,
        tokens: 0,
        muted: this.mutedSections.get('claudemd'),
        preview: 'No CLAUDE.md found',
        reason: 'loaded from CLAUDE.md cascade',
        lastAccessed: now,
        decayWeight: 1
      };
    }

    // 2b. Active path-scoped rules — lumped under the 'claudemd' category
    // so the Inspector groups them visually with project instructions.
    const activeRules = this.deps.rules?.active() ?? [];
    const ruleSections: ContextSection[] = activeRules.map((rule) => {
      const ruleText = `### ${rule.name}\n${rule.description}\n\n${rule.body}`;
      return {
        id: `rule:${rule.id}`,
        label: `Rule: ${rule.name}`,
        category: 'claudemd' as ContextCategory,
        tokens: tokenize(ruleText),
        muted: this.mutedSections.get(`rule:${rule.id}`),
        preview: rule.description || rule.body.slice(0, 80),
        reason: `path-scoped rule matched active files`,
        lastAccessed: now,
        decayWeight: 1
      } satisfies ContextSection;
    });

    // 3. Files — Phase 6 stub
    const filesSection: ContextSection = {
      id: 'files',
      label: 'Open files (Phase 6)',
      category: 'files' as ContextCategory,
      tokens: 0,
      muted: this.mutedSections.get('files'),
      preview: 'Wired in Phase 6',
      reason: 'open editor tab snapshots in context',
      lastAccessed: now,
      decayWeight: 1
    };

    // 4. Tools
    const toolTokens = tokenize(
      JSON.stringify(toolsForMode(mode).map((t) => t.definition))
    );
    const toolsSection: ContextSection = {
      id: 'tools',
      label: 'Tool definitions',
      category: 'tools' as ContextCategory,
      tokens: toolTokens,
      muted: this.mutedSections.get('tools'),
      preview: `${toolsForMode(mode).length} active tools`,
      reason: 'tool definitions injected for current mode',
      lastAccessed: now,
      decayWeight: 1
    };

    // 5. Conversation turns
    const turnSections: ContextSection[] = buildTurnSections(
      history,
      tokenize,
      this.mutedSections,
      this.deps.fileStateTracker,
      now,
      this.estimateOptions()
    );

    // 6. Memory — live sections from cached index (refreshed in broadcastUsage).
    const memoryChildren = this.cachedMemorySections;
    const memoryTotalTokens = memoryChildren.reduce((s, e) => s + e.tokens, 0);
    const memorySection: ContextSection = {
      id: 'memory',
      label: 'Project memory',
      category: 'memory' as ContextCategory,
      tokens: memoryTotalTokens,
      muted: this.mutedSections.get('memory'),
      preview:
        memoryChildren.length > 0
          ? `${memoryChildren.length} entr${memoryChildren.length === 1 ? 'y' : 'ies'}`
          : 'No entries',
      reason: 'user-pinned memory entries auto-loaded for context',
      lastAccessed: now,
      decayWeight: 1,
      ...(memoryChildren.length > 0 ? { children: memoryChildren } : {})
    };

    const sections: ContextSection[] = [
      systemSection,
      claudemdSection,
      ...ruleSections,
      filesSection,
      toolsSection,
      ...turnSections,
      memorySection
    ];

    const current = sections.reduce((s, sec) => s + sec.tokens, 0);

    return {
      current,
      max: contextWindow,
      provider,
      model,
      sections,
      autoCompactAt: autoCompactRatioFor(contextWindow),
      compacting: this.compacting
    };
  }

  /** Returns true when the FULL prompt fill ratio meets or exceeds the
   *  auto-compact threshold. History-only accounting ignored the system
   *  prompt, the full tool-definition JSON, the CLAUDE.md cascade, rules and
   *  memory — tens of thousands of tokens — so on long autonomous runs the
   *  real prompt could exceed the window (a hard provider error) while history
   *  alone sat under 75%. Reuse buildBreakdown's complete accounting. */
  shouldAutoCompact(): boolean {
    if (this.compacting) return false;
    const breakdown = this.buildBreakdown();
    return breakdown.current / breakdown.max >= autoCompactRatioFor(breakdown.max);
  }

  /** Broadcast a fresh breakdown to the renderer. Called after every turn. */
  broadcastUsage(): void {
    if (this.deps.mainWindow.isDestroyed()) return;
    // Refresh memory sections asynchronously, then broadcast.
    void this.refreshAndBroadcast();
  }

  private async refreshAndBroadcast(): Promise<void> {
    try {
      if (this.deps.memory) {
        const tokenize = this.makeTokenizeFn();
        const idx = await this.deps.memory.list();
        const topEntries = idx.entries.slice(0, 5);
        const refreshNow = Date.now();
        this.cachedMemorySections = await Promise.all(
          topEntries.map(async (e) => {
            const entry = await this.deps.memory!.get(e.id);
            const text = entry
              ? `### ${entry.name}\n${entry.description}\n\n${entry.body}`
              : e.name;
            const lastMs = entry ? entry.updatedAt : refreshNow;
            return {
              id: `memory:${e.id}`,
              label: `${e.pinned ? '★ ' : ''}${e.name}`,
              category: 'memory' as ContextCategory,
              tokens: tokenize(text),
              muted: this.mutedSections.get(`memory:${e.id}`),
              preview: e.description || e.name,
              reason: e.pinned ? 'user-pinned memory' : 'project memory entry',
              lastAccessed: lastMs,
              decayWeight: computeDecayWeight(lastMs, refreshNow)
            } satisfies ContextSection;
          })
        );
      }
      const breakdown = this.buildBreakdown();
      this.broadcast(IPC.Context.UsageUpdate, breakdown);
    } catch {
      // Non-fatal — don't crash the agent loop over a telemetry broadcast.
    }
  }

  /** Record the muted state for a section id. */
  setSectionMuted(sectionId: string, muted: boolean): void {
    this.mutedSections.set(sectionId, muted);
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  /**
   * What this provider will actually be sent.
   *
   * Reasoning is 62% of what this app's transcripts hold — 199k tokens
   * against 123k for every tool result put together — and every provider but
   * Anthropic strips it before the request. Counting it made the compactor
   * believe a chat was up to 2.5x fuller than it was, and compaction is not
   * free: it spends a model call and replaces real history with a summary.
   */
  private estimateOptions(): EstimateOptions {
    return {
      countThinking: getProvider(this.deps.agent.getProviderId())?.sendsThinking !== false,
    };
  }

  private makeTokenizeFn(): TokenizeFn {
    return tokenizerFor(
      this.deps.agent.getProviderId(),
      this.deps.agent.getModelId()
    );
  }

  private async summarise(messages: Message[], focus?: string): Promise<string> {
    // A previous summary sits in the history as an ordinary message, so it
    // would be summarised AGAIN here — and a summary of a summary loses the
    // original goal a little more every pass. Lift it out and hand it over
    // separately, with instructions to carry it forward.
    const { prior, rest } = splitPriorSummary(messages);
    const transcript = formatTranscript(rest);

    const userPrompt = buildCompactionPrompt(transcript, focus, prior ?? undefined);

    const resolved = await this.deps.summariser();
    if (!resolved) {
      throw new Error(
        'No model available for summarisation — configure an API key for the current provider.'
      );
    }

    // Retry transient 429/5xx on the summariser request. A swallowed failure
    // here is worse than it looks: compact() is the only thing shrinking a
    // near-full context, so if it can't run the next agent turn streams a
    // still-full prompt and may hit a hard (non-retryable) context-length 400.
    const chunks = streamWithRetry(
      () => resolved.provider.stream(
        {
          model: resolved.model,
          system: COMPACTION_SYSTEM,
          messages: [{ role: 'user', content: userPrompt }],
          toolChoice: { type: 'none' }
        },
        resolved.apiKey
      )
    );

    const parts: string[] = [];
    for await (const chunk of chunks) {
      if (chunk.type === 'text-delta') {
        parts.push(chunk.text);
      }
    }
    return parts.join('').trim();
  }

  private broadcast<T>(channel: string, payload: T): void {
    if (!this.deps.mainWindow.isDestroyed()) {
      this.deps.mainWindow.webContents.send(channel, payload);
    }
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * True when a message is a user turn carrying tool_result blocks — i.e. the
 * second half of a tool_use/tool_result pair. Compaction must never cut a
 * segment boundary onto one of these, or the matching tool_use is orphaned.
 */
function isToolResultMessage(msg: Message | undefined): boolean {
  return (
    !!msg &&
    msg.role === 'user' &&
    typeof msg.content !== 'string' &&
    msg.content.some((b) => b.type === 'tool_result')
  );
}

/**
 * Decay weight: 1.0 when `lastMs === now`, fades linearly to 0.0 at 14 days.
 * Clamped to [0, 1].
 */
function computeDecayWeight(lastMs: number, now: number): number {
  const DECAY_WINDOW_DAYS = 14;
  const daysSince = (now - lastMs) / 86_400_000;
  return Math.max(0, Math.min(1, 1 - daysSince / DECAY_WINDOW_DAYS));
}

/**
 * Walk the middle slice and split it into:
 *   - `stale`           — messages that will be summarised away
 *   - `protectedPairs`  — `(read_file tool_use, matching tool_result)` pairs
 *                         whose file was touched recently per FileStateTracker.
 */
function splitProtectedReads(
  middle: Message[],
  tracker: import('./file-state-tracker').FileStateTracker | undefined,
  recentMs: number
): { stale: Message[]; protectedPairs: Message[] } {
  if (!tracker) return { stale: middle, protectedPairs: [] };
  const cutoff = Date.now() - recentMs;
  const stale: Message[] = [];
  const protectedPairs: Message[] = [];

  for (let i = 0; i < middle.length; i++) {
    const msg = middle[i];
    if (!msg || typeof msg.content === 'string' || msg.role !== 'assistant') {
      if (msg) stale.push(msg);
      continue;
    }

    const readPaths: string[] = [];
    for (const block of msg.content) {
      if (block.type === 'tool_use' && block.name === 'read_file') {
        const path = (block.input as Record<string, unknown>)['path'];
        if (typeof path === 'string') readPaths.push(path);
      }
    }

    const anyRecent = readPaths.some((p) => {
      const ts = tracker.lastTouched(p);
      return ts !== undefined && ts >= cutoff;
    });

    if (!anyRecent) {
      stale.push(msg);
      continue;
    }

    protectedPairs.push(msg);
    const next = middle[i + 1];
    const isResultMsg =
      !!next &&
      next.role === 'user' &&
      typeof next.content !== 'string' &&
      next.content.some((b) => b.type === 'tool_result');
    if (isResultMsg) {
      protectedPairs.push(next!);
      i++;
    }
  }

  return { stale, protectedPairs };
}

/**
 * Separate a previous compaction summary from the messages around it.
 *
 * The summary is stored as a plain user message so providers accept it in the
 * history, which also means the NEXT compaction sees it as just another turn
 * and compresses it again. Several passes in, the user's original goal and
 * constraints have been paraphrased away — quietly, and worst on exactly the
 * long sessions that compact most often.
 *
 * More than one can be present if a pass was interrupted; they are joined in
 * order so nothing is dropped.
 */
export function splitPriorSummary(messages: Message[]): {
  prior: string | null;
  rest: Message[];
} {
  const summaries: string[] = [];
  const rest: Message[] = [];
  for (const m of messages) {
    const text = typeof m.content === 'string' ? m.content : null;
    if (m.role === 'user' && text?.startsWith(COMPACTION_MARKER)) {
      // Drop the "[Compacted summary …]" header line; the prompt frames it.
      const body = text.slice(text.indexOf('\n') + 1).trim();
      if (body) summaries.push(body);
      continue;
    }
    rest.push(m);
  }
  return { prior: summaries.length > 0 ? summaries.join('\n\n') : null, rest };
}

function formatTranscript(messages: Message[]): string {
  return messages
    .map((m, i) => {
      const roleLabel = m.role === 'user' ? 'User' : 'Assistant';
      const text =
        typeof m.content === 'string'
          ? m.content
          : m.content
              .map((b) => {
                if (b.type === 'text') return b.text;
                if (b.type === 'tool_use') return `[tool call: ${b.name}(${JSON.stringify(b.input).slice(0, 120)})]`;
                if (b.type === 'tool_result') {
                  // Array content = text + image mix (seeing-agent results).
                  // Keep the text; represent images as a count, never bytes.
                  const body =
                    typeof b.content === 'string'
                      ? b.content.slice(0, 200)
                      : b.content
                          .map((c) => (c.type === 'text' ? c.text : '(image)'))
                          .join(' ')
                          .slice(0, 200);
                  return `[tool result: ${body}]`;
                }
                if (b.type === 'thinking') return `[thinking: ${b.text.slice(0, 100)}…]`;
                return '';
              })
              .filter(Boolean)
              .join('\n');
      return `[${i + 1}] ${roleLabel}: ${text.slice(0, 2000)}`;
    })
    .join('\n\n');
}

function buildTurnSections(
  history: Message[],
  tokenize: TokenizeFn,
  mutedSections: Map<string, boolean>,
  fileStateTracker: import('./file-state-tracker').FileStateTracker | undefined,
  now: number,
  opts: EstimateOptions
): ContextSection[] {
  const sections: ContextSection[] = [];
  const totalTurns = history.length;

  // Group messages into user-turn / assistant-turn pairs for display.
  // A "turn" is one user message plus all following assistant messages until
  // the next user message.
  let turnIndex = 0;
  let i = 0;

  while (i < history.length) {
    const msg = history[i];
    if (!msg) { i++; continue; }

    const id = `turn-${turnIndex}`;
    const role = msg.role;
    const tokens = msgTokens(msg, tokenize, opts);
    const preview = previewMessage(msg);

    // Detect read_file tool results to derive lastAccessed from the tracker.
    // For non-file turns, approximate age by position: oldest turns decay fastest.
    let lastAccessed = now;
    let resolvedPath: string | undefined;
    if (typeof msg.content !== 'string') {
      for (const block of msg.content) {
        if (block.type === 'tool_use' && block.name === 'read_file') {
          const p = (block.input as Record<string, unknown>)['path'];
          if (typeof p === 'string') {
            resolvedPath = p;
          }
        }
      }
    }
    if (resolvedPath && fileStateTracker) {
      const ts = fileStateTracker.lastTouched(resolvedPath);
      if (ts !== undefined) lastAccessed = ts;
    } else {
      // Scale age linearly: oldest turn → up to ~14 days apparent age.
      const ageFraction = totalTurns > 1 ? (totalTurns - 1 - turnIndex) / (totalTurns - 1) : 0;
      const MAX_APPARENT_DAYS = 14;
      lastAccessed = now - ageFraction * MAX_APPARENT_DAYS * 86_400_000;
    }

    const reasonLabel = resolvedPath
      ? `tool result for read_file('${resolvedPath}')`
      : role === 'user'
        ? `user message turn ${turnIndex + 1}`
        : `assistant response turn ${turnIndex + 1}`;

    sections.push({
      id,
      label: role === 'user' ? `User turn ${turnIndex + 1}` : `Assistant turn ${turnIndex + 1}`,
      category: 'turns' as ContextCategory,
      tokens,
      muted: mutedSections.get(id),
      preview,
      reason: reasonLabel,
      lastAccessed,
      decayWeight: computeDecayWeight(lastAccessed, now)
    });

    turnIndex++;
    i++;
  }

  return sections;
}

function msgTokens(msg: Message, tokenize: TokenizeFn, opts?: EstimateOptions): number {
  let t = 3; // message envelope
  if (typeof msg.content === 'string') {
    t += tokenize(msg.content);
  } else {
    for (const block of msg.content) {
      t += estimateContentBlockTokens(block, tokenize, opts);
    }
  }
  return t;
}

function previewMessage(msg: Message): string {
  if (typeof msg.content === 'string') {
    return msg.content.slice(0, 80);
  }
  for (const block of msg.content) {
    if (block.type === 'text' && block.text.length > 0) {
      return block.text.slice(0, 80);
    }
    if (block.type === 'tool_use') {
      return `→ ${block.name}(…)`;
    }
    if (block.type === 'tool_result') {
      const c = block.content;
      return `← ${typeof c === 'string' ? c.slice(0, 75) : '(image)'}`;
    }
  }
  return '';
}
