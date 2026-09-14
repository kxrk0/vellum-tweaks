import { globMatch } from '../rules/loader';

/**
 * A skill that declares `paths` is a procedure for a KIND OF FILE, and the
 * prompt asking the model to notice that is not enough.
 *
 * Measured: with the design skill installed and listed under "Available
 * skills", deepseek-flash was asked for a portfolio page, wrote 787 lines of
 * HTML and never called `run_skill` (user screenshot 2026-09-14). The prompt
 * is read once at the top of a session and competes with everything else in
 * it; the write is where the decision actually happens. So the check happens
 * there, in the same register as the read-before-edit invariant — the one
 * harness rule that measurably steers every model, weak ones included.
 *
 * The gate is deliberately cheap to satisfy and impossible to trip twice:
 *
 *  - Only skills that DECLARE `paths` gate anything. The declaration is the
 *    skill author saying "this covers these files"; a skill without one is a
 *    procedure the model may reach for and is never made to.
 *  - It fires ONCE per skill per session. A refusal is a turn; charging one
 *    turn to load a procedure is fair, charging it on every write is not.
 *  - It refuses BEFORE the write. Handing back a procedure after the file
 *    exists buys an audit, not a design.
 */

export interface GateSkill {
  id: string;
  paths?: string[] | undefined;
}

/** Tools whose call is the moment the work lands. */
const GATED_TOOLS = new Set(['write_to_file', 'replace_in_file']);

export function isGatedTool(name: string): boolean {
  return GATED_TOOLS.has(name);
}

/**
 * The first skill covering `path` that has not been loaded, or null.
 *
 * Matching is on the workspace-relative POSIX path, the same shape
 * `.vellum/rules` globs against, so a skill's `paths` means what a rule's
 * does.
 */
export function gatingSkill(
  skills: readonly GateSkill[],
  path: string,
  loaded: ReadonlySet<string>
): string | null {
  const rel = path.replace(/\\/g, '/').replace(/^\.\//, '');
  for (const skill of skills) {
    if (!skill.paths || skill.paths.length === 0) continue;
    if (loaded.has(skill.id)) continue;
    if (skill.paths.some((glob) => globMatch(glob, rel))) return skill.id;
  }
  return null;
}

export function gateRefusal(skillId: string, path: string): string {
  return (
    `Not written. \`${path}\` is covered by the \`${skillId}\` skill and you have not loaded it. ` +
    `Call \`run_skill\` with skill "${skillId}", follow what it says, then re-issue this write. ` +
    `Nothing has changed on disk. This is asked once — every later write to files ${skillId} covers goes straight through.`
  );
}
