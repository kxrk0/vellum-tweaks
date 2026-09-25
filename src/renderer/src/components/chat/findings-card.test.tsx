import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import ReactMarkdown from 'react-markdown';
import { ANSWER_MARKDOWN, REMARK_PLUGINS } from '../message/markdown-config';
import { useChat } from '@/stores/chat';

/**
 * A review's closing ```findings block is drawn as rows the reader acts on:
 * open the file at the line, fix one, fix every blocker and major. A pull
 * request's findings go to a worktree on its head, never this checkout.
 */

const { startPrFix, peekFile } = vi.hoisted(() => ({ startPrFix: vi.fn(), peekFile: vi.fn() }));
vi.mock('@/lib/pr-fix', () => ({ startPrFix }));
vi.mock('@/lib/file-peek', () => ({ peekFile }));

const sendMessage = vi.fn();

const answer = (meta: string) =>
  [
    'Two things stop this.',
    '',
    '```findings' + (meta ? ` ${meta}` : ''),
    '[blocker] src/export/csv.ts:6 — a payee with a comma breaks the column — quote fields that need it',
    '[minor] README.md — the example flag is spelled --sinse — correct it',
    'Also consider the encoding.',
    '```',
  ].join('\n');

function renderAnswer(meta = '') {
  return render(
    <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={ANSWER_MARKDOWN}>
      {answer(meta)}
    </ReactMarkdown>
  );
}

beforeEach(() => {
  cleanup();
  startPrFix.mockReset();
  peekFile.mockReset();
  sendMessage.mockReset().mockResolvedValue(undefined);
  (window as unknown as { api: unknown }).api = { chat: { sendMessage } };
  act(() => useChat.setState({ turns: [], busy: false } as never));
});

describe('FindingsCard', () => {
  it('draws each finding as a row, and keeps a line it could not read', () => {
    renderAnswer();
    expect(screen.getByText('2 findings')).toBeTruthy();
    expect(screen.getByText('Blocker')).toBeTruthy();
    expect(screen.getByText('a payee with a comma breaks the column')).toBeTruthy();
    expect(screen.getByText('quote fields that need it')).toBeTruthy();
    expect(screen.getByText('Also consider the encoding.')).toBeTruthy();
  });

  it('opens the file at the line the finding names', () => {
    renderAnswer();
    fireEvent.click(screen.getByText('src/export/csv.ts:6'));
    expect(peekFile).toHaveBeenCalledWith('src/export/csv.ts', 6);
  });

  it('fixes one finding, or every blocker and major, in this chat', () => {
    renderAnswer();
    fireEvent.click(screen.getAllByText('Fix')[1]!);
    expect(sendMessage.mock.calls[0]![0]).toContain('- [minor] README.md');
    expect(sendMessage.mock.calls[0]![0]).not.toContain('[blocker]');

    fireEvent.click(screen.getByText('Fix blockers and majors'));
    const serious = sendMessage.mock.calls[1]![0] as string;
    expect(serious).toContain('[blocker] src/export/csv.ts:6');
    expect(serious).not.toContain('[minor]');
  });

  it('sends a pull request\'s findings to a worktree on its head, with no per-row fix', () => {
    renderAnswer('pr=42');
    expect(screen.queryByText('Fix')).toBeNull();
    fireEvent.click(screen.getByText('Fix in a worktree'));
    expect(startPrFix).toHaveBeenCalledWith(42);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('waits while the agent is still answering', () => {
    act(() => useChat.setState({ busy: true } as never));
    renderAnswer();
    expect((screen.getByText('Fix blockers and majors') as HTMLButtonElement).disabled).toBe(true);
  });
});
