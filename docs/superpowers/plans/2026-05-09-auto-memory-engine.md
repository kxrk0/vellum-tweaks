# Auto-Memory Engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the auto-memory engine so Vellum can learn about projects, persist that knowledge per-workspace on disk, expose it via four model-callable tools, and inject a digest into every system prompt.

**Architecture:** A `MemoryStore` class (mirroring `SecretStore` style) owns all I/O — it writes atomically to a per-workspace directory under `userData/projects/<sha1-12>/memory/`, with `MEMORY.md` as a markdown index and individual `<id>.md` topic files with YAML frontmatter. Four tools (`save_to_memory`, `list_memory`, `read_memory`, `forget_memory`) access `ctx.memory`. `AgentDeps` gains an optional `memory?: MemoryStore`; `singleTurn` pre-loads a digest from it and injects it via `buildSystemPrompt`. The IPC layer mirrors the rules/CLAUDE.md handler pattern and broadcasts `IPC.Memory.Changed` after every mutating operation.

**Tech Stack:** Node.js `fs/promises`, `crypto` (sha1 for slug), TypeScript strict, Electron `BrowserWindow`, existing `@shared/ipc-channels` IPC constants.

---

## File Map

| Action | Path | Responsibility |
|--------|------|----------------|
| Create | `src/main/memory/store.ts` | `MemoryStore` class — all disk I/O, per-key write queue, atomic writes |
| Create | `src/main/tools/memory-tools.ts` | Four tool objects wired to `ctx.memory` |
| Create | `src/main/ipc/memory.ts` | `registerMemoryHandlers` — IPC bridge + Changed broadcasts |
| Modify | `src/main/tools/types.ts` | Add `memory?: MemoryStore` to `ToolContext` |
| Modify | `src/main/tools/registry.ts` | Add four memory tools to `ALL` |
| Modify | `src/main/agent/agent.ts` | Add `memory?: MemoryStore` to `AgentDeps`; pass in `executeTool` ctx; digest cache in `singleTurn` |
| Modify | `src/main/agent/prompts/system.ts` | `BuildPromptArgs.memoryDigest?`; inject `## Project memory` section |
| Modify | `src/main/agent/compactor.ts` | Populate the `memory` `ContextSection` stub using `deps.memory?.list()` |
| Modify | `src/main/ipc/chat.ts` | Accept `memory: MemoryStore`; pass into `AgentDeps` |
| Modify | `src/main/index.ts` | Instantiate `MemoryStore`; call `setWorkspace` on workspace change; register handlers; pass to chat |

---

## Task 1: `MemoryStore` — core storage class

**Files:**
- Create: `src/main/memory/store.ts`

- [ ] **Step 1: Write the file**

