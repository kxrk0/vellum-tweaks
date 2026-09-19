import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';

/**
 * The CLI's spend readout was a method that does not exist.
 *
 * `agent-bridge.ts` builds a real `SpendManager`, loads it, and points it at
 * the audit log that `~/.vellum/cli/llm-audit.jsonl` is actually filling —
 * and then read it with `spendManager?.getStatus() ?? null`. The class has
 * `status()` and `dailySeries()`; there is no `getStatus`. So the call
 * returned undefined, `?? null` turned that into a clean-looking null, and
 * the status slash printed "(no spend data yet)" on every machine forever.
 *
 * TypeScript could not see it: the bridge reaches main through
 * `await import(urlForSrc(...))` and casts the module to a HAND-WRITTEN
 * local type, which declared `getStatus()`. That is the same drift the
 * preload↔host.ts contract gate exists for, one layer over.
 *
 * So the gate is on the SHAPE, not on the one name: every method a local
 * `*Like` type declares for a main-process class must be a method that
 * class has.
 */

const src = (rel: string): string =>
  readFileSync(path.join(__dirname, '..', '..', rel), 'utf-8').replace(/\r\n/g, '\n');

/** Method names declared on a `type X = { ... }` block in the bridge. */
function declaredMembers(bridgeSrc: string, typeName: string): string[] {
  const start = bridgeSrc.indexOf(`type ${typeName} = {`);
  if (start < 0) throw new Error(`no ${typeName} in agent-bridge.ts`);
  const open = bridgeSrc.indexOf('{', start);
  let depth = 0;
  let end = open;
  for (let i = open; i < bridgeSrc.length; i++) {
    if (bridgeSrc[i] === '{') depth++;
    else if (bridgeSrc[i] === '}' && --depth === 0) {
      end = i;
      break;
    }
  }
  const body = bridgeSrc.slice(open + 1, end).replace(/\/\/[^\n]*/g, ' ');
  // `name(...)` or `name?: (...)` — both spellings appear in these types.
  // Anchored to the top level of the body: a member that takes arguments,
  // such as `dailySeries(days: number)`, would otherwise contribute its
  // PARAMETER name as a member of its own.
  return [...body.matchAll(/^\s{0,4}(\w+)\s*\??\s*[(:]/gm)].map((m) => m[1]!);
}

/** Public method names on a main-process class. */
function classMethods(classSrc: string, className: string): string[] {
  const start = classSrc.indexOf(`export class ${className}`);
  if (start < 0) throw new Error(`no ${className}`);
  const body = classSrc.slice(start);
  return [
    ...body.matchAll(/^ {2}(?:async\s+)?(\w+)\s*(?:<[^>]*>)?\(/gm),
  ].map((m) => m[1]!);
}

describe('the CLI reads the spend manager by the names it has', () => {
  it('declares no method SpendManager does not have', () => {
    const declared = declaredMembers(src('cli/bridge/agent-bridge.ts'), 'SpendManagerLike');
    const real = classMethods(src('main/spend/spend-manager.ts'), 'SpendManager');
    expect(declared.length, 'parsed no members out of SpendManagerLike').toBeGreaterThan(0);
    const missing = declared.filter((m) => !real.includes(m));
    expect(
      missing,
      `SpendManagerLike declares ${missing.join(', ')} — SpendManager has ${real.join(', ')}`
    ).toEqual([]);
  });

  /**
   * `status()` is async. Reading it synchronously hands the caller a
   * Promise, and `spend?.usage?.today` on a Promise is undefined — the same
   * "(no spend data yet)" by a different route.
   */
  it('awaits the reading, since the manager answers with a promise', () => {
    const bridge = src('cli/bridge/agent-bridge.ts');
    const line = bridge.split('\n').find((l) => l.includes('getSpendStatus:'));
    expect(line, 'no getSpendStatus in the bridge').toBeTruthy();
    expect(line, 'getSpendStatus must reach SpendManager.status()').toMatch(/\.status\(\)/);

    const slashes = src('cli/bridge/cli-slash-commands.ts');
    for (const call of slashes.split('\n').filter((l) => l.includes('getSpendStatus()'))) {
      expect(call, 'a spend readout that is not awaited reads a Promise').toMatch(/await\s/);
    }
  });
});
