import fs from 'node:fs';
import path from 'node:path';
import { logger } from '../core/logger';
import { canonicalRoot } from '../workspace/canonical-root';
import { habitLines, habitRows, parseHabitFile, type HabitFile, type RepairKind } from './model-habits';
import type { ModelHabitRow } from '@shared/types';

/**
 * ToolMetricsStore — per-workspace tool reliability counters. Every tool
 * execution records (duration, error?) here; the store answers two questions:
 *
 *  1. hints(): adaptive system-prompt lines — "replace_in_file fails 40% of
 *     the time in this workspace; prefer write_to_file". The agent learns
 *     the workspace's actual failure texture instead of rediscovering it
 *     every session.
 *  2. snapshot(): raw rows for the Pulse dashboard — calls, error rate,
 *     duration, and what the tool typically COSTS in context.
 *
 * That last number exists because the harness is input-bound and nothing
 * measured where the input came from. Across 472 audited requests the ratio
 * was 3.6M tokens in to 59k out — 61 to 1 — and almost all of those input
 * tokens arrived as tool results. Tool definitions are measured by
 * `size.test.ts`; this is the other half, and the larger one: what the tools
 * RETURN. It is a measurement, not a budget — nothing is enforced against it;
 * it is here so the next context optimisation is picked from a number instead
 * of from a hunch.
 *
 * Persistence is a single JSON file in userData, keyed by workspace root,
 * flushed on a debounce — losing the last few seconds on a crash is fine,
 * these are statistics.
 */

interface ToolStat {
  calls: number;
  errors: number;
  /** Errors that were the tool's own doing - see ToolErrorKind. Optional on
   *  read: files written before this field existed lack it. */
  faults?: number;
  totalMs: number;
  /** Characters of tool result handed to the model, summed over calls.
   *  Optional on read: files written before this field existed lack it. */
  totalOutChars?: number;
}

/** Rough chars-per-token for mixed prose, code and JSON. Good enough to rank
 *  tools against each other, which is all this number is for. */
const CHARS_PER_TOKEN = 4;

type MetricsFile = Record<string, Record<string, ToolStat>>;

/**
 * Per-model counters, keyed `workspace \0 model`.
 *
 * The workspace tells you a tool is flaky HERE; it cannot tell you which model
 * is making it flaky, and that is the question actually being asked several
 * times a day. The audit log has ten models in rotation on this machine —
 * gpt-oss, gemma4, minimax, qwen3-coder and the rest — and the model picker
 * offers no reason to prefer any of them. Everything needed to answer it was
 * already being recorded except this one dimension.
 *
 * Kept in a separate map rather than nesting inside the workspace one so an
 * existing metrics file loads unchanged: the old shape is still exactly the old
 * shape, and a machine that upgrades keeps its history instead of starting over.
 */
type ByModelFile = Record<string, Record<string, ToolStat>>;

const MODEL_SEP = '\u0000';

/** A hint needs a real sample size before it may speak. */
export const MIN_CALLS_FOR_HINT = 8;
export const ERROR_RATE_FOR_HINT = 0.3;
/**
 * Tokens per call above which a tool's results are the context's main cost.
 * The median agent turn here is ~7,700 tokens of input; a tool averaging
 * 3,000 is nearly half a turn on every call, and the model that calls it has
 * no way to know that unless something says so.
 */
export const TOKENS_PER_CALL_FOR_HINT = 3000;
const MAX_HINTS = 3;

/** What to do instead when a tool's results run heavy. Only tools with a
 *  narrower way of asking are listed; a heavy write is the model's own text. */
const NARROWER: Record<string, string> = {
  read_file: 'pass start_line and end_line for the part you need',
  search_files: 'tighten the pattern or scope it with a path',
  list_files: 'list one directory at a time, or use name: for a lookup',
  execute_command: 'pipe through tail, head or grep so only the relevant lines return',
  web_fetch_markdown: 'fetch the specific page, not the index',
};
const FLUSH_DEBOUNCE_MS = 2000;

/**
 * Known safer alternatives — a hint without a way out is noise.
 *
 * Every value here MUST be a tool the model actually has; `tool-metrics.test.ts`
 * checks that against the registry. This map named `multi_edit_file`,
 * `apply_unified_diff` and `delete_lines` long after all three were deleted in
 * the 118→16 cut, so the one hint that fires when a workspace is already going
 * badly sent the model to a tool that does not exist.
 */
