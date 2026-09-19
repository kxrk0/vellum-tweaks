import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The guard has to be on every door, and on the composer it has to come first.
 *
 * `ChatInput.send()` has two exits: the mid-run steering branch (`if (busy)`,
 * which queues the message) and the ordinary send below it. The image guard
 * was written into the second one only, so a screenshot attached while the
 * agent was working — or one sent through the `{queued:false}` fallback that
 * branch owns — went out unchecked. Main had no guard at all: the provider
 * quietly swapped the picture for a note and nothing on screen said so.
 *
 * Source order is the subject here because order IS the defect; a rendered
 * assertion would prove the guard runs, not that it runs first.
 */

const root = join(__dirname, '..', '..');
const read = (p: string): string => readFileSync(join(root, p), 'utf8');

describe('the composer', () => {
  const src = read('src/renderer/src/components/ChatInput.tsx');
  const send = src.slice(src.indexOf('const send = (): void => {'));

  it('consults the shared rule rather than a second copy of it', () => {
    expect(send).toContain('visionRefusal');
  });

  it('refuses before it decides which door to use', () => {
    const guard = send.indexOf('visionRefusal');
    const busy = send.indexOf('if (busy) {');
    expect(guard).toBeGreaterThan(-1);
    expect(busy).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(busy);
  });
});

describe('the send handlers', () => {
  const src = read('src/main/ipc/chat.ts');

  it('guard the rich path, which is the one that carries images', () => {
    const handler = src.slice(src.indexOf('IPC.Chat.SendRichMessage'));
    expect(handler.slice(0, handler.indexOf('IPC.Chat.Abort'))).toContain('visionRefusal');
  });

  it('guard the queue path too — a steered message carries them as well', () => {
    const handler = src.slice(src.indexOf('IPC.Chat.QueueUserMessage'));
    expect(handler.slice(0, handler.indexOf('IPC.Chat.SendRichMessage'))).toContain(
      'visionRefusal'
    );
  });
});
