import { describe, it, expect } from 'vitest';
import { parseSearchReplace, recoverSearchReplace, diagnoseSearchReplace, unifiedBodyToBlock } from './file-ops';

/**
 * Every shape below is one gpt-oss:120b sent on 2026-09-02 and the strict
 * parser refused. Four of its eight faults that day were marker counts.
 */
describe('SEARCH/REPLACE marker tolerance', () => {
  it('reads six-character markers', () => {
    const diff = '<<<<<< SEARCH\nfunction a() {}\n======\nfunction a() { return 1; }\n>>>>>> REPLACE';
    expect(parseSearchReplace(diff)).toEqual([{ search: 'function a() {}', replace: 'function a() { return 1; }' }]);
  });

  it('still reads the canonical seven', () => {
    const diff = '<<<<<<< SEARCH\nold\n=======\nnew\n>>>>>>> REPLACE';
    expect(parseSearchReplace(diff)).toHaveLength(1);
  });

  it('does not read a four-character line as a divider (a Markdown title underline)', () => {
    const diff = '<<<<<<< SEARCH\nTitle\n====\nbody\n=======\nTitle\n====\nnew body\n>>>>>>> REPLACE';
    const [b] = parseSearchReplace(diff);
    expect(b?.search).toBe('Title\n====\nbody');
    expect(b?.replace).toBe('Title\n====\nnew body');
  });
});

describe('recoverSearchReplace — REPLACE used as the divider', () => {
  it('recovers a block whose replacement runs to the end of the diff', () => {
    const diff = '<<<<<<< SEARCH\nmodule.exports = { add };\n>>>>>>> REPLACE\nfunction clamp() {}\n\nmodule.exports = { add, clamp };\n';
    expect(parseSearchReplace(diff)).toEqual([]);
    const r = recoverSearchReplace(diff);
    expect(r.blocks).toEqual([{ search: 'module.exports = { add };', replace: 'function clamp() {}\n\nmodule.exports = { add, clamp };' }]);
    expect(r.skipped).toBe(0);
  });

  it('recovers a block closed by a second REPLACE marker and reports a block with nothing after its marker', () => {
    const diff =
      '<<<<<<< SEARCH\n\ttest/math.test.js\n>>>>>>> REPLACE\n\n' +
      '<<<<<<< SEARCH\nmodule.exports = { add, subtract };\n>>>>>>> REPLACE\nmodule.exports = { add, subtract, clamp };\n>>>>>>> REPLACE';
    const r = recoverSearchReplace(diff);
    expect(r.blocks).toEqual([{ search: 'module.exports = { add, subtract };', replace: 'module.exports = { add, subtract, clamp };' }]);
    expect(r.skipped).toBe(1);
  });

  it('reads a unified-diff body between the markers as the edit it describes', () => {
    const diff = '<<<<<<< SEARCH\n function subtract(a, b) {\n-  return b - a;\n+  return a - b;\n }\n>>>>>>> REPLACE';
    const r = recoverSearchReplace(diff);
    expect(r.blocks).toEqual([{ search: 'function subtract(a, b) {\n  return b - a;\n}', replace: 'function subtract(a, b) {\n  return a - b;\n}' }]);
    expect(r.skipped).toBe(0);
  });

  it('a body with no +/- lines is not a diff', () => {
    expect(unifiedBodyToBlock([' a', ' b'])).toBeNull();
    expect(unifiedBodyToBlock(['function f() {', '-  x', '}'])).toBeNull();
  });

  // The shapes a real 32-minute run produced (2026-09-13), all seven of them.
  it('closes a block that used a second ======= where the closer belongs', () => {
    const diff = [
      '<<<<<<< SEARCH',
      '# typescript',
      '*.tsbuildinfo',
      '=======',
      '# typescript',
      '*.tsbuildinfo',
      '',
      '/data',
      '=======',
    ].join('\n');
    expect(parseSearchReplace(diff)).toEqual([
      {
        search: '# typescript\n*.tsbuildinfo',
        replace: '# typescript\n*.tsbuildinfo\n\n/data',
      },
    ]);
  });

  it('does not rewrite a divider when the block already closed properly', () => {
    const diff =
      '<<<<<<< SEARCH\na\n=======\nb\n>>>>>>> REPLACE\n' +
      '<<<<<<< SEARCH\nc\n=======\nd\n>>>>>>> REPLACE';
    expect(parseSearchReplace(diff)).toHaveLength(2);
  });

  it('a single divider and no closer is still a failure, not a guess', () => {
    expect(parseSearchReplace('<<<<<<< SEARCH\na\n=======\nb')).toEqual([]);
  });

  it('names a cut-off block as cut off rather than as a missing divider', () => {
    const cut = '<<<<<<< SEARCH\n    "typecheck": "tsc --noEmit",';
    const why = diagnoseSearchReplace(cut);
    expect(why).toContain('never finished');
    expect(why).not.toContain('Missing the "======="');
  });

  it('recovers nothing from a diff with no markers, so the diagnosis still speaks', () => {
    expect(recoverSearchReplace('just text').blocks).toEqual([]);
    expect(diagnoseSearchReplace('just text')).toContain('no SEARCH/REPLACE markers');
  });
});
