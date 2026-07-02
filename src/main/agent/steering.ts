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
 *
 * Input is either a plain string (text steering) or ContentBlock[] (steering
 * with attachments — text + image blocks).
 */

import type { ContentBlock, Message } from '../providers/types';

export type SteeringInput = string | ContentBlock[];

function toBlocks(input: SteeringInput): ContentBlock[] {
  return typeof input === 'string' ? [{ type: 'text', text: input }] : input;
}

/** Human-readable summary of a steering input for the timeline bubble. */
export function steeringDisplayText(input: SteeringInput): string {
  if (typeof input === 'string') return input;
  const text = input
    .filter((b): b is Extract<ContentBlock, { type: 'text' }> => b.type === 'text')
    .map((b) => b.text)
    .join(' ')
    .trim();
  // Image blocks ride through as a structural extension of ContentBlock (the
  // union doesn't name them; providers pass them through) — inspect via a
  // plain string type.
  const images = input.filter((b) => (b as { type: string }).type === 'image').length;
  if (images === 0) return text;
  const marker = images === 1 ? '[image]' : `[${images} images]`;
  return text ? `${text} ${marker}` : marker;
}

export function appendSteeringInput(history: Message[], input: SteeringInput): void {
  const blocks = toBlocks(input);
  const last = history[history.length - 1];
  if (!last || last.role !== 'user') {
    history.push({ role: 'user', content: blocks });
    return;
  }
  if (typeof last.content === 'string') {
    last.content = [{ type: 'text', text: last.content }, ...blocks];
    return;
  }
  (last.content as ContentBlock[]).push(...blocks);
}
