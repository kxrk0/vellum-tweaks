import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, cleanup, screen, fireEvent, act } from '@testing-library/react';
import { SideAnswerDock } from './SideAnswerDock';
import { useSideQuestion } from '@/stores/side-question';
import { useChatSessions } from '@/stores/chat-sessions';
import type { SideAnswer } from '@shared/types';

/**
 * `/btw`, as the reader meets it: asked, answered above the composer, and
 * kept out of the conversation unless the reader puts it in.
 */

type Pending = { resolve: (a: SideAnswer) => void };
let pending: Pending[] = [];

beforeEach(() => {
  cleanup();
  pending = [];
  useSideQuestion.setState({ current: null });
  useChatSessions.setState({ activeChatId: 'chat-a' } as never);
  (window as unknown as { api: unknown }).api = {
    chat: {
      sideQuestion: vi.fn(
        () =>
          new Promise<SideAnswer>((resolve) => {
            pending.push({ resolve });
          })
      ),
      onAgentEvent: () => () => {},
    },
  };
});

const answered: SideAnswer = { ok: true, answer: 'It is **500** lines.', provider: 'Ollama Cloud', model: 'gpt-oss:20b' };

describe('the side answer dock', () => {
  it('shows the question while it is asked, then the answer and who gave it', async () => {
    render(<SideAnswerDock />);
    let asked!: Promise<void>;
    act(() => {
      asked = useSideQuestion.getState().ask('how long is the read window?');
    });
    expect(screen.getByText('how long is the read window?')).toBeTruthy();
    expect(screen.getByText('Reading the conversation…')).toBeTruthy();

    await act(async () => {
      pending[0]!.resolve(answered);
      await asked;
    });
    expect(screen.getByText('500')).toBeTruthy();
    expect(screen.getByText(/Answered by gpt-oss:20b on Ollama Cloud/)).toBeTruthy();
  });

  it('puts the answer in the composer only when asked to, and closes', async () => {
    const fills: string[] = [];
    window.addEventListener('vlm:fill-chat-input', (e) => fills.push((e as CustomEvent<{ text: string }>).detail.text));
    render(<SideAnswerDock />);
    await act(async () => {
      const p = useSideQuestion.getState().ask('q');
      pending[0]!.resolve(answered);
      await p;
    });
    expect(fills).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Use in message' }));
    expect(fills).toEqual(['It is **500** lines.']);
    expect(useSideQuestion.getState().current).toBeNull();
  });

  it('drops an answer that arrives after a newer question replaced it', async () => {
    render(<SideAnswerDock />);
    let first!: Promise<void>;
    act(() => {
      first = useSideQuestion.getState().ask('first');
      void useSideQuestion.getState().ask('second');
    });
    await act(async () => {
      pending[0]!.resolve({ ok: true, answer: 'answer to the first', provider: 'p', model: 'm' });
      await first;
    });
    expect(screen.queryByText('answer to the first')).toBeNull();
    expect(screen.getByText('second')).toBeTruthy();
  });

  it('says why when there is no answer', async () => {
    render(<SideAnswerDock />);
    await act(async () => {
      const p = useSideQuestion.getState().ask('q');
      pending[0]!.resolve({ ok: false, reason: 'Spend limit exceeded for daily window.' });
      await p;
    });
    expect(screen.getByText('Spend limit exceeded for daily window.')).toBeTruthy();
  });

  it("does not show one chat's aside above another chat's composer", async () => {
    render(<SideAnswerDock />);
    await act(async () => {
      const p = useSideQuestion.getState().ask('asked in chat a');
      pending[0]!.resolve(answered);
      await p;
    });
    act(() => {
      useChatSessions.setState({ activeChatId: 'chat-b' } as never);
    });
    expect(screen.queryByText('asked in chat a')).toBeNull();
  });
});
