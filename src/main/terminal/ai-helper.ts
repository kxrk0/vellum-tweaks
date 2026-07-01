import * as os from 'node:os';
import type { SecretStore } from '../secrets';
import type { ProviderId } from '@shared/types';
import { resolveFastModel } from '../providers/fast-model';
import { streamWithRetry } from '../providers/retry';
import { logger } from '../core/logger';

/**
 * Terminal-AI helper. Two operations:
 *   - suggestCommand(prompt): natural language → shell command for the user's OS
 *   - explainError(stderr):   shell error → plain-language explanation + likely fix
 *
 * Both pick a fast model (Haiku 4.5 / GPT-4o-mini / cheapest in current
 * provider) and run a one-shot completion. No streaming — terminal-AI is
 * latency-tolerant (single-shot suggestion) and the consumer waits for
 * the whole response before showing it.
 */

interface SuggestContext {
  /** Working directory (best-effort — frontend may not always know it). */
  cwd?: string;
  /** Last 5–10 commands for context. Helps the model continue a workflow. */
  history?: string[];
}

interface ExplainContext {
  /** Command that failed, if known. */
  command?: string;
  /** Working directory. */
  cwd?: string;
}

const PLATFORM_LABEL = (() => {
  const p = process.platform;
  if (p === 'win32') return 'Windows (PowerShell)';
  if (p === 'darwin') return 'macOS (zsh)';
  if (p === 'linux') return 'Linux (bash)';
  return p;
})();

function osShellHint(): string {
  return process.platform === 'win32'
    ? 'PowerShell on Windows. Prefer PowerShell-native cmdlets (Get-ChildItem, Select-Object, etc.) over POSIX equivalents. Use $null instead of /dev/null. Use backtick (`) for line continuation.'
    : process.platform === 'darwin'
    ? 'zsh on macOS. BSD coreutils — note that some flags differ from GNU (e.g., sed -i requires an empty backup arg).'
    : 'bash on Linux. GNU coreutils available.';
}

const SUGGEST_SYSTEM = `You are a terminal command assistant. Output EXACTLY ONE shell command for the user's request — no explanation, no quotes, no markdown fences, just the raw command.

Target shell: ${PLATFORM_LABEL}
${osShellHint()}

Rules:
- One line only. Pipe / chain with && or ; if needed, but stay on one line.
- Quote paths that may contain spaces.
- Prefer safe, non-destructive commands. If the request implies destruction (rm -rf, force-push, drop database), still output the command — the UI gates execution behind an explicit Run click.
- Never output prose, comments, or backticks.`;

const EXPLAIN_SYSTEM = `You are a terminal error explainer. The user pastes a recent error. Respond with:

1. ONE-line plain-language summary of what failed.
2. ONE-line suggested fix (concrete command or config change).

Keep total response under 4 lines. No markdown headings. No quotes around the suggestion.

Target shell: ${PLATFORM_LABEL}`;

/** Read a streaming response and return the full concatenated text. */
async function collectText(
  iter: AsyncIterable<{ type: string; text?: string }>
): Promise<string> {
  const parts: string[] = [];
  for await (const chunk of iter) {
    if (chunk.type === 'text-delta' && chunk.text) parts.push(chunk.text);
  }
  return parts.join('').trim();
}

export async function suggestCommand(
  store: SecretStore,
  currentProvider: ProviderId,
  prompt: string,
  ctx: SuggestContext = {}
): Promise<string | null> {
  const fast = await resolveFastModel(store, currentProvider);
  if (!fast) return null;

  const userBlocks: string[] = [];
  if (ctx.cwd) userBlocks.push(`Working directory: ${ctx.cwd}`);
  if (ctx.history && ctx.history.length > 0) {
    userBlocks.push(
      'Recent commands:',
      ...ctx.history.slice(-5).map((c) => `  ${c}`)
    );
  }
  userBlocks.push('', `Request: ${prompt}`);

  try {
    const stream = streamWithRetry(() => fast.fastProvider.stream(
      {
        model: fast.fastModel,
        system: SUGGEST_SYSTEM,
        messages: [{ role: 'user', content: userBlocks.join('\n') }],
        tools: [],
        maxTokens: 200,
        temperature: 0.2,
      },
      fast.fastApiKey
    ));
    const raw = await collectText(stream);
    // Strip markdown fences / leading "$" if the model ignored instructions.
    return raw
      .replace(/^```(?:[a-z]+)?\n?/i, '')
      .replace(/\n?```$/i, '')
      .replace(/^\$ ?/, '')
      .replace(/^[#> ]+/, '')
      .trim()
      .split('\n')[0]
      ?.trim() ?? null;
  } catch (err) {
    logger.error('[terminal-ai] suggest failed:', err);
    return null;
  }
}

export async function explainError(
  store: SecretStore,
  currentProvider: ProviderId,
  stderr: string,
  ctx: ExplainContext = {}
): Promise<string | null> {
  const fast = await resolveFastModel(store, currentProvider);
  if (!fast) return null;

  const trimmed = stderr.length > 4000 ? stderr.slice(-4000) : stderr;
  const userBlocks: string[] = [];
  if (ctx.command) userBlocks.push(`Command: ${ctx.command}`);
  if (ctx.cwd) userBlocks.push(`Working directory: ${ctx.cwd}`);
  userBlocks.push('', 'Error output:', trimmed);

  try {
    const stream = streamWithRetry(() => fast.fastProvider.stream(
      {
        model: fast.fastModel,
        system: EXPLAIN_SYSTEM,
        messages: [{ role: 'user', content: userBlocks.join('\n') }],
        tools: [],
        maxTokens: 350,
        temperature: 0.2,
      },
      fast.fastApiKey
    ));
    return (await collectText(stream)) || null;
  } catch (err) {
    logger.error('[terminal-ai] explain failed:', err);
    return null;
  }
}

/** Default cwd hint when frontend doesn't pass one. */
export function defaultCwd(): string {
  return os.homedir();
}