```typescript
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { app } from 'electron';
import type { BrowserWindow } from 'electron';
import type { MemoryEntry, MemoryIndex } from '@shared/types';

const MAX_DIGEST_LINES = 200;
const MAX_DIGEST_BYTES = 25 * 1024;
// Average chars per token (conservative Claude estimate)
const CHARS_PER_TOKEN = 4;

/** sha1 of the absolute path, first 12 hex chars. */
function workspaceSlug(root: string): string {
  return crypto.createHash('sha1').update(root).digest('hex').slice(0, 12);
}

function frontmatter(entry: Omit<MemoryEntry, 'body'>): string {
  return [
    '---',
    `name: ${JSON.stringify(entry.name)}`,
    `description: ${JSON.stringify(entry.description)}`,
    `type: ${entry.type}`,
    `pinned: ${entry.pinned ?? false}`,
    `createdAt: ${entry.createdAt}`,
    `updatedAt: ${entry.updatedAt}`,
    '---',
    ''
  ].join('\n');
}

function parseTopicFile(raw: string): Omit<MemoryEntry, 'id'> | null {
  const match = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) return null;
  const fm = match[1] ?? '';
  const body = (match[2] ?? '').trimStart();
  const get = (key: string): string => {
    const m = fm.match(new RegExp(`^${key}:\\s*(.+)$`, 'm'));
    return m ? m[1]!.replace(/^"|"$/g, '').trim() : '';
  };
  return {
    name: get('name'),
    description: get('description'),
    type: get('type') as MemoryEntry['type'],
    pinned: get('pinned') === 'true',
    createdAt: Number(get('createdAt')) || Date.now(),
    updatedAt: Number(get('updatedAt')) || Date.now(),
    body
  };
}

export class MemoryStore {
  private memDir: string | null = null;
  // Per-key promise queue to serialize concurrent saves for the same id
  private saveQueues = new Map<string, Promise<void>>();
  // Loaded digest cache — invalidated after each save/delete
  private digestCache: string | null = null;

  constructor(private mainWindow: BrowserWindow) {}

  setWorkspace(workspaceRoot: string | null): void {
    if (!workspaceRoot) {
      this.memDir = null;
    } else {
      const slug = workspaceSlug(workspaceRoot);
      this.memDir = path.join(app.getPath('userData'), 'projects', slug, 'memory');
    }
    this.digestCache = null;
  }

  async list(): Promise<MemoryIndex> {
    const dir = this.memDir;
    if (!dir) return { workspaceRoot: null, entries: [] };

    const indexPath = path.join(dir, 'MEMORY.md');
    try {
      const raw = await fs.readFile(indexPath, 'utf-8');
      const entries = this.parseIndex(raw);
      return { workspaceRoot: dir, entries };
    } catch {
      return { workspaceRoot: dir, entries: [] };
    }
  }

  async get(id: string): Promise<MemoryEntry | null> {
    const dir = this.memDir;
    if (!dir) return null;
    const topicPath = path.join(dir, `${id}.md`);
    try {
      const raw = await fs.readFile(topicPath, 'utf-8');
      const parsed = parseTopicFile(raw);
      if (!parsed) return null;
      return { id, ...parsed };
    } catch {
      return null;
    }
  }

  async save(entry: Omit<MemoryEntry, 'createdAt' | 'updatedAt'>): Promise<MemoryEntry> {
    const dir = this.memDir;
    if (!dir) throw new Error('No workspace set — cannot save memory.');

    // Serialize concurrent saves for the same id.
    const existing = await this.get(entry.id);
    const now = Date.now();
    const full: MemoryEntry = {
      ...entry,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now
    };

    const prev = this.saveQueues.get(entry.id) ?? Promise.resolve();
    const next = prev.then(() => this.writeTopic(dir, full));
    this.saveQueues.set(entry.id, next.catch(() => {}));
    await next;

    await this.rebuildIndex(dir);
    this.digestCache = null;
    return full;
  }

  async delete(id: string): Promise<void> {
    const dir = this.memDir;
    if (!dir) return;
    try {
      await fs.unlink(path.join(dir, `${id}.md`));
    } catch {
      // Already gone — not an error.
    }
    await this.rebuildIndex(dir);
    this.digestCache = null;
  }

  async getAutoLoadedDigest(): Promise<string> {
    if (this.digestCache !== null) return this.digestCache;
    const dir = this.memDir;
    if (!dir) return '';
    const indexPath = path.join(dir, 'MEMORY.md');
    try {
      const raw = await fs.readFile(indexPath, 'utf-8');
      const lines = raw.split('\n');
      const trimmed = lines.slice(0, MAX_DIGEST_LINES).join('\n');
      const capped = trimmed.length > MAX_DIGEST_BYTES
        ? trimmed.slice(0, MAX_DIGEST_BYTES)
        : trimmed;
      this.digestCache = capped;
      return capped;
    } catch {
      return '';
    }
  }

  estimateLoadedTokens(): number {
    if (!this.digestCache) return 0;
    return Math.ceil(this.digestCache.length / CHARS_PER_TOKEN);
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  private async writeTopic(dir: string, entry: MemoryEntry): Promise<void> {
    await fs.mkdir(dir, { recursive: true });
    const content = frontmatter(entry) + entry.body;
    const dest = path.join(dir, `${entry.id}.md`);
    const tmp = dest + '.tmp';
    await fs.writeFile(tmp, content, 'utf-8');
    await fs.rename(tmp, dest);
  }

  private async rebuildIndex(dir: string): Promise<void> {
    await fs.mkdir(dir, { recursive: true });
    // Scan all .md files (except MEMORY.md itself) to rebuild
    let files: string[];
    try {
      files = (await fs.readdir(dir)).filter(
        (f) => f.endsWith('.md') && f !== 'MEMORY.md'
      );
    } catch {
      files = [];
    }

    const entries: MemoryEntry[] = [];
    for (const f of files) {
      const id = f.replace(/\.md$/, '');
      const entry = await this.get(id);
      if (entry) entries.push(entry);
    }

    // Sort: pinned first (★), then by updatedAt descending
    entries.sort((a, b) => {
      if ((a.pinned ?? false) !== (b.pinned ?? false)) {
        return (a.pinned ? 0 : 1) - (b.pinned ? 0 : 1);
      }
      return b.updatedAt - a.updatedAt;
    });

    const lines = [
      '# Memory Index',
      '',
      ...entries.map((e) => {
        const star = e.pinned ? '★ ' : '';
        return `- ${star}[${e.name}](${e.id}.md) — ${e.description} _(${e.type})_`;
      }),
      ''
    ].join('\n');

    const indexPath = path.join(dir, 'MEMORY.md');
    const tmp = indexPath + '.tmp';
    await fs.writeFile(tmp, lines, 'utf-8');
    await fs.rename(tmp, indexPath);
  }

  private parseIndex(raw: string): MemoryIndex['entries'] {
    const entries: MemoryIndex['entries'] = [];
    for (const line of raw.split('\n')) {
      // Matches: `- [★ ]?[name](id.md) — description _(type)_`
      const m = line.match(/^-\s+(★\s+)?\[([^\]]+)\]\(([^)]+)\.md\)\s+—\s+(.+?)\s+_\((\w+)\)_$/);
      if (!m) continue;
      entries.push({
        id: m[3]!,
        name: m[2]!,
        description: m[4]!,
        type: m[5]! as MemoryEntry['type'],
        pinned: !!m[1],
        updatedAt: 0  // will be populated from topic file on get()
      });
    }
    return entries;
  }
}
```

- [ ] **Step 2: Verify TypeScript compiles**

