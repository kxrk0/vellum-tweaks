/**
 * index — the headless entry of Vellum Code.
 *
 * The product is the desktop app; this binary exists for the machines that
 * have no screen (user call 2026-10-04: the interactive CLI and its admin
 * commands are retired). Routes:
 *
 *   vellum serve              → remote runner: HTTP API + agent + fleet
 *   vellum task <prompt>      → one headless turn; the engine `npm run eval` drives
 *   vellum marginalia build   → the project brain build `npm run eval` prepares
 *   vellum --version / --help
 *
 * `bin/vellum-cli.mjs` installs the electron-stub loader hook, then imports
 * this module's `main()`. From a checkout it loads this file directly (after
 * re-exec'ing with `--experimental-transform-types`); from an installed
 * package it loads the prebuilt `dist/cli/index.mjs` instead, because Node
 * refuses to strip types under node_modules.
 */

import cac from 'cac';
import { unknownCommandNotice, parseErrorNotice, KNOWN_COMMANDS } from './cli-errors';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTask } from './sub-commands/task';
import { parseEffortArgs } from '@shared/reasoning-effort';
import { runServe } from './sub-commands/serve';
import { runBrain } from './sub-commands/brain';
import { CLI_MODE_IDS } from './types';
import type { ModeId, ProviderId } from './types';

/**
 * A `--mode` value, or a message and an exit.
 *
 * Not a cast: an unknown value reaches `getMode`, which answers with the
 * DEFAULT rather than null, so a mistyped mode would run silently in agent
 * mode. A flag someone typed is the one place to fail loudly.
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

export async function main(): Promise<void> {
  const rawArgs = process.argv.slice(2);
  const cli = cac('vellum');

  cli
    .command('serve', 'Run this machine as a remote runner for the desktop app')
    .option('--port <port>', 'Listen port', { default: 3839 })
    .option('--trust', "Let the served folder's .vellum/env.yaml setup run (no one is here to ask)")
    .action(async (options: Record<string, unknown>) => {
      await runServe({
        port: Number(options['port']) || 3839,
        workspace: (options['workspace'] as string) ?? process.cwd(),
        // With no flags it picks the first provider holding a usable key.
        provider: options['provider'] as ProviderId | undefined,
        model: options['model'] as string | undefined,
        mode: asModeId(options['mode']),
        trust: Boolean(options['trust']),
      });
    });

  cli
    .command('task <prompt>', 'One headless agent run (the engine npm run eval drives)')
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

  // `brain` stays registered as an alias: it is what the internals are called
  // (user call 2026-09-15).
  cli
    .command('marginalia [action]', 'Build the project brain (build / refresh / status; used by npm run eval)')
    .alias('brain')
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

  cli.option('--workspace <path>', 'Workspace root (default: cwd)');
  cli.option('--provider <id>', 'Provider id (anthropic | openai | google | openrouter | groq | deepseek | ollama)');
  cli.option('--model <id>', 'Model id (provider-specific)');
  cli.option('--mode <name>', 'Agent mode (ask | agent | debug)');
  cli.option('--json', 'Emit JSON-lines instead of human-readable output');

  cli.help();
  cli.version(readPkgVersion());

  // Nothing to run without a command: say what there is, and say it failed,
  // so a script that dropped its argument does not read success.
  if (rawArgs.length === 0) {
    cli.outputHelp();
    process.exitCode = 1;
    return;
  }

  /**
   * A typo is an ERROR. `cli.parse()` matches nothing for an unknown command,
   * falls through and returns — exit 0, zero bytes. Checked BEFORE parse:
   * afterwards there is nothing left to tell "ran nothing" from "ran and said
   * nothing".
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
    // arguments; that is a user error, not a crash with a stack.
    const notice = parseErrorNotice(err, rawArgs);
    if (!notice) throw err;
    process.stderr.write(`${notice}\n`);
    process.exit(1);
  }
}
