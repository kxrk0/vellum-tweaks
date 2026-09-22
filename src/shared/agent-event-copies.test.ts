import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * `AgentEvent` is declared three times and nothing holds the three together.
 *
 * `src/main/agent/agent.ts` is what the Agent emits, `src/shared/types.ts` is
 * what the preload bridge is typed against, and
 * `src/renderer/src/lib/types.ts` is what the renderer reduces. The renderer's
 * is a genuine COPY: `lib/host.ts` imports `AgentEvent` from `./types` and
 * nothing in `src/renderer` imports the shared one, so a member added to main
 * and left out of the renderer compiles everywhere and is then dropped in
 * silence by the reducer's `default`.
 *
 * That is how `failover` and `user-injected` were lost once already, one layer
 * down — the CLI REPL's switch listed the events it ignored in a comment and
 * the comment was the whole gate. Both switches now assign `event.type` to an
 * explicit literal union in their `default`, so the COMPILER refuses a member
 * that no case matched; verified by planting an eighteenth event, which fails
 * as `src/cli/repl/App.ts(316,15)` and `chat-reducer.ts(476,13)`.
 *
 * This is the other half, and the compiler cannot reach it: narrowing in
 * `default` is relative to the union in front of it, so a renderer copy that
 * never heard about the new member narrows happily and stays green. One day
 * the three should be one declaration — `ToolErrorKind` would have to move to
 * `shared` first, since a union in `shared` cannot reach into `main` — and
 * until then this asks the only question that matters: do they carry the same
 * members.
 */

const SRC = path.resolve(__dirname, '..');

const COPIES: Array<[label: string, rel: string]> = [
  ['main', 'main/agent/agent.ts'],
  ['shared', 'shared/types.ts'],
  ['renderer', 'renderer/src/lib/types.ts'],
];

/** The discriminants of the `AgentEvent` union declared in one file. */
export function eventTypesIn(source: string): string[] {
  // Normalised HERE rather than by the caller: this repository is checked out
  // with CRLF, so a `\n\n` search finds nothing, the union never ends, and the
  // block runs to the bottom of the file collecting every `type:` literal in
  // it. The first version of this reported 70 members for a 17-member union.
  const text = source.replace(/\r\n/g, '\n');
  const at = text.indexOf('export type AgentEvent =');
  if (at === -1) return [];
  // The union ends at the first blank line after it — every member is a
  // `| { ... }` arm and no arm contains one.
  const end = text.indexOf('\n\n', at);
  const block = text.slice(at, end === -1 ? undefined : end);
  return [...block.matchAll(/type:\s*'([a-z-]+)'/g)].map((m) => m[1]!);
}

/**
 * Did we find the union, or are we about to compare three empty lists?
 *
 * A pure predicate and not an inline `length > 10`, for the reason
 * `shouldReclaim` and `needsJsdom` are: a threshold that never bites on a
 * correct tree cannot be told from one that answers `true` to everything, and
 * a mutation sweep proved exactly that — lowering it survived. Asked with
 * input of its own below, it does not.
 */
export function parsedAUnion(types: readonly string[]): boolean {
  return types.length > 10;
}

describe('parsedAUnion', () => {
  it('rejects a parse that found nothing', () => {
    expect(parsedAUnion([])).toBe(false);
  });

  it('rejects a handful, which is what a broken anchor leaves behind', () => {
    expect(parsedAUnion(['a', 'b', 'c'])).toBe(false);
  });

  it('accepts a union the size this one really is', () => {
    expect(parsedAUnion(new Array(17).fill('x'))).toBe(true);
  });
});

describe('eventTypesIn', () => {
  it('reads the arms of a union and nothing else', () => {
    const src = [
      "export type AgentEvent =",
      "  | { type: 'a' }",
      "  | { type: 'b'; text: string };",
      "",
      "export type Other = { type: 'not-an-event' };",
    ].join('\n');
    expect(eventTypesIn(src)).toEqual(['a', 'b']);
  });

  it('answers nothing for a file that declares none, rather than guessing', () => {
    expect(eventTypesIn("export type Something = { type: 'x' };")).toEqual([]);
  });
});

describe('the three AgentEvent declarations carry the same members', () => {
  const read = ([label, rel]: [string, string]): [string, string[]] => [
    label,
    eventTypesIn(fs.readFileSync(path.join(SRC, rel), 'utf8')),
  ];

  it('and each one is actually found, or this proves nothing', () => {
    for (const [label, types] of COPIES.map(read)) {
      expect(parsedAUnion(types), `no AgentEvent union parsed out of the ${label} copy`).toBe(
        true
      );
    }
  });

  it('with no member in one that is missing from another', () => {
    const [[, main], [, shared], [, renderer]] = COPIES.map(read) as [
      [string, string[]],
      [string, string[]],
      [string, string[]],
    ];
    // Sorted, because declaration order is a readability choice and only
    // membership is the contract.
    expect([...shared].sort(), 'shared drifted from main').toEqual([...main].sort());
    expect([...renderer].sort(), 'the renderer copy drifted from main').toEqual(
      [...main].sort()
    );
  });
});
