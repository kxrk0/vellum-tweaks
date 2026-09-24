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
