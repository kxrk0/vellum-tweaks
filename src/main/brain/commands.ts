/**
 * What the project's commands ARE, and whether they work.
 *
 * The manifest says a script exists. It does not say which one runs the
 * tests, and it does not say whether any of them work — and both of those are
 * things an agent otherwise finds out by trying, which costs a turn each time
 * and is the single most repeated rediscovery in this harness.
 *
 * Two layers, and the split matters. The LABEL is deterministic: `vitest` in a
 * script body means that script runs the tests, wherever it is and whatever it
 * is called. The VERDICT requires running the thing, which costs time and can
 * have side effects, so it happens only when the caller asks for it.
 */

export type CommandRole = 'test' | 'typecheck' | 'lint' | 'build' | 'dev' | 'format' | null;

/**
 * Which tool a script actually invokes, read off its command line.
 *
 * Name-based guessing fails on exactly the repositories where it matters: this
 * one has `test`, `test:web`, `test:e2e` and `test:guardrail`, and a model that
 * reads the names alone cannot tell which of them is the one to run after an
 * edit. The command line says it.
 */
const ROLE_SIGNATURES: Array<{ role: Exclude<CommandRole, null>; re: RegExp }> = [
  { role: 'typecheck', re: /\btsc\b|\bvue-tsc\b|\bpyright\b|\bmypy\b/ },
  { role: 'test', re: /\bvitest\b|\bjest\b|\bmocha\b|\bplaywright\b|\bpytest\b|\bgo test\b|\bcargo test\b/ },
  { role: 'lint', re: /\beslint\b|\bbiome\b|\bruff\b|\bclippy\b|\bstandard\b/ },
  { role: 'format', re: /\bprettier\b|\bdprint\b|\bblack\b|\bgofmt\b/ },
  { role: 'dev', re: /\b(vite|next|nuxt|electron-vite|webpack)\s+dev\b|\bnodemon\b|--watch\b/ },
  { role: 'build', re: /\b(vite|next|nuxt|electron-vite|webpack|tsup|rollup|esbuild)\s+build\b|\bcargo build\b/ },
];

export function roleOf(command: string): CommandRole {
  for (const { role, re } of ROLE_SIGNATURES) {
    if (re.test(command)) return role;
  }
  return null;
}

export interface CommandFact {
  name: string;
  command: string;
  role: CommandRole;
  /** Set only when the command was actually run. */
  verdict?: { ok: boolean; exitCode: number; ms: number; firstFailureLine?: string };
}

/**
 * Which scripts are worth running to find out.
 *
 * Never `dev` — it does not exit, and a build that hangs on a dev server is a
 * build that hangs. Never `build` — it writes, and the brain is not allowed to
 * have side effects the user did not ask for. What is left is the set a
 * careful contributor runs before a commit, which is also the set an agent
 * most needs a verdict on.
 */
export function verifiable(facts: CommandFact[]): CommandFact[] {
  return facts.filter((f) => f.role === 'test' || f.role === 'typecheck' || f.role === 'lint');
}

export function factsFrom(scripts: Record<string, string>): CommandFact[] {
  return Object.entries(scripts).map(([name, command]) => ({ name, command, role: roleOf(command) }));
}

/** One line per command, for the brain's `commands` section. */
export function renderCommand(fact: CommandFact, runner: string): string {
  const head = `${runner} ${fact.name}`;
  const role = fact.role ? ` [${fact.role}]` : '';
  if (!fact.verdict) return `${head}${role} — ${fact.command}`;
  const { ok, exitCode, ms } = fact.verdict;
  const seconds = Math.round(ms / 1000);
  if (ok) return `${head}${role} — verified, exit 0 in ${seconds}s`;
  const why = fact.verdict.firstFailureLine ? `: ${fact.verdict.firstFailureLine}` : '';
  return `${head}${role} — FAILS here, exit ${exitCode} in ${seconds}s${why}`;
}

/**
 * The first line worth reporting out of a failed run.
 *
 * Not the first line of output — that is a banner. The first line that looks
 * like a diagnosis, else the last non-empty line, which is where a runner puts
 * its summary.
 */
export function firstFailureLine(output: string): string | undefined {
  const lines = output.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const diagnostic = lines.find((l) => /error|fail|cannot|not found|ENOENT|✗|×/i.test(l));
  const chosen = diagnostic ?? lines[lines.length - 1];
  return chosen ? chosen.slice(0, 160) : undefined;
}
