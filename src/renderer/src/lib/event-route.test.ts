// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isBackgroundEvent } from './event-route';
import { stripComments } from '@shared/strip-comments';

describe('whose timeline an event belongs on', () => {
  it('keeps a parked chat out of a brand-new one', () => {
    // "New chat" while the last turn still streams: nothing is active yet.
    expect(isBackgroundEvent('chat-old', null)).toBe(true);
  });

  it('keeps another chat out of the one on screen', () => {
    expect(isBackgroundEvent('chat-a', 'chat-b')).toBe(true);
  });

  it('lets the chat on screen through', () => {
    expect(isBackgroundEvent('chat-a', 'chat-a')).toBe(false);
  });

  it('lets an unstamped event through, as the legacy paths expect', () => {
    expect(isBackgroundEvent(undefined, null)).toBe(false);
    expect(isBackgroundEvent(undefined, 'chat-a')).toBe(false);
  });
});

describe('the app', () => {
  const app = stripComments(readFileSync(join(__dirname, '..', 'App.tsx'), 'utf8'));

  it('routes agent events through the rule, not a copy of it', () => {
    expect(app).toContain('isBackgroundEvent(msg.chatId');
    expect(app).not.toMatch(/activeId\s*&&\s*msg\.chatId\s*!==\s*activeId/);
  });
});
