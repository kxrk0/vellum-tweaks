import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from '@shared/strip-comments';

/**
 * Which declared hook events nothing fires.
 *
 * `HookEvent` is a union and `HooksTab` offers every member of it, so a member
 * with no `fire` call anywhere is an automation a user can configure and never
 * see run — with nothing on screen saying so. That was true of four of the
 * twenty-one for as long as the union existed, and each was found by reading
 * the list rather than by anything failing. Three were answered on
 * 2026-09-20; this gate caught the second and third itself, by still
 * listing them as unproduced after they were wired.
 *
 * The one that remains is a decision recorded in CLAUDE.md, so it is listed
 * by name with the reason. What this catches is the NEXT one: an event added
 * to the union and to the dropdown and wired nowhere.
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

  const events = ((): string[] => {
    const types = readFileSync(join(process.cwd(), 'src', 'shared', 'types.ts'), 'utf-8');
    const union = /export type HookEvent =([^;]+);/.exec(types)?.[1] ?? '';
    return [...union.matchAll(/'([A-Za-z]+)'/g)].map((m) => m[1]!);
  })();

  /**
   * Declared, offered, and deliberately not produced.
   *
   * One left, and it is the only one of the original four that is a
   * DESIGN problem rather than plumbing: the file watcher fires on the
   * agent's own writes, so a naive producer would run a user's hook once
   * per write during a build. Whatever answers it has to decide whose
   * write it was first.
   */
  const KNOWN_PRODUCERLESS: Record<string, string> = {
    FileChanged:
      "the watcher fires on the agent's own writes; a producer has to tell them apart first",
  };

  it('is either produced or listed here with its reason', () => {
    expect(events.length, 'HookEvent stopped being a readable union').toBeGreaterThan(15);
    const unproduced = events.filter((e) => !sources.includes(`fire('${e}'`));
    expect(unproduced.sort()).toEqual(Object.keys(KNOWN_PRODUCERLESS).sort());
  });

  it('is offered in the dropdown, and only if declared', () => {
    // The other half: an event produced but never OFFERED cannot be
    // configured either, so the two lists are held against each other.
    const tab = stripComments(
      readFileSync(
        join(process.cwd(), 'src', 'renderer', 'src', 'components', 'settings', 'HooksTab.tsx'),
        'utf-8'
      )
    );
    const listed = /const HOOK_EVENTS: HookEvent\[\] = \[([^\]]+)\]/.exec(tab)?.[1] ?? '';
    const offered = [...listed.matchAll(/'([A-Za-z]+)'/g)].map((m) => m[1]!);
    expect(offered.sort()).toEqual([...events].sort());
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
