import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { nextRunAt, nextRunFor, validateAutomationDraft, MIN_INTERVAL_MINUTES } from './schedule';
import { AutomationStore } from './store';
import { AutomationScheduler } from './scheduler';
import type { Automation } from '@shared/types';

const HOUR = 3_600_000;
/** 2026-09-24 10:30 local — a fixed point every clock test starts from. */
const T0 = new Date(2026, 8, 24, 10, 30, 0, 0).getTime();

describe('when an automation is due', () => {
  it('every N minutes, from its anchor', () => {
    expect(nextRunAt({ kind: 'every', minutes: 60 }, T0)).toBe(T0 + HOUR);
  });

  it('daily at a wall-clock time: later today, or tomorrow once it has passed', () => {
    const later = new Date(nextRunAt({ kind: 'daily', at: '18:00' }, T0)!);
    expect([later.getDate(), later.getHours(), later.getMinutes()]).toEqual([24, 18, 0]);
    const tomorrow = new Date(nextRunAt({ kind: 'daily', at: '09:00' }, T0)!);
    expect([tomorrow.getDate(), tomorrow.getHours()]).toEqual([25, 9]);
  });

  it('is not on a clock at all for on-commit', () => {
    expect(nextRunAt({ kind: 'on-commit' }, T0)).toBeNull();
  });

  it('runs once, not zero times and not once per slot, for a run missed while closed', () => {
    const a = { trigger: { kind: 'every', minutes: 60 } as const, armedAt: T0, enabled: true };
    // Last ran at T0, the app was closed for five hours: due, once, now.
    expect(nextRunFor(a, T0)).toBe(T0 + HOUR);
  });

  it('never reaches back before it was turned on', () => {
    const a = { trigger: { kind: 'daily', at: '09:00' } as const, armedAt: T0, enabled: true };
    // Last ran two days ago; turned back on at 10:30 today — next is tomorrow 09:00.
    const next = new Date(nextRunFor(a, T0 - 48 * HOUR)!);
    expect([next.getDate(), next.getHours()]).toEqual([25, 9]);
  });

  it('is never for a disabled one', () => {
    expect(nextRunFor({ trigger: { kind: 'every', minutes: 60 }, armedAt: T0, enabled: false }, undefined)).toBeNull();
  });
});

describe('validateAutomationDraft', () => {
  const ok = { name: 'Nightly triage', prompt: 'Summarise new failing tests.', mode: 'ask', trigger: { kind: 'daily', at: '09:00' }, enabled: true };

  it('takes a valid draft and trims it', () => {
    expect(validateAutomationDraft({ ...ok, name: '  Nightly triage  ' })).toMatchObject({ ok: true, value: { name: 'Nightly triage' } });
  });

  it('refuses a loop, a bad time, a design run and an empty prompt, each with the reason', () => {
    const cases: Array<[unknown, RegExp]> = [
      [{ ...ok, trigger: { kind: 'every', minutes: MIN_INTERVAL_MINUTES - 1 } }, /every 15 minutes/],
      [{ ...ok, trigger: { kind: 'daily', at: '9am' } }, /HH:MM/],
      [{ ...ok, mode: 'design' }, /agent, ask, debug/],
      [{ ...ok, prompt: '   ' }, /what the automation should do/],
      [null, /name, a prompt and a trigger/],
    ];
    for (const [draft, reason] of cases) {
      const r = validateAutomationDraft(draft);
      expect(r.ok).toBe(false);
      expect(!r.ok && r.reason).toMatch(reason);
    }
  });
});

describe('the store', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlm-automations-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('survives a restart, per workspace', () => {
    const file = path.join(dir, 'automations.json');
    const a: Automation = { id: 'a1', name: 'n', prompt: 'p', trigger: { kind: 'on-commit' }, mode: 'agent', enabled: true, createdAt: 1, armedAt: 1 };
    const s = new AutomationStore(file);
    s.upsert('C:/repo', a);
    s.recordRun('a1', { at: 5, taskId: 't1' });
    const again = new AutomationStore(file);
    expect(again.forRoot('C:/repo')).toEqual([a]);
    expect(again.forRoot('C:/other')).toEqual([]);
    expect(again.runOf('a1')).toEqual({ at: 5, taskId: 't1' });
  });

  it('says why it could not read a broken file, and does not call it empty silently', () => {
    const file = path.join(dir, 'automations.json');
    fs.writeFileSync(file, '{ not json');
    expect(new AutomationStore(file).loadFailure).toMatch(/not valid JSON/);
    expect(new AutomationStore(path.join(dir, 'absent.json')).loadFailure).toBeNull();
  });
});

