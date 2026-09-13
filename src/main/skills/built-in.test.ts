import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The skills that ship with the app.
 *
 * They were packaged into every installer and loaded by none of them: the
 * loader looked in `<__dirname>/built-in`, a directory that exists in neither
 * a dev run nor an asar (fixed 2026-09-14). Nothing failed loudly — the list
 * was simply empty, so the model never saw a skill and never called one.
 * These tests are cheap and they are the ones that would have caught it.
 */

const DIR = join(process.cwd(), 'resources', 'skills');

function frontmatterOf(md: string): Record<string, string> {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md);
  if (!m) return {};
  const out: Record<string, string> = {};
  for (const line of m[1]!.split(/\r?\n/)) {
    const kv = /^([a-zA-Z-]+):\s*(.*)$/.exec(line);
    if (kv) out[kv[1]!] = kv[2]!.trim();
  }
  return out;
}

const skills = existsSync(DIR)
  ? readdirSync(DIR, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
  : [];

describe('bundled skills', () => {
  it('there are some, and the directory is where the loader looks', () => {
    expect(existsSync(DIR)).toBe(true);
    expect(skills.length).toBeGreaterThan(0);
  });

  it.each(skills)('%s has a SKILL.md the loader can read', (id) => {
    const file = join(DIR, id, 'SKILL.md');
    expect(existsSync(file)).toBe(true);
    const md = readFileSync(file, 'utf8');
    const fm = frontmatterOf(md);
    // The two fields the system prompt renders. A skill with no description is
    // a line the model cannot act on.
    expect(fm['name'], `${id}: missing name`).toBeTruthy();
    expect(fm['description'], `${id}: missing description`).toBeTruthy();
    expect(fm['name']).toBe(id);
    // Body, not just frontmatter.
    expect(md.replace(/^---[\s\S]*?---/, '').trim().length).toBeGreaterThan(80);
  });

  it('every script a skill injects exists next to it', () => {
    for (const id of skills) {
      const md = readFileSync(join(DIR, id, 'SKILL.md'), 'utf8');
      for (const m of md.matchAll(/!`node "\$VELLUM_SKILL_DIR\/([^"]+)"/g)) {
        const script = m[1]!.split(/\s/)[0]!;
        expect(existsSync(join(DIR, id, script)), `${id}: ${script} is missing`).toBe(true);
      }
    }
  });
});
