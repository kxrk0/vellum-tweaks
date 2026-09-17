import { describe, it, expect, vi, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { PROBE_TIMEOUT_MS } from './probe';
import { AnthropicProvider } from './anthropic';
import { OpenRouterProvider } from './openrouter';

/**
 * A provider makes two calls that are not the model call — listing its models
 * and validating a key — and both run with a person waiting at a dialog.
 * Neither had a deadline. A provider that accepts the connection and then goes
 * quiet left the model picker on "Loading models…" forever, which is the exact
 * symptom `fetchAvailableModels` already guards against for an EMPTY list in
 * its own comment, while the hang went straight past it; and it left the key
 * dialog spinning with no verdict at all.
 *
 * `model-catalog.ts` in this same directory had bounded its fetch since it was
 * written. This is that rule applied to the rest of the directory, and the
 * source-shape test below is what keeps the next provider honest.
 */
describe('provider probes carry a deadline', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  function captureFetch(status = 200): () => RequestInit | undefined {
    let seen: RequestInit | undefined;
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      seen = init;
      return {
        ok: status < 400,
        status,
        json: async () => ({ data: [] }),
        text: async () => '',
      } as unknown as Response;
    }));
    return () => seen;
  }

  it('anthropic key validation sends a signal', async () => {
    const seen = captureFetch();
    await new AnthropicProvider().validateKey('sk-ant-test');
    expect(seen()?.signal, 'validateKey sent no signal').toBeDefined();
  });

  it('openrouter key validation sends a signal', async () => {
    const seen = captureFetch();
    await new OpenRouterProvider().validateKey('sk-or-test');
    expect(seen()?.signal, 'validateKey sent no signal').toBeDefined();
  });

  it('the deadline is long enough for an inference-backed validation', () => {
    // Ollama validates a key by sending a real chat completion, which is
    // legitimately slower than a GET of a model list — the number has to cover
    // the slowest probe, not the fastest.
    expect(PROBE_TIMEOUT_MS).toBeGreaterThanOrEqual(10_000);
    // And short enough that a dead endpoint gives an answer, not a spinner.
    expect(PROBE_TIMEOUT_MS).toBeLessThanOrEqual(30_000);
  });
});

/**
 * The rule, not the instances: a bare `fetch` in this directory is a probe —
 * the model calls all go through an SDK — and a probe without a deadline is
 * how this defect arrives again with the next provider.
 */
describe('no bare fetch in providers/ without a signal', () => {
  const DIR = __dirname;

  /** The window of a `fetch(` call: from the call to its closing paren. */
  function fetchCalls(src: string): string[] {
    const out: string[] = [];
    const re = /(?<![.\w])fetch\(/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) {
      let depth = 0;
      let i = m.index + m[0].length - 1;
      const start = i;
      for (; i < src.length; i++) {
        const c = src[i];
        if (c === '(') depth++;
        else if (c === ')') {
          depth--;
          if (depth === 0) break;
        }
      }
      out.push(src.slice(start, i + 1));
    }
    return out;
  }

  it('every one of them passes a signal', () => {
    const files = fs
      .readdirSync(DIR)
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
    const offenders: string[] = [];
    let checked = 0;

    for (const file of files) {
      const src = fs.readFileSync(path.join(DIR, file), 'utf8');
      for (const call of fetchCalls(src)) {
        checked++;
        if (!/\bsignal\s*:/.test(call)) {
          offenders.push(`${file}: ${call.slice(0, 60).replace(/\s+/g, ' ')}`);
        }
      }
    }

    // A guard that finds nothing to guard is not a guard.
    expect(checked, 'found no fetch calls at all — the scan is broken').toBeGreaterThan(5);
    expect(offenders, 'a provider probe with no deadline').toEqual([]);
  });
});
