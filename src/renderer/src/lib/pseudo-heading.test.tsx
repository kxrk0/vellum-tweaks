import { describe, it, expect } from 'vitest';
import { isPseudoHeading } from './pseudo-heading';

function Strong({ children }: { children?: React.ReactNode }) {
  return <strong>{children}</strong>;
}
function Other({ children }: { children?: React.ReactNode }) {
  return <em>{children}</em>;
}

describe('isPseudoHeading', () => {
  it('takes a short bold run as the heading the model meant', () => {
    expect(isPseudoHeading(<Strong>Kurulum</Strong>, Strong)).toBe(true);
    expect(isPseudoHeading(<Strong>Ne değişti ve neden</Strong>, Strong)).toBe(true);
  });

  it('ignores a trailing colon, which is how a label is written', () => {
    expect(isPseudoHeading(<Strong>Sonuç:</Strong>, Strong)).toBe(true);
  });

  it('refuses a whole sentence, however it is marked up', () => {
    // The bug: narration the model emphasised rendered at heading size in the
    // strongest ink, three times the weight of the answer below it.
    expect(
      isPseudoHeading(
        <Strong>
          Hepsini sırayla çalıştıracağım — her birini gerçek bir işe koşarak, sadece
          çağırıp geçmek için değil.
        </Strong>,
        Strong
      )
    ).toBe(false);
  });

  it('refuses a paragraph that is more than the bold run', () => {
    expect(isPseudoHeading(<><Strong>Setup</Strong>{' and then some'}</>, Strong)).toBe(false);
  });

  it('refuses emphasis that is not bold', () => {
    expect(isPseudoHeading(<Other>Setup</Other>, Strong)).toBe(false);
  });

  it('refuses an empty bold run', () => {
    expect(isPseudoHeading(<Strong>{'  '}</Strong>, Strong)).toBe(false);
  });
});
