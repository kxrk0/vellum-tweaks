import { describe, it, expect } from 'vitest';
import {
  healSplitWords,
  turnHasActivity,
  dropPlanRows,
  splitCompletion,
  splitAfterSentence,
  pickAnswerIndex,
} from './turn-body';
import type { TurnBlock } from '@/stores/chat';

const text = (t: string): TurnBlock => ({ kind: 'text', text: t });
const tools = (...ids: string[]): TurnBlock => ({ kind: 'tools', ids });

describe('healSplitWords', () => {
  it('joins a word the tool call cut in half and moves the card after it', () => {
    const out = healSplitWords([
      text('Önce genel yapıya bakıp ardından kritik dosyaları inceleye'),
      tools('t1'),
      text('ceğim.')
    ]);
    expect(out).toEqual([
      text('Önce genel yapıya bakıp ardından kritik dosyaları inceleyeceğim.'),
      tools('t1')
    ]);
  });

  it('leaves a genuine new sentence alone', () => {
    const body = [text('Reading the config first.'), tools('t1'), text('It sets the port.')];
    expect(healSplitWords(body)).toEqual(body);
  });

  it('leaves a clean word boundary alone', () => {
    const body = [text('Checking the '), tools('t1'), text('config now.')];
    expect(healSplitWords(body)).toEqual(body);
  });

  it('does not join when the continuation starts uppercase', () => {
    const body = [text('Looking at src'), tools('t1'), text('Then I will patch it.')];
    expect(healSplitWords(body)).toEqual(body);
  });

  it('heals repeatedly across a chain of interruptions', () => {
    const out = healSplitWords([
      text('inceleye'),
      tools('t1'),
      text('ceğim ve düzelte'),
      tools('t2'),
      text('ceğim.')
    ]);
    expect(out).toEqual([
      text('inceleyeceğim ve düzelteceğim.'),
      tools('t1'),
      tools('t2')
    ]);
  });

  it('passes through bodies with nothing to heal', () => {
    expect(healSplitWords([])).toEqual([]);
    expect(healSplitWords([tools('t1')])).toEqual([tools('t1')]);
    expect(healSplitWords([text('done.')])).toEqual([text('done.')]);
  });
});

describe('turnHasActivity', () => {
  it('folds a turn that ran tools', () => {
    expect(turnHasActivity([tools('t1')], 0)).toBe(true);
  });

  it('folds a turn that spawned subagents', () => {
    expect(turnHasActivity([], 2)).toBe(true);
  });

  it('does NOT fold a turn that only thought before replying', () => {
    // The reported case: a greeting rendered under "Worked 47s" with the
    // thinking block nested inside it — two disclosures over one line.
    expect(turnHasActivity([], 0)).toBe(false);
  });

  it('ignores an empty tool group — a fold with nothing in it is noise', () => {
    expect(turnHasActivity([tools()], 0)).toBe(false);
  });

  it('folds interim narration that a tool call split off from the answer', () => {
    expect(turnHasActivity([text('Reading the config first.')], 0)).toBe(true);
  });
});

describe('dropPlanRows', () => {
  const nameOf = (id: string) => (id.startsWith('plan') ? 'update_plan' : 'read_file');

  it('removes every plan row, however many the turn wrote', () => {
    // update_plan is stateless, so each call restated the whole plan. Even
    // keeping just the last one left a row that rewrote itself under the
    // reader as the run progressed.
    const out = dropPlanRows(
      [tools('plan1'), text('working'), tools('plan2'), text('more'), tools('plan3')],
      nameOf
    );
    expect(out).toEqual([text('working'), text('more')]);
  });

  it('removes a lone plan row too', () => {
    expect(dropPlanRows([tools('plan1'), text('done')], nameOf)).toEqual([text('done')]);
  });

  it('keeps non-plan tools in a mixed group', () => {
    const out = dropPlanRows([tools('plan1', 'read1'), tools('plan2')], nameOf);
    expect(out).toEqual([tools('read1')]);
  });

  it('passes a body with no plans through untouched', () => {
    const body = [text('hi'), tools('read1')];
    expect(dropPlanRows(body, nameOf)).toEqual(body);
  });
});

