/**
 * What the CLI says when the argv is wrong.
 *
 * Two failures, driven live 2026-09-22 and both at the front door:
 *
 *   vellum frobnicate          -> 0 bytes, exit 0
 *   vellum doctor --provder x  -> CACError plus five frames of node_modules
 *
 * The first is the dangerous one. `cli.parse()` matches nothing, falls
 * through, and `main()` returns — so a script that shells out to
 * `vellum <typo>` reads exit 0 and believes the work happened.
 *
 * The second is a user error rendered as a crash. `bin/vellum-cli.mjs` writes
 * `err.stack`, which is right for an unexpected throw and wrong for the one
 * thing cac raises on purpose; it printed the absolute install path at
 * somebody who mistyped a flag. cac also camelCases the name on its way into
 * the message, so `--nonsense-flag` came back as `--nonsenseFlag` and the typo
 * was harder to see than before it was reported.
 *
 * Pure, and the command list is a PARAMETER: `index.ts` owns the registry and
 * a second hand-written copy of it here is how one of them goes stale.
 */

/**
 * The commands `index.ts` registers with cac, in the order it registers them.
 *
 * Exported so the notice can list them and so a test can ask each one. It is
 * still one list — `cli-errors.test.ts` reads the `.command(...)` calls out of
 * `index.ts` and holds them against this, because a name added there and not
 * here would be reported as unknown by the very notice meant to help.
 */
export const KNOWN_COMMANDS: readonly string[] = [
  'chat',
  'task',
  'serve',
  'doctor',
  'rebuild',
  'init',
  'marginalia',
  // An ALIAS of the line above, and it has to be here for the same reason
  // the names are: this list is consulted BEFORE cac, so a name missing
  // from it is refused before the router that knows it ever runs.
  // `vellum brain status` worked, and the first version of this list
  // broke it — caught by driving it, not by the suite.
  'brain',
  'mcp',
  'keys',
  'trust',
  'upgrade',
  'config',
];

/** Levenshtein, bounded by the shorter string — enough to catch a typo. */
function editDistance(a: string, b: string): number {
  const rows: number[][] = [];
  for (let i = 0; i <= a.length; i++) rows.push([i, ...Array<number>(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) rows[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      rows[i]![j] = Math.min(rows[i - 1]![j]! + 1, rows[i]![j - 1]! + 1, rows[i - 1]![j - 1]! + cost);
    }
  }
  return rows[a.length]![b.length]!;
}

/** How far off a token may be and still be called a typo of a command. */
const MAX_TYPO_DISTANCE = 3;

/**
 * The message for an argv whose first token is not a command, or null when
 * there is nothing wrong.
 *
 * Null for empty argv (the chat REPL) and for a leading flag, which cac owns:
 * `--version`, `-h`, and the legacy `--task` shape that `main()` routes before
 * cac ever sees it.
 */
export function unknownCommandNotice(
  rawArgs: readonly string[],
  known: readonly string[]
): string | null {
  const first = rawArgs[0];
  if (first === undefined || first.startsWith('-')) return null;
  if (known.includes(first)) return null;

  // Two kinds of evidence, and a prefix is the stronger one: `task-typo`
  // is five edits from `task` — past any sane distance — while starting
  // with it says plainly what was meant.
  //
  // Closest in LENGTH among the prefix matches, which is one rule for
  // both directions: `serv` completes to `serve` rather than to a longer
  // command sharing the letters, and `c` picks `chat` over `config`.
  // The name breaks a tie, so the answer never depends on registry order.
  const prefix = known
    .filter((cmd) => first.startsWith(cmd) || cmd.startsWith(first))
    .sort(
      (a, b) =>
        Math.abs(a.length - first.length) - Math.abs(b.length - first.length) ||
        a.localeCompare(b)
    )[0];
  const scored = known
    .map((cmd) => ({ cmd, d: editDistance(first, cmd) }))
    .sort((a, b) => a.d - b.d);
  const near =
    prefix ?? (scored[0] && scored[0].d <= MAX_TYPO_DISTANCE ? scored[0].cmd : null);

  const lines = [`vellum: unknown command "${first}".`];
  // Suggested only when something is actually close. "Did you mean chat?" for
  // a word sharing no letters with it is worse than saying nothing.
  if (near) lines.push(`Did you mean \`vellum ${near}\`?`);
  lines.push(`Commands: ${known.join(', ')}.`, `Run \`vellum --help\` for the full usage.`);
  return lines.join('\n');
}

/** `--some-flag` as cac reports it after camelCasing: `--someFlag`.
 *
 *  The leading dashes are split off FIRST. Folding the whole string turns
 *  `--nonsense-flag` into `-NonsenseFlag` — the second dash of the prefix is
 *  a separator like any other to the regex — and nothing then matches what
 *  cac reported. */
function camelCase(flag: string): string {
  const m = /^(-+)(.*)$/.exec(flag);
  if (!m) return flag;
  return m[1]! + m[2]!.replace(/-([a-z0-9])/g, (_x, c: string) => c.toUpperCase());
}

/**
 * The message for a cac parse failure, or null when the error is not one.
 *
 * Recognised by `name`, not by matching the text: cac raises `CACError` for
 * an unknown option AND for missing required arguments, and both are a user
 * error that deserves a sentence rather than a stack.
 */
export function parseErrorNotice(err: unknown, rawArgs: readonly string[]): string | null {
  if (!(err instanceof Error) || err.name !== 'CACError') return null;

  let message = err.message;
  const unknown = /^Unknown option `(--?[\w-]+)`$/.exec(message);
  if (unknown) {
    const reported = unknown[1]!;
    // Map back to what was typed. cac folds `--nonsense-flag` into
    // `--nonsenseFlag` before it complains, so its message names a flag the
    // user never wrote; the raw argv still has the original.
    const typed = rawArgs.find((a) => a.startsWith('-') && camelCase(a.split('=')[0]!) === reported);
    message = `unknown option \`${typed ?? reported}\``;
  }

  const command = rawArgs.find((a) => !a.startsWith('-'));
  const help = command ? `vellum ${command} --help` : 'vellum --help';
  return `vellum: ${message}\nRun \`${help}\` for the options this command takes.`;
}
