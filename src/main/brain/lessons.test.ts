import { describe, it, expect, afterAll } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { lessonDigest, parseLessons, verifyLessons } from './lessons';
import { LessonHarvester, linesInside } from './lesson-harvester';
import type { Message } from '../providers/types';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlm-lessons-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const HISTORY: Message[] = [
  { role: 'user', content: 'Add the CSV export' },
  {
    role: 'assistant',
    content: [
      { type: 'tool_use', id: 't1', name: 'execute_command', input: { command: 'npm test' } },
      { type: 'tool_use', id: 't2', name: 'write_to_file', input: { path: 'src/csv.ts', content: 'x' } },
    ],
  },
  {
    role: 'user',
    content: [
      { type: 'tool_result', tool_use_id: 't1', content: 'Error: amounts must be minor units\n  at x', is_error: true },
      { type: 'tool_result', tool_use_id: 't2', content: 'ok', is_error: false },
    ],
  },
  { role: 'assistant', content: [{ type: 'tool_use', id: 't3', name: 'attempt_completion', input: { result: 'Export added; amounts stay in cents.' } }] },
] as never;

describe('lessonDigest', () => {
  it('keeps the path: what failed by first line, what changed, how it summed up', () => {
    const d = lessonDigest(HISTORY);
    expect(d.failures).toBe(1);
    expect(d.edits).toBe(1);
    expect(d.text).toContain('execute_command: Error: amounts must be minor units');
    expect(d.text).not.toContain('at x');
    expect(d.text).toContain('- src/csv.ts');
    expect(d.text).toContain('amounts stay in cents');
  });
});

describe('parseLessons / verifyLessons', () => {
  const answer = JSON.stringify({
    lessons: [
      { section: 'pitfalls', text: 'Amounts are integers in minor units; never format them as decimals here.', path: 'src/csv.ts', line: 2, quote: 'const amount = row.amountMinor;' },
      { section: 'decisions', text: 'Invented claim.', path: 'src/csv.ts', line: 1, quote: 'this line is not in the file at all' },
      { section: 'notes', text: 'wrong section', path: 'a', line: 1, quote: 'a' },
    ],
  });

  it('keeps only lessons whose quote is on the line they name', () => {
    const parsed = parseLessons('```json\n' + answer + '\n```');
    expect(parsed.map((l) => l.section)).toEqual(['pitfalls', 'decisions']);
    const kept = verifyLessons(parsed, () => ['export function toCsv() {', '  const amount = row.amountMinor;', '}']);
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ section: 'pitfalls', claim: { anchor: { path: 'src/csv.ts', line: 2 } } });
  });

  it('reads nothing from an answer that is not the JSON asked for', () => {
    expect(parseLessons('No lessons this time.')).toEqual([]);
  });
});

describe('linesInside', () => {
  it('reads a file in the folder and refuses one outside it', () => {
    fs.mkdirSync(path.join(dir, 'repo', 'src'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'repo', 'src', 'a.ts'), 'one\ntwo');
    fs.writeFileSync(path.join(dir, 'secret.txt'), 'secret');
    expect(linesInside(path.join(dir, 'repo'), 'src/a.ts')).toEqual(['one', 'two']);
    expect(linesInside(path.join(dir, 'repo'), '../secret.txt')).toBeNull();
    expect(linesInside(path.join(dir, 'repo'), path.join(dir, 'secret.txt'))).toBeNull();
  });
});

describe('LessonHarvester', () => {
  function fleet(tasks: Array<{ id: string; prompt: string; chatId?: string; landed?: string }>) {
    const listeners: Array<() => void> = [];
    return {
      tasks,
      list: () => tasks,
      onChange: (cb: () => void) => {
        listeners.push(cb);
        return () => {};
      },
      fire: () => listeners.forEach((l) => l()),
    };
  }

  it('reads a task when its work lands, not one that had landed before it started', async () => {
    const repo = path.join(dir, 'h1');
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', 'csv.ts'), 'export function toCsv() {\n  const amount = row.amountMinor;\n}');
    const f = fleet([
      { id: 'old', prompt: 'Old work', chatId: 'c0', landed: 'merged' },
      { id: 'new', prompt: 'Add the CSV export', chatId: 'c1' },
    ]);
    const asked: string[] = [];
    let pendingChanged = 0;
    const h = new LessonHarvester(
      f,
      {
        brainRoot: () => repo,
        history: () => HISTORY,
        ask: async (_s, user) => {
          asked.push(user);
          return JSON.stringify({
            lessons: [{ section: 'pitfalls', text: 'Amounts stay in minor units.', path: 'src/csv.ts', line: 2, quote: 'const amount = row.amountMinor;' }],
          });
        },
        onPending: () => void pendingChanged++,
      },
      path.join(dir, 'pending-1.json')
    );
    f.fire();
    expect(asked).toEqual([]);

    f.tasks[1]!.landed = 'merged';
    f.fire();
    await new Promise((r) => setTimeout(r, 20));
    expect(asked).toHaveLength(1);
    expect(h.list()).toMatchObject([{ taskId: 'new', title: 'Add the CSV export', lessons: [{ section: 'pitfalls' }] }]);
    expect(pendingChanged).toBe(1);

    // Accepting takes what was chosen and clears the proposal.
    expect(h.take('new', [0])).toHaveLength(1);
    expect(h.list()).toEqual([]);
  });

  it('asks nothing in a project without a brain', async () => {
    const f = fleet([{ id: 'a', prompt: 'x', chatId: 'c1' }]);
    const asked: string[] = [];
    new LessonHarvester(
      f,
      { brainRoot: () => null, history: () => HISTORY, ask: async (_s, u) => (asked.push(u), null), onPending: () => {} },
      path.join(dir, 'pending-2.json')
    );
    f.tasks[0]!.landed = 'merged';
    f.fire();
    await new Promise((r) => setTimeout(r, 20));
    expect(asked).toEqual([]);
  });
});
