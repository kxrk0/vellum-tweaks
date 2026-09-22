import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * Half of a median agent turn is the system prompt plus tool definitions
 * (~6,600 of 13,600 tokens), and that prefix is kept byte-stable on purpose so
 * a provider can cache it. `prefix-stability.test.ts` holds the SHAPE of that
 * promise — no per-turn signal may be BUILT into the system prompt — but
 * nothing recorded whether it actually stayed identical across a live session.
 * Those are different questions with different answers: a watcher re-reading
 * CLAUDE.md, a skills list that reordered, a taste.md that changed all move the
 * prefix, and the only symptom is a bill nobody can account for.
 *
 * So the question I wanted to ask of the real audit log two days ago — "how
 * many distinct prefixes did this chat send" — was unanswerable, while the
 * field named `promptSha256` sat there looking like it held the answer. It held
 * the last USER message.
 */
const read = (p: string): string => fs.readFileSync(path.resolve(__dirname, '..', '..', p), 'utf8');

describe('the audit record can answer what it is for', () => {
  it('records the prefix hash on every request the agent logs', () => {
    const agent = read('main/agent/agent.ts');
    // One hash per turn, carried by every record the agent writes.
    expect(agent).toContain('const systemSha256 = LLMAuditLog.hashPrompt(system);');
    // Counting the uses asked for TWO until 2026-09-22, which was the number
    // of call sites and not the property: the sites collapsed into one
    // `recordAudit`, the count fell to one, and a gate reading the right thing
    // went red on correct code. The question is whether a record can be
    // written WITHOUT the hash, so it is asked of each record.
    const writes = agent.split('.record({').slice(1);
    expect(writes.length).toBeGreaterThan(0);
    for (const w of writes) {
      const body = w.slice(0, w.indexOf('});'));
      expect(body, 'every audit record must carry the prefix hash').toMatch(
        /^\s*systemSha256,$/m
      );
    }
  });

  it('no longer calls the user message the prompt', () => {
    const types = read('shared/types.ts');
    expect(types).toContain('userMessageSha256: string;');
    // The old name may survive only in the migration that reads it back.
    const agent = read('main/agent/agent.ts');
    expect(agent).not.toContain('promptSha256');
  });

  it('carries the history across the rename instead of dropping it', () => {
    // A log that forgets on upgrade is not evidence.
    const log = read('main/privacy/llm-audit-log.ts');
    expect(log).toContain('function migrate(');
    expect(log).toContain('r.promptSha256');
    expect(log).toContain('migrate(JSON.parse(l)');
  });

  it('exports both hashes, so the file on disk is the whole record', () => {
    const log = read('main/privacy/llm-audit-log.ts');
    expect(log).toContain("'userMessageSha256', 'systemSha256'");
    expect(log).toContain('r.systemSha256 ??');
  });
});

/**
 * A number recorded and shown nowhere is the defect this codebase keeps
 * finding in itself, so the count reaches both surfaces that already carry the
 * cache rate — and sits beside it, because it is the rate's explanation.
 */
describe('the prefix count reaches a reader', () => {
  it('the aggregator counts distinct prefixes in the window', () => {
    const agg = read('main/pulse/aggregator.ts');
    expect(agg).toContain('const prefixes = new Set(');
    expect(agg).toContain('distinctPrefixes:');
  });

  it('null means "no record carried one", not "one prefix"', () => {
    // Records written before the field existed must not read as a clean run.
    const agg = read('main/pulse/aggregator.ts');
    expect(agg).toContain('prefixes.size > 0 ? prefixes.size : null');
  });

  /**
   * This asked for two surfaces until 2026-09-19, and one of them reached
   * nobody. `AuditCard.tsx` was part of the renderer's Pulse dashboard —
   * nine cards and a store that nothing imported, so the store's `init()`
   * never ran and the cards never rendered. The test proved the file
   * contained the string; it could not prove a reader saw it, which is the
   * exact defect the block above says it exists to prevent. The island is
   * gone and the assertion moved to the surface that does reach a reader.
   */
  it('/pulse shows it', () => {
    expect(read('renderer/src/lib/slash-commands.ts')).toContain('distinctPrefixes');
  });

  it('it is beside the cache rate, which is the only place it means anything', () => {
    const slash = read('renderer/src/lib/slash-commands.ts');
    const cacheAt = slash.indexOf('promptCacheRate');
    const prefixAt = slash.indexOf('distinctPrefixes');
    expect(cacheAt).toBeGreaterThan(-1);
    expect(prefixAt).toBeGreaterThan(cacheAt);
    // The same line of the dump, not a separate bullet further down.
    expect(slash.slice(cacheAt, prefixAt)).not.toContain('\n');
  });
});
