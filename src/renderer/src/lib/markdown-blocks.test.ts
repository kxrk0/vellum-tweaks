// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { loosenMarkdownBlocks } from './markdown-blocks';

describe('loosenMarkdownBlocks', () => {
  it('opens a seam between a sentence and the list it introduces', () => {
    const out = loosenMarkdownBlocks('Here is the plan:\n- first\n- second');
    expect(out).toBe('Here is the plan:\n\n- first\n- second');
  });

  it('closes the list before the sentence that follows it', () => {
    const out = loosenMarkdownBlocks('- first\n- second\nThat is all.');
    expect(out).toBe('- first\n- second\n\nThat is all.');
  });

  it('keeps a list item body with its item', () => {
    const src = '- first\n  continued here\n- second';
    expect(loosenMarkdownBlocks(src)).toBe(src);
  });

  it('separates a heading from the prose on either side', () => {
    const out = loosenMarkdownBlocks('Intro line\n## Section\nBody line');
    expect(out).toBe('Intro line\n\n## Section\n\nBody line');
  });

  it('separates a quote from the paragraphs around it', () => {
    const out = loosenMarkdownBlocks('He wrote:\n> make it ready\nIt stalled there.');
    expect(out).toBe('He wrote:\n\n> make it ready\n\nIt stalled there.');
  });

  it('leaves fenced code exactly as written', () => {
    const src = 'Run this:\n```sh\nnpm test\n\n# a blank line inside a fence is content\n```\nDone.';
    expect(loosenMarkdownBlocks(src)).toBe(src);
  });

  it('protects an unterminated fence to the end of the text', () => {
    const src = '```ts\nconst a = 1\nsecond line\n- not a list, it is code';
    expect(loosenMarkdownBlocks(src)).toBe(src);
  });

  it('collapses a run of blank lines to one seam', () => {
    expect(loosenMarkdownBlocks('one\n\n\n\ntwo')).toBe('one\n\ntwo');
  });

  it('leaves prose that already has its seams alone', () => {
    const src = 'One paragraph.\n\nAnother paragraph.\n\n- a\n- b\n\nAfter.';
    expect(loosenMarkdownBlocks(src)).toBe(src);
  });

  it('does not split a wrapped sentence', () => {
    const src = 'a long sentence that the model\nwrapped over two lines';
    expect(loosenMarkdownBlocks(src)).toBe(src);
  });

  it('keeps table rows together and parts them from prose', () => {
    const out = loosenMarkdownBlocks('Results:\n| a | b |\n| - | - |\n| 1 | 2 |\nEnd.');
    expect(out).toBe('Results:\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\nEnd.');
  });

  it('is idempotent', () => {
    const src = 'Plan:\n1. one\n2. two\nShipped.';
    const once = loosenMarkdownBlocks(src);
    expect(loosenMarkdownBlocks(once)).toBe(once);
  });
});
