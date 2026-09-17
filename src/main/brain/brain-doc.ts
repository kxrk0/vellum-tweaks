import * as yaml from 'js-yaml';
import { createHash } from 'node:crypto';

/**
 * The brain's document format.
 *
 * A brain file is markdown the MODEL reads, not a page a person is meant to
 * browse: frontmatter for what the harness needs to reason about, and a flat
 * list of claims. One claim is one line, because a claim that needs a
 * paragraph is two claims.
 *
 *     ---
 *     section: seams
 *     generatedAt: 1757894400000
 *     model: gpt-oss:120b
 *     ---
 *     - Every file tool funnels through resolvePath. `src/main/workspace/service.ts:196` @a1b2c3
 *     - ModeId is mirrored in three files. `src/main/agent/modes.ts:12` @9f0e1d STALE
 *
 * The tail of each line is the ANCHOR: where the claim came from, and a hash
 * of what stood at that line when it was written. The hash is what makes the
 * brain refuse to lie — see `verifyAnchor`. It is six hex characters because
 * the model has to read past it on every claim and it is not addressing a
 * universe of documents, only the lines of one repository.
 */

/**
 * Every section is one a turn actually reads.
 *
 * `danger` and `commands` were written, counted and shown, and never reached
 * the model once: read-for-turn reads map, seams, decisions, pitfalls and
 * symbols, and nothing else ever opened the other two files. They were also
 * redundant on their own terms — `danger` crossed churn with fan-in, which is
 * exactly the pair buildVolatileContext already sends as "High-churn files"
 * and "core files"; and command labelling was measured with no gain, because
 * a model answers "how do I run the tests" by reading package.json once.
 * Removed 2026-09-17, with the count they were inflating.
 */
export type BrainSection = 'map' | 'seams' | 'decisions' | 'pitfalls' | 'symbols';

export const BRAIN_SECTIONS: BrainSection[] = ['map', 'seams', 'decisions', 'pitfalls', 'symbols'];

export interface BrainAnchor {
  /** Workspace-relative POSIX path. */
  path: string;
  /** 1-indexed line the claim was drawn from. */
  line: number;
  /** Short hash of that line's trimmed content at generation time. */
  hash: string;
}

export interface BrainClaim {
  /** One sentence. The thing the model is meant to know. */
  text: string;
  anchor: BrainAnchor | null;
  /** True once the anchored line stopped matching its hash. */
  stale: boolean;
}

export interface BrainDoc {
  section: BrainSection;
  /** Epoch ms. */
  generatedAt: number;
  /**
   * Which model produced the claims, so a later, better one can be told to
   * redo exactly the work a weaker one did. `null` for the deterministic
   * sections, which no model touched.
   */
  model: string | null;
  claims: BrainClaim[];
  /** Set when a section exists but was never distilled — so the absence is a
   *  recorded fact rather than something the reader has to infer. */
  note?: string;
}

/** Six hex characters of the line's trimmed content. */
export function hashLine(content: string): string {
  return createHash('sha256').update(content.trim()).digest('hex').slice(0, 6);
}

/** `text ... \`path:line\` @hash[ STALE]` — the anchor binds to the line end. */
const CLAIM_RE = /^-\s+(.+?)\s+`([^`]+):(\d+)`\s+@([0-9a-f]{6})(\s+STALE)?\s*$/;
/** A claim with nothing to anchor to (the deterministic sections). */
const BARE_CLAIM_RE = /^-\s+(.+?)\s*$/;

export function formatClaim(claim: BrainClaim): string {
  if (!claim.anchor) return `- ${claim.text}`;
  const { path, line, hash } = claim.anchor;
  return `- ${claim.text} \`${path}:${line}\` @${hash}${claim.stale ? ' STALE' : ''}`;
}

export function serializeBrainDoc(doc: BrainDoc): string {
  const meta: Record<string, unknown> = {
    section: doc.section,
    generatedAt: doc.generatedAt,
    model: doc.model,
  };
  if (doc.note) meta.note = doc.note;
  const front = yaml.dump(meta, { lineWidth: 0 }).trimEnd();
  const body = doc.claims.map(formatClaim).join('\n');
  return `---\n${front}\n---\n\n${body}${body ? '\n' : ''}`;
}

export function parseBrainDoc(raw: string, fallbackSection: BrainSection): BrainDoc {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  let meta: Record<string, unknown> = {};
  let body = raw;
  if (match) {
    try {
      const loaded = yaml.load(match[1] ?? '');
      if (loaded && typeof loaded === 'object') meta = loaded as Record<string, unknown>;
    } catch {
      // Malformed frontmatter — the claims below it are still worth reading.
    }
    body = match[2] ?? '';
  }

  const claims: BrainClaim[] = [];
  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith('- ')) continue;
    const anchored = line.match(CLAIM_RE);
    if (anchored) {
      claims.push({
        text: anchored[1]!.trim(),
        anchor: { path: anchored[2]!, line: Number(anchored[3]), hash: anchored[4]! },
        stale: Boolean(anchored[5]),
      });
      continue;
    }
    const bare = line.match(BARE_CLAIM_RE);
    if (bare) claims.push({ text: bare[1]!.trim(), anchor: null, stale: false });
  }

  const section = BRAIN_SECTIONS.includes(meta.section as BrainSection)
    ? (meta.section as BrainSection)
    : fallbackSection;

  return {
    section,
    generatedAt: typeof meta.generatedAt === 'number' ? meta.generatedAt : 0,
    model: typeof meta.model === 'string' ? meta.model : null,
    claims,
    ...(typeof meta.note === 'string' ? { note: meta.note } : {}),
  };
}
