/**
 * index — Vellum CLI sub-command router.
 *
 * `bin/vellum-cli.mjs` installs the electron-stub loader hook, then imports
 * this module's `main()`. From a checkout it loads this file directly (after
 * re-exec'ing with `--experimental-transform-types`); from an installed
 * package it loads the prebuilt `dist/cli/index.mjs` instead, because Node
 * refuses to strip types under node_modules.
 * Routes:
 *
 *   vellum                    → chat (interactive REPL, default)
 *   vellum chat               → chat
 *   vellum task <prompt>      → single-shot
 *   vellum --task <prompt>    → single-shot (legacy alias, preserved verbatim)
 *   vellum serve              → standalone API server
 *   vellum doctor             → health snapshot
 *   vellum --version / -v     → print version
 *   vellum --help / -h        → usage
 */

import cac from 'cac';
import { unknownCommandNotice, parseErrorNotice, KNOWN_COMMANDS } from './cli-errors';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTask } from './sub-commands/task';
import { parseEffortArgs } from '@shared/reasoning-effort';
import { runChat } from './sub-commands/chat';
import { runServe } from './sub-commands/serve';
import { runDoctor } from './sub-commands/doctor';
import { runRebuild } from './sub-commands/rebuild';
import { runBrain } from './sub-commands/brain';
import { runInit } from './sub-commands/init';
import { runMcp } from './sub-commands/mcp';
import { runKeys } from './sub-commands/keys';
import { runUpgrade } from './sub-commands/upgrade';
import { runConfig } from './sub-commands/config';
import { runTrust } from './sub-commands/trust';
import { disableColor } from './themes';
import { CLI_MODE_IDS } from './types';
import type { ModeId, ProviderId, TaskOptions } from './types';

/**
 * A `--mode` value, or a message and an exit.
 *
 * It used to be a cast. An unknown value reached `getMode`, which answers
 * with the DEFAULT rather than null, so `--mode plan` ran in agent mode and
 * nothing said so — and `plan` was in this CLI's own help text. A flag the
 * user typed is the one place to fail loudly: the alternative is a script
 * that has been running in a different mode than it asked for.
 */
function asModeId(value: unknown): ModeId | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const id = String(value);
  if ((CLI_MODE_IDS as readonly string[]).includes(id)) return id as ModeId;
  console.error(`Unknown mode: ${id}. Valid: ${CLI_MODE_IDS.join(' | ')}`);
  process.exit(1);
}

function readPkgVersion(): string {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const ROOT = path.resolve(__dirname, '..', '..');
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

/**
 * Parse `vellum --task "..."` legacy syntax — same flags the pre-refactor
 * `bin/vellum-cli.mjs` accepted. Routes straight to `runTask()` without
 * touching cac so the existing tooling that depends on this exact argv
 * shape keeps working.
 */
function parseLegacyTaskArgs(argv: string[]): TaskOptions {
  const result: TaskOptions = {
    task: '',
    workspace: process.cwd(),
    provider: undefined,
    model: undefined,
    mode: 'ask',
    json: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === undefined) continue;
    switch (a) {
      case '--task':
        result.task = argv[++i] ?? '';
        break;
      case '--workspace':
        result.workspace = argv[++i] ?? process.cwd();
        break;
      case '--provider':
        result.provider = (argv[++i] as ProviderId) ?? undefined;
        break;
      case '--model':
        result.model = argv[++i] ?? undefined;
        break;
      case '--mode':
        result.mode = asModeId(argv[++i]) ?? 'ask';
        break;
      case '--json':
        result.json = true;
        break;
      default:
        if (a.startsWith('--task=')) result.task = a.slice('--task='.length);
        else if (a.startsWith('--workspace=')) result.workspace = a.slice('--workspace='.length);
        else if (a.startsWith('--provider=')) result.provider = a.slice('--provider='.length) as ProviderId;
        else if (a.startsWith('--model=')) result.model = a.slice('--model='.length);
        else if (a.startsWith('--mode=')) result.mode = asModeId(a.slice('--mode='.length)) ?? 'ask';
        break;
    }
  }
  return result;
}

