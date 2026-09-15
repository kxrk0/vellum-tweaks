import * as path from 'node:path';
import type { DependencyGraph } from '../dependency-graph/parser';
import type { BrainDoc } from './brain-doc';
import { factsFrom, renderCommand, type CommandFact } from './commands';

/**
 * Tier 0 — everything the brain can know without asking a model.
 *
 * The rule the whole feature turns on: freeze only what cannot be re-derived,
 * and derive the rest. This file is the "derive" half, so none of it costs a
 * token or a second of a model's attention to produce, and all of it is
 * regenerable from the repository at any moment. It runs even when no
 * provider is configured at all — a brain with a map and no seams is honest;
 * a brain with invented seams is not.
 */

/** The map rides in the cacheable half of every system prompt. It is the one
 *  brain section with a hard ceiling, enforced by a test. */
export const MAP_TOKEN_BUDGET = 500;
const MAX_MAP_ENTRIES = 24;
const MAX_DANGER_ENTRIES = 12;
const MAX_COMMANDS = 12;
/** Directories below this many files are noise in a map of a repository. */
const MIN_GROUP_FILES = 2;

export interface SurveyInput {
  /** One sentence per subsystem directory, when a model has written them. */
  purposes?: Record<string, string>;
  /** Commands with their roles, and verdicts when a build ran them. Falls
   *  back to labelling `scripts` when the caller did not supply any. */
  commandFacts?: CommandFact[];
  graph: DependencyGraph | null;
  /**
   * Every workspace-relative file path, gitignore-filtered.
   *
   * The map used to be derived from the dependency graph alone, so a project
   * the TS/JS import parser cannot read — a Python repo, a folder of data and
   * documents, a fresh sandbox — produced NO map, and with no git history
   * behind it either, no danger section and no targets: the button built a
   * brain of zero claims and looked broken (user screenshot 2026-09-15).
   *
   * A directory listing is the one signal every project has. The graph and the
   * churn still RANK it when they exist; they are no longer what makes it
   * exist.
   */
  files?: string[];
  /** Commits per workspace-relative path over the churn window. */
  churn: Map<string, number>;
  /** `name → command`, as declared by the project manifest. */
  scripts: Record<string, string>;
  /** How the manifest's scripts are run: npm, pnpm, yarn, bun. */
  packageManager: string;
  now: number;
}

function approxTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/**
 * A subsystem is the directory a file lives in, at its own depth.
 *
 * Truncating to a fixed depth looked tidier and was wrong: in a tree like
 * `src/renderer/src/components/hub/…` a three-segment cut collapses the whole
 * renderer into one entry of 334 files whose "entry file" is whatever the most
 * imported leaf happens to be (measured on this repo: `en.ts`, the
 * translations). 334 files is not a subsystem and that line tells a model
 * nothing. The parent directory is the unit the repository itself chose.
 */
/** A map entry needs an id, a size to break ties, and exports when it has any.
 *  A graph node satisfies it; so does a bare path from the file list. */
interface MapNode {
  id: string;
  size: number;
  exports: string[];
}

/**
 * Which file a reader opens first in a directory, when nothing else separates
 * them. Only used as the LAST tie-break — with a dependency graph the in-degree
 * has already decided, and with file sizes the bigger file has. It matters for
 * a project the parser cannot read, where every node is size 0.
 */
const ENTRY_NAMES = ['index', 'main', 'app', 'cli', 'server', 'mod', 'init', 'readme', '__init__'];
export function entryRank(relPath: string): number {
  const base = relPath.split('/').pop() ?? relPath;
  const stem = base.replace(/\.[^.]+$/, '').toLowerCase();
  const at = ENTRY_NAMES.indexOf(stem);
  return at < 0 ? ENTRY_NAMES.length : at;
}

function groupOf(relPath: string): string {
  const parts = relPath.split('/').filter(Boolean);
  if (parts.length <= 1) return '.';
  return parts.slice(0, -1).join('/');
}

function inDegrees(graph: DependencyGraph): Map<string, number> {
  const deg = new Map<string, number>();
  for (const edge of graph.edges) deg.set(edge.to, (deg.get(edge.to) ?? 0) + 1);
  return deg;
}

/**
 * The map: one line per subsystem, written for a model deciding where to
 * look. Not prose — a directory, its size, the file everything else in it
 * points at, and what that file exports.
 */
