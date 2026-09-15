import type { PromptFamilyId } from '../providers/model-profile';
import type { BrainClaim, BrainDoc, BrainSection } from './brain-doc';
import { verifyClaim } from './anchors';
import { enrichWithPaths } from './enrich';

/**
 * Tier 1 — the half a model has to write, run on the model the user is
 * already working with.
 *
 * That choice (user call) is what shapes everything here. The models this
 * harness actually sees are the open-weights tier: measured over 500
 * requests, this setup is 100% Ollama Cloud and OpenRouter, and those models
 * are the ones that type tool calls as prose and send six-character SEARCH
 * markers. So the contract with them is not "please be accurate" — it is a
 * gate they cannot talk their way past. Every claim must quote the line it
 * came from; the quote is checked against the file on disk; a claim whose
 * quote does not hold is dropped before it is ever written.
 *
 * The prompt goes through the same family split as the agent loop
 * (anthropic terse / openai stepwise / generic spelled-out) rather than a
 * bespoke one, because the reason that split exists — Claude degrades when
 * over-specified, open weights fail without the exact output shape — applies
 * here exactly as it does there.
 */

/** Lines of one file handed to the model in a single pass. */
export const MAX_TARGET_LINES = 320;
/**
 * And a character ceiling on top of it, because a line is not a unit of size.
 * Measured on this repo: 320 lines of CLAUDE.md is 52,923 characters — the
 * document is written in paragraphs, so a line budget that suits source code
 * lets one target eat 13k tokens of the build. 20k characters is ~5k tokens,
 * reaches past the architecture section and the IPC rule on this repo, and
 * keeps a ten-target build inside a sane prompt.
 */
export const MAX_TARGET_CHARS = 20_000;

/** The lines of a target the model actually sees, under both ceilings. */
export function windowOf(lines: string[]): { shown: string[]; cutLines: number } {
  const shown: string[] = [];
  let chars = 0;
  for (const line of lines.slice(0, MAX_TARGET_LINES)) {
    chars += line.length + 1;
    if (chars > MAX_TARGET_CHARS) break;
    shown.push(line);
  }
  return { shown, cutLines: lines.length - shown.length };
}

export interface DistillTarget {
  path: string;
  lines: string[];
}

export interface DistillDeps {
  /** Current content of a workspace-relative file, or null if it is gone. */
  readFileLines(relPath: string): Promise<string[] | null>;
  /** One non-streaming turn on the ACTIVE provider and model. */
  callModel(system: string, user: string): Promise<string>;
  /** Written into the doc so a better model can later redo a weaker one's work. */
  model: string;
  family: PromptFamilyId;
  now(): number;
}

const SHAPE = [
  'CLAIM: <one sentence, present tense, no hedging>',
  'FILE: <workspace-relative path>',
  'LINE: <1-based line number>',
  'QUOTE: <that line, copied exactly>',
].join('\n');

const SECTION_BRIEF: Record<'seams' | 'decisions', string> = {
  seams:
    'Rules that bite. An invariant the code enforces, a chokepoint every call goes ' +
    'through, a place where one change demands another. Not what a function does — ' +
    'a reader can see that. What someone editing this would get wrong.',
  decisions:
    'Choices with a reason. Something chosen over an alternative, something removed ' +
    'on purpose, a constraint the code obeys for a reason outside itself. Only when ' +
    'the reason is visible in the file — never guessed from the name.',
};

/**
 * A claim has to be the WHOLE rule.
 *
 * Measured 2026-09-15: asked for "one sentence", the model returned
 * "Adding a new IPC channel requires defining its constant in ipc-channels.ts"
 * — true, and useless, because the reason that rule exists is the three other
 * files it did not name. A fragment of a rule reads like the rule and leaves
 * the reader exactly as wrong as before. The example is deliberately from a
 * project this repository is not, so it is a shape to follow and not text to
 * copy.
 */
const COMPLETENESS = [
  'Each CLAIM must carry the WHOLE rule: every file, every name, every consequence it mentions.',
  'A rule stated halfway is worse than no rule, because it reads complete.',
  'A rule usually runs across SEVERAL CONSECUTIVE LINES. Read the lines after the one you cite,',
  'fold everything they add into the same CLAIM, and anchor at the first line of the rule.',
  'Too thin:  "Migrations live in db/migrations."',
  'Complete:  "A migration needs a file in db/migrations AND an entry in schema.ts; the build does not check that the two agree."',
].join('\n');

/** Enough to be worth a build; few enough that the model stays specific. */
const CLAIM_TARGET = 12;

