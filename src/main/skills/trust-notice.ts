/**
 * What the workspace-trust gate withheld from a skill, said out loud.
 *
 * A workspace skill ships inside the opened repository, so until the user
 * trusts that folder its shell blocks stay inert, its declared tools are not
 * granted and its checks do not run. All three were correct and all three were
 * SILENT, which is the collapse this codebase keeps undoing — `useGit.polled`
 * separating "not polled yet" from "no repository", `cacheReadTokens` being
 * undefined rather than 0, the marketplace stub turning a failed fetch into a
 * successful-looking answer.
 *
 * Here the cost is a wrong FACT rather than a missing one. A `!`-block became
 * the empty string, so a body reading `Current branch: !\`git branch\`` reached
 * the model as `Current branch: ` — indistinguishable from a command that
 * printed nothing, and a statement about the repository that is false. A
 * skill's own prose then tells the model to use tools it was never given
 * (`toolDefsFor` returns `[]`), which is the same shape `instructionsForChild`
 * was written for one subsystem over, and promises verification that
 * `checksFor` will never run.
 *
 * Lifted rather than written inline for the reason `run-fold.mjs` and
 * `code-search.ts` were: inline in `resolve()` it would have one caller and no
 * way to be asked a question.
 */

/** What an inert `!`-block leaves behind. Not the empty string, which reads as
 *  output. */
export const INERT_BLOCK = '[not run: this workspace is not trusted]';

export interface WithheldByTrust {
  /** `!`-blocks left unrun. */
  blocks: number;
  /** Tool definitions the skill declares and does not get. */
  tools: number;
  /** Checks the skill declares that will not run. */
  checks: number;
}

/**
 * One line for the model, or null when the gate took nothing.
 *
 * Silence when nothing was withheld is the point: a skill with no blocks, no
 * tools and no checks is unaffected by the gate, and a notice there would be
 * noise on every load in every untrusted folder.
 *
 * The recovery named is the user's, not the model's — the store lives outside
 * the workspace and the model cannot write it. What the model needs is to stop
 * reading a blank as an answer and to stop reaching for a tool it does not
 * have.
 */
export function trustNotice(root: string | null, withheld: WithheldByTrust): string | null {
  const parts: string[] = [];
  if (withheld.blocks > 0) {
    parts.push(`${withheld.blocks} shell block${withheld.blocks > 1 ? 's' : ''} did not run`);
  }
  if (withheld.tools > 0) {
    parts.push(
      `${withheld.tools} declared tool${withheld.tools > 1 ? 's are' : ' is'} not available`
    );
  }
  if (withheld.checks > 0) {
    parts.push(`${withheld.checks} check${withheld.checks > 1 ? 's' : ''} will not run`);
  }
  if (parts.length === 0) return null;

  // The advice names only what was actually withheld. A skill whose gate took
  // nothing but its checks must not be told about gaps it does not have, or
  // about tools it never declared — a notice that overstates is the same kind
  // of wrong fact as the blank it replaces.
  const advice: string[] = [];
  if (withheld.blocks > 0) advice.push('The gaps are not answers.');
  if (withheld.tools > 0) advice.push('Its tools are not callable.');

  const where = root ? `"${root}"` : 'this workspace';
  return (
    `[vellum] This skill ships inside ${where}, which has not been trusted to ` +
    `run its own code, so ${joinList(parts)}. ` +
    (advice.length > 0 ? `${advice.join(' ')} ` : '') +
    // Both routes, because this module is read on both hosts and naming only
    // the desktop's was an instruction that could not be followed on the CLI
    // — which had no route at all until `vellum trust` landed.
    'The user grants trust by reopening the folder and accepting the prompt, ' +
    'or by running `vellum trust add` in it.'
  );
}

function joinList(parts: string[]): string {
  if (parts.length === 1) return parts[0]!;
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]!}`;
}
