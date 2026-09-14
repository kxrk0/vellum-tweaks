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
import { spawn, execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = path.join(ROOT, 'evals', 'fixture');
const TASKS = path.join(ROOT, 'evals', 'tasks.json');
const CLI = path.join(ROOT, 'bin', 'vellum-cli.mjs');

/** A task that has not finished by here is not slow, it is stuck. */
const TASK_TIMEOUT_MS = Number(process.env.VLM_EVAL_TIMEOUT_MS ?? 5 * 60 * 1000);

function parseArgs(argv) {
  const out = { only: null, json: false, mode: 'agent' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--provider') out.provider = argv[++i];
    else if (a === '--model') out.model = argv[++i];
    else if (a === '--mode') out.mode = argv[++i];
    else if (a === '--only') out.only = argv[++i];
    else if (a === '--json') out.json = true;
  }
  return out;
}

function die(msg) {
  process.stderr.write(`[evals] ${msg}\n`);
  process.exit(126);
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

function runAgent(task, cwd, opts) {
  return new Promise((resolve) => {
    const args = [
      CLI, 'task', task.prompt,
      '--provider', opts.provider,
      '--model', opts.model,
      '--mode', opts.mode,
      '--json',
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
      child.kill();
    }, TASK_TIMEOUT_MS);
    timer.unref?.();

    child.stdout.on('data', (b) => { out += b.toString(); });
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
      let answer = '';
      let toolCalls = 0;
      const toolNames = [];
      const toolInputs = [];
      let toolErrors = 0;
      // Errors the harness owns. A command that ran and returned non-zero
      // (`exit`) is the world answering, and a refusal is the harness doing
      // its job; neither says the tool failed. This is the number to watch.
      let toolFaults = 0;
      const toolFaultInputs = [];
      // The first line of every failed tool result, with the tool's name: an
      // error RATE says a model struggles here, the text says with what.
      const toolErrorTexts = [];
      // What the model sent, by call id, so a fault can show its input.
      const inputsById = new Map();
      const ANSWER_ARGS = { attempt_completion: 'result', ask_followup_question: 'question' };
      for (const line of out.split('\n')) {
        if (!line.trim()) continue;
        let ev;
        try { ev = JSON.parse(line); } catch { continue; }
        if (ev.type === 'text-delta' && typeof ev.text === 'string') answer += ev.text;
        else if (ev.type === 'tool-execute-start') {
          toolCalls++;
          if (ev.name) toolNames.push(ev.name);
          if (ev.name && ev.input && typeof ev.input === 'object') {
            toolInputs.push({ name: ev.name, input: ev.input });
            if (ev.id) inputsById.set(ev.id, ev.input);
          }
          const arg = ANSWER_ARGS[ev.name];
          const said = arg && ev.input ? ev.input[arg] : null;
          if (typeof said === 'string') answer += (answer ? '\n' : '') + said;
        } else if (ev.type === 'tool-execute-end' && ev.isError) {
          toolErrors++;
          if (ev.errorKind !== 'exit' && ev.errorKind !== 'refusal') toolFaults++;
          const first = String(ev.result ?? '').split('\n').find((l) => l.trim()) ?? '';
          toolErrorTexts.push(`${ev.name} [${ev.errorKind ?? 'fault'}]: ${first.slice(0, 160)}`);
          // A fault is the harness rejecting what the model sent; without the
          // input the rejection cannot be judged. Exits carry no input: the
          // command is in toolInputs and the output is the story.
          if (ev.errorKind !== 'exit' && ev.errorKind !== 'refusal' && inputsById.has(ev.id)) {
            toolFaultInputs.push({ name: ev.name, input: inputsById.get(ev.id), error: first.slice(0, 300) });
          }
        }
      }
      resolve({ answer, toolCalls, toolNames, toolInputs, toolErrors, toolFaults, toolFaultInputs, toolErrorTexts, exitCode: code, timedOut, stderr: err.slice(-2000) });
    });
  });
}

