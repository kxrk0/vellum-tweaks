import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from '@shared/strip-comments';
import { HOOK_EVENTS } from '@shared/hook-events';

/**
 * Which declared hook events nothing fires.
 *
 * `HookEvent` is a union and `HooksTab` offers every member of it, so a member
 * with no `fire` call anywhere is an automation a user can configure and never
 * see run — with nothing on screen saying so. That was true of four of the
 * twenty-one for as long as the union existed, and each was found by reading
 * the list rather than by anything failing. All four were answered on
 * 2026-09-20, and this gate caught three of them itself by still listing
 * them as unproduced after they were wired.
 *
 * None remain. What this catches is the NEXT one: an event added to the
 * union and to the dropdown and wired nowhere.
 *
 * Comments come out of the sources first — a gate a sentence can satisfy is
 * not a gate, and several of these events are named in prose beside the code
 * that does not fire them.
 */
describe('every hook event the dropdown offers', () => {
  /** Every `.ts` under src that is not a test, comments stripped. */
  const sources = ((): string => {
    const out: string[] = [];
    (function walk(dir: string): void {
      for (const entry of readdirSync(dir)) {
        const p = join(dir, entry);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith('.ts') && !p.endsWith('.test.ts'))
          out.push(stripComments(readFileSync(p, 'utf-8')));
      }
    })(join(process.cwd(), 'src'));
    return out.join('\n');
  })();

  // The list itself, since 2026-09-22. It used to be TEXT-PARSED out of the
  // union in `types.ts`, which is what a union forces — and the moment the
  // union became `typeof HOOK_EVENTS[number]` the regex found nothing and this
  // gate reported zero events rather than failing on one. `hook-events.ts`
  // holds the value; importing it is both simpler and unbreakable by a
  // reformat.
  const events: string[] = [...HOOK_EVENTS];

  /**
   * Declared, offered, and deliberately not produced.
   *
   * Empty, as of 2026-09-20. All twenty-one events the dropdown offers now
   * have a producer; the four that did not were answered in one day, and
   * this gate caught three of them itself by still listing them afterwards.
   * A member added to the union and to the dropdown and wired nowhere goes
   * here WITH ITS REASON or the suite goes red — which is the point: the
   * original four were each found by reading the list, months late.
   */
  const KNOWN_PRODUCERLESS: Record<string, string> = {};

  it('is either produced or listed here with its reason', () => {
    expect(events.length, 'HookEvent lost its events').toBeGreaterThan(15);
    const unproduced = events.filter((e) => !sources.includes(`fire('${e}'`));
    expect(unproduced.sort()).toEqual(Object.keys(KNOWN_PRODUCERLESS).sort());
  });

  it('is offered in the dropdown, which reads the list rather than copying it', () => {
    // The other half: an event produced but never OFFERED cannot be
    // configured either. This used to compare two hand-written lists; the tab
    // now renders `HOOK_EVENTS` itself, so the only thing left to hold is
    // that it has not gone back to a copy.
    const tab = stripComments(
      readFileSync(
        join(process.cwd(), 'src', 'renderer', 'src', 'components', 'settings', 'HooksTab.tsx'),
        'utf-8'
      )
    );
    expect(tab).toMatch(/HOOK_EVENTS/);
    expect(tab, 'the tab kept its own list again').not.toMatch(/HOOK_EVENTS(: HookEvent\[\])? = \[/);
  });
});

/**
 * `InstructionsLoaded` reaches the loader on all three hosts.
 *
 * `ClaudeMdLoader.setHooks` is optional by design — an unattached loader
 * behaves exactly as it did — so a host that forgets it has no error to show
 * for it, which is the shape every wiring bug in this codebase has had.
 */
describe('InstructionsLoaded is wired everywhere the cascade is read', () => {
  const HOSTS = [
    ['main/index.ts', 'claudeMdLoader.setHooks(hookManager)'],
    ['cli/bridge/agent-bridge.ts', 'claudemd.setHooks(hookManager)'],
    ['cli/sub-commands/task.ts', 'claudemd.setHooks(hooks)'],
  ] as const;

  for (const [rel, call] of HOSTS) {
    it(`${rel} hands the loader its hook manager`, () => {
      const src = stripComments(
        readFileSync(join(process.cwd(), 'src', ...rel.split('/')), 'utf-8')
      );
      expect(src, `${rel} builds a CLAUDE.md loader and never gives it hooks`).toContain(call);
      // And it does so BEFORE the cascade is read, or the first load — the
      // one that matters, at boot — announces nothing.
      const set = src.indexOf(call);
      const read = Math.min(
        ...[/\bclaudeMdLoader\.(load|watch)\(/, /\bclaudemd\.(load|watch)\(/]
          .map((re) => {
            const m = re.exec(src);
            return m ? m.index : Number.POSITIVE_INFINITY;
          })
      );
      expect(read, `${rel} never reads the cascade`).toBeLessThan(Number.POSITIVE_INFINITY);
      expect(set, `${rel} reads the cascade before attaching hooks`).toBeLessThan(read);
    });
  }
});
