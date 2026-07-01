import { describe, it, expect } from 'vitest';
import { parseCreatedPr } from './service';

describe('parseCreatedPr', () => {
  it('parses the URL + number from a plain `gh pr create` output', () => {
    expect(parseCreatedPr('https://github.com/acme/app/pull/42\n')).toEqual({
      url: 'https://github.com/acme/app/pull/42',
      number: 42
    });
  });

  it('picks the URL line even when gh prints preamble lines first', () => {
    const out = [
      'Warning: 3 uncommitted changes',
      '',
      'Creating pull request for feature into main in acme/app',
      'https://github.com/acme/app/pull/128'
    ].join('\n');
    expect(parseCreatedPr(out)).toEqual({
      url: 'https://github.com/acme/app/pull/128',
      number: 128
    });
  });

  it('returns number 0 when the URL has no /pull/ segment', () => {
    expect(parseCreatedPr('https://github.com/acme/app')).toEqual({
      url: 'https://github.com/acme/app',
      number: 0
    });
  });

  it('returns empty url + 0 for output with no http line', () => {
    expect(parseCreatedPr('aborting: nothing to do\n')).toEqual({ url: '', number: 0 });
    expect(parseCreatedPr('')).toEqual({ url: '', number: 0 });
  });
});
