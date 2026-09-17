import { describe, it, expect, beforeEach, vi } from 'vitest';
import { slashCommands } from './slash-commands';
import { useChatSessions } from '@/stores/chat-sessions';

/**
 * `/restore` leaves a way back.
 *
 * Typed with an explicit id it is a considered act, so it does not need the
 * confirm the message bubble's rewind has. What it did need is recoverability:
 * a bare restore wrote over the working tree and left nothing to return to,
 * while `/undo` and the turn card have captured a redo target before touching
 * anything since they were written.
 */

const list = vi.fn();
const capture = vi.fn();
const restore = vi.fn();
/** Toasts read off the real channel — `vlm:toast` is how every one of them
 *  travels, so nothing here has to be mocked. */
const toasts: string[] = [];
window.addEventListener('vlm:toast', (e) => {
  toasts.push(String((e as CustomEvent<{ message?: string }>).detail?.message ?? ''));
});

const cmd = (): NonNullable<(typeof slashCommands)[number]> =>
  slashCommands.find((c) => c.id === 'restore')!;

async function run(prefix: string): Promise<void> {
  await cmd().handler({
    rawArgs: prefix,
    clearDraft: () => {},
  } as unknown as Parameters<NonNullable<(typeof slashCommands)[number]>['handler']>[0]);
}

beforeEach(() => {
  toasts.length = 0;
  list.mockReset().mockResolvedValue([
    { id: 'abc12345-target', chatId: 'c1', turnIndex: 2, kind: 'checkpoint', ts: 2, fileCount: 400 },
  ]);
  capture.mockReset().mockResolvedValue({ id: 'ret98765-back', chatId: 'c1', turnIndex: 9, kind: 'turn', ts: 9, fileCount: 400 });
  restore.mockReset().mockResolvedValue({ restored: 3, deleted: 1 });
  (window as unknown as { api: unknown }).api = { snapshots: { list, capture, restore } };
  useChatSessions.setState({ activeChatId: 'c1' } as never);
});

describe('/restore', () => {
  it('captures the current tree before overwriting it', async () => {
    await run('abc12');
    expect(capture).toHaveBeenCalledWith('c1');
    expect(restore).toHaveBeenCalledWith('abc12345-target');
    // Order matters: a capture after the restore captures the wrong tree.
    expect(capture.mock.invocationCallOrder[0]!).toBeLessThan(
      restore.mock.invocationCallOrder[0]!
    );
  });

  it('names the way back, because the way back is this same command', async () => {
    await run('abc12');
    expect(toasts.at(-1)!).toMatch(/\/restore ret98765/);
  });

  it('still restores when no return point could be captured, and says so', async () => {
    // Refusing to act because the safety net could not be hung is the wrong
    // trade for a command the user typed on purpose.
    capture.mockRejectedValue(new Error('disk full'));
    await run('abc12');
    expect(restore).toHaveBeenCalled();
    expect(toasts.at(-1)!).toMatch(/no return point/i);
  });

  it('does not capture when the prefix matches nothing', async () => {
    await run('zzzz');
    expect(capture).not.toHaveBeenCalled();
    expect(restore).not.toHaveBeenCalled();
  });
});
