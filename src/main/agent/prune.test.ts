import { describe, expect, it } from 'vitest';
import { skillIds, pruneToolResults, readFilePaths } from './prune';
import type { ContentBlock, Message } from '../providers/types';

const LONG = 'x'.repeat(2000);
const SHORT = 'short output';

const toolResult = (content: string): Message => ({
  role: 'user',
  content: [{ type: 'tool_result', tool_use_id: 't1', content }],
});

/** An assistant turn that called read_file, paired with its result. */
const readPair = (id: string, path: string, body: string): Message[] => [
  {
    role: 'assistant',
    content: [{ type: 'tool_use', id, name: 'read_file', input: { path } } as unknown as ContentBlock],
  },
  {
    role: 'user',
    content: [{ type: 'tool_result', tool_use_id: id, content: body }],
  },
];

describe('pruneToolResults', () => {
  it('prunes long string tool_result bodies, keeping the head', () => {
    const { messages: out } = pruneToolResults([toolResult(LONG)]);
    const block = (out[0]!.content as ContentBlock[])[0] as { content: string };
    expect(block.content.length).toBeLessThan(500);
    expect(block.content.startsWith('xxxx')).toBe(true);
    expect(block.content).toContain('[pruned');
  });

  it('leaves short results and non-tool_result content untouched (same refs)', () => {
    const short = toolResult(SHORT);
    const assistant: Message = { role: 'assistant', content: [{ type: 'text', text: LONG }] };
    const plainUser: Message = { role: 'user', content: LONG };
    const { messages: out } = pruneToolResults([short, assistant, plainUser]);
    expect(out[0]).toBe(short);
    expect(out[1]).toBe(assistant);
    expect(out[2]).toBe(plainUser);
  });

  it('does not mutate the input', () => {
    const msg = toolResult(LONG);
    const before = JSON.stringify(msg);
    pruneToolResults([msg]);
    expect(JSON.stringify(msg)).toBe(before);
  });

  it('prunes text parts and drops images inside block-array results', () => {
    const msg: Message = {
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: 't1',
          content: [
            { type: 'text', text: LONG },
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
          ],
        } as unknown as ContentBlock,
      ],
    };
    const { messages: out } = pruneToolResults([msg]);
    const inner = ((out[0]!.content as ContentBlock[])[0] as { content: Array<{ type: string; text?: string }> }).content;
    expect(inner[0]!.text).toContain('[pruned');
    expect(inner[1]!.type).toBe('text');
    expect(inner[1]!.text).toContain('image');
  });
});

describe('pruneToolResults skipTail', () => {
  const bigResult = (id: string) => ({
    role: 'user' as const,
    content: [{ type: 'tool_result' as const, tool_use_id: id, content: 'x'.repeat(2000) }],
  });

  it('leaves the last N messages untouched', () => {
    const messages = [bigResult('a'), bigResult('b'), bigResult('c')];
    const { messages: out } = pruneToolResults(messages, 2);
    expect(out[0]).not.toBe(messages[0]);
    expect(out[1]).toBe(messages[1]);
    expect(out[2]).toBe(messages[2]);
  });

  it('skipTail 0 keeps the old behaviour (everything prunable)', () => {
    const messages = [bigResult('a'), bigResult('b')];
    const { messages: out } = pruneToolResults(messages);
    expect(out[0]).not.toBe(messages[0]);
    expect(out[1]).not.toBe(messages[1]);
  });
});

describe('pruneToolResults forgottenReads', () => {
  it('names the file whose read_file body it clipped', () => {
    const { forgottenReads } = pruneToolResults(readPair('r1', 'src/a.ts', LONG));
    expect(forgottenReads).toEqual(['src/a.ts']);
  });

  it('says nothing about a read too short to prune', () => {
    const { forgottenReads } = pruneToolResults(readPair('r1', 'src/a.ts', SHORT));
    expect(forgottenReads).toEqual([]);
  });

  it('ignores non-read_file results — a command dump is not file knowledge', () => {
    const history: Message[] = [
      {
        role: 'assistant',
        content: [
          { type: 'tool_use', id: 'c1', name: 'execute_command', input: { command: 'ls' } } as unknown as ContentBlock,
        ],
      },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: LONG }] },
    ];
    const { forgottenReads, messages } = pruneToolResults(history);
    expect(forgottenReads).toEqual([]);
    // …but the body is still clipped: only the bookkeeping is scoped.
    expect(messages[1]).not.toBe(history[1]);
  });

  it('reports each path once when the same file was read twice', () => {
    const history = [
      ...readPair('r1', 'src/a.ts', LONG),
      ...readPair('r2', 'src/a.ts', LONG),
    ];
    const { forgottenReads } = pruneToolResults(history);
    expect(forgottenReads).toEqual(['src/a.ts']);
  });

  it('respects skipTail — a read in the preserved tail is not reported', () => {
    const history = [
      ...readPair('r1', 'src/old.ts', LONG),
      ...readPair('r2', 'src/fresh.ts', LONG),
    ];
    const { forgottenReads } = pruneToolResults(history, 2);
    expect(forgottenReads).toEqual(['src/old.ts']);
  });
});

