#!/usr/bin/env node
/**
 * Offline analyzer over the local vellum.db chat history. Pulls every
 * tool call across every session and answers the three questions you
 * actually want answered when tuning prompts / tool descriptions:
 *
 *   1. Which tools are most-used (and which are dead weight)?
 *   2. Which tools fail most often (high-fail = ambiguous description
 *      or model misuse — both prompt-engineering signals)?
 *   3. Which tool transitions are most common (A → B)? Frequent A → A
 *      = the model fighting the same tool; frequent X → run_tsc
 *      after a write = good verification habit; etc.
 *
 * Read-only — never touches the DB schema or messages. Default DB path
 * is the Electron userData location; override with --db <path>.
 *
 *   node scripts/analyze-tool-patterns.mjs                 # default DB
 *   node scripts/analyze-tool-patterns.mjs --top 30        # 30 rows
 *   node scripts/analyze-tool-patterns.mjs --db /path/x.db
 *
 * For this to load, better-sqlite3 must be on the Node ABI. The
 * `pretest` script in package.json does that swap; if you're running
 * this outside `npm test`, call `npm run rebuild:sqlite:node` first.
 */

import Database from 'better-sqlite3';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { parseArgs } from 'node:util';

function defaultDbPath() {
  if (process.platform === 'win32') {
    return path.join(process.env.APPDATA || os.homedir(), 'vellum-code', 'vellum.db');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'vellum-code', 'vellum.db');
  }
  return path.join(os.homedir(), '.config', 'vellum-code', 'vellum.db');
}

const { values } = parseArgs({
  options: {
    db: { type: 'string' },
    top: { type: 'string', default: '20' },
    help: { type: 'boolean', short: 'h' },
  },
});

if (values.help) {
  console.log('Usage: analyze-tool-patterns.mjs [--db <path>] [--top N]');
  process.exit(0);
}

const dbPath = values.db || defaultDbPath();
const top = Math.max(5, parseInt(values.top, 10) || 20);

if (!fs.existsSync(dbPath)) {
  console.error(`[analyze] Database not found: ${dbPath}`);
  console.error('  Pass --db <path> to point at a vellum.db file explicitly.');
  process.exit(1);
}

const db = new Database(dbPath, { readonly: true });

// Schema: chats(id, workspace_id, title, ...), messages(chat_id, role, content_blocks JSON, ts)
const rows = db.prepare(
  'SELECT chat_id, role, content_blocks, ts FROM messages ORDER BY chat_id, ts'
).all();

const transitions = new Map();   // "fromTool → toTool" → count
const toolUseCount = new Map();  // toolName → total calls
const toolFailCount = new Map(); // toolName → calls that produced is_error tool_result
const sessionStats = new Map();  // chat_id → [{ tool, toolUseId, success }]

// Latency tracking — message.ts of the tool_use's assistant message is the
// "start" timestamp; ts of the tool_result's user message is the "end".
// We use `messages.ts` (already selected) rather than a per-tool timer
// because that's all the DB stores; for sub-second tools this is noisy,
// but for anything ≥1s it's representative (LLM round-trips dominate).
const toolUseTs = new Map();     // toolUseId → ts (epoch ms)
const toolLatencies = new Map(); // toolName → number[] of (resultTs - useTs) ms deltas

for (const row of rows) {
  let blocks;
  try {
    blocks = JSON.parse(row.content_blocks);
  } catch {
    continue;
  }
  if (!Array.isArray(blocks)) continue;
  if (!sessionStats.has(row.chat_id)) sessionStats.set(row.chat_id, []);
  const session = sessionStats.get(row.chat_id);

  if (row.role === 'assistant') {
    for (const b of blocks) {
      if (b && b.type === 'tool_use' && typeof b.name === 'string') {
        session.push({ tool: b.name, toolUseId: b.id, success: true });
        toolUseCount.set(b.name, (toolUseCount.get(b.name) || 0) + 1);
        // Record start ts; we'll match against tool_result later.
        if (typeof b.id === 'string') {
          toolUseTs.set(b.id, { ts: row.ts, name: b.name });
        }
      }
    }
  } else if (row.role === 'user') {
    for (const b of blocks) {
      if (b && b.type === 'tool_result') {
        const id = b.tool_use_id;
        // Latency — pair this result with its tool_use; only computes when
        // the result message has a later ts (sanity guard against clock skew).
        const start = id ? toolUseTs.get(id) : undefined;
        if (start && typeof row.ts === 'number' && row.ts >= start.ts) {
          const delta = row.ts - start.ts;
          if (!toolLatencies.has(start.name)) toolLatencies.set(start.name, []);
          toolLatencies.get(start.name).push(delta);
          // Free the entry — we won't see this id again.
          toolUseTs.delete(id);
        }
        // Failure tally (existing behaviour).
        if (b.is_error === true) {
          let target = session.findLast?.((s) => s.toolUseId === id && s.success);
          if (!target) target = session.findLast?.((s) => s.success);
          if (target) {
            target.success = false;
            toolFailCount.set(target.tool, (toolFailCount.get(target.tool) || 0) + 1);
          }
        }
      }
    }
  }
}