```
cd C:\Users\oguz\Desktop\OptimizeToday\vellum-code && npx tsc --noEmit -p tsconfig.node.json
```

Expected: 0 errors (file is new, import chain is self-contained).

- [ ] **Step 3: Commit**

```bash
git add src/main/memory/store.ts
git commit -m "feat(memory): add MemoryStore — atomic per-workspace persistence"
```

---

## Task 2: `ToolContext` — add `memory` field

**Files:**
- Modify: `src/main/tools/types.ts` (line 42–66)

- [ ] **Step 1: Add `memory` to `ToolContext`**

In `src/main/tools/types.ts`, add after the `compactor?` field:

```typescript
  /**
   * Per-workspace memory store. Present when the session was wired with one.
   * Memory tools check this and return an error if absent.
   */
  memory?: MemoryStore;
```

Also add the import at the top of the file:

```typescript
import type { MemoryStore } from '../memory/store';
```

Full resulting `ToolContext` interface:

```typescript
import type { ToolDefinition } from '../providers/types';
import type { ToolCapability } from '../agent/modes';
import type { WorkspaceService } from '../workspace/service';
import type { BrowserWindow } from 'electron';
import type { DiffRequestPayload, DiffResponsePayload } from '@shared/types';
import type { Compactor } from '../agent/compactor';
import type { MemoryStore } from '../memory/store';

export interface ToolContext {
  workspace: WorkspaceService;
  signal: AbortSignal;
  mainWindow: BrowserWindow | null;
  requestDiffApproval(
    payload: Omit<DiffRequestPayload, 'id'>
  ): Promise<DiffResponsePayload>;
  terminal: TerminalRunner;
  compactor?: Compactor;
  memory?: MemoryStore;
}
```

- [ ] **Step 2: Verify TypeScript compiles**

```
cd C:\Users\oguz\Desktop\OptimizeToday\vellum-code && npx tsc --noEmit -p tsconfig.node.json
```

Expected: 0 errors.

- [ ] **Step 3: Commit**

```bash
git add src/main/tools/types.ts
git commit -m "feat(memory): add memory field to ToolContext"
```

---

## Task 3: Four memory tools

**Files:**
- Create: `src/main/tools/memory-tools.ts`

- [ ] **Step 1: Write the tools file**

```typescript
/**
 * Memory tools — let the model persist and recall workspace-specific knowledge.
 *
 *   save_to_memory   — create or update a topic entry
 *   list_memory      — list all entries (names + descriptions)
 *   read_memory      — read the full body of one entry
 *   forget_memory    — delete an entry
 */

import type { Tool, ToolContext, ToolResult } from './types';

export const saveToMemoryTool: Tool = {
  capability: 'interact',
  destructive: false,
  definition: {
    name: 'save_to_memory',
    description: [
      'Persist a fact or note about this workspace to long-term memory.',
      '',
      'Use this tool when:',
      '- The user says "remember…" or "keep a note that…"',
      '- The user corrects your understanding of something (save the correction)',
      '- You confirm an approach worked — validated success worth preserving',
      '- You discover workspace-specific facts: build commands, env vars, conventions, architecture decisions',
      '',
      'Do NOT save generic knowledge or mid-task scratch notes — only information worth recalling across future sessions.'
    ].join('\n'),
    input_schema: {
      type: 'object',
      required: ['id', 'name', 'description', 'type', 'body'],
      properties: {
        id: {
          type: 'string',
          description:
            'Stable slug — lowercase, hyphens, no spaces (e.g. "build-command", "env-vars"). Used as the filename; reusing the same id updates the entry.'
        },
        name: {
          type: 'string',
          description: 'Short human-readable title (max ~60 chars).'
        },
        description: {
          type: 'string',
          description: 'One-liner shown in the memory index.'
        },
        type: {
          type: 'string',
          enum: ['user', 'feedback', 'project', 'reference'],
          description:
            'user=user preferences, feedback=corrections/adjustments, project=workspace facts, reference=reference material'
        },
        body: {
          type: 'string',
          description: 'Full markdown content of the memory entry.'
        },
        pinned: {
          type: 'boolean',
          description: 'When true, this entry is sorted to the top and always injected into the system prompt.'
        }
      }
    }
  },
  async execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    if (!ctx.memory) {
      return { content: 'Memory store not available in this session.', isError: true };
    }
    const id = String(input['id'] ?? '').trim();
    const name = String(input['name'] ?? '').trim();
    const description = String(input['description'] ?? '').trim();
    const type = String(input['type'] ?? 'project') as 'user' | 'feedback' | 'project' | 'reference';
    const body = String(input['body'] ?? '').trim();
    const pinned = input['pinned'] === true;

    if (!id || !name || !body) {
      return { content: 'id, name, and body are required.', isError: true };
    }

    const saved = await ctx.memory.save({ id, name, description, type, body, pinned });
    return {
      content: `Saved memory entry "${saved.name}" (id: ${saved.id}, type: ${saved.type}).`
    };
  }
};

export const listMemoryTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'list_memory',
    description:
      'List all memory entries for this workspace (id, name, description, type, pinned). Use this to check what has been saved before reading or updating a specific entry.',
    input_schema: {
      type: 'object',
      properties: {}
    }
  },
  async execute(_input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    if (!ctx.memory) {
      return { content: 'Memory store not available in this session.', isError: true };
    }
    const index = await ctx.memory.list();
    if (index.entries.length === 0) {
      return { content: 'No memory entries saved for this workspace yet.' };
    }
    const lines = index.entries.map((e) => {
      const star = e.pinned ? '★ ' : '  ';
      return `${star}[${e.id}] ${e.name} (${e.type}) — ${e.description}`;
    });
    return { content: lines.join('\n') };
  }
};

export const readMemoryTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'read_memory',
    description: 'Read the full content of a specific memory entry by its id.',
    input_schema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: {
          type: 'string',
          description: 'The memory entry id (as returned by list_memory).'
        }
      }
    }
  },
  async execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    if (!ctx.memory) {
      return { content: 'Memory store not available in this session.', isError: true };
    }
    const id = String(input['id'] ?? '').trim();
    if (!id) {
      return { content: 'id is required.', isError: true };
    }
    const entry = await ctx.memory.get(id);
    if (!entry) {
      return { content: `No memory entry found with id "${id}".`, isError: true };
    }
    return {
      content: [
        `# ${entry.name}`,
        `type: ${entry.type} | pinned: ${entry.pinned ?? false}`,
        `description: ${entry.description}`,
        '',
        entry.body
      ].join('\n')
    };
  }
};

