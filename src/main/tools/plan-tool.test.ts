import { describe, it, expect } from 'vitest';
import { updatePlanTool, describePlanInput, parsePlanSteps, renderPlan, openSteps, planLine, MAX_PLAN_STEPS } from './plan-tool';
import type { ToolContext } from './types';

const ctx = {} as ToolContext;

describe('parsePlanSteps', () => {
  it('keeps valid steps and coerces an unknown or missing status to pending', () => {
    expect(
      parsePlanSteps([
        { title: 'A', status: 'completed' },
        { title: 'B', status: 'in_progress' },
        { title: 'C' },
        { title: 'D', status: 'banana' },
        { title: 'E', status: 'done' },
      ])
    ).toEqual([
      { title: 'A', status: 'completed' },
      { title: 'B', status: 'in_progress' },
      { title: 'C', status: 'pending' },
      { title: 'D', status: 'pending' },
      { title: 'E', status: 'completed' },
    ]);
  });

  it('accepts bare strings as pending steps — a weak model sends those', () => {
    expect(parsePlanSteps(['read the schema', '  wire it  '])).toEqual([
      { title: 'read the schema', status: 'pending' },
      { title: 'wire it', status: 'pending' },
    ]);
  });

  it('reads the step from name / step / task when the model did not say title', () => {
    expect(parsePlanSteps([{ name: 'A', status: 'pending' }, { step: 'B' }, { task: 'C', status: 'completed' }])).toEqual([
      { title: 'A', status: 'pending' },
      { title: 'B', status: 'pending' },
      { title: 'C', status: 'completed' },
    ]);
  });

  it('drops entries without a title and caps the list', () => {
    expect(parsePlanSteps([{ title: '' }, 42, null, { x: 1 }])).toBeNull();
    const many = Array.from({ length: MAX_PLAN_STEPS + 5 }, (_, i) => ({ title: `s${i}`, status: 'pending' }));
    expect(parsePlanSteps(many)!.length).toBe(MAX_PLAN_STEPS);
  });

  it('returns null for non-arrays', () => {
    expect(parsePlanSteps(undefined)).toBeNull();
    expect(parsePlanSteps('nope')).toBeNull();
  });
});

describe('planLine / openSteps / renderPlan', () => {
  const steps = [
    { title: 'Read schema', status: 'completed' as const },
    { title: 'Wire field', status: 'in_progress' as const },
    { title: 'Add tests', status: 'pending' as const },
  ];

  it('names the count and the step in progress', () => {
    expect(planLine(steps)).toBe('Plan 1/3 · next: Wire field');
    expect(openSteps(steps).map((s) => s.title)).toEqual(['Wire field', 'Add tests']);
  });

  it('says so when everything is done', () => {
    expect(planLine([{ title: 'A', status: 'completed' }])).toBe('Plan 1/1 · all steps completed');
  });

  it('renders one glyph per status and the note', () => {
    const md = renderPlan(steps, 'Schema was simpler than expected.');
    expect(md).toContain('[x] Read schema');
    expect(md).toContain('[>] Wire field');
    expect(md).toContain('[ ] Add tests');
    expect(md).toContain('Schema was simpler');
  });

  it('warns when more than one step is in progress', () => {
    const md = renderPlan([
      { title: 'A', status: 'in_progress' },
      { title: 'B', status: 'in_progress' },
    ]);
    expect(md).toContain('2 steps are in_progress');
  });
});

describe('update_plan tool', () => {
  it('returns the rendered list', async () => {
    const r = await updatePlanTool.execute({ steps: [{ title: 'A', status: 'pending' }] }, ctx);
    expect(r.isError).toBeFalsy();
    expect(r.content).toContain('Plan 0/1');
    expect(r.content).toContain('[ ] A');
  });

  it('an empty list clears the plan — the model saying it is done', async () => {
    const r = await updatePlanTool.execute({ steps: [], note: 'All steps completed' }, ctx);
    expect(r.isError).toBeFalsy();
    expect(r.content).toContain('Plan cleared: All steps completed');
  });

  it('the refusal says what arrived, or the model resends the same thing', async () => {
    const r = await updatePlanTool.execute({ steps: { todo: [] } }, {} as ToolContext);
    expect(r.isError).toBe(true);
    expect(r.content).toContain('todo');
  });

  it('a list that is not a list is still a fault', async () => {
    const r = await updatePlanTool.execute({ steps: 'do the thing' }, ctx);
    expect(r.isError).toBe(true);
    expect(r.errorKind).toBe('fault');
  });
});

