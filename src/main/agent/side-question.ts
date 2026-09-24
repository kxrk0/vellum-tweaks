import type { ContentBlock, Message, Provider } from '../providers/types';
import type { PrivacyManager } from '../privacy/privacy-manager';
import { LLMAuditLog } from '../privacy/llm-audit-log';
import { SpendLimitError, type SpendManager } from '../spend/spend-manager';
import { streamWithRetry } from '../providers/retry';
import { SIDE_QUESTION_SYSTEM, buildSideQuestionPrompt } from './prompts/tasks';
import { classifyProviderError, formatProviderError } from './provider-error';
import { providerErrorShape } from './provider-error-shape';
import type { SideAnswer } from '@shared/types';

/**
 * The side question (`/btw`): ask about the session without it becoming part
 * of the session.
 *
 * The agent's history is read, never written: the answer goes back to the
 * dock above the composer and nowhere else, so the next turn's context is
 * exactly what it would have been. What leaves the machine goes the way a
 * turn's does — redacted, under the spend limit, one audit row — because it
 * is the same conversation going to a model.
 */

/** ~6k tokens of session: enough for the recent work, and a cheap model's
 *  window keeps room for the answer. The newest lines are the ones kept. */
export const SIDE_TRANSCRIPT_MAX_CHARS = 24_000;
/** A question is a question; a pasted log belongs in the conversation. */
export const SIDE_QUESTION_MAX_CHARS = 2_000;
/** A side answer is short, and a stalled one should not hold the dock. */
export const SIDE_QUESTION_TIMEOUT_MS = 60_000;
const SIDE_ANSWER_MAX_TOKENS = 1_200;
/** Command and argument text past this is noise in a one-line tool mention. */
const TOOL_TARGET_MAX_CHARS = 80;

/** What a tool call aimed at, as a reader would name it. */
function targetOf(input: unknown): string {
  if (!input || typeof input !== 'object') return '';
  const i = input as Record<string, unknown>;
  const pick = ['path', 'command', 'query', 'regex', 'url', 'action'].map((k) => i[k]).find((v) => typeof v === 'string');
  if (typeof pick !== 'string' || !pick.trim()) return '';
  const one = pick.trim().replace(/\s+/g, ' ');
  return ` ${one.length > TOOL_TARGET_MAX_CHARS ? `${one.slice(0, TOOL_TARGET_MAX_CHARS)}…` : one}`;
}

/**
 * The session as the side model reads it: who said what, and which tools ran
 * on what. Tool OUTPUT is left out — it was for the agent, and one file read
 * would crowd the conversation out of the budget. Trimmed from the front, so
 * a long session keeps its most recent work.
 */
export function sideTranscript(history: readonly Message[], maxChars = SIDE_TRANSCRIPT_MAX_CHARS): string {
  const lines: string[] = [];
  for (const m of history) {
    const blocks: ContentBlock[] = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content;
    for (const b of blocks) {
      if (b.type === 'text' && b.text.trim()) {
        lines.push(`${m.role === 'user' ? 'User' : 'Agent'}: ${b.text.trim()}`);
      } else if (b.type === 'tool_use') {
        lines.push(`Agent ran ${b.name}${targetOf(b.input)}`);
      }
    }
  }
  const kept: string[] = [];
  let used = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (used + line.length + 1 > maxChars) {
      // The newest line alone is over budget: keep its end, which is where
      // a long message usually says what it wants.
      if (kept.length === 0) kept.push(line.slice(-maxChars));
      break;
    }
    kept.push(line);
    used += line.length + 1;
  }
  kept.reverse();
  if (kept.length < lines.length) kept.unshift('[earlier conversation omitted]');
  return kept.join('\n');
}

export interface SideQuestionDeps {
  history: readonly Message[];
  question: string;
  provider: Provider;
  model: string;
  apiKey: string;
  chatId?: string;
  privacy?: PrivacyManager;
  auditLog?: LLMAuditLog;
  spendManager?: SpendManager;
  timeoutMs?: number;
}

export async function answerSideQuestion(deps: SideQuestionDeps): Promise<SideAnswer> {
  const question = deps.question.trim();
  if (!question) return { ok: false, reason: 'Ask something after /btw.' };
  if (question.length > SIDE_QUESTION_MAX_CHARS) {
    return { ok: false, reason: `A side question is at most ${SIDE_QUESTION_MAX_CHARS} characters — send a longer one as a message.` };
  }
  if (deps.spendManager) {
    try {
      await deps.spendManager.assertNotBlocked();
    } catch (err) {
      if (err instanceof SpendLimitError) return { ok: false, reason: err.message };
      throw err;
    }
  }

  const raw = buildSideQuestionPrompt(sideTranscript(deps.history), question);
  const redacted = deps.privacy ? deps.privacy.redactPrompt(raw) : { text: raw, matches: [] };
  const system = deps.privacy ? deps.privacy.redactPrompt(SIDE_QUESTION_SYSTEM).text : SIDE_QUESTION_SYSTEM;

  const ts = Date.now();
  let inputTokens: number | undefined;
  let outputTokens: number | undefined;
  let ttftMs: number | undefined;
  const record = (failure?: { kind: string; shape?: string }): void => {
    void deps.auditLog?.record({
      ts,
      provider: deps.provider.id,
      model: deps.model,
      ...(deps.chatId ? { chatId: deps.chatId } : {}),
      ...(inputTokens !== undefined ? { inputTokens } : {}),
      ...(outputTokens !== undefined ? { outputTokens } : {}),
      redactionCount: redacted.matches.length,
      userMessageSha256: LLMAuditLog.hashPrompt(question),
      systemSha256: LLMAuditLog.hashPrompt(system),
      durationMs: Date.now() - ts,
      ...(ttftMs !== undefined ? { ttftMs } : {}),
      status: failure ? 'error' : 'success',
      ...(failure ? { errorKind: failure.kind } : {}),
      ...(failure?.shape ? { errorShape: failure.shape } : {}),
    });
  };

  const signal = AbortSignal.timeout(deps.timeoutMs ?? SIDE_QUESTION_TIMEOUT_MS);
  const parts: string[] = [];
  try {
    const stream = streamWithRetry(() =>
      deps.provider.stream(
        {
          model: deps.model,
          system,
          messages: [{ role: 'user', content: redacted.text }],
          tools: [],
          toolChoice: { type: 'none' },
          maxTokens: SIDE_ANSWER_MAX_TOKENS,
          signal,
        },
        deps.apiKey
      )
    );
    for await (const chunk of stream) {
      if (chunk.type === 'text-delta') {
        if (ttftMs === undefined) ttftMs = Date.now() - ts;
        parts.push(chunk.text);
      } else if (chunk.type === 'message-stop') {
        inputTokens = chunk.usage.inputTokens;
        outputTokens = chunk.usage.outputTokens;
      }
    }
  } catch (err) {
    if (signal.aborted) {
      record({ kind: 'timeout' });
      return { ok: false, reason: `${deps.provider.displayName} (${deps.model}) did not answer within ${Math.round((deps.timeoutMs ?? SIDE_QUESTION_TIMEOUT_MS) / 1000)}s.` };
    }
    record({ kind: classifyProviderError(err), shape: providerErrorShape(err) });
    return { ok: false, reason: formatProviderError(err, deps.provider.displayName, deps.model) };
  }
  const answer = parts.join('').trim();
  if (!answer) {
    record({ kind: 'empty-answer' });
    return { ok: false, reason: `${deps.provider.displayName} (${deps.model}) sent back an empty answer.` };
  }
  record();
  return { ok: true, answer, provider: deps.provider.displayName, model: deps.model };
}
