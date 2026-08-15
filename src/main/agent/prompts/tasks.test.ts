import { describe, it, expect } from 'vitest';
import { COMPACTION_SYSTEM, buildCompactionPrompt, TITLE_SYSTEM, buildTitlePrompt } from './tasks';

describe('compaction prompt', () => {
  it('asks for the sections the next agent actually acts on', () => {
    const prompt = buildCompactionPrompt('…transcript…');
    // State is the one that matters: a summary that reads well and loses
    // "what is still unfinished" sends the next turn back to the start.
    for (const heading of ['Goal', 'Changes', 'Decisions', 'State', 'Open']) {
      expect(prompt).toContain(`**${heading}**`);
    }
  });

  it('carries the transcript and an optional focus', () => {
    expect(buildCompactionPrompt('THE TRANSCRIPT')).toContain('THE TRANSCRIPT');
    expect(buildCompactionPrompt('t', 'the auth refactor')).toContain('the auth refactor');
    expect(buildCompactionPrompt('t')).not.toContain('Pay particular attention');
  });

  it('tells the summariser not to answer the conversation it is reading', () => {
    expect(COMPACTION_SYSTEM).toContain('Do not continue the conversation');
    expect(COMPACTION_SYSTEM).toContain('same language');
  });
});

describe('title prompt', () => {
  it('mirrors the user language instead of defaulting to English', () => {
    expect(TITLE_SYSTEM).toContain('SAME language');
  });

  it('bans the openers the one-line prompt kept producing', () => {
    for (const opener of ['Analyzing', 'Debugging', 'Helping with']) {
      expect(TITLE_SYSTEM).toContain(opener);
    }
  });

  it('refuses to let the model refuse', () => {
    expect(TITLE_SYSTEM).toContain('Always output something');
  });

  it('keeps the request itself trivial', () => {
    expect(buildTitlePrompt('fix the login bug')).toContain('fix the login bug');
  });
});