export async function main(): Promise<void> {
  const rawArgs = process.argv.slice(2);

  if (rawArgs.includes('--no-color') || process.env['NO_COLOR'] !== undefined) {
    disableColor();
  }

  // Legacy `--task` flag — route directly to single-shot, bypass cac so
  // pre-refactor invocations behave identically to before.
  if (rawArgs.some((a) => a === '--task' || a.startsWith('--task='))) {
    const opts = parseLegacyTaskArgs(rawArgs);
    await runTask(opts);
    return;
  }

  const cli = cac('vellum');

  cli
    .command('chat', 'Start interactive REPL (default)')
    .option('--resume <id>', 'Resume saved chat by id-prefix')
    .option('--new', 'Force a fresh chat (skip last-active resume)')
    .action(async (options: Record<string, unknown>) => {
      await runChat({
        workspace: (options['workspace'] as string) ?? process.cwd(),
        provider: options['provider'] as ProviderId | undefined,
        model: options['model'] as string | undefined,
        mode: asModeId(options['mode']),
        json: Boolean(options['json']),
        resume: options['resume'] as string | undefined,
        newChat: Boolean(options['new']),
      });
    });

  cli
    .command('task <prompt>', 'Single-shot non-interactive agent run')
    .option('--effort <level>', 'Reasoning effort for this run (low | medium | high)')
    .action(async (prompt: string, options: Record<string, unknown>) => {
      const effortArg = options['effort'];
      const effort = effortArg === undefined ? undefined : parseEffortArgs(String(effortArg));
      if (effort && effort.kind !== 'set') {
        process.stderr.write(`vellum: --effort ${effort.kind === 'error' ? effort.message : 'needs a level.'}\n`);
        process.exitCode = 1;
        return;
      }
      await runTask({
        ...(effort?.kind === 'set' && effort.effort ? { effort: effort.effort } : {}),
        task: prompt,
        workspace: (options['workspace'] as string) ?? process.cwd(),
        provider: options['provider'] as ProviderId | undefined,
        model: options['model'] as string | undefined,
        mode: asModeId(options['mode']) ?? 'ask',
        json: Boolean(options['json']),
      });
    });

  cli
    .command('serve', 'Start the standalone HTTP API server')
    .option('--port <port>', 'Listen port', { default: 3839 })
    .action(async (options: Record<string, unknown>) => {
      await runServe({
        port: Number(options['port']) || 3839,
        workspace: (options['workspace'] as string) ?? process.cwd(),
        // The server runs an agent for POST /v1/chat/send. With no flags it
        // picks the first provider holding a usable key, the same rule the
        // REPL follows.
        provider: options['provider'] as ProviderId | undefined,
        model: options['model'] as string | undefined,
        mode: asModeId(options['mode']),
      });
    });

  cli.command('doctor', 'Print a health snapshot').action(async (options: Record<string, unknown>) => {
    await runDoctor({ workspace: (options['workspace'] as string) ?? process.cwd() });
  });

  cli
    .command('rebuild', 'Rebuild better-sqlite3 for host Node (enables persistence)')
    .action(async () => {
      await runRebuild();
    });

  cli
    .command('init', 'Scaffold .vellum/ + .vellumignore in the workspace')
    .action(async (options: Record<string, unknown>) => {
      await runInit({ workspace: (options['workspace'] as string) ?? process.cwd() });
    });

  // `brain` stays registered as an alias: it is what the internals are called
  // and what anyone who used the feature before it was named would type
  // (user call 2026-09-15).
  cli
    .command('marginalia [action]', "Marginalia — this repository's notes (build / refresh / status)")
    .alias('brain')
    .option('--provider <id>', 'Distil seams and decisions on this provider')
    .option('--model <id>', 'Distil seams and decisions on this model')
    .option('--faults <file>', 'JSON fault history for the pitfalls section')
    .action(async (action: string | undefined, options: Record<string, unknown>) => {
      const verb = (action ?? 'status') as 'build' | 'refresh' | 'status';
      if (!['build', 'refresh', 'status'].includes(verb)) {
        console.error(`Unknown action: ${verb}. Use build, refresh or status.`);
        process.exitCode = 1;
        return;
      }
      await runBrain({
        workspace: (options['workspace'] as string) ?? process.cwd(),
        action: verb,
        ...(options['provider'] ? { provider: options['provider'] as string } : {}),
        ...(options['model'] ? { model: options['model'] as string } : {}),
        ...(options['faults'] ? { faults: options['faults'] as string } : {}),
      });
    });

  cli
    .command('mcp <action> [...args]', 'Manage .vellum/mcp.json (list / add / remove)')
    .option('--global', 'Target ~/.vellum/cli/mcp.json instead of the workspace file')
    // DECLARED, which is the whole of the fix: `mcp add` printed
    // `--command "..."` as its own usage and the handler scanned the
    // positional args for it, while cac — never told the flag existed —
    // threw `unknown option` before the action ran. Both documented forms
    // were impossible.
    .option('--command <bin>', 'stdio server: the binary to run')
    .option('--url <url>', 'http/sse server: the endpoint')
    .action(
      async (action: string, args: string[], options: Record<string, unknown>) => {
        await runMcp({
          action,
          args: args ?? [],
          workspace: (options['workspace'] as string) ?? process.cwd(),
          global: Boolean(options['global']),
          ...(typeof options['command'] === 'string' ? { command: options['command'] } : {}),
          ...(typeof options['url'] === 'string' ? { url: options['url'] } : {}),
          // Everything after `--`, which cac collects verbatim — the server's
          // own argv, flags and all.
          rest: Array.isArray(options['--']) ? (options['--'] as string[]) : [],
        });
      }
    );

  cli
    .command('keys <action> [...args]', 'Manage ~/.vellum/cli/secrets.json (list / set / unset / show)')
    .action(async (action: string, args: string[]) => {
      await runKeys({ action, args: args ?? [] });
    });

  cli
    .command(
      'trust [action] [path]',
      'Let a folder run its own .vellum code (list / add / remove)'
    )
    .action(async (action: string | undefined, p: string | undefined, options: Record<string, unknown>) => {
      await runTrust({
        action: action ?? 'list',
        args: p ? [p] : [],
        workspace: (options['workspace'] as string) ?? process.cwd()
      });
    });

  cli
    .command('upgrade', 'Upgrade vellum-code globally via npm')
    .action(async () => {
      await runUpgrade();
    });

  cli
    .command('config [action] [...args]', 'Inspect / edit CLI config (list / get / set / edit / keys)')
    .action(async (action: string | undefined, args: string[] | undefined) => {
      await runConfig({ action: action ?? 'list', args: args ?? [] });
    });

  cli.option('--workspace <path>', 'Workspace root (default: cwd)');
  cli.option('--provider <id>', 'Provider id (anthropic | openai | google | openrouter | groq | deepseek | ollama)');
  cli.option('--model <id>', 'Model id (provider-specific)');
  cli.option('--mode <name>', 'Agent mode (ask | agent | debug)');
  cli.option('--json', 'Emit JSON-lines instead of human-readable output');
  cli.option('--no-color', 'Disable color output (also honors NO_COLOR env)');

  cli.help();
  cli.version(readPkgVersion());

  // Empty argv → default to chat REPL.
  if (rawArgs.length === 0) {
    await runChat({ workspace: process.cwd() });
    return;
  }

  /**
   * A typo is an ERROR, and it used to be a success.
   *
   * `cli.parse()` matches nothing for an unknown command, falls through and
   * returns — so `vellum frobnicate` printed zero bytes and exited 0, and a
   * script that shells out to a mistyped command read that as the work having
   * happened. Checked BEFORE parse: afterwards there is nothing left to tell
   * "ran nothing" from "ran and said nothing".
   */
  const unknown = unknownCommandNotice(rawArgs, KNOWN_COMMANDS);
  if (unknown) {
    process.stderr.write(`${unknown}\n`);
    process.exit(1);
  }

  try {
    cli.parse();
  } catch (err) {
    // cac raises `CACError` on purpose for an unknown option and for missing
    // arguments. Without this it reached the shim's catch-all, which writes
    // `err.stack` — five frames of `node_modules` and the absolute install
    // path, at somebody who mistyped a flag. A real crash still goes there.
    const notice = parseErrorNotice(err, rawArgs);
    if (!notice) throw err;
    process.stderr.write(`${notice}\n`);
    process.exit(1);
  }
}
