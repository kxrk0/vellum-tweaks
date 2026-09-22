import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import * as path from 'node:path';

/**
 * Every hand-written `*Like` type in the CLI bridge, against the real class.
 *
 * `agent-bridge.ts` reaches the main process through
 * `await import(urlForSrc(...))` and casts each module to a LOCAL type it
 * writes by hand. TypeScript then checks calls against that hand-written
 * shape and never against the class — so a member that does not exist
 * compiles, returns undefined at runtime, and a `?? null` beside it turns
 * that into a clean-looking nothing.
 *
 * Two were wrong when this gate was written, and both had been silently
 * wrong for as long as they had existed:
 *
 *   SpendManagerLike   declared `getStatus()`. The class has `status()`.
 *                      All three spend readouts printed "(spend manager
 *                      unavailable)" and "(no spend data yet)" on a manager
 *                      that was built, loaded, and pointed at an audit log
 *                      with real rows in it.
 *
 *   DNAScannerLike     declared `get()`. The class has `scan(root)`,
 *                      `save(dna)` and `load(root)`. Measured: `get` is
 *                      undefined, and the bridge's own argument-less
 *                      `scan()` REJECTS with `The "path" argument must be
 *                      of type string. Received undefined` — into a
 *                      `.catch(() => {})`. So the CLI never scanned, never
 *                      saved, and `agent.ts`'s `load(root)` found nothing:
 *                      no DNA in the prompt, and both `/dna` readouts empty.
 *
 * This is the same drift the preload↔host.ts contract gate exists for, one
 * layer over, so the gate is the same shape: hold the mirror against the
 * thing it mirrors.
 */

const SRC = path.join(__dirname, '..', '..');

const read = (rel: string): string =>
  readFileSync(path.join(SRC, rel), 'utf-8').replace(/\r\n/g, '\n');

/** Every non-test .ts under src/main. */
function mainFiles(dir = path.join(SRC, 'main')): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...mainFiles(p));
    else if (e.name.endsWith('.ts') && !e.name.endsWith('.test.ts')) out.push(p);
  }
  return out;
}

/** Public members of `export class X`, wherever in src/main it lives. */
function classMembers(className: string): Set<string> | null {
  for (const file of mainFiles()) {
    const src = readFileSync(file, 'utf-8').replace(/\r\n/g, '\n');
    const at = src.indexOf(`export class ${className}`);
    if (at < 0) continue;
    return new Set(
      [
        ...src
          .slice(at)
          .matchAll(/^ {2}(?:async\s+|readonly\s+|private\s+|public\s+)*(\w+)\s*(?:<[^>]*>)?[(=:]/gm),
      ].map((m) => m[1]!)
    );
  }
  return null;
}

/**
 * EVERY file under `cli/bridge`, not just `agent-bridge.ts`.
 *
 * This gate's own first line says "every hand-written `*Like` type in the CLI
 * bridge" and it read one file, which was true only for as long as every
 * mirror happened to live there. `cli-lsp.ts` declares `LspHostLike` beside
 * the composition that uses it — the right place for it — and a gate scoped
 * to one filename would have let exactly the drift it exists for back in
 * through the next module split.
 */
const bridgeSources = readdirSync(path.join(SRC, 'cli', 'bridge'))
  .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
  .map((f) => read(path.join('cli', 'bridge', f)));
const bridge = bridgeSources.join('\n');

/** Member names declared at the top level of a `type X = { ... }` block. */
function declaredMembers(typeName: string): string[] {
  const start = bridge.indexOf(`type ${typeName} = {`);
  if (start < 0) throw new Error(`no ${typeName} under cli/bridge`);
  const open = bridge.indexOf('{', start);
  let depth = 0;
  let end = open;
  for (let i = open; i < bridge.length; i++) {
    if (bridge[i] === '{') depth++;
    else if (bridge[i] === '}' && --depth === 0) {
      end = i;
      break;
    }
  }
  const body = bridge.slice(open + 1, end).replace(/\/\/[^\n]*/g, ' ');
  // Anchored to the top level of the body: a member that takes arguments,
  // such as `dailySeries(days: number)`, would otherwise contribute its
  // PARAMETER name as a member of its own.
  //
  // The member depth is the BODY'S OWN, not a fixed four spaces. Every mirror used
  // to be declared inside a function, so members sat at four and parameters
  // at six; `LspHostLike` is at module level, so its members sit at two and
  // the parameters of a signature broken over several lines sit at four —
  // and the fixed rule read `filePath`, `current`, `proposed` and `timeoutMs`
  // as members of the type. A gate that reports invented members is the same
  // failure as one that misses real ones.
  const lines = body.split('\n').filter((l) => l.trim());
  const memberDepth = Math.min(...lines.map((l) => l.length - l.trimStart().length));
  const atDepth = new RegExp('^ {' + memberDepth + '}(\\w+)\\s*\\??\\s*[(:]', 'gm');
  return [...body.matchAll(atDepth)].map((m) => m[1]!);
}

const likeTypes = [...bridge.matchAll(/type (\w+)Like = \{/g)].map((m) => m[1]!);

describe('the CLI bridge mirrors main by the names main has', () => {
  it('finds the hand-written types to check', () => {
    expect(likeTypes.length, 'no *Like types found — did the bridge move?').toBeGreaterThan(5);
  });

  it('looks past agent-bridge.ts, where the mirrors used to all live', () => {
    // `LspHostLike` sits in `cli-lsp.ts`. A gate that reads one file would
    // report nothing and pass.
    expect(likeTypes, 'the sweep is still scoped to one file').toContain('LspHost');
  });

  for (const base of likeTypes) {
    it(`${base}Like declares nothing ${base} does not have`, () => {
      const real = classMembers(base);
      // `AgentLike` and friends all name a real exported class; if one ever
      // does not, that is worth saying rather than skipping.
      expect(real, `no \`export class ${base}\` anywhere in src/main`).toBeTruthy();
      const declared = declaredMembers(`${base}Like`);
      expect(declared.length, `parsed no members out of ${base}Like`).toBeGreaterThan(0);
      const missing = declared.filter((m) => !real!.has(m));
      expect(
        missing,
        `${base}Like declares ${missing.join(', ')} — ${base} has ${[...real!].join(', ')}`
      ).toEqual([]);
    });
  }
});

describe('the readouts await what answers with a promise', () => {
  /**
   * `SpendManager.status()` and `DNAScanner.load()` are both async. Reading
   * either synchronously hands the caller a Promise, and `spend?.usage` or
   * `dna?.naming` on a Promise is undefined — the same empty readout by a
   * different route, and just as silent.
   */
  const asyncReadouts = ['getSpendStatus', 'getDna'];

  for (const name of asyncReadouts) {
    it(`${name} is awaited wherever it is read`, () => {
      const slashes = read('cli/bridge/cli-slash-commands.ts');
      const calls = slashes.split('\n').filter((l) => l.includes(`${name}()`));
      expect(calls.length, `no call sites for ${name} — did the slash move?`).toBeGreaterThan(0);
      for (const call of calls) {
        expect(call, `${name} read without await reads a Promise`).toMatch(/await\s/);
      }
    });
  }
});
