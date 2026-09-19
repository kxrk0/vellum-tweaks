import { describe, it, expect } from 'vitest';
import { diagnoseSearchReplace } from './file-ops';

/**
 * Where these fixtures come from: this machine's own chat database.
 *
 * `tool-metrics.json` put `replace_in_file` at an 11% FAULT rate — 9 of 81
 * calls, the highest of any tool and the tool's own failure rather than the
 * world answering. Reading the transcripts back, seven of those were parse
 * failures inside ONE twenty-minute session (2026-09-13, 20:21–20:40), and
 * every one of the seven diffs ends mid-content:
 *
 *   len= 179  SEARCH=y divider=y REPLACE=n  tail: "…/data\n======="
 *   len=  47  SEARCH=y divider=n REPLACE=n  tail: '…"typecheck": "tsc --noEmit",'
 *   len= 127  SEARCH=y divider=n REPLACE=n  tail: '…bg-cream md:hidden">'
 *   len=  93  SEARCH=y divider=n REPLACE=n  tail: '…{formatLinePrice(line.unitPriceKurus)}'
 *   len= 178  SEARCH=y divider=n REPLACE=n  tail: '…dangerouslySetInnerHTML={{'
 *   len= 561  SEARCH=y divider=n REPLACE=n  tail: a JSDoc line that ended mid-comment
 *   len=  89  SEARCH=y divider=n REPLACE=n  tail: "…import {"
 *
 * At 47–561 characters these are not `max_tokens` cutoffs. They are tool-call
 * arguments that were cut and then closed by `json-repair`, which can only see
 * that the JSON is now valid — not that the string inside it stopped halfway.
 *
 * Six of the seven already read as "the block never finished". The seventh —
 * the one that reached its `=======` and stopped there — fell through to
 * "Missing the closing >>>>>>> REPLACE line", which is the same wrong lesson
 * one marker later: a model that was cut off, told to add a terminator,
 * resends the same oversized edit. Six identical failures in twenty minutes is
 * what that looks like from outside.
 */
describe('a cut-off diff is not a marker mistake', () => {
  const cut = /never finished|cut-off/i;

  it('recognises a diff that stops inside the search text', () => {
    const d = '<<<<<<< SEARCH\n    "typecheck": "tsc --noEmit",';
    expect(diagnoseSearchReplace(d)).toMatch(cut);
  });

  it('recognises a diff that stops ON its divider — the seventh case', () => {
    const d = '<<<<<<< SEARCH\n# ignore\nnode_modules\n/data\n=======';
    const out = diagnoseSearchReplace(d);
    expect(out).toMatch(cut);
    expect(out, 'this used to blame the closing marker').not.toMatch(
      /Missing the closing/
    );
  });

  it('recognises a divider followed by only whitespace', () => {
    expect(diagnoseSearchReplace('<<<<<<< SEARCH\nx\n=======\n   \n')).toMatch(cut);
  });

  it('tells it to send a SMALLER edit, which is the actual recovery', () => {
    // "Add a divider" is advice the model cannot act on, because it did not
    // omit one. Resending smaller is the only thing that changes the outcome.
    const out = diagnoseSearchReplace('<<<<<<< SEARCH\nfoo(');
    expect(out).toMatch(/smaller/i);
  });

  it('still blames the closing marker when a COMPLETE block simply lacks it', () => {
    // Replacement text is present, so nothing was cut — this is the authoring
    // mistake the old message was written for, and it keeps its message.
    const d = '<<<<<<< SEARCH\nold line\n=======\nnew line\n';
    const out = diagnoseSearchReplace(d);
    expect(out).toMatch(/Missing the closing/);
    expect(out).not.toMatch(cut);
  });

  it('still names a missing opener, and a diff with no markers at all', () => {
    expect(diagnoseSearchReplace('=======\nnew\n>>>>>>> REPLACE')).toMatch(
      /Missing the opening/
    );
    expect(diagnoseSearchReplace('just some prose')).toMatch(/no SEARCH\/REPLACE markers/i);
  });

  it('always quotes the shape, whatever went wrong', () => {
    // "Check the marker syntax" without showing the syntax is how a model came
    // to send the same broken divider three times against one file.
    for (const d of ['<<<<<<< SEARCH\nx', 'nothing', '=======\ny\n>>>>>>> REPLACE']) {
      expect(diagnoseSearchReplace(d)).toContain('<<<<<<< SEARCH');
    }
  });
});

/**
 * The cut that lands AFTER the divider.
 *
 * The 2026-09-13 fixtures above were all cut before or at the `=======`, so
 * the detector was written for that. Reading this machine's archive back a
 * week later (`scripts/mine-transcripts.mjs`) gave the other half, from the
 * same conversation eight seconds apart:
 *
 *   len= 875  SEARCH=y div=y CLOSE=n  afterDiv=706
 *   len=1525  SEARCH=y div=y CLOSE=n  afterDiv=872
 *
 * Both stop mid-function with no closing marker, and both were told "Missing
 * the closing >>>>>>> REPLACE line" — a lesson in syntax for a model whose
 * syntax was right. It resent the same oversized edit and was cut again,
 * which is what the eight seconds are.
 *
 * A replacement of seven hundred characters that is missing only its final
 * eighteen is a cut, not a forgotten terminator. A SHORT one still reads as
 * the forgotten terminator it usually is — the test below this one holds that
 * line, and the advice differs because the fix does.
 */
describe('a block cut after the divider', () => {
  const body = (n: number): string =>
    Array.from({ length: n }, (_, i) => `    const line${i} = compute(${i});`).join('\n');

  it('is named as a cut, not as a missing marker', () => {
    const d = `<<<<<<< SEARCH\nold\n=======\n${body(30)}`;
    const out = diagnoseSearchReplace(d);
    expect(out).toMatch(/never finished|cut/i);
    expect(out).not.toMatch(/Missing the closing/);
  });

  it('says how to get past it, which is smaller edits', () => {
    const out = diagnoseSearchReplace(`<<<<<<< SEARCH\nold\n=======\n${body(30)}`);
    expect(out).toMatch(/smaller|split/i);
    expect(out).toContain('edits');
  });

  it('leaves a short block reading as the forgotten marker it probably is', () => {
    const out = diagnoseSearchReplace('<<<<<<< SEARCH\nold line\n=======\nnew line\n');
    expect(out).toMatch(/Missing the closing/);
  });

  it('still quotes the shape either way', () => {
    for (const d of [
      `<<<<<<< SEARCH\nold\n=======\n${body(30)}`,
      '<<<<<<< SEARCH\nold\n=======\nnew\n',
    ]) {
      expect(diagnoseSearchReplace(d)).toContain('<<<<<<< SEARCH');
    }
  });
});
