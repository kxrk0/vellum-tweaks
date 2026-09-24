import type { OutlineSymbol } from '../lsp/lsp-host';

/**
 * `read_file` with `symbol`: the lines of one function, class or method, found
 * by name through the language server's outline — so reading `parseConfig`
 * is one call, not a search for its line and then a ranged read.
 *
 * A name can be qualified (`Store.load`) to pick a method out of several of
 * that name. When the name is not found the answer lists what IS there, so
 * the next call can be right rather than another guess.
 */

export type SymbolLookup =
  | { kind: 'found'; start: number; end: number; qualified: string; symbolKind: string }
  | { kind: 'ambiguous'; matches: Array<{ qualified: string; line: number }> }
  | { kind: 'missing'; available: string[] };

/** Names listed when the one asked for is not there. */
const MAX_LISTED = 40;

interface Located {
  symbol: OutlineSymbol;
  qualified: string;
  end: number;
}

/** Each symbol with its dotted path and last line. A symbol the server gave
 *  no end for runs to the line before the next symbol at its depth or above. */
function locate(symbols: readonly OutlineSymbol[], total: number): Located[] {
  const stack: string[] = [];
  return symbols.map((s, i) => {
    stack.length = s.depth;
    stack[s.depth] = s.name;
    let end = s.endLine;
    if (end === undefined) {
      const next = symbols.slice(i + 1).find((o) => o.depth <= s.depth);
      end = next ? next.line - 1 : total;
    }
    return { symbol: s, qualified: stack.slice(0, s.depth + 1).join('.'), end: Math.max(s.line, Math.min(total, end)) };
  });
}

export function findSymbolRange(symbols: readonly OutlineSymbol[], query: string, total: number): SymbolLookup {
  const wanted = query.trim();
  const all = locate(symbols, total);
  const pick = (hits: Located[]): SymbolLookup | null => {
    if (hits.length === 1) {
      const h = hits[0]!;
      return { kind: 'found', start: h.symbol.line, end: h.end, qualified: h.qualified, symbolKind: h.symbol.kind };
    }
    if (hits.length > 1) return { kind: 'ambiguous', matches: hits.map((h) => ({ qualified: h.qualified, line: h.symbol.line })) };
    return null;
  };
  const lower = wanted.toLowerCase();
  // A dotted name is the model disambiguating, so an exact path wins alone.
  // A bare name is compared by NAME at every depth: `load` against a
  // top-level `load` and `Store.load` is a question, not the first one.
  return (
    (wanted.includes('.') ? pick(all.filter((l) => l.qualified === wanted)) : null) ??
    pick(all.filter((l) => l.qualified.endsWith(`.${wanted}`) || l.symbol.name === wanted)) ??
    pick(all.filter((l) => l.qualified.toLowerCase() === lower || l.symbol.name.toLowerCase() === lower)) ?? {
      kind: 'missing',
      available: all.slice(0, MAX_LISTED).map((l) => `${l.qualified} (${l.symbol.kind}, line ${l.symbol.line})`),
    }
  );
}
