import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import { AnnotatedDiff } from './AnnotatedDiff';
import { numberHunkLines } from '@shared/hunk-split';
import { buildReviewNotesMessage, useReviewNotes } from '@/stores/review-notes';
import { sendReviewNotes } from '@/lib/pr-review';
import { useChat } from '@/stores/chat';

/**
 * Notes on diff lines, and the one review they become.
 *
 * What matters is the citation: a note on an added line is cited where that
 * line now sits, a note on a removed line where it was, and the line itself
 * travels with it — so the agent can find the place even if the numbers moved
 * before it reads the file.
 */

const hunk = ['@@ -10,3 +10,3 @@', ' const a = 1;', '-const b = old();', '+const b = load();', ' return a + b;'].join('\n');

beforeEach(() => {
  cleanup();
  act(() => useReviewNotes.getState().clearForWorkspaceChange());
});

function renderDiff() {
  render(<AnnotatedDiff scope="changes" path="src/sum.ts" lines={numberHunkLines(hunk)} />);
  return screen.getAllByRole('option');
}

describe('AnnotatedDiff', () => {
  it('writes a note on the line clicked, cited where the line now sits', () => {
    const rows = renderDiff();
    fireEvent.click(rows[2]!); // +const b = load();
    const box = screen.getByRole('textbox');
    fireEvent.change(box, { target: { value: 'Cache this, it is read twice.' } });
    fireEvent.keyDown(box, { key: 'Enter' });

    const notes = Object.values(useReviewNotes.getState().notes);
    expect(notes).toEqual([
      { scope: 'changes', path: 'src/sum.ts', line: 11, removed: false, code: '+const b = load();', text: 'Cache this, it is read twice.' },
    ]);
    expect(screen.getByText('Cache this, it is read twice.')).toBeTruthy();
  });

  it('cites a removed line where it was', () => {
    const rows = renderDiff();
    fireEvent.click(rows[1]!); // -const b = old();
    const box = screen.getByRole('textbox');
    fireEvent.change(box, { target: { value: 'Why did this go?' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(Object.values(useReviewNotes.getState().notes)[0]).toMatchObject({ line: 11, removed: true });
  });

  it('keeps nothing when Escape cancels, even as the editor loses focus', () => {
    const rows = renderDiff();
    fireEvent.click(rows[0]!);
    const box = screen.getByRole('textbox');
    fireEvent.change(box, { target: { value: 'half a thought' } });
    fireEvent.keyDown(box, { key: 'Escape' });
    fireEvent.blur(box);
    expect(useReviewNotes.getState().notes).toEqual({});
  });

  it('is reachable from the keyboard: arrows move, Enter opens the note', () => {
    renderDiff();
    const list = screen.getByRole('listbox');
    fireEvent.keyDown(list, { key: 'ArrowDown' });
    fireEvent.keyDown(list, { key: 'ArrowDown' });
    fireEvent.keyDown(list, { key: 'Enter' });
    const box = screen.getByRole('textbox');
    fireEvent.change(box, { target: { value: 'from the keyboard' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(Object.values(useReviewNotes.getState().notes)[0]).toMatchObject({ removed: true, line: 11 });
  });

  it('removes a note whose text is emptied', () => {
    const rows = renderDiff();
    fireEvent.click(rows[2]!);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'x' } });
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    fireEvent.click(screen.getByText('x'));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '   ' } });
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    expect(useReviewNotes.getState().notes).toEqual({});
  });
});

describe('the review the notes become', () => {
  it('lists them in file and line order, each with the line it is about', () => {
    const msg = buildReviewNotesMessage([
      { scope: 'changes', path: 'src/z.ts', line: 3, removed: false, code: '+z()', text: 'third' },
      { scope: 'changes', path: 'src/a.ts', line: 40, removed: true, code: '-old()', text: 'second' },
      { scope: 'changes', path: 'src/a.ts', line: 2, removed: false, code: '+a()', text: 'first' },
    ]);
    const rows = msg.split('\n').filter((l) => l.startsWith('- '));
    expect(rows).toEqual([
      '- src/a.ts:2 `a()`: first',
      '- src/a.ts:40 (removed line) `old()`: second',
      '- src/z.ts:3 `z()`: third',
    ]);
    expect(msg).toMatch(/Address each one/);
  });

  it('is sent as one message and leaves the panel empty', () => {
    const sendMessage = vi.fn().mockResolvedValue(undefined);
    (window as unknown as { api: unknown }).api = { chat: { sendMessage } };
    act(() => {
      useChat.setState({ turns: [] } as never);
      useReviewNotes.getState().setNote({ scope: 'changes', path: 'src/a.ts', line: 2, removed: false, code: '+a()', text: 'first' });
    });
    sendReviewNotes();
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage.mock.calls[0]![0]).toContain('src/a.ts:2');
    expect(useReviewNotes.getState().notes).toEqual({});
  });

  it('belongs to the folder: a project change clears it', () => {
    act(() => {
      useChat.setState({ workspaceRoot: 'C:/one' } as never);
      useReviewNotes.getState().setNote({ scope: 'changes', path: 'src/a.ts', line: 2, removed: false, code: '+a()', text: 'first' });
      useChat.getState().setWorkspaceRoot('C:/two');
    });
    expect(useReviewNotes.getState().notes).toEqual({});
  });
});
