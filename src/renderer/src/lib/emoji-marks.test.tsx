import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { withMarks } from './emoji-marks';

const html = (node: React.ReactNode): string => render(<div>{node}</div>).container.innerHTML;

describe('withMarks', () => {
  it('turns a status emoji into the interface mark', () => {
    const out = html(withMarks('✅ 49 karakter yazıldı'));
    expect(out).toContain('vlm-md-mark is-ok');
    expect(out).not.toContain('✅');
    expect(out).toContain('49 karakter yazıldı');
  });

  it('knows the failure and warning marks apart', () => {
    expect(html(withMarks('❌ no'))).toContain('is-fail');
    expect(html(withMarks('⚠️ careful'))).toContain('is-warn');
    expect(html(withMarks('⏳ running'))).toContain('is-wait');
  });

  it('drops decoration that says nothing', () => {
    const out = html(withMarks('Shipped 🚀 and tested ✨'));
    expect(out).not.toContain('🚀');
    expect(out).not.toContain('✨');
    expect(out).toContain('Shipped');
  });

  it('leaves an emoji it does not know exactly as written', () => {
    // Eating an unknown character out of someone's answer is worse than
    // showing it.
    expect(html(withMarks('a 🦕 walked in'))).toContain('🦕');
  });

  it('leaves plain text alone, object-identical', () => {
    const text = 'no marks here';
    expect(html(withMarks(text))).toBe('<div>no marks here</div>');
  });

  it('reaches inside a bold run', () => {
    const out = html(withMarks(<strong>done ✅</strong>));
    expect(out).toContain('vlm-md-mark');
    expect(out).toContain('<strong>');
  });

  it('leaves code content literal', () => {
    // An emoji inside inline code was written as data.
    const out = html(withMarks(<code>print("✅")</code>));
    expect(out).toContain('✅');
    expect(out).not.toContain('vlm-md-mark');
  });
});
