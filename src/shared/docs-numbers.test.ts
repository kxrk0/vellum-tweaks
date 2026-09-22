import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * The guide's countable claims, recounted.
 *
 * CLAUDE.md is read into the system prompt every turn, and it reasons from
 * numbers: how many slash commands there are, how many IPC namespaces, how
 * many handler groups register after the window opens. Those numbers were
 * written once and never rechecked, and by 2026-09-19 six of them were
 * wrong — `~85 slash commands` against 113, `64 namespaces` against 70,
 * `47 of the 57` handler groups against 57 of 57, "twenty-four modules" in
 * the brain against 13 (the other eleven files are its tests), nineteen
 * dialogs against 24, and 57 `ipc/*.ts` files against 60.
 *
 * Only SETS are gated here, not line counts. A set changes when someone
 * adds a command or a namespace — deliberately, rarely, and with a diff
 * that should carry the doc with it. Line counts change on every edit, so
 * the guide states them as evidence with a date rather than as spec, and a
 * gate on them would fail on work that is not wrong.
 *
 * The tolerance is ZERO for the same reason `KNOWN_DOORLESS` is an exact
 * list: an approximate guard drifts until it guards nothing.
 */

const ROOT = path.resolve(__dirname, '..', '..');
const read = (rel: string): string =>
  fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const DOC = read('CLAUDE.md');
/** Loaded into the same system prompt, on the same terms, and checked on
 *  the same terms. */
const SHORT = read('AGENTS.md');

/** The number the guide states for `label`, read out of its own sentence. */
function claimed(pattern: RegExp): number {
  const m = pattern.exec(DOC);
  expect(m, `the guide no longer states this number: ${pattern}`).toBeTruthy();
  return Number.parseInt(m![1]!.replace(/[,\s]/g, ''), 10);
}

