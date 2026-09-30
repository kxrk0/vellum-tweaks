import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from '@shared/strip-comments';
import { noticeForEvent } from './event-notices';
import type { AgentEvent } from '../../main/agent/agent';

/**
 * Two things the REPL was told and never passed on.
 *
 * `App.handleAgentEvent` is a switch with a `default` that drops what it does
 * not name, and its comment listed the four it meant to drop. Two more fell
 * through it, and both carry something the user cannot work out for
 * themselves:
 *
 *  - `failover`: the turn died on a transient provider error, and the agent
 *    swapped to the fallback provider and re-streamed. `vellum chat` WIRES
 *    that fallback from CLI prefs (`vellum config set failoverProvider`), so
 *    this really fires — the answer on screen came from a different provider,
 *    billed to a different key, with nothing saying so. The desktop pins a
 *    notice on the turn where it happened.
 *  - `user-injected`: the harness nudged the model to continue after a
 *    `max_tokens` cutoff or a mid-stream error. The desktop renders it as a
 *    centred system note, never a user bubble. In the REPL the turn simply
 *    carried on with no account of why.
 *
 * The decision is a pure one — which event becomes which line — so it lives
 * here rather than inside an ink component nothing can construct.
 */
describe('noticeForEvent', () => {
  it('reports a provider swap, naming where the rest of the answer came from', () => {
    const ev: AgentEvent = {
      type: 'failover',
      provider: 'openai',
      providerName: 'OpenAI',
      model: 'gpt-4o-mini',
    };
    const notice = noticeForEvent(ev);
    expect(notice).toBeTruthy();
    expect(notice!.text).toContain('OpenAI');
    expect(notice!.text).toContain('gpt-4o-mini');
    expect(notice!.color).toBe('yellow');
  });

  it('marks an injected continuation as the harness talking, not the user', () => {
    const notice = noticeForEvent({ type: 'user-injected', text: 'Continue.' });
    expect(notice).toBeTruthy();
    expect(notice!.text).toContain('Continue.');
    // The desktop is deliberate about this: an auto-nudge is a system note,
    // never a user bubble, or the transcript claims the user said it.
    expect(notice!.text.toLowerCase()).toContain('auto');
  });

  it('clips a long injection rather than replaying a wall', () => {
    const notice = noticeForEvent({ type: 'user-injected', text: 'x'.repeat(900) });
    expect(notice!.text.length).toBeLessThan(300);
    expect(notice!.text).toContain('…');
  });

  it('says nothing about an event that already has a surface', () => {
    // Everything the switch handles itself, and everything deliberately
    // silent, must stay silent here or the REPL prints it twice.
    const handled: AgentEvent[] = [
      { type: 'turn-started' },
      { type: 'message-start' },
      { type: 'text-delta', text: 'hi' },
      { type: 'thinking-delta', text: 'hm' },
      { type: 'tool-use-start', id: 't', name: 'read_file' },
      { type: 'tool-input-delta', id: 't', partialJson: '{' },
      { type: 'tool-use-stop', id: 't', finalInput: {} },
      { type: 'tool-execute-start', id: 't', name: 'read_file', input: {} },
      { type: 'tool-output-chunk', id: 't', chunk: 'x' },
      { type: 'turn-end', stopReason: 'end_turn' },
      { type: 'token-usage', inputTokens: 1, outputTokens: 2 },
      { type: 'error', message: 'boom' },
      { type: 'aborted' },
    ];
    for (const ev of handled) {
      expect(noticeForEvent(ev), `${ev.type} should have no notice of its own`).toBeNull();
    }
  });

  it('gives each notice its own id', () => {
    const a = noticeForEvent({ type: 'user-injected', text: 'one' })!;
    const b = noticeForEvent({ type: 'user-injected', text: 'two' })!;
    expect(a.id).not.toBe(b.id);
  });
});

/**
 * The REPL has to actually ask.
 *
 * `noticeForEvent` is pure, so passing says nothing about the switch that
 * used to swallow these — which is the whole defect.
 */
describe('both CLI surfaces route events through it', () => {
  // The REPL is where `failover` really fires — `vellum chat` wires the
  // fallback out of CLI prefs. `vellum task` passes no failover dep today,
  // so only `user-injected` can reach it; it names both anyway, so wiring
  // one later does not resurrect the silence.
  const HOSTS = ['repl/App.ts', 'sub-commands/task.ts'] as const;

  for (const rel of HOSTS) {
    const src = stripComments(
      readFileSync(join(process.cwd(), 'src', 'cli', ...rel.split('/')), 'utf-8')
    );

    it(`${rel} consults noticeForEvent`, () => {
      expect(src, `${rel} never consults noticeForEvent`).toContain('noticeForEvent(');
    });

    it(`${rel} no longer drops them on the floor`, () => {
      // A switch `default` that silently ignores an event is how these were
      // lost for as long as they existed, so both are named explicitly.
      expect(src).toContain("case 'failover'");
      expect(src).toContain("case 'context-compacted'");
      expect(src).toContain("case 'user-injected'");
    });
  }

  it('the task path annotates its callback against the real union', () => {
    // It used to declare a local shape of the fields its switch happened to
    // read, which had already drifted: no `id`, no `providerName`, no
    // `model`. A mirror that cannot express an event cannot handle one.
    const task = stripComments(
      readFileSync(join(process.cwd(), 'src', 'cli', 'sub-commands', 'task.ts'), 'utf-8')
    );
    // A named handler since the end-of-turn check's notices go through it too.
    expect(task).toContain('const report = (event: AgentEvent): void =>');
    expect(task).toContain('agent.on(report)');
  });
});