describe('the scheduler', () => {
  let dir: string;
  let now: number;
  let dispatched: Array<{ name: string; context: string | null }>;
  let statuses: Record<string, string>;
  let head: { branch: string; sha: string } | null;

  function scheduler(): AutomationScheduler {
    const s = new AutomationScheduler({
      store: new AutomationStore(path.join(dir, 'automations.json')),
      dispatch: async (a, context) => {
        dispatched.push({ name: a.name, context });
        const id = `task-${dispatched.length}`;
        statuses[id] = 'running';
        return { id, status: 'running' };
      },
      taskStatus: (id) => statuses[id],
      headOf: async () => head,
      now: () => now,
    });
    s.setWorkspaceRoot('C:/repo');
    return s;
  }

  const every = (name: string, minutes = 60) => ({ name, prompt: 'p', mode: 'agent', trigger: { kind: 'every', minutes }, enabled: true });

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlm-scheduler-'));
    now = T0;
    dispatched = [];
    statuses = {};
    head = { branch: 'main', sha: 'aaa' };
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('runs what is due, as a fleet task, and not before', async () => {
    const s = scheduler();
    s.save(every('hourly'));
    await s.tick();
    expect(dispatched).toEqual([]);
    now = T0 + HOUR;
    await s.tick();
    expect(dispatched.map((d) => d.name)).toEqual(['hourly']);
    expect(s.list()[0]).toMatchObject({ lastTaskId: 'task-1', running: true });
  });

  it('does not start a run while the last one is still going', async () => {
    const s = scheduler();
    s.save(every('hourly'));
    now = T0 + HOUR;
    await s.tick();
    now = T0 + 3 * HOUR;
    await s.tick();
    expect(dispatched).toHaveLength(1);
    statuses['task-1'] = 'completed';
    await s.tick();
    expect(dispatched).toHaveLength(2);
  });

  it('runs on a commit on the same branch, not on the first look and not on a branch switch', async () => {
    const s = scheduler();
    s.save({ ...every('review'), trigger: { kind: 'on-commit' } });
    await s.tick(); // baseline
    head = { branch: 'feature', sha: 'bbb' };
    await s.tick(); // a checkout, not a commit
    expect(dispatched).toEqual([]);
    head = { branch: 'feature', sha: 'ccc' };
    await s.tick();
    expect(dispatched).toEqual([{ name: 'review', context: 'Triggered by commit ccc on feature.' }]);
  });

  it('runs only the bound folder\'s automations', async () => {
    const s = scheduler();
    s.save(every('hourly'));
    s.setWorkspaceRoot('C:/other');
    now = T0 + HOUR;
    await s.tick();
    expect(dispatched).toEqual([]);
    expect(s.list()).toEqual([]);
  });

  it('leaves a disabled one alone, and starts its clock again when it is turned on', async () => {
    const s = scheduler();
    const saved = s.save({ ...every('hourly'), enabled: false });
    now = T0 + 5 * HOUR;
    await s.tick();
    expect(dispatched).toEqual([]);
    s.setEnabled(saved.ok ? saved.automation.id : '', true);
    await s.tick();
    expect(dispatched).toEqual([]);
    now += HOUR;
    await s.tick();
    expect(dispatched).toHaveLength(1);
  });

  it('records why a run could not start', async () => {
    const s = new AutomationScheduler({
      store: new AutomationStore(path.join(dir, 'automations.json')),
      dispatch: async () => ({ id: 't9', status: 'failed', error: 'Open a workspace before dispatching background tasks.' }),
      taskStatus: () => 'failed',
      headOf: async () => null,
      now: () => now,
    });
    s.setWorkspaceRoot('C:/repo');
    const saved = s.save(every('hourly'));
    await s.runNow(saved.ok ? saved.automation.id : '');
    expect(s.list()[0]).toMatchObject({ lastError: 'Open a workspace before dispatching background tasks.', running: false });
  });
});
