import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { getPath: () => process.cwd() },
  BrowserWindow: class {},
}));

vi.mock('../core/logger', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const { announceTaskHooks } = await import('./task-hooks');

import * as fs from 'node:fs';
import * as path from 'node:path';
import { stripComments } from '@shared/strip-comments';

/**
 * Two more events the settings panel has always offered and nothing fired.
 *
 * `HookEvent` declares twenty-one, `HooksTab` lists every one of them, and
 * `TaskCreated` / `TaskCompleted` were among the twelve with no producer: a
 * user who wanted a notification when a fleet task finished wrote an
 * automation that silently never ran.
 *
 * The fold is pure and separate because `BackgroundManager.broadcastUpdate`
 * is the one place every task state change flows through — the file says so
 * about its own persistence sweep — and an edge has to be DETECTED there
 * rather than announced from each transition. There are six of those
 * (dispatch, run, the timeout, two aborts, the boot restore) and wiring each
 * one is six chances to forget the sixth.
 */

type Task = { id: string; status: string; mode?: string; prompt?: string };

function run(
  seen: Map<string, string>,
  tasks: Task[]
): Array<{ event: string; payload: Record<string, unknown> }> {
  const out: Array<{ event: string; payload: Record<string, unknown> }> = [];
  announceTaskHooks(tasks as never, seen, (event, payload) => {
    out.push({ event, payload });
  });
  return out;
}

describe('announceTaskHooks', () => {
  it('announces a task the first time it is seen', () => {
    const seen = new Map<string, string>();
    const fired = run(seen, [{ id: 'a', status: 'pending', mode: 'agent', prompt: 'do it' }]);

    expect(fired.map((f) => f.event)).toEqual(['TaskCreated']);
    // `HookManager.matches` probes `name`, so this is what a matcher sees.
    expect(fired[0]!.payload['name']).toBe('agent');
    expect(fired[0]!.payload['id']).toBe('a');
  });

  it('says nothing on a sweep where nothing moved', () => {
    const seen = new Map<string, string>();
    run(seen, [{ id: 'a', status: 'pending' }]);
    expect(run(seen, [{ id: 'a', status: 'pending' }])).toEqual([]);
  });

  it('says nothing for pending becoming running', () => {
    const seen = new Map<string, string>();
    run(seen, [{ id: 'a', status: 'pending' }]);
    expect(run(seen, [{ id: 'a', status: 'running' }])).toEqual([]);
  });

  it('announces the end once, on the edge into a terminal status', () => {
    const seen = new Map<string, string>();
    run(seen, [{ id: 'a', status: 'running' }]);

    const done = run(seen, [{ id: 'a', status: 'completed' }]);
    expect(done.map((f) => f.event)).toEqual(['TaskCompleted']);
    expect(done[0]!.payload['status']).toBe('completed');

    // A later sweep over the same finished task is silent.
    expect(run(seen, [{ id: 'a', status: 'completed' }])).toEqual([]);
  });

  it('treats failed and aborted as ended too', () => {
    for (const status of ['failed', 'aborted']) {
      const seen = new Map<string, string>();
      run(seen, [{ id: 'a', status: 'running' }]);
      expect(run(seen, [{ id: 'a', status }]).map((f) => f.event)).toEqual(['TaskCompleted']);
    }
  });

  it('announces both when a task appears already finished', () => {
    // A dispatch that throws before it runs settles inside one sweep.
    const seen = new Map<string, string>();
    const fired = run(seen, [{ id: 'a', status: 'failed' }]);
    expect(fired.map((f) => f.event)).toEqual(['TaskCreated', 'TaskCompleted']);
  });

  it('is silent for tasks restored at boot, which happened last session', () => {
    // `loadPersisted` seeds the map, so yesterday's fleet does not announce
    // itself as new work the moment the app opens.
    const seen = new Map<string, string>([
      ['a', 'completed'],
      ['b', 'aborted'],
    ]);
    expect(
      run(seen, [
        { id: 'a', status: 'completed' },
        { id: 'b', status: 'aborted' },
      ])
    ).toEqual([]);
  });
});

/**
 * And the manager has to CALL it, at the one place and with a seeded map.
 *
 * The fold is pure; its tests say nothing about either wiring. Constructing a
 * real `BackgroundManager` needs a window, a git service and the database, so
 * the two facts are read off the source instead — comments stripped first,
 * because the paragraphs above both lines name the symbols.
 */
describe('BackgroundManager is wired to it', () => {
  const src = stripComments(
    fs.readFileSync(path.join(__dirname, 'manager.ts'), 'utf-8')
  );

  it('announces from the sweep every state change flows through', () => {
    expect(src).toMatch(/announceTaskLifecycle\(\)/);
    // Before the destroyed-window return, or a hook stops firing the moment
    // the window closes — and main-side automation should not depend on that.
    const body = src.slice(src.indexOf('private broadcastUpdate'));
    const call = body.indexOf('this.announceTaskLifecycle()');
    const bail = body.indexOf('isDestroyed()');
    expect(call, 'the sweep no longer announces').toBeGreaterThan(-1);
    expect(call, 'it announces only while a window is open').toBeLessThan(bail);
  });

  it('seeds the map from the tasks restored at boot', () => {
    const restore = src.slice(src.indexOf('private loadPersisted'));
    expect(
      restore.slice(0, restore.indexOf('private ', 10)),
      "yesterday's fleet announces itself as new work at every launch"
    ).toMatch(/announcedTaskStatus\.set\(/);
  });
});
