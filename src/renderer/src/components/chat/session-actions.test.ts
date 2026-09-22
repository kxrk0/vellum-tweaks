// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect, vi } from 'vitest';
import { deleteChatSession } from './session-actions';

describe('deleteChatSession', () => {
  it('resets the live chat when the deleted session is the active one', async () => {
    const deleteSession = vi.fn().mockResolvedValue(undefined);
    const resetChat = vi.fn();
    const removeSession = vi.fn();

    await deleteChatSession('chat-1', { isActive: true, deleteSession, resetChat, removeSession });

    expect(deleteSession).toHaveBeenCalledWith('chat-1');
    expect(resetChat).toHaveBeenCalledTimes(1);
    expect(removeSession).toHaveBeenCalledWith('chat-1');
  });

  it('leaves the live chat untouched when deleting a session that is not active', async () => {
    const deleteSession = vi.fn().mockResolvedValue(undefined);
    const resetChat = vi.fn();
    const removeSession = vi.fn();

    await deleteChatSession('chat-2', { isActive: false, deleteSession, resetChat, removeSession });

    expect(resetChat).not.toHaveBeenCalled();
    expect(removeSession).toHaveBeenCalledWith('chat-2');
  });

  it('does not reset or remove anything if the IPC delete fails', async () => {
    const deleteSession = vi.fn().mockRejectedValue(new Error('db gone'));
    const resetChat = vi.fn();
    const removeSession = vi.fn();

    await expect(
      deleteChatSession('chat-3', { isActive: true, deleteSession, resetChat, removeSession })
    ).rejects.toThrow('db gone');
    expect(resetChat).not.toHaveBeenCalled();
    expect(removeSession).not.toHaveBeenCalled();
  });
});
