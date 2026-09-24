import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from './strip-comments';

/**
 * A message with a picture in it is still a message.
 *
 * `ipc/chat.ts` had two sends. The text one runs everything a turn owes the
 * user: the mention chain (`@terminal`, `@git`, `@problems`, `@docs`,
 * `@codebase`), the correction-memory hook, `UserPromptSubmit` on the words
 * the user typed, the auto-fix budget reset, the long-turn notification and
 * the post-turn check. The rich one — every message with an image attached —
 * had grown its own copy of half of that and silently lacked the rest: no
 * post-turn check, no notification, no `@docs`, no budget reset, and the hook
 * was handed the harness's context envelope as if the user had typed it.
 *
 * The fix is one pipeline, so this asks the structural question: does the
 * rich handler hand its words and pictures to `dispatchUserText`, and does it
 * no longer talk to the agent itself?
 */

const root = join(__dirname, '..', '..');
const src = stripComments(readFileSync(join(root, 'src/main/ipc/chat.ts'), 'utf8'));

function between(from: string, to: string): string {
  const start = src.indexOf(from);
  expect(start, `${from} not found`).toBeGreaterThan(-1);
  const end = src.indexOf(to, start + from.length);
  expect(end, `${to} not found after ${from}`).toBeGreaterThan(start);
  return src.slice(start, end);
}

describe('the send pipeline', () => {
  const rich = between('ipcMain.handle(IPC.Chat.SendRichMessage', 'ipcMain.handle(IPC.Chat.Abort');
  const dispatch = between('async function dispatchUserText(', 'ipcMain.handle(IPC.Chat.SendMessage');

  it('sends a rich message through the one pipeline, pictures included', () => {
    expect(rich).toMatch(/dispatchUserText\([^)]*images/);
  });

  it('leaves the agent to that pipeline rather than calling it from the rich door', () => {
    expect(rich).not.toContain('.sendRichMessage(');
    expect(rich).not.toContain('ensureAgent(');
    expect(rich).not.toContain("hooks.fire('UserPromptSubmit'");
  });

  it('runs the post-turn check on every turn the pipeline sends', () => {
    expect(dispatch).toContain('.sendRichMessage(');
    expect(dispatch).toContain('.sendMessage(');
    expect(dispatch).toContain('runPostTurnCheck(');
  });
});