export function buildDistillPrompt(section: 'seams' | 'decisions', family: PromptFamilyId): string {
  const brief = SECTION_BRIEF[section];
  if (family === 'anthropic') {
    return (
      `Extract up to ${CLAIM_TARGET} ${section} from the files given.\n\n${brief}\n\n${COMPLETENESS}\n\n` +
      `One block per claim, exactly:\n${SHAPE}\n\n` +
      'QUOTE must be text copied from that line. A claim you cannot anchor to a line you quote is a claim you must not make. ' +
      'Nothing is better than something invented — return no blocks if the files carry none.'
    );
  }
  if (family === 'openai') {
    return (
      `Extract up to ${CLAIM_TARGET} ${section} from the files given.\n\n${brief}\n\n${COMPLETENESS}\n\n` +
      'Work in this order. 1. Read the numbered lines. 2. Find the lines that carry a rule or a reason. ' +
      '3. For each, write one block. 4. Before writing QUOTE, copy the line from the input — do not retype it from memory.\n\n' +
      `Each block, exactly:\n${SHAPE}\n\n` +
      'Blocks are separated by one blank line. No preamble, no numbering, no markdown. ' +
      'If nothing in these files carries a rule or a reason, output nothing at all.'
    );
  }
  return (
    `Your job: read the files below and extract up to ${CLAIM_TARGET} ${section}.\n\n${brief}\n\n${COMPLETENESS}\n\n` +
    'Each line of the input starts with its line number and a tab, like this:\n' +
    '12\tconst MAX = 5;\n' +
    'The number is NOT part of the line. Do not include it in QUOTE.\n\n' +
    `Output one block per claim. A block is exactly four lines, in this order:\n${SHAPE}\n\n` +
    'Put one blank line between blocks. Do not write anything else — no introduction, ' +
    'no summary, no bullet points, no code fences, no numbering.\n\n' +
    'Rules you must follow:\n' +
    '- QUOTE must be text copied from the input exactly. Copy a phrase of at least 24 characters from that line; do not retype it from memory.\n' +
    '- LINE must be the number shown at the start of the line you copied.\n' +
    '- FILE must be one of the paths given below, copied exactly.\n' +
    '- If you cannot point at a line, do not make the claim.\n' +
    '- If the files contain nothing worth claiming, output nothing.'
  );
}

/** Numbered so the model has a number to cite and a line to copy. */
export function renderTargets(targets: DistillTarget[]): string {
  return targets
    .map((t) => {
      const { shown, cutLines } = windowOf(t.lines);
      const body = shown.map((line, i) => `${i + 1}\t${line}`).join('\n');
      const cut = cutLines > 0 ? `\n… ${cutLines} more lines not shown` : '';
      return `FILE ${t.path}\n${body}${cut}`;
    })
    .join('\n\n');
}

interface RawBlock {
  claim: string;
  file: string;
  line: number;
  quote: string;
}

/**
 * Parse the model's blocks. Deliberately forgiving about everything except
 * the four field names: a weak model will fence the output, number the
 * blocks, or put them back to back without a blank line, and none of that
 * changes whether the claim is true. What it is NOT forgiving about is a
 * missing field — an unanchored claim has nothing to check.
 */
export function parseDistillOutput(raw: string): RawBlock[] {
  const text = raw.replace(/^```[^\n]*\n?|```$/gm, '');
  const blocks: RawBlock[] = [];
  // A quote is one line by construction, so the block ends where that line
  // does. Matching to the NEXT block instead needs a trailing newline the
  // last block does not have, which silently drops every single-claim answer.
  const re =
    /CLAIM:[ \t]*([^\r\n]+)\r?\n\s*FILE:[ \t]*([^\r\n]+)\r?\n\s*LINE:[ \t]*(\d+)[^\S\r\n]*\r?\n[^\S\r\n]*QUOTE:[ \t]?([^\r\n]*)/g;
  for (const m of text.matchAll(re)) {
    const line = Number(m[3]);
    if (!Number.isFinite(line) || line < 1) continue;
    blocks.push({
      claim: m[1]!.trim(),
      file: m[2]!.trim().replace(/^[`'"]|[`'"]$/g, ''),
      line,
      quote: m[4] ?? '',
    });
  }
  return blocks;
}

export interface DistillResult {
  doc: BrainDoc;
  /** How many the model offered and how many survived the gate — the only
   *  honest measure of whether this model can do this job on this repo. */
  offered: number;
  kept: number;
}

export async function distill(
  section: 'seams' | 'decisions',
  targets: DistillTarget[],
  deps: DistillDeps
): Promise<DistillResult> {
  const emptyDoc = (note: string): BrainDoc => ({
    section: section as BrainSection,
    generatedAt: deps.now(),
    model: deps.model,
    claims: [],
    note,
  });

  if (targets.length === 0) return { doc: emptyDoc('no targets to read'), offered: 0, kept: 0 };

  const raw = await deps.callModel(
    buildDistillPrompt(section, deps.family),
    renderTargets(targets)
  );
  const blocks = parseDistillOutput(raw);

  // Markdown is prose; a rule in it names its files in the lines around it.
  const enrichProse = targets.every((t) => /\.mdx?$/i.test(t.path));

  // One read per distinct file, not per claim.
  const cache = new Map<string, string[] | null>();
  for (const t of targets) cache.set(t.path, t.lines);

  const claims: BrainClaim[] = [];
  const seen = new Set<string>();
  for (const block of blocks) {
    let lines = cache.get(block.file);
    if (lines === undefined) {
      lines = await deps.readFileLines(block.file);
      cache.set(block.file, lines);
    }
    const anchor = verifyClaim(block.quote, block.file, block.line, lines);
    if (!anchor) continue;
    const key = `${anchor.path}:${anchor.line}:${block.claim}`;
    if (seen.has(key)) continue;
    seen.add(key);
    // Only prose is enriched. In code the paths in view are imports, and an
    // import list says nothing about the rule the claim is making.
    const text = enrichProse
      ? enrichWithPaths(block.claim, lines ?? [], anchor.line)
      : block.claim;
    claims.push({ text, anchor, stale: false });
  }

  const doc: BrainDoc = {
    section: section as BrainSection,
    generatedAt: deps.now(),
    model: deps.model,
    claims,
    ...(claims.length === 0
      ? { note: blocks.length ? 'the model made claims it could not anchor' : 'the model found nothing to claim' }
      : {}),
  };
  return { doc, offered: blocks.length, kept: claims.length };
}