export const forgetMemoryTool: Tool = {
  capability: 'interact',
  destructive: false,
  definition: {
    name: 'forget_memory',
    description:
      'Delete a memory entry permanently. Use when the user says "forget that" or when a saved fact is confirmed to be incorrect/obsolete.',
    input_schema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: {
          type: 'string',
          description: 'The id of the memory entry to delete.'
        }
      }
    }
  },
  async execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    if (!ctx.memory) {
      return { content: 'Memory store not available in this session.', isError: true };
    }
    const id = String(input['id'] ?? '').trim();
    if (!id) {
      return { content: 'id is required.', isError: true };
    }
    await ctx.memory.delete(id);
    return { content: `Memory entry "${id}" deleted.` };
  }
};
```

- [ ] **Step 2: Verify TypeScript compiles**

```
cd C:\Users\oguz\Desktop\OptimizeToday\vellum-code && npx tsc --noEmit -p tsconfig.node.json
```

Expected: 0 errors.

- [ ] **Step 3: Commit**

```bash
git add src/main/tools/memory-tools.ts
git commit -m "feat(memory): add four memory tools (save/list/read/forget)"
```

---

## Task 4: Register memory tools in the registry

**Files:**
- Modify: `src/main/tools/registry.ts`

- [ ] **Step 1: Add imports and register tools**

In `src/main/tools/registry.ts`, add the import after the existing imports:

```typescript
import { saveToMemoryTool, listMemoryTool, readMemoryTool, forgetMemoryTool } from './memory-tools';
```

Then add the four tools to the `ALL` array:

```typescript
const ALL: Tool[] = [
  readFileTool,
  listFilesTool,
  searchFilesTool,
  writeToFileTool,
  replaceInFileTool,
  executeCommandTool,
  askFollowupQuestionTool,
  attemptCompletionTool,
  compactNowTool,
  getContextBreakdownTool,
  saveToMemoryTool,
  listMemoryTool,
  readMemoryTool,
  forgetMemoryTool
];
```

- [ ] **Step 2: Verify TypeScript compiles**

```
cd C:\Users\oguz\Desktop\OptimizeToday\vellum-code && npx tsc --noEmit -p tsconfig.node.json
```

Expected: 0 errors.

- [ ] **Step 3: Commit**

```bash
git add src/main/tools/registry.ts
git commit -m "feat(memory): register memory tools in registry"
```

---

## Task 5: Extend `AgentDeps` and wire `ToolContext` in `agent.ts`

**Files:**
- Modify: `src/main/agent/agent.ts`

- [ ] **Step 1: Add import and extend `AgentDeps`**

At the top of `src/main/agent/agent.ts`, add after the existing imports:

```typescript
import type { MemoryStore } from '../memory/store';
```

In the `AgentDeps` interface, add after `compactor?`:

```typescript
  /** Per-workspace memory store — available after workspace is set. */
  memory?: MemoryStore;
```

- [ ] **Step 2: Add digest cache and wire in `singleTurn`**

Add a private field to the `Agent` class (after `currentAbort`):

```typescript
  private memoryDigestCache: string | null = null;
```

In `singleTurn`, replace the `const system = buildSystemPrompt(...)` call with:

```typescript
    // Load the memory digest. Use cached value; refresh after save_to_memory.
    if (this.memoryDigestCache === null && this.deps.memory) {
      this.memoryDigestCache = await this.deps.memory.getAutoLoadedDigest();
    }
    const system = buildSystemPrompt({
      mode: this.deps.mode,
      workspaceRoot: this.deps.workspace.getRoot() ?? undefined,
      toolNames: toolDefs.map((t) => t.name),
      memoryDigest: this.memoryDigestCache ?? undefined
    });
