import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react';
import { TerminalAskBar } from './TerminalAskBar';

/**
 * The door onto `terminalAI.suggest`, and the one rule it must not break.
 *
 * The capability shipped whole — channel, main handler, preload bridge, a typed
 * signature in host.ts — and nothing in the renderer had ever called it. The
 * risk in adding the caller is not that it fails; it is that it succeeds too
 * far: a suggestion from the CHEAP model that runs itself is a command nobody
 * read. So the command is written to the pty with no carriage return, lands on
 * the prompt line where a typed one would, and Enter stays the user's.
 */

const suggest = vi.fn();
const write = vi.fn();
const errors: string[] = [];

vi.mock('@/lib/toast', () => ({
  toast: {
    error: (m: string) => errors.push(m),
    info: () => undefined,
    success: () => undefined,
  },
}));

beforeEach(() => {
  cleanup();
  suggest.mockReset();
  write.mockReset().mockResolvedValue(undefined);
  errors.length = 0;
  (window as unknown as { api: unknown }).api = {
    terminalAI: { suggest },
    terminal: { write },
  };
});

function open(sessionId: string | null = 's1', onClose = (): void => {}) {
  render(
    <TerminalAskBar
      sessionId={sessionId}
      cwd="C:/work/repo"
      history={['npm run build']}
      onClose={onClose}
    />
  );
  return screen.getByRole('textbox');
}

async function submit(input: HTMLElement, text: string): Promise<void> {
  await act(async () => {
    fireEvent.change(input, { target: { value: text } });
    fireEvent.keyDown(input, { key: 'Enter' });
  });
}

describe('TerminalAskBar', () => {
  it('types the command onto the prompt line and never runs it', async () => {
    suggest.mockResolvedValue('git log --oneline -20');
    const input = open();
    await submit(input, 'show me the last twenty commits');

    expect(suggest).toHaveBeenCalledWith('show me the last twenty commits', {
      cwd: 'C:/work/repo',
      history: ['npm run build'],
    });
    expect(write).toHaveBeenCalledWith('s1', 'git log --oneline -20');
    // The whole safety property: no CR, no LF, so the shell does not execute it.
    const sent = write.mock.calls[0]![1] as string;
    expect(sent).not.toMatch(/[\r\n]/);
  });

  it('closes once the command is in', async () => {
    suggest.mockResolvedValue('ls -la');
    const onClose = vi.fn();
    const input = open('s1', onClose);
    await submit(input, 'list files');
    expect(onClose).toHaveBeenCalled();
  });

  it('says what is missing when no fast model answers', async () => {
    // resolveFastModel returns null with no key anywhere and the helper
    // swallows provider errors — both arrive as nothing.
    suggest.mockResolvedValue(null);
    const input = open();
    await submit(input, 'anything');
    expect(write).not.toHaveBeenCalled();
    expect(errors.join(' ')).toMatch(/API key/i);
  });

  it('does not ask when there is no shell to type into', async () => {
    const input = open(null);
    await submit(input, 'anything');
    expect(suggest).not.toHaveBeenCalled();
    expect(errors.join(' ')).toMatch(/shell/i);
  });

  it('ignores an empty request', async () => {
    const input = open();
    await submit(input, '   ');
    expect(suggest).not.toHaveBeenCalled();
  });

  it('does not type into a shell the user has already left', async () => {
    // The request outlives the bar. Unmounting is what closing it does, and a
    // late answer would otherwise appear on a prompt line nobody was looking
    // at when they asked.
    let settle: (v: string) => void = () => {};
    suggest.mockReturnValue(new Promise<string>((r) => { settle = r; }));
    const input = open();
    await act(async () => {
      fireEvent.change(input, { target: { value: 'something slow' } });
      fireEvent.keyDown(input, { key: 'Enter' });
    });
    cleanup();
    await act(async () => {
      settle('rm -rf /');
    });
    expect(write).not.toHaveBeenCalled();
  });

  it('closes on Escape without asking', () => {
    const onClose = vi.fn();
    const input = open('s1', onClose);
    act(() => {
      fireEvent.keyDown(input, { key: 'Escape' });
    });
    expect(onClose).toHaveBeenCalled();
    expect(suggest).not.toHaveBeenCalled();
  });
});
