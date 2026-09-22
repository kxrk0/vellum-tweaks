// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describeToolEvent } from '@/lib/tool-wording';
import type { ToolCallView } from '../../stores/chat';

/**
 * A tool the transcript cannot describe renders as its own identifier.
 *
 * `describeToolEvent`'s default branch returns `tool.name`, which is the right
 * answer for an MCP tool this build has never heard of — inventing a verb for
 * something unknown is worse than printing its id. It is the WRONG answer for a
 * tool we ship ourselves: the vellum-design skill contributes five, and three
 * of them (`design_direction`, `design_search`, `design_system`) reached a user
 * as five bare identifiers in a row, four of which were the same word for four
 * different questions (screenshot, 2026-09-17).
 *
 * Shipping a skill tool and describing it are two edits, and nothing tied them
 * together. This is the tie: every tool a bundled skill declares must produce a
 * sentence, and `summarizeRun` must have a phrase for it, or this fails with
 * the name that was forgotten.
 */

const REPO = path.resolve(__dirname, '../../../../..');
const SKILLS_DIR = path.join(REPO, 'resources', 'skills');

/** Tool names declared in a bundled skill's frontmatter `tools:` block. */
function declaredSkillTools(): Array<{ skill: string; name: string }> {
  const out: Array<{ skill: string; name: string }> = [];
  if (!fs.existsSync(SKILLS_DIR)) return out;
  for (const entry of fs.readdirSync(SKILLS_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const file = path.join(SKILLS_DIR, entry.name, 'SKILL.md');
    if (!fs.existsSync(file)) continue;
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    let inTools = false;
    for (const line of lines) {
      if (/^tools:\s*$/.test(line)) { inTools = true; continue; }
      // Any non-indented key ends the block.
      if (inTools && /^\S/.test(line)) break;
      const m = inTools ? /^\s*-\s*name:\s*(\S+)\s*$/.exec(line) : null;
      if (m) out.push({ skill: entry.name, name: m[1]! });
    }
  }
  return out;
}

/** Plausible arguments, so a description that interpolates them has something. */
const SAMPLE_INPUT: Record<string, unknown> = {
  seed: 'Acme', avoid: 'none',
  query: 'warm editorial', domain: 'palette',
  palette: 'ember', type: 'newsreader-geist', out: 'design',
  files: 'index.html', ink: '#888', surface: '#111',
};

function asCall(name: string): ToolCallView {
  return { name, finalInput: SAMPLE_INPUT } as unknown as ToolCallView;
}

describe('a bundled skill tool describes itself', () => {
  const tools = declaredSkillTools();

  it('finds the skills it is meant to be guarding', () => {
    // A parser that silently matches nothing would make every assertion below
    // vacuous — the failure mode this kind of test dies of.
    expect(tools.length).toBeGreaterThan(0);
    expect(tools.map((t) => t.name)).toContain('design_search');
  });

  it.each(declaredSkillTools())('$name reads as work, not as an identifier', ({ name }) => {
    for (const live of [true, false]) {
      const sentence = describeToolEvent(asCall(name), live);
      expect(sentence, `${name} fell through to the default branch`).not.toBe(name);
      expect(sentence.startsWith(`${name} `), `${name} rendered as its own id`).toBe(false);
    }
  });

  it('a tool nobody ships still falls back to its own name', () => {
    // The default branch is correct for MCP and plugin tools this build has
    // never seen; the rule is about tools WE ship, not about all tools.
    expect(describeToolEvent(asCall('mcp__weather__forecast'), false)).toContain(
      'mcp__weather__forecast'
    );
  });
});