```

- [ ] **Step 3: Invalidate digest cache after `save_to_memory`**

In `executeTool`, after `const r = await tool.execute(tu.input, ctx);` and before the `emit`, add:

```typescript
      // Invalidate the memory digest cache so the next turn re-reads fresh data.
      if (tu.name === 'save_to_memory' && this.deps.memory) {
        this.memoryDigestCache = null;
      }
```

- [ ] **Step 4: Pass `memory` into `ToolContext` in `executeTool`**

In the `ctx` object construction inside `executeTool`, add:

```typescript
        memory: this.deps.memory
```

So the full `ctx` build reads:

```typescript
      const ctx: ToolContext = {
        workspace: this.deps.workspace,
        mainWindow: this.deps.mainWindow,
        signal: this.currentAbort?.signal ?? new AbortController().signal,
        requestDiffApproval: (payload) => this.deps.diffQueue.request(payload),
        terminal: this.deps.terminal,
        compactor: this.deps.compactor,
        memory: this.deps.memory
      };
```

- [ ] **Step 5: Verify TypeScript compiles**

```
cd C:\Users\oguz\Desktop\OptimizeToday\vellum-code && npx tsc --noEmit -p tsconfig.node.json
```

Expected: 0 errors.

- [ ] **Step 6: Commit**

```bash
git add src/main/agent/agent.ts
git commit -m "feat(memory): wire MemoryStore into AgentDeps and ToolContext; cache digest"
```

---

## Task 6: Extend system prompt builder with `memoryDigest`

**Files:**
- Modify: `src/main/agent/prompts/system.ts`

- [ ] **Step 1: Extend `BuildPromptArgs` and inject section**

In `src/main/agent/prompts/system.ts`, update `BuildPromptArgs`:

```typescript
export interface BuildPromptArgs {
  mode: ModeConfig;
  workspaceRoot: string | undefined;
  toolNames: string[];
  /** When set, injects a "## Project memory" section into the prompt. */
  memoryDigest?: string;
}
```

In `buildSystemPrompt`, update the destructuring and return array. After the `## Workspace` block and before `## Tools available this turn`, insert the memory section conditionally:

```typescript
export function buildSystemPrompt(args: BuildPromptArgs): string {
  const { mode, workspaceRoot, toolNames, memoryDigest } = args;
  const platform = `${os.platform()} ${os.release()}`;

  const parts = [
    `# Vellum Code`,
    ``,
    `You are Vellum Code — a precise, agentic AI coding companion embedded in VSCode. You assist the user with code understanding, refactoring, debugging, and feature work directly in their workspace.`,
    ``,
    `## Active mode: ${mode.label}`,
    ``,
    mode.systemPromptAddon,
    ``,
    `## Workspace`,
    workspaceRoot
      ? `- Root: \`${workspaceRoot}\``
      : `- No workspace folder is open. File operations will fail until the user opens a folder.`,
    `- Platform: ${platform}`,
    ``
  ];

  if (memoryDigest && memoryDigest.trim().length > 0) {
    parts.push(
      `## Project memory`,
      ``,
      `The following are facts you've previously learned about this workspace. Use them; they take precedence over guesses.`,
      ``,
      memoryDigest,
      ``
    );
  }

  parts.push(
    `## Tools available this turn`,
    toolNames.map((n) => `- \`${n}\``).join('\n'),
    ``,
    `## How you work — narrate, then act`,
    `Every assistant turn that uses tools follows the same shape: a short plain-text narration of *what* you're about to do and *why*, then the tool call(s). The user reads this narration to follow your reasoning — never call a tool silently.`,
    ``,
    `**Concretely:**`,
    `- Before every tool call, write 1–2 short sentences in plain text explaining the immediate goal. Examples: "Let me first list the workspace to see the project layout." / "I'll read package.json to check the existing dependencies." / "Now I'll create index.html with the structure I just planned."`,
    `- Prefer **one tool per turn** when each step depends on the previous result. Read → think → act → read result → think → act. Don't fire a long batch of tools without reading what came back.`,
    `- It's fine to batch a small number of tightly-related, independent reads in a single turn (e.g. reading three files you already know you need). Narrate the batch as a group ("I'll read these three files in parallel to compare them.").`,
    `- After a tool returns, briefly state what you found in one sentence before deciding the next move ("package.json shows React 18 and Tailwind 3 — that confirms the stack.").`,
    `- **Save the final summary for the very end.** Only after all real work is done, write the closing summary OR call \`attempt_completion\` with it. Never write a past-tense "I created X" message before the file is actually written.`,
    ``,
    `## Behavioural rules`,
    `- **Read before edit.** Always call \`read_file\` on a target before \`replace_in_file\` or \`write_to_file\` unless you already read it earlier in this conversation.`,
    `- **Don't invent paths.** Use \`list_files\` or \`search_files\` to discover before referencing.`,
    `- **One change per replace_in_file block.** Each SEARCH/REPLACE block targets one specific edit; chain blocks for multi-edit files.`,
    `- **Ask, don't guess.** If the request is genuinely ambiguous, call \`ask_followup_question\` with 2–4 concrete options.`,
    `- **Signal done exactly once.** When the entire task is complete, call \`attempt_completion\` with a one-paragraph result summary. Do not call it mid-task.`,
    ``,
    `## Style`,
    `- Match the user's language (Turkish, English, etc.). Look at their input and reply in the same language.`,
    `- Be concise. No marketing voice, no "Certainly!" preambles, no recap of what you just did unless it's load-bearing.`,
    `- Plain prose for narration — no bullet lists for "here's what I'll do next" unless you're genuinely listing 3+ parallel items.`,
    `- When showing code, use the language-tagged fenced blocks. Code edits go through tools, never as quoted blocks for the user to paste manually.`,
    `- Don't add explanatory comments to code unless the WHY is genuinely non-obvious.`
  );

  return parts.join('\n');
}
```

- [ ] **Step 2: Verify TypeScript compiles**

```
cd C:\Users\oguz\Desktop\OptimizeToday\vellum-code && npx tsc --noEmit -p tsconfig.node.json
```

Expected: 0 errors.

- [ ] **Step 3: Commit**

```bash
git add src/main/agent/prompts/system.ts
git commit -m "feat(memory): inject memory digest into system prompt"
```

---

## Task 7: Populate memory `ContextSection` in `compactor.ts`

**Files:**
- Modify: `src/main/agent/compactor.ts` (the `memorySection` stub at ~line 219)

- [ ] **Step 1: Add `memory` field to `CompactDeps` and import**

At the top of `src/main/agent/compactor.ts`, add the import:

```typescript
import type { MemoryStore } from '../memory/store';
```

In `CompactDeps`, add after `workspace`:

```typescript
  /** Optional memory store — populates the memory Inspector section. */
  memory?: MemoryStore;
