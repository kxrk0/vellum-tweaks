import * as os from 'node:os';
import type { SecretStore } from '../secrets';
import type { ProviderId } from '@shared/types';
import { resolveFastModel } from '../providers/fast-model';
import { streamWithRetry } from '../providers/retry';
import { logger } from '../core/logger';
import { agentShellDialect } from './manager';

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

/**
 * The shell this machine's terminal actually opens — asked, not assumed.
 *
 * `win32` used to mean `Windows (PowerShell)` here, and the hint that followed
 * told the model to prefer `Get-ChildItem` and `$null`. But `resolveShell`
 * opens **Git Bash** on Windows whenever Git for Windows is installed
 * (manager.ts, the default branch), so on the common Windows setup every
 * suggestion was written for the wrong shell. That is the same trap that once
 * had a model type `2>nul` into Git Bash and create a FILE called `nul` in the
 * user's repository (2026-09-14) — one layer up.
 *
 * `agentShellDialect()` is the cached, synchronous answer to "bash or
 * PowerShell on this machine" and picks Git Bash exactly as `resolveShell`
 * does. The one case it cannot see is a tab opened from a PROFILE, which may
 * name any shell; that profile surface has no UI of its own yet, and when it
 * gets one the session's own shell should travel with the request.
 */
function shellProfile(): { label: string; hint: string } {
  const dialect = agentShellDialect();
  if (process.platform === 'win32') {
    return dialect === 'powershell'
      ? {
          label: 'Windows (PowerShell)',
          hint: 'PowerShell on Windows. Prefer PowerShell-native cmdlets (Get-ChildItem, Select-Object, etc.) over POSIX equivalents. Use $null instead of /dev/null. Use backtick (`) for line continuation.',
        }
      : {
          label: 'Windows (Git Bash)',
          hint: 'Git Bash on Windows — POSIX tools, not PowerShell and not cmd.exe. Paths are /c/Users/..., not C:\\Users\\.... Use /dev/null, not nul. Windows-only executables still work by name (git, npm, node).',
        };
  }
  if (process.platform === 'darwin') {
    return {
      label: 'macOS (zsh)',
      hint: 'zsh on macOS. BSD coreutils — note that some flags differ from GNU (e.g., sed -i requires an empty backup arg).',
    };
  }
  return { label: 'Linux (bash)', hint: 'bash on Linux. GNU coreutils available.' };
}

export function suggestSystem(): string {
  const shell = shellProfile();
  return `You are a terminal command assistant. Output EXACTLY ONE shell command for the user's request — no explanation, no quotes, no markdown fences, just the raw command.

Target shell: ${shell.label}
${shell.hint}

Rules:
- One line only. Pipe / chain with && or ; if needed, but stay on one line.
- Quote paths that may contain spaces.
- Prefer safe, non-destructive commands. If the request implies destruction (rm -rf, force-push, drop database), still output the command — the UI types it onto the prompt line and the user presses Enter, so nothing runs unread.
- Never output prose, comments, or backticks.`;
}

export function explainSystem(): string {
  return `You are a terminal error explainer. The user pastes a recent error. Respond with:

1. ONE-line plain-language summary of what failed.
2. ONE-line suggested fix (concrete command or config change).

Keep total response under 4 lines. No markdown headings. No quotes around the suggestion.

Target shell: ${shellProfile().label}`;
}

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
        system: suggestSystem(),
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
        system: explainSystem(),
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
