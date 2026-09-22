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
 *
 * `kinds` maps a `tool_use_id` to what KIND of error it answered with, out of
 * the `tool_outcomes` table. The transcript itself cannot say: a persisted
 * `tool_result` block carries `type`, `tool_use_id`, `content` and `is_error`
 * and nothing else. A call with no entry gets `kind: null`, which is a real
 * answer for an archive written before that table existed — not a fault.
 */
export function callsFrom(messages, kinds = new Map(), outcomesUnavailable = false) {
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
        // WHEN, which the report had no way to say. `null` and not 0 for an
        // archive whose rows carry no `ts`: zero is a date in 1970, and
        // not-measured is not measured-as-the-epoch.
        ts: typeof m.ts === 'number' ? m.ts : null,
        id: b.id,
        name: b.name,
        target: targetOf(b.name, b.input),
        answered: answer !== undefined,
        isError: answer?.isError === true,
        // A recorded kind always wins: the flag says what the ARCHIVE
        // could hold, never anything about one call.
        kind: kinds.get(b.id) ?? (outcomesUnavailable ? UNAVAILABLE_KIND : null),
        shape: answer?.isError ? faultShapeOf(answer.text) : '',
        // What the call asked for and what came back, so the cost of a call
        // and a repeat of one can be measured without walking the rows twice.
        input: b.input ?? {},
        resultChars: (answer?.text ?? '').length,
      });
    }
  });
  return calls;
}

/** The three kinds a tool result can carry, and the fourth thing a reader
 *  has to be able to say. `ToolResult.errorKind` defines the first three. */
const ERROR_KINDS = ['fault', 'exit', 'refusal'];

/**
 * The archive itself has no `tool_outcomes` table, so no call in it can
 * carry a kind. Measured 2026-09-22: `vellum-code` was last written
 * 2026-09-18, before the table existed, and its 19 errored calls were being
 * counted into the same `27 kind not recorded` as the dev build's genuine
 * pre-fix gaps — a number that reads as a harness which keeps forgetting and
 * is mostly a schema older than the feature.
 */
const UNAVAILABLE_KIND = 'unavailable';

/**
 * Of the calls that answered with an error, whose error was it.
 *
 * `is_error` says a call did not succeed. It does not say the TOOL failed:
 * `execute_command` returning a non-zero exit is the world answering, and a
 * write refused because its skill was never loaded is the harness working.
 * Counting those as failures is how a report says `design_contrast` is 35%
 * unreliable here when every one of those six was it measuring something and
 * reporting the count its own description calls the finding.
 *
 * An error whose kind was never recorded is `unrecorded`, never a fault —
 * the same rule `cacheReadTokens` follows, where "no hit" and "no answer" are
 * kept apart because only the second explains a bill. A kind this reader does
 * not know reads as unrecorded too: inventing a column for it would put a
 * number under a heading nobody can act on.
 */
