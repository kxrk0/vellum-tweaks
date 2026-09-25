import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import { ChatInput } from './ChatInput';
import { useChat } from '@/stores/chat';

/**
 * Enter and the send button are one action.
 *
 * The button skipped the slash resolution Enter did, so `/review a` typed and
 * clicked went to the model as prose, and the model spent half a minute
 * looking for a skill called `review` (user screenshot 2026-09-25).
 */

const sendMessage = vi.fn();

/**
 * Every `window.api.*` the composer touches on mount, answered by one stub:
 * a call returns something that is at once an unsubscribe function and a
 * promise of an empty list, which is what the subscriptions and the list
 * reads each expect. `chat.sendMessage` is the one this test watches.
 */
function apiStub(): unknown {
  const answer = (): unknown => {
    const r = (() => {}) as unknown as Record<string, unknown>;
    const settled = Promise.resolve([]);
    r['then'] = settled.then.bind(settled);
    r['catch'] = settled.catch.bind(settled);
    r['finally'] = settled.finally.bind(settled);
    return r;
  };
  const node = (path: string[]): unknown =>
    new Proxy(() => {}, {
      get: (_t, key) => {
        if (typeof key === 'symbol') return undefined;
        if (path.join('.') === 'chat' && key === 'sendMessage') return sendMessage;
        return node([...path, key]);
      },
      apply: () => answer(),
    });
  return node([]);
}

beforeEach(() => {
  cleanup();
  sendMessage.mockReset().mockResolvedValue(undefined);
  (window as unknown as { api: unknown }).api = apiStub();
  act(() => {
    useChat.setState({
      turns: [],
      busy: false,
      draft: '',
      version: '9.9.9',
      provider: 'anthropic',
      configuredProviders: ['anthropic'],
    } as never);
  });
});

function typeAndClickSend(text: string): void {
  const box = screen.getByRole('textbox');
  fireEvent.change(box, { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
}

describe('the send button', () => {
  it('runs a slash command the way Enter does', () => {
    render(<ChatInput />);
    typeAndClickSend('/review main');
    expect(sendMessage).toHaveBeenCalledTimes(1);
    // The brief, not the typed text: the command ran.
    expect(sendMessage.mock.calls[0]![0]).toContain('git diff main...HEAD');
  });

  it('does not send an unknown command to the model', () => {
    render(<ChatInput />);
    typeAndClickSend('/definitely-not-a-command a');
    expect(sendMessage).not.toHaveBeenCalled();
    expect(screen.getByText('Unknown command: /definitely-not-a-command')).toBeTruthy();
  });
});
