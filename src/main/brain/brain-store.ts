import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { BrainSectionId, BrainSectionStatus, BrainSectionView, BrainStatus, BrainBuildEstimate, BrainBuildReport } from '@shared/types';
import type { DependencyGraph } from '../dependency-graph/parser';
import type { PromptFamilyId } from '../providers/model-profile';
import {
  BRAIN_SECTIONS,
  type BrainClaim,
  parseBrainDoc,
  serializeBrainDoc,
  type BrainDoc,
  type BrainSection,
  hashLine,
} from './brain-doc';
import { refreshClaim } from './anchors';
import { selectDocNotes, selectNotes } from './notes';
import { buildMap, buildPitfalls, emptyDistilled, entryRank, renderMapForPrompt, type SurveyInput } from './survey';
import { distill, windowOf, type DistillTarget } from './distiller';
import { scanFile, toClaims } from './symbols';
import {
  buildPurposePrompt,
  parsePurposes,
  renderPurposeTargets,
  PURPOSE_HEAD_LINES,
  type PurposeTarget,
} from './purposes';

/**
 * Where the brain lives and how it is kept honest.
 *
 * `.vellum/brain/<section>.md`, inside the workspace, so it travels with the
 * repository and shows up in a diff like anything else. Writing it is a
 * deliberate act (the caller routes it through the diff queue); nothing here
 * commits, and nothing here writes outside this one directory.
 */

const BRAIN_DIR = path.join('.vellum', 'brain');
/** Files the distiller is handed in one build. The ceiling is attention, not
 *  cost: a model asked about forty files answers about four. */
const MAX_DISTILL_TARGETS = 10;
/**
 * How far the last-resort scan looks. It only runs for a project with no git
 * history AND no parsable imports, which is a small folder far more often than
 * not — but "far more often than not" is not a bound, so here is one.
 */
const MAX_FALLBACK_SCAN = 60;
/** A note the user writes is one claim: a sentence, the size a distilled one is held to. */
export const MAX_NOTE_CHARS = 400;
/**
 * Extensions that can carry a rule worth anchoring. A `.json` fixture has no
 * seam in it and distilling one produces a sentence about sample data; the
 * point of the fallback is to find the files a maintainer wrote FOR a reader.
 */
const DISTILLABLE = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs',
  '.py', '.go', '.rs', '.rb', '.java', '.kt', '.swift', '.cs', '.php',
  '.c', '.h', '.cc', '.cpp', '.hpp',
  '.sh', '.sql', '.md',
]);
/** Below this, a section is a bad sample rather than an empty repository. */
const MIN_CLAIMS_PER_SECTION = 4;
/**
 * The documents a maintainer wrote for whoever comes next. Read before any
 * source file, because what they carry is exactly what cannot be recovered by
 * reading code — and both are already conventions this agent honours
 * elsewhere (agent/claudemd-loader.ts loads the same pair).
 */
const PROJECT_DOCS = ['CLAUDE.md', 'AGENTS.md'];

export interface BrainDeps {
  /** Absolute workspace root, or null when no folder is bound. */
  root(): string | null;
  graph(): DependencyGraph | null;
  /** Commits per workspace-relative path, over the churn window. */
  churn(): Promise<Map<string, number>>;
  /** Manifest scripts and how they are run. */
  /** The model the user is working with right now — `null` when none is configured. */
  activeModel(): { model: string; family: PromptFamilyId } | null;
  /** One non-streaming turn on that model. */
  callModel(system: string, user: string): Promise<string>;
  /** Every source file the workspace can see, for the symbol index. */
  sourceFiles?(): Promise<string[]>;
  /** Recurring tool faults seen in this workspace. Empty in a headless run —
   *  the CLI keeps no metrics store, and an empty section says so. */
  faultShapes?(): Array<{ tool: string; shape: string; count: number }>;
  now(): number;
}

function sectionFile(root: string, section: BrainSection): string {
  return path.join(root, BRAIN_DIR, `${section}.md`);
}

export class BrainStore {
  constructor(private deps: BrainDeps) {}

  private async readDoc(root: string, section: BrainSection): Promise<BrainDoc | null> {
    try {
      const raw = await fs.readFile(sectionFile(root, section), 'utf-8');
      return parseBrainDoc(raw, section);
    } catch {
      return null;
    }
  }

