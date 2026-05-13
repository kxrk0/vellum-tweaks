/**
 * Slash command registry — Phase 4D / Phase 16A.
 *
 * Built-in commands are defined statically. Skills are merged dynamically
 * on app boot via loadSkillCommands() — each skill with
 * disable-model-invocation=true becomes a slash-only command; others
 * also expose an agent tool path (Phase 16B).
 */

import { host } from './host';
import { useChat } from '../stores/chat';
import type { Turn } from '../stores/chat';

export interface SlashCommandArg {
  name: string;
  description: string;
  required?: boolean;
}

export interface SlashCommandContext {
  /** Everything after the command name + space in the textarea. */
  rawArgs: string;
  closeDropdown(): void;
  clearDraft(): void;
}

export interface SlashCommand {
  id: string;
  /** Displayed label in the dropdown — shown as `/compact`. */
  label: string;
  /** One-liner shown next to the label. */
  description: string;
  args?: SlashCommandArg[];
  handler(ctx: SlashCommandContext): Promise<void> | void;
  /**
   * When false the command is hidden from the dropdown but still
   * executable via direct typing. Defaults to true.
   */
  visible?: boolean;
}

// ── Built-ins ──────────────────────────────────────────────────────────────

const compactCommand: SlashCommand = {
  id: 'compact',
  label: '/compact',
  description: 'Summarise conversation history to free up context window',
  args: [{ name: 'focus', description: 'Optional topic to preserve verbatim' }],
  visible: true,
  async handler({ rawArgs, clearDraft }) {
    clearDraft();
    const focus = rawArgs.trim() || undefined;
    await window.api.context.compactNow({ focus, reason: 'manual' });
  }
};

const clearCommand: SlashCommand = {
  id: 'clear',
  label: '/clear',
  description: 'Reset the current chat session',
  visible: true,
  handler({ clearDraft }) {
    clearDraft();
    host.send({ type: 'reset-chat' });
    useChat.getState().resetChat();
  }
};

const memoryCommand: SlashCommand = {
  id: 'memory',
  label: '/memory',
  description: 'Open the Memory settings tab',
  visible: true,
  handler({ clearDraft }) {
    clearDraft();
    // Phase 5 will wire this to the Settings modal's Memory tab.
    // For now surface a toast so the user knows it was received.
    if (typeof window !== 'undefined' && window.api) {
      // We can't call host.dispatch directly (private), so we route
      // through the preload's broadcast mechanism via a no-op that the
      // toast overlay will pick up when Phase 5 wires it in.
      // Temporary: log to console so the action is not silent.
      console.info('[slash/memory] Memory tab coming Phase 5');
    }
  }
};

const exportMarkdownCommand: SlashCommand = {
  id: 'export',
  label: '/export',
  description: 'Export this conversation to a Markdown file',
  visible: true,
  handler({ clearDraft }) {
    clearDraft();
    const { turns } = useChat.getState();
    const md = serializeTurnsToMarkdown(turns);
    const now = new Date();
    const defaultName = `chat-${now.toISOString().slice(0, 10)}.md`;
    void window.api.fs.saveFileDialog(defaultName, md);
  }
};

export const slashCommands: SlashCommand[] = [
  compactCommand,
  clearCommand,
  memoryCommand,
  exportMarkdownCommand
];

// ── Skill commands ─────────────────────────────────────────────────────────

/**
 * Parse a raw args string into a Record<string, string> suitable for
 * window.api.skills.execute. The frontmatter argument definitions aren't
 * available here at parse time, so we produce numeric keys ("0", "1", …)
 * matching the positional substitution in SkillLoader.resolve.
 */
function parseArgs(rawArgs: string): Record<string, string> {
  // Shell-ish split on whitespace that respects quoted strings.
  const tokens: string[] = [];
  let current = '';
  let inQuote: '"' | "'" | null = null;

  for (const ch of rawArgs) {
    if (inQuote) {
      if (ch === inQuote) {
        inQuote = null;
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      inQuote = ch;
    } else if (ch === ' ' || ch === '\t') {
      if (current) { tokens.push(current); current = ''; }
    } else {
      current += ch;
    }
  }
  if (current) tokens.push(current);

  const result: Record<string, string> = {};
  tokens.forEach((t, i) => { result[String(i)] = t; });
  return result;
}

/**
 * Merge skills from the main process into the slash command registry.
 * Should be called once on app boot (after the preload bridge is ready).
 * Subsequent changes are broadcast via window.api.skills.onChanged —
 * callers are expected to invoke this function again on each broadcast.
 */
export async function loadSkillCommands(): Promise<void> {
  if (typeof window === 'undefined' || !window.api?.skills) return;

  const summaries = await window.api.skills.list().catch(() => []);

  // Remove previously registered skill commands before re-adding.
  const existingIds = new Set(slashCommands.map((c) => c.id));
  for (let i = slashCommands.length - 1; i >= 0; i--) {
    if (slashCommands[i]!.id.startsWith('skill.')) {
      slashCommands.splice(i, 1);
    }
  }
  void existingIds; // suppress unused warning

  for (const skill of summaries) {
    const cmd: SlashCommand = {
      id: `skill.${skill.id}`,
      label: `/${skill.id}`,
      description: skill.description,
      visible: true,
      async handler({ rawArgs, clearDraft }) {
        clearDraft();
        const args = parseArgs(rawArgs);
        await window.api.skills.execute(skill.id, args);
      }
    };
    slashCommands.push(cmd);
  }
}

// ── Markdown export ────────────────────────────────────────────────────────

function serializeTurnsToMarkdown(turns: Turn[]): string {
  const { toolCalls } = useChat.getState();
  const lines: string[] = ['# Chat Export', ''];

  for (const t of turns) {
    if (t.kind === 'user') {
      lines.push('## You', '', t.turn.text, '');
    } else {
      lines.push('## Vellum', '');
      if (t.turn.text) {
        lines.push(t.turn.text, '');
      }
      for (const toolId of t.turn.toolCallIds) {
        const tc = toolCalls[toolId];
        if (!tc) continue;
        lines.push(`### Tool: ${tc.name}`, '');
        if (tc.finalInput) {
          lines.push('**Input:**', '```json', JSON.stringify(tc.finalInput, null, 2), '```', '');
        }
        if (tc.result !== undefined) {
          lines.push('**Result:**', '```', tc.result, '```', '');
        }
      }
      if (t.turn.error) {
        lines.push(`> **Error:** ${t.turn.error}`, '');
      }
    }
  }

  return lines.join('\n');
}

// ── Fuzzy filter ───────────────────────────────────────────────────────────

/**
 * Character-skip fuzzy matching. Case-insensitive. Lower score = better.
 * Returns only commands where every character in `query` appears in
 * order inside `command.id`. Commands with `visible !== false` only.
 */
export function fuzzyFilter(query: string, commands: SlashCommand[]): SlashCommand[] {
  const needle = query.toLowerCase();
  if (!needle) return commands.filter((c) => c.visible !== false);

  const scored: Array<{ cmd: SlashCommand; score: number }> = [];

  for (const cmd of commands) {
    if (cmd.visible === false) continue;
    const hay = cmd.id.toLowerCase();
    let ni = 0;
    let score = 0;
    for (let hi = 0; hi < hay.length && ni < needle.length; hi++) {
      if (hay[hi] === needle[ni]) {
        // Reward consecutive matches; penalise gaps.
        score += hi - ni;
        ni++;
      }
    }
    if (ni === needle.length) {
      scored.push({ cmd, score });
    }
  }

  scored.sort((a, b) => a.score - b.score);
  return scored.map((s) => s.cmd);
}
