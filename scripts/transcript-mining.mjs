/**
 * What the archive already knows.
 *
 * Every conversation this app has ever had is in `messages` — `tool_use`
 * blocks on the assistant rows, `tool_result` blocks on the user rows that
 * follow them. Nothing has ever read it back. Every claim about how the agent
 * behaves here has come either from a hand-counted screenshot or from the
 * eval, which is twelve synthetic tasks on one small model.
 *
 * These are the pure parts, so they can be tested without a database: pair the
 * calls with their results, say what each one was AIMED at, and measure the
 * two things that cost turns — a wall hit repeatedly, and a target the model
 * keeps coming back to.
 */

/** Shape-normalisation, mirrored from `tool-metrics.ts` via `run-evals.mjs`;
 *  see `fault-shape.test.ts`, which holds all three in step. */
export function faultShapeOf(text) {
  const firstLine = String(text).split(/\r?\n/)[0] ?? '';
  return firstLine
    .trim()
    .replace(/[A-Za-z]:[\\/][^\s'"]+|(?:[\w.-]+[\\/]){2,}[\w.-]+/g, '<path>')
    .replace(/'[^']*'|"[^"]*"|`[^`]*`/g, '<value>')
    .replace(/\/[^/\n]{1,80}\//g, '<value>')
    .replace(/\b\d+\b/g, '<n>')
    .slice(0, 160);
}

/**
 * What a call was aimed at.
 *
 * A path for the file tools, the command's first word for a shell run, the
 * pattern for a search. Without this "the model tried again" cannot be told
 * from "the model moved on" — the two look identical in a list of tool names.
 */
export function targetOf(name, input) {
  const i = input ?? {};
  if (typeof i.path === 'string') return i.path.replace(/\\/g, '/');
  if (typeof i.command === 'string') return i.command.trim().split(/\s+/)[0] ?? '';
  if (typeof i.regex === 'string') return i.regex;
  if (typeof i.query === 'string') return i.query;
  if (typeof i.url === 'string') return i.url;
  return '';
}

/**
 * Pair every `tool_use` with the `tool_result` that answered it.
 *
 * Results are matched by `tool_use_id` across the WHOLE transcript rather than
 * only the next message: a turn can interleave, and a call whose result never
 * arrived is a real thing to count, not a row to drop silently.
 */
export function callsFrom(messages) {
  const results = new Map();
  for (const m of messages) {
    if (!Array.isArray(m.content)) continue;
    for (const b of m.content) {
      if (b?.type !== 'tool_result') continue;
      const text = typeof b.content === 'string' ? b.content : JSON.stringify(b.content ?? '');
      results.set(b.tool_use_id, { isError: b.is_error === true, text });
    }
  }

  const calls = [];
  messages.forEach((m, index) => {
    if (m.role !== 'assistant' || !Array.isArray(m.content)) return;
    for (const b of m.content) {
      if (b?.type !== 'tool_use') continue;
      const answer = results.get(b.id);
      calls.push({
        index,
        id: b.id,
        name: b.name,
        target: targetOf(b.name, b.input),
        answered: answer !== undefined,
        isError: answer?.isError === true,
        shape: answer?.isError ? faultShapeOf(answer.text) : '',
      });
    }
  });
  return calls;
}

/**
 * Runs of failures of the same shape from the same tool, successes ignored.
 *
 * This is the sequence `agent.ts`'s repeated-approach guard watches — it
 * pushes only errors, so a success between two failures does not break the
 * chain. Counting the runs answers whether that guard has ever had anything
 * to fire on, which no one has checked since it was written.
 */
export function faultRuns(calls) {
  const runs = [];
  let current = null;
  for (const c of calls) {
    if (!c.isError) continue;
    if (current && current.name === c.name && current.shape === c.shape) {
      current.length++;
      continue;
    }
    if (current) runs.push(current);
    current = { name: c.name, shape: c.shape, length: 1 };
  }
  if (current) runs.push(current);
  return runs;
}

/**
 * For each failure, whether the model came back to the same target and how
 * many calls later.
 *
 * `gap` is 1 when the very next call retried it. A large gap with a success at
 * the end is the model going away, learning something and returning, which is
 * the behaviour worth protecting; a gap of 1 that fails again is the flail.
 */
export function retriesAfterFailure(calls) {
  const out = [];
  for (let i = 0; i < calls.length; i++) {
    const c = calls[i];
    if (!c.isError || !c.target) continue;
    const next = calls.findIndex((o, j) => j > i && o.name === c.name && o.target === c.target);
    out.push({
      name: c.name,
      target: c.target,
      shape: c.shape,
      gap: next === -1 ? null : next - i,
      recovered: next === -1 ? null : !calls[next].isError,
    });
  }
  return out;
}

/** One number per question, over a whole archive. */
export function summarise(calls) {
  const byTool = new Map();
  for (const c of calls) {
    const row = byTool.get(c.name) ?? { name: c.name, calls: 0, failed: 0, unanswered: 0 };
    row.calls++;
    if (c.isError) row.failed++;
    if (!c.answered) row.unanswered++;
    byTool.set(c.name, row);
  }

  const runs = faultRuns(calls);
  const retries = retriesAfterFailure(calls);
  const immediate = retries.filter((r) => r.gap === 1);

  return {
    calls: calls.length,
    failed: calls.filter((c) => c.isError).length,
    unanswered: calls.filter((c) => !c.answered).length,
    byTool: [...byTool.values()].sort((a, b) => b.calls - a.calls),
    // The guard fires at three. Anything shorter never reached it.
    runsOfThreePlus: runs.filter((r) => r.length >= 3).length,
    longestRun: runs.reduce((n, r) => Math.max(n, r.length), 0),
    retriedImmediately: immediate.length,
    // Of the immediate retries, how many worked. A low number is the case for
    // saying something at the first failure rather than the third.
    immediateRecovered: immediate.filter((r) => r.recovered).length,
    abandoned: retries.filter((r) => r.gap === null).length,
    topShapes: [...runs.reduce((m, r) => m.set(`${r.name}\u0000${r.shape}`, (m.get(`${r.name}\u0000${r.shape}`) ?? 0) + r.length), new Map())]
      .map(([k, count]) => ({ tool: k.split('\u0000')[0], shape: k.split('\u0000')[1], count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8),
  };
}
