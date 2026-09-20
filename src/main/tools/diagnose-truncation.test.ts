import { describe, it, expect } from 'vitest';
import { diagnoseSearchReplace, parseSearchReplace } from './file-ops';
import { unfinishedTail } from '@shared/search-replace';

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

/**
 * The seventh case, as it was actually sent.
 *
 * The fixture above encodes it as a diff with ONE divider and nothing after
 * it, and that shape has always been caught. Pulled back out of the archive
 * byte for byte, the real one is different in the way that matters: it had
 * already written its replacement and stopped on a SECOND `=======`.
 *
 *   <<<<<<< SEARCH
 *   # typescript
 *   *.tsbuildinfo
 *   next-env.d.ts
 *   =======
 *   # typescript
 *   *.tsbuildinfo
 *   next-env.d.ts
 *
 *   # yerel veritabanı (SQLite dosyası + WAL/SHM yan dosyaları)
 *   /data
 *   =======            ← stops here
 *
 * `endsAtDivider` asks whether ANY divider line is followed by content. The
 * first one is, so the answer is no and the diff falls through to "Missing the
 * closing >>>>>>> REPLACE line" — exactly the wrong lesson the rest of this
 * file exists to prevent. `cutAfterDivider` does not rescue it either: the
 * replacement is 105 characters, under `LONG_REPLACEMENT_CHARS`, and for a
 * SHORT replacement a missing terminator really is usually a forgotten line.
 *
 * The question is about the END of the diff, not about whether some divider
 * somewhere has content after it. A diff whose last non-blank line is a
 * divider stopped there, at any length and however many dividers came before.
 *
 * Worth saying plainly: a simplified fixture vouched for a case it did not
 * contain. The simplification removed the one property — a second divider —
 * that made the real input hard.
 */
describe('the archived diff, byte for byte', () => {
  const REAL =
    '<<<<<<< SEARCH\n' +
    '# typescript\n' +
    '*.tsbuildinfo\n' +
    'next-env.d.ts\n' +
    '=======\n' +
    '# typescript\n' +
    '*.tsbuildinfo\n' +
    'next-env.d.ts\n' +
    '\n' +
    '# yerel veritabanı (SQLite dosyası + WAL/SHM yan dosyaları)\n' +
    '/data\n' +
    '=======';

  it('reads as cut off, not as a forgotten terminator', () => {
    const out = diagnoseSearchReplace(REAL);
    expect(out).toMatch(/never finished|cut-off/i);
    expect(out, 'told to add a terminator, a cut-off model resends the same edit').not.toMatch(
      /Missing the closing/
    );
  });

  it('and the same shape with CRLF, which is what a Windows paste carries', () => {
    const out = diagnoseSearchReplace(REAL.split('\n').join('\r\n'));
    expect(out).toMatch(/never finished|cut-off/i);
  });

  it('trailing blank lines do not hide the ending', () => {
    expect(diagnoseSearchReplace(REAL + '\n\n  \n')).toMatch(/never finished|cut-off/i);
  });

  it('a complete two-block diff is still complete', () => {
    // The guard on the other side: two dividers are ordinary in a multi-block
    // diff, and nothing here may read one as a cut.
    const whole =
      '<<<<<<< SEARCH\na\n=======\nb\n>>>>>>> REPLACE\n' +
      '<<<<<<< SEARCH\nc\n=======\nd\n>>>>>>> REPLACE';
    expect(diagnoseSearchReplace(whole)).not.toMatch(/never finished|cut-off/i);
  });

  it('a short block missing only its terminator is still a forgotten line', () => {
    // Unchanged: below `LONG_REPLACEMENT_CHARS` a missing terminator reads as
    // the mistake it usually is, and this fix must not widen that.
    const out = diagnoseSearchReplace('<<<<<<< SEARCH\nconst a = 1;\n=======\nconst a = 2;');
    expect(out).toMatch(/Missing the closing/);
  });
});

/**
 * A cut that lands after a COMPLETE block is the one that costs a file.
 *
 * Everything above is about a diff that parsed to nothing, which fails loudly.
 * Put the same cut one block later and it stops failing at all: measured on
 * the real parser,
 *
 *   <<<<<<< SEARCH
 *   a
 *   =======
 *   b
 *   >>>>>>> REPLACE
 *   <<<<<<< SEARCH
 *   c
 *   =======            ← cut here
 *
 * parses to ONE block. The tool applies it, reports success, and the second
 * edit is gone — no error, no note, nothing in the result that mentions it.
 * The model asked for two changes, was told it got them, and moves on.
 *
 * That is the shape this codebase has twice decided is worse than an error:
 * `search_files` reports its caps rather than silently truncating, because "a
 * truncated result the model believes is complete is worse than an error".
 * And `replace_in_file` already refuses the WHOLE call when any block fails to
 * match, nothing applied — all-or-nothing, for exactly this reason. A block
 * that never finished arriving deserves the same answer as one that could not
 * be matched.
 *
 * `unfinishedTail` is what sees it: the text past the last complete block,
 * when that text still carries a SEARCH opener.
 */
describe('a block that never finished arriving', () => {
  const CUT_SECOND =
    '<<<<<<< SEARCH\na\n=======\nb\n>>>>>>> REPLACE\n' +
    '<<<<<<< SEARCH\nc\n=======';

  it('is what makes a two-block diff parse to one', () => {
    // The premise, stated so the fix cannot be read as defensive.
    expect(parseSearchReplace(CUT_SECOND)).toHaveLength(1);
  });

  it('is reported rather than dropped', () => {
    expect(unfinishedTail(CUT_SECOND)).toContain('<<<<<<< SEARCH');
  });

  it('a complete two-block diff has no tail', () => {
    const whole =
      '<<<<<<< SEARCH\na\n=======\nb\n>>>>>>> REPLACE\n' +
      '<<<<<<< SEARCH\nc\n=======\nd\n>>>>>>> REPLACE';
    expect(parseSearchReplace(whole)).toHaveLength(2);
    expect(unfinishedTail(whole)).toBeNull();
  });

  it('prose after the last block is not an unfinished block', () => {
    // Models narrate. Only a SEARCH opener in the tail means a block began.
    const chatty =
      '<<<<<<< SEARCH\na\n=======\nb\n>>>>>>> REPLACE\n' +
      'That should do it.';
    expect(unfinishedTail(chatty)).toBeNull();
  });

  it('a diff that parses to nothing has no tail to report', () => {
    // `diagnoseSearchReplace` owns that case and says more about it than this
    // could; two mechanisms for one message is the duplication to avoid.
    expect(unfinishedTail('<<<<<<< SEARCH\nonly this')).toBeNull();
  });

  it('CRLF is the same diff', () => {
    expect(unfinishedTail(CUT_SECOND.split('\n').join('\r\n'))).toContain('SEARCH');
  });
});
