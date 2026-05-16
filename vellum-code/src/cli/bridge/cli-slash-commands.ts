/**
 * cli-slash-commands — registry of the TUI-friendly subset of the
 * renderer's slash commands. Each entry is a self-contained handler;
 * the dispatcher matches by id and forwards the remainder of the
 * input as the `args` string.
 *
 * Editor-coupled slashes (`/show`, `/tabs`, `/init-agents`, etc.)
 * are intentionally absent — they have no terminal surface.
 *
 * The handler returns lines that the App pushes into the Static
 * timeline as `notice` rows (kind: 'notice'). Long output should
 * cap itself; the App doesn't paginate.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import type { AgentBridge } from './agent-bridge';

export interface SlashContext {
  bridge: AgentBridge | undefined;
  workspace: string;
  exit(): void;
  clear(): void;
  /** Push lines into the timeline. `color` defaults to gray. */
  notice(lines: string[] | string, color?: string): void;
  /** Append a divider + heading row. */
  heading(text: string): void;
}

export interface CliSlash {
  id: string;
  /** Short description shown in /help. */
  description: string;
  /** Optional usage suffix (`<query>`, etc.). */
  usage?: string;
  /** Tags for grouping in /help. */
  tags?: string[];
  /** Sync or async handler — returns nothing; uses ctx.notice() for output. */
  run(args: string, ctx: SlashContext): Promise<void> | void;
}

function runGit(args: string, cwd: string): string {
  try {
    return execSync(`git ${args}`, {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
      timeout: 10_000,
    }).trim();
  } catch (err) {
    const e = err as { stderr?: Buffer; stdout?: Buffer; message?: string };
    return String(e.stderr || e.stdout || e.message || 'git error');
  }
}

function tail(s: string, max: number): string {
  if (s.length <= max) return s;
  return '…' + s.slice(-max + 1);
}