export const ALTERNATIVES: Record<string, string> = {
  // When SEARCH blocks keep missing, the way out is to stop matching: read the
  // file and write it whole.
  replace_in_file: 'write_to_file',
  // A literal pattern that keeps finding nothing is usually the wrong question,
  // not the wrong regex — search by meaning instead.
  search_files: 'search_code',
};

/**
 * Recurring fault SHAPES, per workspace.
 *
 * The counters above answer "how often does this tool fail here"; `hints()`
 * already puts that in the prompt. What nothing recorded is WHAT it failed
 * with — and a rate without a shape cannot be acted on. A model told
 * `execute_command` fails 30% of the time here learns to hesitate; a model
 * told `&&` is not a chain in this shell learns to stop writing it.
 *
 * Keyed by a normalised first line of the failure, so the same error at ten
 * call sites is one shape with a count of ten. Bounded per workspace, because
 * this is evidence of a pattern and not a log.
 */
interface FaultShape {
  tool: string;
  /** Normalised first line — numbers and quoted paths generalised away. */
  shape: string;
  /** One real example, for a reader who needs the specifics. */
  sample: string;
  count: number;
  lastSeen: number;
}

type FaultFile = Record<string, FaultShape[]>;

/** Enough to see a pattern; few enough that the file stays a statistic. */
const MAX_FAULT_SHAPES = 20;
/** Below this, a failure is an accident rather than a property of the repo. */
const MIN_FAULT_OCCURRENCES = 2;

/**
 * Generalise a failure line so two instances of the same problem collide.
 * Digits, quoted strings and absolute paths are the parts that differ between
 * occurrences of one recurring fault.
 */
