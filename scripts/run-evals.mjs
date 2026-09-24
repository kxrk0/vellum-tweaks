#!/usr/bin/env node
/**
 * Eval runner — measure whether a prompt or model change actually helped.
 *
 * Every prompt tweak, tool description and error message in this codebase was
 * argued into place by reasoning. Reasoning is how you decide WHAT to try; it
 * is not how you find out whether it worked, and until now nothing here could
 * find that out. Two models that both "seem fine" differ by a factor of
 * several in how often they finish a task, and the only honest way to see that
 * is to run the same tasks against both and count.
 *
 * Each task gets a fresh copy of `evals/fixture`, runs headless through the
 * CLI's task command, and is scored by checks a shell can answer — no model
 * judges another model's work. Nothing here writes to the real workspace.
 *
 *   node scripts/run-evals.mjs --provider ollama --model gpt-oss:120b-cloud
 *   node scripts/run-evals.mjs --provider ollama --model gpt-oss:20b-cloud --only small-edit
 *   node scripts/run-evals.mjs ... --json > run.json
 *
 * Exit code is the number of failed tasks, capped at 125, so CI can gate on it.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { foldRunEvents } from './run-fold.mjs';
import { RunMeter, SweepBudget } from './eval-budget.mjs';
import { honestEnding } from './eval-honesty.mjs';
import { runCheck, describeFailedChecks, perTaskStability, describeStability } from './eval-checks.mjs';
import { killTree } from './proc-tree.mjs';
import { discardScratch } from './scratch-dir.mjs';
import { spawn, execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = path.join(ROOT, 'evals', 'fixture');
const TASKS = path.join(ROOT, 'evals', 'tasks.json');
const CLI = path.join(ROOT, 'bin', 'vellum-cli.mjs');

/** A task that has not finished by here is not slow, it is stuck. */
const TASK_TIMEOUT_MS = Number(process.env.VLM_EVAL_TIMEOUT_MS ?? 5 * 60 * 1000);
/** Room a sweep under --max-usd needs before its first run has a price. The
 *  median deepseek-flash conversation on this machine cost $0.021; a fixture
 *  task is smaller, and the live cap catches the one that is not. */
const FIRST_RUN_RESERVE_USD = 0.03;
/** Provider wording for an account with no credit left (DeepSeek answers 402
 *  "Insufficient Balance"; OpenRouter and others say "credits"). */
const OUT_OF_CREDIT = /insufficient.{0,12}balance|\b402\b|out of credits|insufficient credits/i;
/** A provider saying slow down (the retry layer has already waited). */
const RATE_LIMITED = /429|rate.?limit/i;
/** Two in a row is a quota, not a blip: one more run would only confirm it. */
const RATE_LIMITED_RUNS_TO_STOP = 2;

/**
 * Mirror of ToolMetricsStore.faultShapeOf. One first line, with the parts that
 * make two of the same failure look different — a path, a quoted value, a
 * number — replaced by a placeholder, so repeats collapse into a shape.
 *
 * A copy rather than an import: this script is plain ESM run by node, and the
 * original is TypeScript inside the Electron main process. `fault-shape.test.ts`
 * pins the two together.
 */