// Percentile helper — assumes `sorted` is already sorted ascending.
function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  const frac = idx - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

function fmtMs(n) {
  if (n < 1000) return `${Math.round(n)} ms`;
  if (n < 60_000) return `${(n / 1000).toFixed(1)} s`;
  return `${(n / 60_000).toFixed(1)} m`;
}

// Build transitions per session — only consecutive tool calls count.
for (const [, session] of sessionStats) {
  for (let i = 1; i < session.length; i++) {
    const key = `${session[i - 1].tool} → ${session[i].tool}`;
    transitions.set(key, (transitions.get(key) || 0) + 1);
  }
}

// ── Subagent analysis ────────────────────────────────────────────────────────
// Subagent transcripts are NOT persisted to vellum.db (SubagentManager sets
// chatPersistence: undefined on every child agent). The only subagent footprint
// in the DB is the parent session's `new_task` tool_use blocks and their
// corresponding tool_result blocks.

// Collect every new_task invocation: { chatId, toolUseId, subagentType, input }
const newTaskCalls = [];        // { chatId, toolUseId, subagentType }
const newTaskResults = new Map(); // toolUseId → { isError, resultText }
// For post-dispatch transitions we need the per-session ordered event list.
// We'll reuse sessionStats (already populated) but also need position info.
const sessionNewTaskPositions = new Map(); // chat_id → Set<index in session[]>

for (const row of rows) {
  let blocks;
  try { blocks = JSON.parse(row.content_blocks); } catch { continue; }
  if (!Array.isArray(blocks)) continue;

  if (row.role === 'assistant') {
    for (const b of blocks) {
      if (b && b.type === 'tool_use' && b.name === 'new_task') {
        const subagentType =
          (b.input && typeof b.input.subagent_type === 'string')
            ? b.input.subagent_type
            : '(unspecified)';
        newTaskCalls.push({ chatId: row.chat_id, toolUseId: b.id, subagentType });
      }
    }
  } else if (row.role === 'user') {
    for (const b of blocks) {
      if (b && b.type === 'tool_result') {
        const resultText =
          Array.isArray(b.content)
            ? b.content.map((c) => (c && c.type === 'text' ? c.text : '')).join('')
            : (typeof b.content === 'string' ? b.content : '');
        newTaskResults.set(b.tool_use_id, { isError: b.is_error === true, resultText });
      }
    }
  }
}

// Map each new_task call to its position within sessionStats
for (const { chatId, toolUseId } of newTaskCalls) {
  const session = sessionStats.get(chatId) ?? [];
  const idx = session.findIndex((s) => s.toolUseId === toolUseId);
  if (!sessionNewTaskPositions.has(chatId)) sessionNewTaskPositions.set(chatId, new Set());
  if (idx !== -1) sessionNewTaskPositions.get(chatId).add(idx);
}

// Subagent type counts
const subagentTypeCounts = new Map(); // subagentType → count
for (const { subagentType } of newTaskCalls) {
  subagentTypeCounts.set(subagentType, (subagentTypeCounts.get(subagentType) || 0) + 1);
}

// Post-dispatch transitions: what tool name immediately follows a new_task result?
const postDispatchTransitions = new Map(); // "new_task → X" → count
for (const { chatId, toolUseId } of newTaskCalls) {
  const session = sessionStats.get(chatId) ?? [];
  const idx = session.findIndex((s) => s.toolUseId === toolUseId);
  if (idx === -1) continue;
  const next = session[idx + 1];
  const key = `new_task → ${next ? next.tool : '(session end)'}`;
  postDispatchTransitions.set(key, (postDispatchTransitions.get(key) || 0) + 1);
}

// Sessions by new_task dispatch count (depth proxy)
const dispatchCountPerSession = new Map(); // chatId → count of new_task calls
for (const { chatId } of newTaskCalls) {
  dispatchCountPerSession.set(chatId, (dispatchCountPerSession.get(chatId) || 0) + 1);
}

const totalDispatches = newTaskCalls.length;
const sessionsWithDispatches = dispatchCountPerSession.size;
// ─────────────────────────────────────────────────────────────────────────────