export function faultShapeOf(text: string): string {
  const firstLine = text.split(/\r?\n/)[0] ?? '';
  return firstLine
    .trim()
    .replace(/[A-Za-z]:[\\/][^\s'"]+|(?:[\w.-]+[\\/]){2,}[\w.-]+/g, '<path>')
    .replace(/'[^']*'|"[^"]*"|`[^`]*`/g, '<value>')
    // A regex literal is a caller-supplied value too, and errors embed it
    // unquoted: `Invalid regular expression: /resolvePath(p: string)/:
    // Unterminated group`. Without this, four near-miss patterns produced four
    // shapes and the repeated-approach guard could not see the wall it was
    // built for (traced 2026-09-17). Runs last of the three, so a path and a
    // quoted string are already placeholders and cannot be swallowed here; the
    // length bound keeps it from eating a sentence that happens to hold two
    // slashes.
    .replace(/\/[^/\n]{1,80}\//g, '<value>')
    .replace(/\b\d+\b/g, '<n>')
    .slice(0, 160);
}

interface PersistedShape {
  byWorkspace?: MetricsFile;
  byModel?: ByModelFile;
  faults?: FaultFile;
  /** Per model, across workspaces: what the harness repaired (model-habits.ts). */
  habits?: HabitFile;
}

/** The bucket for a chat with no folder bound. Not a path, never pruned. */
const NO_WORKSPACE = '<no-workspace>';

/** The three maps a workspace key appears in. */
export interface MetricsMaps {
  byWorkspace: MetricsFile;
  byModel: ByModelFile;
  faults: FaultFile;
}

/**
 * Drop every workspace whose directory is gone.
 *
 * All three maps are keyed on the workspace root and nothing ever removed
 * one, so the file carried every folder the app had opened since it was
 * written — including every throwaway. The eval harness makes a fresh
 * `vlm-eval-<task>-<rand>` temp directory per task per run and a project-less
 * chat gets a `sessions/<uuid>` sandbox; measured 2026-09-22, the CLI's file
 * was 86.9 KB across 91 workspaces of which 77 no longer existed and 89 sat
 * under a temp or session directory.
 *
 * A key whose directory is gone can never be consulted again: `hints()`,
 * `snapshot()` and `byModelSnapshot()` all look up the CURRENT root. A
 * directory that still exists is KEPT however idle, because its counters have
 * to survive to reach `MIN_CALLS_FOR_HINT` and a project opened once a month
 * is exactly the one this feature is for.
 *
 * `exists` is injected for the reason `archiveSources` takes it: the decision
 * is a rule about keys and can be asked without a filesystem. A check that
 * THROWS keeps the entry — a network share that times out or a path the OS
 * refuses to stat is not evidence that a folder was deleted.
 */
/**
 * Fold the spellings of one folder together.
 *
 * `setRoot` canonicalises from 2026-09-22, so nothing new splits — but the
 * files already on disk carry both. Measured in this machine's own
 * `tool-metrics.json`: `C:/Users/oguz/Desktop/vellum-tweaks` beside
 * `C:\\Users\\oguz\\Desktop\\vellum-tweaks`, because a POSIX shell rewrites
 * `--workspace` on its way to a native binary while `process.cwd()` does not.
 * `hints()` reads ONE key, so a project whose history was split reached
 * `MIN_CALLS_FOR_HINT` twice as slowly, or never.
 *
 * On LOAD, beside `pruneVanished`, for its reason: that is the one moment the
 * whole file is in hand. Pure, and the canonicaliser is INJECTED rather than
 * called — the fold is a rule about keys and a test must be able to ask the
 * Windows arm of it from a Linux runner.
 *
 * Counters add. `lastSeen` on a fault shape takes the LATER of the two,
 * because it answers "is this still happening" and the older bucket cannot
 * make a live shape look stale.
 */
export function mergeSpellings(
  maps: MetricsMaps,
  canon: (p: string) => string
): { maps: MetricsMaps; merged: number } {
  let merged = 0;
  const key = (ws: string): string => (ws === NO_WORKSPACE ? ws : canon(ws));

  const addStat = (into: Record<string, ToolStat>, tool: string, s: ToolStat): void => {
    const cur = into[tool];
    if (!cur) {
      into[tool] = { ...s };
      return;
    }
    cur.calls += s.calls;
    cur.errors += s.errors;
    cur.totalMs += s.totalMs;
    if (s.faults !== undefined) cur.faults = (cur.faults ?? 0) + s.faults;
    if (s.totalOutChars !== undefined) {
      cur.totalOutChars = (cur.totalOutChars ?? 0) + s.totalOutChars;
    }
  };

  const byWorkspace: MetricsFile = {};
  for (const [ws, tools] of Object.entries(maps.byWorkspace)) {
    const k = key(ws);
    // Counted when a bucket lands on one that is ALREADY there, not when
    // the spelling changed: the first of two spellings always changes and
    // has nothing to fold into yet, so keying off that reported zero.
    if (byWorkspace[k]) merged++;
    const into = (byWorkspace[k] ??= {});
    for (const [tool, stat] of Object.entries(tools)) addStat(into, tool, stat);
  }

  const byModel: ByModelFile = {};
  for (const [composite, tools] of Object.entries(maps.byModel)) {
    const at = composite.indexOf(MODEL_SEP);
    const ws = at === -1 ? composite : composite.slice(0, at);
    const rest = at === -1 ? '' : composite.slice(at);
    const k = key(ws) + rest;
    const into = (byModel[k] ??= {});
    for (const [tool, stat] of Object.entries(tools)) addStat(into, tool, stat);
  }

  const faults: FaultFile = {};
  for (const [ws, bucket] of Object.entries(maps.faults)) {
    const into = (faults[key(ws)] ??= []);
    for (const f of bucket) {
      const found = into.find((g) => g.tool === f.tool && g.shape === f.shape);
      if (found) {
        found.count += f.count;
        found.lastSeen = Math.max(found.lastSeen, f.lastSeen);
      } else {
        into.push({ ...f });
      }
    }
  }

  return { maps: { byWorkspace, byModel, faults }, merged };
}

export function pruneVanished(
  maps: MetricsMaps,
  exists: (p: string) => boolean
): { maps: MetricsMaps; dropped: number } {
  const live = new Map<string, boolean>();
  const alive = (ws: string): boolean => {
    if (ws === NO_WORKSPACE) return true;
    const known = live.get(ws);
    if (known !== undefined) return known;
    let ok: boolean;
    try {
      ok = exists(ws);
    } catch {
      ok = true;
    }
    live.set(ws, ok);
    return ok;
  };

  const byWorkspace: MetricsFile = {};
  for (const [ws, tools] of Object.entries(maps.byWorkspace)) {
    if (alive(ws)) byWorkspace[ws] = tools;
  }
  const byModel: ByModelFile = {};
  for (const [key, tools] of Object.entries(maps.byModel)) {
    if (alive(key.split(MODEL_SEP)[0] ?? NO_WORKSPACE)) byModel[key] = tools;
  }
  const faults: FaultFile = {};
  for (const [ws, bucket] of Object.entries(maps.faults)) {
    if (alive(ws)) faults[ws] = bucket;
  }

  // One per WORKSPACE, not one per map: three entries for the same dead
  // folder is one folder gone, and a count that says three reads as three
  // projects.
  let dropped = 0;
  for (const [, ok] of live) if (!ok) dropped++;

  return { maps: { byWorkspace, byModel, faults }, dropped };
}

/**
 * The key a workspace is stored under, from whatever path a caller has.
 *
 * Every entry point took `workspaceRoot` and used it raw, so the store
 * inherited the split `setRoot` used to have: on Windows one folder arrives
 * as `C:/Users/…` from a POSIX shell and `C:\\Users\\…` from `process.cwd()`,
 * and the two accumulated separately. `setRoot` canonicalises now, so a live
 * session agrees with itself; this makes the store agree with a caller that
 * did not go through the service, and with the files already on disk that
 * `mergeSpellings` folds on load. Read and write go through the same
 * function, which is the only property that matters.
 */
function wsKey(workspaceRoot: string | null): string {
  return workspaceRoot === null ? NO_WORKSPACE : canonicalRoot(workspaceRoot);
}

export class ToolMetricsStore {
  private data: MetricsFile = {};
  private byModel: ByModelFile = {};
  private faults: FaultFile = {};
  private habits: HabitFile = {};
  private flushTimer: NodeJS.Timeout | null = null;

  constructor(private readonly filePath: string) {
    try {
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as PersistedShape | MetricsFile;
      // The file used to BE the workspace map. Reading both shapes is what
      // stops an upgrade from silently discarding months of counters.
      if (raw && typeof raw === 'object' && 'byWorkspace' in raw) {
        const shaped = raw as PersistedShape;
        this.data = shaped.byWorkspace ?? {};
        this.byModel = shaped.byModel ?? {};
        this.faults = shaped.faults ?? {};
        this.habits = parseHabitFile(shaped.habits);
      } else {
        this.data = (raw as MetricsFile) ?? {};
      }
      // On LOAD, because that is the one moment the whole file is in hand and
      // the cost is one stat per workspace. The pruned shape is not written
      // back here — the next `record()` flush does that, so a start that
      // touches nothing leaves the file alone.
      // Spellings first, then vanished folders: merging afterwards would
      // fold a live bucket into one whose directory had just been dropped.
      const folded = mergeSpellings(
        { byWorkspace: this.data, byModel: this.byModel, faults: this.faults },
        (p) => canonicalRoot(p)
      );
      const pruned = pruneVanished(
        folded.maps,
        // `statSync` with `throwIfNoEntry: false` and NOT `existsSync`, which
        // swallows every error and answers false: an unmounted drive or a
        // path the OS refuses would read as deleted and the counters would go
        // on the next flush. This answers undefined for "not there" and
        // THROWS for "could not look", which is what the guard below is for.
        (p) => fs.statSync(p, { throwIfNoEntry: false }) !== undefined
      );
      this.data = pruned.maps.byWorkspace;
      this.byModel = pruned.maps.byModel;
      this.faults = pruned.maps.faults;
      if (pruned.dropped > 0) {
        logger.info(
          `[ToolMetrics] dropped ${pruned.dropped} workspace(s) whose directory is gone`
        );
      }
    } catch {
      this.data = {};
      this.byModel = {};
      this.faults = {};
    }
  }

  /** One model response — the denominator every habit rate is read against. */
  recordTurn(model: string): void {
    if (!model) return;
    (this.habits[model] ??= { turns: 0, repairs: {} }).turns++;
    this.scheduleFlush();
  }

  /** The harness had to repair this model's output (model-habits.ts). */
  recordRepair(model: string, kind: RepairKind): void {
    if (!model) return;
    const r = (this.habits[model] ??= { turns: 0, repairs: {} });
    r.repairs[kind] = (r.repairs[kind] ?? 0) + 1;
    this.scheduleFlush();
  }

  /** Every model's repair record, for the model report. */
  habitSnapshot(): ModelHabitRow[] {
    return habitRows(this.habits);
  }

  /**
   * Record what a tool failed WITH, not just that it did.
   *
   * Called only for faults the harness owns — an `exit` is the world answering
   * and a `refusal` is the harness working, and neither is a lesson about this
   * repository.
   */
  recordFault(workspaceRoot: string | null, tool: string, text: string): void {
    const first = (text ?? '').trim();
    if (!first) return;
    const ws = wsKey(workspaceRoot);
    const shape = faultShapeOf(first);
    if (!shape) return;
    const bucket = (this.faults[ws] ??= []);
    const found = bucket.find((f) => f.tool === tool && f.shape === shape);
    if (found) {
      found.count++;
      found.lastSeen = Date.now();
    } else {
      bucket.push({ tool, shape, sample: first.slice(0, 200), count: 1, lastSeen: Date.now() });
      // Oldest-and-rarest first: a shape seen once months ago has earned its
      // place least.
      if (bucket.length > MAX_FAULT_SHAPES) {
        bucket.sort((a, b) => b.count - a.count || b.lastSeen - a.lastSeen);
        bucket.length = MAX_FAULT_SHAPES;
      }
    }
    this.scheduleFlush();
  }

  /** Fault shapes worth telling a model about — recurring ones, commonest first. */
  faultShapes(workspaceRoot: string | null, limit = 6): Array<{ tool: string; shape: string; count: number }> {
    const bucket = this.faults[wsKey(workspaceRoot)] ?? [];
    return bucket
      .filter((f) => f.count >= MIN_FAULT_OCCURRENCES)
      .sort((a, b) => b.count - a.count)
      .slice(0, limit)
      .map((f) => ({ tool: f.tool, shape: f.shape, count: f.count }));
  }

  /**
   * The failure one tool keeps hitting here, or null.
   *
   * `faultShapes()` answers the same question for the whole workspace and is
   * read by the brain's pitfalls section — a deliberate build, into
   * `.vellum/brain/`, on the projects that have one. This is the per-tool
   * lookup `hints()` needs so the prompt carries the shape everywhere else.
   */
  private dominantShape(workspaceRoot: string | null, tool: string): string | null {
    const bucket = this.faults[wsKey(workspaceRoot)] ?? [];
    const top = bucket
      .filter((f) => f.tool === tool && f.count >= MIN_FAULT_OCCURRENCES)
      .sort((a, b) => b.count - a.count)[0];
    return top ? top.shape : null;
  }

  record(
    workspaceRoot: string | null,
    tool: string,
    durationMs: number,
    isError: boolean,
    outputChars = 0,
    model?: string,
    /** True when the error is the TOOL's - not a refusal, not a non-zero exit. */
    isFault: boolean = isError
  ): void {
    const ws = wsKey(workspaceRoot);
    const bump = (bucket: Record<string, ToolStat>): void => {
      const stat = (bucket[tool] ??= { calls: 0, errors: 0, totalMs: 0 });
      // A stat written before `faults` existed carries only `errors`. Those
      // errors were counted as faults back then, so that is what they still
      // mean: seed faults from them once, then classify from here on.
      if (stat.faults === undefined) stat.faults = stat.errors;
      stat.calls++;
      if (isError) stat.errors++;
      if (isFault) stat.faults++;
      stat.totalMs += Math.max(0, durationMs);
      stat.totalOutChars = (stat.totalOutChars ?? 0) + Math.max(0, outputChars);
    };
    bump((this.data[ws] ??= {}));
    if (model) bump((this.byModel[`${ws}${MODEL_SEP}${model}`] ??= {}));
    this.scheduleFlush();
  }

  /**
   * How each model has handled each tool in this workspace, worst first.
   *
   * Ranked by error rate rather than volume: the point is to answer "which
   * model should I run agentic work with here", and the model you use most is
   * the one you already trust — it is the one failing that you want to see.
   */
  byModelSnapshot(
    workspaceRoot: string | null,
    minCalls = MIN_CALLS_FOR_HINT
  ): Array<{ model: string; tool: string; calls: number; errorRate: number; avgTokens: number }> {
    const ws = wsKey(workspaceRoot);
    const prefix = `${ws}${MODEL_SEP}`;
    const rows: Array<{ model: string; tool: string; calls: number; errorRate: number; avgTokens: number }> = [];
    for (const [key, bucket] of Object.entries(this.byModel)) {
      if (!key.startsWith(prefix)) continue;
      const model = key.slice(prefix.length);
      for (const [tool, s] of Object.entries(bucket)) {
        if (s.calls < minCalls) continue;
        rows.push({
          model,
          tool,
          calls: s.calls,
          errorRate: s.errors / s.calls,
          avgTokens: Math.round((s.totalOutChars ?? 0) / s.calls / CHARS_PER_TOKEN),
        });
      }
    }
    return rows.sort((a, b) => b.errorRate - a.errorRate || b.calls - a.calls);
  }

  /**
   * Adaptive prompt lines — empty when nothing has earned one.
   *
   * `model` is the model about to read them, and it decides WHOSE record
   * answers. The pooled workspace bucket is every model that has ever run
   * here, and this machine keeps around ten in rotation, so averaging them was
   * wrong in both directions: a model failing `replace_in_file` 45% of the time
   * was pooled with models at 2% and never reached the 30% gate, so the one
   * that needed the hint was the one that never got it; and a model at 5%
   * inherited a line another model's failures had earned and was told to avoid
   * a tool that works for it.
   *
   * `byModelSnapshot` already states the principle — the model that is failing
   * is the one worth seeing. It was applied to the dashboard and not to the
   * prompt, which is the only place it changes what happens next.
   *
   * Per tool, not per model: a model with its own history of a tool is judged
   * on it, and one without falls back to the workspace's pooled experience,
   * which is the best prior available for a tool it has not tried here yet.
   */
  hints(workspaceRoot: string | null, model?: string): string[] {
    // A model's own habits follow it into every workspace, including one
    // with no tool history yet.
    const habits = model ? habitLines(this.habits[model]) : [];
    const ws = wsKey(workspaceRoot);
    const bucket = this.data[ws];
    if (!bucket) return habits;
    const mine = model ? this.byModel[`${ws}${MODEL_SEP}${model}`] : undefined;

    /** This model's own record of the tool when it has one, else the pooled one. */
    const statFor = (tool: string): { stat: ToolStat; ownRecord: boolean } => {
      const own = mine?.[tool];
      if (own && own.calls >= MIN_CALLS_FOR_HINT) return { stat: own, ownRecord: true };
      return { stat: bucket[tool]!, ownRecord: false };
    };

    const out: Array<{ rate: number; line: string }> = [];
    for (const tool of Object.keys(bucket)) {
      const { stat: s, ownRecord } = statFor(tool);
      const where = ownRecord ? 'here on this model' : 'in this workspace';
      if (s.calls < MIN_CALLS_FOR_HINT) continue;
      // Faults, not errors. A command that exited non-zero and a write the
      // harness refused are both `errors` in the raw count, and neither says
      // anything about the tool - execute_command sat at 31% here, which would
      // have put "double-check inputs" in the prompt for a tool that worked
      // every time. Files written before `faults` existed fall back to the
      // raw rate rather than to zero.
      const rate = (s.faults ?? s.errors) / s.calls;
      if (rate < ERROR_RATE_FOR_HINT) continue;
      const pct = Math.round(rate * 100);
      const alt = ALTERNATIVES[tool];
      // The shape, when this tool has one it keeps hitting. This module's own
      // doc is the argument for it: "a rate without a shape cannot be acted
      // on. A model told `execute_command` fails 30% of the time here learns
      // to hesitate; a model told `&&` is not a chain in this shell learns to
      // stop writing it." The rate half has always reached the prompt; the
      // shape half reached `faultShapes()`, whose only reader is the brain's
      // pitfalls section — opt-in, and absent on most projects. So the prompt
      // carried exactly the hesitation line the doc argues against.
      //
      // It is safe to put here: `faultShapeOf` has already blanked paths,
      // quoted values, regex literals and digits, and the result is bounded at
      // 160 characters. And it is cheap: at most MAX_HINTS of them, only for
      // tools already past ERROR_RATE_FOR_HINT, so a healthy workspace pays
      // nothing.
      const shape = this.dominantShape(ws, tool);
      const head = `\`${tool}\` has failed ${pct}% of its ${s.calls} calls ${where}`;
      const advice = alt ? ` — prefer \`${alt}\` here.` : shape ? '.' : ' — double-check inputs before calling it.';
      out.push({
        rate,
        line: shape ? `${head}${advice} Its usual failure: ${shape}` : `${head}${advice}`,
      });
    }
    const lines = out
      .sort((a, b) => b.rate - a.rate)
      .slice(0, MAX_HINTS)
      .map((h) => h.line);

    // One line for the heaviest tool, when it is heavy. The reliability hints
    // keep their slots; this rides after them so a broken tool is still named
    // first.
    let heaviest: { tool: string; tokens: number; where: string } | null = null;
    for (const tool of Object.keys(bucket)) {
      if (!NARROWER[tool]) continue;
      const { stat: s, ownRecord } = statFor(tool);
      if (s.calls < MIN_CALLS_FOR_HINT) continue;
      const tokens = Math.round((s.totalOutChars ?? 0) / s.calls / CHARS_PER_TOKEN);
      if (tokens < TOKENS_PER_CALL_FOR_HINT) continue;
      // Weight per call is mostly the tool's, but not only: a model that asks
      // for explicit ranges reads more per call than one that takes the window.
      if (!heaviest || tokens > heaviest.tokens) {
        heaviest = { tool, tokens, where: ownRecord ? 'here on this model' : 'in this workspace' };
      }
    }
    if (heaviest) {
      const k = (heaviest.tokens / 1000).toFixed(1).replace(/\.0$/, '');
      lines.push(
        `\`${heaviest.tool}\` averages ${k}k tokens per call ${heaviest.where} — ${NARROWER[heaviest.tool]}.`
      );
    }
    return [...lines, ...habits];
  }

  /** Top rows for the Pulse dashboard, busiest first. */
  snapshot(
    workspaceRoot: string | null,
    limit = 5
  ): Array<{ tool: string; calls: number; errorRate: number; avgMs: number; avgTokens: number }> {
    const bucket = this.data[wsKey(workspaceRoot)];
    if (!bucket) return [];
    return Object.entries(bucket)
      .map(([tool, s]) => ({
        tool,
        calls: s.calls,
        errorRate: s.calls > 0 ? s.errors / s.calls : 0,
        avgMs: s.calls > 0 ? Math.round(s.totalMs / s.calls) : 0,
        avgTokens:
          s.calls > 0 ? Math.round((s.totalOutChars ?? 0) / s.calls / CHARS_PER_TOKEN) : 0,
      }))
      .sort((a, b) => b.calls - a.calls)
      .slice(0, limit);
  }

  /**
   * Write now, for a host that is about to end.
   *
   * The debounce is unref'd on purpose — a desktop session must not be held
   * open for a statistics write, and over hours the timer always gets its
   * turn. A one-shot run has no hours: measured, a process that recorded ten
   * calls and then let its loop drain wrote NOTHING, because the 2s timer
   * never fired. Wiring `toolMetrics` into `vellum task` without this would
   * record and discard on every run, forever, which is worse than not wiring
   * it — the hints would never accumulate and nobody would know why.
   *
   * Idempotent and safe to call with nothing pending. Cancelling the pending
   * timer is tidiness rather than correctness, and the mutation sweep says so:
   * dropping the `clearTimeout` changes nothing observable, because the timer
   * is unref'd and would write the same state again. It stays because leaving
   * a timer armed after an explicit flush is a claim this class should not
   * make.
   */
  flush(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    this.writeNow();
  }

  private writeNow(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const shaped: PersistedShape = {
        byWorkspace: this.data,
        byModel: this.byModel,
        faults: this.faults,
        habits: this.habits,
      };
      fs.writeFileSync(this.filePath, JSON.stringify(shaped));
    } catch {
      /* statistics — losing them is fine */
    }
  }

  private scheduleFlush(): void {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.writeNow();
    }, FLUSH_DEBOUNCE_MS);
    // Don't hold the process open for a metrics flush.
    this.flushTimer.unref?.();
  }
}