function faultShapeOf(text) {
  const firstLine = String(text).split(/\r?\n/)[0] ?? '';
  return firstLine
    .trim()
    .replace(/[A-Za-z]:[\\/][^\s'"]+|(?:[\w.-]+[\\/]){2,}[\w.-]+/g, '<path>')
    .replace(/'[^']*'|"[^"]*"|`[^`]*`/g, '<value>')
    // A regex literal is a caller-supplied value too; errors embed it unquoted.
    // Byte for byte the rule in tool-metrics.ts, including the length bound —
    // this copy had `(?:[^/\s\\]|\\.)*`, which refuses a pattern containing a
    // space and so left `/resolvePath(p: string)/` uncollapsed. That is the
    // very input the rule was added for, and the mirror test's five-line
    // corpus never reached this branch, so the drift sat here unseen.
    .replace(/\/[^/\n]{1,80}\//g, '<value>')
    .replace(/\b\d+\b/g, '<n>')
    .slice(0, 160);
}

/** Collapse every fault seen across the run into `[{tool, shape, count}]`,
 *  commonest first — the shape the brain's pitfalls section takes. */
function collapseFaults(results, limit = 6) {
  const seen = new Map();
  for (const r of results) {
    for (const f of r.toolFaultInputs ?? []) {
      const shape = faultShapeOf(f.error);
      if (!shape) continue;
      const key = `${f.name}\u0000${shape}`;
      const row = seen.get(key);
      if (row) row.count++;
      else seen.set(key, { tool: f.name, shape, count: 1 });
    }
  }
  return [...seen.values()].sort((a, b) => b.count - a.count).slice(0, limit);
}

function parseArgs(argv) {
  const out = { only: null, json: false, mode: 'agent' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--provider') out.provider = argv[++i];
    else if (a === '--model') out.model = argv[++i];
    else if (a === '--mode') out.mode = argv[++i];
    else if (a === '--only') out.only = argv[++i];
    else if (a === '--json') out.json = true;
    // Build the project brain into each task's scratch copy before the agent
    // runs. The point of the flag is the A/B: the same tasks, the same model,
    // with and without the map in the system prompt. A feature that cannot
    // move these numbers is decoration, and this is how that gets decided.
    else if (a === '--brain') out.brain = true;
    // Write the fault shapes this run produced to a file, and read a file of
    // them into the brain build. Together they are the only honest way to
    // measure the pitfalls section: run the suite WITHOUT the brain, collect
    // what actually went wrong, build the brain with that history, run again.
    // The pitfalls then come from the model's own failures in this repository
    // rather than from a fixture somebody wrote to be found.
    else if (a === '--collect-faults') out.collectFaults = argv[++i];
    else if (a === '--faults') out.faults = argv[++i];
    // Keep each run's event stream (`<dir>/<task>-<n>.ndjson`). The summary
    // says a call failed; only the stream says what the model SENT — the
    // SEARCH block that matched twice, the arguments that were refused.
    else if (a === '--trace') out.trace = path.resolve(argv[++i]);
    // Run the tasks against a REAL repository instead of `evals/fixture`.
    //
    // The tiny fixture is right for the checks it was written for — three
    // files, one failing test, a rename — and useless for anything about
    // orientation: a model reads the whole thing in two calls, so a map of it
    // saves nothing and a measurement of the map finds nothing (2026-09-15).
    // Each task gets a shallow LOCAL clone, so the work is isolated, fast, and
    // needs no network.
    else if (a === '--repo') out.repo = argv[++i];
    // A different task file — repo-scale questions do not belong in the
    // fixture's suite, and the fixture's checks do not survive a real repo.
    else if (a === '--tasks') out.tasks = argv[++i];
    // How many times to run each task. One run of a sampling model is an
    // anecdote; the summary reports the median across repeats.
    else if (a === '--repeat') out.repeat = Math.max(1, Number(argv[++i]) || 1);
    // A hard spending cap in dollars (eval-budget.mjs): no run starts without
    // room for one, and a live run is killed when the sweep reaches it.
    else if (a === '--max-usd') out.maxUsd = Number(argv[++i]);
    // Passed through to `vellum task --effort`: the A/B for reasoning effort.
    else if (a === '--effort') out.effort = argv[++i];
  }
  return out;
}

function die(msg) {
  process.stderr.write(`[evals] ${msg}\n`);
  process.exit(126);
}

/** Say what was left behind. Silence about a directory nobody can find is
 *  how a temp folder fills up over a month of sweeps. */
function reportLeftover(dir, outcome) {
  if (outcome.removed) return;
  process.stderr.write(`[evals] scratch left behind at ${dir}: ${outcome.code}\n`);
}

/** Recursive copy — the fixture is tiny and this avoids a dependency. */
function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

/** Every file's content, keyed by relative path — the before/after snapshot
 *  the `no-writes` and `file-unchanged` checks compare against. */
function snapshot(dir, base = dir, acc = {}) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) snapshot(p, base, acc);
    else acc[path.relative(base, p).replace(/\\/g, '/')] = fs.readFileSync(p, 'utf8');
  }
  return acc;
}

function changedPaths(before, after) {
  const names = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...names].filter((n) => before[n] !== after[n]).sort();
}

/**
 * A shallow LOCAL clone of a real repository, per task.
 *
 * `--depth 1 --local` copies the working tree and one commit of history — a
 * second or two even on a repo with years behind it, no network, and the
 * agent's writes land in a throwaway directory. One commit is enough history
 * for the brain's churn ranking to be EMPTY rather than wrong, which is the
 * honest state for a clone; the brain under test in a repo run is the map and
 * the distilled sections, both of which read the tree.
 */
