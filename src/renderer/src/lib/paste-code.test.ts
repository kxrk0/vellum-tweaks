// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { looksLikeCode, guessFenceLang } from './paste-code';

/**
 * The paste that started it: a page of instructions, fenced because English
 * prose contains parentheses (user screenshot 2026-09-14 — a stray ``` under
 * the text in the composer).
 */
const INSTRUCTIONS = `Use the available terminal/file tools whenever appropriate. Search the codebase when you need to locate relevant code instead of blindly editing files.

After implementation, run the application and verify it. If you encounter an error or broken behavior, investigate the relevant files, make the necessary changes, and test again.

Finish only when the game is working.`;

const TS = `import { useState } from 'react';

export function Counter() {
  const [n, setN] = useState(0);
  return <button onClick={() => setN(n + 1)}>{n}</button>;
}`;

const PY = `def fibonacci(limit):
    previous, current = 0, 1
    while current < limit:
        yield current
        previous, current = current, previous + current

print(list(fibonacci(1000)))`;

const SHELL = `#!/bin/sh
set -eu
npm run typecheck
npm run build
node out/main/index.js --port 3839 --workspace "$PWD"`;

describe('what gets fenced', () => {
  it('leaves a page of instructions alone', () => {
    expect(looksLikeCode(INSTRUCTIONS)).toBe(false);
  });

  it('leaves prose with parentheses and a semicolon alone', () => {
    const prose = [
      'The runner (see scripts/run-tests.mjs) adds a hard wall clock to the suite.',
      'It samples the process tree while the run is alive; afterwards it sweeps.',
      'Four vitest runs once sat burning a core each for fourteen hours.',
    ].join('\n');
    expect(looksLikeCode(prose)).toBe(false);
  });

  it('fences TypeScript', () => {
    expect(looksLikeCode(TS)).toBe(true);
  });

  it('fences Python', () => {
    expect(looksLikeCode(PY)).toBe(true);
  });

  it('fences a shell script', () => {
    expect(looksLikeCode(SHELL)).toBe(true);
  });

  it('fences a stack trace', () => {
    const trace = `TypeError: Cannot read properties of undefined (reading 'id')
    at ToolCallCard (src/renderer/src/components/ToolCallCard.tsx:431:22)
    at renderWithHooks (node_modules/react-dom/cjs/react-dom.development.js:16305:18)
    at mountIndeterminateComponent (node_modules/react-dom/cjs/react-dom.development.js:20074:13)`;
    expect(looksLikeCode(trace)).toBe(true);
  });

  it('leaves a short paste alone whatever it is', () => {
    expect(looksLikeCode('const a = 1;\nconst b = 2;\nconst c = 3;')).toBe(false);
  });

  it('leaves a one-liner alone', () => {
    expect(looksLikeCode('x'.repeat(200))).toBe(false);
  });

  it('leaves a two-line paste alone', () => {
    expect(looksLikeCode(`const a = compute(1);\nconst b = compute(2);`.padEnd(120, ' '))).toBe(false);
  });
});

describe('the fence marker', () => {
  it('names the language when it can', () => {
    expect(guessFenceLang(TS)).toBe('ts');
    expect(guessFenceLang(`const x = <Counter n={1} />;
export default x;`)).toBe('tsx');
    expect(guessFenceLang(PY)).toBe('py');
    expect(guessFenceLang(SHELL)).toBe('sh');
  });

  it('says nothing rather than guessing wrong', () => {
    expect(guessFenceLang('a b c\nd e f\ng h i')).toBe('');
  });
});
