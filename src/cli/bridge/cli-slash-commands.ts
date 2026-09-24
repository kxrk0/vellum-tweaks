/**
 * cli-slash-commands — TUI-friendly subset of the renderer's slash
 * registry. Editor-coupled slashes (`/show`, `/tabs`, `/init-agents`)
 * are intentionally absent.
 *
 * Each handler uses `ctx.notice([...lines])` to push output as a
 * notice row in the Static timeline. Long output should self-cap;
 * the App doesn't paginate.
 */

import { formatAgentRows, customAgentHint } from './agent-rows';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { AgentBridge } from './agent-bridge';
import { CLI_MODE_IDS } from '../types';
import { HOOK_EVENTS } from '@shared/hook-events';
import { PROVIDER_ENV_VARS } from '@shared/provider-env';
import type { ModeId, ProviderId } from '../types';
import { readAuditEntries, bucketByDay, sparkline, percentile } from './metrics';
import { saveSecret, listKeyStatus, maskKey } from './secret-store';
import { readPrefs, writePrefs, type Prefs } from './prefs-store';
import { effortSummary, parseEffortArgs } from '@shared/reasoning-effort';
import { getScope, setScope, clearScope } from './scope-store';
import { detectLang, tint } from './syntax-tint';
import { listFailureNotice } from './list-outcome';

export interface SlashContext {
  bridge: AgentBridge | undefined;
  workspace: string;
  exit(): void;
  clear(): void;
  /** Push lines into the timeline. `color` defaults to gray. */
  notice(lines: string[] | string, color?: string): void;
  heading(text: string): void;
  /** App-state toggle — expand or collapse thinking blocks inline. */
  setThinkingExpanded?(expanded: boolean): void;
  /** Toggle multi-line input mode (Enter=newline, Ctrl+D=submit). */
  setMultilineMode?(on: boolean): void;
  /** Re-open the setup wizard (no bridge required). */
  openSetup?(): void;
  /** Open the modal provider picker (OpenCode-style). */
  openProviderPicker?(): void;
  /** Open the model picker for the active provider. */
  openModelPicker?(): void;
}

export interface CliSlash {
  id: string;
  description: string;
  usage?: string;
  tags?: string[];
  run(args: string, ctx: SlashContext): Promise<void> | void;
}

// ── Helpers ────────────────────────────────────────────────────────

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

function runNpmScript(script: string, cwd: string, timeoutMs = 120_000): string {
  try {
    return execSync(`npm run ${script}`, {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
      timeout: timeoutMs,
    }).trim();
  } catch (err) {
    const e = err as { stderr?: Buffer; stdout?: Buffer; status?: number };
    const out = String(e.stdout || '') + String(e.stderr || '');
    return `(exit ${e.status ?? 1})\n${out}`.trim();
  }
}

function tail(s: string, max: number): string {
  if (s.length <= max) return s;
  return '…' + s.slice(-max + 1);
}

function readClipboard(): string | null {
  try {
    if (process.platform === 'win32') {
      const r = spawnSync('powershell', ['-NoProfile', '-Command', 'Get-Clipboard'], {
        encoding: 'utf8',
        timeout: 2000,
      });
      return r.status === 0 ? (r.stdout ?? '').trimEnd() : null;
    }
    if (process.platform === 'darwin') {
      const r = spawnSync('pbpaste', [], { encoding: 'utf8', timeout: 2000 });
      return r.status === 0 ? r.stdout : null;
    }
    // POSIX — try xclip / xsel
    for (const cmd of [
      ['xclip', '-selection', 'clipboard', '-o'],
      ['xsel', '--clipboard', '--output'],
      ['wl-paste'],
    ]) {
      const r = spawnSync(cmd[0]!, cmd.slice(1), { encoding: 'utf8', timeout: 2000 });
      if (r.status === 0) return r.stdout;
    }
    return null;
  } catch {
    return null;
  }
}

