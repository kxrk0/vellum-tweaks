import { describe, it, expect } from 'vitest';
import { applyProblemsMention } from './problems-mention';

/**
 * `@problems` is offered on every `@` in the composer, and the answer it
 * produced was a lie in the one case that matters.
 *
 * `DiagnosticsBridge.collect()` broadcast a request, waited 3 s, and resolved
 * `[]` when nobody answered — and nobody ever did: `diagnostics.onRequest` had
 * no subscriber in the whole renderer. So "fix @problems" cost three seconds
 * before the first token and told the model, as fact, that a workspace with a
 * failing typecheck had zero diagnostics.
 *
 * An unanswered request, an inspection of nothing, and a genuinely clean set
 * are three different facts. The model acts on all three differently.
 */

const clean = { answered: true, markers: [], inspectedFiles: 4 };

describe('@problems says which of the three it got', () => {
  it('leaves text without the mention alone', async () => {
    const r = await applyProblemsMention('just a message', { collect: async () => clean });
    expect(r.context).toBeNull();
    expect(r.visible).toBe('just a message');
  });

  it('does not call a silent editor a clean workspace', async () => {
    const r = await applyProblemsMention('fix @problems', {
      collect: async () => ({ answered: false, markers: [], inspectedFiles: 0 }),
    });
    expect(r.context).toMatch(/could not be read|unavailable/i);
    expect(r.context).not.toMatch(/no diagnostics/i);
    expect(r.visible).toBe('fix');
  });

  it('says so when nothing was open to inspect, and names the way to find out', async () => {
    const r = await applyProblemsMention('fix @problems', {
      collect: async () => ({ answered: true, markers: [], inspectedFiles: 0 }),
    });
    expect(r.context).toMatch(/no files? (are |is )?open/i);
    expect(r.context).toMatch(/execute_command/);
  });

  it('reports a clean set against the scope it actually covered', async () => {
    const r = await applyProblemsMention('@problems', { collect: async () => clean });
    expect(r.context).toMatch(/no diagnostics/i);
    expect(r.context).toMatch(/4/);
  });

  it('lists diagnostics, errors first, and counts what it cut', async () => {
    const markers = [
      { path: 'a.ts', line: 2, col: 1, severity: 'warning', message: 'unused' },
      { path: 'b.ts', line: 9, col: 4, severity: 'error', message: 'Type X is not assignable', code: 'TS2322' },
    ];
    const r = await applyProblemsMention('@problems fix these', {
      collect: async () => ({ answered: true, markers, inspectedFiles: 2 }),
    });
    const body = r.context ?? '';
    expect(body.indexOf('ERROR')).toBeLessThan(body.indexOf('WARNING'));
    expect(body).toContain('b.ts:9:4');
    expect(body).toContain('[TS2322]');
    expect(r.visible).toBe('fix these');
  });

  it('treats a thrown collect as unavailable, not as clean', async () => {
    const r = await applyProblemsMention('@problems', {
      collect: async () => {
        throw new Error('window gone');
      },
    });
    expect(r.context).toMatch(/unavailable|could not be read/i);
    expect(r.context).not.toMatch(/no diagnostics/i);
  });
});