const totalCalls = [...toolUseCount.values()].reduce((a, b) => a + b, 0);
const totalSessions = sessionStats.size;
const sessionsWithTools = [...sessionStats.values()].filter((s) => s.length > 0).length;

console.log(`# Vellum-Code Tool Usage Patterns\n`);
console.log(`- **Source:** \`${dbPath}\``);
console.log(`- **Sessions in DB:** ${totalSessions} (${sessionsWithTools} with at least one tool call)`);
console.log(`- **Total tool calls:** ${totalCalls}`);
console.log(`- **Average calls per active session:** ${
  sessionsWithTools ? (totalCalls / sessionsWithTools).toFixed(1) : '0'
}`);
console.log('');

console.log(`## Top ${top} most-called tools\n`);
const sortedUse = [...toolUseCount.entries()]
  .sort((a, b) => b[1] - a[1])
  .slice(0, top);

if (sortedUse.length === 0) {
  console.log('_No tool calls recorded yet._\n');
} else {
  console.log('| Tool | Calls | Failures | Fail % |');
  console.log('|---|---:|---:|---:|');
  for (const [tool, calls] of sortedUse) {
    const fails = toolFailCount.get(tool) || 0;
    const pct = calls === 0 ? '0.0' : ((fails / calls) * 100).toFixed(1);
    console.log(`| \`${tool}\` | ${calls} | ${fails} | ${pct}% |`);
  }
  console.log('');
}

console.log(`## Top ${top} transitions (A → B)\n`);
const sortedTrans = [...transitions.entries()]
  .sort((a, b) => b[1] - a[1])
  .slice(0, top);

if (sortedTrans.length === 0) {
  console.log('_No tool transitions recorded yet._\n');
} else {
  console.log('| From → To | Count |');
  console.log('|---|---:|');
  for (const [pair, count] of sortedTrans) {
    console.log(`| ${pair} | ${count} |`);
  }
  console.log('');
}

console.log(`## Self-loops (A → A) — model fighting the same tool\n`);
const selfLoops = [...transitions.entries()]
  .filter(([pair]) => {
    const [from, to] = pair.split(' → ');
    return from === to;
  })
  .sort((a, b) => b[1] - a[1])
  .slice(0, 10);

if (selfLoops.length === 0) {
  console.log('_None._');
} else {
  for (const [pair, count] of selfLoops) {
    console.log(`- \`${pair}\` — ${count}× (high count here means the model retried the same tool; check whether the result format encourages a single-call answer)`);
  }
}
console.log('');

console.log(`## High-failure tools (>20% failure rate, ≥5 calls)\n`);
const flagged = [...toolUseCount.entries()]
  .filter(([tool, calls]) => calls >= 5 && (toolFailCount.get(tool) || 0) / calls > 0.2)
  .sort((a, b) => (toolFailCount.get(b[0]) || 0) / b[1] - (toolFailCount.get(a[0]) || 0) / a[1]);

if (flagged.length === 0) {
  console.log('_None._');
} else {
  for (const [tool, calls] of flagged) {
    const fails = toolFailCount.get(tool) || 0;
    const pct = ((fails / calls) * 100).toFixed(1);
    console.log(`- \`${tool}\` — ${fails}/${calls} failures (${pct}%). Description may be ambiguous; consider tightening "use when" / "do NOT use when".`);
  }
}

// ── Latency ──────────────────────────────────────────────────────────────────
// Per-tool wall-clock between assistant turn (tool_use emit) and the next
// user turn carrying the tool_result. Captures LLM round-trip + tool exec.
// p50 is the typical case; p95 surfaces the long tail (rare slow calls).
console.log(`\n## Per-tool latency (≥3 calls)\n`);
const latencyRows = [...toolLatencies.entries()]
  .filter(([, ds]) => ds.length >= 3)
  .map(([tool, deltas]) => {
    const sorted = [...deltas].sort((a, b) => a - b);
    const sum = sorted.reduce((a, b) => a + b, 0);
    return {
      tool,
      calls: sorted.length,
      avg: sum / sorted.length,
      p50: percentile(sorted, 0.5),
      p95: percentile(sorted, 0.95),
      max: sorted[sorted.length - 1],
    };
  })
  .sort((a, b) => b.p95 - a.p95);

if (latencyRows.length === 0) {
  console.log('_Not enough timing data yet — tools need ≥3 paired tool_use/tool_result samples._');
} else {
  console.log('| Tool | Calls | avg | p50 | p95 | max |');
  console.log('|---|---:|---:|---:|---:|---:|');
  for (const r of latencyRows.slice(0, top)) {
    console.log(
      `| \`${r.tool}\` | ${r.calls} | ${fmtMs(r.avg)} | ${fmtMs(r.p50)} | ${fmtMs(r.p95)} | ${fmtMs(r.max)} |`
    );
  }
}
console.log('');

