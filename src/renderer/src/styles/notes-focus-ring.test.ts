// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { stripComments } from '@shared/strip-comments';

/**
 * Focus returns to an annotated diff after every saved note, so its ring is
 * seen after each one. The global `:focus-visible` halo is a box-shadow in the
 * accent — the strongest ink — and round a whole hunk it outweighs the note
 * just written. Softening only the rule's `outline` left that halo in place
 * (Electron shot 2026-09-28), so the rule has to clear the box-shadow too.
 */
const css = stripComments(readFileSync(resolve(process.cwd(), 'src/renderer/src/styles/globals.css'), 'utf8'));

function declarationsOf(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&');
  const match = new RegExp(`(?:^|[}\\s])${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  if (!match) throw new Error(`globals.css has no rule for ${selector}`);
  return match[1]!;
}

describe('the annotated diff focus ring', () => {
  it('clears the global halo, so only its tertiary outline shows', () => {
    const body = declarationsOf('.vlm-changes-diff--notes:focus-visible');
    expect(body).toMatch(/box-shadow\s*:\s*none\s*;/);
    expect(body).toMatch(/outline\s*:\s*1px solid var\(--text-tertiary\)/);
  });

  it('is up against a halo that is a box-shadow — the reason the rule clears one', () => {
    expect(declarationsOf(':focus-visible')).toMatch(/box-shadow\s*:/);
  });
});
