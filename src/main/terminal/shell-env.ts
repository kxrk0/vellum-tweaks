import { APP_TITLE } from '@shared/brand';

/**
 * The environment a shell in THIS terminal should see.
 *
 * A terminal emulator inherits the environment of whatever launched the app,
 * and that environment describes a different program's session. Passing it
 * through unchanged makes every program in the terminal believe it is running
 * somewhere it is not:
 *
 *   - `CLAUDE_CODE_CHILD_SESSION`, inherited from the Claude Code session that
 *     started the dev server, made Claude Code inside this terminal announce
 *     "Transcript saving is off — inherited CLAUDE_CODE_CHILD_SESSION marker"
 *     and stop saving transcripts (user screenshot 2026-09-13).
 *   - `TERM_PROGRAM=vscode` and the `VSCODE_*` family, inherited when the app
 *     is started from VS Code's terminal, made it try to install its editor
 *     extension into an editor that is not there — "IDE extension install
 *     failed", in the same screenshot.
 *
 * Neither is that program misbehaving. Both are it correctly reading an
 * environment that lied to it, and the lie is ours to stop telling.
 *
 * The rule is narrow on purpose: strip what names the HOST — the launching
 * application, its session, its build step — and leave everything else, because
 * a shell's environment is the user's and most of it is theirs to keep.
 */

/** Prefixes belonging to a host application's own session. */
const HOST_PREFIXES = [
  // VS Code injects a dozen of these, including the git askpass shims.
  'VSCODE_',
  // npm's lifecycle noise, from `npm run dev`. An interactive shell inheriting
  // npm_package_* and npm_config_* is inheriting a build step's context.
  'npm_',
] as const;

/** Exact names that identify a session rather than configure a tool. */
const HOST_NAMES = [
  // Claude Code's own session markers. `CLAUDE_CODE_*` is NOT stripped as a
  // prefix: a person may configure the tool through it, and configuration is
  // theirs. These four say "you are inside a running session", which is the
  // claim that stops being true the moment a new shell opens.
  'CLAUDECODE',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_SSE_PORT',
  // Electron's own re-exec flag. A shell that inherits it turns any `node`
  // the user runs into an Electron process.
  'ELECTRON_RUN_AS_NODE',
  // Set by electron-vite's dev server; meaningless to a shell.
  'ELECTRON_RENDERER_URL',
] as const;

/**
 * Build the environment for a new shell.
 *
 * `extra` wins over everything — it is what a profile or a platform quirk
 * asked for explicitly.
 */
export function shellEnv(
  source: NodeJS.ProcessEnv,
  extra?: NodeJS.ProcessEnv
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(source)) {
    if (HOST_NAMES.includes(key as (typeof HOST_NAMES)[number])) continue;
    if (HOST_PREFIXES.some((p) => key.startsWith(p))) continue;
    env[key] = value;
  }

  // And say who this terminal actually is, rather than leaving the question to
  // whatever the last program wrote here.
  env['TERM_PROGRAM'] = APP_TITLE.replace(/\s+/g, '');
  delete env['TERM_PROGRAM_VERSION'];

  return extra ? { ...env, ...extra } : env;
}