const SESSION_START_MS = Date.now();
const STARS_PATH = path.join(os.homedir(), '.vellum', 'cli', 'stars.json');
interface StarEntry { ts: number; chatId: string | null; turnText: string; note?: string; }
function readStars(): StarEntry[] {
  try {
    const raw = fs.readFileSync(STARS_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
function writeStars(entries: StarEntry[]): void {
  fs.mkdirSync(path.dirname(STARS_PATH), { recursive: true });
  fs.writeFileSync(STARS_PATH, JSON.stringify(entries, null, 2), { encoding: 'utf8', mode: 0o600 });
}

const PROVIDER_IDS: ProviderId[] = [
  'anthropic',
  'openai',
  'google',
  'openrouter',
  'groq',
  'deepseek',
  'ollama',
];



// ── Registry ───────────────────────────────────────────────────────

export const cliSlashCommands: CliSlash[] = [
  // ────────────────────────── Core ────────────────────────────
  {
    id: 'help',
    description: 'List available slash commands (pass a tag to filter)',
    usage: '[tag]',
    tags: ['core'],
    run(args, ctx) {
      const filter = args.trim().toLowerCase();
      const groups: Record<string, CliSlash[]> = {};
      for (const c of cliSlashCommands) {
        const g = c.tags?.[0] ?? 'misc';
        if (filter && g !== filter) continue;
        (groups[g] ??= []).push(c);
      }
      const lines: string[] = [];
      const order = ['core', 'mode', 'session', 'workspace', 'git', 'build', 'metrics', 'plugins', 'system', 'misc'];
      for (const g of order) {
        const entries = groups[g];
        if (!entries) continue;
        lines.push(`◇ ${g}`);
        for (const c of entries) {
          const usage = c.usage ? ` ${c.usage}` : '';
          lines.push(`  /${c.id}${usage}  — ${c.description}`);
        }
      }
      if (lines.length === 0 && filter) {
        return ctx.notice(`no slashes under tag '${filter}'. Try: core mode session workspace git build metrics plugins system`, 'yellow');
      }
      ctx.notice(lines);
    },
  },
  {
    id: 'env',
    description: 'Print vellum-related env vars (keys masked)',
    tags: ['system'],
    run(_a, ctx) {
      // The key names come from the map, not from a copy: this list carried
      // six of the seven and the one it dropped is the provider this install
      // runs on.
      const interesting = [
        'NODE_ENV',
        'EDITOR',
        'NO_COLOR',
        'TERM',
        'WT_SESSION',
        ...Object.values(PROVIDER_ENV_VARS),
        'HTTP_PROXY',
        'HTTPS_PROXY',
      ];
      const lines = interesting.map((name) => {
        const v = process.env[name];
        if (!v) return `  ${name.padEnd(22)} (unset)`;
        const masked = name.endsWith('_API_KEY') ? maskKey(v) : v;
        return `  ${name.padEnd(22)} ${masked}`;
      });
      ctx.notice(lines);
    },
  },
  {
    id: 'welcome',
    description: 'Re-render the welcome card in the timeline',
    tags: ['core'],
    run(_a, ctx) {
      ctx.notice([
        'Vellum Code CLI',
        '  /help            list all commands',
        '  /provider        pick provider + key',
        '  /model           pick model',
        '  /clipboard       attach clipboard',
        '  /draft           multi-line via $EDITOR',
        '  /shortcut-help   keyboard reference',
        '  Ctrl+C twice     exit',
      ]);
    },
  },
  {
    id: 'clear-all',
    description: 'Wipe ALL CLI state (chats, secrets, prefs, stars, history) — irreversible',
    usage: '[confirm]',
    tags: ['system'],
    run(args, ctx) {
      if (args.trim() !== 'confirm') {
        return ctx.notice(
          [
            '⚠ This deletes ~/.vellum/cli/* (chats, secrets, prefs, stars, history, plugins).',
            '  Type `/clear-all confirm` to proceed.',
          ],
          'red'
        );
      }
      try {
        const home = path.join(os.homedir(), '.vellum', 'cli');
        for (const entry of ['vellum.db', 'secrets.json', 'prefs.json', 'stars.json', 'history.json', 'last-session.json', 'llm-audit.jsonl']) {
          try { fs.unlinkSync(path.join(home, entry)); } catch { /* missing is fine */ }
        }
        ctx.notice('CLI state wiped. Restart `vellum` to reconfigure.', 'yellow');
      } catch (err) {
        ctx.notice(`/clear-all failed: ${(err as Error).message}`, 'red');
      }
    },
  },
  {
    id: 'cost',
    description: 'Alias for /spend — daily/monthly token + USD rollup',
    tags: ['metrics'],
    run(args, ctx) {
      // Delegate to the canonical /spend handler.
      const spend = findSlash('spend');
      return spend?.run(args, ctx);
    },
  },
  {
    id: 'restart',
    description: 'Re-init the bridge (re-read env, re-load .vellum/mcp.json, etc.)',
    tags: ['system'],
    run(_a, ctx) {
      if (!ctx.openSetup) return ctx.notice('(restart requires the picker surface)', 'yellow');
      ctx.notice('reopen the setup picker — old bridge will retire on next pick', 'gray');
      ctx.openSetup();
    },
  },
  {
    id: 'paste',
    description: 'Alias for /clipboard',
    tags: ['core'],
    run(_a, ctx) {
      const text = readClipboard();
      if (text === null) {
        return ctx.notice('(clipboard unavailable — install xclip/xsel on Linux)', 'yellow');
      }
      const trimmed = text.trim();
      if (!trimmed) return ctx.notice('(clipboard empty)', 'yellow');
      ctx.notice([
        'Clipboard contents (first 800 chars):',
        '```',
        trimmed.slice(0, 800),
        '```',
      ]);
    },
  },
  {
    id: 'uptime',
    description: 'How long this REPL session has been running',
    tags: ['system'],
    run(_a, ctx) {
      const elapsed = Date.now() - SESSION_START_MS;
      const totalSec = Math.floor(elapsed / 1000);
      const hours = Math.floor(totalSec / 3600);
      const minutes = Math.floor((totalSec % 3600) / 60);
      const seconds = totalSec % 60;
      const parts: string[] = [];
      if (hours) parts.push(`${hours}h`);
      if (hours || minutes) parts.push(`${minutes}m`);
      parts.push(`${seconds}s`);
      ctx.notice(`session uptime: ${parts.join(' ')}`);
    },
  },
  {
    id: 'dashboard',
    description: 'Full status snapshot: agent + spend + history + MCP + plugins + keys',
    tags: ['core'],
    async run(_a, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const stats = ctx.bridge.contextStats();
      const spend = (await ctx.bridge.getSpendStatus()) as null | {
        usage?: { today?: { total?: number }; todayUsd?: number };
      };
      const mcp = ctx.bridge.mcpStatus();
      const sessions = ctx.bridge.listSessions(3);
      const keys = listKeyStatus().filter((s) => s.source === 'env' || s.source === 'file');

      const lines: string[] = [];
      lines.push('— agent —');
      lines.push(`  ${ctx.bridge.provider} · ${ctx.bridge.model} (${ctx.bridge.modeId})`);
      lines.push(`  chat ${ctx.bridge.chatId?.slice(0, 8) ?? '(unsaved)'}`);
      lines.push(`  ${stats.historyLength} msgs · ~${stats.estTokens} tok`);
      lines.push('');
      lines.push('— spend —');
      if (spend?.usage?.today) {
        const total = spend.usage.today.total ?? 0;
        const usd = spend.usage.todayUsd ?? 0;
        lines.push(`  ${total} tokens today${usd ? `  $${usd.toFixed(4)}` : ''}`);
      } else {
        lines.push('  (no spend data yet)');
      }
      lines.push('');
      lines.push('— mcp —');
      if (mcp.length === 0) lines.push('  (no MCP servers)');
      else {
        for (const s of mcp.slice(0, 5)) {
          lines.push(`  ${s.name}  ${s.state}  ${s.toolCount} tools`);
        }
      }
      lines.push('');
      lines.push('— recent chats —');
      if (sessions.length === 0) lines.push('  (none)');
      else {
        for (const s of sessions) {
          lines.push(`  ${s.id.slice(0, 8)}  ${s.messageCount}m  ${s.title.slice(0, 50)}`);
        }
      }
      lines.push('');
      lines.push('— keys —');
      lines.push(`  ${keys.map((k) => `${k.provider}(${k.source})`).join(' · ') || '(none set)'}`);
      ctx.notice(lines);
    },
  },
  {
    id: 'info',
    description: 'Combined readout: agent config + last turn + spend snapshot',
    tags: ['core'],
    async run(_a, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const stats = ctx.bridge.contextStats();
      const spend = (await ctx.bridge.getSpendStatus()) as null | {
        usage?: { today?: { total?: number }; todayUsd?: number };
      };
      const lines = [
        `agent     ${ctx.bridge.provider} · ${ctx.bridge.model} (${ctx.bridge.modeId})`,
        `chat      ${ctx.bridge.chatId ?? '(unsaved)'}`,
        `history   ${stats.historyLength} msgs · ~${stats.estTokens} tok`,
        `cwd       ${ctx.bridge.workspace}`,
      ];
      if (spend?.usage?.today) {
        const today = spend.usage.today.total ?? 0;
        const usd = spend.usage.todayUsd ?? 0;
        lines.push(`spend     ${today} tok today${usd ? `  $${usd.toFixed(4)}` : ''}`);
      }
      ctx.notice(lines);
    },
  },
  {
    id: 'env-set',
    description: 'Set an env var for the rest of the session (in-process only)',
    usage: '<NAME> <value>',
    tags: ['system'],
    run(args, ctx) {
      const m = args.trim().match(/^([A-Z_][A-Z0-9_]*)\s+(.+)$/);
      if (!m) return ctx.notice('Usage: /env-set <NAME> <value>', 'yellow');
      const [, name, value] = m;
      process.env[name!] = value;
      ctx.notice(`${name} set for this session (not persisted)`, 'white');
    },
  },
  {
    id: 'version-json',
    description: 'Machine-readable version block',
    tags: ['system'],
    run(_a, ctx) {
      try {
        const __filename = fileURLToPath(import.meta.url);
        const __dirname = path.dirname(__filename);
        const ROOT = path.resolve(__dirname, '..', '..', '..');
        const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
        ctx.notice(JSON.stringify({
          version: pkg.version,
          node: process.version,
          platform: process.platform,
          arch: process.arch,
        }, null, 2));
      } catch {
        ctx.notice('(version lookup failed)', 'red');
      }
    },
  },
  {
    id: 'last',
    description: 'Print the last N user+assistant turns inline',
    usage: '[N]',
    tags: ['session'],
    run(args, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const n = Math.max(1, Math.min(20, parseInt(args.trim(), 10) || 3));
      const history = ctx.bridge.getHistory().slice(-n * 2);
      const lines: string[] = [];
      for (const m of history) {
        const blocks = Array.isArray(m.content) ? m.content : [];
        const text = blocks
          .filter((b) => (b as { type: string }).type === 'text')
          .map((b) => (b as { text: string }).text)
          .join('\n');
        if (!text.trim()) continue;
        lines.push(`◇ ${m.role}`);
        lines.push(...text.split('\n').slice(0, 8).map((l) => `  ${l}`));
        lines.push('');
      }
      if (lines.length === 0) return ctx.notice('(no recent turns)');
      ctx.notice(lines);
    },
  },
  {
    id: 'file-create',
    description: 'Create a new file (workspace-relative) and open in $EDITOR',
    usage: '<path>',
    tags: ['workspace'],
    run(args, ctx) {
      const target = args.trim();
      if (!target) return ctx.notice('Usage: /file-create <path>', 'yellow');
      try {
        const abs = path.resolve(ctx.workspace, target);
        // Don't blow over an existing file.
        if (fs.existsSync(abs)) {
          return ctx.notice(`(${target} already exists — use /open instead)`, 'yellow');
        }
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, '', 'utf8');
        const editor = process.env['EDITOR'] ?? (process.platform === 'win32' ? 'notepad' : 'nano');
        const r = spawnSync(editor, [abs], { stdio: 'inherit' });
        ctx.notice(`created ${target}${r.status !== 0 ? ' (editor exited non-zero)' : ''}`, 'white');
      } catch (err) {
        ctx.notice(`/file-create failed: ${(err as Error).message}`, 'red');
      }
    },
  },
  {
    id: 'open',
    description: 'Open a workspace file in $EDITOR',
    usage: '<path>',
    tags: ['workspace'],
    run(args, ctx) {
      const target = args.trim();
      if (!target) return ctx.notice('Usage: /open <path>', 'yellow');
      const editor = process.env['EDITOR'] ?? (process.platform === 'win32' ? 'notepad' : 'nano');
      const abs = path.resolve(ctx.workspace, target);
      const r = spawnSync(editor, [abs], { stdio: 'inherit' });
      if (r.status !== 0) ctx.notice('(editor exited non-zero)', 'yellow');
    },
  },
  {
    id: 'count-tokens',
    description: 'Estimate token count for a sample text (passed inline or from file)',
    usage: '<text | @path>',
    tags: ['metrics'],
    run(args, ctx) {
      const arg = args.trim();
      if (!arg) return ctx.notice('Usage: /count-tokens <text | @path>', 'yellow');
      let text = arg;
      if (arg.startsWith('@')) {
        try {
          text = fs.readFileSync(path.resolve(ctx.workspace, arg.slice(1)), 'utf8');
        } catch (err) {
          return ctx.notice(`(could not read: ${(err as Error).message})`, 'red');
        }
      }
      // Heuristic: max(chars/4, word count). Matches the prompt token chip.
      const chars = Math.ceil(text.length / 4);
      const words = text.split(/\s+/).filter(Boolean).length;
      ctx.notice(`~${Math.max(chars, words)} tokens (${text.length} chars, ${words} words)`);
    },
  },
  {
    id: 'help-search',
    description: 'Fuzzy-match slash names + descriptions',
    usage: '<query>',
    tags: ['core'],
    run(args, ctx) {
      const q = args.trim().toLowerCase();
      if (!q) return ctx.notice('Usage: /help-search <query>', 'yellow');
      const hits = cliSlashCommands
        .filter((c) =>
          c.id.toLowerCase().includes(q) || c.description.toLowerCase().includes(q)
        )
        .slice(0, 20);
      if (hits.length === 0) return ctx.notice(`(no slash matches "${q}")`, 'yellow');
      ctx.notice(
        hits.map((c) => {
          const usage = c.usage ? ` ${c.usage}` : '';
          return `  /${c.id}${usage}  — ${c.description}`;
        })
      );
    },
  },
  {
    id: 'mode-info',
    description: 'Describe each mode (capabilities, default behaviour)',
    tags: ['mode'],
    run(_a, ctx) {
      ctx.notice([
        'mode    tools enabled    diff-approval',
        'ask     read-only        N/A (writes rejected)',
        'agent   read + write     every diff confirmed',
      ]);
    },
  },
  {
    id: 'about',
    description: 'Print version, runtime, and CLI feature surface count',
    tags: ['core'],
    run(_a, ctx) {
      ctx.notice([
        'Vellum Code CLI',
        '',
        `node       ${process.version}`,
        `os         ${process.platform} ${process.arch}`,
        `slashes    ${cliSlashCommands.length}`,
        '',
        'docs:      https://opencode.ai / vellum-code/docs/CLI.md',
        'issues:    https://github.com/anthropics/claude-code/issues',
      ]);
    },
  },
  {
    id: 'notes',
    description: 'Append or list scratch notes (~/.vellum/cli/notes.md)',
    usage: '[text]',
    tags: ['session'],
    run(args, ctx) {
      const file = path.join(os.homedir(), '.vellum', 'cli', 'notes.md');
      const text = args.trim();
      if (!text) {
        try {
          const body = fs.readFileSync(file, 'utf8');
          const lines = body.split('\n').filter(Boolean);
          if (lines.length === 0) return ctx.notice('(no notes yet — `/notes <text>` to add one)');
          ctx.notice(lines.slice(-15));
        } catch {
          ctx.notice('(no notes yet — `/notes <text>` to add one)');
        }
        return;
      }
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const line = `- ${new Date().toISOString().slice(0, 16).replace('T', ' ')} · ${text}\n`;
        fs.appendFileSync(file, line, 'utf8');
        ctx.notice(`noted (${file})`, 'white');
        void ctx;
      } catch (err) {
        ctx.notice(`/notes failed: ${(err as Error).message}`, 'red');
      }
    },
  },
  {
    id: 'history-search',
    description: 'Search local prompt history (~/.vellum/cli/history.json)',
    usage: '<query>',
    tags: ['session'],
    run(args, ctx) {
      const query = args.trim().toLowerCase();
      if (!query) return ctx.notice('Usage: /history-search <query>', 'yellow');
      const file = path.join(os.homedir(), '.vellum', 'cli', 'history.json');
      try {
        const raw = fs.readFileSync(file, 'utf8');
        const entries = JSON.parse(raw) as string[];
        const hits = entries
          .map((e, i) => ({ idx: i, text: e }))
          .filter((e) => e.text.toLowerCase().includes(query))
          .slice(-15);
        if (hits.length === 0) return ctx.notice(`(no history match for "${query}")`);
        ctx.notice(hits.map((h) => `  ${String(h.idx).padStart(3)}  ${h.text.slice(0, 80)}`));
      } catch {
        ctx.notice('(no history yet)');
      }
    },
  },
  {
    id: 'agent-run',
    description: 'Dispatch a single-shot subagent — returns when the child finishes',
    usage: '<agent-type> <prompt>',
    tags: ['plugins'],
    async run(args, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const [type, ...rest] = args.trim().split(/\s+/);
      const prompt = rest.join(' ');
      if (!type || !prompt) {
        return ctx.notice('Usage: /agent-run <type> <prompt>', 'yellow');
      }
      ctx.notice(`dispatching '${type}' subagent…`, 'gray');
      try {
        const result = await ctx.bridge.dispatchSubagent(type, prompt);
        const lines = result.split('\n').slice(0, 80);
        ctx.notice([`subagent '${type}' result:`, ...lines]);
      } catch (err) {
        ctx.notice(`/agent-run failed: ${(err as Error).message}`, 'red');
      }
    },
  },
  {
    id: 'quick',
    description: 'Ask a one-off question without polluting history (best-effort)',
    usage: '<prompt>',
    tags: ['core'],
    async run(args, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const text = args.trim();
      if (!text) return ctx.notice('Usage: /quick <prompt>', 'yellow');
      // Best-effort: capture history depth, submit, then rewind so the
      // turn doesn't accumulate in the chat. Tools / write side-effects
      // still happen — this is just a transient view-only signal.
      const before = ctx.bridge.getHistory().length;
      ctx.notice('(quick) submitting…', 'gray');
      try {
        await ctx.bridge.submit(text);
      } catch (err) {
        ctx.notice(`/quick failed: ${(err as Error).message}`, 'red');
        return;
      }
      // Pop everything added since `before`.
      const history = ctx.bridge.getHistory();
      const added = history.length - before;
      for (let i = 0; i < added; i++) ctx.bridge.popLastTurn();
      ctx.notice(`(quick) discarded ${added} turn(s) from history`, 'gray');
    },
  },
  {
    id: 'resume',
    description: 'Resume the most recent chat session in this workspace',
    tags: ['session'],
    run(_a, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const sessions = ctx.bridge.listSessions(2);
      const candidate = sessions.find((s) => s.id !== ctx.bridge!.chatId) ?? sessions[0];
      if (!candidate) return ctx.notice('(no other chat sessions to resume)', 'yellow');
      if (ctx.bridge.jumpToSession(candidate.id)) {
        ctx.notice(`resumed ${candidate.id.slice(0, 8)} — "${candidate.title.slice(0, 60)}"`, 'white');
      } else {
        ctx.notice('(resume failed — persistence unavailable)', 'red');
      }
    },
  },
  {
    id: 'retry',
    description: 'Alias for /replay — re-run last user message',
    tags: ['core'],
    async run(_a, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const last = ctx.bridge.lastUserText();
      if (!last) return ctx.notice('(no previous user turn to retry)', 'yellow');
      try {
        await ctx.bridge.submit(last);
      } catch (err) {
        ctx.notice(`/retry failed: ${(err as Error).message}`, 'red');
      }
    },
  },
  {
    id: 'archive',
    description: 'Archive a chat session (defaults to the active one)',
    usage: '[id-prefix]',
    tags: ['session'],
    run(args, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const ok = ctx.bridge.archiveChat(args.trim() || undefined);
      ctx.notice(ok ? 'chat archived (hidden from /recents)' : '(archive failed — no match or persistence unavailable)', ok ? 'yellow' : 'red');
    },
  },
  {
    id: 'workspace-info',
    description: 'Combined snapshot: cwd / DNA / git status / recent commits',
    tags: ['workspace'],
    async run(_a, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const dna = (await ctx.bridge.getDna()) as Record<string, unknown> | null;
      const lines = [
        `cwd       ${ctx.workspace}`,
        dna ? `dna       ${JSON.stringify(dna).slice(0, 140)}` : 'dna       (scan pending)',
        '',
        '— git status —',
        runGit('status --short --branch', ctx.workspace).split('\n').slice(0, 12).join('\n'),
        '',
        '— last 5 commits —',
        runGit('log --oneline -n 5', ctx.workspace),
      ];
      ctx.notice(lines);
    },
  },
  {
    id: 'multi',
    description: 'Enter multi-line prompt mode (Enter=newline, Ctrl+D=submit)',
    tags: ['core'],
    run(_a, ctx) {
      if (!ctx.setMultilineMode) return ctx.notice('(multi-line not available)', 'yellow');
      ctx.setMultilineMode(true);
      ctx.notice('multi-line mode ON — Enter inserts newline, Ctrl+D submits, /single to exit', 'white');
    },
  },
  {
    id: 'single',
    description: 'Exit multi-line mode and return to single-line input',
    tags: ['core'],
    run(_a, ctx) {
      if (!ctx.setMultilineMode) return ctx.notice('(multi-line not available)', 'yellow');
      ctx.setMultilineMode(false);
      ctx.notice('multi-line mode OFF', 'gray');
    },
  },
  {
    id: 'draft',
    description: 'Compose a multi-line message in $EDITOR, submit on save',
    tags: ['core'],
    async run(_a, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const editor = process.env['EDITOR'] ?? (process.platform === 'win32' ? 'notepad' : 'nano');
      const tmp = path.join(os.tmpdir(), `vellum-draft-${Date.now()}.md`);
      try {
        fs.writeFileSync(tmp, '<!-- Write your message below; save + exit to send. -->\n\n', 'utf8');
        const r = spawnSync(editor, [tmp], { stdio: 'inherit' });
        if (r.status !== 0) return ctx.notice('(editor exited non-zero — nothing sent)', 'yellow');
        const body = fs.readFileSync(tmp, 'utf8')
          .split('\n')
          .filter((l) => !l.startsWith('<!--'))
          .join('\n')
          .trim();
        if (!body) return ctx.notice('(empty draft — nothing sent)', 'yellow');
        await ctx.bridge.submit(body);
      } catch (err) {
        ctx.notice(`/draft failed: ${(err as Error).message}`, 'red');
      } finally {
        try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
      }
    },
  },
  {
    id: 'memory-import',
    description: 'Import a markdown file as a memory entry',
    usage: '<path>',
    tags: ['plugins'],
    async run(args, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const file = args.trim();
      if (!file) return ctx.notice('Usage: /memory-import <path>', 'yellow');
      try {
        const abs = path.resolve(ctx.workspace, file);
        const body = fs.readFileSync(abs, 'utf8');
        const name = path.basename(file, path.extname(file));
        const id = await ctx.bridge.saveMemory(body, { name });
        ctx.notice(`imported ${file} as memory ${id}`, 'white');
      } catch (err) {
        ctx.notice(`/memory-import failed: ${(err as Error).message}`, 'red');
      }
    },
  },
  {
    id: 'shell',
    description: 'Run a shell command in the workspace (5s timeout)',
    usage: '<cmd>',
    tags: ['workspace'],
    run(args, ctx) {
      const cmd = args.trim();
      if (!cmd) return ctx.notice('Usage: /shell <command>', 'yellow');
      try {
        const out = execSync(cmd, {
          cwd: ctx.workspace,
          stdio: ['ignore', 'pipe', 'pipe'],
          encoding: 'utf8',
          timeout: 5_000,
        });
        ctx.notice(out.trim() || '(no output)');
      } catch (err) {
        const e = err as { stdout?: Buffer; stderr?: Buffer; status?: number };
        const out = String(e.stdout || '') + String(e.stderr || '');
        ctx.notice(`(exit ${e.status ?? 1})\n${out.trim()}`, 'red');
      }
    },
  },
  {
    id: 'search-tools',
    description: 'Fuzzy-match tool descriptions',
    usage: '<query>',
    tags: ['system'],
    run(args, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const query = args.trim().toLowerCase();
      if (!query) return ctx.notice('Usage: /search-tools <query>', 'yellow');
      const hits = ctx.bridge.listTools().filter((t) =>
        t.name.toLowerCase().includes(query) ||
        t.description.toLowerCase().includes(query)
      );
      if (hits.length === 0) return ctx.notice(`(no tools match "${query}")`, 'yellow');
      ctx.notice(hits.slice(0, 12).map((t) => `  ${t.name.padEnd(28)} ${t.description}`));
    },
  },
  {
    id: 'sessions-archive-old',
    description: 'Archive chats older than N days (default 30)',
    usage: '[days]',
    tags: ['session'],
    run(args, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const days = Math.max(1, parseInt(args.trim(), 10) || 30);
      const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
      const all = ctx.bridge.listSessions(200);
      let archived = 0;
      for (const s of all) {
        if (s.updated < cutoff && !s.archived) {
          if (ctx.bridge.archiveChat(s.id)) archived++;
        }
      }
      ctx.notice(`archived ${archived} session(s) older than ${days}d`, 'yellow');
    },
  },
  {
    id: 'clear-history',
    description: 'Wipe the local prompt history.json (irreversible)',
    tags: ['system'],
    run(_a, ctx) {
      const file = path.join(os.homedir(), '.vellum', 'cli', 'history.json');
      try {
        fs.unlinkSync(file);
        ctx.notice('prompt history wiped', 'yellow');
      } catch {
        ctx.notice('(nothing to clear)', 'gray');
      }
    },
  },
  {
    id: 'shortcut-help',
    description: 'Print non-slash keyboard shortcuts for the REPL',
    tags: ['core'],
    run(_a, ctx) {
      ctx.notice([
        'Keyboard shortcuts:',
        '',
        '  Enter           submit the prompt',
        '  ↑/↓             scroll prompt history (or dropdown when open)',
        '  /               open slash autocomplete dropdown',
        '  @               open file-mention dropdown',
        '  Tab             insert highlighted dropdown entry',
        '  Esc             dismiss open dropdown / dialog',
        '  Ctrl+C          abort current turn; double-tap to exit when idle',
        '',
        'Inside DiffPrompt:',
        '  a / Enter       apply',
        '  s               skip (reject)',
        '  e               open $EDITOR to tweak then apply',
        '  A / R           bulk apply / reject (when queue ≥ 3)',
      ]);
    },
  },
  {
    id: 'share',
    description: 'Print a shareable markdown snippet of the last N turns',
    usage: '[N]',
    tags: ['session'],
    run(args, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const n = Math.max(1, Math.min(40, parseInt(args.trim(), 10) || 8));
      const history = ctx.bridge.getHistory().slice(-n * 2);
      const lines: string[] = ['```markdown'];
      lines.push(`# Vellum Code session — ${new Date().toISOString().slice(0, 10)}`);
      lines.push('');
      for (const m of history) {
        const blocks = Array.isArray(m.content) ? m.content : [];
        const text = blocks
          .filter((b) => (b as { type: string }).type === 'text')
          .map((b) => (b as { text: string }).text)
          .join('\n');
        if (!text.trim()) continue;
        lines.push(`### ${m.role}`);
        lines.push('');
        lines.push(text);
        lines.push('');
      }
      lines.push('```');
      ctx.notice(lines);
    },
  },
  {
    id: 'chat-info',
    description: 'Show metadata for the active chat session',
    tags: ['session'],
    run(_a, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const stats = ctx.bridge.contextStats();
      const lines = [
        `chat id     ${ctx.bridge.chatId ?? '(unsaved)'}`,
        `provider    ${ctx.bridge.provider}`,
        `model       ${ctx.bridge.model}`,
        `mode        ${ctx.bridge.modeId}`,
        `messages    ${stats.historyLength}`,
        `tokens      ~${stats.estTokens}`,
        `workspace   ${ctx.bridge.workspace}`,
      ];
      ctx.notice(lines);
    },
  },
  {
    id: 'login',
    description: 'Alias for /provider — opens the provider picker',
    tags: ['core'],
    run(_a, ctx) {
      if (ctx.openProviderPicker) ctx.openProviderPicker();
      else ctx.notice('(picker unavailable in this surface)', 'yellow');
    },
  },
  {
    id: 'replay',
    description: 'Re-run the last user message with current config',
    tags: ['core'],
    async run(_a, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const last = ctx.bridge.lastUserText();
      if (!last) return ctx.notice('(no previous user turn to replay)', 'yellow');
      ctx.notice(`replaying: ${last.slice(0, 60)}${last.length > 60 ? '…' : ''}`, 'gray');
      try {
        await ctx.bridge.submit(last);
      } catch (err) {
        ctx.notice(`/replay failed: ${(err as Error).message}`, 'red');
      }
    },
  },
  {
    id: 'undo',
    description: 'Rewind one turn (user + assistant) from history',
    tags: ['core'],
    run(_a, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      if (ctx.bridge.popLastTurn()) ctx.notice('undid last turn', 'yellow');
      else ctx.notice('(nothing to undo)', 'yellow');
    },
  },
  {
    id: 'export',
    description: 'Export current chat as markdown or json',
    usage: '<md|json> [path]',
    tags: ['session'],
    run(args, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const [fmt, ...rest] = args.trim().split(/\s+/).filter(Boolean);
      const outPath = rest.join(' ');
      const history = ctx.bridge.getHistory();
      const text =
        fmt === 'json'
          ? JSON.stringify(history, null, 2)
          : history
              .map((m) => {
                const blocks = Array.isArray(m.content) ? m.content : [];
                const textBlocks = blocks
                  .filter((b) => (b as { type: string }).type === 'text')
                  .map((b) => (b as { text: string }).text);
                const body = textBlocks.join('\n');
                return `### ${m.role}\n\n${body}\n`;
              })
              .join('\n');
      if (!fmt || (fmt !== 'md' && fmt !== 'json')) {
        return ctx.notice('Usage: /export <md|json> [path]', 'yellow');
      }
      if (outPath) {
        try {
          fs.writeFileSync(path.resolve(ctx.workspace, outPath), text, 'utf8');
          ctx.notice(`wrote ${outPath} (${text.length} bytes)`, 'white');
        } catch (err) {
          ctx.notice(`export failed: ${(err as Error).message}`, 'red');
        }
      } else {
        ctx.notice(text.split('\n').slice(0, 40));
      }
    },
  },
  {
    id: 'key',
    description: 'Save an API key for a provider (or open KeyDialog when value omitted)',
    usage: '<provider> [value]',
    tags: ['mode'],
    run(args, ctx) {
      const [provider, ...rest] = args.trim().split(/\s+/);
      if (!provider) {
        return ctx.notice('Usage: /key <provider> [value]', 'yellow');
      }
      const value = rest.join(' ').trim();
      if (!value) {
        // Open KeyDialog for the provider — requires bridge / picker surface.
        return ctx.notice(
          `/key ${provider}: pass the value inline (no interactive prompt yet — use /setup for the wizard)`,
          'yellow'
        );
      }
      try {
        saveSecret(provider as never, value);
        ctx.notice(`saved key for ${provider} (${maskKey(value)})`, 'white');
      } catch (err) {
        ctx.notice(`/key failed: ${(err as Error).message}`, 'red');
      }
    },
  },
  {
    id: 'keys',
    description: 'List configured provider keys (masked)',
    tags: ['mode'],
    run(_a, ctx) {
      const status = listKeyStatus();
      ctx.notice(
        status.map((s) => {
          const mark =
            s.source === 'env' ? '✓ env' :
              s.source === 'file' ? '✓ file' : '·';
          return `  ${s.provider.padEnd(12)} ${mark}${s.envVar ? `  (${s.envVar})` : ''}`;
        })
      );
    },
  },
  { id: 'exit', description: 'Exit the REPL', tags: ['core'], run(_a, c) { c.exit(); } },
  { id: 'quit', description: 'Alias for /exit', tags: ['core'], run(_a, c) { c.exit(); } },
  { id: 'clear', description: 'Reset chat history + clear the screen', tags: ['core'], run(_a, c) { c.clear(); } },
  { id: 'reset', description: 'Alias for /clear', tags: ['core'], run(_a, c) { c.clear(); } },
  {
    id: 'abort',
    description: 'Abort the current turn',
    tags: ['core'],
    run(_a, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      ctx.bridge.abort();
      ctx.notice('Abort requested.', 'yellow');
    },
  },
  {
    id: 'compact',
    description: 'Summarise the middle of the history to free context',
    tags: ['core'],
    async run(_a, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      try {
        ctx.notice('compacting…', 'gray');
        const r = await ctx.bridge.compact();
        ctx.notice([
          `compact done in ${r.durationMs}ms`,
          `  before  ~${r.beforeTokens} tok`,
          `  after   ~${r.afterTokens} tok`,
          `  saved   ~${Math.max(0, r.beforeTokens - r.afterTokens)} tok`,
          `  kept    ${r.preservedTurns} recent turns`,
        ], 'white');
      } catch (err) {
        ctx.notice(`/compact failed: ${(err as Error).message}`, 'red');
      }
    },
  },

  // ────────────────────────── Mode / Provider / Model ──────────
  {
    id: 'provider',
    description: 'Open the provider picker, or switch with an explicit id arg',
    usage: '[id]',
    tags: ['mode'],
    async run(args, ctx) {
      const next = args.trim();
      if (!next) {
        // OpenCode-style modal picker. Works pre-bridge too — the
        // dialog kicks the setup wizard if a key isn't on file yet.
        if (ctx.openProviderPicker) {
          ctx.openProviderPicker();
          return;
        }
        if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
        return ctx.notice([
          `current: ${ctx.bridge.provider}`,
          `valid:   ${PROVIDER_IDS.join(' · ')}`,
        ]);
      }
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      try {
        await ctx.bridge.setProvider(next as ProviderId);
        ctx.notice(`provider → ${ctx.bridge.provider}`, 'white');
      } catch (err) {
        ctx.notice((err as Error).message, 'red');
      }
    },
  },
  {
    id: 'model',
    description: 'Open the model picker, or switch with an explicit id arg',
    usage: '[id]',
    tags: ['mode'],
    run(args, ctx) {
      const next = args.trim();
      if (!next) {
        if (ctx.openModelPicker) {
          ctx.openModelPicker();
          return;
        }
        if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
        return ctx.notice(`${ctx.bridge.provider} · ${ctx.bridge.model}`);
      }
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      try {
        ctx.bridge.setModel(next);
        ctx.notice(`model → ${ctx.bridge.model}`, 'white');
      } catch (err) {
        ctx.notice((err as Error).message, 'red');
      }
    },
  },
  {
    id: 'mode',
    description: 'Show current mode, or switch with an argument',
    usage: '[name]',
    tags: ['mode'],
    run(args, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const next = args.trim();
      if (!next) {
        return ctx.notice([
          `current: ${ctx.bridge.modeId}`,
          `valid:   ${CLI_MODE_IDS.join(' · ')}`,
        ]);
      }
      // `/mode <name>` is the one mode surface that takes free text, so it
      // is where an unknown name is caught. It used to go straight to
      // `setMode`, which reached `getMode`, which answers an id it does not
      // know with the DEFAULT — so `/mode plan` reported `mode → plan` and
      // ran the agent in agent mode. The bridge refuses it too; this is the
      // boundary, that is the backstop.
      if (!(CLI_MODE_IDS as readonly string[]).includes(next)) {
        return ctx.notice(
          `Unknown mode: ${next}. Valid: ${CLI_MODE_IDS.join(' | ')}`,
          'red'
        );
      }
      try {
        ctx.bridge.setMode(next as ModeId);
        ctx.notice(`mode → ${ctx.bridge.modeId}`, 'white');
      } catch (err) {
        ctx.notice((err as Error).message, 'red');
      }
    },
  },
  {
    id: 'ask',
    description: 'Switch to ask mode (read-only, every write asks)',
    tags: ['mode'],
    run(_a, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      ctx.bridge.setMode('ask');
      ctx.notice(`mode → ${ctx.bridge.modeId}`, 'white');
    },
  },
  {
    id: 'agent',
    description: 'Switch to agent mode (default; writes diff-approved)',
    tags: ['mode'],
    run(_a, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      ctx.bridge.setMode('agent');
      ctx.notice(`mode → ${ctx.bridge.modeId}`, 'white');
    },
  },
  {
    id: 'debug',
    description: 'Switch to debug mode (reproduce, instrument, fix the cause, clean up)',
    tags: ['mode'],
    run(_a, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      ctx.bridge.setMode('debug');
      ctx.notice(`mode → ${ctx.bridge.modeId}`, 'white');
    },
  },

  // ────────────────────────── Session ──────────────────────────
  {
    id: 'sessions',
    description: 'List recent chat sessions for this workspace',
    tags: ['session'],
    run(_args, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const sessions = ctx.bridge.listSessions(20);
      if (sessions.length === 0) {
        return ctx.notice('(no saved sessions)');
      }
      const active = ctx.bridge.chatId;
      const lines = sessions.map((s) => {
        const tag = s.id === active ? '* ' : '  ';
        const when = new Date(s.updated).toISOString().slice(0, 16).replace('T', ' ');
        return `${tag}${s.id.slice(0, 8)}  ${when}  ${s.messageCount}msg  ${s.title}`;
      });
      ctx.notice(lines);
    },
  },
  {
    id: 'find',
    description: 'Full-text search across chat history',
    usage: '<query>',
    tags: ['session'],
    run(args, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const query = args.trim();
      if (!query) return ctx.notice('Usage: /find <query>', 'yellow');
      const hits = ctx.bridge.searchChats(query, 15);
      if (hits.length === 0) return ctx.notice(`(no matches for "${query}")`);
      ctx.notice(
        hits.map((h) => `${h.chatId.slice(0, 8)}  ${h.snippet}`)
      );
    },
  },
  {
    id: 'title',
    description: 'Rename the current chat session',
    usage: '<text>',
    tags: ['session'],
    run(args, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const text = args.trim();
      if (!text) return ctx.notice('Usage: /title <text>', 'yellow');
      if (ctx.bridge.updateTitle(text)) ctx.notice(`title → ${text.slice(0, 80)}`, 'white');
      else ctx.notice('(persistence unavailable — title not saved)', 'yellow');
    },
  },
  {
    id: 'session-info',
    description: 'Show metadata for any saved chat session by id-prefix',
    usage: '<id-prefix>',
    tags: ['session'],
    run(args, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const prefix = args.trim();
      if (!prefix) return ctx.notice('Usage: /session-info <id-prefix>', 'yellow');
      const candidates = ctx.bridge.listSessions(100);
      const match = candidates.find((c) => c.id.startsWith(prefix));
      if (!match) return ctx.notice(`no session matches "${prefix}"`, 'yellow');
      ctx.notice([
        `id          ${match.id}`,
        `title       ${match.title}`,
        `provider    ${match.provider ?? '?'}`,
        `model       ${match.model ?? '?'}`,
        `mode        ${match.mode ?? '?'}`,
        `messages    ${match.messageCount}`,
        `created     ${new Date(match.created).toISOString()}`,
        `updated     ${new Date(match.updated).toISOString()}`,
        `archived    ${match.archived ? 'yes' : 'no'}`,
      ]);
    },
  },
  {
    id: 'jump',
    description: 'Switch to a saved chat session by id-prefix',
    usage: '<id-prefix>',
    tags: ['session'],
    run(args, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const partial = args.trim();
      if (!partial) return ctx.notice('Usage: /jump <id-prefix>', 'yellow');
      if (ctx.bridge.jumpToSession(partial)) {
        ctx.notice(`jumped to ${ctx.bridge.chatId?.slice(0, 8)}`, 'white');
      } else {
        ctx.notice(`no session matches "${partial}"`, 'yellow');
      }
    },
  },
  {
    id: 'clone-chat',
    description: 'Duplicate the current chat as a new session',
    tags: ['session'],
    run(_a, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const newId = ctx.bridge.cloneChat();
      if (newId) ctx.notice(`cloned → ${newId.slice(0, 8)}  (still on original)`, 'white');
      else ctx.notice('(persistence unavailable — clone skipped)', 'yellow');
    },
  },
  {
    id: 'workspace',
    description: 'Switch the workspace root (absolute path)',
    usage: '<path>',
    tags: ['workspace'],
    run(args, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const target = args.trim();
      if (!target) return ctx.notice(`current: ${ctx.workspace}`);
      if (ctx.bridge.setWorkspaceRoot(target)) {
        ctx.notice(`workspace → ${target}`, 'white');
      } else {
        ctx.notice(`invalid path: ${target}`, 'red');
      }
    },
  },

  // ────────────────────────── Workspace ────────────────────────
  {
    id: 'cwd',
    description: 'Print the workspace root',
    tags: ['workspace'],
    run(_a, ctx) {
      ctx.notice(ctx.workspace);
    },
  },
  {
    id: 'pwd',
    description: 'Alias for /cwd',
    tags: ['workspace'],
    run(_a, ctx) {
      ctx.notice(ctx.workspace);
    },
  },
  {
    id: 'git-status',
    description: '`git status --short --branch`',
    tags: ['git'],
    run(_a, ctx) {
      const out = runGit('status --short --branch', ctx.workspace);
      ctx.notice(out || '(clean tree)');
    },
  },
  {
    id: 'timezone',
    description: 'Show host timezone + current ISO timestamp',
    tags: ['system'],
    run(_a, ctx) {
      const now = new Date();
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const offsetMin = -now.getTimezoneOffset();
      const sign = offsetMin >= 0 ? '+' : '-';
      const hh = String(Math.floor(Math.abs(offsetMin) / 60)).padStart(2, '0');
      const mm = String(Math.abs(offsetMin) % 60).padStart(2, '0');
      ctx.notice([
        `tz       ${tz}`,
        `offset   UTC${sign}${hh}:${mm}`,
        `iso utc  ${now.toISOString()}`,
        `local    ${now.toLocaleString()}`,
      ]);
    },
  },
  {
    id: 'clear-stars',
    description: 'Wipe ~/.vellum/cli/stars.json (irreversible)',
    tags: ['session'],
    run(_a, ctx) {
      try {
        fs.unlinkSync(STARS_PATH);
        ctx.notice('stars wiped', 'yellow');
      } catch {
        ctx.notice('(no stars to wipe)', 'gray');
      }
    },
  },
  {
    id: 'tree',
    description: 'Print up to 40 tracked file paths under the workspace',
    tags: ['workspace'],
    run(_a, ctx) {
      const out = runGit('ls-files', ctx.workspace);
      const files = out.split('\n').filter(Boolean).slice(0, 40);
      ctx.notice(files.length ? files : ['(no tracked files)']);
    },
  },
  {
    id: 'scope',
    description: 'Set / clear / show the sticky context preamble for this chat',
    usage: '[text | clear]',
    tags: ['workspace'],
    run(args, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const text = args.trim();
      if (!text) {
        const current = getScope(ctx.bridge.chatId);
        return ctx.notice(current ? `current scope: ${current}` : '(no scope set)');
      }
      if (text === 'clear') {
        clearScope(ctx.bridge.chatId);
        return ctx.notice('scope cleared', 'yellow');
      }
      setScope(ctx.bridge.chatId, text);
      ctx.notice(`Scope set: ${text.slice(0, 200)}`, 'white');
    },
  },

  // ────────────────────────── Git ──────────────────────────────
  {
    id: 'diff',
    description: 'Show unstaged + staged git diff (truncated)',
    usage: '[file]',
    tags: ['git'],
    run(args, ctx) {
      const cmd = args.trim() ? `diff -- ${JSON.stringify(args.trim())}` : 'diff';
      const out = runGit(cmd, ctx.workspace);
      ctx.notice(tail(out, 4000) || '(no changes)');
    },
  },
  {
    id: 'git',
    description: 'Run an arbitrary git command (10s timeout)',
    usage: '<args>',
    tags: ['git'],
    run(args, ctx) {
      if (!args.trim()) return ctx.notice('Usage: /git <args>', 'yellow');
      ctx.notice(tail(runGit(args, ctx.workspace), 4000));
    },
  },
  {
    id: 'git-log',
    description: 'Last 10 commits on the current branch',
    tags: ['git'],
    run(_a, ctx) {
      ctx.notice(runGit('log --oneline -n 10', ctx.workspace) || '(no commits)');
    },
  },
  {
    id: 'branches',
    description: 'List local branches',
    tags: ['git'],
    run(_a, ctx) {
      ctx.notice(runGit('branch --sort=-committerdate', ctx.workspace) || '(no branches)');
    },
  },
  {
    id: 'branches-merged',
    description: 'List local branches already merged into the current head',
    tags: ['git'],
    run(_a, ctx) {
      ctx.notice(runGit('branch --merged', ctx.workspace) || '(none)');
    },
  },
  {
    id: 'git-tag',
    description: 'List the 20 most recent tags',
    tags: ['git'],
    run(_a, ctx) {
      const out = runGit('tag --sort=-creatordate', ctx.workspace);
      const lines = out.split('\n').filter(Boolean).slice(0, 20);
      ctx.notice(lines.length ? lines : ['(no tags)']);
    },
  },
  {
    id: 'git-restore',
    description: 'Restore a file from HEAD (discards local changes)',
    usage: '<file>',
    tags: ['git'],
    run(args, ctx) {
      const target = args.trim();
      if (!target) return ctx.notice('Usage: /git-restore <file>', 'yellow');
      const out = runGit(`restore -- ${JSON.stringify(target)}`, ctx.workspace);
      ctx.notice(out || `restored ${target}`, 'yellow');
    },
  },
  {
    id: 'push',
    description: 'git push to the current upstream',
    tags: ['git'],
    run(_a, ctx) {
      ctx.notice(tail(runGit('push', ctx.workspace), 2000));
    },
  },
  {
    id: 'auto-commit',
    description: 'Stage all + commit with a generated message',
    usage: '[scope]',
    tags: ['git'],
    run(args, ctx) {
      const scope = args.trim();
      const status = runGit('status --short', ctx.workspace);
      if (!status.trim()) return ctx.notice('(working tree clean)');
      const stage = runGit('add -A', ctx.workspace);
      if (stage && !stage.startsWith('warning')) return ctx.notice(stage, 'red');
      const subject = scope
        ? `chore(${scope}): auto-commit ${new Date().toISOString().slice(0, 10)}`
        : `chore: auto-commit ${new Date().toISOString().slice(0, 10)}`;
      const out = runGit(`commit -m ${JSON.stringify(subject)}`, ctx.workspace);
      ctx.notice(tail(out, 1500));
    },
  },
  {
    id: 'changelog',
    description: 'Markdown changelog of the last 20 commits',
    tags: ['git'],
    run(_a, ctx) {
      const out = runGit('log --pretty=format:"- %s (%h)" -n 20', ctx.workspace);
      ctx.notice(out || '(no commits)');
    },
  },
  {
    id: 'touched',
    description: 'Files changed in the last commit (or since <ref>)',
    usage: '[ref]',
    tags: ['git'],
    run(args, ctx) {
      const ref = args.trim() || 'HEAD~1';
      const out = runGit(`diff --name-only ${JSON.stringify(ref)}`, ctx.workspace);
      ctx.notice(out || '(no changes)');
    },
  },
  {
    id: 'git-branch',
    description: 'Create + switch to a new branch from the current head',
    usage: '<name>',
    tags: ['git'],
    run(args, ctx) {
      const name = args.trim();
      if (!name) return ctx.notice('Usage: /git-branch <name>', 'yellow');
      const out = runGit(`switch -c ${JSON.stringify(name)}`, ctx.workspace);
      ctx.notice(out || `created + switched to ${name}`, 'white');
    },
  },
  {
    id: 'web',
    description: 'Fetch URL content (uses curl, 10s timeout, head 80 lines)',
    usage: '<url>',
    tags: ['workspace'],
    run(args, ctx) {
      const url = args.trim();
      if (!url || !/^https?:\/\//.test(url)) {
        return ctx.notice('Usage: /web <https?://...>', 'yellow');
      }
      try {
        const out = execSync(`curl -fsSL --max-time 10 ${JSON.stringify(url)}`, {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          timeout: 12_000,
        });
        ctx.notice(out.split('\n').slice(0, 80));
      } catch (err) {
        ctx.notice(`/web failed: ${(err as Error).message}`, 'red');
      }
    },
  },
  {
    id: 'preview-tail',
    description: 'Preview the LAST N lines of a workspace file',
    usage: '<path> [N]',
    tags: ['workspace'],
    run(args, ctx) {
      const tokens = args.trim().split(/\s+/);
      const target = tokens[0];
      const n = Math.max(1, Math.min(200, parseInt(tokens[1] ?? '40', 10)));
      if (!target) return ctx.notice('Usage: /preview-tail <path> [N]', 'yellow');
      try {
        const abs = path.resolve(ctx.workspace, target);
        const body = fs.readFileSync(abs, 'utf8');
        const all = body.split('\n');
        const lines = all.slice(-n);
        const lang = detectLang(path.extname(target));
        const startNum = all.length - lines.length + 1;
        const rendered = lines.map((l, i) =>
          `${String(startNum + i).padStart(4)}  ${tint(l, lang)}`
        );
        ctx.notice([`— ${target} (last ${lines.length} of ${all.length}) —`, ...rendered]);
      } catch (err) {
        ctx.notice(`/preview-tail failed: ${(err as Error).message}`, 'red');
      }
    },
  },
  {
    id: 'commit-message',
    description: 'Generate a one-line commit message from staged diff (heuristic)',
    tags: ['git'],
    run(_a, ctx) {
      const staged = runGit('diff --cached --name-status', ctx.workspace);
      if (!staged.trim()) return ctx.notice('(nothing staged — `git add` first)', 'yellow');
      const rows = staged.split('\n').filter(Boolean).slice(0, 12);
      const adds = rows.filter((r) => r.startsWith('A')).length;
      const mods = rows.filter((r) => r.startsWith('M')).length;
      const dels = rows.filter((r) => r.startsWith('D')).length;
      // Pick a scope from the first file's leading directory.
      const firstPath = rows[0]?.split(/\s+/, 2)[1] ?? '';
      const scope = firstPath.split('/').slice(0, 2).join('/') || 'project';
      const verb = adds > mods ? 'add' : dels > 0 ? 'remove' : 'update';
      const summary = `${verb} ${rows.length} file${rows.length === 1 ? '' : 's'} in ${scope}`;
      ctx.notice([
        `suggestion:`,
        `  ${verb}(${scope.split('/')[0]}): ${summary}`,
        '',
        `add ${adds} · mod ${mods} · del ${dels}`,
        ...rows.map((r) => `  ${r}`),
      ]);
    },
  },
  {
    id: 'grep',
    description: 'Search workspace for a string (git grep > ripgrep > grep -r)',
    usage: '<pattern> [glob]',
    tags: ['workspace'],
    run(args, ctx) {
      const trimmed = args.trim();
      if (!trimmed) return ctx.notice('Usage: /grep <pattern> [glob]', 'yellow');
      const [pattern, ...rest] = trimmed.split(/\s+/);
      const glob = rest.join(' ');
      // Prefer `git grep` because it respects .gitignore; fall back
      // to `rg` or `grep -r`.
      const candidates = [
        `git grep -n -F ${JSON.stringify(pattern)}${glob ? ' -- ' + JSON.stringify(glob) : ''}`,
        `rg -n -F --max-count 20 ${JSON.stringify(pattern)}${glob ? ' -g ' + JSON.stringify(glob) : ''}`,
        `grep -rn -F ${JSON.stringify(pattern)} .${glob ? ` --include=${JSON.stringify(glob)}` : ''}`,
      ];
      for (const cmd of candidates) {
        try {
          const out = execSync(cmd, {
            cwd: ctx.workspace,
            stdio: ['ignore', 'pipe', 'pipe'],
            encoding: 'utf8',
            timeout: 15_000,
          }).trim();
          if (out) {
            const lines = out.split('\n').slice(0, 50);
            return ctx.notice([`(${cmd.split(' ')[0]}) ${lines.length} hits:`, ...lines]);
          }
          return ctx.notice(`(no matches for "${pattern}")`);
        } catch {
          // Try the next candidate.
        }
      }
      ctx.notice('(no grep-capable tool found)', 'red');
    },
  },
  {
    id: 'file-tree',
    description: 'Render a 2-level directory tree of the workspace',
    usage: '[depth]',
    tags: ['workspace'],
    run(args, ctx) {
      const depth = Math.max(1, Math.min(4, parseInt(args.trim(), 10) || 2));
      // Walk the workspace honouring .gitignore via git ls-files.
      const out = runGit('ls-files', ctx.workspace);
      const files = out.split('\n').filter(Boolean);
      // Build a nested map up to the requested depth.
      type Node = { name: string; children: Map<string, Node>; isFile: boolean };
      const root: Node = { name: '.', children: new Map(), isFile: false };
      for (const file of files) {
        const parts = file.split('/');
        let node = root;
        for (let i = 0; i < parts.length; i++) {
          const part = parts[i]!;
          let next = node.children.get(part);
          if (!next) {
            next = { name: part, children: new Map(), isFile: i === parts.length - 1 };
            node.children.set(part, next);
          }
          node = next;
        }
      }
      const lines: string[] = [];
      function walk(n: Node, prefix: string, level: number): void {
        if (level > depth) {
          if (n.children.size > 0) lines.push(`${prefix}…`);
          return;
        }
        const entries = Array.from(n.children.values()).sort((a, b) =>
          a.isFile === b.isFile ? a.name.localeCompare(b.name) : a.isFile ? 1 : -1
        );
        for (let i = 0; i < entries.length; i++) {
          const entry = entries[i]!;
          const isLast = i === entries.length - 1;
          const branch = isLast ? '└─ ' : '├─ ';
          const next = isLast ? '   ' : '│  ';
          lines.push(`${prefix}${branch}${entry.name}${entry.isFile ? '' : '/'}`);
          if (!entry.isFile) walk(entry, prefix + next, level + 1);
        }
      }
      walk(root, '', 1);
      ctx.notice(lines.slice(0, 80));
    },
  },
  {
    id: 'list-providers',
    description: 'List every supported provider with env-var + description',
    tags: ['mode'],
    run(_a, ctx) {
      // Lazy require keeps provider-catalog (→ Anthropic SDK) out of the test
      // fakeBridge surface; intentional, so silence the require-style lint.
      // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires
      const { PROVIDERS } = require('./provider-catalog') as typeof import('./provider-catalog');
      ctx.notice(
        PROVIDERS.map((p) => `  ${p.id.padEnd(12)} ${(p.envVar || '(local)').padEnd(22)} ${p.description}`)
      );
    },
  },
  {
    id: 'list-modes',
    description: 'List the five permission modes',
    tags: ['mode'],
    run(_a, ctx) {
      ctx.notice([
        '  ask      read-only — every write rejected',
        '  agent    default — every diff confirmed by you',
      ]);
    },
  },
  {
    id: 'list-models',
    description: 'Show the suggested model list for a provider',
    usage: '[provider]',
    tags: ['mode'],
    run(args, ctx) {
      const id = (args.trim() || ctx.bridge?.provider) as never;
      if (!id) return ctx.notice('Usage: /list-models <provider>', 'yellow');
      // Lazy import to avoid pulling the catalog into the test fakeBridge surface.
      // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires
      const { getProviderInfo } = require('./provider-catalog') as typeof import('./provider-catalog');
      const info = getProviderInfo(id);
      if (!info) return ctx.notice(`unknown provider: ${id}`, 'yellow');
      ctx.notice([
        `models for ${info.label}:`,
        ...info.models.map((m) => `  · ${m}`),
        '',
        '(pass an exact id to /model — or open the picker with /model)',
      ]);
    },
  },
  {
    id: 'preview',
    description: 'Preview a workspace file with line numbers + basic syntax tinting',
    usage: '<path>',
    tags: ['workspace'],
    run(args, ctx) {
      const target = args.trim();
      if (!target) return ctx.notice('Usage: /preview <path>', 'yellow');
      try {
        const abs = path.resolve(ctx.workspace, target);
        const body = fs.readFileSync(abs, 'utf8');
        const lines = body.split('\n').slice(0, 50);
        const lang = detectLang(path.extname(target));
        const rendered = lines.map((l, i) =>
          `${String(i + 1).padStart(4)}  ${tint(l, lang)}`
        );
        ctx.notice([`— ${target} (first ${lines.length} lines) —`, ...rendered]);
      } catch (err) {
        ctx.notice(`/preview failed: ${(err as Error).message}`, 'red');
      }
    },
  },
  {
    id: 'workspace-history',
    description: 'List workspaces you have CLI session history in',
    tags: ['workspace'],
    run(_a, ctx) {
      const sidecar = path.join(os.homedir(), '.vellum', 'cli', 'last-session.json');
      try {
        const raw = fs.readFileSync(sidecar, 'utf8');
        const parsed = JSON.parse(raw) as Record<string, string>;
        const entries = Object.entries(parsed);
        if (entries.length === 0) return ctx.notice('(no workspaces recorded yet)');
        ctx.notice(
          entries.slice(0, 20).map(([ws, chatId]) => `  ${chatId.slice(0, 8)}  ${ws}`)
        );
      } catch {
        ctx.notice('(no workspaces recorded yet)');
      }
    },
  },
  {
    id: 'diff-stat',
    description: 'Show +/- line counts per changed file (git diff --stat)',
    tags: ['git'],
    run(_a, ctx) {
      const out = runGit('diff --stat HEAD', ctx.workspace);
      ctx.notice(out || '(no changes vs HEAD)');
    },
  },
  {
    id: 'unstar',
    description: 'Remove a star by 1-based index from /stars',
    usage: '<n>',
    tags: ['session'],
    run(args, ctx) {
      const n = parseInt(args.trim(), 10);
      if (!n || n < 1) return ctx.notice('Usage: /unstar <n>', 'yellow');
      const list = readStars();
      // Same display order as /stars (last 20 reversed).
      const recent = list.slice(-20).reverse();
      const target = recent[n - 1];
      if (!target) return ctx.notice(`(no star at position ${n})`, 'yellow');
      const next = list.filter((s) => s.ts !== target.ts);
      writeStars(next);
      ctx.notice(`unstarred (${next.length} remain)`, 'yellow');
    },
  },
  {
    id: 'diff-file',
    description: 'Show the diff of a single file (relative to HEAD)',
    usage: '<file>',
    tags: ['git'],
    run(args, ctx) {
      const target = args.trim();
      if (!target) return ctx.notice('Usage: /diff-file <file>', 'yellow');
      ctx.notice(tail(runGit(`diff HEAD -- ${JSON.stringify(target)}`, ctx.workspace), 4000) || '(no changes)');
    },
  },

  // ────────────────────────── Build helpers ────────────────────
  {
    id: 'types',
    description: 'Run npm run typecheck (long-running, blocks)',
    tags: ['build'],
    run(_a, ctx) {
      ctx.notice('running typecheck…', 'gray');
      const out = runNpmScript('typecheck', ctx.workspace);
      ctx.notice(tail(out, 6000) || '(no output)');
    },
  },
  {
    id: 'lint',
    description: 'Run npm run lint (long-running, blocks)',
    tags: ['build'],
    run(_a, ctx) {
      ctx.notice('running lint…', 'gray');
      const out = runNpmScript('lint', ctx.workspace);
      ctx.notice(tail(out, 6000) || '(no output)');
    },
  },
  {
    id: 'test',
    description: 'Run npm test (long-running, blocks)',
    tags: ['build'],
    run(_a, ctx) {
      ctx.notice('running tests…', 'gray');
      const out = runNpmScript('test', ctx.workspace, 300_000);
      ctx.notice(tail(out, 6000) || '(no output)');
    },
  },
  {
    id: 'run',
    description: 'Run a package.json script by name (5min timeout)',
    usage: '<script>',
    tags: ['build'],
    run(args, ctx) {
      const script = args.trim();
      if (!script) {
        // List scripts from package.json instead.
        try {
          const pkg = JSON.parse(
            fs.readFileSync(path.join(ctx.workspace, 'package.json'), 'utf8')
          ) as { scripts?: Record<string, string> };
          const scripts = pkg.scripts ?? {};
          const names = Object.keys(scripts);
          if (names.length === 0) return ctx.notice('(no scripts in package.json)');
          return ctx.notice([
            'package.json scripts:',
            ...names.map((n) => `  ${n.padEnd(20)} ${scripts[n]!.slice(0, 60)}`),
          ]);
        } catch {
          return ctx.notice('(no package.json or unreadable)', 'yellow');
        }
      }
      ctx.notice(`running npm run ${script}…`, 'gray');
      const out = runNpmScript(script, ctx.workspace, 300_000);
      ctx.notice(tail(out, 6000) || '(no output)');
    },
  },
  {
    id: 'package',
    description: 'Print summary of the workspace package.json (name + scripts + deps)',
    tags: ['workspace'],
    run(_a, ctx) {
      try {
        const pkg = JSON.parse(
          fs.readFileSync(path.join(ctx.workspace, 'package.json'), 'utf8')
        ) as {
          name?: string;
          version?: string;
          scripts?: Record<string, string>;
          dependencies?: Record<string, string>;
        };
        const deps = Object.keys(pkg.dependencies ?? {}).length;
        const scripts = Object.keys(pkg.scripts ?? {}).length;
        ctx.notice([
          `name      ${pkg.name ?? '(unnamed)'}`,
          `version   ${pkg.version ?? '?'}`,
          `scripts   ${scripts}`,
          `deps      ${deps}`,
        ]);
      } catch {
        ctx.notice('(no package.json or unreadable)', 'yellow');
      }
    },
  },

  // ────────────────────────── Metrics ──────────────────────────
  {
    id: 'usage',
    description: 'Print the LLM audit log roll-up for today + this month (--json for raw)',
    usage: '[--json]',
    tags: ['metrics'],
    run(args, ctx) {
      try {
        const homeBase = path.join(
          process.env['HOME'] || process.env['USERPROFILE'] || '.',
          '.vellum',
          'cli'
        );
        const audit = path.join(homeBase, 'llm-audit.jsonl');
        if (!fs.existsSync(audit)) return ctx.notice('(no usage recorded yet)');
        const raw = fs.readFileSync(audit, 'utf8').split('\n').filter(Boolean);
        const today = new Date();
        const todayKey = today.toISOString().slice(0, 10);
        const monthKey = today.toISOString().slice(0, 7);
        let inDay = 0, outDay = 0, inMonth = 0, outMonth = 0;
        for (const line of raw.slice(-10_000)) {
          try {
            const entry = JSON.parse(line) as { ts?: number; in?: number; out?: number };
            const ts = new Date(entry.ts ?? 0).toISOString();
            if (ts.startsWith(todayKey)) { inDay += entry.in ?? 0; outDay += entry.out ?? 0; }
            if (ts.startsWith(monthKey)) { inMonth += entry.in ?? 0; outMonth += entry.out ?? 0; }
          } catch { /* skip */ }
        }
        if (args.trim() === '--json') {
          return ctx.notice(JSON.stringify({ today: { in: inDay, out: outDay }, month: { in: inMonth, out: outMonth } }, null, 2));
        }
        ctx.notice([
          'Usage:',
          `  today  ${inDay} in / ${outDay} out`,
          `  month  ${inMonth} in / ${outMonth} out`,
        ]);
      } catch (err) {
        ctx.notice(`/usage failed: ${(err as Error).message}`, 'red');
      }
    },
  },
  {
    id: 'context',
    description: 'Show context-window stats (history length + token estimate)',
    tags: ['metrics'],
    run(_a, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const s = ctx.bridge.contextStats();
      ctx.notice([
        `messages   ${s.historyLength}`,
        `est tokens ~${s.estTokens}`,
        `provider   ${ctx.bridge.provider}`,
        `model      ${ctx.bridge.model}`,
        `mode       ${ctx.bridge.modeId}`,
      ]);
    },
  },
  {
    id: 'api-keys',
    description: 'Show which provider env vars are set on this shell',
    tags: ['metrics'],
    run(_a, ctx) {
      // Every provider, from the one map. Written out by hand this listed
      // six and left out ollama entirely — on a command whose whole job is to
      // say which provider keys are set.
      ctx.notice(
        Object.entries(PROVIDER_ENV_VARS).map(
          ([name, env]) => `${process.env[env] ? '✓' : '·'}  ${name}  (${env})`
        )
      );
    },
  },
  {
    id: 'spark',
    description: 'Sparkline of token use across the last 14 days',
    tags: ['metrics'],
    run(_a, ctx) {
      const entries = readAuditEntries();
      if (entries.length === 0) return ctx.notice('(no audit log entries)');
      const buckets = bucketByDay(entries, 14);
      const inSeries = buckets.map((b) => b.in);
      const outSeries = buckets.map((b) => b.out);
      const callSeries = buckets.map((b) => b.count);
      ctx.notice([
        `last 14 days · ${entries.length} total requests`,
        `in   ${sparkline(inSeries)}   ${buckets[buckets.length - 1]!.in} today`,
        `out  ${sparkline(outSeries)}   ${buckets[buckets.length - 1]!.out} today`,
        `req  ${sparkline(callSeries)}   ${buckets[buckets.length - 1]!.count} today`,
      ]);
    },
  },
  {
    id: 'profile',
    description: 'Latency percentiles + token rates from the audit log',
    tags: ['metrics'],
    run(_a, ctx) {
      const entries = readAuditEntries();
      if (entries.length === 0) return ctx.notice('(no audit log entries)');
      const last = entries.slice(-200); // most recent 200 turns
      const durations = last
        .map((e) => e.durationMs ?? 0)
        .filter((d) => d > 0)
        .sort((a, b) => a - b);
      const totalIn = last.reduce((s, e) => s + (e.inputTokens ?? 0), 0);
      const totalOut = last.reduce((s, e) => s + (e.outputTokens ?? 0), 0);
      const errors = last.filter((e) => e.status && e.status !== 'ok').length;
      ctx.notice([
        `last ${last.length} requests:`,
        `  p50 latency  ${percentile(durations, 0.5)}ms`,
        `  p95 latency  ${percentile(durations, 0.95)}ms`,
        `  avg in/req   ${Math.round(totalIn / last.length)} tok`,
        `  avg out/req  ${Math.round(totalOut / last.length)} tok`,
        `  errors       ${errors}`,
      ]);
    },
  },

  // ────────────────────────── Multitask ───────────────────────
  {
    id: 'agents',
    description: 'List active subagent sessions (multitask mode)',
    tags: ['plugins'],
    run(_a, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const sessions = ctx.bridge.listSubagents();
      if (sessions.length === 0) return ctx.notice('(no active subagents)');
      ctx.notice(
        sessions.map((s) => {
          const elapsed = Math.round((Date.now() - s.startedAt) / 1000);
          const head = s.prompt.split('\n')[0]!.slice(0, 50);
          return `  ${s.id.slice(0, 8)}  ${s.agentType}  ${s.status}  ${elapsed}s  ${head}`;
        })
      );
    },
  },
  {
    id: 'agents-list',
    description: 'List the agents new_task can dispatch (built-in + .vellum/agents/*.md)',
    tags: ['plugins'],
    async run(_a, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      // Everything `new_task` can dispatch, which is what a reader wants,
      // and the built-ins are part of it — `loadAgentDefs` always returns
      // them, so the old `length === 0` guard could only be reached from the
      // catch and the hint under it never fired.
      const agents = await ctx.bridge.listCustomAgents();
      if (agents.failure) {
        return ctx.notice(listFailureNotice('agents', agents.failure), 'yellow');
      }
      const defs = agents.items;
      const hint = customAgentHint(defs);
      ctx.notice([...formatAgentRows(defs), ...(hint ? [hint] : [])]);
    },
  },
  {
    id: 'agents-kill',
    description: 'Abort a subagent by id-prefix (no arg = abort all)',
    usage: '[id-prefix]',
    tags: ['plugins'],
    run(args, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const partial = args.trim();
      if (!partial) {
        ctx.bridge.abortSubagent();
        return ctx.notice('aborted all subagents', 'yellow');
      }
      const target = ctx.bridge.listSubagents().find((s) => s.id.startsWith(partial));
      if (!target) return ctx.notice(`no subagent matches "${partial}"`, 'yellow');
      ctx.bridge.abortSubagent(target.id);
      ctx.notice(`aborted ${target.id.slice(0, 8)}`, 'yellow');
    },
  },

  // ────────────────────────── Memory ──────────────────────────
  {
    id: 'save-memory',
    description: 'Save a memory entry the agent can recall later',
    usage: '<text>',
    tags: ['plugins'],
    async run(args, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const body = args.trim();
      if (!body) return ctx.notice('Usage: /save-memory <text>', 'yellow');
      try {
        const id = await ctx.bridge.saveMemory(body);
        ctx.notice(`saved as ${id}`, 'white');
      } catch (err) {
        ctx.notice(`save-memory failed: ${(err as Error).message}`, 'red');
      }
    },
  },
  {
    id: 'list-memory',
    description: 'List saved memory entries for the active workspace',
    tags: ['plugins'],
    async run(_a, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const memory = await ctx.bridge.listMemory();
      // The failure branch first: an empty list plus a failure is still a
      // failure, and reporting the count is how `vellum doctor` came to
      // read a broken machine as a clean one.
      if (memory.failure) {
        return ctx.notice(listFailureNotice('memory entries', memory.failure), 'yellow');
      }
      const entries = memory.items;
      if (entries.length === 0) return ctx.notice('(no memory entries)');
      ctx.notice(
        entries.map((e) => `  ${e.id}  [${e.type}]  ${e.description}`)
      );
    },
  },
  {
    id: 'forget',
    description: 'Forget a memory entry by id-prefix',
    usage: '<id-prefix>',
    tags: ['plugins'],
    async run(args, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const partial = args.trim();
      if (!partial) return ctx.notice('Usage: /forget <id-prefix>', 'yellow');
      const id = await ctx.bridge.forgetMemory(partial);
      if (id) ctx.notice(`forgot ${id}`, 'yellow');
      else ctx.notice(`no memory matches "${partial}"`, 'yellow');
    },
  },

  // ────────────────────────── Recipes ─────────────────────────
  {
    id: 'recipes',
    description: 'List available recipes (workspace + user-global)',
    tags: ['plugins'],
    async run(_a, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const recipes = await ctx.bridge.listRecipes();
      if (recipes.failure) {
        return ctx.notice(listFailureNotice('recipes', recipes.failure), 'yellow');
      }
      const list = recipes.items;
      if (list.length === 0) return ctx.notice('(no recipes)');
      ctx.notice(
        list.map((r) => `  ${r.id}  [${r.source}]  ${r.description || r.name}`)
      );
    },
  },
  {
    id: 'run-recipe',
    description: 'Run a recipe by id-prefix as a single user message',
    usage: '<id-prefix>',
    tags: ['plugins'],
    async run(args, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const partial = args.trim();
      if (!partial) return ctx.notice('Usage: /run-recipe <id-prefix>', 'yellow');
      const id = await ctx.bridge.runRecipe(partial);
      if (id) ctx.notice(`running ${id}…`);
      else ctx.notice(`no recipe matches "${partial}"`, 'yellow');
    },
  },

  // ────────────────────────── Plugins ─────────────────────────
  {
    id: 'plugins',
    description: 'List installed plugins (from <userData>/plugins)',
    tags: ['plugins'],
    async run(_a, ctx) {
      try {
        const mod = await import('./plugin-loader');
        const summary = await mod.loadPluginsHeadless();
        if (summary.total === 0) return ctx.notice('(no plugins installed)');
        const host = summary.host as { list: () => Array<{ manifest: { id: string; version: string }; enabled: boolean; loadError?: string }> } | null;
        const items = host?.list() ?? [];
        ctx.notice(
          items.map((p) => {
            const state = p.loadError ? `error: ${p.loadError}` : p.enabled ? 'enabled' : 'disabled';
            return `  ${p.manifest.id}@${p.manifest.version}  ${state}`;
          })
        );
      } catch (err) {
        ctx.notice(`/plugins failed: ${(err as Error).message}`, 'red');
      }
    },
  },

  // ────────────────────────── Prefs ────────────────────────────
  {
    id: 'prefs',
    description: 'View / edit non-secret CLI preferences',
    usage: '[set <key> <on|off|value>]',
    tags: ['system'],
    run(args, ctx) {
      const tokens = args.trim().split(/\s+/).filter(Boolean);
      const current = readPrefs();
      if (tokens.length === 0) {
        return ctx.notice([
          `theme            ${current.theme ?? 'charcoal'}`,
          `bell             ${current.bell ? 'on' : 'off'}`,
          `verbose-errors   ${current.verboseErrors ? 'on' : 'off'}`,
          `allow-secrets    ${current.allowSecrets ? 'on' : 'off'}`,
        ]);
      }
      if (tokens[0] !== 'set' || tokens.length < 3) {
        return ctx.notice('Usage: /prefs              (show)\n       /prefs set <key> <value>', 'yellow');
      }
      const key = tokens[1]!.toLowerCase();
      const value = tokens.slice(2).join(' ').toLowerCase();
      const patch: Partial<Prefs> = {};
      switch (key) {
        case 'theme':
          if (value !== 'charcoal' && value !== 'light' && value !== 'hi-contrast') {
            return ctx.notice('theme: charcoal | light | hi-contrast', 'yellow');
          }
          patch.theme = value;
          break;
        case 'bell':
          patch.bell = value === 'on' || value === 'true';
          break;
        case 'verbose-errors':
        case 'verbose_errors':
        case 'verboseerrors':
          patch.verboseErrors = value === 'on' || value === 'true';
          break;
        case 'allow-secrets':
        case 'allowsecrets':
        case 'allow_secrets':
          patch.allowSecrets = value === 'on' || value === 'true';
          break;
        default:
          return ctx.notice(`unknown pref: ${key}`, 'yellow');
      }
      writePrefs(patch);
      ctx.notice(`pref updated: ${key} → ${value}`, 'white');
    },
  },
  {
    id: 'theme',
    description: 'Pick the accent theme — charcoal (default) / light / hi-contrast',
    usage: '<name>',
    tags: ['system'],
    run(args, ctx) {
      const arg = args.trim().toLowerCase();
      if (!arg) {
        const current = readPrefs().theme ?? 'charcoal';
        return ctx.notice([
          `current: ${current}`,
          'options: charcoal · light · hi-contrast',
        ]);
      }
      if (arg !== 'charcoal' && arg !== 'light' && arg !== 'hi-contrast') {
        return ctx.notice('theme must be one of: charcoal · light · hi-contrast', 'yellow');
      }
      writePrefs({ theme: arg });
      ctx.notice(`theme → ${arg} (re-render on next dialog open)`, 'white');
    },
  },
  {
    id: 'effort',
    description: 'How hard the model reasons — low / medium / high / default',
    usage: '<level>',
    tags: ['system'],
    run(args, ctx) {
      const cmd = parseEffortArgs(args);
      if (cmd.kind === 'error') return ctx.notice(cmd.message, 'yellow');
      if (cmd.kind === 'show') return ctx.notice(effortSummary(readPrefs().reasoningEffort, ctx.bridge?.provider ?? null));
      writePrefs({ reasoningEffort: cmd.effort ?? undefined });
      ctx.notice(effortSummary(cmd.effort, ctx.bridge?.provider ?? null), 'white');
    },
  },
  {
    id: 'bell',
    description: 'Toggle terminal bell on turn-end',
    usage: '<on|off>',
    tags: ['system'],
    run(args, ctx) {
      const arg = args.trim().toLowerCase();
      if (arg !== 'on' && arg !== 'off') {
        return ctx.notice('Usage: /bell <on|off>', 'yellow');
      }
      writePrefs({ bell: arg === 'on' });
      ctx.notice(`bell → ${arg}`, 'white');
    },
  },
  {
    id: 'verbose-errors',
    description: 'Toggle one-line vs full-stack error display',
    usage: '<on|off>',
    tags: ['system'],
    run(args, ctx) {
      const arg = args.trim().toLowerCase();
      if (arg !== 'on' && arg !== 'off') {
        return ctx.notice('Usage: /verbose-errors <on|off>', 'yellow');
      }
      writePrefs({ verboseErrors: arg === 'on' });
      ctx.notice(`verbose-errors → ${arg}`, 'white');
    },
  },

  // ────────────────────────── Setup ────────────────────────────
  {
    id: 'setup',
    description: 'Reopen the provider/key/model setup wizard',
    tags: ['core'],
    run(_a, ctx) {
      if (!ctx.openSetup) {
        return ctx.notice('(setup wizard not available in this surface)', 'yellow');
      }
      ctx.openSetup();
    },
  },

  // ────────────────────────── Extras ──────────────────────────
  {
    id: 'clipboard',
    description: 'Read clipboard, attach contents as a code block in the next message',
    tags: ['core'],
    run(_a, ctx) {
      const text = readClipboard();
      if (text === null) {
        return ctx.notice('(clipboard unavailable — install xclip/xsel on Linux)', 'yellow');
      }
      const trimmed = text.trim();
      if (!trimmed) return ctx.notice('(clipboard empty)', 'yellow');
      ctx.notice([
        'Clipboard contents (first 800 chars):',
        '```',
        trimmed.slice(0, 800),
        '```',
      ]);
    },
  },
  {
    id: 'star',
    description: 'Bookmark the last assistant turn with an optional note',
    usage: '[note]',
    tags: ['session'],
    run(args, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const history = ctx.bridge.getHistory();
      // Find the most recent assistant text.
      let snippet = '';
      for (let i = history.length - 1; i >= 0; i--) {
        const m = history[i]!;
        if (m.role === 'assistant' && Array.isArray(m.content)) {
          for (const b of m.content) {
            const block = b as { type: string; text?: string };
            if (block.type === 'text' && block.text) {
              snippet = block.text.slice(0, 200);
              break;
            }
          }
          if (snippet) break;
        }
      }
      if (!snippet) return ctx.notice('(no assistant turn to star yet)', 'yellow');
      const entry: StarEntry = {
        ts: Date.now(),
        chatId: ctx.bridge.chatId ?? null,
        turnText: snippet,
        ...(args.trim() ? { note: args.trim() } : {}),
      };
      const list = readStars();
      list.push(entry);
      writeStars(list);
      ctx.notice(`starred (${list.length} total)`, 'white');
    },
  },
  {
    id: 'stars',
    description: 'List bookmarked turns from ~/.vellum/cli/stars.json',
    tags: ['session'],
    run(_a, ctx) {
      const list = readStars();
      if (list.length === 0) return ctx.notice('(no stars yet — use /star)');
      ctx.notice(
        list
          .slice(-20)
          .reverse()
          .map((s, i) => {
            const when = new Date(s.ts).toISOString().slice(0, 16).replace('T', ' ');
            const note = s.note ? ` [${s.note}]` : '';
            return `  ${i + 1}.${note} ${when}  ${s.turnText.slice(0, 60)}…`;
          })
      );
    },
  },
  {
    id: 'quote',
    description: 'Quote a previous turn into the next message draft',
    usage: '<turn-idx | -N>',
    tags: ['session'],
    run(args, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const raw = args.trim();
      if (!raw) return ctx.notice('Usage: /quote <turn-idx | -N>', 'yellow');
      const history = ctx.bridge.getHistory();
      const idx = parseInt(raw, 10);
      const at = idx < 0 ? history.length + idx : idx;
      const turn = history[at];
      if (!turn) return ctx.notice(`(no turn at index ${idx})`, 'yellow');
      const blocks = Array.isArray(turn.content) ? turn.content : [];
      const text = blocks
        .filter((b) => (b as { type: string }).type === 'text')
        .map((b) => (b as { text: string }).text)
        .join('\n');
      ctx.notice(['Quote (paste into next message):', ...text.split('\n').map((l) => `> ${l}`)]);
    },
  },
  {
    id: 'show',
    description: 'Print the full result of a recent tool call by id-prefix',
    usage: '<tool-id-prefix>',
    tags: ['session'],
    run(args, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const partial = args.trim();
      if (!partial) return ctx.notice('Usage: /show <tool-id-prefix>', 'yellow');
      const history = ctx.bridge.getHistory();
      // Tool results land in user-role messages with tool_result blocks.
      for (let i = history.length - 1; i >= 0; i--) {
        const m = history[i]!;
        const blocks = Array.isArray(m.content) ? m.content : [];
        for (const b of blocks) {
          const block = b as { type: string; tool_use_id?: string; content?: unknown };
          if (block.type === 'tool_result' && typeof block.tool_use_id === 'string' && block.tool_use_id.startsWith(partial)) {
            const content =
              typeof block.content === 'string'
                ? block.content
                : JSON.stringify(block.content, null, 2);
            return ctx.notice([
              `tool ${block.tool_use_id.slice(0, 12)} — full output:`,
              ...content.split('\n').slice(0, 200),
            ]);
          }
        }
      }
      ctx.notice(`no tool call matches "${partial}"`, 'yellow');
    },
  },
  {
    id: 'tools',
    description: 'List every tool exposed to the agent in the current mode',
    usage: '[capability]',
    tags: ['system'],
    run(args, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const filter = args.trim().toLowerCase();
      const all = ctx.bridge.listTools();
      const filtered = filter ? all.filter((t) => t.capability.toLowerCase() === filter) : all;
      if (filtered.length === 0) {
        return ctx.notice(
          filter ? `no tools with capability '${filter}'` : '(no tools — odd mode setup)',
          'yellow'
        );
      }
      // Group by capability for readability.
      const groups = new Map<string, typeof filtered>();
      for (const t of filtered) {
        const cap = t.capability;
        if (!groups.has(cap)) groups.set(cap, []);
        groups.get(cap)!.push(t);
      }
      const lines: string[] = [`${filtered.length} tools in mode '${ctx.bridge.modeId}':`];
      for (const [cap, items] of groups) {
        lines.push(`◇ ${cap}`);
        for (const t of items) {
          lines.push(`  ${t.name.padEnd(28)} ${t.description}`);
        }
      }
      ctx.notice(lines);
    },
  },
  {
    id: 'recents',
    description: 'List the 10 most recent chat sessions in this workspace',
    tags: ['session'],
    run(_a, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const sessions = ctx.bridge.listSessions(10);
      if (sessions.length === 0) return ctx.notice('(no recent chats)');
      ctx.notice(
        sessions.map((s) => {
          const tag = s.id === ctx.bridge!.chatId ? '* ' : '  ';
          const when = new Date(s.updated).toISOString().slice(0, 16).replace('T', ' ');
          return `${tag}${s.id.slice(0, 8)}  ${when}  ${s.messageCount}msg  ${s.title}`;
        })
      );
    },
  },
  {
    id: 'audit-export',
    description: 'Dump the LLM audit log as JSON or CSV',
    usage: '<json|csv> [path]',
    tags: ['system'],
    run(args, ctx) {
      const [fmt, ...rest] = args.trim().split(/\s+/).filter(Boolean);
      const outPath = rest.join(' ');
      if (!fmt || (fmt !== 'json' && fmt !== 'csv')) {
        return ctx.notice('Usage: /audit-export <json|csv> [path]', 'yellow');
      }
      const entries = readAuditEntries();
      let body = '';
      if (fmt === 'json') {
        body = JSON.stringify(entries, null, 2);
      } else {
        const headers = ['ts', 'provider', 'model', 'inputTokens', 'outputTokens', 'durationMs', 'status'];
        body = [
          headers.join(','),
          ...entries.map((e) =>
            headers
              .map((h) => String((e as unknown as Record<string, unknown>)[h] ?? ''))
              .map((v) => (/[,"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v))
              .join(',')
          ),
        ].join('\n');
      }
      if (outPath) {
        try {
          fs.writeFileSync(path.resolve(ctx.workspace, outPath), body, 'utf8');
          ctx.notice(`wrote ${outPath} (${body.length} bytes)`, 'white');
        } catch (err) {
          ctx.notice(`export failed: ${(err as Error).message}`, 'red');
        }
      } else {
        ctx.notice(body.split('\n').slice(0, 40));
      }
    },
  },

  // ────────────────────────── Workspace scaffold ─────────────
  {
    id: 'init-agents',
    description: 'Create AGENTS.md scaffold at workspace root',
    tags: ['workspace'],
    run(_a, ctx) {
      const dest = path.join(ctx.workspace, 'AGENTS.md');
      if (fs.existsSync(dest)) {
        return ctx.notice('AGENTS.md already exists — leaving untouched', 'yellow');
      }
      const tmpl = [
        '# AGENTS.md',
        '',
        '> Project-wide guidance for AI coding agents. Codex / OpenCode / Vellum',
        '> Code (and friends) read this on every turn, alongside CLAUDE.md.',
        '',
        '## Build & test',
        '- `npm install` to install deps',
        '- `npm test` for unit tests',
        '- `npm run build` for production build',
        '',
        '## Conventions',
        '- TypeScript strict mode',
        '- Functional style; avoid premature abstraction',
        '- Edit existing files; create new ones only when justified',
        '',
        '## Notes',
        '- Keep secrets out of source control',
        '- Use feature flags for half-shipped work',
      ].join('\n');
      try {
        fs.writeFileSync(dest, tmpl, 'utf8');
        ctx.notice(`wrote ${dest}`, 'white');
      } catch (err) {
        ctx.notice(`init-agents failed: ${(err as Error).message}`, 'red');
      }
    },
  },

  // ────────────────────────── Permissions ────────────────────
  {
    id: 'perms',
    description: 'Inspect or edit workspace permission rules (.vellum/permissions.json)',
    usage: '[allow <tool> | deny <tool>]',
    tags: ['system'],
    /**
     * This wrote `.vellum/permissions.yaml`, in a shape of its own
     * (`- tool: x` / `decision: auto-allow`). That filename appears nowhere
     * else in the codebase and neither does that shape: nothing read either.
     * `/perms deny <tool>` said "denied" and the tool stayed allowed, for good,
     * in the CLI and in the app — a permission command whose only effect was
     * the sentence claiming it had one.
     *
     * The real store is `PermissionRulesStore` (main/permissions/rules-store):
     * `.vellum/permissions.json`, `{rules: [{pattern, effect}]}`, workspace
     * tier, where a deny outranks an allow from either tier. Writing THAT is
     * what makes the command mean something.
     *
     * The CLI has no permission engine of its own — nothing here consults the
     * rules — so the notice says where the rule does take effect rather than
     * letting the user infer this session is now governed by it.
     */
    run(args, ctx) {
      const file = path.join(ctx.workspace, '.vellum', 'permissions.json');
      type Rule = { pattern: string; effect: 'allow' | 'deny' };
      const readRules = (): Rule[] => {
        try {
          const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { rules?: unknown };
          return Array.isArray(parsed.rules) ? (parsed.rules as Rule[]) : [];
        } catch {
          return [];
        }
      };

      const tokens = args.trim().split(/\s+/).filter(Boolean);
      if (tokens.length === 0) {
        const rules = readRules();
        if (rules.length === 0) {
          return ctx.notice(
            [`(no rules in ${path.join('.vellum', 'permissions.json')})`, '(create with /perms allow <tool>)'],
            'gray'
          );
        }
        return ctx.notice(rules.slice(0, 40).map((r) => `${r.effect.padEnd(5)} ${r.pattern}`));
      }

      const verb = tokens[0]!.toLowerCase();
      const tool = tokens[1];
      if ((verb !== 'allow' && verb !== 'deny') || !tool) {
        return ctx.notice('Usage: /perms              | /perms allow <tool> | /perms deny <tool>', 'yellow');
      }

      // Replace rather than append: two rules for one pattern is a question
      // about precedence nobody asked, and appending made the file grow with
      // every correction.
      const rules = readRules().filter((r) => r.pattern !== tool);
      rules.push({ pattern: tool, effect: verb === 'allow' ? 'allow' : 'deny' });
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, `${JSON.stringify({ rules }, null, 2)}\n`, 'utf8');
        ctx.notice(
          `${verb}ed ${tool} in ${file}. The CLI does not enforce permissions; this rule applies in the desktop app.`,
          'white'
        );
      } catch (err) {
        ctx.notice(`/perms failed: ${(err as Error).message}`, 'red');
      }
    },
  },

  // ────────────────────────── Hooks / DNA / Spend ────────────
  {
    id: 'hooks',
    description: 'List configured event hooks (PreToolUse / PostToolUse / …)',
    tags: ['plugins'],
    run(_a, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const hooks = ctx.bridge.listHooks();
      if (hooks.length === 0) {
        // The desktop has a Settings tab listing every event; a terminal had
        // nothing — not the path, not one name. `vellum init` scaffolds
        // `.vellum/rules/` with a README and `.vellum/env.yaml` with a comment
        // per key, and hooks got neither, so the feature was undiscoverable
        // from here. Same argument as `vellum trust`: a surface that can only
        // say "none" is the feature removed.
        return ctx.notice([
          'no hooks configured.',
          `Write them to ${path.join(os.homedir(), '.vellum', 'cli', 'hooks.json')} as`,
          '  { "hooks": [ { "event": "PreToolUse", "matcher": { "tool": "execute_command" },',
          '                 "handler": { "type": "command", "command": "..." } } ] }',
          `Events (${HOOK_EVENTS.length}): ${HOOK_EVENTS.join(', ')}`,
        ]);
      }
      ctx.notice(
        hooks.map((h) => `  ${h.event}${h.pattern ? `[${h.pattern}]` : ''}  → ${h.command.slice(0, 60)}`)
      );
    },
  },
  {
    id: 'dna',
    description: 'Print the workspace DNA fingerprint (naming / test / style)',
    tags: ['workspace'],
    async run(_a, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const dna = await ctx.bridge.getDna();
      if (!dna) return ctx.notice('(DNA scan not yet finished)');
      ctx.notice(JSON.stringify(dna, null, 2).split('\n').slice(0, 40));
    },
  },
  {
    id: 'spend',
    description: 'Show daily/monthly token usage + caps (--json for raw)',
    usage: '[--json]',
    tags: ['metrics'],
    async run(args, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const status = (await ctx.bridge.getSpendStatus()) as null | {
        usage?: { today?: { input?: number; output?: number; total?: number }; month?: { input?: number; output?: number; total?: number }; todayUsd?: number; monthUsd?: number };
        limits?: { dailyTokens?: number; monthlyTokens?: number };
        blocked?: boolean;
        blockedReason?: string;
      };
      if (!status) return ctx.notice('(spend manager unavailable)');
      if (args.trim() === '--json') {
        return ctx.notice(JSON.stringify(status, null, 2));
      }
      const usage = status.usage ?? {};
      const today = usage.today ?? { input: 0, output: 0, total: 0 };
      const month = usage.month ?? { input: 0, output: 0, total: 0 };
      const limits = status.limits ?? {};
      const lines = [
        `today  ${today.input ?? 0}/${today.output ?? 0} (${today.total ?? 0} tok)` +
          (usage.todayUsd ? `  $${usage.todayUsd.toFixed(4)}` : ''),
        `month  ${month.input ?? 0}/${month.output ?? 0} (${month.total ?? 0} tok)` +
          (usage.monthUsd ? `  $${usage.monthUsd.toFixed(4)}` : ''),
        `caps   ${limits.dailyTokens ?? 'none'} daily · ${limits.monthlyTokens ?? 'none'} monthly`,
      ];
      if (status.blocked) lines.push(`BLOCKED — ${status.blockedReason ?? 'overage'}`);
      ctx.notice(lines, status.blocked ? 'red' : 'gray');
    },
  },

  // ────────────────────────── Snapshots ───────────────────────
  {
    id: 'snapshot',
    description: 'Capture workspace state into a turn-indexed snapshot',
    tags: ['session'],
    async run(_a, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const id = await ctx.bridge.captureSnapshot();
      if (id) ctx.notice(`snapshot ${id.slice(0, 8)} captured`, 'white');
      else ctx.notice('(snapshot store unavailable — needs persistence)', 'yellow');
    },
  },
  {
    id: 'snapshots',
    description: 'List captured snapshots for the active chat',
    tags: ['session'],
    run(_a, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const snaps = ctx.bridge.listSnapshots();
      if (snaps.length === 0) return ctx.notice('(no snapshots for this chat)');
      ctx.notice(
        snaps.map((s) => {
          const when = new Date(s.ts).toISOString().slice(0, 16).replace('T', ' ');
          return `  ${s.id.slice(0, 8)}  turn ${s.turnIndex}  ${when}  ${(s.size / 1024).toFixed(1)} KB`;
        })
      );
    },
  },
  {
    id: 'rewind',
    description: 'Restore the workspace to a captured snapshot',
    usage: '<id-prefix>',
    tags: ['session'],
    async run(args, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const partial = args.trim();
      if (!partial) return ctx.notice('Usage: /rewind <id-prefix>', 'yellow');
      const result = await ctx.bridge.restoreSnapshot(partial);
      if (!result) return ctx.notice(`no snapshot matches "${partial}"`, 'yellow');
      if ('refused' in result) return ctx.notice(result.refused, 'red');
      // A rewind that could not write every file is not a clean rewind,
      // and the count of what landed reads as one.
      const partialNote =
        result.failed > 0
          ? ` · ${result.failed} could not be written back — see the log`
          : '';
      ctx.notice(
        `restored ${result.restored} files · deleted ${result.deleted} extras${partialNote}`,
        result.failed > 0 ? 'red' : 'yellow'
      );
    },
  },

  // ────────────────────────── Skills ──────────────────────────
  {
    id: 'thinking',
    description: 'Toggle thinking-block display: /thinking on | off',
    usage: '<on|off>',
    tags: ['core'],
    run(args, ctx) {
      const arg = args.trim().toLowerCase();
      if (arg !== 'on' && arg !== 'off') {
        return ctx.notice('Usage: /thinking on | off', 'yellow');
      }
      const setter = ctx.setThinkingExpanded;
      if (!setter) {
        return ctx.notice('(thinking toggle unavailable in this surface)', 'yellow');
      }
      setter(arg === 'on');
      ctx.notice(`thinking blocks → ${arg}`, 'white');
    },
  },
  {
    id: 'skills',
    description: 'List available skills (global + workspace + plugin-supplied)',
    tags: ['plugins'],
    run(_a, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const loaded = ctx.bridge.listSkills();
      if (loaded.failure) {
        return ctx.notice(listFailureNotice('skills', loaded.failure), 'yellow');
      }
      const skills = loaded.items;
      if (skills.length === 0) return ctx.notice('(no skills loaded)');
      ctx.notice(
        skills.map((s) => `  ${s.id}  [${s.source}]  ${s.description.slice(0, 60)}`)
      );
    },
  },

  // ────────────────────────── MCP + audit ─────────────────────
  {
    id: 'mcp-status',
    description: 'Show connected MCP servers and tool counts',
    tags: ['plugins'],
    run(_a, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const statuses = ctx.bridge.mcpStatus();
      if (statuses.length === 0) return ctx.notice('(no MCP servers configured)');
      ctx.notice(
        statuses.map((s) => `  ${s.name}  ${s.state}  ${s.toolCount} tools`)
      );
    },
  },
  {
    id: 'mcp-restart',
    description: 'Restart an MCP server by name',
    usage: '<name>',
    tags: ['plugins'],
    async run(args, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      const name = args.trim();
      if (!name) return ctx.notice('Usage: /mcp-restart <name>', 'yellow');
      const ok = await ctx.bridge.mcpRestart(name);
      ctx.notice(ok ? `restarted ${name}` : `restart failed: ${name}`, ok ? 'white' : 'red');
    },
  },
  {
    id: 'audit-clear',
    description: 'Wipe the LLM audit log (irreversible)',
    tags: ['system'],
    async run(_a, ctx) {
      if (!ctx.bridge) return ctx.notice('No active agent.', 'yellow');
      await ctx.bridge.clearAuditLog();
      ctx.notice('audit log cleared', 'yellow');
    },
  },

  // ────────────────────────── System ──────────────────────────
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