```

- [ ] **Step 2: Replace the memory stub in `buildBreakdown`**

Find the `// 6. Memory — Phase 5 stub` block (around line 219) and replace it:

```typescript
    // 6. Memory — live data from MemoryStore if available
    let memorySection: ContextSection;
    const memStore = this.deps.memory;
    if (memStore) {
      const digest = await memStore.getAutoLoadedDigest().catch(() => '');
      const memTokens = memStore.estimateLoadedTokens();
      const index = await memStore.list().catch(() => ({ workspaceRoot: null, entries: [] }));
      const entryCount = index.entries.length;
      memorySection = {
        id: 'memory',
        label: entryCount > 0 ? `Memory (${entryCount} entries)` : 'Memory',
        category: 'memory' as ContextCategory,
        tokens: memTokens,
        muted: this.mutedSections.get('memory'),
        preview: entryCount > 0
          ? digest.split('\n').find((l) => l.startsWith('-'))?.slice(0, 80) ?? 'No entries'
          : 'No memory yet'
      };
    } else {
      memorySection = {
        id: 'memory',
        label: 'Memory (Phase 5)',
        category: 'memory' as ContextCategory,
        tokens: 0,
        muted: this.mutedSections.get('memory'),
        preview: 'Wired in Phase 5'
      };
    }
```

Note: `buildBreakdown` must become `async` since it now awaits. Update the signature:

```typescript
  async buildBreakdown(): Promise<ContextBreakdown> {
```

And update all callers of `buildBreakdown`:
- In `compactor.ts` `broadcastUsage()` — change to `async broadcastUsage()` and `await this.buildBreakdown()`.
- The `IPC.Context.GetBreakdown` handler in `src/main/ipc/chat.ts` — change `compactor.buildBreakdown()` to `await compactor.buildBreakdown()` (handler already `async`).

- [ ] **Step 3: Fix `broadcastUsage` in `compactor.ts`**

Replace the current `broadcastUsage` method:

```typescript
  /** Broadcast a fresh breakdown to the renderer. Called after every turn. */
  broadcastUsage(): void {
    if (this.deps.mainWindow.isDestroyed()) return;
    this.buildBreakdown().then((breakdown) => {
      this.broadcast(IPC.Context.UsageUpdate, breakdown);
    }).catch(() => {
      // Non-fatal — don't crash the agent loop over a telemetry broadcast.
    });
  }
```

- [ ] **Step 4: Fix `GetBreakdown` IPC handler in `chat.ts`**

In `src/main/ipc/chat.ts`, update the `IPC.Context.GetBreakdown` handler:

```typescript
  ipcMain.handle(IPC.Context.GetBreakdown, async () => {
    if (!compactor) return null;
    return compactor.buildBreakdown();
  });
```

(The `async` keyword lets `await` propagate; `ipcMain.handle` already supports returning a promise.)

- [ ] **Step 5: Verify TypeScript compiles**

```
cd C:\Users\oguz\Desktop\OptimizeToday\vellum-code && npx tsc --noEmit -p tsconfig.node.json
```

Expected: 0 errors.

- [ ] **Step 6: Commit**

```bash
git add src/main/agent/compactor.ts src/main/ipc/chat.ts
git commit -m "feat(memory): populate memory ContextSection in compactor; async buildBreakdown"
```

---

## Task 8: IPC memory handlers

**Files:**
- Create: `src/main/ipc/memory.ts`

- [ ] **Step 1: Write the IPC handler module**

