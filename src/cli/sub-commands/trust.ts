/**
 * trust — `vellum trust [list|add|remove] [path]`, the CLI's way to say yes.
 *
 * `workspace-trust.ts` gates everything project-local that can execute code,
 * and the desktop asks with a dialog on folder-open. The CLI had no surface at
 * all: nothing in `src/cli` wrote `trusted-workspaces.json`, so every CLI
 * workspace was untrusted forever and a repository's own `.vellum/skills`
 * were permanently inert — a promise kept for nobody.
 *
 * Why the gate is load-bearing here rather than desktop-only, which was
 * checked rather than assumed: a skill's `!`-blocks run inside
 * `SkillLoader.resolve` through `child_process.execSync`, which is BELOW the
 * PermissionEngine. Every CLI host builds one (bypass-permissions by default,
 * with the catastrophe-class danger gate always live and, in `vellum chat`, an
 * approval prompt), and a repo-authored shell block bypasses all of it. So it
 * is not "weaker than `execute_command`, which the model already has" — it is
 * the one shell path with nothing in front of it.
 *
 * This is a one-shot, explicit, auditable act, the same shape as `vellum keys`
 * and `vellum mcp`, because `vellum task` and `vellum serve` are unattended by
 * definition and must never prompt. Both halves of the product read the SAME
 * store through the same canonicalisation, so a folder trusted here is
 * trusted in the app and the reverse.
 */

import * as path from 'node:path';
import * as fs from 'node:fs';
import {
  canonicalizeTrustRoot,
  setWorkspaceTrusted,
  listTrustedWorkspaces
} from '../../main/core/workspace-trust';

export type TrustOutcome =
  | { kind: 'list'; lines: string[] }
  | { kind: 'granted'; root: string }
  | { kind: 'revoked'; root: string }
  | { kind: 'already-trusted'; root: string }
  | { kind: 'already-untrusted'; root: string }
  | { kind: 'error'; message: string };

const ACTIONS = ['list', 'add', 'remove'] as const;

/**
 * Decide what a `vellum trust` invocation means, without touching the store.
 *
 * `trusted` and `exists` are passed in for the reason `run-fold.mjs` and
 * `code-search.ts` were lifted: inline this would have one caller and no way
 * to be asked a question.
 */
export function planTrust(
  action: string,
  args: readonly string[],
  workspace: string,
  trusted: readonly string[],
  exists: (p: string) => boolean
): TrustOutcome {
  if (!ACTIONS.includes(action as (typeof ACTIONS)[number])) {
    return { kind: 'error', message: `Unknown action "${action}". Use: ${ACTIONS.join(' | ')}` };
  }

  if (action === 'list') {
    const here = canonicalizeTrustRoot(workspace);
    const lines = trusted.map((t) => (t === here ? `${t}  (this workspace)` : t));
    if (!trusted.includes(here)) {
      // The folder the user is standing in is the one they are asking about,
      // so its absence is the answer rather than a gap in a list.
      lines.push(`${here}  (this workspace — NOT trusted)`);
    }
    return { kind: 'list', lines };
  }

  // A bare `add`/`remove` means the folder the user is standing in, which is
  // the overwhelmingly common case and the one the skill notice points at.
  const target = path.resolve(workspace, args[0]?.trim() || '.');

  // A path that is not there is a typo, and trusting it would record an entry
  // that can never match anything — the silent no-op this command exists to
  // replace.
  if (!exists(target)) {
    return { kind: 'error', message: `"${target}" does not exist.` };
  }

  const root = canonicalizeTrustRoot(target);
  const already = trusted.includes(root);
  if (action === 'add') {
    return already ? { kind: 'already-trusted', root } : { kind: 'granted', root };
  }
  return already ? { kind: 'revoked', root } : { kind: 'already-untrusted', root };
}

export interface TrustOptions {
  action: string;
  args: string[];
  workspace: string;
}

export async function runTrust(opts: TrustOptions): Promise<void> {
  const outcome = planTrust(
    opts.action,
    opts.args,
    opts.workspace,
    listTrustedWorkspaces(),
    (p) => fs.existsSync(p)
  );

  switch (outcome.kind) {
    case 'error':
      process.stderr.write(`${outcome.message}\n`);
      process.exit(1);
      break;
    case 'list':
      for (const line of outcome.lines) process.stdout.write(`  ${line}\n`);
      process.stdout.write(
        '\nA trusted folder may run its own .vellum code: MCP servers and a skill\n' +
          "shell block. `vellum trust add` grants it, `remove` takes it back.\n"
      );
      process.exit(0);
      break;
    case 'granted':
      setWorkspaceTrusted(outcome.root, true);
      process.stdout.write(`trusted ${outcome.root}\n`);
      process.exit(0);
      break;
    case 'revoked':
      setWorkspaceTrusted(outcome.root, false);
      process.stdout.write(`no longer trusted: ${outcome.root}\n`);
      process.exit(0);
      break;
    case 'already-trusted':
      process.stdout.write(`already trusted: ${outcome.root}\n`);
      process.exit(0);
      break;
    case 'already-untrusted':
      process.stdout.write(`was not trusted: ${outcome.root}\n`);
      process.exit(0);
      break;
  }
}
