import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { MarkdownCodeBlock } from './MarkdownCodeBlock';

/**
 * The block's chrome, as the reader meets it (user screenshot 2026-09-24,
 * "şu bash çok fakir gözüküyor"): a shell block is set as a terminal whose
 * prompts are drawn and never copied, a script gets no prompt column, and a
 * prose fence reads in the reading face with no language invented for it.
 * Highlighting is left out — the plain first paint carries the same classes.
 */

vi.mock('@/lib/shiki-highlighter', () => ({
  resolveLang: () => null,
  getHighlighter: () => new Promise(() => {}),
}));

const writeText = vi.fn(() => Promise.resolve());

beforeEach(() => {
  cleanup();
  writeText.mockClear();
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
});

describe('a fenced shell block', () => {
  const README = 'npm run dev\n# or\nyarn dev';

  it('draws a prompt for each command and keeps the column empty for a comment', () => {
    const { container } = render(<MarkdownCodeBlock code={README} lang="bash" />);
    const block = container.querySelector('.vlm-md-code')!;
    expect(block.classList.contains('vlm-md-code--shell')).toBe(true);
    expect(block.getAttribute('data-prompt')).toBe('$');
    const lines = [...container.querySelectorAll('.line')].map((l) => l.classList.contains('is-bare'));
    expect(lines).toEqual([false, true, false]);
    expect(screen.getByText('Bash')).toBeTruthy();
  });

  it('copies the bytes the fence holds — no prompt in them', async () => {
    render(<MarkdownCodeBlock code={README} lang="bash" />);
    fireEvent.click(screen.getByRole('button', { name: /Copy/ }));
    expect(writeText).toHaveBeenCalledWith(README);
    await waitFor(() => expect(screen.getByRole('button', { name: /Copied/ })).toBeTruthy());
  });

  it('gives a script no prompt column at all', () => {
    const { container } = render(<MarkdownCodeBlock code={'#!/usr/bin/env bash\nnpm ci'} lang="bash" />);
    expect(container.querySelector('.vlm-md-code--shell')).toBeNull();
  });
});

describe('a prose fence', () => {
  it('reads in the reading face and names no language', () => {
    const { container } = render(<MarkdownCodeBlock code="Ship the export first." lang="text" />);
    expect(container.querySelector('.vlm-md-code-body--prose')).not.toBeNull();
    expect(container.querySelector('.vlm-md-code-lang')?.textContent).toBe('');
  });
});