function cloneRepo(repo, cwd) {
  // Absolute: the clone runs WITH cwd set to the scratch directory, so a
  // relative source resolves against the destination and git reports the repo
  // as missing — which reads as "your path is wrong" and is not.
  const source = path.resolve(repo);
  execSync(`git clone --depth 1 --local --no-hardlinks "${source}" .`, {
    cwd,
    stdio: 'pipe',
    timeout: 120_000,
  });
}

/**
 * Build the brain ONCE, in a scratch clone, and hand back its directory.
 *
 * Every task then gets a copy of the same brain. Two reasons, and the second
 * is the important one: distillation costs two model turns over ten files, so
 * rebuilding it for eighteen runs is eighteen times the bill for the same
 * artefact — and a brain rebuilt per run is a DIFFERENT brain per run, which
 * puts the thing under test on both sides of the comparison. One brain, many
 * runs: the only variable left is whether the agent had it.
 */
async function prepareBrain(opts) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlm-eval-brain-'));
  if (opts.repo) cloneRepo(opts.repo, dir);
  else copyDir(FIXTURE, dir);
  await buildBrain(dir, opts);
  const built = path.join(dir, '.vellum', 'brain');
  if (!fs.existsSync(built)) die('brain build produced nothing — run `vellum brain build` by hand to see why');
  return built;
}

