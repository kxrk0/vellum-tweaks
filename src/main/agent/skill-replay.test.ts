import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { skillsVisibleIn } from './prune';
import type { Message } from '../providers/types';

/**
 * A rebuilt agent forgot which skills the conversation had loaded.
 *
 * `ensureAgent` replays the persisted MESSAGES and nothing else — a fix made
 * on 2026-09-10 after a model switch left the agent with an empty history
 * while the screen showed every turn. The skill state was the other half of
 * that same problem and was not replayed: `skillsRun` and `skillsLoaded` are
 * fields on the Agent, so a fresh instance starts with both empty while the
 * replayed transcript still contains the `run_skill` call and its body.
 *
 * Three things break, all of them silently:
 *
 *   the skill's TOOLS vanish   `activeSkillTools()` returns [] when
 *                              `skillsRun` is empty, so the model calls a
 *                              tool it can see in its own transcript and is
 *                              told it does not exist. Measured in the
 *                              archive: `Unknown tool: design_direction`, in
 *                              a conversation where the same tool had
 *                              answered twice already.
 *
 *   turn-end CHECKS stop       `runSkillChecks` returns null on an empty
 *                              set, so the enforcement a skill author wrote
 *                              quietly stops running.
 *
 *   the write GATE re-asks     for a skill whose body is right there,
 *                              costing a refusal and a reload.
 *
 * An agent is rebuilt on a model change, on a key change, on eviction from
 * the parked-session cache, and on resuming a chat after a restart — that
 * last one being the ordinary case.
 *
 * The state is a FUNCTION OF THE HISTORY, which is why it is derived rather
 * than restored by whichever caller remembers to.
 */

const asst = (blocks: unknown[]): Message =>
  ({ role: 'assistant', content: blocks }) as unknown as Message;
const user = (blocks: unknown[]): Message =>
  ({ role: 'user', content: blocks }) as unknown as Message;

const call = (id: string, skill: string): unknown => ({
  type: 'tool_use',
  id,
  name: 'run_skill',
  input: { skill },
});

const result = (id: string, text: string): unknown => ({
  type: 'tool_result',
  tool_use_id: id,
  content: [{ type: 'text', text }],
});

const whole = (name: string): string =>
  `<skill name="${name}">\nStep 1. Do the thing.\nBase directory: /x\n</skill>`;

/** What the compactor leaves when it clips a run_skill body. */
const clipped = (name: string): string =>
  `<skill name="${name}">\nStep 1. Do the th… [truncated, 5022 chars hidden]`;

describe('the skills a history says were loaded', () => {
  it('finds nothing in a conversation that ran none', () => {
    const state = skillsVisibleIn([
      asst([{ type: 'text', text: 'hello' }]),
      user([{ type: 'text', text: 'hi' }]),
    ]);
    expect(state.ran).toEqual([]);
    expect(state.legible).toEqual([]);
  });

  it('reports a skill the conversation ran, with its body still there', () => {
    const state = skillsVisibleIn([
      asst([call('t1', 'vellum-design')]),
      user([result('t1', whole('vellum-design'))]),
    ]);
    expect(state.ran).toEqual(['vellum-design']);
    expect(state.legible).toEqual(['vellum-design']);
  });

  /**
   * The distinction the write gate stands on. A clipped body means the model
   * no longer holds the protocol, so the gate must ask again — but the skill
   * was still RUN, and compacting a transcript is no reason to revoke the
   * tools and checks it brought.
   */
  it('separates a skill that was run from one whose body survived', () => {
    const state = skillsVisibleIn([
      asst([call('t1', 'vellum-design')]),
      user([result('t1', clipped('vellum-design'))]),
    ]);
    expect(state.ran).toEqual(['vellum-design']);
    expect(state.legible).toEqual([]);
  });

  /**
   * Loaded twice, clipped once: still legible. The same survivor rule the
   * pruner applies to a file read in two places.
   */
  it('keeps a skill legible when any one of its loads survived', () => {
    const state = skillsVisibleIn([
      asst([call('t1', 'vellum-design')]),
      user([result('t1', clipped('vellum-design'))]),
      asst([call('t2', 'vellum-design')]),
      user([result('t2', whole('vellum-design'))]),
    ]);
    expect(state.ran).toEqual(['vellum-design']);
    expect(state.legible).toEqual(['vellum-design']);
  });

  it('reports a call whose result never came back as run but not legible', () => {
    const state = skillsVisibleIn([asst([call('t1', 'vellum-design')])]);
    expect(state.ran).toEqual(['vellum-design']);
    expect(state.legible).toEqual([]);
  });

  it('handles several skills in one conversation', () => {
    const state = skillsVisibleIn([
      asst([call('t1', 'tidy')]),
      user([result('t1', whole('tidy'))]),
      asst([call('t2', 'vellum-design')]),
      user([result('t2', clipped('vellum-design'))]),
    ]);
    expect([...state.ran].sort()).toEqual(['tidy', 'vellum-design']);
    expect(state.legible).toEqual(['tidy']);
  });
});

describe('the agent derives it whenever the history is replaced', () => {
  /**
   * A source gate. The Sets are private and the effect — a tool appearing in
   * the model's list — is several layers away, but the rule is one line: the
   * state follows the history, at the one place the history is installed, so
   * that none of the nine callers can forget it.
   */
  it('replaceHistory recomputes the skill state', () => {
    const src = readFileSync(path.join(__dirname, 'agent.ts'), 'utf-8').replace(/\r\n/g, '\n');
    const body = /replaceHistory\(messages: Message\[\]\): void \{([\s\S]*?)\n {2}\}/.exec(src);
    expect(body, 'replaceHistory not found in agent.ts').toBeTruthy();
    expect(body![1]).toMatch(/skillsVisibleIn/);
  });

  /**
   * The asymmetry is the whole design, and it is easy to "tidy" away.
   *
   * A compaction replaces the history with a SUMMARY that mentions no skill
   * at all. Deriving `skillsRun` exactly from that would revoke the skill's
   * tools and its turn-end checks for having tidied a transcript — which is
   * the reason the Compactor deliberately leaves that set alone when it
   * forgets a body. `skillsRun` is a capability and unions; `skillsLoaded`
   * answers a question about the history in front of the model and is exact.
   *
   * The first version of this fix cleared both, and no test caught it: the
   * mutation sweep did, by showing that removing the clear changed nothing.
   */
  it('unions the run set and never clears it', () => {
    const src = readFileSync(path.join(__dirname, 'agent.ts'), 'utf-8').replace(/\r\n/g, '\n');
    const body = /replaceHistory\(messages: Message\[\]\): void \{([\s\S]*?)\n {2}\}/.exec(src);
    expect(body, 'replaceHistory not found in agent.ts').toBeTruthy();
    const code = body![1]!.replace(/\/\/[^\n]*/g, ' ');
    expect(code, 'skillsRun must not be cleared on a history replace').not.toMatch(
      /skillsRun\s*\.\s*clear\s*\(/
    );
    expect(code, 'skillsRun must be added to').toMatch(/skillsRun\s*\.\s*add\s*\(/);
    expect(code, 'skillsLoaded must be exact').toMatch(/skillsLoaded\s*\.\s*clear\s*\(/);
  });
});
