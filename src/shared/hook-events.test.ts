import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { HOOK_EVENTS } from './hook-events';
import { stripComments } from './strip-comments';

/**
 * Twenty-one events fire from main, and a user can only write a hook for one
 * they can find.
 *
 * `HookEvent` was a union in `types.ts`; `HooksTab.tsx` kept its own array
 * beside it, typed `HookEvent[]`. That rejects a name the union does not have
 * and says nothing about a name the union has and the array lost — so a 22nd
 * event would fire, be honoured out of a config file, and be unofferable in
 * the one place a user picks one.
 *
 * And in a terminal there was no place at all: `/hooks` answered
 * `(no hooks configured)` and stopped, naming neither the file nor a single
 * event. `vellum init` scaffolds `.vellum/rules/` with a README and
 * `.vellum/env.yaml` with a comment per key; hooks got neither. The same
 * argument this repo already made for `vellum trust` — a gate that can only
 * ever say no is a feature removed — and for the REPL's list commands, where
 * the command IS the surface because there is no Settings panel to open.
 */

const read = (rel: string): string =>
  stripComments(fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8'));

describe('the hook events are a value, not a union anyone can lose', () => {
  it('holds every event main can fire', () => {
    // Source rather than a second list: a hand-written expectation here would
    // be the third copy of the thing this file exists to stop.
    const main = read('main/hooks/manager.ts') + read('shared/types.ts');
    expect(main).toContain('HookEvent');
    for (const e of HOOK_EVENTS) expect(typeof e).toBe('string');
    expect(new Set(HOOK_EVENTS).size).toBe(HOOK_EVENTS.length);
  });

  it('is what types.ts re-exports, so there is one list', () => {
    const types = read('shared/types.ts');
    expect(types).toMatch(/from '\.\/hook-events'/);
    // The union must be gone: two declarations is how they drift.
    expect(types).not.toMatch(/export type HookEvent =\s*\n?\s*\|/);
  });

  it('is what the Settings tab offers, rather than a copy of it', () => {
    const tab = read('renderer/src/components/settings/HooksTab.tsx');
    expect(tab).toMatch(/HOOK_EVENTS/);
    // A literal list here would compile and could still be short.
    expect(tab).not.toMatch(/const HOOK_EVENTS: HookEvent\[\] = \[/);
  });

  // Whether every event is PRODUCED is `main/hooks/event-producers.test.ts`,
  // which has asked it since 2026-09-20 and keeps the allowlist of the ones
  // deliberately not produced. Two mechanisms for one property is the
  // duplication this codebase warns about; it reads this list now.
});

describe('a terminal can find them too', () => {
  it('/hooks names the file and the events when none are configured', () => {
    const slash = read('cli/bridge/cli-slash-commands.ts');
    // The BODY, not the import: a first pass anchored on `HOOK_EVENTS`
    // anywhere in the file and a mutant that deleted the line survived,
    // because the import still carried the word.
    const at = slash.indexOf("'no hooks configured.'");
    expect(at, 'the empty-hooks notice').toBeGreaterThan(-1);
    const notice = slash.slice(at, at + 600);
    expect(notice).toMatch(/HOOK_EVENTS\.join/);
    expect(notice).toMatch(/hooks\.json/);
  });
});