describe('splitCompletion', () => {
  const nameOf = (id: string) => (id.startsWith('done') ? 'attempt_completion' : 'read_file');

  it('lifts the completion call out of the activity', () => {
    // It is the turn's result, not work along the way — the fold used to
    // swallow it, hiding the summary behind "Worked 12s".
    const { activity, completionIds } = splitCompletion(
      [text('working'), tools('read1'), tools('done1')],
      nameOf
    );
    expect(activity).toEqual([text('working'), tools('read1')]);
    expect(completionIds).toEqual(['done1']);
  });

  it('splits a group that mixes the completion with real work', () => {
    const { activity, completionIds } = splitCompletion([tools('read1', 'done1')], nameOf);
    expect(activity).toEqual([tools('read1')]);
    expect(completionIds).toEqual(['done1']);
  });

  it('returns no completion when the turn never called it', () => {
    const body = [text('answer'), tools('read1')];
    const { activity, completionIds } = splitCompletion(body, nameOf);
    expect(activity).toEqual(body);
    expect(completionIds).toEqual([]);
  });

  it('keeps only the last sign-off when the turn declared itself done twice', () => {
    // A model steered back to work after signing off signs off again — the
    // end-of-turn nudges that caused this are gone, but a transcript from
    // before they were removed still replays through here.
    const { activity, completionIds } = splitCompletion(
      [tools('done1'), tools('read1'), tools('done2')],
      nameOf
    );
    expect(activity).toEqual([tools('read1')]);
    expect(completionIds).toEqual(['done2']);
  });
});

describe('healSplitWords — the answer stays behind the tool', () => {
  it('keeps a following paragraph as its own block', () => {
    // The reported case: the model announced the write mid-sentence, wrote the
    // file, then gave its answer. Swallowing the answer into the first half
    // made THAT the turn's last text, so the fold treated it as the reply and
    // rendered the tool card above the sentence that announced it.
    const out = healSplitWords([
      text('snake_game.html dosyasını oluşturu'),
      tools('t1'),
      text('yorum.\n\nYılan oyununu hazırladım.'),
    ]);
    expect(out).toEqual([
      text('snake_game.html dosyasını oluşturuyorum.'),
      tools('t1'),
      text('Yılan oyununu hazırladım.'),
    ]);
  });

  it('splits on the end of the sentence when there is no blank line', () => {
    const out = healSplitWords([text('inceleye'), tools('t1'), text('ceğim. Sonra düzelttim.')]);
    expect(out).toEqual([
      text('inceleyeceğim.'),
      tools('t1'),
      text('Sonra düzelttim.'),
    ]);
  });

  it('joins the whole continuation when it is only the finished sentence', () => {
    const out = healSplitWords([text('inceleye'), tools('t1'), text('ceğim.')]);
    expect(out).toEqual([text('inceleyeceğim.'), tools('t1')]);
  });
});

describe('splitAfterSentence', () => {
  it('prefers a blank line', () => {
    expect(splitAfterSentence('yorum.\n\nNext para. More.')).toEqual([
      'yorum.',
      'Next para. More.',
    ]);
  });

  it('falls back to the first sentence end', () => {
    expect(splitAfterSentence('yorum. Sonrası.')).toEqual(['yorum.', 'Sonrası.']);
  });

  it('keeps everything when the continuation is one sentence', () => {
    expect(splitAfterSentence('yorum.')).toEqual(['yorum.', '']);
    expect(splitAfterSentence('yorum')).toEqual(['yorum', '']);
  });

  it('does not split a decimal or an ellipsis mid-thought', () => {
    expect(splitAfterSentence('4.5 saniye sürdü.')).toEqual(['4.5 saniye sürdü.', '']);
  });
});

describe('pickAnswerIndex', () => {
  it('takes the last text block when the turn ends on text', () => {
    expect(pickAnswerIndex([tools('t1'), text('Bitti, dosya hazır.')])).toBe(1);
  });

  it('keeps a substantial reply that a tool call follows', () => {
    // The turn described its change and then wrote the file. Folding that
    // away left nothing but "Worked 12s".
    const answer = 'x'.repeat(200);
    expect(pickAnswerIndex([text('önce'), text(answer), tools('t1')])).toBe(1);
  });

  it('does NOT treat short mid-run narration as the answer', () => {
    // The reported case: "Creating script.js." was lifted out of the fold and
    // printed BELOW the "Created script.js" card it was announcing.
    const body = [
      text('Creating style.css.'),
      tools('t1'),
      text('Creating script.js.'),
      tools('t2'),
    ];
    expect(pickAnswerIndex(body)).toBe(-1);
  });

  it('returns -1 for a turn with no text at all', () => {
    expect(pickAnswerIndex([tools('t1')])).toBe(-1);
    expect(pickAnswerIndex([])).toBe(-1);
  });

  it('ignores an empty trailing text block', () => {
    expect(pickAnswerIndex([text('Tamamlandı.'), text('')])).toBe(0);
  });
});
