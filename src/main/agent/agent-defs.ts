/**
 * Agent definitions — Claude-Code-style named subagents.
 *
 * A subagent is a reusable persona: an underlying mode (which gates tool
 * capabilities and supplies the base persona), an optional tool-name
 * allowlist, an optional model, and extra system-prompt instructions. The
 * agent dispatches to one via `new_task({ subagent_type, prompt })`.
 *
 * Definitions come from three sources, lowest precedence first:
 *   builtin  — `general-purpose` and `explore`, and only those two. It used
 *              to read "every mode (agent/plan/debug/...) plus" them, from
 *              before the personas were retired as modes; `new_task`'s own
 *              description carried the same twelve names until 2026-09-21
 *              and `agent-names.test.ts` now holds it to this list.
 *   user     — ~/.vellum/agents/<name>.md
 *   project  — <workspaceRoot>/.vellum/agents/<name>.md
 *
 * File format (markdown + YAML frontmatter):
 *   ---
 *   name: code-reviewer              # optional — defaults to the filename stem
 *   description: When Vellum should  # shown to the model so it can self-delegate
 *     reach for this agent
 *   mode: reviewer                   # optional — a built-in mode id; default `agent`
 *   tools: read_file, search_files   # optional — tool-name allowlist; omit = all the mode permits
 *   model: inherit                   # optional — `inherit` (default) | `fast` | a literal model id
 *   ---
 *   <the rest of the file is the agent's system-prompt instructions>
 */

import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as yaml from 'js-yaml';
import { MODES, type ModeId } from './modes';

export interface AgentDef {
  /** Unique id — used as `subagent_type`. Filename stem, or built-in key. */
  name: string;
  /** When to use this agent. Surfaced to the model so it can self-delegate. */
  description: string;
  /** Underlying mode — drives tool capabilities + base persona. Default `agent`. */
  mode: ModeId;
  /** Tool-name allowlist. Empty = every tool the mode permits. */
  tools: string[];
  /** `inherit` (parent's model) | `fast` (cheapest/fastest) | a literal model id. */
  model: string;
  /** Extra system-prompt content, appended after the mode's own addon. */
  instructions: string;
  source: 'builtin' | 'user' | 'project';
  /** Absolute path of the .md file, or null for built-ins. */
  path: string | null;
}

const MODE_IDS = new Set<string>(Object.keys(MODES));

/**
 * Built-in agents: the two synthesised ones, and nothing else.
 *
 * This used to mint one agent per mode, which is how the Agents tab came to
 * list thirteen things under a single word that meant two different jobs — the
 * MODE a chat runs in, and the SUBAGENT `new_task` dispatches to. They are not
 * the same axis, and the catalogue is about the second one. A user who wants
 * `reviewer` as a subagent writes `.vellum/agents/reviewer.md`; that path was
 * always the extension point and it still is.
 *
 * Lowest precedence; user/project files override by name.
 */
function builtinAgents(): AgentDef[] {
  const generalPurpose: AgentDef = {
    name: 'general-purpose',
    description:
      'Full tool access — multi-step coding work that does not fit a more specific agent. Use as the worker for parallel sub-tasks.',
    mode: 'agent',
    tools: [],
    model: 'inherit',
    instructions: '',
    source: 'builtin',
    path: null,
  };

  const explore: AgentDef = {
    name: 'explore',
    description:
      'Fast read-only codebase search/exploration — locate definitions, find references, map structure. Never edits or runs commands.',
    mode: 'ask',
    tools: ['read_file', 'list_files', 'search_files', 'search_code'],
    model: 'fast',
    instructions:
      'You are a fast, read-only codebase explorer. Locate files, read code, trace references, and summarise findings. Do not modify anything and do not run shell commands. Report concisely — what you found and exactly where (file:line). Use `search_code` when the request describes behaviour ("where are uploads validated") and `search_files` when you have a literal string to match. Finish with `attempt_completion` whose `result` IS the full report — every file, every location, every finding — not a sentence saying you made one; the report is all the caller receives.',
    source: 'builtin',
    path: null,
  };

  return [generalPurpose, explore];
}

function toStr(v: unknown, fallback: string): string {
  return typeof v === 'string' && v.trim() ? v.trim() : fallback;
}

function toToolList(v: unknown): string[] {
  if (Array.isArray(v)) {
    return v.filter((x): x is string => typeof x === 'string').map((s) => s.trim()).filter(Boolean);
  }
  if (typeof v === 'string') {
    return v.split(',').map((s) => s.trim()).filter(Boolean);
  }
  return [];
}

function parseFrontmatter(raw: string): { meta: Record<string, unknown>; body: string } {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { meta: {}, body: raw };
  let meta: Record<string, unknown> = {};
  try {
    const parsed = yaml.load(m[1] ?? '');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      meta = parsed as Record<string, unknown>;
    }
  } catch {
    // Malformed YAML — treat as no frontmatter.
  }
  return { meta, body: (m[2] ?? '').trimStart() };
}

function defFromFile(filePath: string, raw: string, source: 'user' | 'project'): AgentDef | null {
  const stem = path.basename(filePath).replace(/\.md$/i, '');
  if (!stem) return null;
  const { meta, body } = parseFrontmatter(raw);
  const modeRaw = toStr(meta['mode'], 'agent');
  const mode: ModeId = MODE_IDS.has(modeRaw) ? (modeRaw as ModeId) : 'agent';
  return {
    name: toStr(meta['name'], stem),
    description: toStr(meta['description'], ''),
    mode,
    tools: toToolList(meta['tools']),
    model: toStr(meta['model'], 'inherit'),
    instructions: body.trim(),
    source,
    path: filePath,
  };
}

async function loadDir(dir: string, source: 'user' | 'project'): Promise<AgentDef[]> {
  let files: string[];
  try {
    files = await fs.readdir(dir);
  } catch {
    return [];
  }
  const out: AgentDef[] = [];
  for (const name of files) {
    if (!name.toLowerCase().endsWith('.md')) continue;
    const filePath = path.join(dir, name);
    let raw: string;
    try {
      raw = await fs.readFile(filePath, 'utf-8');
    } catch {
      continue;
    }
    const def = defFromFile(filePath, raw, source);
    if (def) out.push(def);
  }
  return out;
}

/** Load every agent definition: built-ins, then `~/.vellum/agents/*.md`, then
 *  `<workspaceRoot>/.vellum/agents/*.md`. Later sources win on name collision. */
export async function loadAgentDefs(workspaceRoot: string | null): Promise<AgentDef[]> {
  const userDir = path.join(os.homedir(), '.vellum', 'agents');
  const projectDir = workspaceRoot ? path.join(workspaceRoot, '.vellum', 'agents') : null;
  const [user, project] = await Promise.all([
    loadDir(userDir, 'user'),
    projectDir ? loadDir(projectDir, 'project') : Promise.resolve([]),
  ]);
  const byName = new Map<string, AgentDef>();
  for (const def of [...builtinAgents(), ...user, ...project]) byName.set(def.name, def);
  return Array.from(byName.values());
}

export function resolveAgent(name: string, defs: AgentDef[]): AgentDef | undefined {
  return defs.find((d) => d.name === name);
}