describe('the numbers the guide reasons from', () => {
  it('counts the slash commands the registry actually holds', () => {
    // The registry IS the surface: `/help` is built from it, so a reader
    // told there are 85 of something they can see 113 of has been given a
    // wrong shape for the whole feature.
    const src = read('src/renderer/src/lib/slash-commands.ts');
    const array = src.slice(src.indexOf('export const slashCommands: SlashCommand[] = ['));
    const registered = [...array.matchAll(/^ {2}\w+Command,$/gm)].length;
    expect(registered).toBeGreaterThan(50);
    expect(claimed(/registry of (\d+) slash commands/)).toBe(registered);
  });

  it('counts the IPC namespaces', () => {
    const channels = read('src/shared/ipc-channels.ts');
    const namespaces = [...channels.matchAll(/^ {2}[A-Za-z0-9_]+: \{$/gm)].length;
    expect(namespaces).toBeGreaterThan(50);
    expect(claimed(/the `IPC` constant: (\d+)/)).toBe(namespaces);
  });

  it('counts the ipc handler files', () => {
    const files = fs
      .readdirSync(path.join(ROOT, 'src/main/ipc'))
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts')).length;
    expect(claimed(/(\d+) files mirror the/)).toBe(files);
  });

  /**
   * The boot race's own premise. The guide said 47 of 57 register after the
   * window opens; every one of them does, which makes `invoke-retry` more
   * load-bearing than the paragraph claimed, not less.
   */
  it('counts the handler groups that register after the window opens', () => {
    const main = read('src/main/index.ts');
    const lines = main.split('\n');
    const call = lines.findIndex((l) => /^\s*(await\s+)?createWindow\(\);/.test(l));
    expect(call, 'no createWindow() call in main/index.ts').toBeGreaterThan(-1);
    const groups = lines
      .map((l, i) => ({ l, i }))
      .filter(({ l }) => /register\w*Handlers\(/.test(l));
    const after = groups.filter(({ i }) => i > call).length;
    expect(groups.length).toBeGreaterThan(30);
    expect(claimed(/\*\*(\d+) of the \d+ `register\*Handlers`/)).toBe(after);
    expect(claimed(/\*\*\d+ of the (\d+) `register\*Handlers`/)).toBe(groups.length);
  });

  it('counts the brain modules, which are not its test files', () => {
    const files = fs.readdirSync(path.join(ROOT, 'src/main/brain'));
    const modules = files.filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts')).length;
    expect(claimed(/(\d+) modules under\s*\n?`?src\/main\/brain/)).toBe(modules);
  });

  it('counts the panels that promise assistive technology a modal', () => {
    // `aria-modal` is a promise that the rest of the page is inert, and
    // `DialogFocusGuard` is what keeps it. The number is how much it covers.
    const walk = (dir: string, out: string[] = []): string[] => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p, out);
        else if (/\.tsx$/.test(p) && !/\.test\.tsx$/.test(p)) out.push(p);
      }
      return out;
    };
    const dialogs = walk(path.join(ROOT, 'src/renderer/src'))
      .map((f) => fs.readFileSync(f, 'utf8'))
      .join('\n')
      .match(/role="dialog"/g)?.length ?? 0;
    expect(dialogs).toBeGreaterThan(10);
    expect(claimed(/(\d+) panels carry `role="dialog"`/)).toBe(dialogs);
  });

  /**
   * The count that cost a tick.
   *
   * Both guides said `ModeId` is "mirrored in three places". There are
   * FOUR declarations, and the fourth — `src/cli/types.ts` — is not a
   * mirror at all: it is a deliberate NARROWING to the two modes the CLI
   * can run, because `design` needs the browser tools that host strips. It
   * spent a long time declaring `plan`, `agent-yolo` and `multitask`
   * instead, none of which exist, and `getMode` answers an unknown id with
   * the default — so `/plan` reported plan and ran the agent in agent mode.
   *
   * A guide that says three sends the next reader to update three.
   */
  it('counts the ModeId declarations, in both guides', () => {
    const walk = (dir: string, out: string[] = []): string[] => {
      for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
        const rel = dir + '/' + e.name;
        if (e.isDirectory()) walk(rel, out);
        else if (/\.tsx?$/.test(rel) && !/\.test\.tsx?$/.test(rel)) out.push(rel);
      }
      return out;
    };
    const declarations = walk('src').filter((f) =>
      /^export type ModeId =/m.test(read(f))
    );
    expect(declarations.length).toBeGreaterThan(2);

    for (const [name, doc] of [['CLAUDE.md', DOC], ['AGENTS.md', SHORT]] as const) {
      const m = /`?ModeId`? is (?:hand-)?mirrored in (\w+) places/.exec(doc);
      expect(m, `${name} no longer states how many ModeId declarations there are`).toBeTruthy();
      const words: Record<string, number> = { two: 2, three: 3, four: 4, five: 5 };
      const claim = words[m![1]!.toLowerCase()] ?? Number.parseInt(m![1]!, 10);
      expect(
        claim,
        `${name} says ${m![1]!} but there are ${declarations.length}: ${declarations.join(', ')}`
      ).toBe(declarations.length);
    }
  });

  it('counts the locales', () => {
    const locales = fs
      .readdirSync(path.join(ROOT, 'src/renderer/src/i18n'))
      .filter((f) => f.endsWith('.ts') && !f.includes('test') && f !== 'index.ts').length;
    expect(claimed(/across the (\d+) locales/)).toBe(locales);
  });
});

/**
 * Bullets, table rows, headings and paragraphs, each with its wrapped
 * continuation lines — an indented sub-bullet is a unit of its own.
 */
function guideUnits(doc: string): string[] {
  return doc
    .replace(/\r\n/g, '\n')
    .split(/\n(?=\s*- |\||#|\s*\n)/)
    .map((u) => u.trim())
    .filter(Boolean);
}

/**
 * The guide's size, because it is paid for on every request.
 *
 * CLAUDE.md is read into this app's system prompt AND into Claude Code's,
 * which warns past 150k characters. It reached 321 KB, was cut, and grew back
 * to 231.8k the SAME DAY: every fix appended its story — what broke, what was
 * measured, how many mutants died — to the bullet it touched. Both ceilings
 * exist to send that story where it belongs, the commit message and
 * `docs/engineering-log.md`, and leave here only the rule.
 *
 * The total carries ~10% headroom over the 90k it was rewritten to, the rule
 * `check-bundle-size.mjs` states. The per-unit ceiling is the longest real map
 * entry (the `hub/` bullet, a list of components) plus a little: a unit past
 * it is a story, not a map.
 */
const GUIDE_MAX_CHARS = 100_000;
const GUIDE_MAX_UNIT_CHARS = 1_100;

describe('the guide stays a map, not a history', () => {
  it('splits into units the way the ceiling means', () => {
    // Asked directly: a splitter that returned the whole file as one unit
    // would fail loudly, but one that split on every line would pass the
    // per-unit ceiling on anything.
    const units = guideUnits('# H\n\n- a\n  wrapped\n  - sub\n| x | y |\n\npara\nline');
    expect(units).toEqual(['# H', '- a\n  wrapped', '- sub', '| x | y |', 'para\nline']);
    expect(guideUnits(DOC).length).toBeGreaterThan(200);
  });

  it(`is at most ${GUIDE_MAX_CHARS} characters`, () => {
    expect(
      [...DOC].length,
      'CLAUDE.md grew past its ceiling — move the history to docs/engineering-log.md'
    ).toBeLessThanOrEqual(GUIDE_MAX_CHARS);
  });

  it(`has no unit longer than ${GUIDE_MAX_UNIT_CHARS} characters`, () => {
    const long = guideUnits(DOC)
      .filter((u) => [...u].length > GUIDE_MAX_UNIT_CHARS)
      .map((u) => `${[...u].length}: ${u.slice(0, 80).replace(/\n/g, ' ')}`);
    expect(
      long,
      `state the rule here and move the story to docs/engineering-log.md:\n${long.join('\n')}`
    ).toEqual([]);
  });
});
