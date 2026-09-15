import type { BrainClaim } from './brain-doc';
import { hashLine } from './brain-doc';

/**
 * Where every name in this repository is declared.
 *
 * The map says which directory a subsystem lives in. That is orientation, and
 * it is not what a request usually needs: asked to fix `resolvePath`, a model
 * does not want to know that `src/main/workspace` exists — it wants the line.
 * Measured 2026-09-15, the three control tasks in the eval suite each cost
 * three to eight tool calls with a brain present, because the brain had
 * nothing to say about a symbol.
 *
 * The dependency graph already extracts top-level exports, and that is not
 * enough either: `resolvePath` and `hasBeenRead` are METHODS, so neither
 * appears in it, and those are exactly the two the eval asks about. This
 * scanner catches both, plus the line each is declared on.
 *
 * The whole table is ~19k tokens for 1,612 top-level names here and more with
 * methods, so it never travels in a prompt. It lives on disk and is queried
 * per request (see `selectSymbols`) — a handful of lines, only the ones asked
 * for.
 */

export type SymbolKind = 'function' | 'class' | 'const' | 'type' | 'method';

export interface SymbolHit {
  symbol: string;
  kind: SymbolKind;
  path: string;
  /** 1-based. */
  line: number;
  /** The declaration line, for the anchor hash. */
  text: string;
}

/**
 * A top-level declaration, with or without `export`.
 *
 * Requiring `export` was an ESM assumption, and it cost the feature its whole
 * point on the first real repository it met: `global-brain` is CommonJS —
 * `module.exports = { renderString }` at the foot of each file and not one
 * `export` keyword anywhere — so the index came back with ZERO entries
 * (user run, 2026-09-15, `symbols:0` in the log).
 *
 * What a request needs is where a name is DECLARED. Whether the file also
 * re-exports it is a different question and not the one being asked, so the
 * prefix is optional and the anchor is column zero.
 */
const RE_TOP_LEVEL =
  /^(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(const|let|var|function|class|type|interface|enum)\s+(\w+)/;
/** A class body's own declarations: `  foo(`, `  async foo(`, `  private foo(`. */
const RE_MEMBER =
  /^\s{2,}(?:public\s+|private\s+|protected\s+|readonly\s+|static\s+|async\s+|\*\s*)*(\w+)\s*[(<]/;
/** Words that name nothing in particular. A hit on one locates nothing. */
const NOISE = new Set([
  'constructor', 'if', 'for', 'while', 'switch', 'catch', 'return', 'function',
  'get', 'set', 'then', 'catch', 'map', 'filter', 'forEach', 'push', 'test',
  'it', 'describe', 'expect', 'beforeEach', 'afterEach', 'default',
]);

const KIND_OF: Record<string, SymbolKind> = {
  const: 'const', let: 'const', var: 'const',
  function: 'function', class: 'class',
  type: 'type', interface: 'type', enum: 'type',
};

/**
 * Declarations in one file.
 *
 * Members are taken inside any TOP-LEVEL class. Restricting it to exported
 * classes was the same ESM assumption as above and missed every CommonJS
 * class outright. Nesting is tracked by brace depth rather than parsed, which
 * is wrong for a string containing a brace and right often enough for a
 * lookup table that is checked against the file before it is ever asserted.
 */
function braceDelta(line: string): number {
  let delta = 0;
  for (const ch of line) {
    if (ch === '{') delta++;
    else if (ch === '}') delta--;
  }
  return delta;
}

export function scanFile(relPath: string, lines: string[]): SymbolHit[] {
  const out: SymbolHit[] = [];
  let inClassBody = false;
  let depth = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const top = line.match(RE_TOP_LEVEL);
    if (top) {
      const kind = KIND_OF[top[1]!] ?? 'const';
      out.push({ symbol: top[2]!, kind, path: relPath, line: i + 1, text: line });
      if (top[1] === 'class') {
        inClassBody = true;
        // The declaration line carries the opening brace. Starting the count
        // at zero closed the class on its first method's `}`, so only one
        // member of any class was ever recorded.
        depth = braceDelta(line);
      }
      continue;
    }

    if (inClassBody) {
      const member = line.match(RE_MEMBER);
      if (member && !NOISE.has(member[1]!)) {
        out.push({ symbol: member[1]!, kind: 'method', path: relPath, line: i + 1, text: line });
      }
      depth += braceDelta(line);
      if (depth <= 0) inClassBody = false;
    }
  }
  return out;
}

/**
 * A name that lives in many places locates nothing.
 *
 * `record`, `list` and `save` are declared in a dozen stores here; handing a
 * model twelve candidates is worse than handing it none, because it now has a
 * list to work through instead of a search to run. Three is the point where a
 * hit is still an answer.
 */
const MAX_FILES_PER_SYMBOL = 3;

export function toClaims(hits: SymbolHit[]): BrainClaim[] {
  const byName = new Map<string, SymbolHit[]>();
  for (const hit of hits) {
    if (NOISE.has(hit.symbol) || hit.symbol.length < 3) continue;
    const bucket = byName.get(hit.symbol);
    if (bucket) bucket.push(hit);
    else byName.set(hit.symbol, [hit]);
  }

  const claims: BrainClaim[] = [];
  for (const [name, bucket] of byName) {
    if (bucket.length > MAX_FILES_PER_SYMBOL) continue;
    for (const hit of bucket) {
      claims.push({
        text: `${name} (${hit.kind})`,
        anchor: { path: hit.path, line: hit.line, hash: hashLine(hit.text) },
        stale: false,
      });
    }
  }
  return claims;
}

/** Identifier-shaped words in a request — what a person types when they mean a symbol. */
export function identifiersIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/[A-Za-z_][A-Za-z0-9_]{2,}/g)) {
    const word = m[0]!;
    if (NOISE.has(word)) continue;
    if (!out.includes(word)) out.push(word);
  }
  return out;
}

/**
 * The lines this request has earned.
 *
 * Exact name matches first, then case-insensitive ones — a person writes
 * `resolvepath` as often as `resolvePath`, and the file is the same file. A
 * stale entry is never offered: a symbol whose declaration moved under us is
 * the one case where a confident line number does harm.
 */
export function selectSymbols(claims: BrainClaim[], request: string, limit = 10): string[] {
  const wanted = identifiersIn(request);
  if (wanted.length === 0 || claims.length === 0) return [];

  const exact = new Set(wanted);
  const lower = new Set(wanted.map((w) => w.toLowerCase()));
  const strong: string[] = [];
  const weak: string[] = [];

  for (const claim of claims) {
    if (claim.stale || !claim.anchor) continue;
    const name = claim.text.replace(/\s*\(.*\)$/, '');
    const line = `${claim.text} — ${claim.anchor.path}:${claim.anchor.line}`;
    if (exact.has(name)) strong.push(line);
    else if (lower.has(name.toLowerCase())) weak.push(line);
    if (strong.length >= limit) break;
  }
  return [...strong, ...weak].slice(0, limit);
}