describe('readFilePaths', () => {
  it('lists the files a slice of history read, deduplicated', () => {
    const history = [
      ...readPair('r1', 'src/a.ts', SHORT),
      ...readPair('r2', 'src/b.ts', SHORT),
      ...readPair('r3', 'src/a.ts', SHORT),
    ];
    expect(readFilePaths(history).sort()).toEqual(['src/a.ts', 'src/b.ts']);
  });

  it('is empty for history with no reads', () => {
    expect(readFilePaths([toolResult(SHORT)])).toEqual([]);
  });
});

describe('pruneToolResults forgottenSkills', () => {
  /**
   * The same bug as `forgottenReads`, one subsystem over, and the gate's own
   * message is what gives it away: "This is asked once — every later write to
   * files <skill> covers goes straight through."
   *
   * `run_skill` RETURNS the skill text; that result is the protocol the model
   * was told to follow, and `Agent.skillsLoaded` is an add-only Set with no
   * removal anywhere in main. The `vellum-design` body measured 5,422
   * characters in every one of this machine's archived loads — far past
   * `MIN_PRUNE_CHARS` — so the first tier-1 prune clips it to 400 characters
   * while the Set goes on vouching for it. From then on every write to a
   * covered path passes a gate that is checking a fact it no longer has, and
   * the once it promised to ask has already been thrown away.
   *
   * A read and a skill load are the same shape: the RESULT is the knowledge.
   */
  const skillPair = (id: string, skill: string, body: string): Message[] => [
    {
      role: 'assistant',
      content: [
        { type: 'tool_use', id, name: 'run_skill', input: { skill } } as unknown as ContentBlock,
      ],
    },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: body }] },
  ];

  it('names the skill whose body it clipped', () => {
    const { forgottenSkills } = pruneToolResults(skillPair('s1', 'vellum-design', LONG));
    expect(forgottenSkills).toEqual(['vellum-design']);
  });

  it('says nothing about a skill body too short to prune', () => {
    const { forgottenSkills } = pruneToolResults(skillPair('s1', 'vellum-design', SHORT));
    expect(forgottenSkills).toEqual([]);
  });

  it('reports a clipped read and a clipped skill from one pass', () => {
    const history = [
      ...skillPair('s1', 'vellum-design', LONG),
      ...readPair('r1', 'src/a.ts', LONG),
    ];
    const r = pruneToolResults(history);
    expect(r.forgottenSkills).toEqual(['vellum-design']);
    expect(r.forgottenReads).toEqual(['src/a.ts']);
  });

  it('leaves a skill in the untouched tail alone', () => {
    const history = skillPair('s1', 'vellum-design', LONG);
    const { forgottenSkills } = pruneToolResults(history, 2);
    expect(forgottenSkills).toEqual([]);
  });

  describe('when the pass keeps each skill’s newest body (the tier-1 prune)', () => {
    /**
     * Measured on deepseek-flash, 2026-09-24: every tier-1 prune clipped the
     * vellum-design body, the gate re-armed, and the model spent a refused
     * write plus a fresh `run_skill` on the SAME body — three times in one
     * run, while the refusal said it would ask once.
     */
    const keep = { keepLatestSkillBodies: true };

    it('keeps the body whole and the gate open', () => {
      const r = pruneToolResults(skillPair('s1', 'vellum-design', LONG), 0, keep);
      expect(r.forgottenSkills).toEqual([]);
      expect((r.messages[1]!.content as Array<{ content: string }>)[0]!.content).toBe(LONG);
    });

    it('still clips an older load of the same skill, and the stale reads beside it', () => {
      const history = [
        ...skillPair('s1', 'vellum-design', LONG),
        ...readPair('r1', 'src/a.ts', LONG),
        ...skillPair('s2', 'vellum-design', LONG),
      ];
      const r = pruneToolResults(history, 0, keep);
      const body = (i: number) => (r.messages[i]!.content as Array<{ content: string }>)[0]!.content;
      expect(body(1)).not.toBe(LONG);
      expect(body(5)).toBe(LONG);
      expect(r.forgottenReads).toEqual(['src/a.ts']);
    });
  });
});

describe('skillIds', () => {
  it('lists what a slice of history still has legible, for subtracting', () => {
    const history: Message[] = [
      {
        role: 'assistant',
        content: [
          { type: 'tool_use', id: 's1', name: 'run_skill', input: { skill: 'a' } } as unknown as ContentBlock,
          { type: 'tool_use', id: 's2', name: 'run_skill', input: { skill: 'b' } } as unknown as ContentBlock,
          { type: 'tool_use', id: 'x1', name: 'read_file', input: { path: 'p' } } as unknown as ContentBlock,
        ],
      },
    ];
    expect(skillIds(history).sort()).toEqual(['a', 'b']);
  });
});
