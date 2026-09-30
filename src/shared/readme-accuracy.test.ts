import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from './strip-comments';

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
  brain: 'Marginalia',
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

/**
 * The half of the README a user FOLLOWS rather than reads.
 *
 * The prose above describes the product; this table and these numbers are
 * instructions. Getting them wrong does not mislead, it wastes an afternoon
 * — and three were wrong:
 *
 *  - `.vellum/permissions.yaml`. The store reads `permissions.json`, and
 *    CLAUDE.md records correcting that exact filename in ITSELF, where three
 *    lines had said `.yaml` for "a filename nothing in the codebase has ever
 *    read or written". A user following the README writes a file nothing
 *    opens, and nothing tells them.
 *  - "12 real coding tasks". `evals/tasks.json` holds 16.
 *  - "MCP servers (stdio/SSE)". The manager has spoken Streamable HTTP since
 *    the hosted GitHub server landed in the catalogue, and `http` is what
 *    hosted servers speak at all.
 *
 * The properties below generalise past those three: a filename in that table
 * has to be one the source actually names, the task count has to match the
 * file, and every provider the code ships has to be listed.
 */
describe('README instructions', () => {
  /** Every `.ts` under src, read once. */
  const sources = ((): string => {
    const out: string[] = [];
    (function walk(dir: string): void {
      for (const entry of readdirSync(dir)) {
        const p = join(dir, entry);
        if (statSync(p).isDirectory()) walk(p);
        // Comments out first. A gate a sentence can satisfy is not a gate,
        // and this one proved it: the mutation sweep put 
        // back in the README and the check passed, because two comments and a
        // test record that the stray CLI command which wrote that file was
        // REMOVED. The name was in the source; nothing read it.
        else if (p.endsWith('.ts') && !p.endsWith('.test.ts'))
          out.push(stripComments(readFileSync(p, 'utf-8')));
      }
    })(join(process.cwd(), 'src'));
    return out.join('\n');
  })();

  it('names workspace files the code actually reads', () => {
    const table = README.split('## Workspace config')[1]?.split('\n## ')[0] ?? '';
    const names = [...table.matchAll(/^\|\s*`([^`]+)`/gm)].map((m) => m[1]!);
    expect(names.length, 'the workspace table has no rows').toBeGreaterThan(4);
    for (const name of names) {
      if (name.includes('*')) continue; // `rules/*.md` — a directory, not a file
      expect(sources, `README tells the user to write .vellum/${name}, which nothing reads`)
        .toContain(name);
    }
  });

  it('counts the eval tasks the way the file does', () => {
    const tasks = JSON.parse(readFileSync(join(process.cwd(), 'evals', 'tasks.json'), 'utf-8')) as
      | unknown[]
      | { tasks: unknown[] };
    const total = Array.isArray(tasks) ? tasks.length : tasks.tasks.length;
    const claimed = /through (\d+) real coding tasks/.exec(README)?.[1];
    expect(claimed, 'the README stopped saying how many tasks the eval runs').toBeTruthy();
    expect(Number(claimed)).toBe(total);
  });

  it('lists every provider the app ships', () => {
    const types = readFileSync(join(process.cwd(), 'src', 'shared', 'types.ts'), 'utf-8');
    const union = /export type ProviderId =([^;]+);/.exec(types)?.[1] ?? '';
    const ids = [...union.matchAll(/'([a-z]+)'/g)].map((m) => m[1]!);
    expect(ids.length).toBeGreaterThan(5);
    const providers = README.split('## Providers')[1]?.split('\n## ')[0]?.toLowerCase() ?? '';
    for (const id of ids) {
      expect(providers, `${id} ships and the README does not mention it`).toContain(id);
    }
  });
});
