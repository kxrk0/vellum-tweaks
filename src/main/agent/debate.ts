import type { BrowserWindow } from 'electron';
import type { DebateConfig, DebateRound, DebateResult, ConsensusResult } from '@shared/types';
import type { ProviderId } from '@shared/types';
import type { SecretStore } from '../secrets';
import { getProvider } from '../providers/registry';
import type { TokenUsage } from '../providers/types';
import { streamWithRetry } from '../providers/retry';
import { IPC } from '@shared/ipc-channels';

/**
 * DebateRunner — orchestrates multi-participant model debate and consensus sampling.
 *
 * Debate flow:
 *   Round 1: each participant responds to the prompt independently (parallel).
 *   Round N+1: each participant receives all prior answers + the original prompt
 *              and is asked to review disagreements and refine its position.
 * After all rounds: lexical token-overlap heuristic surfaces the longest common
 * agreement passage across final-round responses.
 *
 * Consensus flow:
 *   N parallel calls (same provider, temperature swept 0.3..0.8).
 *   Token-overlap vote: if ≥2 outputs share >50% of tokens, that is the winner.
 *   confidence = matchedCount / threadCount; 0 = ambiguous.
 */
export class DebateRunner {
  constructor(
    private readonly secrets: SecretStore,
    private readonly mainWindow: BrowserWindow
  ) {}

  async run(config: DebateConfig): Promise<DebateResult> {
    const rounds = Math.max(1, config.rounds ?? 2);
    const allRounds: DebateRound[] = [];

    // Indexed by participant label — accumulate per-participant text across rounds.
    const participantTexts = new Map<string, string[]>();
    for (const p of config.participants) {
      participantTexts.set(this.participantLabel(p.providerId, p.modelId), []);
    }

    for (let round = 1; round <= rounds; round++) {
      const roundResults = await Promise.all(
        config.participants.map(async (p) => {
          const label = this.participantLabel(p.providerId, p.modelId);
          const prompt = round === 1
            ? config.prompt
            : this.buildReviewPrompt(config.prompt, label, participantTexts);

          const t0 = Date.now();
          const { text, usage } = await this.callModel(p.providerId, p.modelId, prompt);
          const ms = Date.now() - t0;

          const result: DebateRound = {
            participantId: label,
            round,
            text,
            ms,
            inputTokens: usage?.inputTokens,
            outputTokens: usage?.outputTokens,
            costUsd: this.costFor(p.providerId, p.modelId, usage),
          };
          return { label, result };
        })
      );

      for (const { label, result } of roundResults) {
        allRounds.push(result);
        participantTexts.get(label)!.push(result.text);
        this.broadcast(result);
      }
    }

    // Consensus: pick longest common token sequence across final-round answers.
    const finalAnswers = config.participants.map((p) => {
      const label = this.participantLabel(p.providerId, p.modelId);
      const texts = participantTexts.get(label)!;
      return texts[texts.length - 1] ?? '';
    });

    const consensus = finalAnswers.length >= 2
      ? longestCommonTokenSequence(finalAnswers)
      : undefined;

    return { rounds: allRounds, consensus: consensus || undefined };
  }

  async runConsensus(
    prompt: string,
    threadCount = 3,
    providerOverrides?: ProviderId[]
  ): Promise<ConsensusResult> {
    // Default to anthropic when no overrides; honour overrides round-robin.
    const providers: ProviderId[] = providerOverrides && providerOverrides.length > 0
      ? providerOverrides
      : Array.from({ length: threadCount }, () => 'anthropic' as ProviderId);

    // Temperature sweep: distribute evenly from 0.3 to 0.8.
    const temps = Array.from({ length: threadCount }, (_, i) =>
      threadCount === 1 ? 0.5 : 0.3 + (i / (threadCount - 1)) * 0.5
    );

    const calls = Array.from({ length: threadCount }, (_, i) => {
      const pid: ProviderId = providers[i % providers.length] ?? 'anthropic';
      const temp: number = temps[i] ?? 0.5;
      return this.callModelWithTemp(pid, this.defaultModelFor(pid), prompt, temp).then((r) => r.text);
    });

    const choices = await Promise.all(calls);

    // Vote: find pair(s) with >50% token overlap; pick the one with most votes.
    const votes = new Array<number>(threadCount).fill(0);
    for (let i = 0; i < threadCount; i++) {
      for (let j = i + 1; j < threadCount; j++) {
        const ci = choices[i] ?? '';
        const cj = choices[j] ?? '';
        if (tokenOverlap(ci, cj) > 0.5) {
          votes[i] = (votes[i] ?? 0) + 1;
          votes[j] = (votes[j] ?? 0) + 1;
        }
      }
    }

    const maxVotes = Math.max(...votes);
    if (maxVotes === 0) {
      // No agreement — return all choices with confidence 0.
      return { choices, selected: choices[0] ?? '', confidence: 0 };
    }

    const winnerIdx = votes.indexOf(maxVotes);
    const matchedCount = votes.filter((v) => v === maxVotes).length;
    const confidence = matchedCount / threadCount;

    return { choices, selected: choices[winnerIdx] ?? '', confidence };
  }

  // ── Private ──────────────────────────────────────────────────────────────

  private async callModel(
    providerId: ProviderId,
    modelId: string,
    prompt: string
  ): Promise<{ text: string; usage?: TokenUsage }> {
    return this.callModelWithTemp(providerId, modelId, prompt, 0.7);
  }

