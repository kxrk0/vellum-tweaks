import type { PromptFamilyId } from '../providers/model-profile';

/**
 * One sentence per subsystem — the guide's voice.
 *
 * The map without this is a directory listing: `src/main/providers — 31 files
 * · entry types.ts · Role, ContentBlock, TextOrImage`. A reader who does not
 * already know the repository has to infer the subsystem from three type
 * names. "Talks to every model vendor and translates their wire formats to
 * one shape" is the same line's worth of tokens and says it outright.
 *
 * Deliberately NOT anchored like the other distilled claims. A purpose is a
 * summary of a directory, not a statement about a line, and forcing it
 * through the quote gate would mean quoting one arbitrary line of one
 * arbitrary file as though the sentence came from there. The honesty
 * mechanism here is a different one: a purpose is only kept for a directory
 * that exists and whose entry file the model was actually shown.
 */

export interface PurposeTarget {
  dir: string;
  entryPath: string;
  /** The first lines of the entry file — usually its header comment. */
  head: string[];
  /**
   * The other file names in the directory.
   *
   * Without them the model describes the ENTRY FILE and calls it the
   * directory: shown only `modes.ts`, it said `src/main/agent` "loads and
   * dispatches sub-agent definitions", which is one file's job and not the
   * subsystem's. The names are the cheapest possible picture of the shape —
   * `agent.ts compactor.ts file-state-tracker.ts …` says what the place is
   * about in a way one header comment cannot.
   */
  siblings: string[];
}

/** Enough context to say what a file is for; not enough to read it. */
export const PURPOSE_HEAD_LINES = 40;
/** Enough names to see the shape of a directory without listing a tree. */
const MAX_SIBLINGS = 18;

const SHAPE = 'DIR: <directory, copied exactly>\nPURPOSE: <one sentence, under 90 characters>';

export function buildPurposePrompt(family: PromptFamilyId): string {
  const brief =
    'For each directory below, write what that part of the codebase is FOR. ' +
    'Judge it by the FILES list — the whole directory — not by the one entry file shown. ' +
    'Not what its files are called — what job it does for the rest of the program. ' +
    'Present tense, no hedging, under 90 characters.';
  if (family === 'anthropic') {
    return `${brief}\n\nOne block per directory, exactly:\n${SHAPE}\n\nSkip any directory you cannot describe from what is shown.`;
  }
  if (family === 'openai') {
    return (
      `${brief}\n\n1. Read the directory name and the head of its entry file. 2. Write one block per directory.\n\n` +
      `Each block, exactly:\n${SHAPE}\n\nBlocks separated by a blank line. No preamble, no markdown, no numbering.`
    );
  }
  return (
    `${brief}\n\nOutput one block per directory. A block is exactly two lines:\n${SHAPE}\n\n` +
    'Put one blank line between blocks. Do not write anything else — no introduction, no summary, ' +
    'no bullet points, no code fences.\n' +
    'DIR must be copied exactly from the input. If you cannot say what a directory is for, leave it out.'
  );
}

export function renderPurposeTargets(targets: PurposeTarget[]): string {
  return targets
    .map(
      (t) =>
        `## ${t.dir}\n` +
        `files: ${t.siblings.slice(0, MAX_SIBLINGS).join(' ')}\n` +
        `entry: ${t.entryPath}\n${t.head.slice(0, PURPOSE_HEAD_LINES).join('\n')}`
    )
    .join('\n\n');
}

/** `DIR: x` / `PURPOSE: y` blocks, forgiving of everything but the two labels. */
export function parsePurposes(raw: string, known: string[]): Record<string, string> {
  const valid = new Set(known);
  const out: Record<string, string> = {};
  // The colon is optional. Measured 2026-09-15: the input labelled each block
  // `DIR <dir>` and the model echoed THAT back instead of the `DIR:` the
  // instructions asked for — every purpose was discarded by a parser that was
  // right about the contract and wrong about what a model does when the
  // nearest example contradicts the rule. The input labels are `## <dir>` now
  // so the two shapes cannot collide again, and this reads either.
  const re = /DIR:?[ \t]+([^\r\n]+)\r?\n\s*PURPOSE:?[ \t]+([^\r\n]+)/g;
  for (const m of raw.replace(/^```[^\n]*\n?|```$/gm, '').matchAll(re)) {
    const dir = m[1]!.trim().replace(/^[`'"]|[`'"]$/g, '');
    const purpose = m[2]!.trim().replace(/\s+/g, ' ');
    // A purpose for a directory that was not asked about is a purpose for a
    // directory the model invented.
    if (!valid.has(dir) || out[dir]) continue;
    out[dir] = purpose.length > 110 ? `${purpose.slice(0, 107)}…` : purpose;
  }
  return out;
}
