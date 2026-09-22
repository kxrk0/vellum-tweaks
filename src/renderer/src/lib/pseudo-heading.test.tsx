// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { loneBoldRun } from './pseudo-heading';

function Strong({ children }: { children?: React.ReactNode }) {
  return <strong>{children}</strong>;
}
function Other({ children }: { children?: React.ReactNode }) {
  return <em>{children}</em>;
}

describe('loneBoldRun', () => {
  it('takes a short bold run as the heading the model meant', () => {
    expect(loneBoldRun(<Strong>Kurulum</Strong>, Strong)).toBe('head');
    expect(loneBoldRun(<Strong>Ne değişti ve neden</Strong>, Strong)).toBe('head');
  });

  it('ignores a trailing colon, which is how a label is written', () => {
    expect(loneBoldRun(<Strong>Sonuç:</Strong>, Strong)).toBe('head');
  });

  it('sets a whole bold sentence as prose', () => {
    // The bug: a sentence the model marked bold stood out from the answer it
    // belonged to — heavier, brighter, a second voice. Everything emphasised
    // is nothing emphasised.
    expect(
      loneBoldRun(
        <Strong>Anlaşıldı, ikisi de kalıyor. Planı tamamlıyorum ve kapanışı yapıyorum.</Strong>,
        Strong
      )
    ).toBe('flat');
  });

  it('leaves ordinary emphasis alone', () => {
    // A bold word INSIDE a sentence is the emphasis this all exists for.
    expect(loneBoldRun(<><Strong>Setup</Strong>{' and then some'}</>, Strong)).toBeNull();
    expect(loneBoldRun(<Other>Setup</Other>, Strong)).toBeNull();
    expect(loneBoldRun('just words', Strong)).toBeNull();
  });

  it('refuses an empty bold run', () => {
    expect(loneBoldRun(<Strong>{'  '}</Strong>, Strong)).toBeNull();
  });
});
