/**
 * The file list is the useful half of a seam, and a model will not reliably
 * write it down.
 *
 * Measured across three builds of this repo (2026-09-15): the rule "a new IPC
 * call touches four files" was extracted every time, and the fourth file —
 * `renderer/src/lib/host.ts`, the one the type checker does not catch — made
 * it into the claim's TEXT in two builds out of three. The rule spans four
 * lines of prose and the model paraphrases; which paths survive the
 * paraphrase is a coin toss, and the eval task that needs that path went 6/6
 * and then 0/3 on nothing else.
 *
 * So the paths are not left to prose. They are read out of the lines the rule
 * occupies and appended verbatim. Nothing is invented — a path appears
 * because it is written there — and the claim's sentence stays the model's.
 */

/** How far past the anchor a rule is assumed to run. */
const RULE_WINDOW = 5;
/** Beyond this many, a claim is quoting an index, not naming the files. */
const MAX_PATHS = 4;

/**
 * Path-shaped tokens: a backticked path, or a bare one with a known source
 * extension, or a directory path ending in `/`. Deliberately narrow — a
 * sentence about "the model" must not yield `the/model`.
 */
const PATH_RE =
  /`([^`\s]+\/[^`\s]+|[\w.-]+\.(?:ts|tsx|js|jsx|mjs|cjs|json|md|ya?ml))`|(?<![\w/`])((?:[\w.-]+\/)+[\w.-]+\.(?:ts|tsx|js|jsx|mjs|cjs|json|md|ya?ml))/g;

export function pathsIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(PATH_RE)) {
    const hit = (m[1] ?? m[2] ?? '').trim();
    if (!hit || out.includes(hit)) continue;
    out.push(hit);
  }
  return out;
}

/** Case- and quote-insensitive "the claim already says this path". */
function mentions(claim: string, candidate: string): boolean {
  const needle = candidate.toLowerCase();
  const hay = claim.toLowerCase();
  if (hay.includes(needle)) return true;
  // `renderer/src/lib/host.ts` is named by a claim that says `host.ts`.
  const base = needle.slice(needle.lastIndexOf('/') + 1);
  return base.length > 3 && hay.includes(base);
}

/**
 * Append the paths the rule names and the claim does not.
 *
 * `lines` is the anchored file; `line` is 1-based. Returns the claim
 * unchanged when the rule names no paths, or names none the claim missed —
 * which is the common case for a claim about code, where the paths in view
 * are imports and say nothing about the rule.
 */
export function enrichWithPaths(claim: string, lines: string[], line: number): string {
  const window = lines.slice(line - 1, line - 1 + RULE_WINDOW).join('\n');
  const missing: string[] = [];
  for (const candidate of pathsIn(window)) {
    if (mentions(claim, candidate)) continue;
    if (missing.includes(candidate)) continue;
    missing.push(candidate);
    if (missing.length >= MAX_PATHS) break;
  }
  if (missing.length === 0) return claim;
  const sentence = claim.replace(/\s*$/, '');
  const tail = sentence.endsWith('.') ? sentence.slice(0, -1) : sentence;
  return `${tail}; also ${missing.join(', ')}.`;
}
