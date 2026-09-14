import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { TurnFilesCard } from './TurnFilesCard';

/**
 * The receipt is ONE row: what changed, by how much, and the two things to do
 * about it. The file list is what that row opens — it used to be always open,
 * which made a one-sentence fact four rows tall (user call 2026-09-14).
 */

const files = [
  { path: 'src/index.html', added: 16, removed: 0 },
  { path: 'src/style.css', added: 35, removed: 0 },
  { path: 'src/script.js', added: 103, removed: 1 }
];

beforeEach(() => {
  cleanup();
  (window as unknown as { api: unknown }).api = {};
});

describe('TurnFilesCard', () => {
  it('opens closed, with the count and the totals on the row', () => {
    render(<TurnFilesCard files={files} edited />);
    expect(screen.getByText('+154')).toBeTruthy();
    expect(screen.getByText('−1')).toBeTruthy();
    // The paths are behind the fold.
    expect(screen.queryByText('style.css')).toBeNull();
  });

  it('the summary is the control — clicking it shows the files', () => {
    const { container } = render(<TurnFilesCard files={files} edited />);
    const summary = container.querySelector('.vlm-turn-card-summary') as HTMLElement;
    expect(summary.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(summary);

    expect(summary.getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelectorAll('.vlm-turn-card-file').length).toBe(3);
    expect(container.querySelector('.vlm-turn-card')!.className).toContain('is-open');
  });

  it('caps a long list and lifts the cap on demand, without closing the fold', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({
      path: `src/f${i}.ts`,
      added: 1,
      removed: 0
    }));
    const { container } = render(<TurnFilesCard files={many} edited />);
    fireEvent.click(container.querySelector('.vlm-turn-card-summary') as HTMLElement);
    expect(container.querySelectorAll('.vlm-turn-card-file').length).toBe(5);

    fireEvent.click(container.querySelector('.vlm-turn-card-more') as HTMLElement);
    expect(container.querySelectorAll('.vlm-turn-card-file').length).toBe(9);
    expect(container.querySelector('.vlm-turn-card')!.className).toContain('is-open');
  });

  it('keeps Review reachable whether the list is open or shut', () => {
    const { container } = render(<TurnFilesCard files={files} edited />);
    expect(screen.getByText('Review')).toBeTruthy();
    fireEvent.click(container.querySelector('.vlm-turn-card-summary') as HTMLElement);
    expect(screen.getByText('Review')).toBeTruthy();
  });
});