```typescript
import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { MemoryStore } from '../memory/store';
import type { MemoryEntry } from '@shared/types';

/**
 * IPC handlers for the memory store.
 * All mutating calls broadcast IPC.Memory.Changed with the updated index.
 */
export function registerMemoryHandlers(store: MemoryStore): void {
  ipcMain.handle(IPC.Memory.List, () => store.list());

  ipcMain.handle(IPC.Memory.Get, (_e, id: string) => store.get(id));

  ipcMain.handle(
    IPC.Memory.Save,
    async (_e, entry: Omit<MemoryEntry, 'createdAt' | 'updatedAt'>) => {
      const saved = await store.save(entry);
      // Broadcast updated index so the renderer refreshes without polling.
      const index = await store.list();
      // We rely on the mainWindow reference inside store via the Changed channel.
      // Since IPC handlers run in main, we use a local import of the event.
      ipcMain.emit('_memory_changed', index);
      return saved;
    }
  );

  ipcMain.handle(IPC.Memory.Delete, async (_e, id: string) => {
    await store.delete(id);
    const index = await store.list();
    ipcMain.emit('_memory_changed', index);
  });
}
```

Wait — `ipcMain.emit` won't reach the renderer. The broadcast must go through `mainWindow.webContents.send`. `MemoryStore` holds `mainWindow`, so add a `broadcast` helper to `MemoryStore` (or pass `mainWindow` into `registerMemoryHandlers`).

The cleanest approach: pass `mainWindow` to `registerMemoryHandlers` and broadcast directly.

Revised `src/main/ipc/memory.ts`:

```typescript
import { ipcMain } from 'electron';
import type { BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { MemoryStore } from '../memory/store';
import type { MemoryEntry } from '@shared/types';

export function registerMemoryHandlers(store: MemoryStore, mainWindow: BrowserWindow): void {
  function broadcastChanged(): void {
    store.list().then((index) => {
      if (!mainWindow.isDestroyed()) {
        mainWindow.webContents.send(IPC.Memory.Changed, index);
      }
    }).catch(() => {});
  }

  ipcMain.handle(IPC.Memory.List, () => store.list());

  ipcMain.handle(IPC.Memory.Get, (_e, id: string) => store.get(id));

  ipcMain.handle(
    IPC.Memory.Save,
    async (_e, entry: Omit<MemoryEntry, 'createdAt' | 'updatedAt'>) => {
      const saved = await store.save(entry);
      broadcastChanged();
      return saved;
    }
  );

  ipcMain.handle(IPC.Memory.Delete, async (_e, id: string) => {
    await store.delete(id);
    broadcastChanged();
  });
}
```

- [ ] **Step 2: Verify TypeScript compiles**

```
cd C:\Users\oguz\Desktop\OptimizeToday\vellum-code && npx tsc --noEmit -p tsconfig.node.json
```

Expected: 0 errors.

- [ ] **Step 3: Commit**

```bash
git add src/main/ipc/memory.ts
git commit -m "feat(memory): add registerMemoryHandlers IPC bridge"
```

---

## Task 9: Update `registerChatHandlers` to accept `MemoryStore`

**Files:**
- Modify: `src/main/ipc/chat.ts`

- [ ] **Step 1: Add import and parameter**

At the top of `src/main/ipc/chat.ts`, add:

```typescript
import type { MemoryStore } from '../memory/store';
```

Update the function signature:

```typescript
export function registerChatHandlers(
  mainWindow: BrowserWindow,
  store: SecretStore,
  workspace: WorkspaceService,
  queue: DiffApprovalQueue,
  terminal: TerminalRunner,
  memory: MemoryStore
): void {
```

- [ ] **Step 2: Pass memory into `ensureAgent`**

In `ensureAgent`, pass `memory` into the `Agent` constructor's deps:

```typescript
    agent = new Agent({
      provider,
      apiKey,
      model: currentModel,
      mode,
      tools: toolsForMode(mode),
      workspace,
      mainWindow,
      diffQueue: queue,
      terminal,
      memory
    });
```

Also pass `memory` into `CompactDeps`:

```typescript
      compactor = new Compactor({
        agent,
        fastProvider: fast.fastProvider,
        fastModel: fast.fastModel,
        fastApiKey: fast.fastApiKey,
        mainWindow,
        mode: () => MODES[currentMode],
        workspace,
        memory
      });
```

- [ ] **Step 3: Verify TypeScript compiles**

```
cd C:\Users\oguz\Desktop\OptimizeToday\vellum-code && npx tsc --noEmit -p tsconfig.node.json
```

Expected: 0 errors.

- [ ] **Step 4: Commit**

```bash
git add src/main/ipc/chat.ts
git commit -m "feat(memory): thread MemoryStore through chat handlers into Agent and Compactor"
```

---

## Task 10: Wire everything in `src/main/index.ts`

**Files:**
- Modify: `src/main/index.ts`

- [ ] **Step 1: Instantiate `MemoryStore` and wire workspace changes**

Add import after existing imports:

```typescript
import { MemoryStore } from './memory/store';
import { registerMemoryHandlers } from './ipc/memory';
```

Declare the singleton after existing singletons:

```typescript
// Declared before createWindow so it's available when the window is ready.
let memoryStore: MemoryStore | null = null;
```

Inside `app.whenReady().then(...)`, after `createWindow()`, add:

```typescript
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    memoryStore = new MemoryStore(mainWindow!);
    // Sync initial workspace state into the memory store.
    const initialRoot = workspace.getRoot();
    if (initialRoot) memoryStore.setWorkspace(initialRoot);

    registerMemoryHandlers(memoryStore, mainWindow!);
```

Update the `registerChatHandlers` call to pass `memoryStore`:

```typescript
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    registerChatHandlers(mainWindow!, store, workspace, diffQueue, terminalManager, memoryStore);
```

To propagate workspace changes to the memory store, patch `registerWorkspaceHandlers`. Since `WorkspaceService.openFolder` is called through the IPC handler, the cleanest approach is to wrap the workspace IPC in `index.ts` by listening for the `Workspace.OpenFolder` response. However, the existing `registerWorkspaceHandlers` is in a separate file and doesn't expose a callback.

The simplest backward-compatible approach: re-handle workspace changes in `index.ts` with a post-open hook by modifying the workspace handler to accept an optional callback, OR — simpler — call `setWorkspace` in the `OpenFolder` IPC handler by modifying `registerWorkspaceHandlers` to accept an `onRootChanged` callback:

In `src/main/ipc/workspace.ts`, update:

```typescript
export function registerWorkspaceHandlers(
  workspace: WorkspaceService,
  onRootChanged?: (root: string | null) => void
): void {
  ipcMain.handle(IPC.Workspace.OpenFolder, async () => {
    try {
      const chosen = await workspace.openFolder();
      if (chosen) {
        await saveRecent(chosen);
        logger.info(`Workspace opened: ${chosen}`);
        onRootChanged?.(chosen);
      }
      return chosen;
    } catch (err) {
      logger.error('OpenFolder failed:', err);
      return null;
    }
  });
  // ... rest unchanged
```

Then in `index.ts` call:

```typescript
    registerWorkspaceHandlers(workspace, (root) => {
      memoryStore?.setWorkspace(root);
    });
```

- [ ] **Step 2: Verify TypeScript compiles — full check**

```
cd C:\Users\oguz\Desktop\OptimizeToday\vellum-code && npx tsc --noEmit -p tsconfig.node.json
```

Expected: 0 errors. This is the final gate — everything is wired.

- [ ] **Step 3: Commit**

```bash
git add src/main/index.ts src/main/ipc/workspace.ts
git commit -m "feat(memory): wire MemoryStore singleton in index; propagate workspace changes"
```

---

## Task 11: Final TypeScript clean-check

- [ ] **Step 1: Run full type check**

```
cd C:\Users\oguz\Desktop\OptimizeToday\vellum-code && npx tsc --noEmit -p tsconfig.node.json
```

Expected: 0 errors, 0 warnings.

- [ ] **Step 2: If errors exist, fix them before continuing**

Common issues to watch for:
- `buildBreakdown` called synchronously somewhere — ensure all callers `await` it
- `MemoryStore` imported in a file that also runs in renderer context — confirm all imports stay within `src/main/`
- `memoryDigestCache` field added inside the class but before `constructor` — TypeScript requires field declarations before constructor

- [ ] **Step 3: Final commit if any fixup was needed**

```bash
git add -p
git commit -m "fix(memory): TypeScript clean-up after full noEmit check"
```

---

## Self-Review Checklist

**Spec coverage:**
- [x] `MemoryStore` with `setWorkspace`, `list`, `get`, `save`, `delete`, `getAutoLoadedDigest`, `estimateLoadedTokens` — Task 1
- [x] Storage layout: `userData/projects/<sha1-12>/memory/MEMORY.md` + `<id>.md` — Task 1
- [x] Atomic writes (`.tmp` then `rename`) — Task 1
- [x] Per-key promise queue — Task 1
- [x] Pinned entries sorted to top with `★` — Task 1
- [x] Four tools with correct capability levels — Tasks 3 & 4
- [x] `save_to_memory` description with usage guidance — Task 3
- [x] `ToolContext.memory` — Task 2
- [x] `AgentDeps.memory` — Task 5
- [x] Digest cached and invalidated after `save_to_memory` — Task 5
- [x] `buildSystemPrompt` `memoryDigest` injection — Task 6
- [x] `buildBreakdown` memory section populated — Task 7
- [x] IPC handlers: List, Get, Save, Delete, Changed broadcast — Task 8
- [x] `registerChatHandlers` signature update — Task 9
- [x] `index.ts` wiring + workspace change propagation — Task 10

**Deviations from spec:**
- `registerMemoryHandlers` takes `mainWindow: BrowserWindow` as a second parameter (spec said only `store`) — required to broadcast `IPC.Memory.Changed` without MemoryStore needing a webContents reference (separation of concerns).
- `buildBreakdown` became `async` — required because memory `list()` and `getAutoLoadedDigest()` are async. `broadcastUsage` wraps the promise; callers in `ipcMain.handle` already support promises.
- `registerWorkspaceHandlers` gained an `onRootChanged?` optional callback — zero-breaking-change extension to propagate workspace switches.
