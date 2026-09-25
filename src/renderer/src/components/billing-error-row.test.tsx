import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import { AssistantMessage } from './MessageBubble';
import { ModelPicker } from './ModelPicker';
import { useChat, type AssistantTurn } from '@/stores/chat';

/**
 * The error row of a turn the account could not pay for.
 *
 * Retry sends the same request to the same empty account, so it is the one
 * action certain to fail again. The row offers the way back instead — another
 * model — and the composer's picker opens on it.
 */

const turn = (over: Partial<AssistantTurn>): AssistantTurn => ({
  id: 'a1',
  thinking: '',
  text: '',
  toolCallIds: [],
  body: [],
  streaming: false,
  error: 'DeepSeek has no credit or quota left for deepseek-flash (HTTP 402). Top up the DeepSeek account, or switch to another model.\nInsufficient Balance',
  ...over,
});

beforeEach(() => {
  cleanup();
});

describe('the error row', () => {
  it('offers a model change, not a retry, when the account is empty', () => {
    const opened = vi.fn();
    window.addEventListener('vlm:open-model-picker', opened);
    try {
      render(<AssistantMessage turn={turn({ errorKind: 'billing' })} turnIndex={1} lastUserText="hello" />);
      expect(screen.queryByText('Retry')).toBeNull();
      fireEvent.click(screen.getByText('Change model'));
      expect(opened).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('vlm:open-model-picker', opened);
    }
  });

  it('keeps Retry for every other failure', () => {
    render(<AssistantMessage turn={turn({ error: 'Groq returned a server error (HTTP 503).' })} turnIndex={1} lastUserText="hello" />);
    expect(screen.getByText('Retry')).toBeTruthy();
    expect(screen.queryByText('Change model')).toBeNull();
  });

  it('says a classified failure in the reader\'s language, the provider\'s words one click away', () => {
    render(
      <AssistantMessage
        turn={turn({ errorKind: 'billing', errorProvider: 'DeepSeek' })}
        turnIndex={1}
        lastUserText="hello"
      />
    );
    const line = screen.getByText(/DeepSeek has no credit or quota left for this model/);
    expect(line.textContent).not.toContain('Insufficient Balance');
    fireEvent.click(line);
    expect(screen.getByText(/Insufficient Balance/)).toBeTruthy();
  });

  it('sends a rejected key to the provider settings, local-only to privacy', () => {
    const tabs: string[] = [];
    const onOpen = (e: Event) => tabs.push(String((e as CustomEvent<{ tab?: string }>).detail?.tab));
    window.addEventListener('vlm:open-settings', onOpen);
    try {
      render(<AssistantMessage turn={turn({ errorKind: 'auth', errorProvider: 'Groq', error: 'Groq rejected the API key (HTTP 401).' })} turnIndex={1} lastUserText="hello" />);
      expect(screen.getByText(/Groq rejected the API key/)).toBeTruthy();
      expect(screen.queryByText('Retry')).toBeNull();
      fireEvent.click(screen.getByText('Open settings'));
      cleanup();
      render(<AssistantMessage turn={turn({ errorKind: 'local-only', error: 'Blocked by local-only mode.' })} turnIndex={1} lastUserText="hello" />);
      fireEvent.click(screen.getByText('Open settings'));
      expect(tabs).toEqual(['providers', 'privacy']);
    } finally {
      window.removeEventListener('vlm:open-settings', onOpen);
    }
  });

  it('keeps Retry for a rate limit, which a moment can fix', () => {
    render(<AssistantMessage turn={turn({ errorKind: 'rate-limit', errorProvider: 'Groq', error: 'Groq rate-limited the request (HTTP 429).' })} turnIndex={1} lastUserText="hello" />);
    expect(screen.getByText(/Groq is limiting requests right now/)).toBeTruthy();
    expect(screen.getByText('Retry')).toBeTruthy();
  });
});

describe('the model picker', () => {
  it('opens when the error row asks for it', () => {
    act(() => {
      useChat.setState({
        provider: 'deepseek',
        model: 'deepseek-flash',
        // A catalogue in hand, so mounting fetches nothing.
        modelsByProvider: { deepseek: [{ id: 'deepseek-flash', name: 'DeepSeek Flash' }] },
      } as unknown as Partial<ReturnType<typeof useChat.getState>>);
    });
    render(<ModelPicker />);
    const trigger = screen.getByRole('button', { expanded: false });
    act(() => {
      window.dispatchEvent(new CustomEvent('vlm:open-model-picker'));
    });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
  });
});
