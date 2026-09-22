import { describe, it, expect } from 'vitest';
import { estimateContentBlockTokens, tokenizerFor } from './tokenize';
import * as nodePath from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

/** The anchor the bin shim sets, so a child process can resolve the
 *  package the way the CLI does. */
const RESOURCES = nodePath.join(__dirname, '..', '..', '..', 'resources');

const len = (s: string): number => s.length;

describe('estimateContentBlockTokens', () => {
  it('counts an image block instead of returning undefined', () => {
    // Unhandled, it returned undefined, and `sum + undefined` is NaN — which
    // travelled all the way to the composer's context pill as "NaN%".
    const n = estimateContentBlockTokens(
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
      len
    );
    expect(Number.isFinite(n)).toBe(true);
    expect(n).toBeGreaterThan(0);
  });

  it('gives every canonical block a finite count', () => {
    // The property that matters: one unhandled member poisons the whole sum,
    // so the estimator has to answer for all of them.
    const blocks = [
      { type: 'text' as const, text: 'hello' },
      { type: 'thinking' as const, text: 'pondering' },
      { type: 'tool_use' as const, id: '1', name: 'read_file', input: { path: 'a.ts' } },
      { type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/png', data: 'AA' } },
      { type: 'tool_result' as const, tool_use_id: '1', content: 'ok' },
      {
        type: 'tool_result' as const,
        tool_use_id: '2',
        content: [
          { type: 'text' as const, text: 'looked' },
          { type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/png', data: 'AA' } },
        ],
      },
    ];
    const total = blocks.reduce((sum, b) => sum + estimateContentBlockTokens(b, len), 0);
    expect(Number.isFinite(total)).toBe(true);
  });
});

/**
 * The tokenizer that was never loaded in a terminal.
 *
 * `getGptEncode` reaches `gpt-tokenizer` through a bare `require`, guarded so
 * "a missing/broken package degrades to the char-based fallback without
 * crashing". `src/main` is built two ways: electron-vite emits CJS for the
 * desktop, where `require` is a module global, and the CLI loads the same file
 * as ESM — from source under type-stripping — where it is a ReferenceError.
 * The guard caught it and every CLI run from a checkout counted tokens at
 * char÷4. Exactly the `__dirname` fault `core/module-dir.ts` exists for.
 *
 * Silent, and not small. Measured 2026-09-22:
 *
 *   prose   900 chars   201 real   225 char÷4    +12%
 *   code    800 chars   380 real   200 char÷4    -47%
 *   json    660 chars   380 real   165 char÷4    -57%
 *
 * English prose is where char÷4 comes from, so `vellum doctor` read the
 * instruction cascade only 1% low (53,123 against a true 53,685). Tool results
 * are code and JSON and they are 61% of this harness's input: the compactor
 * fires at 75% of the window on a number that can be half the truth, so it
 * fires when the window is already full, which is the provider refusing the
 * request rather than a compaction.
 *
 * The bundled CLI was never affected — esbuild's banner defines `require` via
 * `createRequire` — which is why the two disagreed and the bundle was right.
 */
describe('the tokenizer under every way this file is loaded', () => {
  // Real: 380. char÷4: 200. Code, because that is what a tool result is.
  const CODE = 'const x = {alpha: 1, beta: 2, gamma: 3};'.repeat(20);

  /**
   * The module loaded as real ESM, the way the CLI loads it.
   *
   * vitest runs with `require` defined, so the case above passes for the
   * wrong reason \u2014 the rule `module-dir.test.ts` states. The stub's resolve
   * hook comes first because it is what makes an extensionless specifier find
   * its `.ts`; without it the probe cannot load the module at all, and a probe
   * that cannot load it proves nothing.
   */
  const underEsm = (resources: string | null): string => {
    const probe = [
      `const stub = await import(${JSON.stringify(
        pathToFileURL(nodePath.resolve(__dirname, '..', '..', 'cli', 'stubs', 'electron-stub.mjs'))
          .href
      )}); await stub.installElectronStub();`,
      `const m = await import(${JSON.stringify(
        pathToFileURL(nodePath.join(__dirname, 'tokenize.ts')).href
      )});`,
      `const CODE = ${JSON.stringify(CODE)};`,
      "process.stdout.write(String(m.tokenizerFor('ollama', 'x')(CODE)));",
    ].join('\n');
    const env = { ...process.env };
    if (resources) env['VELLUM_RESOURCES_DIR'] = resources;
    else delete env['VELLUM_RESOURCES_DIR'];
    return execFileSync(
      process.execPath,
      ['--experimental-transform-types', '--no-warnings', '--input-type=module', '--eval', probe],
      { encoding: 'utf8', env }
    );
  };

  it('uses the real tokenizer here, where require exists', () => {
    expect(tokenizerFor('ollama', 'gpt-oss:120b')(CODE)).toBe(380);
  });

  it('uses it under ESM too, which is how the CLI loads this file', () => {
    expect(Number(underEsm(RESOURCES)), 'char÷4 is 200; the real tokenizer is 380').toBe(380);
  });

  it('still answers rather than throwing when no anchor is set', () => {
    // The guard is the point: a broken install degrades to the char estimate,
    // it does not crash. `cjsRequire` answers null and the caller falls back.
    expect(Number(underEsm(null))).toBeGreaterThan(0);
  });
});