  private async writeDoc(root: string, doc: BrainDoc): Promise<void> {
    const file = sectionFile(root, doc.section);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, serializeBrainDoc(doc), 'utf-8');
  }

  /**
   * Add claims the user accepted to a section — lessons from a landed task
   * (brain/lessons.ts). A claim already there by the same text is not
   * added twice. Returns how many were added.
   */
  async appendClaims(section: 'pitfalls' | 'decisions', claims: readonly BrainClaim[]): Promise<number> {
    const root = this.deps.root();
    if (!root) throw new Error('No workspace folder open — open a project first.');
    let doc: BrainDoc;
    try {
      doc = parseBrainDoc(await fs.readFile(sectionFile(root, section), 'utf-8'), section);
    } catch {
      doc = { section, generatedAt: this.deps.now(), model: null, claims: [] };
    }
    const known = new Set(doc.claims.map((c) => c.text));
    const fresh = claims.filter((c) => !known.has(c.text));
    if (fresh.length === 0) return 0;
    await this.writeDoc(root, { ...doc, claims: [...doc.claims, ...fresh] });
    return fresh.length;
  }

  /**
   * Take one claim out of its section — the user says it is wrong. A wrong
   * claim is worse than none: every turn reads it. Returns whether one went.
   */
  async removeClaim(section: BrainSectionId, text: string): Promise<boolean> {
    const root = this.deps.root();
    if (!root) throw new Error('No workspace folder open — open a project first.');
    if (!(BRAIN_SECTIONS as readonly string[]).includes(section)) throw new Error(`No Marginalia section named "${section}".`);
    const doc = await this.readDoc(root, section as BrainSection);
    if (!doc) return false;
    const at = doc.claims.findIndex((c) => c.text === text);
    if (at < 0) return false;
    await this.writeDoc(root, { ...doc, claims: doc.claims.filter((_, i) => i !== at) });
    return true;
  }

  /**
   * A pitfall or a decision the user writes themselves, anchored to the line
   * it is about when they name one — the same anchor a distilled claim has,
   * so it goes stale the same way when that line moves.
   */
  async addNote(section: 'pitfalls' | 'decisions', text: string, at?: { path: string; line: number }): Promise<number> {
    const root = this.deps.root();
    if (!root) throw new Error('No workspace folder open — open a project first.');
    const clean = text.trim().replace(/\s+/g, ' ');
    if (!clean) throw new Error('Write the note first.');
    if (clean.length > MAX_NOTE_CHARS) throw new Error(`A note is at most ${MAX_NOTE_CHARS} characters — one sentence.`);
    let anchor: BrainClaim['anchor'] = null;
    if (at) {
      const rel = at.path.replace(/\\/g, '/').replace(/^\.\//, '');
      const abs = path.resolve(root, rel);
      if (path.relative(root, abs).startsWith('..') || path.isAbsolute(path.relative(root, abs))) {
        throw new Error(`${at.path} is outside this project.`);
      }
      const lines = await this.readLines(root, rel);
      if (!lines) throw new Error(`${rel} could not be read.`);
      if (!Number.isInteger(at.line) || at.line < 1 || at.line > lines.length) throw new Error(`${rel} has no line ${at.line}.`);
      anchor = { path: rel, line: at.line, hash: hashLine(lines[at.line - 1]!) };
    }
    return this.appendClaims(section, [{ text: clean, anchor, stale: false }]);
  }

  private async readLines(root: string, relPath: string): Promise<string[] | null> {
    try {
      const raw = await fs.readFile(path.join(root, relPath), 'utf-8');
      return raw.split(/\r?\n/);
    } catch {
      return null;
    }
  }

  /** Every section with its claims, for the Marginalia panel to read. */
  async read(): Promise<BrainSectionView[]> {
    const root = this.deps.root();
    if (!root) return [];
    const out: BrainSectionView[] = [];
    for (const section of BRAIN_SECTIONS) {
      const doc = await this.readDoc(root, section);
      if (!doc) continue;
      out.push({
        section,
        generatedAt: doc.generatedAt,
        model: doc.model,
        note: doc.note ?? null,
        claims: doc.claims.map((c) => ({ text: c.text, path: c.anchor?.path ?? null, line: c.anchor?.line ?? null, stale: c.stale })),
      });
    }
    return out;
  }

  /** Every section's shape, for the UI and for `/brain`. */
  async status(): Promise<BrainStatus> {
    const root = this.deps.root();
    if (!root) return { exists: false, sections: [], staleTotal: 0 };
    const sections: BrainSectionStatus[] = [];
    let staleTotal = 0;
    for (const section of BRAIN_SECTIONS) {
      const doc = await this.readDoc(root, section);
      if (!doc) continue;
      const stale = doc.claims.filter((c) => c.stale).length;
      staleTotal += stale;
      sections.push({
        section,
        claims: doc.claims.length,
        stale,
        generatedAt: doc.generatedAt,
        model: doc.model,
        note: doc.note ?? null,
      });
    }
    return { exists: sections.length > 0, sections, staleTotal };
  }

  /**
   * What a build would read, before it reads it. The user is told the size of
   * the thing they are about to pay for — and with no model configured, told
   * that the deterministic half still runs.
   */
  async estimate(): Promise<BrainBuildEstimate> {
    const root = this.deps.root();
    const active = this.deps.activeModel();
    if (!root) return { targets: [], approxInputTokens: 0, files: 0, model: null, deterministicOnly: true };
    const files = ((await this.deps.sourceFiles?.()) ?? []).length;
    const targets = await this.pickTargets(root);
    // Four characters to the token, the same estimator the context gauge uses.
    const approxInputTokens = targets.reduce((sum, t) => sum + Math.ceil(t.chars / 4), 0);
    return {
      targets: targets.map((t) => t.path),
      approxInputTokens,
      files,
      model: active?.model ?? null,
      deterministicOnly: !active,
    };
  }

  /**
   * The files worth a model's attention: churn crossed with fan-in, the same
   * ranking the danger section publishes, because "most likely to be edited
   * and most depended upon" is the same question as "where does a reader most
   * need to be told the rule".
   */
  private async pickTargets(root: string): Promise<Array<{ path: string; chars: number }>> {
    const picked: Array<{ path: string; chars: number }> = [];
    const taken = new Set<string>();

    // The project's own instructions go FIRST, and they are the reason the
    // distilled sections exist at all.
    //
    // A seam like "a new IPC channel needs four edits, and type-check catches
    // none of them" is not in any one file — it is in the document a
    // maintainer wrote precisely because the code cannot say it. Measured
    // 2026-09-15: the eval task that asks exactly that failed 6 times out of 6
    // in both conditions, because nothing in the harness put that knowledge in
    // front of the model. Reading the hot files can never produce it.
    //
    // These documents are also where the cost is: this repo's CLAUDE.md is
    // ~30k tokens and the desktop app injects it WHOLE into every request.
    // Twenty anchored one-line claims, delivered only for the paths a turn
    // touches, is the same knowledge for a fraction of the bill.
    for (const doc of PROJECT_DOCS) {
      const lines = await this.readLines(root, doc);
      if (!lines) continue;
      taken.add(doc);
      picked.push({ path: doc, chars: windowOf(lines).shown.join('\n').length });
    }

    const graph = this.deps.graph();
    const churn = await this.deps.churn();
    const deg = new Map<string, number>();
    if (graph) for (const e of graph.edges) deg.set(e.to, (deg.get(e.to) ?? 0) + 1);

    const candidates = new Map<string, number>();
    for (const [file, commits] of churn) {
      candidates.set(file, commits * (1 + (deg.get(file) ?? 0)));
    }
    // A repo with no history still has a shape: fall back to pure fan-in.
    if (candidates.size === 0) for (const [file, d] of deg) candidates.set(file, d);
    // And a project with neither — no git, and no source the import parser can
    // read — still has files. Without this the whole tier-1 half distilled
    // nothing at all and the estimate offered a build that read zero files
    // (user screenshot 2026-09-15). Ranked by the name a reader opens first,
    // because with no history and no graph the name is the only signal left.
    if (candidates.size === 0) {
      const files = (await this.deps.sourceFiles?.()) ?? [];
      const readable = files
        .filter((f) => DISTILLABLE.has(path.extname(f).toLowerCase()))
        .sort((a, b) => entryRank(a) - entryRank(b) || a.localeCompare(b))
        .slice(0, MAX_FALLBACK_SCAN);
      for (const [i, file] of readable.entries()) candidates.set(file, readable.length - i);
    }

    const ranked = [...candidates.entries()].sort((a, b) => b[1] - a[1]);
    for (const [file] of ranked) {
      if (picked.length >= MAX_DISTILL_TARGETS) break;
      if (taken.has(file)) continue;
      const lines = await this.readLines(root, file);
      if (!lines) continue;
      picked.push({ path: file, chars: windowOf(lines).shown.join('\n').length });
    }
    return picked;
  }

  /**
   * Build the brain. Tier 0 always runs and always lands; tier 1 runs only
   * when a model is configured, and its failure leaves the deterministic half
   * standing rather than rolling the whole thing back — half a brain that
   * says which half it is beats none.
   */
  async build(opts: { signal?: AbortSignal } = {}): Promise<BrainBuildReport> {
    const signal = opts.signal;
    const root = this.deps.root();
    if (!root) throw new Error('No workspace folder open — open a project first.');

    const now = this.deps.now();
    const input: SurveyInput = {
      graph: this.deps.graph(),
      files: (await this.deps.sourceFiles?.()) ?? [],
      churn: await this.deps.churn(),
      now,
    };

    await this.writeDoc(root, buildMap(input));
    await this.writeDoc(root, buildPitfalls(this.deps.faultShapes?.() ?? [], now));
    await this.writeDoc(root, await this.buildSymbols(root, now));

    const active = this.deps.activeModel();
    if (!active) {
      const empty = emptyDistilled(now, 'no model configured — run the build again with a provider set up');
      await this.writeDoc(root, empty.seams);
      await this.writeDoc(root, empty.decisions);
      return { deterministicOnly: true, model: null, offered: 0, kept: 0, sections: await this.sectionCounts(root) };
    }

    const picked = await this.pickTargets(root);
    const targets: DistillTarget[] = [];
    for (const p of picked) {
      const lines = await this.readLines(root, p.path);
      if (lines) targets.push({ path: p.path, lines });
    }

    // Documents and code are distilled SEPARATELY, and that is not tidiness.
    //
    // One call over all ten targets gives the model a single budget of claims
    // to spend, and the project's own docs then compete for it against ten
    // source files. Measured 2026-09-15, across three builds of this repo: the
    // rule that answers the IPC eval task was extracted in one build and
    // missing from the next, and the task went 6/6 to 0/3 on nothing but that.
    // A feature whose value depends on which claims a sampling model happened
    // to pick is not a feature. Two calls, two budgets, and the knowledge a
    // maintainer wrote down is always asked for on its own.
    const docTargets = targets.filter((t) => PROJECT_DOCS.includes(t.path));
    const codeTargets = targets.filter((t) => !PROJECT_DOCS.includes(t.path));

    let offered = 0;
    let kept = 0;
    for (const section of ['seams', 'decisions'] as const) {
      if (signal?.aborted) break;
      const claims: BrainClaim[] = [];
      let note: string | undefined;
      // A thin section gets one more ask. The distiller's yield on a sampling
      // model ranges 23-31 claims out of ~46 offered across builds of this
      // repo, and the spread is not in what the files contain — it is in what
      // the model happened to pick that time. One retry is cheap against a
      // build that runs once per repository, and it only happens when the
      // first pass came back nearly empty.
      const groups = [docTargets, codeTargets];
      for (const group of groups) {
        if (group.length === 0) continue;
        if (signal?.aborted) break;
        const result = await distill(section, group, {
          readFileLines: (rel) => this.readLines(root, rel),
          callModel: this.deps.callModel,
          model: active.model,
          family: active.family,
          now: this.deps.now,
        });
        offered += result.offered;
        kept += result.kept;
        // One claim per anchored line. Two passes over the same rule produce
        // two paraphrases of it, and a reader charged twice for one line is
        // being charged for the model's indecision — keep the fuller one.
        for (const claim of result.doc.claims) {
          const key = `${claim.anchor?.path}:${claim.anchor?.line}`;
          const at = claims.findIndex((c) => `${c.anchor?.path}:${c.anchor?.line}` === key);
          if (at === -1) claims.push(claim);
          else if (claim.text.length > claims[at]!.text.length) claims[at] = claim;
        }
        if (result.doc.note && claims.length === 0) note = result.doc.note;
      }

      if (claims.length < MIN_CLAIMS_PER_SECTION && !signal?.aborted) {
        for (const group of groups) {
          if (group.length === 0) continue;
          const retry = await distill(section, group, {
            readFileLines: (rel) => this.readLines(root, rel),
            callModel: this.deps.callModel,
            model: active.model,
            family: active.family,
            now: this.deps.now,
          });
          offered += retry.offered;
          for (const claim of retry.doc.claims) {
            const key = `${claim.anchor?.path}:${claim.anchor?.line}`;
            const at = claims.findIndex((c) => `${c.anchor?.path}:${c.anchor?.line}` === key);
            if (at === -1) {
              claims.push(claim);
              kept++;
            } else if (claim.text.length > claims[at]!.text.length) {
              claims[at] = claim;
            }
          }
        }
      }
      await this.writeDoc(root, {
        section,
        generatedAt: this.deps.now(),
        model: active.model,
        claims,
        ...(claims.length === 0 && note ? { note } : {}),
      });
    }

    // The map is rewritten last, with a sentence per subsystem. It is written
    // once already above, so a build whose purpose pass fails still leaves a
    // map behind — the guide degrades to a directory listing rather than to
    // nothing.
    if (!signal?.aborted) {
      const purposes = await this.distilPurposes(root, input);
      if (Object.keys(purposes).length > 0) {
        await this.writeDoc(root, buildMap({ ...input, purposes }));
      }
    }

    return { deterministicOnly: false, model: active.model, offered, kept, sections: await this.sectionCounts(root) };
  }

  /**
   * One sentence per subsystem, from the model.
   *
   * The directories are the map's own — whatever `buildMap` chose to show,
   * which is already ranked and already capped — so this never describes a
   * corner of the repository nobody is going to be told about.
   */
  private async distilPurposes(root: string, input: SurveyInput): Promise<Record<string, string>> {
    const active = this.deps.activeModel();
    if (!active) return {};
    const map = buildMap(input);
    const dirs = map.claims.map((c) => c.text.split(' — ')[0]!.trim()).filter(Boolean);
    if (dirs.length === 0) return {};

    const graph = input.graph;
    const targets: PurposeTarget[] = [];
    for (const dir of dirs) {
      const entry = graph?.nodes.find((n) => n.id.startsWith(`${dir}/`) && !n.id.slice(dir.length + 1).includes('/'));
      if (!entry) continue;
      const lines = await this.readLines(root, entry.id);
      if (!lines) continue;
      const siblings = (graph?.nodes ?? [])
        .filter((n) => n.id.startsWith(`${dir}/`) && !n.id.slice(dir.length + 1).includes('/'))
        .map((n) => n.id.slice(dir.length + 1));
      targets.push({ dir, entryPath: entry.id, head: lines.slice(0, PURPOSE_HEAD_LINES), siblings });
    }
    if (targets.length === 0) return {};

    try {
      const raw = await this.deps.callModel(
        buildPurposePrompt(active.family),
        renderPurposeTargets(targets)
      );
      return parsePurposes(raw, dirs);
    } catch {
      // A failed purpose pass costs the map its sentences and nothing else.
      return {};
    }
  }

  /**
   * Every declaration in the workspace, anchored to its line.
   *
   * Deterministic, so it costs no model call, and anchored, so the existing
   * refresh re-finds a symbol whose line moved and marks one whose
   * declaration changed. It is the largest section by far and the only one
   * never rendered into a prompt whole — `selectSymbols` answers from it per
   * request.
   */
  private async buildSymbols(root: string, now: number): Promise<BrainDoc> {
    const files = (await this.deps.sourceFiles?.()) ?? [];
    if (files.length === 0) {
      return {
        section: 'symbols',
        generatedAt: now,
        model: null,
        claims: [],
        note: 'no source files were listed for this workspace',
      };
    }
    const hits = [];
    for (const rel of files) {
      if (!/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(rel)) continue;
      if (/\.(test|spec|bench)\./.test(rel)) continue;
      const lines = await this.readLines(root, rel);
      if (lines) hits.push(...scanFile(rel, lines));
    }
    return { section: 'symbols', generatedAt: now, model: null, claims: toClaims(hits) };
  }

  private async sectionCounts(root: string): Promise<BrainSectionStatus[]> {
    const out: BrainSectionStatus[] = [];
    for (const section of BRAIN_SECTIONS) {
      const doc = await this.readDoc(root, section);
      if (!doc) continue;
      out.push({
        section,
        claims: doc.claims.length,
        stale: doc.claims.filter((c) => c.stale).length,
        generatedAt: doc.generatedAt,
        model: doc.model,
        note: doc.note ?? null,
      });
    }
    return out;
  }

  /**
   * Re-check every anchor. A claim whose line only moved is re-anchored in
   * place; a claim whose line changed is marked, not deleted — the text is
   * what a later re-distillation needs in order to know what to look for
   * again. Returns what moved and what decayed so a caller can say so.
   */
  async refresh(): Promise<{ reanchored: number; stale: number; cleared: number }> {
    const root = this.deps.root();
    if (!root) return { reanchored: 0, stale: 0, cleared: 0 };
    const fileCache = new Map<string, string[] | null>();
    let reanchored = 0;
    let stale = 0;
    let cleared = 0;

    for (const section of BRAIN_SECTIONS) {
      const doc = await this.readDoc(root, section);
      if (!doc || doc.claims.length === 0) continue;
      let changed = false;
      const claims = [];
      for (const claim of doc.claims) {
        if (!claim.anchor) {
          claims.push(claim);
          continue;
        }
        let lines = fileCache.get(claim.anchor.path);
        if (lines === undefined) {
          lines = await this.readLines(root, claim.anchor.path);
          fileCache.set(claim.anchor.path, lines);
        }
        const next = refreshClaim(claim, lines);
        if (next !== claim) {
          changed = true;
          if (next.stale && !claim.stale) stale++;
          else if (!next.stale && claim.stale) cleared++;
          else reanchored++;
        }
        claims.push(next);
      }
      if (changed) await this.writeDoc(root, { ...doc, claims });
    }
    return { reanchored, stale, cleared };
  }

  /**
   * The claims this turn should be told, given what it has touched.
   *
   * Two groups, both bounded. The project documents' claims ride every turn —
   * they are the rules that apply wherever the model is standing. The rest are
   * selected by the working set, so a turn that never opens a file pays
   * nothing for the seams about it.
   */
  async notesFor(workingSet: string[]): Promise<{ docs: string[]; scoped: string[] }> {
    const root = this.deps.root();
    if (!root) return { docs: [], scoped: [] };
    const claims: BrainClaim[] = [];
    for (const section of ['seams', 'decisions'] as const) {
      const doc = await this.readDoc(root, section);
      if (doc) claims.push(...doc.claims);
    }
    if (claims.length === 0) return { docs: [], scoped: [] };
    return {
      docs: selectDocNotes(claims, PROJECT_DOCS),
      scoped: selectNotes(claims, workingSet),
    };
  }

  /**
   * The slice that rides in the system prompt's CACHEABLE half: the map, and
   * only the map. Everything else is reached the way any other workspace text
   * is — it is written into the workspace, so the existing index and the
   * path-scoped rules already carry it. Nothing per-turn goes in here; the
   * prefix has to stay byte-identical for the life of a session or the
   * provider re-reads all of it every turn.
   */
  async promptMap(): Promise<string> {
    const root = this.deps.root();
    return root ? promptMapAt(root) : '';
  }
}

/**
 * The map section as the prompt renders it, for a root — without a store,
 * for the host that has no brain wired (`vellum serve`'s sentinel), and the
 * one reading `promptMap` answers with too. Empty when none was built.
 */
export async function promptMapAt(root: string): Promise<string> {
  try {
    return renderMapForPrompt(parseBrainDoc(await fs.readFile(sectionFile(root, 'map'), 'utf-8'), 'map'));
  } catch {
    return '';
  }
}
