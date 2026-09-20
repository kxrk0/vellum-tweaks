import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The first thing anyone reads, held to the code.
 *
 * `docs-accuracy.test.ts` holds CLAUDE.md because the guide is read into the
 * system prompt every turn, so a wrong line there sends every session
 * looking for something that is not in the tree. The README has the same
 * problem facing outward: it is the landing page of the repository AND it
 * ships inside the npm package (`npm pack` puts it there), so it is what a
 * user reads before they have any way to check it.
 *
 * Three claims were wrong when this was written, and each had a different
 * cause:
 *
 *  - "semantic code index (tree-sitter + embeddings)". `index/chunker.ts`
 *    has never imported tree-sitter; it matches braces and declaration
 *    patterns with a line-window fallback. CLAUDE.md said the same thing
 *    once and was corrected on its own line; the README kept it.
 *  - "a deterministic Create Branch & Commit" in the Changes panel. That
 *    control went on 2026-09-14 by user call — committing belongs to the
 *    composer's action, not to the panel that reviews the diff — and the
 *    code says so in a comment right where it used to be.
 *  - The rail listed three tabs and Editor. `RailTab` has five.
 *
 * What a gate can hold here is the checkable part, and these are the
 * properties that generalise: a slash command it names either exists or it
 * does not; a rail tab is a union the code owns; and the product is not an
 * IDE, which is the same rule the installer words are held to. Claims that
 * were true once and are not now go in the retired list with their reason,
 * the way `brand.test.ts` keeps a retired domain from coming back.
 */

const README = readFileSync(join(process.cwd(), 'README.md'), 'utf-8');

const slashRegistry = readFileSync(
  join(process.cwd(), 'src', 'renderer', 'src', 'lib', 'slash-commands.ts'),
  'utf-8'
);

const layout = readFileSync(
  join(process.cwd(), 'src', 'renderer', 'src', 'stores', 'layout.ts'),
  'utf-8'
);

/** What the rail calls each tab on screen, keyed by the union member. */
const TAB_LABEL: Record<string, string> = {
  git: 'Changes',
  preview: 'Browser',
  terminal: 'Terminal',
  editor: 'Editor',
  artifacts: 'Artifacts',
};

describe('README claims', () => {
  it('names only slash commands that exist', () => {
    const named = [...README.matchAll(/`\/([a-z][a-z0-9-]*)`/g)].map((m) => m[1]!);
    expect(named.length, 'the README names no slash command at all').toBeGreaterThan(0);
    for (const id of new Set(named)) {
      expect(slashRegistry, `README names /${id}, which is in no registry`).toContain(`id: '${id}'`);
    }
  });

  it('lists every rail tab the code has', () => {
    const union = /export type RailTab =([^;]+);/.exec(layout)?.[1] ?? '';
    const tabs = [...union.matchAll(/'([a-z]+)'/g)].map((m) => m[1]!);
    expect(tabs.length).toBeGreaterThan(3);
    for (const tab of tabs) {
      const label = TAB_LABEL[tab];
      expect(label, `RailTab '${tab}' has no label in this test`).toBeTruthy();
      expect(README, `the rail has a ${label} tab the README does not mention`).toContain(label!);
    }
  });

  it('does not describe the product as an IDE', () => {
    // The same rule the installer's words are held to: the identity is
    // chat-first, and the editor window was cancelled for being an IDE
    // surface. One mechanism, two files.
    expect(README).not.toMatch(/\bIDE\b/);
  });

  it('makes no claim that was retired', () => {
    // Each of these was true once, or was believed to be. The reason lives
    // beside the string so the next reader does not have to rediscover it.
    const retired: Array<[string, string]> = [
      ['tree-sitter', 'index/chunker.ts has never imported it — braces and declaration patterns'],
      ['Create Branch & Commit', 'removed from the Changes panel 2026-09-14 by user call'],
      ['VSCode extension', 'standalone Electron app, no VSCode dependency'],
    ];
    for (const [claim, why] of retired) {
      expect(README, `README still claims "${claim}" — ${why}`).not.toContain(claim);
    }
  });
});
