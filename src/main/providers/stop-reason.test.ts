import { describe, it, expect, vi } from 'vitest';

vi.mock('../core/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));

import { mapStopReason } from './openai-compatible';

/**
 * The wire does not agree with itself about why a stream stopped. OpenAI says
 * `length`; Gemini's compat layer passes its native SCREAMING_SNAKE through.
 * Three exact lowercase matches sent everything else to "the turn finished",
 * which is how a Gemini answer cut at the output limit arrived as a complete
 * one — mid-sentence, with the continuation ladder never firing (user
 * screenshot 2026-09-14).
 */
describe('mapStopReason', () => {
  it('reads the OpenAI spellings', () => {
    expect(mapStopReason('stop')).toBe('end_turn');
    expect(mapStopReason('tool_calls')).toBe('tool_use');
    expect(mapStopReason('length')).toBe('max_tokens');
  });

  it("reads Gemini's, case and separators included", () => {
    expect(mapStopReason('MAX_TOKENS')).toBe('max_tokens');
    expect(mapStopReason('STOP')).toBe('end_turn');
    expect(mapStopReason('max output tokens')).toBe('max_tokens');
    expect(mapStopReason('Function_Call')).toBe('tool_use');
  });

  it('treats a refusal as the end of the turn, and says so in the log', async () => {
    const { logger } = await import('../core/logger');
    expect(mapStopReason('SAFETY')).toBe('end_turn');
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('SAFETY'));
  });

  it('logs a word it has never seen rather than swallowing it', async () => {
    const { logger } = await import('../core/logger');
    expect(mapStopReason('quantum_shrug')).toBe('end_turn');
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('quantum_shrug'));
  });
});
