import { describe, it, expect } from 'vitest';
import { selectOutline, renderOutline, MAX_OUTLINE_SYMBOLS } from './outline-view';
import type { OutlineSymbol } from '../lsp/lsp-host';

const sym = (line: number, name: string, kind = 'function', depth = 0): OutlineSymbol => ({
  line, name, kind, depth,
});

describe('selectOutline', () => {
  it('names what the window left out, and nothing inside it', () => {
    // The whole defect in one case: measured against the real server,
    // ipc/chat.ts (2,466 lines) put all sixty rows at line <= 500 — the
    // window the model had just been shown — under a header claiming to
    // outline the whole file.
    const rows = selectOutline(
      [sym(12, 'inWindow'), sym(400, 'alsoInWindow'), sym(900, 'hidden')],
      { shownFrom: 1, shownTo: 500 }
    ).rows;
    expect(rows.map((r) => r.name)).toEqual(['hidden']);
  });

  it('keeps what sits ABOVE the window too', () => {
    // A mid-file read leaves unseen lines on both sides, and the trailer
    // beside this block already says so ("N above and M below").
    const rows = selectOutline(
      [sym(40, 'above'), sym(1200, 'inside'), sym(3000, 'below')],
      { shownFrom: 1000, shownTo: 2000 }
    ).rows;
    expect(rows.map((r) => r.name)).toEqual(['above', 'below']);
  });

  it('puts the rows in file order', () => {
    // tsserver does not answer in file order — probed on agent.ts, the first
    // rows ran L347, L521, L595, L606, L357, L1292. A map out of order is
    // not a map, and this is the only place that can fix it for BOTH the
    // tsserver path and the generic documentSymbol one.
    const rows = selectOutline(
      [sym(900, 'c'), sym(600, 'a'), sym(1500, 'd'), sym(700, 'b')],
      { shownFrom: 1, shownTo: 500 }
    ).rows;
    expect(rows.map((r) => r.name)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('orders a container above its own members when they share a line', () => {
    const rows = selectOutline(
      [sym(600, 'method', 'method', 1), sym(600, 'Klass', 'class', 0)],
      { shownFrom: 1, shownTo: 500 }
    ).rows;
    expect(rows.map((r) => r.name)).toEqual(['Klass', 'method']);
  });

  it('drops imports — they name symbols that live in another file', () => {
    // 468 of the 5,824 symbols measured were `alias`, every one at depth 0
    // and at the top of the file.
    const rows = selectOutline(
      [sym(600, 'readFileTool', 'alias'), sym(700, 'realThing', 'const')],
      { shownFrom: 1, shownTo: 500 }
    ).rows;
    expect(rows.map((r) => r.name)).toEqual(['realThing']);
  });

  it('drops a function’s own locals, and keeps a class’s members', () => {
    // Depth 2 inside a class is a method's `const`/`let`: over 3,000 of the
    // 5,824 measured symbols, which is what filled the cap.
    const rows = selectOutline(
      [
        sym(600, 'Agent', 'class', 0),
        sym(700, 'runLoop', 'method', 1),
        sym(710, 'attempt', 'let', 2),
      ],
      { shownFrom: 1, shownTo: 500 }
    ).rows;
    expect(rows.map((r) => r.name)).toEqual(['Agent', 'runLoop']);
  });

  it('strides across the hidden span instead of taking its head', () => {
    // 200 landmarks, 60 slots. Taking the first 60 describes the first 30%
    // of the hidden part and leaves the rest as a parenthesis.
    const syms = Array.from({ length: 200 }, (_, i) => sym(501 + i * 10, `s${i}`));
    const { rows, omitted } = selectOutline(syms, { shownFrom: 1, shownTo: 500 });
    expect(rows).toHaveLength(MAX_OUTLINE_SYMBOLS);
    expect(omitted).toBe(140);
    // Both ends pinned: the first and last landmark of the hidden span.
    expect(rows[0]!.name).toBe('s0');
    expect(rows[rows.length - 1]!.name).toBe('s199');
    // And no row repeated — a stride that rounds onto the same index twice
    // spends a slot saying nothing.
    expect(new Set(rows.map((r) => r.name)).size).toBe(rows.length);
  });

  it('counts only the landmarks it skipped, never the noise it dropped', () => {
    // `omitted` reaches the model as "(+N more symbols between these)". Counted
    // off the raw list it would include every import and every function-local
    // the filter just removed on purpose — a number promising structure that
    // is not there, on the one line the model has to trust about the rest.
    const syms = [
      ...Array.from({ length: 200 }, (_, i) => sym(501 + i * 10, `s${i}`)),
      ...Array.from({ length: 300 }, (_, i) => sym(501 + i, `imp${i}`, 'alias')),
      ...Array.from({ length: 300 }, (_, i) => sym(501 + i, `loc${i}`, 'const', 2)),
    ];
    expect(selectOutline(syms, { shownFrom: 1, shownTo: 500 }).omitted).toBe(140);
  });

  it('leaves the gaps between rows even', () => {
    const syms = Array.from({ length: 300 }, (_, i) => sym(501 + i * 10, `s${i}`));
    const { rows } = selectOutline(syms, { shownFrom: 1, shownTo: 500 });
    const gaps = rows.slice(1).map((r, i) => r.line - rows[i]!.line);
    // 300 landmarks into 60 slots is a stride of ~5; nothing should be more
    // than a step off, or the "map" has a hole in it.
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(10);
  });

  it('keeps every landmark when they fit, and omits nothing', () => {
    const syms = Array.from({ length: 12 }, (_, i) => sym(501 + i, `s${i}`));
    const { rows, omitted } = selectOutline(syms, { shownFrom: 1, shownTo: 500 });
    expect(rows).toHaveLength(12);
    expect(omitted).toBe(0);
  });

  it('answers empty when the window covered every landmark', () => {
    const { rows, omitted } = selectOutline([sym(10, 'a'), sym(20, 'b')], {
      shownFrom: 1,
      shownTo: 500,
    });
    expect(rows).toEqual([]);
    expect(omitted).toBe(0);
  });
});

describe('renderOutline', () => {
  it('prints nothing when every symbol is already on screen', () => {
    // An outline of what the model can see is ~400 tokens of nothing.
    expect(renderOutline([sym(10, 'a'), sym(300, 'b')], 2000, 1, 500)).toBe('');
  });

  it('says it describes what was not seen, and how big the file is', () => {
    const out = renderOutline([sym(900, 'hidden')], 2000, 1, 500);
    expect(out).toContain('Outline of what you have NOT seen (file is 2000 lines)');
    expect(out).toContain('function hidden');
  });

  it('numbers to the file’s width and indents by depth', () => {
    const out = renderOutline(
      [sym(900, 'Klass', 'class', 0), sym(950, 'method', 'method', 1)],
      2000,
      1,
      500
    );
    expect(out).toContain(' 900\t  class Klass');
    expect(out).toContain(' 950\t    method method');
  });

  it('says the skipped symbols sit BETWEEN the rows, not after them', () => {
    // They are interleaved now: "(+140 more symbols)" read as a tail, which
    // is what the old head-of-list cap actually produced.
    const syms = Array.from({ length: 200 }, (_, i) => sym(501 + i * 10, `s${i}`));
    expect(renderOutline(syms, 3000, 1, 500)).toContain('(+140 more symbols between these)');
  });
});
