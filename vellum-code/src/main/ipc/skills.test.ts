import { describe, it, expect, vi, beforeEach } from 'vitest';
import { IPC } from '@shared/ipc-channels';
import type { SkillEntry, SkillFrontmatter } from '@shared/types';

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn((channel: string, fn: (..._args: unknown[]) => unknown) => {
      handlers.set(channel, fn);
    }),
    on: vi.fn(),
  },
}));

const handlers = new Map<string, (..._args: unknown[]) => unknown>();
const _event = {} as Electron.IpcMainInvokeEvent;

function makeEntry(overrides?: Partial<SkillEntry>): SkillEntry {
  return {
    id: 'test-skill',
    name: 'Test Skill',
    description: 'A test skill',
    source: 'user',
    path: '/skills/test-skill/SKILL.md',
    frontmatter: {
      name: 'Test Skill',
      description: 'A test skill',
      paths: ['src/**'],
      arguments: [{ name: 'arg1', description: 'first arg', required: true }],
    } as SkillFrontmatter,
    rawBody: '## Instructions\nDo the thing.',
    ...overrides,
  };
}

function makeLoader(entries: SkillEntry[] = [makeEntry()]) {
  return {
    loadAll: vi.fn(async () => entries),
    get: vi.fn((id: string) => entries.find((e) => e.id === id) ?? null),
    save: vi.fn(async () => undefined),
    delete: vi.fn(async () => undefined),
  };
}

function makeExecutor(result = 'done') {
  return {
    execute: vi.fn(async () => result),
  };
}

describe('registerSkillHandlers', () => {
  let loader: ReturnType<typeof makeLoader>;
  let executor: ReturnType<typeof makeExecutor>;

  beforeEach(async () => {
    handlers.clear();
    vi.resetModules();
    loader = makeLoader();
    executor = makeExecutor();
    const { registerSkillHandlers } = await import('./skills');
    registerSkillHandlers(loader as never, executor as never);
  });

  it('registers all five expected channels', () => {
    expect(handlers.has(IPC.Skills.List)).toBe(true);
    expect(handlers.has(IPC.Skills.Get)).toBe(true);
    expect(handlers.has(IPC.Skills.Save)).toBe(true);
    expect(handlers.has(IPC.Skills.Delete)).toBe(true);
    expect(handlers.has(IPC.Skills.Execute)).toBe(true);
  });

  it('IPC.Skills.List calls loader.loadAll() and returns serialised summaries', async () => {
    const result = await (handlers.get(IPC.Skills.List) as (...a: unknown[]) => Promise<unknown>)(_event);
    expect(loader.loadAll).toHaveBeenCalledOnce();
    const summaries = result as Array<Record<string, unknown>>;
    expect(summaries).toHaveLength(1);
    const s = summaries[0]!;
    expect(s.id).toBe('test-skill');
    expect(s.name).toBe('Test Skill');
    expect(s.hasArguments).toBe(true);
    expect(s.paths).toEqual(['src/**']);
    expect(s.disableModelInvocation).toBe(false);
    // rawBody must NOT be present — SkillSummary is the safe cross-IPC shape
    expect(s).not.toHaveProperty('rawBody');
  });

  it('IPC.Skills.Get returns the matching entry from loader.get()', () => {
    const result = handlers.get(IPC.Skills.Get)?.(_event, 'test-skill');
    expect(loader.get).toHaveBeenCalledWith('test-skill');
    expect((result as SkillEntry).id).toBe('test-skill');
  });

  it('IPC.Skills.Get returns null for an unknown id', () => {
    const result = handlers.get(IPC.Skills.Get)?.(_event, 'does-not-exist');
    expect(result).toBeNull();
  });

  it('IPC.Skills.Save delegates to loader.save with the correct args', async () => {
    const fm: SkillFrontmatter = { name: 'New', description: 'desc' };
    await (handlers.get(IPC.Skills.Save) as (...a: unknown[]) => Promise<void>)(
      _event, 'new-skill', fm, '## Body'
    );
    expect(loader.save).toHaveBeenCalledWith('new-skill', fm, '## Body');
  });

  it('IPC.Skills.Delete delegates to loader.delete', async () => {
    await (handlers.get(IPC.Skills.Delete) as (...a: unknown[]) => Promise<void>)(
      _event, 'test-skill'
    );
    expect(loader.delete).toHaveBeenCalledWith('test-skill');
  });

  it('IPC.Skills.Execute dispatches to executor.execute and returns its result', async () => {
    const args = { target: 'src/index.ts' };
    const result = await (handlers.get(IPC.Skills.Execute) as (...a: unknown[]) => Promise<string>)(
      _event, 'test-skill', args
    );
    expect(executor.execute).toHaveBeenCalledWith('test-skill', args);
    expect(result).toBe('done');
  });
});
