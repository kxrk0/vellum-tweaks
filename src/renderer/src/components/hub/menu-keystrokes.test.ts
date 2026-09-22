// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The menu drives the app by synthesising keystrokes, and nothing types them.
 *
 * `MenuBar.dispatchKey` builds a `KeyboardEvent` and dispatches it on `window`,
 * where App's handler and each overlay's own handler pick it up. Eight menu
 * items work this way. Nothing connects the string the menu sends to the
 * string a handler compares, so a case difference is a menu item that silently
 * does nothing — and `e.key` IS case-sensitive: a real Ctrl+P gives `'p'`,
 * a real Ctrl+Shift+P gives `'P'`.
 *
 * That is what happened. `Quick Open File` sent `'P'` with ctrl and no shift;
 * `QuickFileOverlay` matches `!e.shiftKey && e.key === 'p'`. The keyboard
 * shortcut worked, because a keyboard sends lowercase there. The menu item did
 * not, because the synthetic event was spelled like the shifted one.
 *
 * So: every key the menu sends must be a key some handler compares, under
 * compatible modifiers. Read from the source of both, because there is no type
 * that can hold them together.
 */

const RENDERER = join(process.cwd(), 'src', 'renderer', 'src');

function sources(): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  (function walk(dir: string): void {
    for (const entry of readdirSync(dir)) {
      const p = join(dir, entry);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.tsx?$/.test(p) && !/\.test\.tsx?$/.test(p)) out.push([p, readFileSync(p, 'utf8')]);
    }
  })(RENDERER);
  return out;
}

interface Dispatch {
  key: string;
  shift: boolean;
}

/** `dispatchKey('P', { ctrl: true, shift: true })` — what the menu sends. */
function menuDispatches(): Dispatch[] {
  const body = readFileSync(join(RENDERER, 'components', 'hub', 'MenuBar.tsx'), 'utf8');
  const out: Dispatch[] = [];
  for (const m of body.matchAll(/dispatchKey\(\s*'([^']+)'\s*(?:,\s*\{([^}]*)\})?/g)) {
    // The declaration itself takes a parameter, not a literal.
    if (m[1] === undefined) continue;
    out.push({ key: m[1], shift: /shift:\s*true/.test(m[2] ?? '') });
  }
  return out;
}

interface Guard {
  key: string;
  /** true = requires shift, false = forbids it, null = does not say. */
  shift: boolean | null;
}

/** Every `e.key === 'X'` in the renderer, with what its `if` says about shift. */
function guards(): Guard[] {
  const out: Guard[] = [];
  for (const [, body] of sources()) {
    for (const m of body.matchAll(/e\.key === '([^']+)'/g)) {
      // The enclosing condition: back to the nearest `if (` on or above.
      const before = body.slice(Math.max(0, m.index! - 400), m.index!);
      const openIf = before.lastIndexOf('if (');
      const condition = openIf === -1 ? before : before.slice(openIf);
      const shift = /!\s*e\.shiftKey/.test(condition)
        ? false
        : /e\.shiftKey/.test(condition)
          ? true
          : null;
      out.push({ key: m[1]!, shift });
    }
  }
  return out;
}

describe('every keystroke the menu synthesises', () => {
  it('is one some handler compares, under compatible modifiers', () => {
    const all = guards();
    expect(all.length).toBeGreaterThan(5);

    const unheard = menuDispatches().filter(
      (d) => !all.some((g) => g.key === d.key && (g.shift === null || g.shift === d.shift))
    );
    expect(
      unheard.map((d) => `${d.shift ? 'Ctrl+Shift+' : 'Ctrl+'}${d.key}`),
      'menu items that send a keystroke nothing matches'
    ).toEqual([]);
  });

  it('spells an unshifted letter the way a keyboard does', () => {
    // `e.key` for Ctrl+P is 'p'; for Ctrl+Shift+P it is 'P'. A synthetic event
    // that gets this backwards reaches the wrong handler, or none.
    for (const d of menuDispatches()) {
      if (!/^[A-Za-z]$/.test(d.key)) continue;
      expect(d.key, `${d.shift ? 'shifted' : 'unshifted'} ${d.key}`).toBe(
        d.shift ? d.key.toUpperCase() : d.key.toLowerCase()
      );
    }
  });
});