describe('a plan the model sent in the wrong wrapper', () => {
  /**
   * Measured on `gpt-oss:20b`, eval `plan-the-work`, 2026-09-19:
   *
   *     update_plan called 1x, every call failed:
   *     update_plan: "steps" must be an array of { title, status } objects
   *
   * The model reached for the plan tool — the thing the whole task is asking
   * it to do — and the harness threw the plan away. `parsePlanSteps` is
   * already generous about what a STEP looks like (bare strings, seven keys
   * for the title, a coerced status); it was rigid about the WRAPPER, and a
   * weak model gets the wrapper wrong in exactly three ways.
   *
   * And the refusal never said what had arrived, which is the same defect
   * `diagnoseSearchReplace` was written for: a model told "the markers are
   * wrong" without being shown the markers sent the same broken block three
   * times.
   */
  it('takes a plan the model quoted into a JSON string', () => {
    const steps = parsePlanSteps('[{"title":"Add clamp","status":"pending"}]');
    expect(steps).toEqual([{ title: 'Add clamp', status: 'pending' }]);
  });

  it('takes a single step sent without its array', () => {
    expect(parsePlanSteps({ title: 'Add clamp', status: 'in_progress' })).toEqual([
      { title: 'Add clamp', status: 'in_progress' },
    ]);
  });

  it('takes a list wrapped one layer deeper, under any name it might use', () => {
    for (const key of ['steps', 'plan', 'items', 'tasks']) {
      expect(parsePlanSteps({ [key]: ['Add clamp'] }), key).toEqual([
        { title: 'Add clamp', status: 'pending' },
      ]);
    }
  });

  it('takes a quoted list of bare strings', () => {
    expect(parsePlanSteps('["Add clamp", "Add capitalize"]')).toHaveLength(2);
  });

  it('still refuses something that is not a plan at all', () => {
    expect(parsePlanSteps(42)).toBeNull();
    expect(parsePlanSteps('not json')).toBeNull();
    expect(parsePlanSteps({ nothing: 'useful' })).toBeNull();
    expect(parsePlanSteps([{ status: 'pending' }])).toBeNull();
  });

  it('does not unwrap forever — a plan is not nested three deep', () => {
    expect(parsePlanSteps({ steps: { steps: { steps: ['x'] } } })).toBeNull();
  });
});

describe('describePlanInput', () => {
  /** The refusal has to say what arrived, or the model resends it. */
  it('names a string that was not JSON', () => {
    expect(describePlanInput('do the thing')).toMatch(/string/i);
  });

  it('names the keys an object actually had', () => {
    const said = describePlanInput({ todo: [], note: 'x' });
    expect(said).toContain('todo');
    expect(said).toContain('note');
  });

  it('says how many entries had no title, and which keys it looks for', () => {
    // Three of five, so the count cannot be read off the array length.
    const said = describePlanInput([
      { title: 'real' },
      { status: 'pending' },
      { status: 'done' },
      'also real',
      {},
    ]);
    expect(said).toMatch(/3 of which/);
    expect(said).toContain('title');
  });

  it('names a bare number for what it is', () => {
    expect(describePlanInput(42)).toMatch(/number/i);
  });
});

/**
 * The trigger the model reads and the trigger the prompt states are one thing.
 *
 * On 2026-09-19 the PROSE trigger was reworded off a step count the model has
 * to derive — "more than about three steps" asks it to decompose the work,
 * count the pieces and compare, but decomposing IS the plan — and onto what
 * the request SHOWS. The tool DESCRIPTION kept the old wording ("a job of
 * three or more steps"), and the description is what a model reads when it is
 * choosing a tool. So the two halves of one instruction disagreed for a day,
 * with the circular one in the more-read place.
 *
 * Held as a property rather than a phrase: both must name the visible signal.
 */
describe('the plan trigger says the same thing in both places', () => {
  it('names what the request shows, not a step count alone', async () => {
    const { taskManagement } = await import('../agent/prompts/base');
    const prose = taskManagement().join(' ');
    const description = updatePlanTool.definition.description;

    for (const [where, text] of [
      ['the prompt', prose],
      ['the tool description', description],
    ] as const) {
      expect(text, `${where} no longer names an enumerated request`).toMatch(
        /numbered list|enumerat|three things/i
      );
    }
  });
});
