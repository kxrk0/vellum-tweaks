import { describe, it, expect, beforeEach, vi } from 'vitest';
import { slashCommands } from './slash-commands';
import { useChat } from '@/stores/chat';

/**
 * `/review` sends the local review brief — and a ref it refuses sends nothing.
 *
 * The ref reaches `execute_command` inside the model's own call, so the guard
 * has to hold before the brief is built; and a refusal is the user's typo,
 * which leaves their draft where it was.
 */

const sendMessage = vi.fn();
const toasts: string[] = [];
window.addEventListener('vlm:toast', (e) => {
  toasts.push(String((e as CustomEvent<{ message?: string }>).detail?.message ?? ''));
});

const cmd = () => slashCommands.find((c) => c.id === 'review')!;

async function run(rawArgs: string): Promise<{ cleared: boolean }> {
  let cleared = false;
  await cmd().handler({
    rawArgs,
    clearDraft: () => { cleared = true; },
  } as unknown as Parameters<NonNullable<(typeof slashCommands)[number]>['handler']>[0]);
  return { cleared };
}

beforeEach(() => {
  toasts.length = 0;
  sendMessage.mockReset().mockResolvedValue(undefined);
  (window as unknown as { api: unknown }).api = { chat: { sendMessage } };
  useChat.setState({ turns: [] } as never);
});

describe('/review', () => {
  it('reviews the uncommitted tree with no argument', async () => {
    const { cleared } = await run('');
    expect(cleared).toBe(true);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage.mock.calls[0]![0]).toContain('git diff HEAD');
  });

  it('reviews the branch since a ref', async () => {
    await run('main');
    expect(sendMessage.mock.calls[0]![0]).toContain('git diff main...HEAD');
  });

  it('sends nothing for a ref that is not one, and keeps the draft', async () => {
    const { cleared } = await run('main; rm -rf ~');
    expect(sendMessage).not.toHaveBeenCalled();
    expect(cleared).toBe(false);
    expect(toasts.at(-1)).toMatch(/not a git ref/);
  });
});