export function buildMap(input: SurveyInput): BrainDoc {
  const { graph, now } = input;
  // The graph when there is one, the plain file list when there is not. A node
  // from the list carries no exports and no in-degree, which costs the entry
  // line its export tail and nothing else — the directory, the count and the
  // entry file are all still true.
  const nodes: MapNode[] =
    graph && graph.nodes.length > 0
      ? graph.nodes
      : (input.files ?? []).map((id) => ({ id, size: 0, exports: [] }));
  if (nodes.length === 0) {
    return {
      section: 'map',
      generatedAt: now,
      model: null,
      claims: [],
      note: 'the workspace has no files to map',
    };
  }

  const deg = graph ? inDegrees(graph) : new Map<string, number>();
  const groups = new Map<string, MapNode[]>();
  for (const node of nodes) {
    const key = groupOf(node.id);
    const bucket = groups.get(key);
    if (bucket) bucket.push(node);
    else groups.set(key, [node]);
  }

  const ranked = [...groups.entries()]
    .filter(([, nodes]) => nodes.length >= MIN_GROUP_FILES)
    .map(([dir, nodes]) => {
      // The entry is the file the rest of the group points at; ties go to the
      // larger file, because a big hub beats a small one nobody imports twice.
      const entry = [...nodes].sort(
        (a, b) =>
          (deg.get(b.id) ?? 0) - (deg.get(a.id) ?? 0) ||
          b.size - a.size ||
          entryRank(a.id) - entryRank(b.id) ||
          a.id.localeCompare(b.id)
      )[0]!;
      const pull = nodes.reduce((sum, n) => sum + (deg.get(n.id) ?? 0), 0);
      return { dir, count: nodes.length, entry, pull };
    })
    .sort((a, b) => b.pull - a.pull || b.count - a.count);

  const claims: BrainDoc['claims'] = [];
  let tokens = 0;
  for (const group of ranked.slice(0, MAX_MAP_ENTRIES)) {
    const entryName = path.posix.basename(group.entry.id);
    // A purpose, when one has been distilled, REPLACES the export list. The
    // exports were a stand-in for "what is this" and a poor one — a reader
    // handed `Role, ContentBlock, TextOrImage` has to infer the subsystem from
    // three type names. A sentence says it, and costs about the same.
    const purpose = input.purposes?.[group.dir];
    const tail = purpose
      ? ` — ${purpose}`
      : (() => {
          const exports = group.entry.exports.slice(0, 3).join(', ');
          return exports ? ` · ${exports}` : '';
        })();
    const text = `${group.dir} — ${group.count} files · entry ${entryName}${tail}`;
    const cost = approxTokens(text);
    // The budget is a ceiling on what every request carries, so it is checked
    // before the line is added, not apologised for afterwards.
    if (tokens + cost > MAP_TOKEN_BUDGET) break;
    tokens += cost;
    claims.push({ text, anchor: null, stale: false });
  }

  return { section: 'map', generatedAt: now, model: null, claims };
}

/**
 * Danger: churn × fan-in. The defect-density proxy crossed with blast
 * radius — a file that changes constantly and that half the repo imports is
 * where a careless edit is felt. Both numbers are already computed elsewhere
 * in this app for the prompt's own sections; nothing here is new machinery.
 */
export function buildDanger(input: SurveyInput): BrainDoc {
  const { graph, churn, now } = input;
  if (churn.size === 0) {
    return {
      section: 'danger',
      generatedAt: now,
      model: null,
      claims: [],
      note: 'no git history in the churn window',
    };
  }
  const deg = graph ? inDegrees(graph) : new Map<string, number>();
  const scored = [...churn.entries()]
    .map(([file, commits]) => ({ file, commits, importers: deg.get(file) ?? 0 }))
    .map((row) => ({ ...row, score: row.commits * (1 + row.importers) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_DANGER_ENTRIES);

  return {
    section: 'danger',
    generatedAt: now,
    model: null,
    claims: scored.map((row) => ({
      text: `${row.file} — ${row.commits} commits, ${row.importers} importers`,
      anchor: null,
      stale: false,
    })),
  };
}

/**
 * Commands, as DECLARED. The manifest says a script exists; it does not say
 * the script works, and this tier has no shell to find out. The section says
 * which it is, because "declared" and "verified" are different facts and only
 * the second is worth acting on without checking.
 */
export function buildCommands(input: SurveyInput): BrainDoc {
  const facts = input.commandFacts ?? factsFrom(input.scripts);
  if (facts.length === 0) {
    return {
      section: 'commands',
      generatedAt: input.now,
      model: null,
      claims: [],
      note: 'no package manifest scripts found',
    };
  }
  const run = input.packageManager === 'npm' ? 'npm run' : `${input.packageManager} run`;
  // A labelled command leads. "[test]" on the line that really runs the tests
  // is the whole answer to a question this repo otherwise makes a model guess
  // at four times over — it has `test`, `test:web`, `test:e2e` and
  // `test:guardrail`, and only the command line tells them apart.
  const ordered = [...facts].sort((a, b) => Number(Boolean(b.role)) - Number(Boolean(a.role)));
  const verified = facts.filter((f) => f.verdict).length;
  return {
    section: 'commands',
    generatedAt: input.now,
    model: null,
    note: verified > 0
      ? `${verified} of ${facts.length} were run and their result recorded`
      : 'declared by the manifest, not verified by running them',
    claims: ordered.slice(0, MAX_COMMANDS).map((fact) => ({
      text: renderCommand(fact, run),
      anchor: null,
      stale: false,
    })),
  };
}

/** The sections a model has to write, declared empty rather than guessed. */
export function emptyDistilled(now: number, reason: string): { seams: BrainDoc; decisions: BrainDoc } {
  const base = (): Omit<BrainDoc, 'section'> => ({
    generatedAt: now,
    model: null,
    claims: [],
    note: reason,
  });
  return {
    seams: { section: 'seams', ...base() },
    decisions: { section: 'decisions', ...base() },
  };
}

/**
 * Pitfalls: what has actually gone wrong in THIS workspace, often enough to
 * be a property of the place rather than an accident.
 *
 * The one brain section written from the agent's own history instead of from
 * the repository. Nothing here is derived from reading code, and nothing here
 * could be: "the shell in this checkout does not chain with &&" is a fact
 * about the machine, and the only way to know it is to have tried.
 */
export function buildPitfalls(
  faults: Array<{ tool: string; shape: string; count: number }>,
  now: number
): BrainDoc {
  if (faults.length === 0) {
    return {
      section: 'pitfalls',
      generatedAt: now,
      model: null,
      claims: [],
      note: 'nothing has failed here often enough to be a pattern',
    };
  }
  return {
    section: 'pitfalls',
    generatedAt: now,
    model: null,
    note: 'seen by the agent in this workspace, not read out of the code',
    claims: faults.map((f) => ({
      text: `${f.tool} failed ${f.count}× here: ${f.shape}`,
      anchor: null,
      stale: false,
    })),
  };
}

export function renderMapForPrompt(map: BrainDoc): string {
  if (map.claims.length === 0) return '';
  return map.claims.map((c) => `- ${c.text}`).join('\n');
}
