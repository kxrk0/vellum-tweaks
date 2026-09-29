import type { Provider } from '../providers/types';
import type { PrivacyManager } from '../privacy/privacy-manager';
import { LLMAuditLog } from '../privacy/llm-audit-log';
import { SpendLimitError, type SpendManager } from '../spend/spend-manager';
import { streamWithRetry } from '../providers/retry';
import { classifyProviderError, formatProviderError } from './provider-error';
import { providerErrorShape } from './provider-error-shape';

/**
 * One model call with no tools and no history of its own — the side
 * question, a task plan. It leaves the machine the way a turn does: under the
 * spend limit, redacted, one audit row whatever happens, bounded in time.
 */

export interface OneShotDeps {
  system: string;
  user: string;
  /** What the audit row hashes as the user's message: the part they typed. */
  asked: string;
  provider: Provider;
  model: string;
  apiKey: string;
  maxTokens: number;
  timeoutMs: number;
  chatId?: string;
  privacy?: PrivacyManager;
  auditLog?: LLMAuditLog;
  spendManager?: SpendManager;
}

export type OneShotResult = { ok: true; text: string } | { ok: false; reason: string };

export async function oneShotCompletion(deps: OneShotDeps): Promise<OneShotResult> {
  if (deps.spendManager) {
    try {
      await deps.spendManager.assertNotBlocked();
    } catch (err) {
      if (err instanceof SpendLimitError) return { ok: false, reason: err.message };
      throw err;
    }
  }

  const redacted = deps.privacy ? deps.privacy.redactPrompt(deps.user) : { text: deps.user, matches: [] };
  const system = deps.privacy ? deps.privacy.redactPrompt(deps.system).text : deps.system;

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
      userMessageSha256: LLMAuditLog.hashPrompt(deps.asked),
      systemSha256: LLMAuditLog.hashPrompt(system),
      durationMs: Date.now() - ts,
      ...(ttftMs !== undefined ? { ttftMs } : {}),
      status: failure ? 'error' : 'success',
      ...(failure ? { errorKind: failure.kind } : {}),
      ...(failure?.shape ? { errorShape: failure.shape } : {}),
    });
  };

  const signal = AbortSignal.timeout(deps.timeoutMs);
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
          maxTokens: deps.maxTokens,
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
      return { ok: false, reason: `${deps.provider.displayName} (${deps.model}) did not answer within ${Math.round(deps.timeoutMs / 1000)}s.` };
    }
    record({ kind: classifyProviderError(err), shape: providerErrorShape(err) });
    return { ok: false, reason: formatProviderError(err, deps.provider.displayName, deps.model) };
  }
  const text = parts.join('').trim();
  if (!text) {
    record({ kind: 'empty-answer' });
    return { ok: false, reason: `${deps.provider.displayName} (${deps.model}) sent back an empty answer.` };
  }
  record();
  return { ok: true, text };
}
