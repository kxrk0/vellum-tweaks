// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { parsePlan } from './parse-plan';

describe('parsePlan', () => {
  it('splits a top-level numbered list into one step per number (the gpt-oss shape)', () => {
    const plan = [
      'Başlık: Geniş Test Planı',
      'Özet: Kapsamlı test süreci.',
      'Adımlar:',
      '1. **Test Kapsamı Analizi**',
      '   - Modülleri listele.',
      '   - Kritik yolları belirle.',
      '2. **Birim Test Stratejisi**',
      '   - Pozitif/negatif vakalar.',
      '3. **Entegrasyon**',
      '   - Kritik yolları seç.',
    ].join('\n');

    const { steps } = parsePlan(plan);
    expect(steps).toHaveLength(3);
    expect(steps.map((s) => s.number)).toEqual([1, 2, 3]);
    // Title emphasis + trailing markers stripped.
    expect(steps[0]!.title).toBe('Test Kapsamı Analizi');
    expect(steps[1]!.title).toBe('Birim Test Stratejisi');
    // Each step counts only ITS bullets, not the whole plan.
    expect(steps[0]!.actionCount).toBe(2);
    expect(steps[2]!.actionCount).toBe(1);
  });

  it('does NOT collapse a numbered plan into a single 36-action step (regression)', () => {
    const plan = Array.from({ length: 10 }, (_, i) =>
      `${i + 1}. Step ${i + 1}\n   - do a\n   - do b\n   - do c`
    ).join('\n');
    const { steps } = parsePlan(plan);
    expect(steps).toHaveLength(10);
    expect(steps.every((s) => s.actionCount === 3)).toBe(true);
  });

  it('still parses markdown-heading plans (## Step N / ### 1. Title)', () => {
    const plan = '## Step 1 — Read\n- look at files\n## Step 2 — Write\n- edit\n- verify';
    const { steps } = parsePlan(plan);
    expect(steps).toHaveLength(2);
    expect(steps[0]!.title).toBe('Read');
    expect(steps[1]!.actionCount).toBe(2);
  });

  it('treats `2)` paren-style numbering as a step too', () => {
    const plan = '1) First\n- a\n2) Second\n- b';
    const { steps } = parsePlan(plan);
    expect(steps.map((s) => s.title)).toEqual(['First', 'Second']);
  });

  it('does not start a new step on a non-sequential number inside a body', () => {
    // "1." appears mid-body; the next real step is 2. A stray "1." must NOT split.
    const plan = '1. Setup\n   - install\n   - the year was 1. great\n2. Build\n   - compile';
    const { steps } = parsePlan(plan);
    expect(steps).toHaveLength(2);
    expect(steps[0]!.title).toBe('Setup');
    expect(steps[1]!.title).toBe('Build');
  });

  it('falls back to a single synthetic step when there is no recognisable structure', () => {
    const plan = 'Just a prose plan with no headings and no list at all.';
    const { steps } = parsePlan(plan);
    expect(steps).toHaveLength(1);
    expect(steps[0]!.title).toBe('Plan');
  });

  it('extracts the title + summary spec from the preamble (Başlık/Özet)', () => {
    const plan = [
      'Başlık: Test Süreci İçin 4 Adımlı Plan',
      'Özet: Önce ortamı kurup test runner ekleyeceğiz, ardından birim ve',
      'entegrasyon testleriyle doğrulayıp CI raporlaması sağlayacağız.',
      'Adımlar:',
      '1. **Ortam** – kur',
      '2. **Test** – yaz',
    ].join('\n');
    const { title, summary, steps } = parsePlan(plan);
    expect(title).toBe('Test Süreci İçin 4 Adımlı Plan');
    expect(summary).toContain('Önce ortamı kurup');
    expect(summary).toContain('CI raporlaması'); // multi-line summary joined
    expect(steps).toHaveLength(2);
  });

  it('handles the English Title:/Summary: labels and bold markers', () => {
    const plan = '**Title:** Refactor auth\n**Summary:** Consolidate the two paths.\n\n1. Read\n- a';
    const { title, summary } = parsePlan(plan);
    expect(title).toBe('Refactor auth');
    expect(summary).toBe('Consolidate the two paths.');
  });

  it('leaves title/summary undefined when the plan has no preamble spec', () => {
    const { title, summary } = parsePlan('1. Do it\n- a\n2. Done\n- b');
    expect(title).toBeUndefined();
    expect(summary).toBeUndefined();
  });

  it('detects backtick-wrapped file paths into the files panel', () => {
    const plan = '1. Edit config\n   - update `src/main/index.ts` and `src/shared/types.ts`';
    const { files } = parsePlan(plan);
    expect(files.map((f) => f.path)).toEqual(['src/main/index.ts', 'src/shared/types.ts']);
  });
});