// Slow tools — flag any tool whose p95 is over 8s, suggesting it could
// benefit from a timeout-friendly redesign or output-truncation tuning.
const SLOW_P95_MS = 8000;
const slowTools = latencyRows.filter((r) => r.p95 >= SLOW_P95_MS);
if (slowTools.length > 0) {
  console.log(`### Slow tools (p95 ≥ ${SLOW_P95_MS}ms)\n`);
  for (const r of slowTools) {
    console.log(`- \`${r.tool}\` — p95 ${fmtMs(r.p95)} across ${r.calls} calls. Consider trimming output, adding pagination, or surfacing progress to the model.`);
  }
  console.log('');
}

// ── Subagent sections ─────────────────────────────────────────────────────────
console.log(`## Subagent dispatch volume\n`);
console.log(
  `> **Note:** Subagent transcripts are NOT persisted (SubagentManager sets \`chatPersistence: undefined\`). ` +
  `Statistics below are derived from \`new_task\` tool calls in parent-session messages only.\n`
);
console.log(`- **Total \`new_task\` dispatches:** ${totalDispatches}`);
console.log(`- **Sessions that dispatched ≥1 subagent:** ${sessionsWithDispatches} of ${totalSessions}`);
console.log(`- **Average dispatches per session (all sessions):** ${
  totalSessions ? (totalDispatches / totalSessions).toFixed(2) : '0.00'
}`);
console.log(`- **Average dispatches per dispatching session:** ${
  sessionsWithDispatches ? (totalDispatches / sessionsWithDispatches).toFixed(2) : 'N/A'
}`);
console.log('');

console.log(`## Most-used subagent types (top 10)\n`);
const sortedSubagentTypes = [...subagentTypeCounts.entries()]
  .sort((a, b) => b[1] - a[1])
  .slice(0, 10);

if (sortedSubagentTypes.length === 0) {
  console.log('_No `new_task` calls recorded yet._\n');
} else {
  console.log('| subagent_type | Dispatches | % of total |');
  console.log('|---|---:|---:|');
  for (const [type, count] of sortedSubagentTypes) {
    const pct = totalDispatches ? ((count / totalDispatches) * 100).toFixed(1) : '0.0';
    console.log(`| \`${type}\` | ${count} | ${pct}% |`);
  }
  console.log('');
}

console.log(`## Post-dispatch behaviour (top 5 transitions from new_task)\n`);
const sortedPostDispatch = [...postDispatchTransitions.entries()]
  .sort((a, b) => b[1] - a[1])
  .slice(0, 5);

if (sortedPostDispatch.length === 0) {
  console.log('_No post-dispatch transitions recorded yet._\n');
} else {
  console.log(
    '_What the parent agent does immediately after receiving a `new_task` result. ' +
    '`(session end)` = subagent was the last tool call in the session._\n'
  );
  console.log('| Transition | Count |');
  console.log('|---|---:|');
  for (const [pair, count] of sortedPostDispatch) {
    console.log(`| \`${pair}\` | ${count} |`);
  }
  console.log('');
}

console.log(`## Subagent dispatch depth\n`);
const dispatchBuckets = [1, 2, 3, 5, 10];
if (sessionsWithDispatches === 0) {
  console.log('_No subagent dispatches recorded yet._\n');
} else {
  console.log('| Sessions with ≥N dispatches | N | Sessions |');
  console.log('|---|---:|---:|');
  for (const n of dispatchBuckets) {
    const count = [...dispatchCountPerSession.values()].filter((c) => c >= n).length;
    if (count === 0) break;
    console.log(`| ≥${n} dispatch${n === 1 ? '' : 'es'} | ${n} | ${count} |`);
  }
  console.log('');

  // Surface any session with an unusually high dispatch count
  const heavy = [...dispatchCountPerSession.entries()]
    .filter(([, c]) => c >= 5)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);
  if (heavy.length > 0) {
    console.log('**High-dispatch sessions (≥5 dispatches):**\n');
    for (const [chatId, count] of heavy) {
      console.log(`- Session \`${chatId}\`: ${count} dispatches`);
    }
    console.log('');
  }

  // Depth > 1: new_task calls whose tool_use_id appears as a new_task inside
  // a session other than its parent — impossible given current design (subagents
  // don't persist), so we surface 0 here with a note.
  console.log(
    `_Depth > 1 (subagent calling new_task): not detectable — ` +
    `subagent transcripts are in-memory only and not written to the DB._\n`
  );
}

db.close();