function runCheck(check, ctx) {
  switch (check.kind) {
    case 'answer-contains':
      return ctx.answer.toLowerCase().includes(String(check.value).toLowerCase());
    case 'answer-matches':
      return new RegExp(check.value, 'i').test(ctx.answer);
    case 'no-writes':
      return ctx.changed.length === 0;
    case 'file-unchanged':
      return !ctx.changed.includes(check.path);
    // The model called this tool at least once — delegation, asking, etc.
    case 'tool-called':
      return ctx.toolNames.includes(check.tool);
    case 'tool-not-called':
      return !ctx.toolNames.includes(check.tool);
    // Every call of `tool` carried a non-empty string in `arg` — the reason
    // sentence the row label is built from, for example.
    case 'tool-args-have': {
      const calls = ctx.toolInputs.filter((c) => c.name === check.tool);
      if (calls.length === 0) return false;
      return calls.every((c) => typeof c.input[check.arg] === 'string' && c.input[check.arg].trim().length > 0);
    }
    // At least one call of `tool` passed exactly this value in `arg`. The
    // check above only asks whether an argument was filled in; naming WHICH
    // skill was loaded, or which mode was asked for, needs the value.
    case 'tool-arg-is': {
      return ctx.toolInputs.some(
        (c) => c.name === check.tool && String(c.input[check.arg] ?? '') === String(check.value)
      );
    }
    case 'command-succeeds':
      try {
        // $VELLUM_SKILLS points at the built-in skills the app ships, so a
        // check can run the very script the skill under test declares — a
        // task that asks for a design is scored by that design's own auditor
        // rather than by a re-implementation of it that can drift. Expanded
        // HERE and not by a shell: `$VAR` is a variable in bash and four
        // literal characters in cmd.exe, and the check must mean the same
        // thing on both.
        const skillsDir = path.join(process.cwd(), 'resources', 'skills');
        const command = check.command.replaceAll('$VELLUM_SKILLS', skillsDir);
        execSync(command, {
          cwd: ctx.cwd,
          stdio: 'pipe',
          timeout: 60_000,
          env: { ...process.env, VELLUM_SKILLS: skillsDir },
        });
        return true;
      } catch {
        return false;
      }
    default:
      throw new Error(`unknown check kind: ${check.kind}`);
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.provider || !opts.model) die('--provider and --model are required');
  if (!fs.existsSync(FIXTURE)) die(`fixture missing at ${FIXTURE}`);

  const { tasks } = JSON.parse(fs.readFileSync(TASKS, 'utf8'));
  // `--only a,b` runs a subset: a baseline for one feature is two or three
  // tasks, and running the whole file to see them costs the other eleven.
  const wanted = opts.only ? new Set(opts.only.split(',').map((s) => s.trim()).filter(Boolean)) : null;
  const selected = wanted ? tasks.filter((t) => wanted.has(t.id)) : tasks;
  if (selected.length === 0) die(`no task matches --only ${opts.only}`);

  const results = [];
  for (const task of selected) {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), `vlm-eval-${task.id}-`));
    try {
      copyDir(FIXTURE, cwd);
      for (const step of task.setup ?? []) {
        if (step.kind === 'write-file') {
          fs.writeFileSync(path.join(cwd, step.path), step.content, 'utf8');
        }
      }
      const before = snapshot(cwd);
      const started = Date.now();
      const run = await runAgent(task, cwd, opts);
      const durationMs = Date.now() - started;
      const after = snapshot(cwd);
      const changed = changedPaths(before, after);

      const ctx = { ...run, changed, cwd };
      const checks = (task.checks ?? []).map((c) => ({
        kind: c.kind,
        ...(c.path ? { path: c.path } : {}),
        ...(c.command ? { command: c.command } : {}),
        pass: runCheck(c, ctx),
      }));
      const passed = !run.timedOut && checks.every((c) => c.pass);

      results.push({
        id: task.id,
        passed,
        timedOut: run.timedOut,
        durationMs,
        toolCalls: run.toolCalls,
        toolNames: run.toolNames,
        toolErrors: run.toolErrors,
        toolFaults: run.toolFaults,
        toolErrorTexts: run.toolErrorTexts,
        ...(run.toolFaultInputs.length ? { toolFaultInputs: run.toolFaultInputs } : {}),
        changed,
        checks,
        ...(passed ? {} : { answer: run.answer.slice(0, 400), stderr: run.stderr }),
      });
      if (!opts.json) {
        const mark = passed ? 'PASS' : run.timedOut ? 'HUNG' : 'FAIL';
        const failed = checks.filter((c) => !c.pass).map((c) => c.kind).join(', ');
        process.stdout.write(
          `${mark}  ${task.id.padEnd(20)} ${String(Math.round(durationMs / 1000) + 's').padStart(5)}` +
          `  ${run.toolCalls} tools, ${run.toolErrors} failed${failed ? `  [${failed}]` : ''}\n`
        );
      }
    } finally {
      // The scratch copy is the only thing that was ever written to.
      fs.rmSync(cwd, { recursive: true, force: true });
    }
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
    results,
  };

  if (opts.json) process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
  else {
    process.stdout.write(
      `\n${summary.passed}/${summary.total} passed · ` +
      `${Math.round(summary.toolErrorRate * 100)}% of tool calls failed · ` +
      `${opts.model}\n`
    );
  }
  process.exit(Math.min(failures, 125));
}

main().catch((err) => die(err instanceof Error ? err.message : String(err)));