export const cliSlashCommands: CliSlash[] = [
  // ── Core ────────────────────────────────────────────────────────
  {
    id: 'help',
    description: 'List available slash commands',
    tags: ['core'],
    run(_args, ctx) {
      const groups: Record<string, CliSlash[]> = {};
      for (const c of cliSlashCommands) {
        const g = c.tags?.[0] ?? 'misc';
        (groups[g] ??= []).push(c);
      }
      const lines: string[] = [];
      const order = ['core', 'session', 'workspace', 'git', 'metrics', 'system', 'misc'];
      for (const g of order) {
        const entries = groups[g];
        if (!entries) continue;
        lines.push(`◇ ${g}`);
        for (const c of entries) {
          const usage = c.usage ? ` ${c.usage}` : '';
          lines.push(`  /${c.id}${usage}  — ${c.description}`);
        }
      }
      ctx.notice(lines);
    },
  },
  {
    id: 'exit',
    description: 'Exit the REPL',
    tags: ['core'],
    run(_args, ctx) {
      ctx.exit();
    },
  },
  {
    id: 'quit',
    description: 'Alias for /exit',
    tags: ['core'],
    run(_args, ctx) {
      ctx.exit();
    },
  },
  {
    id: 'clear',
    description: 'Reset chat history + clear the screen',
    tags: ['core'],
    run(_args, ctx) {
      ctx.clear();
    },
  },
  {
    id: 'reset',
    description: 'Alias for /clear',
    tags: ['core'],
    run(_args, ctx) {
      ctx.clear();
    },
  },
  {
    id: 'abort',
    description: 'Abort the current turn',
    tags: ['core'],
    run(_args, ctx) {
      if (!ctx.bridge) {
        ctx.notice('No active agent.', 'yellow');
        return;
      }
      ctx.bridge.abort();
      ctx.notice('Abort requested.', 'yellow');
    },
  },

  // ── Workspace ──────────────────────────────────────────────────
  {
    id: 'cwd',
    description: 'Print the workspace root',
    tags: ['workspace'],
    run(_args, ctx) {
      ctx.notice(ctx.workspace);
    },
  },
  {
    id: 'tree',
    description: 'Print up to 40 tracked file paths under the workspace',
    tags: ['workspace'],
    run(_args, ctx) {
      const out = runGit('ls-files', ctx.workspace);
      const files = out.split('\n').filter(Boolean).slice(0, 40);
      ctx.notice(files.length ? files : ['(no tracked files)']);
    },
  },
  {
    id: 'scope',
    description: 'Set a sticky context preamble for this chat (200 char cap)',
    usage: '<text>',
    tags: ['workspace'],
    run(args, ctx) {
      const text = args.trim().slice(0, 200);
      if (!text) {
        ctx.notice('Usage: /scope <text>', 'yellow');
        return;
      }
      ctx.notice(`Scope set: ${text}`);
      // Phase 5: persist into chat row + inject into system prompt.
    },
  },

  // ── Git ────────────────────────────────────────────────────────
  {
    id: 'diff',
    description: 'Show unstaged + staged git diff (truncated)',
    usage: '[file]',
    tags: ['git'],
    run(args, ctx) {
      const cmd = args.trim() ? `diff -- ${JSON.stringify(args.trim())}` : 'diff';
      const out = runGit(cmd, ctx.workspace);
      const trimmed = tail(out, 4000);
      ctx.notice(trimmed || '(no changes)');
    },
  },
  {
    id: 'git',
    description: 'Run an arbitrary git command (timed)',
    usage: '<args>',
    tags: ['git'],
    run(args, ctx) {
      if (!args.trim()) {
        ctx.notice('Usage: /git <args>', 'yellow');
        return;
      }
      const out = runGit(args, ctx.workspace);
      ctx.notice(tail(out, 4000));
    },
  },
  {
    id: 'git-log',
    description: 'Last 10 commits on the current branch',
    tags: ['git'],
    run(_args, ctx) {
      const out = runGit('log --oneline -n 10', ctx.workspace);
      ctx.notice(out || '(no commits)');
    },
  },
  {
    id: 'branches',
    description: 'List local branches',
    tags: ['git'],
    run(_args, ctx) {
      const out = runGit('branch --sort=-committerdate', ctx.workspace);
      ctx.notice(out || '(no branches)');
    },
  },

  // ── Session ─────────────────────────────────────────────────────
  {
    id: 'mode',
    description: 'Show current agent mode',
    tags: ['session'],
    run(_args, ctx) {
      ctx.notice(ctx.bridge ? `mode: ${ctx.bridge.modeId}` : '(no agent)');
    },
  },
  {
    id: 'model',
    description: 'Show current provider · model',
    tags: ['session'],
    run(_args, ctx) {
      ctx.notice(
        ctx.bridge ? `${ctx.bridge.provider} · ${ctx.bridge.model}` : '(no agent)'
      );
    },
  },

  // ── Metrics ────────────────────────────────────────────────────
  {
    id: 'usage',
    description: 'Print the LLM audit log roll-up for today + this month',
    tags: ['metrics'],
    run(_args, ctx) {
      try {
        const homeBase = path.join(
          process.env['HOME'] || process.env['USERPROFILE'] || '.',
          '.vellum',
          'cli'
        );
        const audit = path.join(homeBase, 'llm-audit.jsonl');
        if (!fs.existsSync(audit)) {
          ctx.notice('(no usage recorded yet)');
          return;
        }
        const raw = fs.readFileSync(audit, 'utf8').split('\n').filter(Boolean);
        const today = new Date();
        const todayKey = today.toISOString().slice(0, 10);
        const monthKey = today.toISOString().slice(0, 7);
        let inDay = 0,
          outDay = 0,
          inMonth = 0,
          outMonth = 0;
        for (const line of raw.slice(-10_000)) {
          try {
            const entry = JSON.parse(line) as {
              ts?: number;
              in?: number;
              out?: number;
            };
            const ts = new Date(entry.ts ?? 0).toISOString();
            if (ts.startsWith(todayKey)) {
              inDay += entry.in ?? 0;
              outDay += entry.out ?? 0;
            }
            if (ts.startsWith(monthKey)) {
              inMonth += entry.in ?? 0;
              outMonth += entry.out ?? 0;
            }
          } catch {
            /* skip malformed line */
          }
        }
        const lines = [
          'Usage:',
          `  today  ${inDay} in / ${outDay} out`,
          `  month  ${inMonth} in / ${outMonth} out`,
        ];
        ctx.notice(lines);
      } catch (err) {
        ctx.notice(`/usage failed: ${(err as Error).message}`, 'red');
      }
    },
  },

  // ── System ─────────────────────────────────────────────────────
  {
    id: 'doctor',
    description: 'Print a health snapshot (versions, paths, db size)',
    tags: ['system'],
    run(_args, ctx) {
      const lines = [
        `node    ${process.version}`,
        `os      ${process.platform} ${process.arch}`,
        `cwd     ${process.cwd()}`,
        `workspace  ${ctx.workspace}`,
      ];
      if (ctx.bridge) {
        lines.push(`agent   ${ctx.bridge.provider} · ${ctx.bridge.model} (${ctx.bridge.modeId})`);
        if (ctx.bridge.chatId) lines.push(`chat    ${ctx.bridge.chatId}`);
      }
      ctx.notice(lines);
    },
  },
];

export function findSlash(id: string): CliSlash | undefined {
  return cliSlashCommands.find((c) => c.id === id);
}
