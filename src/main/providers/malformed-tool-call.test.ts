import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { mapStopReason } from './openai-compatible';

/**
 * Found in this machine's own `userData/logs/main.log`:
 *
 *   [warn] Unmapped finish_reason "function_call_filter: MALFORMED_FUNCTION_CALL"
 *          — treated as end of turn.
 *
 * That is Gemini saying the model emitted a tool call and the PROVIDER threw it
 * away for being malformed. Mapped to `end_turn`, the harness then reported a
 * finished turn: no tool ran, no error surfaced, and the user got whatever text
 * happened to precede the call — often nothing at all.
 *
 * It is the same class as the bug the mapping's own comment describes, where
 * `length` fell to the default and a Gemini answer cut at the output limit
 * "arrived as a turn that had finished". That one was fixed; this was the
 * remaining instance.
 */
describe('mapStopReason', () => {
  it('recognises the compound reason this machine actually logged', () => {
    // Normalisation turns spaces into underscores but leaves the colon, so no
    // exact `case` would have matched it — which is why it reached the default.
    expect(mapStopReason('function_call_filter: MALFORMED_FUNCTION_CALL')).toBe(
      'malformed_tool_call'
    );
  });

  it('recognises the bare reason too', () => {
    expect(mapStopReason('MALFORMED_FUNCTION_CALL')).toBe('malformed_tool_call');
    expect(mapStopReason('malformed-function-call')).toBe('malformed_tool_call');
  });

  it('does not steal the reasons that were already right', () => {
    expect(mapStopReason('stop')).toBe('end_turn');
    expect(mapStopReason('tool_calls')).toBe('tool_use');
    expect(mapStopReason('function_call')).toBe('tool_use');
    expect(mapStopReason('length')).toBe('max_tokens');
    expect(mapStopReason('MAX_OUTPUT_TOKENS')).toBe('max_tokens');
    // A refusal is genuinely the end of the turn, just a loud one.
    expect(mapStopReason('safety')).toBe('end_turn');
  });

  it('still ends the turn for a word nobody has invented yet', () => {
    expect(mapStopReason('some_future_reason')).toBe('end_turn');
  });
});

/**
 * The loop has to do something with it. Reusing the max_tokens branch verbatim
 * would tell the model its output was "cut off at the length limit" — nothing
 * was cut off, and that is the wrong lesson, the same mistake as telling a
 * truncated diff it forgot a marker.
 */
describe('the loop answers a dropped call, in its own words', () => {
  const agent = fs.readFileSync(path.resolve(__dirname, '..', 'agent', 'agent.ts'), 'utf8');

  it('shares the bounded budget with the truncation ladder', () => {
    // Both are "the provider ended this for us", so one counter covers both and
    // a model that keeps doing it cannot loop forever.
    expect(agent).toContain(
      "(stopReason === 'max_tokens' || stopReason === 'malformed_tool_call') &&"
    );
    expect(agent).toContain('this.maxTokensContinues < MAX_TRUNCATION_CONTINUES');
  });

  it('says the call never ran and nothing changed', () => {
    // The model must not assume a half-applied edit.
    expect(agent).toMatch(/rejected by the provider as malformed and never ran/);
    expect(agent).toMatch(/Nothing changed/);
  });

  it('asks for one call with valid JSON, smaller if it was large', () => {
    expect(agent).toMatch(/ONE call with valid JSON/);
    expect(agent).toMatch(/smaller if it carried a large value/);
  });

  it('lets the user override it, like every other provider-ended turn', () => {
    const branch = agent.slice(agent.indexOf('this.pendingUserInputs.length > 0 &&'));
    expect(branch.slice(0, 400)).toContain("stopReason === 'malformed_tool_call'");
  });
});
