/**
 * Mid-run steering — merge a user message that arrived WHILE the agent loop is
 * running into the conversation history, between iterations.
 *
 * The only subtlety is role alternation: Anthropic rejects two consecutive
 * user messages, and between tool iterations the last history message is
 * already a user message (the tool_result frame). So a steering input appends
 * to that existing user message instead of pushing a new one; a fresh user
 * message is only pushed when the last message is an assistant turn (e.g. the
 * loop is being extended past end_turn with queued input).
 */

import type { ContentBlock, Message } from '../providers/types';

export function appendSteeringInput(history: Message[], text: string): void {
  const last = history[history.length - 1];
  if (!last || last.role !== 'user') {
    history.push({ role: 'user', content: [{ type: 'text', text }] });
    return;
  }
  if (typeof last.content === 'string') {
    last.content = [{ type: 'text', text: last.content }, { type: 'text', text }];
    return;
  }
  (last.content as ContentBlock[]).push({ type: 'text', text });
}