  private async callModelWithTemp(
    providerId: ProviderId,
    modelId: string,
    prompt: string,
    temperature: number
  ): Promise<{ text: string; usage?: TokenUsage }> {
    const provider = getProvider(providerId);
    if (!provider) throw new Error(`Unknown provider: ${providerId}`);

    const apiKey = await this.secrets.getApiKey(providerId);
    if (!apiKey) throw new Error(`No API key configured for provider: ${providerId}`);

    const chunks: string[] = [];
    let usage: TokenUsage | undefined;
    const stream = streamWithRetry(() => provider.stream(
      {
        model: modelId,
        messages: [{ role: 'user', content: prompt }],
        temperature
      },
      apiKey
    ));

    for await (const chunk of stream) {
      if (chunk.type === 'text-delta') {
        chunks.push(chunk.text);
      } else if (chunk.type === 'message-stop') {
        usage = chunk.usage;
      }
    }

    return { text: chunks.join(''), usage };
  }

  /** USD cost for a response from the model's per-MTok pricing, when both the
   *  usage and the model metadata are available. */
  private costFor(
    providerId: ProviderId,
    modelId: string,
    usage: TokenUsage | undefined
  ): number | undefined {
    if (!usage) return undefined;
    const meta = getProvider(providerId)?.models.find((m) => m.id === modelId);
    if (!meta) return undefined;
    return (
      (usage.inputTokens / 1_000_000) * meta.inputCostPerMTok +
      (usage.outputTokens / 1_000_000) * meta.outputCostPerMTok
    );
  }

  private participantLabel(providerId: ProviderId, modelId: string): string {
    return `${providerId}/${modelId}`;
  }

  private buildReviewPrompt(
    originalPrompt: string,
    selfLabel: string,
    participantTexts: Map<string, string[]>
  ): string {
    const others: string[] = [];
    for (const [label, texts] of participantTexts) {
      if (label === selfLabel || texts.length === 0) continue;
      others.push(`--- ${label} ---\n${texts[texts.length - 1]}`);
    }

    const selfTexts = participantTexts.get(selfLabel) ?? [];
    const selfPrior = selfTexts.length > 0 ? selfTexts[selfTexts.length - 1] : '';

    return [
      `Original question: ${originalPrompt}`,
      '',
      `Your previous answer:\n${selfPrior}`,
      '',
      others.length > 0
        ? `Other participants' answers:\n${others.join('\n\n')}`
        : 'No other participants have responded yet.',
      '',
      'Review the disagreements and refine your answer. Be concise and precise.'
    ].join('\n');
  }

  private defaultModelFor(providerId: ProviderId): string {
    const defaults: Record<ProviderId, string> = {
      anthropic: 'claude-sonnet-4-6',
      openai: 'gpt-4o',
      google: 'gemini-2.0-flash',
      openrouter: 'openai/gpt-4o',
      groq: 'llama-3.3-70b-versatile',
      deepseek: 'deepseek-chat',
      ollama: 'gpt-oss:120b-cloud'
    };
    return defaults[providerId] ?? 'claude-sonnet-4-6';
  }

  private broadcast(round: DebateRound): void {
    if (this.mainWindow.isDestroyed()) return;
    this.mainWindow.webContents.send(IPC.Debate.Round, round);
  }
}

// ── Token overlap utilities ───────────────────────────────────────────────────

/** Split text into a bag of word tokens (lowercase, alpha-numeric only). */
function tokenise(text: string): Set<string> {
  const words = text.toLowerCase().match(/\w+/g) ?? [];
  return new Set(words);
}

/**
 * Jaccard-like overlap: |intersection| / |union|.
 * Fast O(n) for typical LLM responses.
 */
export function tokenOverlap(a: string, b: string): number {
  const ta = tokenise(a);
  const tb = tokenise(b);
  if (ta.size === 0 && tb.size === 0) return 1;
  if (ta.size === 0 || tb.size === 0) return 0;

  let intersect = 0;
  for (const t of ta) {
    if (tb.has(t)) intersect++;
  }
  const union = ta.size + tb.size - intersect;
  return intersect / union;
}

/**
 * Find the passage (substring) most likely shared across all final answers.
 * Strategy: tokenise each answer, find the longest contiguous run of tokens
 * that appears in ALL other answers. Returns the matched passage from the
 * first answer, or empty string when no agreement is found.
 */
function longestCommonTokenSequence(texts: string[]): string {
  if (texts.length === 0) return '';
  const first = texts[0];
  if (texts.length === 1 || first === undefined) return first ?? '';

  const rest = texts.slice(1);
  const words = first.toLowerCase().match(/\w+/g) ?? [];
  if (words.length === 0) return '';

  const restSets = rest.map((t) => new Set((t.toLowerCase().match(/\w+/g) ?? [])));

  // Find longest contiguous window of words from `first` that all appear
  // in every other answer's word-bag. O(n²) in word count — fine for
  // typical chat outputs (< 2000 words each).
  let bestStart = 0;
  let bestLen = 0;

  for (let i = 0; i < words.length; i++) {
    let j = i;
    while (j < words.length && restSets.every((s) => s.has(words[j] ?? ''))) {
      j++;
    }
    if (j - i > bestLen) {
      bestLen = j - i;
      bestStart = i;
    }
  }

  if (bestLen < 3) return '';

  // Recover the original-case slice from first.
  const matchedWords = new Set(words.slice(bestStart, bestStart + bestLen));
  const re = new RegExp(
    [...matchedWords].map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'),
    'gi'
  );
  const firstMatch = first.search(re);
  if (firstMatch === -1) return words.slice(bestStart, bestStart + bestLen).join(' ');

  // Extract up to 300 chars from the region we found.
  return first.slice(firstMatch, firstMatch + 300).trim();
}
