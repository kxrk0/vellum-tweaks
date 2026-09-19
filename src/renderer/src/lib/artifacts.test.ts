import { describe, it, expect } from 'vitest';
import { artifactsFrom, hasArtifacts } from './artifacts';
import type { ToolCallView } from '@/stores/chat';

/**
 * What a conversation produced, derived from the transcript it is already in.
 *
 * The pieces were scattered: an agent-written `.html` reached the Preview tab,
 * a plan reached `PlanDock`, and a written `.md` reached nothing — it scrolled
 * away in the transcript like any other tool row.
 */

let n = 0;
const call = (over: Partial<ToolCallView>): ToolCallView =>
  ({
    id: `t${n++}`,
    name: 'write_to_file',
    partialJson: '',
    status: 'success',
    ...over,
  }) as ToolCallView;

const record = (...calls: ToolCallView[]): Record<string, ToolCallView> =>
  Object.fromEntries(calls.map((c) => [c.id, c]));

const wrote = (path: string, name = 'write_to_file'): ToolCallView =>
  call({ name, finalInput: { path } });

const planned = (...titles: string[]): ToolCallView =>
  call({
    name: 'update_plan',
    finalInput: { steps: titles.map((title) => ({ title, status: 'pending' })) },
  });

describe('what counts as an artifact', () => {
  it('takes a written page and a written document', () => {
    const out = artifactsFrom(record(wrote('index.html'), wrote('docs/plan.md')));
    expect(out.map((a) => [a.kind, a.title])).toEqual([
      ['page', 'index.html'],
      ['document', 'plan.md'],
    ]);
  });

  it('takes the plan, which is not a file', () => {
    const out = artifactsFrom(record(planned('Scaffold', 'Style it')));
    expect(out).toEqual([{ id: 'plan', kind: 'plan', title: 'Task', writes: 1 }]);
  });

  it('ignores source files — this is what the agent PRODUCED, not what it edited', () => {
    expect(artifactsFrom(record(wrote('src/app.ts'), wrote('package.json')))).toEqual([]);
  });

  it('ignores a write that failed or never finished', () => {
    const out = artifactsFrom(
      record(
        call({ finalInput: { path: 'a.html' }, status: 'error', isError: true }),
        call({ finalInput: { path: 'b.html' }, status: 'running' })
      )
    );
    expect(out).toEqual([]);
  });

  it('ignores an empty plan rather than showing a blank tab', () => {
    expect(artifactsFrom(record(call({ name: 'update_plan', finalInput: { steps: [] } })))).toEqual(
      []
    );
  });

  it('reads the retired write names an archived transcript carries', () => {
    const out = artifactsFrom(record(wrote('page.html', 'write_file')));
    expect(out).toHaveLength(1);
  });
});

describe('the order of the strip', () => {
  it('is first appearance, so a tab does not move while it is being read', () => {
    const out = artifactsFrom(
      record(
        wrote('index.html'),
        wrote('notes.md'),
        // The page is rewritten last; it must not jump to the end.
        wrote('index.html', 'replace_in_file')
      )
    );
    expect(out.map((a) => a.id)).toEqual(['index.html', 'notes.md']);
  });

  it('counts the rewrites of one file instead of listing it twice', () => {
    const out = artifactsFrom(
      record(wrote('index.html'), wrote('index.html', 'replace_in_file'), wrote('index.html'))
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.writes).toBe(3);
  });

  it('counts plan updates the same way', () => {
    const out = artifactsFrom(record(planned('a'), planned('a', 'b')));
    expect(out[0]!.writes).toBe(2);
  });
});

describe('whether to show the panel at all', () => {
  it('says no for a conversation that only read and answered', () => {
    expect(hasArtifacts(record(call({ name: 'read_file', finalInput: { path: 'a.ts' } })))).toBe(
      false
    );
  });

  it('says yes as soon as one lands', () => {
    expect(hasArtifacts(record(wrote('index.html')))).toBe(true);
  });
});
