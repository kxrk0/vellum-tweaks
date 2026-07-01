import { describe, it, expect } from 'vitest';
import { listRecentChatsTool } from './context-tools';
import type { ToolContext } from './types';

function makeCtx(count: number): ToolContext {
  const chats = Array.from({ length: count }, (_, i) => ({
    id: `c${i}`,
    title: `Chat ${i}`,
    updated: 1000 + i, // ascending → higher i is newer
    messageCount: i,
    archived: false,
    workspaceId: 'ws',
  }));
  return {
    chatPersistence: {
      listAllChats: () => chats,
      getChat: () => null,
    },
    // no currentChatId → falls back to listAllChats
  } as unknown as ToolContext;
}

function countHits(content: string): number {
  return Number(/Recent chats \((\d+)\)/.exec(content)?.[1] ?? '0');
}

describe('list_recent_chats — limit clamping', () => {
  it('returns the requested number of newest chats', async () => {
    const result = await listRecentChatsTool.execute({ limit: 3 }, makeCtx(6));
    expect(countHits(String(result.content))).toBe(3);
    // Newest first: c5 (updated 1005) leads.
    expect(result.content).toContain('1. Chat 5');
  });

  it('clamps a negative limit to 1 instead of slicing off the tail (the regression)', async () => {
    const result = await listRecentChatsTool.execute({ limit: -5 }, makeCtx(6));
    // Old `Math.min(-5 || 20, 100)` = -5 → slice(0,-5) returned 1 chat but by
    // dropping the 5 OLDEST — order/semantics were accidental. Now: a clean 1.
    expect(countHits(String(result.content))).toBe(1);
    expect(result.content).toContain('1. Chat 5');
  });

  it('caps an oversized limit at the available chats (≤100)', async () => {
    const result = await listRecentChatsTool.execute({ limit: 999 }, makeCtx(6));
    expect(countHits(String(result.content))).toBe(6);
  });

  it('defaults to 20 when no limit is given', async () => {
    const result = await listRecentChatsTool.execute({}, makeCtx(25));
    expect(countHits(String(result.content))).toBe(20);
  });
});
