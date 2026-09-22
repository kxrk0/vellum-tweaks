import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { stripComments } from '@shared/strip-comments';

/**
 * The other half of the socket board.
 *
 * `ToolContext` carried 14 fields no tool read, and they were deleted with
 * `context-fields.test.ts` to hold the line. Four of them had reached the
 * context from `AgentDeps` and did nothing else — so removing the sockets
 * left the WIRES: `diagnostics`, `backgroundManager`, `composerQueue` and
 * `gh` were declared on `AgentDeps`, passed by `ipc/chat.ts` into every Agent
 * it built, and read by nothing.
 *
 * `backgroundManager` is the one that reads as a rule rather than a leftover:
 * `taskDeps` set it to `undefined` under the comment "Prevent recursive
 * dispatch", which promises a guard. Nothing consulted the field, so the
 * guard was the comment. Recursion is actually prevented where it always was
 * — no live tool dispatches a background task.
 *
 * A dead dep costs what a dead socket costs: `AgentDeps` is what a host fills
 * to stand a session up, and a host reading this list has no way to tell a
 * capability it must provide from one nothing will ask for. Both CLI paths
 * have been audited against this list twice this week.
 */

const MAIN = path.resolve(__dirname, '..');

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (p.endsWith('.ts') && !p.endsWith('.test.ts')) out.push(p);
  }
  return out;
}

function depFields(): string[] {
  const src = stripComments(fs.readFileSync(path.join(MAIN, 'agent', 'agent.ts'), 'utf8'));
  const at = src.indexOf('export interface AgentDeps');
  expect(at).toBeGreaterThan(-1);
  const body = src.slice(at, src.indexOf('\n}', at));
  return [...body.matchAll(/^\s{2}(\w+)\??:/gm)].map((m) => m[1]!);
}

describe('every AgentDeps field has a reader', () => {
  const blob = [...walk(MAIN), ...walk(path.resolve(MAIN, '..', 'cli'))]
    .map((f) => stripComments(fs.readFileSync(f, 'utf8')))
    .join('\n');

  it('finds the interface, or it is measuring nothing', () => {
    expect(depFields().length).toBeGreaterThan(30);
  });

  it('and no dep is a wire to a socket that is gone', () => {
    // A field only ever SET is dead by the same argument as one only ever
    // declared: something has to ASK for it, or filling it is ceremony.
    const dead = depFields().filter(
      (f) => !new RegExp(`\\b(this\\.deps|deps|agentDeps|d)\\??\\.${f}\\b`).test(blob)
    );
    expect(dead).toEqual([]);
  });
});
