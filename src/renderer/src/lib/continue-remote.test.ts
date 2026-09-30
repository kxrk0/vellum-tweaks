// @vitest-environment node
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { slashCommands } from './slash-commands';
import { useChat } from '@/stores/chat';

/**
 * `/continue-bg --on <runner>` hands the conversation to a runner: the chat's
 * recent turns ride in the brief, `done:` lines stay the harness's, and
 * nothing is dispatched on this machine.
 */

const sendTask = vi.fn();
const dispatch = vi.fn();

async function run(rawArgs: string): Promise<void> {
  const cmd = slashCommands.find((c) => c.id === 'continue-bg')!;
  await cmd.handler({ rawArgs, clearDraft: () => {} } as unknown as Parameters<(typeof cmd)['handler']>[0]);
}

beforeEach(() => {
  sendTask.mockReset().mockResolvedValue({ id: 't1', status: 'running' });
  dispatch.mockReset().mockResolvedValue({ id: 'l1', status: 'running' });
  vi.stubGlobal('window', Object.assign(new EventTarget(), { api: { remote: { sendTask }, background: { dispatch } } }));
  useChat.setState({
    mode: 'agent',
    turns: [
      { kind: 'user', turn: { id: 'u1', text: 'The login form rejects a plus in the email.', ts: 1 } },
      { kind: 'assistant', turn: { id: 'a1', text: 'It is the regex in validate.ts.', body: [], toolCallIds: [], thinking: '', streaming: false } },
    ],
  } as never);
});

describe('/continue-bg --on', () => {
  it('sends the conversation and the instruction to the runner, not to this machine', async () => {
    await run('--on box Fix it and add a test\ndone: npm test');
    expect(dispatch).not.toHaveBeenCalled();
    expect(sendTask).toHaveBeenCalledTimes(1);
    const [runner, req] = sendTask.mock.calls[0]!;
    expect(runner).toBe('box');
    expect(req.prompt).toMatch(/User: The login form rejects[\s\S]*Assistant: It is the regex[\s\S]*Task: Fix it and add a test$/);
    expect(req.acceptance).toEqual(['npm test']);
  });

  it('continues here without --on', async () => {
    await run('Fix it');
    expect(sendTask).not.toHaveBeenCalled();
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it('starts from your uncommitted changes with --with-changes', async () => {
    await run('--with-changes Finish the parser\ndone: npm test');
    expect(sendTask).not.toHaveBeenCalled();
    const req = dispatch.mock.calls[0]![0];
    expect(req).toMatchObject({ carryChanges: true, isolate: true, acceptance: ['npm test'] });
    expect(req.prompt).toMatch(/Task: Finish the parser$/);
  });

  it('keeps design mode on this machine', async () => {
    useChat.setState({ mode: 'design' } as never);
    await run('--on box Polish the page');
    expect(sendTask).not.toHaveBeenCalled();
  });
});