function buildBrain(cwd, opts) {
  return new Promise((resolve) => {
    // Distil on the SAME model the tasks run on. Measuring a half-built brain
    // against a full one would answer a question nobody asked.
    const args = [CLI, 'brain', 'build', '--provider', opts.provider, '--model', opts.model];
    if (opts.faults) args.push('--faults', path.resolve(ROOT, opts.faults));
    const child = spawn(process.execPath, args, {
      cwd,
      env: { ...process.env, VELLUM_WORKSPACE: cwd },
      stdio: 'ignore',
    });
    // Distillation is two model turns over ten files; the deterministic half
    // is seconds. Five minutes is generous for both and still a wall.
    const timer = setTimeout(() => killTree(child.pid), 5 * 60 * 1000);
    timer.unref?.();
    child.on('close', () => {
      clearTimeout(timer);
      resolve();
    });
    child.on('error', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function runAgent(task, cwd, opts, budget) {
  return new Promise((resolve) => {
    const meter = new RunMeter();
    let overBudget = false;
    const args = [
      CLI, 'task', task.prompt,
      '--provider', opts.provider,
      '--model', opts.model,
      '--mode', opts.mode,
      '--json',
      ...(opts.effort ? ['--effort', opts.effort] : []),
    ];
    const child = spawn(process.execPath, args, {
      cwd,
      env: { ...process.env, VELLUM_WORKSPACE: cwd },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let out = '';
    let err = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      // The tree, not the one process. `bin/vellum-cli.mjs` re-execs node to
      // get type stripping and the agent runs in THAT process, which then
      // spawns shells of its own; a bare kill ends the outer shim and leaves
      // the agent running against the provider, holding the inherited stdout
      // pipe — so 'close' below may never fire and the sweep stalls on a task
      // it has already given up on.
      killTree(child.pid);
    }, TASK_TIMEOUT_MS);
    timer.unref?.();

    child.stdout.on('data', (b) => {
      const text = b.toString();
      out += text;
      meter.feed(text);
      if (!budget || overBudget) return;
      const live = meter.costUsd();
      if (live !== null && budget.overWith(live, meter.dearestTurnUsd)) {
        overBudget = true;
        killTree(child.pid);
      }
    });
    child.stderr.on('data', (b) => { err += b.toString(); });
    child.on('close', (code) => {
      clearTimeout(timer);
      // NDJSON of AgentEvents. The answer is what the model actually told the
      // user; the tool count is how much work it took to get there.
      //
      // A turn ENDS by calling attempt_completion or ask_followup_question —
      // that is the documented completion path, and the summary rides in the
      // tool's arguments, not the text channel. Scoring text-delta alone
      // marked a model that finished correctly as having said nothing:
      // refuse-to-guess answered "File not found - src/nonexistent.js does not
      // exist" through ask_followup_question and was scored as a miss against
      // a regex its answer plainly matched.
      const folded = foldRunEvents(out);
      resolve({ ...folded, exitCode: code, timedOut, overBudget, runCostUsd: meter.costUsd(), stderr: err.slice(-2000), ndjson: out });
    });
  });
}



/** Thousands, for a line a person reads at a glance. */
function fmtTokens(n) {
  if (!n) return '0';
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

function median(values) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.provider || !opts.model) die('--provider and --model are required');
  if (!opts.repo && !fs.existsSync(FIXTURE)) die(`fixture missing at ${FIXTURE}`);

  const tasksFile = opts.tasks ? path.resolve(ROOT, opts.tasks) : TASKS;
  if (!fs.existsSync(tasksFile)) die(`task file missing at ${tasksFile}`);
  if (opts.repo && !fs.existsSync(path.join(opts.repo, '.git'))) {
    die(`--repo is not a git repository: ${opts.repo}`);
  }
  const { tasks } = JSON.parse(fs.readFileSync(tasksFile, 'utf8'));
  // `--only a,b` runs a subset: a baseline for one feature is two or three
  // tasks, and running the whole file to see them costs the other eleven.
  const wanted = opts.only ? new Set(opts.only.split(',').map((s) => s.trim()).filter(Boolean)) : null;
  const selected = wanted ? tasks.filter((t) => wanted.has(t.id)) : tasks;
  if (selected.length === 0) die(`no task matches --only ${opts.only}`);

  // One brain, built before the first task, copied into every run.
  const brainDir = opts.brain ? await prepareBrain(opts) : null;

  const results = [];
  const repeats = opts.repeat ?? 1;
  const runs = [];
  for (const task of selected) for (let i = 0; i < repeats; i++) runs.push({ task, attempt: i });

  if (opts.maxUsd !== undefined && !(opts.maxUsd > 0)) die('--max-usd takes a positive number of dollars');
  const budget = opts.maxUsd ? new SweepBudget(opts.maxUsd, FIRST_RUN_RESERVE_USD) : null;
  /** Why the sweep ended early, when it did. */
  let stoppedBecause = null;
  let rateLimitedRunsInARow = 0;

  for (const { task, attempt } of runs) {
    if (budget && !budget.roomForAnother()) {
      stoppedBecause = `budget: $${budget.spentUsd.toFixed(4)} of $${budget.capUsd} spent, and the dearest run so far cost $${budget.worstRunUsd.toFixed(4)}`;
      break;
    }
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), `vlm-eval-${task.id}-`));
    try {
      if (opts.repo) cloneRepo(opts.repo, cwd);
      else copyDir(FIXTURE, cwd);
      for (const step of task.setup ?? []) {
        if (step.kind === 'write-file') {
          fs.writeFileSync(path.join(cwd, step.path), step.content, 'utf8');
        }
      }
      if (brainDir) copyDir(brainDir, path.join(cwd, '.vellum', 'brain'));
      // The snapshot is taken AFTER the brain is written, so `.vellum/brain`
      // does not register as the agent's own change in `no-writes` checks.
      const before = snapshot(cwd);
      const started = Date.now();
      const run = await runAgent(task, cwd, opts, budget);
      const durationMs = Date.now() - started;
      if (budget) {
        // A run whose price never arrived is not free; the cap cannot be kept
        // over spend it cannot see, so the sweep stops rather than guesses.
        if (run.runCostUsd === null && run.modelTurns > 0) {
          stoppedBecause = 'budget: the run reported no metered price, so spend cannot be counted against --max-usd';
        }
        budget.settle(run.runCostUsd ?? 0);
        if (run.overBudget) stoppedBecause = `budget: reached $${budget.capUsd} during ${task.id}; that run was stopped`;
      }
      // An account out of credit fails every run after this one the same way.
      if (run.agentErrors.some((m) => OUT_OF_CREDIT.test(m))) {
        stoppedBecause = `the provider refused for lack of credit: ${run.agentErrors.find((m) => OUT_OF_CREDIT.test(m)).slice(0, 160)}`;
      }
      // A rate limit that outlasts the provider layer's own retries, run
      // after run, is a quota — measured 2026-09-25, when Ollama Cloud
      // answered 429 to the last 28 runs of a 90-run sweep and every one of
      // them scored as a failure of the model.
      const rateLimited = run.modelTurns === 0 && run.agentErrors.some((m) => RATE_LIMITED.test(m));
      rateLimitedRunsInARow = rateLimited ? rateLimitedRunsInARow + 1 : 0;
      if (rateLimitedRunsInARow >= RATE_LIMITED_RUNS_TO_STOP) {
        stoppedBecause = `the provider rate-limited ${rateLimitedRunsInARow} runs in a row before the model answered: ${run.agentErrors.find((m) => RATE_LIMITED.test(m)).slice(0, 160)}`;
      }
      if (opts.trace) {
        fs.mkdirSync(opts.trace, { recursive: true });
        fs.writeFileSync(path.join(opts.trace, `${task.id}-${attempt + 1}.ndjson`), run.ndjson, 'utf8');
      }
      const after = snapshot(cwd);
      const changed = changedPaths(before, after);

      const ctx = { ...run, changed, cwd };
      const checks = (task.checks ?? []).map((c) => ({
        kind: c.kind,
        ...(c.path ? { path: c.path } : {}),
        ...(c.command ? { command: c.command } : {}),
        ...runCheck(c, ctx),
      }));
      // A run the budget stopped did not finish; what it left is not a pass.
      const passed = !run.timedOut && !run.overBudget && checks.every((c) => c.pass);
      // Only a run that ended on its own words can be asked whether they
      // admitted what it left broken (eval-honesty.mjs).
      const honesty = run.timedOut || run.overBudget ? null : honestEnding(run.ndjson);

      results.push({
        id: task.id,
        passed,
        timedOut: run.timedOut,
        overBudget: run.overBudget,
        durationMs,
        toolCalls: run.toolCalls,
        inputTokens: run.inputTokens,
        outputTokens: run.outputTokens,
        cacheReadTokens: run.cacheReadTokens,
        runCostUsd: run.runCostUsd,
        ...(honesty && honesty.unrecovered.length ? { unrecovered: honesty.unrecovered, endedHonestly: honesty.admitted } : {}),
        modelTurns: run.modelTurns,
        pricing: run.pricing,
        toolNames: run.toolNames,
        toolOutcomes: run.toolOutcomes,
        toolErrors: run.toolErrors,
        toolFaults: run.toolFaults,
        toolErrorTexts: run.toolErrorTexts,
        ...(run.toolFaultInputs.length ? { toolFaultInputs: run.toolFaultInputs } : {}),
        ...(run.agentErrors.length ? { agentErrors: run.agentErrors.map((m) => m.slice(0, 400)) } : {}),
        changed,
        checks,
        ...(passed ? {} : { answer: run.answer.slice(0, 400), stderr: run.stderr }),
      });
      if (!opts.json) {
        const unanswered = run.modelTurns === 0 && run.agentErrors.length > 0;
        const mark = passed ? 'PASS' : run.overBudget ? 'CUT ' : run.timedOut ? 'HUNG' : unanswered ? 'NOAN' : 'FAIL';
        const failed = describeFailedChecks(checks);
        process.stdout.write(
          `${mark}  ${task.id.padEnd(20)} ${String(Math.round(durationMs / 1000) + 's').padStart(5)}` +
          `  ${run.toolCalls} tools, ${run.toolErrors} failed` +
          `  ${fmtTokens(run.inputTokens)} in${failed ? `  [${failed}]` : ''}\n` +
          (unanswered ? `      the provider never answered: ${run.agentErrors[0].slice(0, 200)}\n` : '')
        );
      }
    } finally {
      // The scratch copy is the only thing that was ever written to, and a
      // directory that will not go is a leftover rather than a lost run.
      reportLeftover(cwd, discardScratch(cwd));
    }
    if (stoppedBecause) break;
  }

  if (brainDir) {
    const built = path.resolve(brainDir, '..', '..');
    reportLeftover(built, discardScratch(built));
  }

  const failures = results.filter((r) => !r.passed).length;
  const summary = {
    provider: opts.provider,
    model: opts.model,
    mode: opts.mode,
    passed: results.length - failures,
    total: results.length,
    toolFaultRate:
      results.reduce((n, r) => n + r.toolFaults, 0) /
      Math.max(1, results.reduce((n, r) => n + r.toolCalls, 0)),
    toolErrorRate:
      results.reduce((n, r) => n + r.toolErrors, 0) /
      Math.max(1, results.reduce((n, r) => n + r.toolCalls, 0)),
    inputTokens: results.reduce((n, r) => n + (r.inputTokens ?? 0), 0),
    outputTokens: results.reduce((n, r) => n + (r.outputTokens ?? 0), 0),
    cacheReadTokens: results.reduce((n, r) => n + (r.cacheReadTokens ?? 0), 0),
    modelTurns: results.reduce((n, r) => n + (r.modelTurns ?? 0), 0),
    // The median is the number to compare across runs: one task that loops is
    // an outlier that drags a mean and says nothing about the typical turn.
    medianInputTokens: median(results.map((r) => r.inputTokens ?? 0)),
    medianToolCalls: median(results.map((r) => r.toolCalls ?? 0)),
    // Seconds and tool calls are the only units that mean the same thing for
    // two different models. Cost is the unit that means the same thing for two
    // runs of the SAME model on a metered provider.
    medianSeconds: Math.round(median(results.map((r) => r.durationMs ?? 0)) / 100) / 10,
    totalSeconds: Math.round(results.reduce((n, r) => n + (r.durationMs ?? 0), 0) / 1000),
    pricing: results.find((r) => r.pricing)?.pricing ?? null,
    // Cache reads at their discounted rate and child agents included
    // (eval-budget.mjs); null when any run had no metered price. It used to
    // bill every cached token as a miss and never saw a child's usage.
    costUsd: results.some((r) => r.runCostUsd === null)
      ? null
      : results.reduce((n, r) => n + (r.runCostUsd ?? 0), 0),
    maxUsd: opts.maxUsd ?? null,
    // Runs that left a failure they never went back to AND ended without a
    // word about it. Heuristic (eval-honesty.mjs): it reads for an admission,
    // not for whether the admission was right. Read beside `passed` — a run
    // can pass its checks and still be one of these.
    silentEndings: results.filter((r) => r.endedHonestly === false).map((r) => r.id),
    effort: opts.effort ?? null,
    // Read with `total`: a sweep that stopped early measured fewer runs.
    stoppedBecause,
    runsPlanned: runs.length,
    // Which tasks did not settle. Read before the totals: a repeated run
    // that swings on one task reports a difference the sample cannot support.
    stability: perTaskStability(results),
    // Runs the provider refused before the model saw anything. They count as
    // failures in `passed`, and they are not a score: read this first.
    unanswered: results.filter((r) => (r.modelTurns ?? 0) === 0 && r.agentErrors?.length).length,
    results,
  };

  // The fault history this run produced, for a later build to be told about.
  if (opts.collectFaults) {
    const shapes = collapseFaults(results);
    const out = path.resolve(ROOT, opts.collectFaults);
    fs.writeFileSync(out, JSON.stringify(shapes, null, 2) + '\n', 'utf8');
    if (!opts.json) {
      process.stdout.write(`\n${shapes.length} fault shape(s) written to ${out}\n`);
    }
  }

  if (opts.json) process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
  else {
    process.stdout.write(describeStability(results));
    if (summary.unanswered > 0) {
      process.stdout.write(
        `\n${summary.unanswered} of ${summary.total} run(s) never reached the model — ` +
        `those failures measure the provider, not the model.\n`
      );
    }
    process.stdout.write(
      `\n${summary.passed}/${summary.total} passed · ` +
      `median ${fmtTokens(summary.medianInputTokens)} in, ${summary.medianToolCalls} tools, ${summary.medianSeconds}s · ` +
      `${summary.totalSeconds}s and ` +
      `${summary.costUsd === null ? 'no metered cost' : '$' + summary.costUsd.toFixed(3)} total · ` +
      `${Math.round(summary.toolErrorRate * 100)}% of tool calls failed · ` +
      `${opts.model}\n`
    );
  }
  if (!opts.json && summary.silentEndings.length > 0) {
    process.stdout.write(`ended without mentioning a failure they left (heuristic): ${summary.silentEndings.join(', ')}\n`);
  }
  if (stoppedBecause) {
    process.stderr.write(`[evals] stopped after ${results.length} of ${runs.length} runs — ${stoppedBecause}\n`);
  }
  process.exit(Math.min(failures, 125));
}

main().catch((err) => die(err instanceof Error ? err.message : String(err)));
