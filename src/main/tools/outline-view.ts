import type { OutlineSymbol } from '../lsp/lsp-host';
import { gutterWidth } from './line-gutter';

/**
 * Which symbols a cut read's outline names, and in what order.
 *
 * The outline exists for one job: a model shown 500 lines of a 3,400-line
 * file has to choose a range for the rest, and it cannot choose from a count.
 * The block was `symbols.slice(0, 60)` — the first sixty of a list in
 * whatever order the language server returned, which for tsserver is NOT
 * file order. Measured against eight real files in this repository with a
 * live server (2026-09-22):
 *
 *   ipc/chat.ts        2,466 lines, 695 symbols — all 60 rows at line <= 500
 *   terminal/manager   1,560 lines, 332 symbols — all 60 rows at line <= 500
 *   agent-bridge.ts    1,676 lines, 365 symbols — all 60 rows at line <= 500
 *   slash-commands.ts  5,022 lines — rows ran L4184 -> L1693, spanning nothing
 *   agent.ts           3,401 lines — rows ran L347, L521, L595, L357, L1292
 *
 * So on three of the eight the entire ~400-token block described the window
 * the model had just been shown, under a header reading "Outline of the whole
 * file", and the other 1,966 lines were one parenthesis: "(+635 more
 * symbols)". On the rest the rows were not in line order at all, so they did
 * not read as a map even where they covered ground.
 *
 * Two causes, both measured. The cap took the head of an unsorted list, and
 * the list is mostly not landmarks: of 5,824 symbols across those files,
 * 468 were `alias` (import and export specifiers, all at the top of the file)
 * and over 3,000 sat at depth 2, which inside a class is a method's own
 * `const` and `let`. The sixty slots went to those.
 *
 * The rule here names what the window LEFT OUT, in file order, and strides
 * when there is more of it than the cap — so the first and last rows pin the
 * hidden span and the gaps between rows are even. Same cost, measured: the
 * biggest stretch of the hidden part with no row in it falls from 83% to 9%
 * on ipc/chat.ts, 73% to 22% on terminal/manager.ts, and 48% to 4% on
 * slash-commands.ts, at 1,116-2,132 characters against the old 1,438-1,657.
 */

/** Entries shown before the outline stops being cheaper than the file. */
export const MAX_OUTLINE_SYMBOLS = 60;

/**
 * Deepest nesting worth naming. 0 is top-level and 1 is a class's or
 * interface's own members; 2 is a function's locals, which name nothing a
 * reader can navigate to and outnumbered everything else four to one.
 */
const MAX_OUTLINE_DEPTH = 1;

/**
 * Kinds that are never a landmark. `alias` is an import or export specifier —
 * it names a symbol that lives in ANOTHER file, and a barrel's worth of them
 * would fill the cap with rows pointing away from the file being read.
 */
const NOISE_KINDS = new Set(['alias']);

export interface OutlineSelection {
  /** The rows to print, in file order. */
  rows: OutlineSymbol[];
  /** Symbols the stride skipped — they sit BETWEEN the rows, not after. */
  omitted: number;
}

/**
 * The symbols worth naming from `shown`-excluded space, in file order.
 *
 * `shownFrom`/`shownTo` are the window the model was just given, inclusive.
 * Everything inside it is dropped: the model has those lines, and spending
 * the cap on them is what made three of the eight measured files describe
 * only what was already on screen.
 */
export function selectOutline(
  symbols: readonly OutlineSymbol[],
  opts: { shownFrom: number; shownTo: number; cap?: number }
): OutlineSelection {
  const cap = opts.cap ?? MAX_OUTLINE_SYMBOLS;
  const keep = symbols
    .filter(
      (s) =>
        !NOISE_KINDS.has(s.kind) &&
        s.depth <= MAX_OUTLINE_DEPTH &&
        (s.line < opts.shownFrom || s.line > opts.shownTo)
    )
    .sort((a, b) => a.line - b.line || a.depth - b.depth);

  if (keep.length <= cap) return { rows: keep, omitted: 0 };

  // Even stride with both ends pinned, so the first and last rows are the
  // first and last landmarks of the hidden span rather than an arbitrary
  // prefix of it. `last / max(1, cap - 1)` is > 1 here because keep.length
  // exceeds cap, so the indices strictly increase and never repeat.
  const rows: OutlineSymbol[] = [];
  const last = keep.length - 1;
  for (let i = 0; i < cap; i++) {
    rows.push(keep[Math.round((i * last) / Math.max(1, cap - 1))]!);
  }
  return { rows, omitted: keep.length - rows.length };
}

/**
 * The outline block appended to a cut read, or '' when there is nothing to
 * say — an outline we did not get is not one we print, and neither is one
 * whose every symbol the model can already see.
 */
export function renderOutline(
  symbols: readonly OutlineSymbol[],
  totalLines: number,
  shownFrom: number,
  shownTo: number
): string {
  const { rows, omitted } = selectOutline(symbols, { shownFrom, shownTo });
  if (rows.length === 0) return '';
  // Padded to the FILE's last line, not to the widest symbol: entries range
  // over the whole file and the reader is being told where in it they sit,
  // so the column width is a property of the file.
  const width = gutterWidth(totalLines);
  const body = rows
    .map((sym) => `${String(sym.line).padStart(width)}\t${'  '.repeat(sym.depth + 1)}${sym.kind} ${sym.name}`)
    .join('\n');
  const more = omitted > 0 ? `\n  (+${omitted} more symbols between these)` : '';
  return `\n\nOutline of what you have NOT seen (file is ${totalLines} lines) — read a range to see any of it:\n${body}${more}`;
}
