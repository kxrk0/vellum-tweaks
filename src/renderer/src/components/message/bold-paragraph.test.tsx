import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import ReactMarkdown from 'react-markdown';
import { ANSWER_MARKDOWN, REMARK_PLUGINS } from './markdown-config';

/**
 * The REAL pipeline, not a stand-in.
 *
 * The first version of this rule was unit-tested against a fake `Strong`
 * component passed in as both the element and the expected type, which is
 * true by construction and proves nothing about what react-markdown actually
 * hands the paragraph renderer.
 */
const md = (src: string) =>
  render(
    <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={ANSWER_MARKDOWN}>
      {src}
    </ReactMarkdown>
  ).container;

describe('a paragraph that is one bold run', () => {
  it('is set as prose when it is a sentence', () => {
    const c = md('**Anlaşıldı, ikisi de kalıyor. Planı tamamlıyorum ve kapanışı yapıyorum.**');
    expect(c.querySelector('p')?.className).toContain('vlm-md-p--flat');
  });

  it('is a heading when it is a label', () => {
    const c = md('**Kurulum**');
    expect(c.querySelector('p')?.className).toContain('vlm-md-p--head');
  });

  it('is left alone when the bold is part of a sentence', () => {
    const c = md('the **setup** step matters');
    const cls = c.querySelector('p')?.className ?? '';
    expect(cls).not.toContain('--flat');
    expect(cls).not.toContain('--head');
  });

  it('is prose when the model wrapped a paragraph that ends in a link or code', () => {
    const c = md('**Test tamamlandı — araçların tamamı sırayla çalıştırıldı ve doğrulandı.**');
    expect(c.querySelector('p')?.className).toContain('vlm-md-p--flat');
  });
});

describe('the punctuation the model leaves outside the bold', () => {
  it('does not save a bold sentence from being read as prose', () => {
    const c = md('**Anlaşıldı, ikisi de kalıyor. Planı tamamlıyorum ve kapanışı yapıyorum**.');
    expect(c.querySelector('p')?.className).toContain('vlm-md-p--flat');
  });

  it('does not stop a label being a heading', () => {
    const c = md('**Kurulum**:');
    expect(c.querySelector('p')?.className).toContain('vlm-md-p--head');
  });

  it('still leaves a real sentence with a bold word alone', () => {
    const c = md('**setup** is the step that matters here');
    const cls = c.querySelector('p')?.className ?? '';
    expect(cls).not.toContain('--flat');
    expect(cls).not.toContain('--head');
  });
});

describe('a heading that is really a sentence', () => {
  it('is set as prose', () => {
    // A model reaches for `###` to mark a beat, not to open a section. The
    // full stop is the giveaway.
    const c = md('### Anlaşıldı, ikisi de kalıyor. Planı tamamlıyorum ve kapanışı yapıyorum.');
    expect(c.querySelector('h3')).toBeNull();
    expect(c.querySelector('p')?.className).toContain('vlm-md-p');
  });

  it('leaves a real heading alone, even a long one', () => {
    // The bar is higher than the bold rule's on purpose: this is a heading.
    const c = md('## Ne değişti ve neden bu şekilde yapıldı');
    expect(c.querySelector('h2')?.className).toContain('vlm-md-h2');
  });

  it('demotes a heading past sentence length whatever it ends with', () => {
    const c = md(
      '## Bu satır bir başlık olamayacak kadar uzun çünkü içinde koca bir cümle var ve devam ediyor'
    );
    expect(c.querySelector('h2')).toBeNull();
  });

  it('keeps a one-word heading', () => {
    expect(md('# Kurulum').querySelector('h1')?.className).toContain('vlm-md-h1');
  });
});
