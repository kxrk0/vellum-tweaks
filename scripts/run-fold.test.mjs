import { describe, it, expect } from 'vitest';
import { foldRunEvents } from './run-fold.mjs';

/**
 * The eval runner's accounting, under test for the first time.
 *
 * Every number `npm run eval` prints — the token counts, the tool totals, the
 * fault rate, the answer the text checks are scored against — comes from one
 * fold over the agent's NDJSON. It lived inline inside `runAgent`, so nothing
 * could reach it: a defect in it could only be found by running a whole eval
 * against a deliberately broken harness and noticing the verdict was wrong,
 * which is exactly how `toolOutcomes` was found missing.
 *
 * Lifted verbatim into its own module so the accounting can be asked
 * questions directly.
 */

const ndjson = (...events) => events.map((e) => JSON.stringify(e)).join('\n');

const start = (id, name, input = {}) => ({ type: 'tool-execute-start', id, name, input });
const end = (id, name, over = {}) => ({ type: 'tool-execute-end', id, name, ...over });

describe('foldRunEvents', () => {
  it('keeps the error a provider answered with, so a refused run is not read as the model failing', () => {
    // Shape recorded 2026-09-22: qwen3.5 outside the account's free tier.
    // Eight runs folded to zero turns, an empty answer and no stderr.
    const r = foldRunEvents(
      ndjson(
        { type: 'turn-started' },
        { type: 'error', message: 'Ollama Cloud (qwen3.5:397b): this model is not included in your free usage' },
        { type: 'turn-end', stopReason: 'error', final: true }
      )
    );
    expect(r.modelTurns).toBe(0);
    expect(r.agentErrors).toEqual(['Ollama Cloud (qwen3.5:397b): this model is not included in your free usage']);
  });

  it('records an outcome for every settled call, success and failure alike', () => {
    const r = foldRunEvents(
      ndjson(
        start('1', 'read_file', { path: 'a.ts' }),
        end('1', 'read_file', { result: 'contents' }),
        start('2', 'run_skill', { skill: 'x' }),
        end('2', 'run_skill', { isError: true, result: 'Skills are not available in this session.' })
      )
    );
    expect(r.toolOutcomes).toEqual([
      { name: 'read_file', isError: false, text: 'contents' },
      { name: 'run_skill', isError: true, text: 'Skills are not available in this session.' },
    ]);
  });

  it('carries the error kind, because exit and refusal are different answers', () => {
    const r = foldRunEvents(
      ndjson(
        start('1', 'design_audit'),
        end('1', 'design_audit', { isError: true, errorKind: 'exit', result: 'audit.py exit 1' }),
        start('2', 'write_to_file'),
        end('2', 'write_to_file', { isError: true, errorKind: 'refusal', result: 'read it first' })
      )
    );
    expect(r.toolOutcomes.map((o) => o.errorKind)).toEqual(['exit', 'refusal']);
  });

  it('counts calls from starts, not ends — a call that never settles still happened', () => {
    const r = foldRunEvents(ndjson(start('1', 'read_file'), start('2', 'read_file')));
    expect(r.toolCalls).toBe(2);
    expect(r.toolNames).toEqual(['read_file', 'read_file']);
    expect(r.toolOutcomes).toEqual([]);
  });

  it('separates faults from the world answering', () => {
    // An `exit` is a command that ran and returned non-zero; a `refusal` is
    // the harness doing its job. Neither says the tool failed.
    const r = foldRunEvents(
      ndjson(
        start('1', 'execute_command', { command: 'npm test' }),
        end('1', 'execute_command', { isError: true, errorKind: 'exit', result: 'exit 1' }),
        start('2', 'write_to_file', { path: 'a.ts' }),
        end('2', 'write_to_file', { isError: true, errorKind: 'refusal', result: 'read it first' }),
        start('3', 'replace_in_file', { path: 'a.ts' }),
        end('3', 'replace_in_file', { isError: true, result: 'SEARCH not found' })
      )
    );
    expect(r.toolErrors).toBe(3);
    expect(r.toolFaults).toBe(1);
  });

  it('shows a fault its own input, and only a fault', () => {
    const r = foldRunEvents(
      ndjson(
        start('1', 'replace_in_file', { path: 'a.ts', diff: '<<<<<<< SEARCH' }),
        end('1', 'replace_in_file', { isError: true, result: 'SEARCH not found' }),
        start('2', 'execute_command', { command: 'npm test' }),
        end('2', 'execute_command', { isError: true, errorKind: 'exit', result: 'exit 1' })
      )
    );
    expect(r.toolFaultInputs).toHaveLength(1);
    expect(r.toolFaultInputs[0].name).toBe('replace_in_file');
    expect(r.toolFaultInputs[0].input.diff).toContain('SEARCH');
  });

  it('names the tool and the kind in every error line', () => {
    const r = foldRunEvents(
      ndjson(
        start('1', 'execute_command'),
        end('1', 'execute_command', { isError: true, errorKind: 'exit', result: 'exit 1\nmore' })
      )
    );
    expect(r.toolErrorTexts).toEqual(['execute_command [exit]: exit 1']);
  });

  it('builds the answer from what the model said to the user', () => {
    const r = foldRunEvents(
      ndjson(
        { type: 'text-delta', text: 'thinking out loud' },
        start('1', 'ask_followup_question', { question: 'which file?' }),
        start('2', 'attempt_completion', { result: 'done, two files changed' })
      )
    );
    expect(r.answer).toContain('thinking out loud');
    expect(r.answer).toContain('which file?');
    expect(r.answer).toContain('done, two files changed');
  });

  it('sums token usage across turns and counts them', () => {
    const r = foldRunEvents(
      ndjson(
        { type: 'token-usage', inputTokens: 100, outputTokens: 10, cacheReadTokens: 80 },
        { type: 'token-usage', inputTokens: 200, outputTokens: 20 }
      )
    );
    expect(r.inputTokens).toBe(300);
    expect(r.outputTokens).toBe(30);
    expect(r.cacheReadTokens).toBe(80);
    expect(r.modelTurns).toBe(2);
  });

  it('keeps the price the model declared', () => {
    const r = foldRunEvents(
      ndjson({ type: 'model-pricing', inputCostPerMTok: 3, outputCostPerMTok: 15 })
    );
    expect(r.pricing).toEqual({ inputCostPerMTok: 3, outputCostPerMTok: 15 });
  });

  it('carries no price when the model never declared one', () => {
    // Local and free-tier routes say nothing, and a made-up zero would read as
    // "this run was free" rather than "nobody said".
    expect(foldRunEvents(ndjson({ type: 'token-usage', inputTokens: 1 })).pricing).toBeNull();
  });

  it('skips a line that is not JSON instead of losing the run', () => {
    const r = foldRunEvents(
      ['not json at all', '', JSON.stringify(start('1', 'read_file')), '{"broken":'].join('\n')
    );
    expect(r.toolCalls).toBe(1);
  });

  it('is empty for an empty run rather than throwing', () => {
    const r = foldRunEvents('');
    expect(r.toolCalls).toBe(0);
    expect(r.answer).toBe('');
    expect(r.toolOutcomes).toEqual([]);
  });
});
