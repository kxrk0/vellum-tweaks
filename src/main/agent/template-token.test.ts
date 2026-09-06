import { describe, it, expect } from 'vitest';
import { stripTemplateTokens, trailingTemplateTokens } from './template-token';

describe('template tokens in the text channel', () => {
  it('strikes the tokens Gemma and gpt-oss let through, wherever they stand', () => {
    expect(stripTemplateTokens('I will double-check the HTML.\n<channel|>')).toBe('I will double-check the HTML.\n');
    expect(stripTemplateTokens('<|channel|>analysis<|message|>Reading.<|end|>')).toBe('analysisReading.');
  });

  it('finds the trailing run, whitespace included, for the tail repair', () => {
    expect(trailingTemplateTokens('Done.\n<channel|>')).toBe('\n<channel|>');
    expect(trailingTemplateTokens('Done. <|end|> <|return|>\n')).toBe(' <|end|> <|return|>\n');
    expect(trailingTemplateTokens('Done.')).toBeNull();
  });

  it('leaves ordinary angle brackets alone', () => {
    const html = 'The <div> tags were written as </div>.';
    expect(stripTemplateTokens(html)).toBe(html);
    expect(trailingTemplateTokens('a <b>')).toBeNull();
  });
});