export function errorKindSplit(calls) {
  const out = { fault: 0, exit: 0, refusal: 0, unrecorded: 0, unavailable: 0 };
  for (const c of calls) {
    if (!c.isError) continue;
    if (ERROR_KINDS.includes(c.kind)) out[c.kind]++;
    else if (c.kind === UNAVAILABLE_KIND) out.unavailable++;
    else out.unrecorded++;
  }
  return out;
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
      // The LAST hit, because the question a reader asks of a wall is whether
      // it is still there — not when it first appeared.
      if (c.ts !== null) current.lastSeen = c.ts;
      continue;
    }
    if (current) runs.push(current);
    current = { name: c.name, shape: c.shape, length: 1, lastSeen: c.ts ?? null };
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
    const row = byTool.get(c.name) ?? { name: c.name, calls: 0, errored: 0, unanswered: 0 };
    row.calls++;
    if (c.isError) row.errored++;
    if (!c.answered) row.unanswered++;
    byTool.set(c.name, row);
  }

  const runs = faultRuns(calls);
  const retries = retriesAfterFailure(calls);
  const immediate = retries.filter((r) => r.gap === 1);

  return {
    calls: calls.length,
    // ERRORED, not failed. A non-zero exit is the world answering and a
    // refused write is the harness working; neither is the tool failing, and
    // `errorKinds` is the only place that can say which is which.
    errored: calls.filter((c) => c.isError).length,
    errorKinds: errorKindSplit(calls),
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

// ---------------------------------------------------------------------------
// What a conversation COSTS
//
// The three measurements below were throwaway scripts first, and each returned
// something this codebase did not know about itself: reasoning is 62% of the
// transcript and is never sent to any provider but Anthropic; 9% of reads are
// a second read of an unchanged range; the compactor's fill estimate ran up to
// 2.5x high because of the first fact. A number that changed a decision has to
// be takeable again after the next change.
// ---------------------------------------------------------------------------

/** Characters per token, the same shape the fallback tokenizer uses. */
/**
 * Every archive on this machine, in the order a reader wants them.
 *
 * This was `defaultDb()` in the shell: it walked the same candidates and
 * returned the FIRST that existed, so the report was about one database and
 * said which one nowhere. Measured 2026-09-22 — the dev build held 5
 * conversations and 112 tool calls, the build it stopped before held 12 and
 * 448. A reader picking their next fix off "the walls, by calls spent on
 * them" was reading a fifth of the evidence.
 *
 * It answers a LIST, and an empty one when there is nothing, because "I found
 * no archive" and "here is a path that does not exist" send the caller
 * somewhere different.
 *
 * `exists` is injected so the decision can be asked a question without a
 * filesystem — the same reason `analyseArchive` takes its maps.
 */
export function archiveSources({ appData, home, exists }) {
  const candidates = [
    [appData, 'vellum-code-dev', 'vellum.db'],
    [appData, 'vellum-code', 'vellum.db'],
    [home, '.vellum', 'cli', 'vellum.db'],
  ];
  return candidates.map((parts) => parts.join('/')).filter((p) => exists(p));
}

/**
 * A conversation's key across several archives, and the name it is shown under.
 *
 * Defined as a pair because they are one encoding. The key carries the source
 * so two databases cannot merge one conversation — the boundary
 * `analyseArchive` exists to respect. The NAME is the raw id, because the
 * report's job is to hand a reader something they can pass straight back to
 * `--chat`, which filters on the raw id in SQL.
 *
 * Splitting them cost a report: the cost table printed `key.slice(0, 8)` and
 * the first eight characters of `vellum-code-dev:<uuid>` are `vellum-c` for
 * every conversation in the archive.
 */
const CHAT_KEY_SEP = ':';

export function chatKey(source, chatId) {
  return `${source}${CHAT_KEY_SEP}${chatId}`;
}

/** The BUILD a key names, or null when it carries no source. Its other
 *  half; they are one encoding and are defined together. */
export function sourceOf(key) {
  const at = key.indexOf(CHAT_KEY_SEP);
  return at === -1 ? null : key.slice(0, at);
}

/** The id inside a key, or the argument itself when it carries no source. */
export function chatIdOf(key) {
  const at = key.indexOf(CHAT_KEY_SEP);
  return at === -1 ? key : key.slice(at + 1);
}

export const CHARS_PER_TOKEN = 4;

/** Where the characters are, by block kind and by the tool that produced them. */
export function blockCensus(messages) {
  const uses = new Map();
  const byTool = new Map();
  let thinkingChars = 0;
  let assistantTextChars = 0;
  let userChars = 0;
  let resultChars = 0;

  for (const m of messages) {
    if (typeof m.content === 'string') {
      userChars += m.content.length;
      continue;
    }
    if (!Array.isArray(m.content)) continue;
    for (const b of m.content) {
      if (b?.type === 'tool_use') uses.set(b.id, b.name);
      else if (b?.type === 'thinking') thinkingChars += (b.text ?? '').length;
      else if (b?.type === 'text') {
        if (m.role === 'assistant') assistantTextChars += (b.text ?? '').length;
        else userChars += (b.text ?? '').length;
      } else if (b?.type === 'tool_result') {
        const len = typeof b.content === 'string' ? b.content.length : 0;
        resultChars += len;
        const name = uses.get(b.tool_use_id) ?? '(unknown)';
        const row = byTool.get(name) ?? { name, calls: 0, chars: 0, max: 0 };
        row.calls++;
        row.chars += len;
        row.max = Math.max(row.max, len);
        byTool.set(name, row);
      }
    }
  }

  const total = thinkingChars + assistantTextChars + userChars + resultChars;
  return {
    thinkingChars,
    assistantTextChars,
    userChars,
    resultChars,
    totalChars: total,
    /** The share that is reasoning. On this machine's archive: 0.62. */
    thinkingShare: total === 0 ? 0 : thinkingChars / total,
    byTool: [...byTool.values()].sort((a, b) => b.chars - a.chars),
  };
}

/**
 * Reads of a range that was already read.
 *
 * A repeat AFTER a write to that file is the model doing the right thing — the
 * bytes moved. One with no write in between is the context paid for twice, and
 * the tier-1 prune causes them by clipping read bodies, which is why this is
 * measured beside the fill estimate rather than on its own.
 */
export function repeatedReads(calls) {
  const WRITES = new Set(['write_to_file', 'replace_in_file']);
  const seen = new Map();
  const dirty = new Set();
  let reads = 0;
  let repeats = 0;
  let repeatsWithoutWrite = 0;
  let repeatChars = 0;

  for (const c of calls) {
    const raw = c.input?.path;
    if (typeof raw !== 'string' || raw === '') continue;
    const p = raw.replace(/\\/g, '/');
    if (WRITES.has(c.name)) {
      dirty.add(p);
      continue;
    }
    if (c.name !== 'read_file') continue;
    reads++;
    const range = `${c.input.start_line ?? ''}:${c.input.end_line ?? ''}`;
    if (seen.get(p) === range) {
      repeats++;
      repeatChars += c.resultChars ?? 0;
      if (!dirty.has(p)) repeatsWithoutWrite++;
    }
    seen.set(p, range);
    dirty.delete(p);
  }

  return { reads, repeats, repeatsWithoutWrite, repeatChars };
}

/**
 * The compactor's own walk, so a fill estimate can be taken both ways.
 *
 * Deliberately the same arithmetic as `agent/tokenize.ts` — three tokens of
 * envelope a message, characters over four for text — because the point is to
 * compare what the gate SAW with what the provider was actually sent, and two
 * different approximations would not be comparable.
 */
export function fillEstimate(messages, opts = {}) {
  const countThinking = opts.countThinking !== false;
  const tok = (s) => Math.ceil(String(s ?? '').length / CHARS_PER_TOKEN);
  let total = 0;
  for (const m of messages) {
    total += 3;
    if (typeof m.content === 'string') {
      total += tok(m.content);
      continue;
    }
    if (!Array.isArray(m.content)) continue;
    for (const b of m.content) {
      if (b?.type === 'thinking') {
        if (countThinking) total += tok(b.text);
      } else if (b?.type === 'text') total += tok(b.text);
      else if (b?.type === 'tool_result') total += tok(typeof b.content === 'string' ? b.content : '');
      else if (b?.type === 'tool_use') total += tok(b.name) + tok(JSON.stringify(b.input)) + 4;
      else if (b?.type === 'image') total += 85;
    }
  }
  return total;
}

/**
 * The whole archive, with conversation boundaries kept.
 *
 * The first shape of this flattened every chat into one call list, and that is
 * wrong twice. A file opened in one conversation and opened again in another
 * counted as a re-read — 12 instead of 10 on this machine's archive. And a run
 * of failures at the end of one chat joined a run at the start of the next,
 * which is the sequence `agent.ts`'s repeated-approach guard watches and which
 * cannot possibly span two histories.
 *
 * So each conversation is walked on its own and only the TOTALS are added up.
 * `fill` stays per conversation on purpose: a context window belongs to one
 * history, and an average across fourteen of them describes nothing.
 */
export function analyseArchive(byChat, kinds = new Map(), noOutcomeTable = new Set()) {
  const allCalls = [];
  const census = {
    thinkingChars: 0,
    assistantTextChars: 0,
    userChars: 0,
    resultChars: 0,
    totalChars: 0,
    thinkingShare: 0,
    byTool: [],
  };
  const byTool = new Map();
  const reads = { reads: 0, repeats: 0, repeatsWithoutWrite: 0, repeatChars: 0 };
  const runs = [];
  const fill = [];

  for (const [chat, messages] of byChat) {
    // Per build, because the archives are merged into one walk and only
    // some of them are old enough to lack the table.
    const calls = callsFrom(messages, kinds, noOutcomeTable.has(sourceOf(chat)));
    allCalls.push(...calls);
    runs.push(...faultRuns(calls));

    const r = repeatedReads(calls);
    reads.reads += r.reads;
    reads.repeats += r.repeats;
    reads.repeatsWithoutWrite += r.repeatsWithoutWrite;
    reads.repeatChars += r.repeatChars;

    const c = blockCensus(messages);
    census.thinkingChars += c.thinkingChars;
    census.assistantTextChars += c.assistantTextChars;
    census.userChars += c.userChars;
    census.resultChars += c.resultChars;
    census.totalChars += c.totalChars;
    for (const t of c.byTool) {
      const row = byTool.get(t.name) ?? { name: t.name, calls: 0, chars: 0, max: 0 };
      row.calls += t.calls;
      row.chars += t.chars;
      row.max = Math.max(row.max, t.max);
      byTool.set(t.name, row);
    }

    fill.push({
      chat,
      messages: messages.length,
      counted: fillEstimate(messages, { countThinking: true }),
      sent: fillEstimate(messages, { countThinking: false }),
    });
  }

  census.byTool = [...byTool.values()].sort((a, b) => b.chars - a.chars);
  census.thinkingShare = census.totalChars === 0 ? 0 : census.thinkingChars / census.totalChars;

  // The per-call totals summarise fine across chats; the SEQUENCE facts come
  // from the per-chat runs collected above, not from a second flat walk.
  const summary = summarise(allCalls);
  summary.runsOfThreePlus = runs.filter((r) => r.length >= 3).length;
  summary.longestRun = runs.reduce((n, r) => Math.max(n, r.length), 0);
  summary.topShapes = [
    ...runs.reduce((m, r) => {
      const key = `${r.name}\u0000${r.shape}`;
      const row = m.get(key) ?? { count: 0, lastSeen: null };
      row.count += r.length;
      // The newest hit across every run of this shape — a wall is current or
      // it is history, and the count alone cannot tell them apart.
      if (r.lastSeen !== null && (row.lastSeen === null || r.lastSeen > row.lastSeen)) {
        row.lastSeen = r.lastSeen;
      }
      return m.set(key, row);
    }, new Map()),
  ]
    .map(([k, row]) => ({
      tool: k.split('\u0000')[0],
      shape: k.split('\u0000')[1],
      count: row.count,
      lastSeen: row.lastSeen,
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  // When the archive itself was written. Every rate and every wall below is a
  // statement about this window and not about the code as it stands now.
  const stamps = allCalls.map((c) => c.ts).filter((t) => t !== null);
  summary.span = stamps.length
    ? { first: Math.min(...stamps), last: Math.max(...stamps) }
    : null;

  return { summary, census, reads, fill };
}
