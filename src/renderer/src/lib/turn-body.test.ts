import { describe, it, expect } from 'vitest';
import {
  healSplitWords,
  splitCompletion,
  splitAfterSentence,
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

  it('a sign-off the turn outlived stays where it happened; only the last block can be the answer', () => {
    // The plan nudge sends a model back to work after it signed off. The
    // first sign-off was premature — it is activity now, in its place.
    const { activity, completionIds } = splitCompletion(
      [tools('done1'), tools('read1'), tools('done2')],
      nameOf
    );
    expect(activity).toEqual([tools('done1'), tools('read1')]);
    expect(completionIds).toEqual(['done2']);
  });

  it('a sign-off followed by more work is no answer at all', () => {
    const { activity, completionIds } = splitCompletion([text('a'), tools('done1'), text('b')], nameOf);
    expect(activity).toEqual([text('a'), tools('done1'), text('b')]);
    expect(completionIds).toEqual([]);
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

