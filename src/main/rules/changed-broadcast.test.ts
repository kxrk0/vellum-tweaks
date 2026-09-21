import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

vi.mock('electron', () => ({ BrowserWindow: class {} }));

// A watcher would be a real handle on a temp directory, and the broadcast
// under test is reached from `save` and `delete` without it.
vi.mock('chokidar', () => {
  const watcher = { on: (): unknown => watcher, close: (): Promise<void> => Promise.resolve() };
  return { default: { watch: (): unknown => watcher }, watch: (): unknown => watcher };
});

import { RulesLoader } from './loader';
import { IPC } from '@shared/ipc-channels';
import type { RuleEntry } from '@shared/types';

/**
 * `Rules.Changed` promised the rules and sent nothing.
 *
 * `broadcastChanged()` was `this.mainWindow.webContents.send(IPC.Rules.Changed)`
 * — no payload — against a preload bridge declaring
 * `onChanged: (cb: (rules: RuleEntry[]) => void)` and a `host.ts` mirror
 * declaring it a second time. The renderer subscribes with
 * `onChanged(setRules)` over a `useState<RuleEntry[] | null>`, so the callback
 * ran with `undefined`.
 *
 * `null` is that component's LOADING state and `undefined` is not: the count
 * line reads `rules !== null && ... rules.length`, which `undefined` walks
 * straight into, so the Settings overlay fell to its ErrorBoundary. It fired
 * from all three of the loader's broadcast sites — `save`, `delete`, and the
 * watcher's `reload` — which between them are every way the Rules tab changes
 * anything, and `RulesTab.handleSave` does not re-fetch afterwards: this
 * broadcast is the only thing that was supposed to refresh it.
 *
 * The payload is `list()` and not the raw map, because `list()` is what
 * computes `active` per entry and what `IPC.Rules.List` already answers with
 * — the initial load and the update have to be the same shape.
 */

let dir = '';
let sent: unknown[][] = [];

const fakeWindow = {
  isDestroyed: (): boolean => false,
  webContents: {
    send: (...args: unknown[]): void => {
      sent.push(args);
    },
  },
};

const make = (): RulesLoader => {
  const loader = new RulesLoader(fakeWindow as never);
  loader.setWorkspace(dir);
  return loader;
};

const lastPayload = (): RuleEntry[] | undefined => {
  const last = sent.filter((a) => a[0] === IPC.Rules.Changed).pop();
  return last?.[1] as RuleEntry[] | undefined;
};

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlm-rules-'));
  fs.mkdirSync(path.join(dir, '.vellum', 'rules'), { recursive: true });
  sent = [];
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('the Rules.Changed broadcast carries the rules', () => {
  it('save sends the list, not a bare signal', async () => {
    const loader = make();
    await loader.save({ id: 'api', name: 'API', description: 'd', paths: [], body: 'b' });

    const payload = lastPayload();
    expect(payload, 'save broadcast with no payload — setRules(undefined)').toBeDefined();
    expect(Array.isArray(payload)).toBe(true);
    expect(payload!.map((r) => r.id)).toEqual(['api']);
    expect(payload![0]!.name).toBe('API');
  });

  it('carries `active`, which the raw map does not hold', async () => {
    // The tab renders it per row, and only `list()` computes it — a payload
    // built from `this.rules.values()` would look right and be wrong.
    const loader = make();
    await loader.save({
      id: 'scoped',
      name: 'Scoped',
      description: 'd',
      paths: ['src/api/**/*.ts'],
      body: 'b',
    });
    expect(lastPayload()![0]!.active).toBe(false);

    loader.markTouched([path.join(dir, 'src', 'api', 'handler.ts')]);
    await loader.save({
      id: 'scoped',
      name: 'Scoped',
      description: 'd',
      paths: ['src/api/**/*.ts'],
      body: 'b2',
    });
    expect(lastPayload()![0]!.active).toBe(true);
  });

  it('delete of the last rule sends an empty array, not nothing', async () => {
    // `[]` renders the empty state; `undefined` is what crashed the tab.
    const loader = make();
    await loader.save({ id: 'only', name: 'Only', description: 'd', paths: [], body: 'b' });
    await loader.delete('only');

    const payload = lastPayload();
    expect(payload).toEqual([]);
  });

  it('every broadcast in the loader carries a payload', async () => {
    // Three sites emit it — save, delete, and the watcher's reload — and the
    // bug was in the one function all three call.
    const loader = make();
    await loader.save({ id: 'a', name: 'A', description: 'd', paths: [], body: 'b' });
    await loader.save({ id: 'b', name: 'B', description: 'd', paths: [], body: 'b' });
    await loader.delete('a');

    const changed = sent.filter((a) => a[0] === IPC.Rules.Changed);
    expect(changed.length).toBe(3);
    for (const call of changed) {
      expect(call.length, 'a broadcast with no second argument').toBe(2);
      expect(Array.isArray(call[1])).toBe(true);
    }
  });
});
