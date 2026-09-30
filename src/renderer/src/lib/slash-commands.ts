/**
 * Slash command registry — Phase 4D / Phase 16A.
 *
 * Built-in commands are defined statically. Skills are merged dynamically
 * on app boot via loadSkillCommands() — each skill with
 * disable-model-invocation=true becomes a slash-only command; others
 * also expose an agent tool path (Phase 16B).
 */

import { host } from './host';
import { PROVIDER_ENV_VARS } from '@shared/provider-env';
import { effortSummary, parseEffortArgs } from '@shared/reasoning-effort';
import { formatSpendCost } from './format-cost';
import { useChat } from '../stores/chat';
import { useChatSessions } from '../stores/chat-sessions';
import { useProjects } from '../stores/projects';
import { usePermissions } from '../stores/permissions';
import { useOrgPolicy } from '@/stores/orgPolicy';
import { usePinnedChats } from '../stores/pinned-chats';
import { useScope } from '../stores/scope';
import { useStarred } from '../stores/starred';
import { usePreview } from '../stores/preview';
import { useLayout } from '../stores/layout';
import { toFileUrl, basename, looksLikeHtmlPath } from './preview-url';
import type { RestoreOutcome } from '@shared/types';
import { undoOnce, redoOnce } from './undo-redo';
import { startLocalReview, startPrReview } from './pr-review';
import { startPrFix } from './pr-fix';
import { useSideQuestion } from '../stores/side-question';

/** The clause a partial rewind adds to an otherwise clean report. Empty
 *  when nothing failed, so the ordinary sentence is unchanged. */
const partial = (failed: number): string =>
  failed > 0
    ? ` · ${failed} file${failed === 1 ? '' : 's'} could not be written back — see the log`
    : '';
import { formatCrashes } from './crash-report';
import { formatClaudeMd } from './claudemd-summary';
import { formatArchitecture } from './architecture-summary';
import { formatFileAuthorship } from './file-authorship';
import { relativeTime } from './relative-time';
import { useEditorTabs } from '@/stores/editor-tabs';
import { estimateTokens, estimateInputCostUsd, formatUsd } from './token-estimate';
import { sparkline } from './sparkline';
import type { Turn } from '../stores/chat';
import type { ChatSession } from '@shared/types';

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
  /**
   * Optional alternate slugs that the fuzzy matcher will accept in addition
   * to `id`. The canonical label/id is still what the dropdown displays —
   * aliases just widen the surface so muscle-memory names (e.g. `eslint`
   * for `lint`, `tsc` for `types`, `cost` for `usage`) all resolve.
   */
  aliases?: string[];
}

// ── Built-ins ──────────────────────────────────────────────────────────────

const compactCommand: SlashCommand = {
  id: 'compact',
  label: '/compact',
  description: 'Summarise conversation history to free up context window',
  args: [{ name: 'focus', description: 'Optional topic to preserve verbatim' }],
  visible: true,
  aliases: ['summarize', 'summarise'],
  async handler({ rawArgs, clearDraft }) {
    clearDraft();
    const focus = rawArgs.trim() || undefined;
    await window.api.context.compactNow({ focus, reason: 'manual' });
  }
};

import { confirm as confirmDialog } from '@/components/ConfirmDialog';
import { openSession } from '@/components/hub/ProjectsSection';

const clearCommand: SlashCommand = {
  id: 'clear',
  label: '/clear',
  description: 'Reset the current chat session (confirmation required)',
  visible: true,
  aliases: ['reset'],
  async handler({ clearDraft }) {
    const ok = await confirmDialog({
      title: 'Reset this chat?',
      body: 'Every turn in the current session will be discarded. This cannot be undone.',
      confirmLabel: 'Reset',
      danger: true,
    });
    if (!ok) return;
    clearDraft();
    host.send({ type: 'reset-chat' });
    useChat.getState().resetChat();
    toast('success', 'Chat reset.');
  }
};

const memoryCommand: SlashCommand = {
  id: 'memory',
  label: '/memory',
  description: 'Open the Memory settings tab',
  visible: true,
  handler({ clearDraft }) {
    clearDraft();
    // Open Settings overlay scrolled to the Memory tab. Settings is mounted
    // at the App level and listens for vlm:open-settings (HubSidebar's
    // "Plugins"/"Automations" actions use the same channel).
    window.dispatchEvent(new CustomEvent('vlm:open-settings', { detail: { tab: 'memory' } }));
  }
};

const exportMarkdownCommand: SlashCommand = {
  id: 'export',
  label: '/export',
  description:
    'Export this conversation to disk — `md` (default), `json`, `audit` (every tool call and diff approval), `requests` (the LLM request log as CSV)',
  args: [{ name: 'format', description: '"md" (default), "json", "audit" or "requests"' }],
  visible: true,
  async handler({ rawArgs, clearDraft }) {
    clearDraft();
    const { turns } = useChat.getState();
    if (turns.length === 0) {
      toast('info', 'Empty conversation — nothing to export.');
      return;
    }
    const fmt = rawArgs.trim().toLowerCase();
    const date = new Date().toISOString().slice(0, 10);

    /**
     * The two exports main was already able to produce and nobody could ask
     * for. `audit.saveAs` walks the PERSISTED session — every tool call and
     * every diff approval, which the renderer's own `turns` do not carry —
     * and writes it through a native save dialog; `llmAudit.exportCsv` is the
     * request log, one row per outbound call. Both were handled, bridged and
     * typed with no caller, while `/export` wrote the weaker transcript and
     * said nothing about either.
     */
    if (fmt === 'audit') {
      try {
        const { saved, filePath } = await window.api.audit.saveAs();
        toast(saved ? 'success' : 'info', saved ? `Audit written to ${filePath}` : 'Export cancelled.');
      } catch (err) {
        toast('error', unwrapIpcError(err));
      }
      return;
    }
    if (fmt === 'requests') {
      try {
        const csv = await window.api.llmAudit.exportCsv();
        void window.api.fs.saveFileDialog(`llm-requests-${date}.csv`, csv);
      } catch (err) {
        toast('error', unwrapIpcError(err));
      }
      return;
    }

    if (fmt === 'json') {
      const body = JSON.stringify(turns, null, 2);
      void window.api.fs.saveFileDialog(`chat-${date}.json`, body);
      return;
    }
    if (fmt && fmt !== 'md' && fmt !== 'markdown') {
      toast('error', `Unknown export format "${fmt}". Use "md", "json", "audit" or "requests".`);
      return;
    }
    const md = serializeTurnsToMarkdown(turns);
    void window.api.fs.saveFileDialog(`chat-${date}.md`, md);
  }
};

// Backed by lib/toast.dispatch — keeping the 2-arg signature here means the
// hundreds of `toast('error', ...)` call sites inside this file don't all
// need touching in a single pass. New code should import { toast } from
// '@/lib/toast' and use toast.success / toast.error / toast.info directly.
import { toast as toastLib } from '@/lib/toast';
import { unwrapIpcError } from './ipc-error';
import { dispatchAttempts, parseAttemptsArgs } from './attempts';
import { splitAcceptance } from '@shared/acceptance';
import { digestRequests, MIN_CALLS_FOR_RATE } from '@shared/audit-digest';
function toast(tone: 'success' | 'error' | 'info', message: string): void {
  toastLib.dispatch(tone, message);
}

const commitCommand: SlashCommand = {
  id: 'commit',
  label: '/commit',
  description: 'Generate a Conventional Commit message from staged changes',
  visible: true,
  aliases: ['cm'],
  async handler({ clearDraft }) {
    clearDraft();
    let message: string;
    try {
      message = await window.api.git.generateCommitMessage();
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      // Common case: nothing staged — surface a more actionable hint.
      if (/staged|empty|nothing/i.test(reason)) {
        toast('info', 'Nothing staged. Try `git add -A` first, or /auto-commit for stage+commit in one shot.');
      } else {
        toast('error', reason);
      }
      return;
    }
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text: message } }));
    toast('success', 'Commit message generated. Review and send.');
  }
};

// /effort — how hard the model reasons, for this app from the next turn on.
const effortCommand: SlashCommand = {
  id: 'effort',
  label: '/effort',
  description: 'How hard the model reasons: low, medium, high, or default',
  args: [{ name: 'level', description: 'low | medium | high | default', required: false }],
  visible: true,
  async handler({ rawArgs, clearDraft }) {
    const cmd = parseEffortArgs(rawArgs);
    if (cmd.kind === 'error') {
      toast('error', cmd.message);
      return;
    }
    clearDraft();
    const provider = useChat.getState().provider;
    try {
      if (cmd.kind === 'show') {
        const settings = await window.api.appSettings.get();
        toast('info', effortSummary(settings.reasoningEffort, provider));
        return;
      }
      await window.api.appSettings.set({ reasoningEffort: cmd.effort ?? undefined });
      toast('success', effortSummary(cmd.effort, provider));
    } catch (err) {
      toast('error', unwrapIpcError(err));
    }
  }
};

const branchCommand: SlashCommand = {
  id: 'branch',
  label: '/branch',
  description: 'Create and check out a new git branch (usage: /branch <name>)',
  args: [{ name: 'name', description: 'Branch name', required: true }],
  visible: true,
  async handler({ rawArgs, clearDraft }) {
    const name = rawArgs.trim();
    if (!name) {
      toast('error', 'Usage: /branch <name>');
      return;
    }
    clearDraft();
    try {
      await window.api.git.createBranch({ name, checkout: true });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      toast('error', reason);
      return;
    }
    toast('success', `Created and checked out branch ${name}`);
  }
};

const grepCommand: SlashCommand = {
  id: 'grep',
  label: '/grep',
  description: 'Search the workspace and drop matches into your prompt',
  args: [{ name: 'query', description: 'Search query', required: true }],
  visible: true,
  async handler({ rawArgs, clearDraft }) {
    const query = rawArgs.trim();
    if (!query) {
      toast('error', 'Usage: /grep <query>');
      return;
    }
    clearDraft();
    let results;
    try {
      results = await window.api.workspace.search({ pattern: query });
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    if (!results || results.length === 0) {
      toast('info', `No matches for "${query}"`);
      return;
    }
    const shown = results.slice(0, 20);
    const lines = shown.map((hit) => {
      const text = hit.preview.trim().slice(0, 160);
      return `- \`${hit.path}:${hit.line}\` — ${text}`;
    });
    const more = results.length > shown.length ? `\n\n(+${results.length - shown.length} more)` : '';
    const md = `/grep results for \`${query}\`:\n\n${lines.join('\n')}${more}`;
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text: md } }));
    toast('success', `Pasted ${shown.length} match${shown.length === 1 ? '' : 'es'}`);
  }
};

const titleCommand: SlashCommand = {
  id: 'title',
  label: '/title',
  description: 'Set the chat title manually (omit text to auto-regenerate)',
  args: [{ name: 'new-title', description: 'Custom title (omit to auto-regenerate)', required: false }],
  visible: true,
  aliases: ['rename-chat'],
  async handler({ rawArgs, clearDraft }) {
    const chatId = useChatSessions.getState().activeChatId;
    if (!chatId) {
      toast('error', 'No active chat session');
      return;
    }
    const manualTitle = rawArgs.trim();
    clearDraft();

    if (manualTitle) {
      // Cap to a reasonable length so a runaway paste doesn't blow out the
      // sidebar layout — chats DB has no hard limit but the UI truncates.
      const trimmed = manualTitle.slice(0, 120);
      try {
        await window.api.chatSessions.rename(chatId, trimmed);
        const sess = useChatSessions.getState().sessions.find((s) => s.id === chatId);
        if (sess) {
          useChatSessions.getState().updateSession({ ...sess, title: trimmed });
        }
      } catch (err) {
        toast('error', unwrapIpcError(err));
        return;
      }
      toast('success', `Renamed: ${trimmed}`);
      return;
    }

    let newTitle: string | null;
    try {
      newTitle = await window.api.chatSessions.generateTitle(chatId);
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    if (!newTitle) {
      toast('error', 'Could not generate a title — history may be empty');
      return;
    }
    toast('success', `Title regenerated: ${newTitle}`);
  }
};

const modelCommand: SlashCommand = {
  id: 'model',
  label: '/model',
  description: 'Switch the active model (e.g. /model claude-opus-4-7)',
  args: [{ name: 'modelId', description: 'Model id', required: true }],
  visible: true,
  async handler({ rawArgs, clearDraft }) {
    const arg = rawArgs.trim();
    if (!arg) {
      toast('error', 'Usage: /model <modelId>');
      return;
    }
    // Support optional "provider:model" syntax; otherwise inherit current provider.
    let provider: string;
    let modelId: string;
    const colonIdx = arg.indexOf(':');
    if (colonIdx !== -1) {
      provider = arg.slice(0, colonIdx).trim();
      modelId = arg.slice(colonIdx + 1).trim();
    } else {
      provider = useChat.getState().provider;
      modelId = arg;
    }
    if (!modelId) {
      toast('error', 'Usage: /model <modelId>');
      return;
    }
    clearDraft();
    try {
      await window.api.chat.changeModel(provider as import('./types').ProviderId, modelId);
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    toast('success', `Switched to ${modelId}`);
  }
};




// /plan — enter read-only plan mode. The agent researches the codebase (writes
// + shell are blocked by the permission engine), drafts a plan ending in
// [PLAN_READY], and MessageBubble surfaces the approval card. Approving restores
// the prior mode and executes; rejecting restores it without running.
const planCommand: SlashCommand = {
  id: 'plan',
  label: '/plan',
  description: 'Plan first — research read-only, then draft a plan for you to approve',
  visible: true,
  async handler({ clearDraft }) {
    clearDraft();
    useChat.getState().setPlanFirst(true);
    let inForce: string | null = null;
    try {
      inForce = await usePermissions.getState().enterPlanMode();
    } catch {
      /* main not ready — the prompt wrap still asks the agent to plan first */
    }
    // An org policy can force a permission mode, and the engine then
    // ignores this request. Announcing plan mode anyway was the second
    // half of that lie: the pill said plan and the agent could still write.
    if (inForce !== null && inForce !== 'plan') {
      const lock = useOrgPolicy.getState().policy.locks.find((l) => l.field === 'permissionMode');
      toast(
        'error',
        lock
          ? `${lock.reason}${lock.contact ? ` (${lock.contact})` : ''}`
          : `Permission mode is locked to ${inForce}.`
      );
      return;
    }
    toast('success', 'Plan mode — research only; I\'ll draft a plan for you to approve');
  }
};

// /hooks — opens the Hooks settings tab.
const hooksCommand: SlashCommand = {
  id: 'hooks',
  label: '/hooks',
  description: 'Open the Hooks settings tab',
  visible: true,
  handler({ clearDraft }) {
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:open-settings', { detail: { tab: 'hooks' } }));
    toast('info', 'Opening Hooks settings…');
  }
};

// /mcp — opens the MCP servers settings tab.
const mcpCommand: SlashCommand = {
  id: 'mcp',
  label: '/mcp',
  description: 'Connections: state, tools, reconnect, disconnect',
  visible: true,
  handler({ clearDraft }) {
    clearDraft();
    // The panel, not the settings tab: reconnecting a dropped server is an
    // operation, and operations do not live in preferences.
    window.dispatchEvent(new CustomEvent('vlm:open-mcp'));
  }
};

// /automations — the bound project's scheduled fleet tasks.
const automationsCommand: SlashCommand = {
  id: 'automations',
  label: '/automations',
  description: 'Tasks that run on a timer, daily, or after each commit',
  visible: true,
  aliases: ['schedule', 'cron'],
  handler({ clearDraft }) {
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:open-automations'));
  }
};

// /copy — copies the last assistant message text to the clipboard.
const copyCommand: SlashCommand = {
  id: 'copy',
  label: '/copy',
  description: 'Copy the last assistant response to clipboard',
  visible: true,
  aliases: ['cp', 'last'],
  async handler({ clearDraft }) {
    const { turns } = useChat.getState();
    const lastAssistant = [...turns].reverse().find((t) => t.kind === 'assistant');
    if (!lastAssistant || lastAssistant.kind !== 'assistant') {
      toast('error', 'No assistant message to copy');
      return;
    }
    const text = lastAssistant.turn.text;
    try {
      await navigator.clipboard.writeText(text);
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    clearDraft();
    toast('success', 'Copied last response to clipboard');
  }
};

// /retry — prefills the input with the last user message so the user can resend it.
const retryCommand: SlashCommand = {
  id: 'retry',
  label: '/retry',
  description: 'Resend the last user message',
  visible: true,
  aliases: ['redo', 'again'],
  handler({ clearDraft }) {
    const { turns } = useChat.getState();
    const lastUser = [...turns].reverse().find((t) => t.kind === 'user');
    if (!lastUser || lastUser.kind !== 'user') {
      toast('error', 'No user message to retry');
      return;
    }
    const text = lastUser.turn.text;
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
    toast('info', 'Loaded last prompt — press Enter to resend');
  }
};

// /snapshots — opens the Snapshots settings tab.
const snapshotsCommand: SlashCommand = {
  id: 'snapshots',
  label: '/snapshots',
  description: 'Open the Snapshots panel',
  visible: true,
  handler({ clearDraft }) {
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:open-settings', { detail: { tab: 'snapshots' } }));
    toast('info', 'Opening Snapshots…');
  }
};

// /verify — opens the staged-verification settings tab.
const verifyCommand: SlashCommand = {
  id: 'verify',
  label: '/verify',
  description: 'Open the staged-verification settings',
  visible: true,
  handler({ clearDraft }) {
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:open-settings', { detail: { tab: 'verify' } }));
    toast('info', 'Opening Verify settings…');
  }
};

// /help — opens the slash-command browser overlay.
// Dispatches both events: vellum:show-shortcuts keeps the legacy keyboard
// shortcut overlay path alive, vlm:slash-help feeds SlashHelpOverlay with
// the actual command registry so the user can click any command to run it.
const helpCommand: SlashCommand = {
  id: 'help',
  label: '/help',
  description: 'Show keyboard shortcuts and slash commands',
  visible: true,
  aliases: ['shortcuts', '?'],
  handler({ clearDraft }) {
    clearDraft();
    window.dispatchEvent(new CustomEvent('vellum:show-shortcuts'));
    // Defer to next microtask so this handler returns before the overlay
    // mounts and starts subscribing — avoids a "no listeners yet" race
    // when /help is the very first slash the user types after launch.
    queueMicrotask(() => {
      window.dispatchEvent(
        new CustomEvent('vlm:slash-help', { detail: { commands: slashCommands } })
      );
    });
  }
};

// /sessions — lists recent non-archived sessions in this workspace.
const sessionsCommand: SlashCommand = {
  id: 'sessions',
  label: '/sessions',
  description: 'List recent sessions in this workspace',
  visible: true,
  handler({ clearDraft }) {
    const { sessions } = useChatSessions.getState();

    // Resolve current workspace via the active project.
    const { projects, activeProjectId } = useProjects.getState();
    const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;
    const workspaceId = activeProject?.workspaceId ?? null;

    const filtered = sessions
      .filter((s) => !s.archived && (workspaceId === null || s.workspaceId === workspaceId))
      .sort((a, b) => b.updated - a.updated)
      .slice(0, 15);

    if (filtered.length === 0) {
      toast('info', 'No saved sessions in this workspace');
      return;
    }

    const bullets = filtered
      .map((s, i) => `- ${i + 1}. \`${s.title}\` — ${relativeTime(s.updated)}`)
      .join('\n');
    const text = `Recent sessions:\n${bullets}`;

    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
    toast('info', `Listed ${filtered.length} session${filtered.length === 1 ? '' : 's'} — use Ctrl+Shift+F to jump`);
  }
};


// /remote — dispatch a prompt to a named remote runner (vellum serve).
const remoteCommand: SlashCommand = {
  id: 'remote',
  label: '/remote',
  description: 'Send a task to a remote runner (usage: /remote <name> <task>)',
  args: [
    { name: 'name', description: 'Runner name from Settings', required: true },
    { name: 'task', description: 'The task prompt', required: true },
  ],
  visible: true,
  async handler({ rawArgs, clearDraft }) {
    const m = /^(\S+)\s+([\s\S]+)$/.exec(rawArgs.trim());
    if (!m) {
      toast('error', 'Usage: /remote <name> <task>');
      return;
    }
    try {
      await window.api.remote.run(m[1]!, m[2]!);
      clearDraft();
      toast('success', `Queued on remote runner "${m[1]}".`);
    } catch (err) {
      toast('error', unwrapIpcError(err));
    }
  },
};

// /remote-task — a worktree task on a runner's own machine, so it keeps
// going with this one shut. It comes back as a pull request, from its row.
const remoteTaskCommand: SlashCommand = {
  id: 'remote-task',
  label: '/remote-task',
  description:
    'Run a task in a worktree on a remote runner; it keeps going with this machine shut (usage: /remote-task <name> <brief>, optional `done: <command>` lines)',
  args: [
    { name: 'name', description: 'Runner name from Settings', required: true },
    { name: 'brief', description: 'The task, with optional `done:` lines', required: true },
  ],
  visible: true,
  async handler({ rawArgs, clearDraft }) {
    const m = /^(\S+)\s+([\s\S]+)$/.exec(rawArgs.trim());
    if (!m) {
      toast('error', 'Usage: /remote-task <name> <brief>');
      return;
    }
    const [, runner, text] = m;
    const { brief, commands } = splitAcceptance(text!);
    clearDraft();
    // A dispatch answers once the task RUNS, after the runner's worktree and
    // env.yaml setup — seconds to minutes — so the wait is said first.
    toast('info', `Sending to "${runner}"…`);
    try {
      await window.api.remote.sendTask(runner!, {
        prompt: brief,
        ...(commands.length ? { acceptance: commands } : {}),
      });
      toast('success', `Running on "${runner}" in its own worktree.`);
      window.dispatchEvent(new CustomEvent('vellum:remote-fleet-changed'));
    } catch (err) {
      toast('error', unwrapIpcError(err));
    }
  },
};

// /design — enter DESIGN mode: the seeing-agent loop (edit → screenshot →
// judge against taste.md → iterate). /agent returns to the default mode.
const designModeCommand: SlashCommand = {
  id: 'design',
  label: '/design',
  description: 'Design mode — agent screenshots and judges every UI change',
  visible: true,
  async handler({ clearDraft }) {
    clearDraft();
    try {
      await window.api.chat.changeMode('design');
      toast('success', 'Design mode — UI edits are captured and judged visually. /agent to exit.');
    } catch (err) {
      toast('error', unwrapIpcError(err));
    }
  },
};

// /debug — enter DEBUG mode: reproduce, hypothesise, instrument (every line
// marked vellum-debug), fix the cause, remove the instrumentation. The harness
// hands back instrumentation left in the files the turn wrote.
const debugModeCommand: SlashCommand = {
  id: 'debug',
  label: '/debug',
  description: 'Debug mode — reproduce, instrument, fix the cause, clean up the logging',
  visible: true,
  async handler({ clearDraft }) {
    clearDraft();
    try {
      await window.api.chat.changeMode('debug');
      toast('success', 'Debug mode — evidence first, and no instrumentation left behind. /agent to exit.');
    } catch (err) {
      toast('error', unwrapIpcError(err));
    }
  },
};

// /ask — read-only. The one mode boundary the model cannot talk its way past:
// write and shell tools are filtered out of the list it is given, so it never
// sees them to call.
const askModeCommand: SlashCommand = {
  id: 'ask',
  label: '/ask',
  description: 'Ask mode — read-only answers, no edits and no shell',
  visible: true,
  async handler({ clearDraft }) {
    clearDraft();
    try {
      await window.api.chat.changeMode('ask');
      toast('success', 'Ask mode — read-only. /agent to exit.');
    } catch (err) {
      toast('error', unwrapIpcError(err));
    }
  },
};

const agentModeCommand: SlashCommand = {
  id: 'agent',
  label: '/agent',
  description: 'Return to Agent mode (full autonomy, default)',
  visible: true,
  async handler({ clearDraft }) {
    clearDraft();
    try {
      await window.api.chat.changeMode('agent');
      toast('success', 'Agent mode.');
    } catch (err) {
      toast('error', unwrapIpcError(err));
    }
  },
};

// /remote-peek — read the last assistant reply from a remote runner's newest chat.
const remotePeekCommand: SlashCommand = {
  id: 'remote-peek',
  label: '/remote-peek',
  description: 'Read a remote runner\'s latest reply (usage: /remote-peek <name>)',
  args: [{ name: 'name', description: 'Runner name from Settings', required: true }],
  visible: true,
  async handler({ rawArgs, clearDraft }) {
    const name = rawArgs.trim();
    if (!name) {
      toast('error', 'Usage: /remote-peek <name>');
      return;
    }
    try {
      const r = await window.api.remote.peek(name);
      clearDraft();
      if (r.lastAssistant) {
        await navigator.clipboard.writeText(r.lastAssistant);
        toast('success', `"${r.title}" — reply copied to clipboard (${r.lastAssistant.length} chars).`);
      } else {
        toast('info', `"${r.title}" — ${r.messageCount} messages, no assistant reply readable yet.`);
      }
    } catch (err) {
      toast('error', unwrapIpcError(err));
    }
  },
};

// /remote-watch — dispatch to a remote runner and follow the turn to its end.
const remoteWatchCommand: SlashCommand = {
  id: 'remote-watch',
  label: '/remote-watch',
  description: 'Run on a remote runner and wait for the answer (usage: /remote-watch <name> <task>)',
  args: [
    { name: 'name', description: 'Runner name from Settings', required: true },
    { name: 'task', description: 'What to run there', required: true },
  ],
  visible: true,
  async handler({ rawArgs, clearDraft }) {
    const cut = rawArgs.trim().indexOf(' ');
    const name = cut > 0 ? rawArgs.trim().slice(0, cut) : '';
    const task = cut > 0 ? rawArgs.trim().slice(cut + 1).trim() : '';
    if (!name || !task) {
      toast('error', 'Usage: /remote-watch <name> <task>');
      return;
    }
    clearDraft();
    // `/remote` returns the moment the runner accepts the work and
    // `/remote-peek` then has to be typed until something shows up. This
    // one subscribes to the runner's event stream first, dispatches, and
    // stays until the turn ends — so the wait is the command's, not the
    // user's.
    toast('info', `Running on "${name}" — watching until it finishes…`);
    try {
      const out = await window.api.remote.watch(name, task);
      if (out.error) {
        toast('error', `"${name}" failed: ${out.error}`);
        return;
      }
      if (out.aborted) {
        toast('info', `"${name}" was stopped — ${out.events} events before it ended.`);
        return;
      }
      if (!out.done) {
        toast(
          'info',
          `"${name}" is still running after 10 minutes — ${out.events} events, ` +
            `${out.tools.length} tool(s). Use /remote-peek to check on it.`
        );
        return;
      }
      if (out.text) {
        await navigator.clipboard.writeText(out.text);
        const ran = out.tools.length > 0 ? `, ran ${out.tools.join(', ')}` : '';
        toast('success', `"${name}" finished${ran} — reply copied (${out.text.length} chars).`);
      } else {
        toast('info', `"${name}" finished with no prose — ${out.events} events.`);
      }
    } catch (err) {
      toast('error', unwrapIpcError(err));
    }
  },
};

// /remote-stop — stop whatever a remote runner is doing.
const remoteStopCommand: SlashCommand = {
  id: 'remote-stop',
  label: '/remote-stop',
  description: 'Stop the turn a remote runner is running (usage: /remote-stop <name>)',
  args: [{ name: 'name', description: 'Runner name from Settings', required: true }],
  visible: true,
  async handler({ rawArgs, clearDraft }) {
    const name = rawArgs.trim();
    if (!name) {
      toast('error', 'Usage: /remote-stop <name>');
      return;
    }
    try {
      // Without this a dispatched turn ran to the agent's sixty-minute wall
      // clock on the user's own provider budget, and the only way out was
      // to kill `vellum serve` on the other machine.
      const { aborted } = await window.api.remote.abort(name);
      clearDraft();
      toast(
        aborted ? 'success' : 'info',
        aborted ? `Stopped "${name}".` : `"${name}" had nothing running.`
      );
    } catch (err) {
      toast('error', unwrapIpcError(err));
    }
  },
};

// /requests — what this app has actually asked the providers for.
const requestsCommand: SlashCommand = {
  id: 'requests',
  label: '/requests',
  description: 'Digest of the LLM request log — ratio, cache share, failures by model',
  args: [{ name: 'limit', description: 'How many recent requests (default 500)', required: false }],
  visible: true,
  async handler({ rawArgs, clearDraft }) {
    const asked = Number.parseInt(rawArgs.trim(), 10);
    const limit = Number.isFinite(asked) && asked > 0 ? Math.min(asked, 10_000) : 500;
    try {
      // `llm-audit:list` has had a handler, a bridge and a mirror since it
      // was written, and nothing on screen called it: /pulse shows an hour
      // of totals, and the log itself could only be read by opening the
      // JSONL by hand.
      const records = await window.api.llmAudit.list({ limit });
      const d = digestRequests(records);
      clearDraft();
      if (d.count === 0) {
        toast('info', 'No LLM requests recorded yet.');
        return;
      }

      const pct = (n: number): string => `${Math.round(n * 100)}%`;
      const span =
        d.from && d.to
          ? `${new Date(d.from).toLocaleDateString()} → ${new Date(d.to).toLocaleDateString()}`
          : '';
      const lines = [
        `${d.count} requests  ${span}`,
        `  tokens   ${d.inputTokens.toLocaleString()} in · ${d.outputTokens.toLocaleString()} out` +
          (d.ratio === null ? '' : `  (${Math.round(d.ratio)}:1)`),
        d.cacheShare === null
          ? '  cache    no provider reported any'
          : `  cache    ${pct(d.cacheShare)} of the prompt served from the provider's cache` +
            (d.cacheSilent ? `  (${d.cacheSilent} said nothing)` : ''),
        `  failed   ${d.failed}${d.noUsage ? ` · ${d.noUsage} with no usage reported` : ''}`,
      ];
      // Three separate facts, and they used to share one ranking: a masked
      // MESSAGE a reader can act on, a CLASSIFICATION, and the absence of
      // both. Measured on the real log, the leading wall was `40 unknown` —
      // forty failures older than the `errorShape` field itself.
      if (d.shapes.length > 0) {
        lines.push('', 'walls, commonest first:');
        for (const s of d.shapes.slice(0, 5)) lines.push(`  ${String(s.count).padStart(4)}  ${s.shape}`);
      }
      if (d.kinds.length > 0) {
        lines.push('', 'by kind:');
        lines.push('  ' + d.kinds.slice(0, 6).map((k) => `${k.kind} ${k.count}`).join(' · '));
      }
      if (d.shapeless.count > 0) {
        // Dated, so a reader can see whether it is history without opening
        // the log: every shapeless row on this machine predates the field.
        const when = d.shapeless.lastTs
          ? new Date(d.shapeless.lastTs).toLocaleDateString()
          : 'undated';
        lines.push(`  ${d.shapeless.count} carried no shape (newest ${when})`);
      }
      // Rated rows only. A model tried once that failed once used to fill all
      // eight of these lines at 100% — measured on the real log, 37 of 56
      // models were under the floor and most of those names were typos, which
      // the `model not found` wall two blocks up already reports.
      const rated = d.models.filter((m) => m.rated);
      const unrated = d.models.length - rated.length;
      lines.push('', 'by model, worst failure rate first:');
      for (const m of rated.slice(0, 8)) {
        const rate = m.calls > 0 ? Math.round((m.failed / m.calls) * 100) : 0;
        lines.push(`  ${String(rate).padStart(3)}%  ${m.provider}/${m.model}  (${m.failed}/${m.calls})`);
      }
      if (rated.length === 0) {
        lines.push(`  none run ${MIN_CALLS_FOR_RATE}+ times yet`);
      }
      if (unrated > 0) {
        // Said, not shown: the count is the signal, and one of these lines
        // per single-call typo is what this block used to be.
        lines.push(
          `  (${unrated} more run fewer than ${MIN_CALLS_FOR_RATE} times — too few to rate)`
        );
      }

      window.dispatchEvent(
        new CustomEvent('vlm:fill-chat-input', { detail: { text: lines.join('\n') } })
      );
    } catch (err) {
      toast('error', unwrapIpcError(err));
    }
  },
};

const reviewPrCommand: SlashCommand = {
  id: 'review-pr',
  label: '/review-pr',
  description: 'Agent reviews a GitHub PR and offers to post the verdict',
  args: [{ name: 'number', description: 'PR number', required: true }],
  visible: true,
  aliases: ['pr-review', 'bugbot'],
  handler({ rawArgs, clearDraft }) {
    const num = Number(rawArgs.trim());
    if (!Number.isInteger(num) || num <= 0) {
      toast('error', 'Usage: /review-pr <number>');
      return;
    }
    clearDraft();
    startPrReview(num);
  },
};

// /review — the same review, of local work: what is not committed yet, or
// with a ref, what this branch has done since it left it.
const reviewLocalCommand: SlashCommand = {
  id: 'review',
  label: '/review',
  description: 'Agent reviews your uncommitted changes, or the branch since <ref>',
  args: [{ name: 'ref', description: 'Branch, tag or commit to compare against', required: false }],
  visible: true,
  aliases: ['review-local'],
  handler({ rawArgs, clearDraft }) {
    const ref = rawArgs.trim();
    try {
      // Sent first: a refused ref leaves the draft where it was.
      startLocalReview(ref || null);
      clearDraft();
    } catch (err) {
      toast('error', unwrapIpcError(err));
    }
  },
};

// /fix-pr — the review's findings fixed in a fleet task, in a worktree cut
// from the PR's head (background/pr-task.ts). Pushing is the task row's.
const fixPrCommand: SlashCommand = {
  id: 'fix-pr',
  label: '/fix-pr',
  description: "Fix a PR's review findings in a worktree on its head, then push from the task row",
  args: [{ name: 'number', description: 'PR number', required: true }],
  visible: true,
  aliases: ['bugbot-fix'],
  async handler({ rawArgs, clearDraft }) {
    const num = Number(rawArgs.trim());
    if (!Number.isInteger(num) || num <= 0) {
      toast('error', 'Usage: /fix-pr <number>');
      return;
    }
    clearDraft();
    await startPrFix(num);
  },
};

// /fix-issue — a GitHub issue fixed in a fleet task: main reads the issue
// into the brief (as other people's text, with the egress seatbelt armed),
// and the pull request the task opens closes it (background/issue-task.ts).
const fixIssueCommand: SlashCommand = {
  id: 'fix-issue',
  label: '/fix-issue',
  description: 'Fix a GitHub issue in its own worktree; the pull request it opens closes the issue',
  args: [
    { name: 'number', description: 'Issue number', required: true },
    { name: 'notes', description: 'Anything to add to the issue', required: false },
  ],
  visible: true,
  aliases: ['issue'],
  async handler({ rawArgs, clearDraft }) {
    const m = /^#?(\d+)(?:\s+([\s\S]+))?$/.exec(rawArgs.trim());
    const num = m ? Number(m[1]) : NaN;
    if (!Number.isInteger(num) || num <= 0) {
      toast('error', 'Usage: /fix-issue <number> [notes]');
      return;
    }
    clearDraft();
    try {
      const task = await window.api.background.dispatch({
        prompt: m![2]?.trim() ?? '',
        mode: 'agent',
        isolate: true,
        autoPr: false,
        issue: num,
      });
      // Could not read the issue, or no worktree: the task came back failed.
      if (task.status === 'failed') {
        toast('error', task.error ?? `Could not start on issue #${num}.`);
        return;
      }
      toast('success', `Working on issue #${num} in its own worktree.`);
      window.dispatchEvent(new CustomEvent('vellum:open-tasks-panel'));
    } catch (err) {
      toast('error', unwrapIpcError(err));
    }
  },
};

// /continue-bg — hand the current conversation off to a background worktree
// task, carrying the recent context along (the Codex continue-in-cloud move).
// /attempts — the same brief in N worktrees at once, compared side by side
// from the Tasks list, and one of them kept.
const attemptsCommand: SlashCommand = {
  id: 'attempts',
  label: '/attempts',
  description: 'Run a task 2-4 times in parallel worktrees, then compare and keep one',
  args: [
    { name: 'count', description: 'How many attempts, 2 to 4', required: false },
    { name: 'task', description: 'What to do', required: true },
  ],
  visible: true,
  aliases: ['best-of', 'race'],
  async handler({ rawArgs, clearDraft }) {
    const plan = parseAttemptsArgs(rawArgs);
    if (!plan.ok) {
      toast('error', plan.error);
      return;
    }
    const { mode, provider, modelsByProvider } = useChat.getState();
    const catalogue = modelsByProvider[provider];
    try {
      await dispatchAttempts(plan, mode === 'design' ? 'design' : 'agent', catalogue ? catalogue.map((m) => m.id) : null);
      clearDraft();
      toast(
        'success',
        plan.runner
          ? `${plan.models.length} attempts started on "${plan.runner}", each in its own worktree. Compare them from its group in the sidebar.`
          : `${plan.models.length} attempts started, each in its own worktree. Compare them from Tasks.`
      );
      if (plan.runner) window.dispatchEvent(new CustomEvent('vellum:remote-fleet-changed'));
      else window.dispatchEvent(new CustomEvent('vellum:open-tasks-panel'));
    } catch (err) {
      toast('error', unwrapIpcError(err));
    }
  },
};

// /plan-tasks — a big change as a tree of fleet tasks, drafted by the chat's
// model and reviewed on a card before anything runs.
const planTasksCommand: SlashCommand = {
  id: 'plan-tasks',
  label: '/plan-tasks',
  description: 'Split a big change into a tree of parallel tasks, review it, then run it',
  args: [{ name: 'change', description: 'What to build', required: true }],
  visible: true,
  aliases: ['split', 'tree'],
  async handler({ rawArgs, clearDraft }) {
    const request = rawArgs.trim();
    if (!request) {
      toast('error', 'Usage: /plan-tasks <what to build>');
      return;
    }
    const { model } = useChat.getState();
    toast('info', `Drafting a plan with ${model}…`);
    try {
      const r = await window.api.chat.draftTaskPlan(request);
      if (!r.ok) {
        toast('error', r.reason);
        return;
      }
      clearDraft();
      window.dispatchEvent(new CustomEvent('vlm:open-task-plan', { detail: { draft: r.plan } }));
    } catch (err) {
      toast('error', unwrapIpcError(err));
    }
  },
};

const continueBgCommand: SlashCommand = {
  id: 'continue-bg',
  label: '/continue-bg',
  description:
    'Continue this conversation as a background worktree task, here or on a runner, optionally from your uncommitted changes (usage: /continue-bg [--on <runner> | --with-changes] <instruction>)',
  args: [{ name: 'instruction', description: 'What the background task should do next', required: true }],
  visible: true,
  aliases: ['handoff-bg'],
  async handler({ rawArgs, clearDraft }) {
    // `--on <runner>` continues it on another machine — Codex's "continue in
    // the cloud": the work goes on with this one shut.
    const on = /^--on\s+(\S+)\s+/.exec(rawArgs.trim());
    const runner = on ? on[1]! : null;
    // `--with-changes` starts it from the uncommitted work in your tree —
    // carried into its worktree, yours untouched. A runner cannot reach it.
    const withChanges = /^--with-changes\s+/.exec(rawArgs.trim());
    const rest = on ? rawArgs.trim().slice(on[0].length) : withChanges ? rawArgs.trim().slice(withChanges[0].length) : rawArgs;
    // `done:` lines are the task's bar, run by the harness — not prose for it.
    const { brief: instruction, commands: acceptance } = splitAcceptance(rest);
    if (!instruction) {
      toast('error', 'Usage: /continue-bg [--on <runner> | --with-changes] <instruction>');
      return;
    }
    clearDraft();
    // Carry the tail of THIS chat so the fresh background agent has its
    // antecedents — raw last exchanges, capped, no model call.
    const { turns, mode } = useChat.getState();
    const parts: string[] = [];
    let budget = 2400;
    for (let i = turns.length - 1; i >= 0 && budget > 0; i--) {
      const t = turns[i]!;
      const text = t.kind === 'user' ? t.turn.text : t.turn.text;
      if (!text?.trim()) continue;
      const slice = `${t.kind === 'user' ? 'User' : 'Assistant'}: ${text.trim().slice(0, 800)}`;
      parts.unshift(slice);
      budget -= slice.length;
      if (parts.length >= 4) break;
    }
    const context = parts.length > 0
      ? `Context from the originating conversation (most recent last):\n${parts.join('\n---\n')}\n\n`
      : '';
    const dispatchMode = mode === 'design' ? 'design' : 'agent';
    if (runner) {
      if (dispatchMode === 'design') {
        toast('error', 'Design mode runs on this machine only: a runner has no browser to look with.');
        return;
      }
      toast('info', `Sending to "${runner}"…`);
      try {
        await window.api.remote.sendTask(runner, {
          prompt: `${context}Task: ${instruction}`,
          ...(acceptance.length ? { acceptance } : {}),
        });
        toast('success', `Conversation handed off to "${runner}"; it runs there in its own worktree.`);
        window.dispatchEvent(new CustomEvent('vellum:remote-fleet-changed'));
      } catch (err) {
        toast('error', unwrapIpcError(err));
      }
      return;
    }
    try {
      const task = await window.api.background.dispatch({
        prompt: `${context}Task: ${instruction}`,
        mode: dispatchMode,
        isolate: true,
        autoPr: false,
        ...(acceptance.length ? { acceptance } : {}),
        ...(withChanges ? { carryChanges: true } : {}),
      });
      if (task.status === 'failed') {
        toast('error', task.error ?? 'The task could not start.');
        return;
      }
      toast('success', withChanges ? 'Handed off with your changes: the task continues them in its own worktree, and your tree keeps them too.' : 'Conversation handed off to a background worktree task.');
      window.dispatchEvent(new CustomEvent('vellum:open-tasks-panel'));
    } catch (err) {
      toast('error', unwrapIpcError(err));
    }
  },
};

// /btw — ask about the session without it becoming part of the session.
// The answer docks on the composer (SideAnswerDock); main's side-question
// module reads the agent's history and writes nothing back.
const btwCommand: SlashCommand = {
  id: 'btw',
  label: '/btw',
  description: 'Ask a side question about this chat — answered by the fast model, kept out of the conversation',
  args: [{ name: 'question', description: 'What you want to know', required: true }],
  visible: true,
  async handler({ rawArgs, clearDraft }) {
    const question = rawArgs.trim();
    if (!question) {
      toast('error', 'Usage: /btw <question>');
      return;
    }
    clearDraft();
    await useSideQuestion.getState().ask(question);
  },
};

// /tell — steer a live background chat without switching to it.
const tellCommand: SlashCommand = {
  id: 'tell',
  label: '/tell',
  description: 'Message a running background chat without switching (usage: /tell <chat-id> <message>)',
  args: [
    { name: 'chat', description: 'Chat id prefix (hover a sidebar row to see it)', required: true },
    { name: 'message', description: 'The instruction to send', required: true },
  ],
  visible: true,
  async handler({ rawArgs, clearDraft }) {
    const m = /^(\S+)\s+([\s\S]+)$/.exec(rawArgs.trim());
    if (!m) {
      toast('error', 'Usage: /tell <chat-id> <message>');
      return;
    }
    const [, idPrefix, message] = m;
    clearDraft();
    try {
      const sessions = useChatSessions.getState().sessions;
      const target = sessions.find((s) => s.id.startsWith(idPrefix!));
      if (!target) {
        toast('error', `No chat matches "${idPrefix}".`);
        return;
      }
      const result = await window.api.chatSessions.sendTo(target.id, message!);
      if (result.ok) {
        toast('success', result.queued ? 'Queued for the running turn.' : 'Sent — a new turn started in the background.');
      } else {
        toast('error', result.error ?? 'Could not deliver.');
      }
    } catch (err) {
      toast('error', unwrapIpcError(err));
    }
  },
};

// /fix-tests — the autonomous test-greening loop as one click.
const fixTestsCommand: SlashCommand = {
  id: 'fix-tests',
  label: '/fix-tests',
  description: 'Run the test suite and fix failures until green',
  visible: true,
  aliases: ['green', 'fix-failing-tests'],
  handler({ rawArgs, clearDraft }) {
    const scope = rawArgs.trim();
    clearDraft();
    const prompt = [
      'Get the test suite green.',
      '',
      `1. Discover how tests run here (package.json scripts, README, CI config)${scope ? ` — focus on: ${scope}` : ''} and run them.`,
      '2. If everything passes, say so and stop — do not invent work.',
      '3. For each failure: read the failing test AND the code under test before touching anything; decide whether the test or the implementation is wrong (fix the implementation unless the test contradicts documented intent).',
      '4. Fix with the smallest reasonable diff, re-run the affected tests, then the full suite.',
      '5. Repeat until green or until a failure genuinely needs a product decision — then stop and lay out the options instead of guessing.',
      'Never weaken assertions, skip tests, or delete them to force green.',
    ].join('\n');
    useChat.getState().appendUserTurn(scope ? `Fix tests: ${scope}` : 'Fix the failing tests');
    host.send({ type: 'send-message', text: prompt });
  },
};

// /follow-up — continue a finished fleet task in its own worktree.
const followUpCommand: SlashCommand = {
  id: 'follow-up',
  label: '/follow-up',
  description: 'Continue a finished background task in its worktree (usage: /follow-up <task-id> <prompt>)',
  args: [
    { name: 'task', description: 'Task id prefix (from the fleet list)', required: true },
    { name: 'prompt', description: 'What to do next', required: true },
  ],
  visible: true,
  async handler({ rawArgs, clearDraft }) {
    const m = /^(\S+)\s+([\s\S]+)$/.exec(rawArgs.trim());
    if (!m) {
      toast('error', 'Usage: /follow-up <task-id> <prompt>');
      return;
    }
    const [, idPrefix, prompt] = m;
    clearDraft();
    try {
      const tasks = await window.api.background.list();
      const target = tasks.find((t) => t.id.startsWith(idPrefix!));
      if (!target) {
        toast('error', `No background task matches "${idPrefix}".`);
        return;
      }
      await window.api.background.dispatch({
        prompt: prompt!,
        mode: 'agent',
        isolate: false,
        autoPr: false,
        resumeTaskId: target.id,
      });
      toast('success', 'Follow-up dispatched — continuing in the same worktree.');
      window.dispatchEvent(new CustomEvent('vellum:open-tasks-panel'));
    } catch (err) {
      toast('error', unwrapIpcError(err));
    }
  },
};

// /restore — list or restore workspace snapshots by id-prefix.
const restoreCommand: SlashCommand = {
  id: 'restore',
  label: '/restore',
  description: 'List or restore workspace snapshots (usage: /restore [id-prefix])',
  args: [{ name: 'id-prefix', description: 'Snapshot id prefix', required: false }],
  visible: true,
  async handler({ rawArgs, clearDraft }) {
    const prefix = rawArgs.trim();
    const chatId = useChatSessions.getState().activeChatId;

    if (!chatId) {
      toast('error', 'No active chat session');
      return;
    }

    let snapshots: import('@shared/types').SnapshotSummary[];
    try {
      snapshots = await window.api.snapshots.list(chatId);
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }

    if (!prefix) {
      // List mode.
      if (snapshots.length === 0) {
        toast('info', 'No snapshots in this session');
        return;
      }

      const sorted = [...snapshots].sort((a, b) => b.ts - a.ts).slice(0, 15);
      const bullets = sorted
        .map((s) => `- \`${s.id.slice(0, 8)}\` — turn ${s.turnIndex} · ${relativeTime(s.ts)} · ${s.fileCount} files`)
        .join('\n');
      const text = `Recent snapshots (newest first):\n${bullets}\n\n(Use /restore <id-prefix> to restore.)`;

      clearDraft();
      window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
      toast('success', `Listed ${sorted.length} snapshot${sorted.length === 1 ? '' : 's'}`);
      return;
    }

    // Restore mode — find first snapshot whose id starts with the given prefix.
    const match = snapshots.find((s) => s.id.startsWith(prefix));
    if (!match) {
      toast('error', `No snapshot matching "${prefix}"`);
      return;
    }

    /**
     * Capture the tree BEFORE overwriting it.
     *
     * `/restore` typed with an explicit id is a considered act, so it does not
     * need a confirm the way the message bubble's rewind does. What it did
     * need is a way back: a bare restore wrote over the working tree and left
     * nothing to return to, while `/undo` and the turn card have captured a
     * redo target before touching anything since they were written.
     *
     * The capture is an ordinary snapshot, so the way back is this same
     * command — which is why the toast names its prefix. A capture that fails
     * does not block the restore; it is a safety net, and refusing to act
     * because the net could not be hung is the wrong trade for a command the
     * user typed on purpose.
     */
    let back: string | null = null;
    try {
      back = (await window.api.snapshots.capture(chatId)).id.slice(0, 8);
    } catch {
      /* no net — say so below rather than refuse */
    }

    let result: RestoreOutcome;
    try {
      result = await window.api.snapshots.restore(match.id);
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }

    clearDraft();
    toast(
      'success',
      back
        ? `Restored ${result.restored} files (${result.deleted} deleted)${partial(result.failed)} · /restore ${back} goes back`
        : `Restored ${result.restored} files (${result.deleted} deleted)${partial(result.failed)} — no return point was captured`
    );
  }
};

// /last-tool — drops the most recent tool call's full input + output
// into the chat input. Complement to /last-error which filters for
// failures only; /last-tool fires for the most recent call regardless
// of status, useful for "show me exactly what that last tool returned".
const lastToolCommand: SlashCommand = {
  id: 'last-tool',
  label: '/last-tool',
  description: 'Inspect the most recent tool call (input + output)',
  visible: true,
  aliases: ['last-call'],
  handler({ clearDraft }) {
    const { turns, toolCalls } = useChat.getState();
    let last: import('../stores/chat').ToolCallView | undefined;

    outer: for (let ti = turns.length - 1; ti >= 0; ti--) {
      const turn = turns[ti];
      if (!turn || turn.kind !== 'assistant') continue;
      const ids = turn.turn.toolCallIds;
      for (let ii = ids.length - 1; ii >= 0; ii--) {
        const id = ids[ii];
        if (!id) continue;
        const t = toolCalls[id];
        if (t && t.result !== undefined) {
          last = t;
          break outer;
        }
      }
    }

    if (!last) {
      toast('info', 'No tool calls in this chat yet.');
      return;
    }

    const MAX_RESULT = 4096;
    const raw = last.result ?? '';
    const capped = raw.length > MAX_RESULT
      ? `${raw.slice(0, MAX_RESULT)}\n... (truncated; ${raw.length - MAX_RESULT} more chars)`
      : raw;

    const inputJson = JSON.stringify(last.finalInput ?? {}, null, 2);
    const statusLine = last.isError === true || last.status === 'error' ? 'ERROR' : (last.status ?? 'unknown');

    const text = [
      `Last tool call:`,
      ``,
      `- name: \`${last.name}\``,
      `- status: ${statusLine}`,
      ``,
      `**Input:**`,
      '```json',
      inputJson,
      '```',
      ``,
      `**Output:**`,
      '```',
      capped,
      '```',
    ].join('\n');

    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
    toast('info', `Loaded last call: ${last.name}`);
  }
};

// /last-error — find the most recent failed tool call and drop its context into the input.
const lastErrorCommand: SlashCommand = {
  id: 'last-error',
  label: '/last-error',
  description: 'Inspect the most recent failed tool call',
  visible: true,
  handler({ clearDraft }) {
    const { turns, toolCalls } = useChat.getState();

    let errorTool: import('../stores/chat').ToolCallView | undefined;

    outer: for (let ti = turns.length - 1; ti >= 0; ti--) {
      const turn = turns[ti];
      if (!turn || turn.kind !== 'assistant') continue;
      const ids = turn.turn.toolCallIds;
      for (let ii = ids.length - 1; ii >= 0; ii--) {
        const id = ids[ii];
        if (!id) continue;
        const tool = toolCalls[id];
        if (!tool || tool.result === undefined) continue;
        const resultLower = tool.result.toLowerCase();
        const finished = tool.status === 'success' || tool.status === 'error';
        if (
          tool.isError === true ||
          tool.status === 'error' ||
          (finished && (resultLower.includes('error') || resultLower.includes('failed')))
        ) {
          errorTool = tool;
          break outer;
        }
      }
    }

    if (!errorTool) {
      toast('info', 'No recent tool error in this chat');
      return;
    }

    const MAX_BYTES = 2048;
    const raw = errorTool.result ?? '';
    const capped = raw.length > MAX_BYTES ? raw.slice(0, MAX_BYTES) + '\n… (truncated)' : raw;

    clearDraft();
    window.dispatchEvent(
      new CustomEvent('vlm:fill-chat-input', {
        detail: {
          text: `Last error from \`${errorTool.name}\`:\n\`\`\`\n${capped}\n\`\`\`\nPlease diagnose and fix.`
        }
      })
    );
    toast('success', 'Loaded last error — diagnose this and fix.');
  }
};

// /inspect — opens the context inspector and drops a compact summary into the input.
const inspectCommand: SlashCommand = {
  id: 'inspect',
  label: '/inspect',
  description: 'Show or open the context inspector breakdown',
  visible: true,
  async handler({ clearDraft }) {
    // The overlay is store-driven — the old vlm:open-inspector event had no
    // listener and did nothing.
    useChat.getState().setContextInspectorOpen(true);

    let breakdown: import('@shared/types').ContextBreakdown | null = null;
    try {
      breakdown = await window.api.context.getBreakdown();
    } catch {
      // fall through to toast fallback
    }

    if (!breakdown || breakdown.current === 0) {
      toast('info', 'Context inspector ready — no token usage yet.');
      return;
    }

    const usedK = (breakdown.current / 1000).toFixed(1);
    const maxK = (breakdown.max / 1000).toFixed(0);
    const pct = Math.round((breakdown.current / breakdown.max) * 100);

    const sectionSummary = breakdown.sections
      .slice(0, 3)
      .map((s) => `${s.label} ${(s.tokens / 1000).toFixed(1)}k`)
      .join(' · ');

    const text = `Context: ${usedK}k / ${maxK}k tokens (${pct}% used) — ${sectionSummary}.`;

    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
    toast('info', 'Context breakdown loaded.');
  }
};

// /spend-set <daily|monthly> <tokens> — adjust spend limits without
// opening Settings. Use 'off' or '0' to disable the limit.
const spendSetCommand: SlashCommand = {
  id: 'spend-set',
  label: '/spend-set',
  description: 'Set a token limit (usage: /spend-set daily|monthly <N|off>)',
  args: [{ name: 'period', description: 'daily or monthly', required: true }],
  visible: true,
  aliases: ['set-limit'],
  async handler({ rawArgs, clearDraft }) {
    const parts = rawArgs.trim().split(/\s+/);
    if (parts.length < 2) {
      toast('error', 'Usage: /spend-set <daily|monthly> <tokens|off>');
      return;
    }
    const period = parts[0]?.toLowerCase();
    const valueRaw = parts[1]?.toLowerCase() ?? '';
    if (period !== 'daily' && period !== 'monthly') {
      toast('error', `period must be daily or monthly, got "${period}"`);
      return;
    }
    let value: number | null;
    if (valueRaw === 'off' || valueRaw === '0' || valueRaw === 'none') {
      value = null;
    } else {
      // Accept e.g. 100k, 1m, 250000.
      const m = valueRaw.match(/^(\d+(?:\.\d+)?)(k|m)?$/i);
      if (!m) {
        toast('error', `unrecognised amount "${valueRaw}" — try 100k, 1m, or 250000`);
        return;
      }
      const base = Number.parseFloat(m[1]!);
      const mult = m[2]?.toLowerCase() === 'k' ? 1_000 : m[2]?.toLowerCase() === 'm' ? 1_000_000 : 1;
      value = Math.round(base * mult);
    }
    const patch = period === 'daily'
      ? { dailyTokens: value }
      : { monthlyTokens: value };
    try {
      await window.api.spend.setLimits(patch);
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    clearDraft();
    const fmt = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
    toast('success', value === null
      ? `${period} limit cleared`
      : `${period} limit set to ${fmt.format(value)} tokens`);
  }
};

// /usage — show token usage and cost breakdown.
const usageCommand: SlashCommand = {
  id: 'usage',
  label: '/usage',
  description: 'Show token usage and cost breakdown',
  visible: true,
  aliases: ['cost', 'spend'],
  async handler({ clearDraft }) {
    let status: import('@shared/types').SpendStatus | null = null;
    try {
      status = await window.api.spend.getStatus();
    } catch {
      // fall through
    }

    if (
      !status ||
      (status.usage.today.total === 0 && status.usage.month.total === 0)
    ) {
      toast('info', 'No usage data yet.');
      return;
    }

    const { provider, model } = useChat.getState();

    // Look up model metadata — models.list() is a cheap snapshot call.
    let meta: import('@shared/types').ModelMetadataMsg | undefined;
    if (provider && model) {
      try {
        const models = await window.api.models.list(provider);
        meta = models.find((m) => m.id === model);
      } catch {
        // non-fatal — we'll just omit pricing
      }
    }

    const fmt = new Intl.NumberFormat('en-US', {
      notation: 'compact',
      maximumFractionDigits: 1
    });

    const { today, month } = status.usage;
    const { dailyTokens, monthlyTokens } = status.limits;

    // A dollar figure that excludes the models it could not price is a
    // partial sum, and on its own it reads as the bill — which is how a day of
    // work on unpriced models showed up as $0.00. Say what it left out.
    const unpriced = status.usage.unpricedTokens ?? 0;
    const unpricedNote =
      unpriced > 0
        ? ` + ${fmt.format(unpriced)} unpriced tokens (${(status.usage.unpricedModels ?? []).join(', ')})`
        : '';
    const todayUsd =
      status.usage.todayUsd != null
        ? ` ($${status.usage.todayUsd.toFixed(2)}${unpricedNote})`
        : '';
    const monthUsd =
      status.usage.monthUsd != null
        ? ` ($${status.usage.monthUsd.toFixed(2)})`
        : '';

    const limitsLine =
      dailyTokens != null || monthlyTokens != null
        ? [
            dailyTokens != null ? `${fmt.format(dailyTokens)} daily` : null,
            monthlyTokens != null ? `${fmt.format(monthlyTokens)} monthly` : null
          ]
            .filter(Boolean)
            .join(' / ')
        : 'no limits set';

    const providerLabel = provider || 'unknown';
    const modelLabel = meta ? meta.displayName : model || 'unknown';
    // A model this build has no price for says nothing about price. The
    // numbers are NaN there, and "$NaN/$NaN per 1M tokens" is worse than
    // silence (Google's 3.x ids, 2026-09-14).
    const pricingLabel =
      meta && Number.isFinite(meta.inputCostPerMTok) && Number.isFinite(meta.outputCostPerMTok)
        ? ` ($${meta.inputCostPerMTok}/$${meta.outputCostPerMTok} per 1M tokens)`
        : '';

    // 14-day token-total trend, rendered as a Unicode sparkline. Best-effort:
    // a backend that doesn't expose dailySeries (older builds, headless tests)
    // just omits the trend line.
    let trendLine: string | null = null;
    try {
      const series = await window.api.spend.dailySeries(14);
      if (series.length > 0 && series.some((p) => p.total > 0)) {
        const { sparkline } = await import('./sparkline');
        // Pad to 14 entries UTC-aligned so an empty day reads as a gap rather
        // than a missing data point — matches the SVG trend chart in Settings.
        const byDate = new Map(series.map((p) => [p.date, p] as const));
        const padded: number[] = [];
        const now = new Date();
        for (let i = 13; i >= 0; i--) {
          const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
          const iso = d.toISOString().slice(0, 10);
          padded.push(byDate.get(iso)?.total ?? 0);
        }
        const peak = Math.max(...padded);
        trendLine = `- **14-day trend**: \`${sparkline(padded)}\` (peak ${fmt.format(peak)} tok)`;
      }
    } catch {
      /* leave trendLine null */
    }

    const text = [
      'Usage breakdown:',
      `- **Today**: ${fmt.format(today.input)} input / ${fmt.format(today.output)} output${todayUsd}`,
      `- **Month**: ${fmt.format(month.input)} input / ${fmt.format(month.output)} output${monthUsd}`,
      `- **Limits**: ${limitsLine}`,
      `- **Active**: ${providerLabel} · ${modelLabel}${pricingLabel}`,
      ...(trendLine !== null ? [trendLine] : []),
    ].join('\n');

    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
    toast('info', 'Usage breakdown loaded.');
  }
};

// /workspace — switch workspace or list recent ones.
const workspaceCommand: SlashCommand = {
  id: 'workspace',
  label: '/workspace',
  description: 'Switch to a recent workspace (or list recent paths if no path given)',
  args: [{ name: 'path', description: 'Absolute path to switch to', required: false }],
  visible: true,
  async handler({ rawArgs, clearDraft }) {
    const path = rawArgs.trim();

    if (path) {
      // Direct open — attempt to switch workspace immediately.
      let result: string | null;
      try {
        result = await window.api.workspace.openAtPath(path);
      } catch (err) {
        toast('error', unwrapIpcError(err));
        return;
      }
      clearDraft();
      if (result === null) {
        toast('error', `Cannot open path: ${path}`);
      } else {
        toast('success', `Switched to ${path}`);
      }
      return;
    }

    // No argument — list recent workspaces.
    let folders: string[];
    try {
      folders = await window.api.workspace.recentFolders();
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }

    if (folders.length === 0) {
      toast('info', 'No recent workspaces');
      return;
    }

    const shown = folders.slice(0, 10);
    const bullets = shown.map((f, i) => `- ${i + 1}. \`${f}\``).join('\n');
    const text = `Recent workspaces:\n${bullets}\n\n(Use /workspace <path> to switch.)`;

    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
    toast('info', `Listed ${shown.length} recent workspace${shown.length === 1 ? '' : 's'}`);
  }
};

// /share — serialize the full conversation to Markdown and copy to clipboard.
// /copy-id — copy the raw chat id to clipboard. Pairs with /jump (which
// takes id-prefixes) and /run-recipe; the agent can also pull the id
// from get_session_info, but humans usually want it copyable in one tap.
const copyIdCommand: SlashCommand = {
  id: 'copy-id',
  label: '/copy-id',
  description: 'Copy the current chat id to clipboard',
  visible: true,
  aliases: ['id', 'chat-id'],
  async handler({ clearDraft }) {
    const id = useChatSessions.getState().activeChatId;
    if (!id) {
      toast('error', 'No active chat session');
      return;
    }
    try {
      await navigator.clipboard.writeText(id);
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    clearDraft();
    toast('success', `Copied ${id.slice(0, 8)}…`);
  }
};

// /copy-link — copy a vellum://chat/<id> deep link for the active chat
// to clipboard. The receiving Vellum instance handles the link via the
// existing protocol IPC (chat.share kind).
const copyLinkCommand: SlashCommand = {
  id: 'copy-link',
  label: '/copy-link',
  description: 'Copy a vellum:// deep link to this chat to clipboard',
  visible: true,
  aliases: ['link', 'share-link'],
  async handler({ clearDraft }) {
    const id = useChatSessions.getState().activeChatId;
    if (!id) {
      toast('error', 'No active chat session');
      return;
    }
    // `vellum://chat/share/<id>` is the canonical format the protocol parser
    // (src/main/protocol/deep-links.ts) routes to the chat.share dispatcher.
    // The shorter `vellum://chat/<id>` form silently parses to `unknown` and
    // the receiving window does nothing — so anyone the link was shared with
    // got a useless URL.
    const url = `vellum://chat/share/${id}`;
    try {
      await navigator.clipboard.writeText(url);
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    clearDraft();
    toast('success', `Copied ${url}`);
  }
};

// Legacy clipboard-only handler retained as /md-quick for users who want
// the no-overlay path. Same serializer + clipboard write, no preview UI.
const mdQuickCopyCommand: SlashCommand = {
  id: 'md-quick',
  label: '/md-quick',
  description: 'Copy Markdown of this chat straight to clipboard (no preview)',
  visible: true,
  async handler({ clearDraft }) {
    const { turns } = useChat.getState();
    if (turns.length === 0) {
      toast('info', 'Empty conversation — nothing to copy');
      return;
    }
    clearDraft();
    const md = serializeTurnsToMarkdown(turns);
    try {
      await navigator.clipboard.writeText(md);
      toast('success', `Copied ${turns.length} turn${turns.length === 1 ? '' : 's'} (${Math.ceil(md.length / 1024)}KB).`);
    } catch (err) {
      toast('error', unwrapIpcError(err));
    }
  }
};

// /audit — opens the LLM audit log tab in settings (no UI here, just nav).
const auditCommand: SlashCommand = {
  id: 'audit',
  label: '/audit',
  description: 'Open the LLM audit log settings tab',
  visible: true,
  handler({ clearDraft }) {
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:open-settings', { detail: { tab: 'llm-audit' } }));
    toast('info', 'Opening LLM audit…');
  }
};

// /mcp-restart — restarts every configured MCP server in parallel.
const mcpRestartCommand: SlashCommand = {
  id: 'mcp-restart',
  label: '/mcp-restart',
  description: 'Restart every configured MCP server',
  visible: true,
  async handler({ clearDraft }) {
    clearDraft();
    let servers: { name: string }[];
    try {
      servers = await window.api.mcp.listServers();
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    if (servers.length === 0) {
      toast('info', 'No MCP servers configured');
      return;
    }
    const results = await Promise.allSettled(servers.map((s) => window.api.mcp.restart(s.name)));
    const ok = results.filter((r) => r.status === 'fulfilled').length;
    const failed = results.length - ok;
    if (failed === 0) {
      toast('success', `Restarted ${ok} MCP server${ok === 1 ? '' : 's'}`);
    } else {
      toast('error', `Restarted ${ok}, ${failed} failed — check Settings → MCP`);
    }
  }
};

// /abort — cancel the current in-flight agent run.
const abortCommand: SlashCommand = {
  id: 'abort',
  label: '/abort',
  description: 'Abort the current agent run (same as the Stop button)',
  visible: true,
  async handler({ clearDraft }) {
    clearDraft();
    try {
      await window.api.chat.abort();
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    toast('info', 'Abort signal sent.');
  }
};

// /cwd — drop the current workspace root path into chat input (handy for
// scripting prompts that reference repo-absolute paths).
const cwdCommand: SlashCommand = {
  id: 'cwd',
  label: '/cwd',
  description: 'Insert the active workspace path into your prompt',
  visible: true,
  handler({ clearDraft }) {
    const root = useChat.getState().workspaceRoot;
    if (!root) {
      toast('info', 'No active workspace');
      return;
    }
    clearDraft();
    window.dispatchEvent(
      new CustomEvent('vlm:fill-chat-input', { detail: { text: `\`${root}\`` } })
    );
    toast('info', 'Workspace path inserted.');
  }
};

// /agents — list active subagents (multitask mode dispatch). Pairs with
// the inline SubagentRow rendering in the chat timeline; this slash is
// the "where are they all?" overview when many run in parallel.
const agentsCommand: SlashCommand = {
  id: 'agents',
  label: '/agents',
  description: 'List active subagents (multitask mode)',
  visible: true,
  aliases: ['subagents'],
  async handler({ clearDraft }) {
    let agents;
    try {
      agents = await window.api.subagents.list();
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    if (!agents || agents.length === 0) {
      toast('info', 'No active subagents.');
      return;
    }
    const fmt = new Intl.DateTimeFormat(undefined, {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    const lines = [`Subagents (${agents.length}):`, ''];
    for (const a of agents) {
      const startedAt = (a as unknown as { startedAt?: number }).startedAt;
      const started = typeof startedAt === 'number' ? fmt.format(new Date(startedAt)) : '—';
      // First line of the prompt makes a reasonable title surrogate.
      const promptHeadline = (a.prompt ?? '').split('\n')[0]!.slice(0, 80);
      lines.push(`- **${a.status}** · \`${a.id.slice(0, 8)}\` — ${a.agentType}: ${promptHeadline || '(no prompt)'} _(started ${started})_`);
    }
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text: lines.join('\n') } }));
    toast('info', `${agents.length} subagent${agents.length === 1 ? '' : 's'} active.`);
  }
};

// /agents-kill <id-prefix> — abort a running subagent by id-prefix.
// Pairs with /agents (list).
const agentsKillCommand: SlashCommand = {
  id: 'agents-kill',
  label: '/agents-kill',
  description: 'Abort a running subagent by id-prefix',
  args: [{ name: 'id', description: 'Subagent id (or prefix)', required: true }],
  visible: true,
  aliases: ['kill-agent'],
  async handler({ rawArgs, clearDraft }) {
    const prefix = rawArgs.trim().toLowerCase();
    if (!prefix) {
      toast('error', 'Usage: /agents-kill <id-prefix>');
      return;
    }
    let agents;
    try {
      agents = await window.api.subagents.list();
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    const target = agents.find((a) => a.id.toLowerCase().startsWith(prefix));
    if (!target) {
      toast('error', `No subagent matches "${prefix}"`);
      return;
    }
    try {
      await window.api.subagents.abort(target.id);
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    clearDraft();
    toast('success', `Aborted ${target.id.slice(0, 8)} (${target.agentType})`);
  }
};

// /agents-kill-all — abort every running/pending subagent in one shot.
// Replaces the multi-step "list, copy id, /agents-kill <prefix>" dance when
// a multitask fan-out goes sideways. Confirmation dialog gates it because
// in-flight subagents lose work-in-progress (completed turns persist; only
// the active turn is discarded).
const agentsKillAllCommand: SlashCommand = {
  id: 'agents-kill-all',
  label: '/agents-kill-all',
  description: 'Abort every running subagent (confirmation required)',
  visible: true,
  aliases: ['kill-agents', 'abort-agents'],
  async handler({ clearDraft }) {
    let agents;
    try {
      agents = await window.api.subagents.list();
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    const live = agents.filter((a) => a.status === 'running' || a.status === 'pending');
    if (live.length === 0) {
      toast('info', 'No running subagents.');
      return;
    }
    const ok = await confirmDialog({
      title: `Abort ${live.length} subagent${live.length === 1 ? '' : 's'}?`,
      body: 'Every running or pending subagent will stop mid-task. Any turns they had already completed stay; only the in-flight turn is discarded.',
      confirmLabel: 'Abort all',
      danger: true,
    });
    if (!ok) return;

    clearDraft();
    const settled = await Promise.allSettled(
      live.map((a) => window.api.subagents.abort(a.id))
    );
    const failed = settled.filter((r) => r.status === 'rejected').length;
    if (failed === 0) {
      toast('success', `Aborted ${live.length} subagent${live.length === 1 ? '' : 's'}.`);
    } else {
      toast(
        'error',
        `Aborted ${live.length - failed} of ${live.length} — ${failed} failed (see logs).`
      );
    }
  }
};

// /save-memory <body> — quick-save a project-scope memory entry from an
// arbitrary body text. id + name + description are derived automatically.
const saveMemoryCommand: SlashCommand = {
  id: 'save-memory',
  label: '/save-memory',
  description: 'Save a quick project memory note (usage: /save-memory <text>)',
  args: [{ name: 'body', description: 'Memory body', required: true }],
  visible: true,
  async handler({ rawArgs, clearDraft }) {
    const body = rawArgs.trim();
    if (!body) {
      toast('error', 'Usage: /save-memory <text>');
      return;
    }
    // Derive id from timestamp + first words; name = first 40 chars; desc = first 80 chars.
    const slug = body
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, '')
      .trim()
      .split(/\s+/)
      .slice(0, 4)
      .join('-');
    const ts = new Date().toISOString().slice(0, 10);
    const id = `note-${ts}-${slug || 'auto'}`.slice(0, 80);
    const firstLine = body.split('\n')[0]!;
    const name = firstLine.slice(0, 40) + (firstLine.length > 40 ? '…' : '');
    const description = firstLine.slice(0, 80) + (firstLine.length > 80 ? '…' : '');
    try {
      await window.api.memory.save({
        id,
        name,
        description,
        type: 'project',
        body
      });
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    clearDraft();
    toast('success', `Saved memory: ${id}`);
  }
};

// /pulse — Vellum Pulse snapshot summary (session + spend + git + agents).
const pulseCommand: SlashCommand = {
  id: 'pulse',
  label: '/pulse',
  description: 'Dump the current Vellum Pulse dashboard snapshot into your prompt',
  visible: true,
  aliases: ['status', 'dashboard'],
  async handler({ clearDraft }) {
    let snap;
    try {
      snap = await window.api.pulse.getSnapshot();
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    const session = snap.session;
    const sessionLine = session.modelId
      ? `${session.provider} · ${session.modelLabel ?? session.modelId}`
      : '(no active chat)';
    // `formatSpendCost` returns null when no price table can say — which is
      // not the same as zero, and printing $0.00 for it invents a fact.
    const today = formatSpendCost(snap.spend.todayUsd);
    const spendLine = today === null
      ? 'not priced (no cost table for these models)'
      : snap.spend.dailyLimitUsd != null
        ? `${today} / $${snap.spend.dailyLimitUsd.toFixed(2)} daily${snap.spend.blocked ? ' — **blocked**' : ''}`
        : `${today} today (no limit)`;
    const gitLine = snap.git.isRepo
      ? `**${snap.git.branch || 'detached'}** · ${snap.git.ahead}↑ / ${snap.git.behind}↓`
      : '(not a git repo)';
    const agentLines = snap.agents.length === 0
      ? '_(none)_'
      : snap.agents.slice(0, 5).map((a) => `  - ${a.status} · ${a.title}`).join('\n');
    // Nobody answered is not a clean workspace, and this line goes into the
    // model's prompt — see pulse/lsp-counts.ts.
    const lspLine = snap.lsp === null
      ? 'not answered (no editor open)'
      : `${snap.lsp.errors + snap.lsp.warnings + snap.lsp.info + snap.lsp.hints} diagnostics (${snap.lsp.errors} errors / ${snap.lsp.warnings} warnings)`;

    // Scope reminder + permission mode for the current chat.
    const activeChatId = useChatSessions.getState().activeChatId;
    const scopeText = activeChatId ? useScope.getState().get(activeChatId).trim() : '';
    const scopeLine = scopeText ? `_${scopeText}_` : '_(none)_';

    const text = [
      `# Vellum Pulse`,
      ``,
      `- **Active**: ${sessionLine}`,
      `- **Spend**: ${spendLine}`,
      `- **Git**: ${gitLine}`,
      `- **LSP**: ${lspLine}`,
      `- **Scope**: ${scopeLine}`,
      `- **Audit (last hour)**: ${snap.audit.llmRequestsLastHour} LLM · ${snap.audit.writesLastHour} writes · ${snap.audit.editsLastHour} edits · ${snap.audit.readsLastHour} reads · prompt cache ${snap.audit.promptCacheRate == null ? "not reported" : Math.round(snap.audit.promptCacheRate * 100) + "%"} ${snap.audit.distinctPrefixes == null ? "" : "(" + snap.audit.distinctPrefixes + " prefix" + (snap.audit.distinctPrefixes === 1 ? "" : "es") + ")"} · first token p50 ${snap.audit.ttftP50Ms == null ? "not measured" : snap.audit.ttftP50Ms < 1000 ? Math.round(snap.audit.ttftP50Ms) + " ms" : (snap.audit.ttftP50Ms / 1000).toFixed(1) + " s"}`,
      ...(snap.modelToolStats.length > 0
        ? [
            '- **Model reliability** (worst first, this workspace):',
            ...snap.modelToolStats.map(
              (r) =>
                `  - \`${r.model}\` · \`${r.tool}\` — ${Math.round(r.errorRate * 100)}% of ${r.calls} calls failed`
            ),
          ]
        : []),
      `- **Agents**:`,
      agentLines
    ].join('\n');
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
    toast('info', 'Pulse snapshot loaded.');
  }
};

/**
 * /crashes — the log that was being written and never read.
 *
 * `CrashReporter` appends every main-process throw, unhandled rejection,
 * React error boundary and GPU process death to `userData/crashes.jsonl`, and
 * `crash.list` / `crash.clear` were handled, bridged and typed with no caller
 * anywhere. A user whose window went blank last Tuesday had no way to find out
 * why, and neither did anyone helping them.
 *
 * `crash.send` is deliberately still unreachable: no endpoint is configured
 * anywhere in this app, and a button that posts a stack trace to a URL nobody
 * runs is fake integration.
 */
const crashesCommand: SlashCommand = {
  id: 'crashes',
  label: '/crashes',
  description: 'Show recent crashes (add `clear` to empty the log)',
  args: [{ name: 'clear', description: 'Empty the crash log instead of listing it' }],
  visible: true,
  async handler({ rawArgs, clearDraft }) {
    const wantsClear = rawArgs.trim().toLowerCase() === 'clear';
    try {
      if (wantsClear) {
        await window.api.crash.clear();
        clearDraft();
        toast('success', 'Crash log cleared.');
        return;
      }
      const reports = await window.api.crash.list();
      clearDraft();
      window.dispatchEvent(
        new CustomEvent('vlm:fill-chat-input', { detail: { text: formatCrashes(reports) } })
      );
      toast('info', reports.length === 0 ? 'No crashes recorded.' : `${reports.length} crash(es) loaded.`);
    } catch (err) {
      toast('error', unwrapIpcError(err));
    }
  }
};

/**
 * /instructions — which CLAUDE.md / AGENTS.md files are in effect, and what
 * they cost.
 *
 * The cascade is loaded from four places — the user's global file, every
 * ancestor directory, the project root, a local override — and every fragment
 * rides in the cacheable half of the system prompt on EVERY request.
 * `claudemd.getLoaded` answers exactly that and nothing ever asked, so a user
 * wondering why the agent insists on something had no way to see which file
 * says it, and no way to see the bill.
 */
const instructionsCommand: SlashCommand = {
  id: 'instructions',
  label: '/instructions',
  description: 'List the CLAUDE.md / AGENTS.md files in effect and what they cost per request',
  visible: true,
  aliases: ['claudemd', 'agentsmd'],
  async handler({ clearDraft }) {
    try {
      const loaded = await window.api.claudemd.getLoaded();
      clearDraft();
      const root = useChat.getState().workspaceRoot;
      window.dispatchEvent(
        new CustomEvent('vlm:fill-chat-input', { detail: { text: formatClaudeMd(loaded, root) } })
      );
      toast('info', `${loaded.fragments.length} instruction file(s) in effect.`);
    } catch (err) {
      toast('error', unwrapIpcError(err));
    }
  }
};

/**
 * /architecture — the project's own rules, and whether the repo obeys them.
 *
 * `ArchitectureValidator` runs on every agent write and its violations ride
 * into the write's result, so the rules are live. What nothing could answer is
 * the question a user asks first: are my rules even ON? A YAML typo switched
 * every one of them off in silence until the loader learned to say so, and all
 * four of this namespace's bridge methods had no caller at all.
 */
const architectureCommand: SlashCommand = {
  id: 'architecture',
  label: '/architecture',
  description: 'Show the project architecture rules and check the workspace against them',
  visible: true,
  aliases: ['arch'],
  async handler({ clearDraft }) {
    try {
      const loaded = await window.api.architecture.getConfig();
      // Validating a whole workspace is the expensive half, so it is skipped
      // when there is nothing to validate against.
      const violations =
        loaded.error || loaded.config.rules.length === 0
          ? []
          : await window.api.architecture.validate();
      clearDraft();
      window.dispatchEvent(
        new CustomEvent('vlm:fill-chat-input', {
          detail: { text: formatArchitecture({ ...loaded, violations }) }
        })
      );
      if (loaded.error) toast('error', 'architecture.yaml is not in effect — see the report.');
      else toast('info', `${loaded.config.rules.length} architecture rule(s).`);
    } catch (err) {
      toast('error', unwrapIpcError(err));
    }
  }
};

/**
 * /authorship — which conversations wrote a file.
 *
 * The transcripts have always recorded every write and nothing could ask them.
 * The bridge method that existed returned a gutter decoration per hit, each on
 * line 1, because a transcript stores the path a write went to and never the
 * lines. This asks the question the data can answer.
 */
const authorshipCommand: SlashCommand = {
  id: 'authorship',
  label: '/authorship',
  description: 'Which conversations wrote a file (defaults to the open file)',
  args: [{ name: 'path', description: 'Workspace-relative path' }],
  visible: true,
  aliases: ['who', 'wrote'],
  async handler({ rawArgs, clearDraft }) {
    const target = rawArgs.trim() || useEditorTabs.getState().activePath;
    if (!target) {
      toast('info', 'Name a file, or open one in the rail first.');
      return;
    }
    try {
      const view = await window.api.chat.getAIAuthorshipForFile(target);
      clearDraft();
      window.dispatchEvent(
        new CustomEvent('vlm:fill-chat-input', {
          detail: { text: formatFileAuthorship(view) }
        })
      );
    } catch (err) {
      toast('error', unwrapIpcError(err));
    }
  }
};

// /recipes — list saved recipes as markdown into chat input.
const recipesCommand: SlashCommand = {
  id: 'recipes',
  label: '/recipes',
  description: 'List saved recipes for this workspace',
  visible: true,
  async handler({ clearDraft }) {
    let list;
    try {
      list = await window.api.recipes.list();
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    if (!list || list.length === 0) {
      toast('info', 'No recipes saved');
      return;
    }
    const sorted = [...list].sort((a, b) => a.name.localeCompare(b.name));
    const bullets = sorted
      .map((r) => `- \`${r.id}\` — **${r.name}** *(${r.source})*: ${r.description || '(no description)'}`)
      .join('\n');
    const text = `Recipes (${sorted.length}):\n\n${bullets}`;
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
    toast('info', `Listed ${sorted.length} recipe${sorted.length === 1 ? '' : 's'}`);
  }
};

// /git — drops `git status --short --branch` into the chat input.
const gitStatusCommand: SlashCommand = {
  id: 'git',
  label: '/git',
  description: 'Show workspace git status (short + branch)',
  visible: true,
  async handler({ clearDraft }) {
    const root = useChat.getState().workspaceRoot;
    if (!root) {
      toast('error', 'No active workspace');
      return;
    }
    let result;
    try {
      result = await window.api.terminal.run('git status --short --branch --no-color', root);
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    const output = (result.output || '').trim();
    if (!output || result.code !== 0) {
      toast('info', 'git status produced no output (is this a git repo?)');
      return;
    }
    const text = `Git status:\n\`\`\`\n${output}\n\`\`\``;
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
    toast('info', 'Loaded git status.');
  }
};

// /git-tag <name> — create an annotated git tag pointing at HEAD. Refuses
// existing names (no overwrite) and validates the name against git's
// reasonable subset.
const gitTagCommand: SlashCommand = {
  id: 'git-tag',
  label: '/git-tag',
  description: 'Create an annotated git tag at HEAD (usage: /git-tag <name>)',
  args: [{ name: 'name', description: 'Tag name (e.g. v1.2.0)', required: true }],
  visible: true,
  aliases: ['tag'],
  async handler({ rawArgs, clearDraft }) {
    const root = useChat.getState().workspaceRoot;
    if (!root) {
      toast('error', 'No active workspace');
      return;
    }
    const name = rawArgs.trim();
    if (!name) {
      toast('error', 'Usage: /git-tag <name>');
      return;
    }
    // Git tag-name rules: no spaces, no leading -, no .., no '@{', no ASCII
    // controls. Conservative subset that covers the typical v1.2.3 pattern.
    if (!/^[A-Za-z0-9._/-]+$/.test(name) || name.startsWith('-') || name.includes('..')) {
      toast('error', `Invalid tag name "${name}"`);
      return;
    }
    let result;
    try {
      // -a creates an annotated tag; -m supplies a message so the tag
      // shows up in `git log --decorate` cleanly.
      result = await window.api.terminal.run(
        `git tag -a "${name}" -m "tag ${name}"`,
        root
      );
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    if (result.code !== 0) {
      const out = (result.output || '').trim();
      toast('error', `git tag failed (exit ${result.code}): ${out || '(no output)'}`);
      return;
    }
    clearDraft();
    toast('success', `Tagged HEAD as ${name}.`);
  }
};

// /git-restore <path> — undo working-tree changes for a file via
// `git restore`. Validates the path stays inside the workspace (the
// resolvePath check happens main-side; here we sanity-check chars).
const gitRestoreCommand: SlashCommand = {
  id: 'git-restore',
  label: '/git-restore',
  description: 'Discard working-tree changes for a file (usage: /git-restore <path>)',
  args: [{ name: 'path', description: 'Workspace-relative path', required: true }],
  visible: true,
  aliases: ['undo-file', 'restore'],
  async handler({ rawArgs, clearDraft }) {
    const root = useChat.getState().workspaceRoot;
    if (!root) {
      toast('error', 'No active workspace');
      return;
    }
    const p = rawArgs.trim();
    if (!p) {
      toast('error', 'Usage: /git-restore <path>');
      return;
    }
    // Reject shell-special chars in the path; the agent / file picker
    // produces clean paths, the user typing the slash needs the same hygiene.
    if (!/^[A-Za-z0-9._/\\-]+$/.test(p)) {
      toast('error', `Unsafe path: "${p}"`);
      return;
    }
    let result;
    try {
      result = await window.api.terminal.run(`git restore -- "${p}"`, root);
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    if (result.code !== 0) {
      toast('error', `git restore failed (exit ${result.code}): ${(result.output || '').trim() || '(no output)'}`);
      return;
    }
    clearDraft();
    toast('success', `Restored ${p} from index.`);
  }
};

// /git-stash — drops `git stash list` into the chat input.
const gitStashCommand: SlashCommand = {
  id: 'git-stash',
  label: '/git-stash',
  description: 'Show the git stash list',
  visible: true,
  async handler({ clearDraft }) {
    const root = useChat.getState().workspaceRoot;
    if (!root) {
      toast('error', 'No active workspace');
      return;
    }
    let result;
    try {
      result = await window.api.terminal.run('git stash list --no-color', root);
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    const output = (result.output || '').trim();
    if (!output) {
      toast('info', 'Stash is empty');
      return;
    }
    const text = `Git stash:\n\`\`\`\n${output}\n\`\`\``;
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
    toast('info', 'Loaded stash list.');
  }
};

// /clone-chat — fork the current chat at its last turn, creating a new
// session with the same history. Useful for "I want to try a different
// approach without losing this conversation". Different from /pin
// (which marks a chat important).
const cloneChatCommand: SlashCommand = {
  id: 'clone-chat',
  label: '/clone-chat',
  description: 'Duplicate the current chat as a new session at its last turn',
  visible: true,
  aliases: ['duplicate', 'fork-chat'],
  async handler({ clearDraft }) {
    const { turns } = useChat.getState();
    if (turns.length === 0) {
      toast('info', 'Nothing to clone — chat is empty.');
      return;
    }
    // Fork through the last message — use turn count - 1.
    const lastIdx = turns.length - 1;
    let newId: string | null;
    try {
      newId = await window.api.chat.fork(lastIdx);
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    if (!newId) {
      toast('error', 'Fork returned no new chat id.');
      return;
    }
    // openSession() does chatSessions.switch + setActiveChatId + loadTurns +
    // the per-session draft swap — without it the sidebar lit up the new
    // forked chat but the visible timeline kept showing the parent.
    try {
      const setActive = useChatSessions.getState().setActiveChatId;
      const loadTurns = useChat.getState().loadTurns;
      await openSession(newId, loadTurns, setActive);
    } catch {
      /* still report success — the chat was created */
    }
    clearDraft();
    toast('success', `Cloned chat (${newId.slice(0, 8)})`);
  }
};

// /pin — toggles the pinned state of the currently active chat session.
const pinCommand: SlashCommand = {
  id: 'pin',
  label: '/pin',
  description: 'Pin (or unpin) the active chat session',
  visible: true,
  handler({ clearDraft }) {
    const id = useChatSessions.getState().activeChatId;
    if (!id) {
      toast('error', 'No active chat session');
      return;
    }
    clearDraft();
    const wasPinned = usePinnedChats.getState().isPinned(id);
    usePinnedChats.getState().toggle(id);
    toast('success', wasPinned ? 'Unpinned chat' : 'Pinned chat');
  }
};

// /clear-toasts — dismiss every visible toast. Useful when an agent burst
// piled up several notifications you've already read.
const clearToastsCommand: SlashCommand = {
  id: 'clear-toasts',
  label: '/clear-toasts',
  description: 'Dismiss every visible toast notification',
  visible: true,
  aliases: ['toast-clear', 'dismiss-toasts'],
  handler({ clearDraft }) {
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:clear-toasts'));
  }
};

// /unpin-all — drop every pinned chat at once. Confirms first so a misfire
// doesn't silently wipe a curated pin list. No-op + info toast when the
// pin list is already empty.
const unpinAllCommand: SlashCommand = {
  id: 'unpin-all',
  label: '/unpin-all',
  description: 'Unpin every pinned chat session',
  visible: true,
  aliases: ['clear-pins'],
  async handler({ clearDraft }) {
    const count = usePinnedChats.getState().pinned.size;
    if (count === 0) {
      clearDraft();
      toast('info', 'No pinned chats to clear');
      return;
    }
    const ok = await confirmDialog({
      title: `Unpin ${count} chat${count === 1 ? '' : 's'}?`,
      body: 'The chats themselves are untouched — only the pinned-to-top marker is removed.',
      confirmLabel: 'Unpin all',
      danger: false,
    });
    if (!ok) return;
    const cleared = usePinnedChats.getState().clear();
    clearDraft();
    toast('success', `Cleared ${cleared} pin${cleared === 1 ? '' : 's'}`);
  }
};

// /changes — list every file the agent has touched in this chat, deduplicated and
// ordered by latest write. Pulls from useChat.toolCalls so it doesn't need IPC.
const WRITE_TOOLS = new Set([
  'write_to_file',
  'replace_in_file',
  'multi_edit_file',
  'delete_file',
  'delete_directory',
  'rename_file',
  'copy_file',
  'create_directory'
]);

const changesCommand: SlashCommand = {
  id: 'changes',
  label: '/changes',
  description: 'List every file the agent has written or edited in this chat',
  visible: true,
  aliases: ['edits', 'modified'],
  handler({ clearDraft }) {
    const { toolCalls, turns } = useChat.getState();

    // Walk turns in order so the resulting list preserves the timeline.
    const order: string[] = [];
    const seen = new Set<string>();
    const opByPath = new Map<string, Set<string>>();

    for (const t of turns) {
      if (t.kind !== 'assistant') continue;
      for (const id of t.turn.toolCallIds) {
        const call = toolCalls[id];
        if (!call || !WRITE_TOOLS.has(call.name)) continue;
        if (call.isError === true) continue;
        const input = (call.finalInput ?? {}) as Record<string, unknown>;
        // rename_file uses {from, to}; others use {path}.
        const target = (input['to'] as string | undefined)
          ?? (input['path'] as string | undefined);
        if (!target) continue;
        if (!seen.has(target)) {
          seen.add(target);
          order.push(target);
        }
        const ops = opByPath.get(target) ?? new Set<string>();
        ops.add(call.name);
        opByPath.set(target, ops);
      }
    }

    if (order.length === 0) {
      toast('info', 'No agent file edits in this chat yet');
      return;
    }

    const labelFor = (name: string): string => {
      if (name === 'write_to_file') return 'write';
      if (name === 'replace_in_file') return 'edit';
      if (name === 'multi_edit_file') return 'multi-edit';
      if (name === 'delete_file' || name === 'delete_directory') return 'delete';
      if (name === 'rename_file') return 'rename';
      if (name === 'copy_file') return 'copy';
      if (name === 'create_directory') return 'mkdir';
      return name;
    };

    const bullets = order
      .map((p) => {
        const ops = [...(opByPath.get(p) ?? [])].map(labelFor).join(', ');
        return `- \`${p}\` *(${ops})*`;
      })
      .join('\n');
    const text = `Files changed by the agent in this chat (${order.length}):\n\n${bullets}`;

    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
    toast('success', `Loaded ${order.length} changed file${order.length === 1 ? '' : 's'}`);
  }
};

// /tree — build an ASCII workspace tree (gitignore-respected) and drop it
// into chat input. Caps at 400 entries to stay under the prompt budget.
const treeCommand: SlashCommand = {
  id: 'tree',
  label: '/tree',
  description: 'Drop an ASCII workspace tree (gitignore-respected) into your prompt',
  visible: true,
  aliases: ['ls', 'files'],
  async handler({ clearDraft }) {
    let entries;
    try {
      entries = await window.api.workspace.getAllFiles();
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    if (!entries || entries.length === 0) {
      toast('info', 'No files in workspace');
      return;
    }

    const CAP = 400;
    const capped = entries.slice(0, CAP);

    // Build a nested map from path segments → child map.
    interface Node { children: Map<string, Node>; isFile: boolean }
    const root: Node = { children: new Map(), isFile: false };

    for (const e of capped) {
      const segs = e.path.split('/');
      let cur = root;
      for (let i = 0; i < segs.length; i++) {
        const seg = segs[i]!;
        let child = cur.children.get(seg);
        if (!child) {
          child = { children: new Map(), isFile: i === segs.length - 1 };
          cur.children.set(seg, child);
        }
        cur = child;
      }
    }

    const lines: string[] = [];
    const walk = (node: Node, prefix: string): void => {
      const names = [...node.children.keys()].sort((a, b) => {
        const aDir = !node.children.get(a)!.isFile;
        const bDir = !node.children.get(b)!.isFile;
        if (aDir && !bDir) return -1;
        if (!aDir && bDir) return 1;
        return a.localeCompare(b);
      });
      names.forEach((name, idx) => {
        const child = node.children.get(name)!;
        const isLast = idx === names.length - 1;
        const branch = isLast ? '└── ' : '├── ';
        lines.push(`${prefix}${branch}${name}${child.isFile ? '' : '/'}`);
        walk(child, prefix + (isLast ? '    ' : '│   '));
      });
    };
    walk(root, '');

    const overflow = entries.length - capped.length;
    const trailer = overflow > 0 ? `\n... (+${overflow} more files not shown)` : '';
    const text = `Workspace tree (${capped.length}${overflow > 0 ? '/' + entries.length : ''} files):\n\`\`\`\n${lines.join('\n')}${trailer}\n\`\`\``;

    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
    toast('success', `Loaded tree (${capped.length} files)`);
  }
};

// /push — push the current branch to origin. Refuses main/master without
// `--force`; uses --force-with-lease when forced (never plain --force).
const pushCommand: SlashCommand = {
  id: 'push',
  label: '/push',
  description: 'Push the current branch to origin (refuses main/master without --force)',
  args: [{ name: 'flags', description: 'Optional: --force (only used on protected branches)' }],
  visible: true,
  aliases: ['git-push'],
  async handler({ rawArgs, clearDraft }) {
    const force = /--force\b|--yes-force\b/.test(rawArgs);
    let result;
    try {
      result = await window.api.git.push({ force });
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    clearDraft();
    toast('success', `Pushed ${result.branch} → origin`);
  }
};

// /run-recipe <id> — load a saved recipe's first step into the chat input
// (with $arg placeholders intact so the user can fill them before sending).
// Pairs with /save-recipe. To run all steps headlessly the user can ask
// the agent: "apply recipe X" — the apply_recipe agent tool walks them.
const runRecipeCommand: SlashCommand = {
  id: 'run-recipe',
  label: '/run-recipe',
  description: 'Load a saved recipe step-by-step (usage: /run-recipe <id>)',
  args: [{ name: 'id', description: 'Recipe id', required: true }],
  visible: true,
  aliases: ['recipe'],
  async handler({ rawArgs, clearDraft }) {
    const arg = rawArgs.trim();
    if (!arg) {
      toast('error', 'Usage: /run-recipe <id>');
      return;
    }

    let recipe;
    try {
      recipe = await window.api.recipes.get(arg);
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }

    if (!recipe) {
      // Fallback: case-insensitive name match against the full list.
      let list: import('@shared/types').Recipe[];
      try {
        list = await window.api.recipes.list();
      } catch {
        list = [];
      }
      recipe = list.find(
        (r) => r.id.toLowerCase() === arg.toLowerCase()
          || r.name.toLowerCase() === arg.toLowerCase()
      ) ?? null;
    }

    if (!recipe) {
      toast('error', `No recipe matching "${arg}".`);
      return;
    }

    if (recipe.steps.length === 0) {
      toast('error', `Recipe "${recipe.name}" has no steps.`);
      return;
    }

    const first = recipe.steps[0]!;
    const argHint = recipe.arguments.length > 0
      ? `\n\n_Args: ${recipe.arguments
          .map((a: import('@shared/types').RecipeArgument) =>
            `${a.name}${a.default ? ` (default: ${a.default})` : ''}`)
          .join(', ')}_`
      : '';
    const text = `${first.instruction}${argHint}`;

    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
    const more = recipe.steps.length > 1 ? ` (1 of ${recipe.steps.length} steps)` : '';
    toast('info', `Loaded "${recipe.name}"${more}`);
  }
};

// /save-recipe <name> — capture every user prompt from the current chat
// as a multi-step Recipe (Phase 27A). One step per user turn, preserving
// order. Description defaults to the chat title; tags are derived from
// `#tag` tokens in any of the prompts.
const saveRecipeCommand: SlashCommand = {
  id: 'save-recipe',
  label: '/save-recipe',
  description: 'Save the current chat as a reusable Recipe (usage: /save-recipe <name>)',
  args: [{ name: 'name', description: 'Recipe name', required: true }],
  visible: true,
  aliases: ['save-as-recipe'],
  async handler({ rawArgs, clearDraft }) {
    const name = rawArgs.trim();
    if (!name) {
      toast('error', 'Usage: /save-recipe <name>');
      return;
    }

    const { turns } = useChat.getState();
    const userTurns = turns
      .filter((t): t is Extract<typeof t, { kind: 'user' }> => t.kind === 'user')
      .map((t) => t.turn.text.trim())
      .filter((s) => s.length > 0);

    if (userTurns.length === 0) {
      toast('error', 'No user prompts in this chat to save.');
      return;
    }

    const chatId = useChatSessions.getState().activeChatId;
    const sessions = useChatSessions.getState().sessions;
    const session = chatId ? sessions.find((s) => s.id === chatId) ?? null : null;

    const tagSet = new Set<string>();
    for (const t of userTurns) {
      for (const m of t.matchAll(/(?:^|\s)#([a-z0-9][a-z0-9-]*)/gi)) {
        tagSet.add((m[1] ?? '').toLowerCase());
      }
    }

    const id = `recipe-${Date.now().toString(36)}-${name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32)}`;

    const recipe = {
      id,
      name,
      description: session?.title ?? `Saved from chat ${chatId ?? '(unsaved)'}`,
      source: 'user' as const,
      arguments: [],
      steps: userTurns.map((instruction) => ({ instruction })),
      tags: [...tagSet],
    };

    try {
      await window.api.recipes.save(recipe);
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    clearDraft();
    toast('success', `Saved recipe "${name}" with ${userTurns.length} step${userTurns.length === 1 ? '' : 's'}`);
  }
};

// /spark — text-mode token-usage sparkline for the last N days (default 14).
// Reads SpendManager.dailySeries; renders with Unicode block characters
// (▁▂▃▄▅▆▇█). Sticks to the canonical charcoal+Geist-Mono design — no
// floating chart panel, no SVG injection.
const sparkCommand: SlashCommand = {
  id: 'spark',
  label: '/spark',
  description: 'Token-usage sparkline (usage: /spark [days] [usd])',
  args: [{ name: 'days', description: 'Number of days (1-90); "usd" switches to dollar view', required: false }],
  visible: true,
  aliases: ['chart', 'sparkline'],
  async handler({ rawArgs, clearDraft }) {
    let days = 14;
    const tokens = rawArgs.trim().split(/\s+/).filter(Boolean);
    const usdMode = tokens.some((t) => t.toLowerCase() === 'usd' || t.toLowerCase() === 'cost');
    for (const t of tokens) {
      const parsed = Number.parseInt(t, 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        days = Math.min(parsed, 90);
        break;
      }
    }

    let series;
    try {
      series = await window.api.spend.dailySeries(days);
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    if (!series || series.length === 0) {
      toast('info', 'No usage history yet.');
      return;
    }

    const totals = series.map((p) => p.total);
    const inputs = series.map((p) => p.input);
    const outputs = series.map((p) => p.output);
    const sumTotal = totals.reduce((a, b) => a + b, 0);
    const sumUsd = series.reduce((a, p) => a + (p.usd ?? 0), 0);

    const fmt = new Intl.NumberFormat('en-US', {
      notation: 'compact',
      maximumFractionDigits: 1,
    });

    const first = series[0]?.date ?? '';
    const last = series[series.length - 1]?.date ?? '';

    const lines: string[] = [];
    if (usdMode) {
      const usds = series.map((p) => p.usd ?? 0);
      const sum = usds.reduce((a, b) => a + b, 0);
      lines.push(
        `Daily cost — last ${series.length} day${series.length === 1 ? '' : 's'} (${first} → ${last}):`,
        '',
        '```',
        `cost  ${sparkline(usds)}   max ${formatUsd(Math.max(...usds))}/day`,
        '```',
        '',
        `Sum: ${formatUsd(sum)}`,
      );
    } else {
      lines.push(
        `Token usage — last ${series.length} day${series.length === 1 ? '' : 's'} (${first} → ${last}):`,
        '',
        '```',
        `total  ${sparkline(totals)}   max ${fmt.format(Math.max(...totals))}/day`,
        `input  ${sparkline(inputs)}   max ${fmt.format(Math.max(...inputs))}/day`,
        `output ${sparkline(outputs)}   max ${fmt.format(Math.max(...outputs))}/day`,
        '```',
        '',
        `Sum: ${fmt.format(sumTotal)} tokens${sumUsd > 0 ? ` · ${formatUsd(sumUsd)}` : ''}`,
      );
    }

    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text: lines.join('\n') } }));
    toast('info', `Loaded ${series.length}-day usage chart.`);
  }
};

// /info <tool-name> — surface a single tool's full definition. Reads
// the live registry via the agent-loop's allTools (no IPC needed since
// the chat already received the same payload at boot).
//
// Currently routes through `/v1/tools` style discovery by calling the
// list-capabilities path renderer-side: we don't have a direct registry
// getter exposed to renderer, so this is a thin wrapper that dispatches
// the list_capabilities tool would produce. Fallback: just print
// the chosen tool name as a slug for the model to look up.
const infoCommand: SlashCommand = {
  id: 'info',
  label: '/info',
  description: 'Show a tool definition (usage: /info <tool_name>)',
  args: [{ name: 'tool', description: 'Agent tool name', required: true }],
  visible: true,
  aliases: ['tool-info', 'describe'],
  handler({ rawArgs, clearDraft }) {
    const name = rawArgs.trim();
    if (!name) {
      toast('error', 'Usage: /info <tool_name>');
      return;
    }
    // We don't currently mirror the tool registry into the renderer, so
    // the most useful thing the slash can do is queue a prompt asking
    // the agent to call list_capabilities (or describe the tool from
    // its own awareness). Drops a templated prompt into the input.
    const text = [
      `Describe the agent tool \`${name}\` in detail:`,
      `- exact input schema (every field, every type)`,
      `- capability tier (read/write/execute/interact)`,
      `- one example call with sane arguments`,
      `- one common failure mode`,
      ``,
      `Use list_capabilities first to confirm the tool exists, then read its definition.`,
    ].join('\n');
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
    toast('info', `Loaded info prompt for ${name}.`);
  }
};

// /api-keys — show which providers have a key configured + workspace-
// scoped overrides. Never prints actual key values; only presence flags.
const apiKeysCommand: SlashCommand = {
  id: 'api-keys',
  label: '/api-keys',
  description: 'Show which providers have an API key configured',
  visible: true,
  aliases: ['keys', 'providers'],
  async handler({ clearDraft }) {
    let configured: string[] = [];
    try {
      configured = (await window.api.secrets.listConfigured()) as string[];
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    // `Ollama (local)` with `(local — no key)` was wrong: `providers/ollama.ts`
    // is Ollama CLOUD at https://ollama.com/v1 with a Bearer key. A reader
    // took that line at face value and did not set one.
    const LABELS: Record<string, string> = {
      anthropic: 'Anthropic',
      openai: 'OpenAI',
      google: 'Google (Gemini)',
      openrouter: 'OpenRouter',
      groq: 'Groq',
      deepseek: 'DeepSeek',
      ollama: 'Ollama Cloud',
    };
    const all: Array<{ id: string; label: string; envHint: string }> = Object.entries(
      PROVIDER_ENV_VARS
    ).map(([id, envHint]) => ({ id, label: LABELS[id] ?? id, envHint }));
    const set = new Set(configured);
    const lines: string[] = ['# Provider keys', ''];
    for (const p of all) {
      const flag = set.has(p.id) ? '✅' : '·';
      lines.push(`- ${flag} **${p.label}** (\`${p.id}\`) — env hint: \`${p.envHint}\``);
    }
    lines.push('', '_Keys are stored encrypted via DPAPI (Windows) — values never leave the machine._');
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text: lines.join('\n') } }));
    toast('info', `${configured.length} provider${configured.length === 1 ? '' : 's'} configured`);
  }
};

// /options — show every session-level setting for the active chat:
// provider/model/mode, permission mode, scope, pinned/starred state,
// workspace. One-shot snapshot for "what's my current setup?".
const optionsCommand: SlashCommand = {
  id: 'options',
  label: '/options',
  description: 'Show every active option for this chat (provider, mode, scope, etc.)',
  visible: true,
  aliases: ['session-info', 'config'],
  async handler({ clearDraft }) {
    const chatStore = useChat.getState();
    const chatId = useChatSessions.getState().activeChatId;
    const sessions = useChatSessions.getState().sessions;
    const session = chatId ? sessions.find((s) => s.id === chatId) : null;
    const scope = chatId ? useScope.getState().get(chatId) : '';
    const pinned = chatId ? usePinnedChats.getState().isPinned(chatId) : false;
    const starredCount = chatId ? useStarred.getState().forChat(chatId).length : 0;

    let permissionMode = 'unknown';
    try {
      permissionMode = usePermissions.getState().mode ?? 'unknown';
    } catch {
      // store may not be initialised in non-IDE contexts
    }

    const lines = [
      `# Session options`,
      ``,
      `- **chat**: ${session ? `${session.title} (\`${session.id.slice(0, 8)}\`)` : '(none)'}`,
      `- **workspace**: ${chatStore.workspaceRoot ?? '(none)'}`,
      `- **provider**: ${chatStore.provider}`,
      `- **model**: ${chatStore.model || '(default)'}`,
      `- **mode**: ${chatStore.mode}`,
      `- **permission**: ${permissionMode}`,
      `- **scope**: ${scope ? `_${scope}_` : '(none)'}`,
      `- **pinned**: ${pinned ? 'yes' : 'no'}`,
      `- **starred turns**: ${starredCount}`,
    ];

    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text: lines.join('\n') } }));
    toast('info', 'Session options loaded.');
  }
};

// /profile — per-chat performance + tool-distribution metrics. Reads
// useChat for the in-memory turn series; aggregates tool call counts
// by tool name. Pure renderer-side; doesn't query the audit log.
const profileCommand: SlashCommand = {
  id: 'profile',
  label: '/profile',
  description: 'Show metrics for the current chat: turns, tool distribution',
  visible: true,
  aliases: ['metrics', 'stats'],
  handler({ clearDraft }) {
    const { turns, toolCalls } = useChat.getState();
    if (turns.length === 0) {
      toast('info', 'Empty chat — no metrics to show.');
      return;
    }

    let userTurns = 0;
    let assistantTurns = 0;
    let totalChars = 0;
    let errors = 0;
    let totalThinking = 0;
    const toolByName = new Map<string, { ok: number; err: number }>();

    for (const t of turns) {
      if (t.kind === 'user') {
        userTurns++;
        totalChars += t.turn.text.length;
      } else {
        assistantTurns++;
        if (t.turn.text) totalChars += t.turn.text.length;
        if (t.turn.thinking) totalThinking += t.turn.thinking.length;
        if (t.turn.error) errors++;
        for (const id of t.turn.toolCallIds) {
          const tool = toolCalls[id];
          if (!tool) continue;
          const entry = toolByName.get(tool.name) ?? { ok: 0, err: 0 };
          if (tool.isError === true || tool.status === 'error') entry.err++;
          else entry.ok++;
          toolByName.set(tool.name, entry);
        }
      }
    }

    const topTools = [...toolByName.entries()]
      .map(([name, c]) => ({ name, total: c.ok + c.err, ok: c.ok, err: c.err }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 10);

    const fmt = new Intl.NumberFormat('en-US', {
      notation: 'compact',
      maximumFractionDigits: 1,
    });

    const lines = [
      `# Chat profile`,
      ``,
      `## Turns`,
      `- user: ${userTurns}`,
      `- assistant: ${assistantTurns}`,
      `- errors: ${errors}`,
      ``,
      `## Volume`,
      `- visible text: ${fmt.format(totalChars)} chars`,
      `- thinking text: ${fmt.format(totalThinking)} chars`,
      ``,
    ];

    if (topTools.length === 0) {
      lines.push('## Tools', '', '_(no tool calls)_');
    } else {
      lines.push('## Top tools', '');
      for (const t of topTools) {
        const errSuffix = t.err > 0 ? ` (${t.err} err)` : '';
        lines.push(`- \`${t.name}\`: ${t.total}${errSuffix}`);
      }
    }

    const text = lines.join('\n');
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
    toast('info', `Profile: ${userTurns} user / ${assistantTurns} assistant turns`);
  }
};

// /log-tail [n] — pull the last N lines from main.log via the agent's
// read_recent_logs tool indirectly. Renderer can't read userData logs
// directly without IPC; the agent path is the simpler route.
//
// Implementation: just queues a prompt asking the agent to call
// read_recent_logs. Functions as a typed shortcut.
const logTailCommand: SlashCommand = {
  id: 'log-tail',
  label: '/log-tail',
  description: 'Ask the agent to surface recent log lines (usage: /log-tail [N])',
  args: [{ name: 'lines', description: 'Number of lines (default 100, max 500)', required: false }],
  visible: true,
  aliases: ['tail-logs'],
  handler({ rawArgs, clearDraft }) {
    const arg = rawArgs.trim();
    let n = 100;
    if (arg) {
      const parsed = Number.parseInt(arg, 10);
      if (Number.isFinite(parsed) && parsed > 0) n = Math.min(parsed, 500);
    }
    const text = `Use the read_recent_logs tool to show me the last ${n} lines of main.log. If there are any error or warn entries, group them at the top.`;
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
    toast('info', `Queued log-tail request (${n} lines).`);
  }
};

// /check-update — manually trigger the auto-updater to check for new
// releases. Pairs with the existing UpdateAvailableModal flow.
const checkUpdateCommand: SlashCommand = {
  id: 'check-update',
  label: '/check-update',
  description: 'Check for app updates now (manual trigger)',
  visible: true,
  aliases: ['update'],
  async handler({ clearDraft }) {
    if (!window.api.updater?.check) {
      toast('error', 'Updater not available in this build.');
      return;
    }
    let state;
    try {
      state = await window.api.updater.check();
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    clearDraft();
    const status = (state as { status?: string })?.status;
    if (status === 'available' || status === 'downloading') {
      // The sidebar update button (left of the settings gear) now owns the
      // presentation — download/progress/restart. Just point the user to it.
      toast('success', 'Update available — use the Update button by the settings gear.');
    } else if (status === 'downloaded') {
      toast('success', 'Update ready — click Update by the settings gear to restart.');
    } else if (status === 'blocked') {
      // Never fold this into the line below: no check happened, so
      // "no updates available" would be an answer nobody asked for.
      toast('info', 'Update check blocked — Settings → Privacy blocks auto-update probes.');
    } else {
      toast('info', 'No updates available right now.');
    }
  }
};

// /doctor — comprehensive system health snapshot for support / debugging.
// Runs in parallel: git version, node, npm, plugin count, MCP servers,
// API server status, recent log lines summary. Output as markdown into
// the chat input.
const doctorCommand: SlashCommand = {
  id: 'doctor',
  label: '/doctor',
  description: 'Run a system health snapshot (versions, services, sizes)',
  visible: true,
  aliases: ['diagnose', 'health'],
  async handler({ clearDraft }) {
    const root = useChat.getState().workspaceRoot;
    toast('info', 'Running diagnostics…');

    const tryRun = async (cmd: string): Promise<string> => {
      if (!root) return '(no workspace)';
      try {
        const r = await window.api.terminal.run(cmd, root);
        return (r.output || '').trim().split('\n')[0] ?? '(empty)';
      } catch (err) {
        return `error: ${err instanceof Error ? err.message : String(err)}`;
      }
    };

    const [
      gitVersion,
      nodeVersion,
      npmVersion,
      plugins,
      mcp,
      apiServer,
    ] = await Promise.all([
      tryRun('git --version'),
      tryRun('node --version'),
      tryRun('npm --version'),
      window.api.plugins.list().catch(() => []),
      window.api.mcp.listServers().catch(() => []),
      window.api.apiServer.status().catch(() => ({ running: false, port: null, startedAt: null })),
    ]);

    const enabledPlugins = plugins.filter((p) => p.enabled && !p.loadError).length;
    const erroredPlugins = plugins.filter((p) => !!p.loadError).length;
    const mcpRunning = mcp.length;

    const lines = [
      `# Vellum Doctor`,
      ``,
      `_${new Date().toISOString()}_`,
      ``,
      `## Toolchain`,
      `- git: ${gitVersion}`,
      `- node: ${nodeVersion}`,
      `- npm: ${npmVersion}`,
      ``,
      `## Workspace`,
      `- root: ${root ?? '(none)'}`,
      ``,
      `## Plugins`,
      `- installed: ${plugins.length}`,
      `- enabled: ${enabledPlugins}`,
      `- with load errors: ${erroredPlugins}`,
      ``,
      `## MCP`,
      `- configured servers: ${mcpRunning}`,
      ``,
      `## API server`,
      `- running: ${apiServer.running}`,
      `- port: ${apiServer.port ?? '(stopped)'}`,
    ];

    const text = lines.join('\n');
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
    toast('success', 'Diagnostics loaded.');
  }
};

// /estimate — fast heuristic token + cost estimate for the current draft.
// Pulls active model pricing from the provider's model list. Not exact —
// the provider returns real usage post-call; this is for budget UX.
const estimateCommand: SlashCommand = {
  id: 'estimate',
  label: '/estimate',
  description: 'Estimate input tokens + projected cost for the current draft',
  visible: true,
  aliases: ['tokens', 'budget'],
  async handler({ clearDraft }) {
    const { draft, provider, model } = useChat.getState();
    const text = draft.replace(/^\s*\/estimate\s*/i, '').trim();
    if (!text) {
      toast('info', 'Empty draft — nothing to estimate.');
      return;
    }

    const tokens = estimateTokens(text);

    let inputCostPerMTok: number | undefined;
    let modelLabel = model || '(unknown)';
    if (provider && model) {
      try {
        const models = await window.api.models.list(provider);
        const meta = models.find((m) => m.id === model);
        if (meta) {
          inputCostPerMTok = meta.inputCostPerMTok;
          modelLabel = meta.displayName;
        }
      } catch {
        // non-fatal
      }
    }

    const cost = estimateInputCostUsd(tokens, inputCostPerMTok);
    const fmt = new Intl.NumberFormat('en-US', {
      notation: 'compact',
      maximumFractionDigits: 1,
    });
    const lines = [
      `Draft estimate (heuristic, not exact):`,
      `- length: ${text.length} chars, ${(text.match(/\S+/g) ?? []).length} words`,
      `- input tokens: ~${fmt.format(tokens)}`,
      `- model: ${modelLabel}${inputCostPerMTok != null ? ` ($${inputCostPerMTok}/M)` : ''}`,
      `- projected input cost: ${formatUsd(cost)}`,
    ];
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text: lines.join('\n') } }));
    toast('info', `≈${fmt.format(tokens)} tokens · ${formatUsd(cost)}`);
  }
};

// /all-starred — list every starred message across EVERY chat (not just
// the active one). Reads the localStorage Set, groups by chatId, prints
// chat titles + turn indices. Companion to /starred.
const allStarredCommand: SlashCommand = {
  id: 'all-starred',
  label: '/all-starred',
  description: 'List every bookmarked response across all chats',
  visible: true,
  aliases: ['all-stars', 'global-stars'],
  handler({ clearDraft }) {
    const starredSet = useStarred.getState().starred;
    if (starredSet.size === 0) {
      toast('info', 'No starred responses yet.');
      return;
    }
    // Group by chatId.
    const byChat = new Map<string, number[]>();
    for (const key of starredSet) {
      const idx = key.indexOf(':');
      if (idx < 0) continue;
      const chatId = key.slice(0, idx);
      const turnIdx = Number.parseInt(key.slice(idx + 1), 10);
      if (!Number.isFinite(turnIdx)) continue;
      const list = byChat.get(chatId) ?? [];
      list.push(turnIdx);
      byChat.set(chatId, list);
    }
    const sessions = useChatSessions.getState().sessions;
    const titleFor = (id: string): string =>
      sessions.find((s) => s.id === id)?.title ?? id.slice(0, 8);
    const updatedFor = (id: string): number =>
      sessions.find((s) => s.id === id)?.updated ?? 0;

    // Sort chats by most-recently-updated so the newest stars float to the
    // top of the list. Within a chat, sort turn indices ascending so the
    // earliest starred response shows first.
    const orderedChats = [...byChat.entries()]
      .sort((a, b) => updatedFor(b[0]) - updatedFor(a[0]));

    const lines: string[] = [`Starred responses across ${byChat.size} chat${byChat.size === 1 ? '' : 's'}:`, ''];
    for (const [chatId, indices] of orderedChats) {
      const sorted = [...indices].sort((a, b) => a - b);
      lines.push(`- **${titleFor(chatId)}** \`${chatId.slice(0, 8)}\` — turn${sorted.length === 1 ? '' : 's'} ${sorted.join(', ')}`);
    }
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text: lines.join('\n') } }));
    toast('info', `${starredSet.size} starred across ${byChat.size} chat${byChat.size === 1 ? '' : 's'}`);
  }
};

// /starred — list every starred (bookmarked) assistant response from
// the active chat, with a 240-char preview. Pairs with the star icon
// on assistant bubble hover.
const starredCommand: SlashCommand = {
  id: 'starred',
  label: '/starred',
  description: 'List bookmarked responses in this chat',
  visible: true,
  aliases: ['bookmarks', 'stars'],
  handler({ clearDraft }) {
    const chatId = useChatSessions.getState().activeChatId;
    const indices = useStarred.getState().forChat(chatId);
    if (indices.length === 0) {
      toast('info', 'No starred responses in this chat — hover an assistant message and click the star.');
      return;
    }
    const { turns } = useChat.getState();
    const lines: string[] = [];
    for (const i of indices) {
      const t = turns[i];
      if (!t || t.kind !== 'assistant') continue;
      const text = (t.turn.text ?? '').replace(/\s+/g, ' ').trim();
      const preview = text.length > 240 ? `${text.slice(0, 240)}…` : (text || '(empty)');
      lines.push(`- **turn ${i}**: ${preview}`);
    }
    if (lines.length === 0) {
      toast('info', 'Starred turns are not in the current chat history (stale ids).');
      return;
    }
    const text = `Starred responses (${lines.length}):\n\n${lines.join('\n')}`;
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
    toast('success', `Loaded ${lines.length} star${lines.length === 1 ? '' : 's'}`);
  }
};

// /scope <text> — pin a sticky scope note onto this chat. It auto-prepends
// to every outgoing user message as `[Scope: …]` so the agent stays inside
// the boundary you set. Run `/scope` with no args to clear it.
const scopeCommand: SlashCommand = {
  id: 'scope',
  label: '/scope',
  description: 'Pin a sticky scope note for this chat (no arg → clear)',
  args: [{ name: 'text', description: 'Scope hint (e.g. "auth migration only")' }],
  visible: true,
  aliases: ['focus', 'sticky'],
  handler({ rawArgs, clearDraft }) {
    const chatId = useChatSessions.getState().activeChatId;
    if (!chatId) {
      toast('error', 'No active chat session');
      return;
    }
    const text = rawArgs.trim();
    if (!text) {
      const current = useScope.getState().get(chatId);
      if (!current) {
        toast('info', 'No scope set on this chat.');
        return;
      }
      useScope.getState().clear(chatId);
      clearDraft();
      toast('success', `Cleared scope: "${current}"`);
      return;
    }
    // Cap at 200 chars — scope prepends to EVERY message, so a long
    // scope multiplies into the prompt budget. Truncate loudly so the
    // user notices and can re-write.
    const CAP = 200;
    if (text.length > CAP) {
      toast('error', `Scope too long (${text.length} chars). Keep it under ${CAP}.`);
      return;
    }
    useScope.getState().set(chatId, text);
    clearDraft();
    toast('success', `Scope set: "${text}" — auto-prepended to every send`);
  }
};

// /install-plugin <path> — install a plugin from an absolute folder path
// or a .zip file on disk. Wraps window.api.plugins.install.
const installPluginCommand: SlashCommand = {
  id: 'install-plugin',
  label: '/install-plugin',
  description: 'Install a plugin from a local folder or .zip (usage: /install-plugin <path>)',
  args: [{ name: 'path', description: 'Absolute path to plugin folder or .zip', required: true }],
  visible: true,
  aliases: ['plugin-install'],
  async handler({ rawArgs, clearDraft }) {
    const p = rawArgs.trim();
    if (!p) {
      toast('error', 'Usage: /install-plugin <absolute-path>');
      return;
    }
    const isZip = /\.zip$/i.test(p);
    let result;
    try {
      result = await window.api.plugins.install(
        isZip ? { zipPath: p } : { folderPath: p }
      );
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    if (!result.ok) {
      toast('error', result.error ?? 'Install failed');
      return;
    }
    clearDraft();
    toast('success', `Installed plugin from ${p}`);
  }
};

// /plugins — list installed plugins. Plugin contributions are merged on
// boot by loadPluginCommands(); this slash is the user-facing inventory.
const pluginsCommand: SlashCommand = {
  id: 'plugins',
  label: '/plugins',
  description: 'List installed plugins (Phase 29A host)',
  visible: true,
  aliases: ['list-plugins'],
  async handler({ clearDraft }) {
    let installed;
    try {
      installed = await window.api.plugins.list();
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    if (!installed || installed.length === 0) {
      toast('info', 'No plugins installed.');
      return;
    }
    const lines = installed
      .map((p) => {
        const state = p.loadError ? `error: ${p.loadError}` : p.enabled ? 'enabled' : 'disabled';
        return `- **${p.manifest.name}** \`${p.manifest.id}\` v${p.manifest.version} — _${state}_\n  ${p.manifest.description}`;
      })
      .join('\n');
    const text = `Installed plugins (${installed.length}):\n\n${lines}`;
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
    toast('info', `Listed ${installed.length} plugin${installed.length === 1 ? '' : 's'}`);
  }
};

// /serve — start (or stop / status) the local HTTP API server.
//   /serve            → toggle (start if stopped, stop if running)
//   /serve <port>     → start on the given port (overrides toggle)
//   /serve stop       → stop
//   /serve status     → show current status
const serveCommand: SlashCommand = {
  id: 'serve',
  label: '/serve',
  description: 'Start / stop the local HTTP API server (token-gated, 127.0.0.1)',
  args: [{ name: 'port|stop|status', description: 'Port (e.g. 3839), "stop", or "status"' }],
  visible: true,
  aliases: ['api-server'],
  async handler({ rawArgs, clearDraft }) {
    const arg = rawArgs.trim().toLowerCase();
    try {
      let status = await window.api.apiServer.status();

      if (arg === 'status' || (!arg && status.running === false && false /* never */)) {
        const lines = [
          `- running: ${status.running}`,
          `- port: ${status.port ?? '(stopped)'}`,
          `- started: ${status.startedAt ? new Date(status.startedAt).toISOString() : '(never)'}`,
          `- token: ${status.token ?? '(none)'}`,
        ];
        clearDraft();
        window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', {
          detail: { text: `API server:\n${lines.join('\n')}` }
        }));
        toast('info', `API server ${status.running ? `running on :${status.port}` : 'stopped'}`);
        return;
      }

      if (arg === 'stop') {
        status = await window.api.apiServer.stop();
        clearDraft();
        toast('success', 'API server stopped.');
        return;
      }

      // Start (or restart on a new port).
      let port: number | undefined;
      const portMatch = arg.match(/^\d+$/);
      if (portMatch) port = parseInt(arg, 10);

      if (status.running && !port) {
        // No port given + already running → toggle to stop.
        status = await window.api.apiServer.stop();
        clearDraft();
        toast('success', 'API server stopped.');
        return;
      }

      status = await window.api.apiServer.start(port);
      clearDraft();
      if (status.token) {
        window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', {
          detail: {
            text:
              `API server on http://127.0.0.1:${status.port}\n` +
              `Every request needs a bearer token${status.tokenPath ? ` (also in ${status.tokenPath})` : ''}:\n\n` +
              `  curl -H "Authorization: Bearer ${status.token}" http://127.0.0.1:${status.port}/v1/workspace`,
          },
        }));
      }
      toast('success', `API server listening on http://127.0.0.1:${status.port}`);
    } catch (err) {
      toast('error', unwrapIpcError(err));
    }
  }
};


// /auto-commit — generate a Conventional Commit message and commit locally
// in one shot. Never pushes. Pre-commit hooks still run; user is expected
// to have a clean working tree for unrelated paths or accept the staging.
const autoCommitCommand: SlashCommand = {
  id: 'auto-commit',
  label: '/auto-commit',
  description: 'Generate a commit message and commit locally (does not push)',
  visible: true,
  aliases: ['commit-now', 'ac'],
  async handler({ clearDraft }) {
    let message: string;
    try {
      message = await window.api.git.generateCommitMessage();
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    if (!message.trim()) {
      toast('error', 'Generated commit message was empty.');
      return;
    }
    let result;
    try {
      result = await window.api.git.commit({ message, addAll: true });
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    clearDraft();
    const short = result.hash ? result.hash.slice(0, 7) : '(no hash)';
    toast('success', `Committed ${short} on ${result.branch}: ${message.split('\n')[0]}`);
  }
};

// /init-agents — scaffold an AGENTS.md at the workspace root from project DNA
// + package.json scripts. Refuses to clobber an existing file.
const initAgentsCommand: SlashCommand = {
  id: 'init-agents',
  label: '/init-agents',
  description: 'Generate an AGENTS.md at the workspace root from project DNA',
  visible: true,
  aliases: ['agents-md', 'init'],
  async handler({ clearDraft }) {
    const root = useChat.getState().workspaceRoot;
    if (!root) {
      toast('error', 'No active workspace');
      return;
    }

    let dna;
    try {
      dna = await window.api.dna.get();
    } catch {
      dna = null;
    }

    // Read package.json scripts via terminal cat — workspace API has no direct read.
    let pkgScripts = '';
    try {
      const r = await window.api.terminal.run('node -p "JSON.stringify(require(\'./package.json\').scripts || {}, null, 2)"', root);
      if (r.code === 0) pkgScripts = (r.output || '').trim();
    } catch {
      // non-fatal
    }

    const sections: string[] = [
      '# AGENTS.md',
      '',
      '_Generated by Vellum Code. Edit freely — this file is read by every coding agent that supports the AGENTS.md cascade._',
      '',
      '## Project',
      '',
      `- root: \`${root}\``,
    ];

    if (dna) {
      sections.push(
        '',
        '## Conventions',
        '',
        `- file naming: ${dna.naming.files}`,
        `- component naming: ${dna.naming.components}`,
        `- variable naming: ${dna.naming.variables}`,
        `- indent: ${dna.style.indent}`,
        '',
        '## Tests',
        '',
        `- framework: ${dna.tests.framework}`,
        `- location: ${dna.tests.location}`,
        `- pattern: \`${dna.tests.pattern}\``,
      );
    } else {
      sections.push(
        '',
        '## Conventions',
        '',
        '_(Run `/dna-run` to populate this section automatically.)_',
      );
    }

    if (pkgScripts && pkgScripts !== '{}') {
      sections.push(
        '',
        '## npm scripts',
        '',
        '```json',
        pkgScripts,
        '```',
      );
    }

    sections.push(
      '',
      '## Notes for agents',
      '',
      '- Prefer existing patterns; do not introduce new abstractions without an explicit need.',
      '- Validate at system boundaries; trust internal modules.',
      '- Run typecheck + tests before committing.',
      '',
    );

    const content = sections.join('\n');

    try {
      await window.api.workspace.fs.createFile('AGENTS.md');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/EEXIST/i.test(msg) || /already exists/i.test(msg)) {
        toast('error', 'AGENTS.md already exists — refusing to clobber.');
        return;
      }
      toast('error', msg);
      return;
    }

    try {
      await window.api.editor.saveFile('AGENTS.md', content);
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }

    clearDraft();
    toast('success', `Created AGENTS.md (${content.length} chars)`);
  }
};

// /jump <id-prefix> — switch to a saved chat by id-prefix or title-substring
// match. Pairs with /find (which dumps results into the input); /jump goes
// straight to the chat instead of inserting a markdown list.
const jumpCommand: SlashCommand = {
  id: 'jump',
  label: '/jump',
  description: 'Switch to a chat by id prefix or title substring (usage: /jump <q>)',
  args: [{ name: 'query', description: 'Chat id prefix or title fragment', required: true }],
  visible: true,
  aliases: ['goto'],
  async handler({ rawArgs, clearDraft }) {
    const q = rawArgs.trim();
    if (!q) {
      toast('error', 'Usage: /jump <id-prefix or title fragment>');
      return;
    }
    const lq = q.toLowerCase();
    const sessions = useChatSessions.getState().sessions;
    // Prefer id-prefix matches first, then title-substring.
    const idMatch = sessions.find((s) => s.id.toLowerCase().startsWith(lq));
    const titleMatch = !idMatch
      ? sessions.find((s) => s.title.toLowerCase().includes(lq))
      : null;
    const target = idMatch ?? titleMatch;
    if (!target) {
      toast('error', `No chat matches "${q}"`);
      return;
    }
    try {
      // Use openSession so the renderer reloads turns from the picked
      // chat. The bare chatSessions.switch path left the sidebar pointed
      // at the previous chat and the timeline frozen on its turns.
      const setActive = useChatSessions.getState().setActiveChatId;
      const loadTurns = useChat.getState().loadTurns;
      await openSession(target.id, loadTurns, setActive);
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    clearDraft();
    toast('success', `Switched to "${target.title}"`);
  }
};

// /find <query> — FTS5 search across all stored chats; drops top hits into the input
// as a markdown list. <mark> wrappers from the snippet are flattened to plain text.
const findCommand: SlashCommand = {
  id: 'find',
  label: '/find',
  description: 'Full-text search across every saved chat (usage: /find <query>)',
  args: [{ name: 'query', description: 'Search query', required: true }],
  visible: true,
  aliases: ['search', 'search-chats', 'q'],
  async handler({ rawArgs, clearDraft }) {
    const query = rawArgs.trim();
    // Bare /find (no query) → open the cross-session search overlay so the
    // user can type interactively. Hands the input box focus immediately.
    if (query.length === 0) {
      clearDraft();
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'F', ctrlKey: true, shiftKey: true, bubbles: true })
      );
      return;
    }
    if (query.length < 2) {
      toast('error', 'Usage: /find <query> (≥ 2 characters) or bare /find to open the search overlay.');
      return;
    }
    let hits;
    try {
      hits = await window.api.chatSessions.search(query, 20);
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    if (!hits || hits.length === 0) {
      toast('info', `No matches for "${query}"`);
      return;
    }
    // Resolve chat titles in one pass via the in-memory store cache.
    const sessions = useChatSessions.getState().sessions;
    const titleFor = (chatId: string): string =>
      sessions.find((s) => s.id === chatId)?.title ?? chatId.slice(0, 8);
    const stripMark = (s: string): string => s.replace(/<\/?mark>/g, '');
    const bullets = hits
      .map((h) => `- **${titleFor(h.chatId)}** \`${h.chatId.slice(0, 8)}\` — ${stripMark(h.snippet).trim()}`)
      .join('\n');
    const text = `Chat search results for \`${query}\` (${hits.length}):\n\n${bullets}\n\n_Use \`/jump <id-prefix>\` to switch to one._`;
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
    toast('success', `Found ${hits.length} match${hits.length === 1 ? '' : 'es'}`);
  }
};

// /diff-file <path> — git diff scoped to a single file. Targeted variant
// of /diff for when the user knows which file they want to review.
const gitDiffFileCommand: SlashCommand = {
  id: 'diff-file',
  label: '/diff-file',
  description: 'Show git diff for a single file (usage: /diff-file <path>)',
  args: [{ name: 'path', description: 'Workspace-relative path', required: true }],
  visible: true,
  aliases: ['file-diff'],
  async handler({ rawArgs, clearDraft }) {
    const root = useChat.getState().workspaceRoot;
    if (!root) {
      toast('error', 'No active workspace');
      return;
    }
    const p = rawArgs.trim();
    if (!p) {
      toast('error', 'Usage: /diff-file <path>');
      return;
    }
    if (!/^[A-Za-z0-9._/\\-]+$/.test(p)) {
      toast('error', `Unsafe path: "${p}"`);
      return;
    }
    let result;
    try {
      result = await window.api.terminal.run(`git diff --no-color HEAD -- "${p}"`, root);
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    const output = (result.output || '').trim();
    if (!output) {
      toast('info', `No changes for ${p}.`);
      return;
    }
    const MAX = 16 * 1024;
    const body = output.length > MAX
      ? `${output.slice(0, MAX)}\n... (truncated; ${output.length - MAX} more chars)`
      : output;
    const text = `Diff for \`${p}\`:\n\`\`\`diff\n${body}\n\`\`\``;
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
    toast('info', `Loaded diff for ${p}.`);
  }
};

// /diff — drops the current working-tree diff into chat input (staged + unstaged).
const gitDiffCommand: SlashCommand = {
  id: 'diff',
  label: '/diff',
  description: 'Drop the current git diff summary into your prompt (use /diff --full for hunks)',
  args: [{ name: 'flag', description: '--full to include hunks (default: --stat)', required: false }],
  visible: true,
  aliases: ['git-diff'],
  async handler({ rawArgs, clearDraft }) {
    const root = useChat.getState().workspaceRoot;
    if (!root) {
      toast('error', 'No active workspace');
      return;
    }
    // Default: --stat (concise file × change-count summary, fits comfortably
    // in a prompt). `--full` swaps to -U3 unified hunks for when the user
    // actually wants the agent to see what changed.
    const full = /\b--full\b/i.test(rawArgs);
    const flags = full ? '-U3' : '--stat';
    let staged, unstaged;
    try {
      [staged, unstaged] = await Promise.all([
        window.api.terminal.run(`git diff --cached --no-color ${flags}`, root),
        window.api.terminal.run(`git diff --no-color ${flags}`, root)
      ]);
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    const stagedOut = (staged.output || '').trim();
    const unstagedOut = (unstaged.output || '').trim();
    if (!stagedOut && !unstagedOut) {
      toast('info', 'Working tree is clean.');
      return;
    }
    // Full hunks need a roomier cap; stat output is small. Truncation message
    // includes the byte size so the user can decide whether to /diff --full
    // anyway (or pipe to /diff-file <path> for a single file).
    const MAX = full ? 32 * 1024 : 16 * 1024;
    const cap = (s: string): string =>
      s.length > MAX ? `${s.slice(0, MAX)}\n... (truncated; ${s.length - MAX} more chars)` : s;
    const blocks: string[] = [];
    if (stagedOut) blocks.push(`### Staged${full ? '' : ' (stat)'}\n\`\`\`diff\n${cap(stagedOut)}\n\`\`\``);
    if (unstagedOut) blocks.push(`### Unstaged${full ? '' : ' (stat)'}\n\`\`\`diff\n${cap(unstagedOut)}\n\`\`\``);
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text: blocks.join('\n\n') } }));
    toast('info', full ? 'Loaded full git diff.' : 'Loaded git diff summary (use /diff --full for hunks).');
  }
};

// /test-name <pattern> — run vitest scoped to test names matching the
// pattern. Lighter than full /test when iterating on a single case.
const testNameCommand: SlashCommand = {
  id: 'test-name',
  label: '/test-name',
  description: 'Run vitest tests whose name matches a pattern (usage: /test-name <p>)',
  args: [{ name: 'pattern', description: 'Vitest -t pattern', required: true }],
  visible: true,
  aliases: ['t', 'test-only'],
  async handler({ rawArgs, clearDraft }) {
    const root = useChat.getState().workspaceRoot;
    if (!root) {
      toast('error', 'No active workspace');
      return;
    }
    const pat = rawArgs.trim();
    if (!pat) {
      toast('error', 'Usage: /test-name <pattern>');
      return;
    }
    // Conservative escape for the shell — quote with double-quotes,
    // strip $ ` " \ to neutralise nested expansion.
    const safe = pat.replace(/[$`"\\]/g, '');
    if (!safe) {
      toast('error', 'Pattern reduced to empty after sanitising.');
      return;
    }
    toast('info', `Running vitest -t "${safe}"…`);
    let result;
    try {
      result = await window.api.terminal.run(
        `npx vitest run -t "${safe}" --reporter=verbose`,
        root
      );
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    const output = (result.output || '').trim() || '(no output)';
    const MAX = 8 * 1024;
    const body = output.length > MAX
      ? `${output.slice(0, MAX)}\n... (truncated; ${output.length - MAX} more chars)`
      : output;
    const status = result.code === 0 ? 'passed (exit 0)' : `failed (exit ${result.code ?? '?'})`;
    const text = `\`vitest -t "${safe}"\` — ${status}\n\`\`\`\n${body}\n\`\`\``;
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
    toast(result.code === 0 ? 'success' : 'info', `Tests ${status}`);
  }
};

// /test — run `npm test` (or the workspace test script) and drop the trimmed output.
const testCommand: SlashCommand = {
  id: 'test',
  label: '/test',
  description: 'Run `npm test` in the workspace; drop output into your prompt',
  visible: true,
  aliases: ['npm-test', 'tests'],
  async handler({ clearDraft }) {
    const root = useChat.getState().workspaceRoot;
    if (!root) {
      toast('error', 'No active workspace');
      return;
    }
    toast('info', 'Running npm test…');
    let result;
    try {
      result = await window.api.terminal.run('npm test --silent', root);
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    const output = (result.output || '').trim() || '(no output)';
    const MAX = 8 * 1024;
    const body = output.length > MAX
      ? `${output.slice(0, MAX)}\n... (truncated; ${output.length - MAX} more chars)`
      : output;
    const status = result.code === 0 ? 'passed (exit 0)' : `failed (exit ${result.code ?? '?'})`;
    const text = `\`npm test\` — ${status}\n\`\`\`\n${body}\n\`\`\``;
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
    toast(result.code === 0 ? 'success' : 'info', `Tests ${status}`);
  }
};

// /branches-merged — list local branches already merged into main/master,
// safe candidates for cleanup. Doesn't delete anything; just reports.
const branchesMergedCommand: SlashCommand = {
  id: 'branches-merged',
  label: '/branches-merged',
  description: 'List local branches already merged into main (cleanup candidates)',
  visible: true,
  aliases: ['merged-branches'],
  async handler({ clearDraft }) {
    const root = useChat.getState().workspaceRoot;
    if (!root) {
      toast('error', 'No active workspace');
      return;
    }
    // Try `main` first, fall back to `master`. Pipe through awk-equiv
    // splitting in pure shell to keep this cross-platform: just take
    // git's output and filter in JS.
    let result;
    try {
      result = await window.api.terminal.run('git branch --merged main --no-color', root);
      if (result.code !== 0) {
        result = await window.api.terminal.run('git branch --merged master --no-color', root);
      }
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    const output = (result.output || '').trim();
    if (!output) {
      toast('info', 'No merged branches (or not a git repo).');
      return;
    }
    const candidates = output
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('*'))
      .filter((line) => line !== 'main' && line !== 'master');
    if (candidates.length === 0) {
      toast('info', 'No merged branches eligible for cleanup.');
      return;
    }
    const lines = [
      `Local branches already merged (${candidates.length}) — safe to delete:`,
      '',
      ...candidates.map((b) => `- \`${b}\``),
      '',
      `_Delete one with: git branch -d <name>_`,
    ];
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text: lines.join('\n') } }));
    toast('info', `Listed ${candidates.length} merged branch(es).`);
  }
};

// /branches — list local + remote git branches as a markdown bullet list.
const branchesCommand: SlashCommand = {
  id: 'branches',
  label: '/branches',
  description: 'List local + remote git branches in your prompt',
  visible: true,
  aliases: ['branch', 'br'],
  async handler({ clearDraft }) {
    const root = useChat.getState().workspaceRoot;
    if (!root) {
      toast('error', 'No active workspace');
      return;
    }
    let result;
    try {
      result = await window.api.terminal.run(
        'git branch --all --no-color --sort=-committerdate',
        root
      );
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    const output = (result.output || '').trim();
    if (!output || result.code !== 0) {
      toast('info', 'git branch produced no output (is this a git repo?)');
      return;
    }
    const text = `Git branches (newest commit first):\n\`\`\`\n${output}\n\`\`\``;
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
    toast('info', 'Loaded branches.');
  }
};

// /changelog [from-ref] — format git log between from-ref..HEAD as a
// grouped markdown changelog (feat / fix / chore / refactor / docs /
// test / other). Default from-ref is the previous tag, falling back to
// HEAD~20 when no tags exist.
const changelogCommand: SlashCommand = {
  id: 'changelog',
  label: '/changelog',
  description: 'Generate a markdown changelog from git log (default: since last tag)',
  args: [{ name: 'from-ref', description: 'Optional ref/tag/sha to diff from', required: false }],
  visible: true,
  aliases: ['since'],
  async handler({ rawArgs, clearDraft }) {
    const root = useChat.getState().workspaceRoot;
    if (!root) {
      toast('error', 'No active workspace');
      return;
    }

    let fromRef = rawArgs.trim();
    if (!fromRef) {
      try {
        const r = await window.api.terminal.run('git describe --tags --abbrev=0', root);
        if (r.code === 0) fromRef = (r.output || '').trim();
      } catch {
        // fall through
      }
      if (!fromRef) fromRef = 'HEAD~20';
    }

    const safe = /^[a-zA-Z0-9._/-]+$/.test(fromRef);
    if (!safe) {
      toast('error', `Unsafe ref: "${fromRef}"`);
      return;
    }

    let result;
    try {
      result = await window.api.terminal.run(
        `git log --no-color --pretty=format:%h%x09%s ${fromRef}..HEAD`,
        root
      );
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    const output = (result.output || '').trim();
    if (!output || result.code !== 0) {
      toast('info', `No commits since ${fromRef} (or invalid ref).`);
      return;
    }

    const buckets: Record<string, string[]> = {
      feat: [], fix: [], chore: [], refactor: [], docs: [], test: [], perf: [], style: [], other: [],
    };
    for (const line of output.split('\n')) {
      const tab = line.indexOf('\t');
      if (tab < 0) continue;
      const sha = line.slice(0, tab);
      const msg = line.slice(tab + 1);
      const m = msg.match(/^(feat|fix|chore|refactor|docs|test|perf|style)(\([^)]+\))?:\s*(.+)/i);
      if (m) {
        const kind = (m[1] ?? '').toLowerCase();
        const scope = m[2] ?? '';
        const body = m[3] ?? '';
        (buckets[kind] ?? buckets.other!).push(`- \`${sha}\` ${scope ? `${scope.slice(1, -1)}: ` : ''}${body}`);
      } else {
        buckets.other!.push(`- \`${sha}\` ${msg}`);
      }
    }

    const order = ['feat', 'fix', 'refactor', 'perf', 'docs', 'test', 'style', 'chore', 'other'] as const;
    const sections: string[] = [`# Changelog`, ``, `_${fromRef}..HEAD_`, ``];
    for (const kind of order) {
      const items = buckets[kind] ?? [];
      if (items.length === 0) continue;
      sections.push(`## ${kind[0]!.toUpperCase() + kind.slice(1)}`, '', ...items, '');
    }

    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text: sections.join('\n') } }));
    toast('info', `Generated changelog since ${fromRef}.`);
  }
};

// /touched <since> — list every file touched in commits since the given
// time window. `since` is forwarded to `git log --since`; default "2 days
// ago". Useful for "what did we change this sprint?" reviews.
const touchedCommand: SlashCommand = {
  id: 'touched',
  label: '/touched',
  description: 'List files touched in recent commits (usage: /touched [since])',
  args: [{ name: 'since', description: 'git --since window, e.g. "2 days ago"', required: false }],
  visible: true,
  aliases: ['files-changed'],
  async handler({ rawArgs, clearDraft }) {
    const root = useChat.getState().workspaceRoot;
    if (!root) {
      toast('error', 'No active workspace');
      return;
    }
    const since = rawArgs.trim() || '2 days ago';
    // Conservative subset on the since string — letters, digits, spaces,
    // hyphens, periods. Rejects backticks / shell metachars.
    if (!/^[A-Za-z0-9 ._-]+$/.test(since)) {
      toast('error', `Unsafe --since value: "${since}"`);
      return;
    }
    let result;
    try {
      result = await window.api.terminal.run(
        `git log --name-only --no-color --pretty=format: --since="${since}"`,
        root
      );
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    const output = (result.output || '').trim();
    if (!output || result.code !== 0) {
      toast('info', `No commits since "${since}".`);
      return;
    }
    const unique = [...new Set(output.split('\n').map((s) => s.trim()).filter(Boolean))].sort();
    const lines = [`Files touched since "${since}" (${unique.length}):`, '', ...unique.map((p) => `- \`${p}\``)];
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text: lines.join('\n') } }));
    toast('info', `Listed ${unique.length} files.`);
  }
};

// /git-log — recent commits via terminal.run, dropped as a markdown list.
const gitLogCommand: SlashCommand = {
  id: 'git-log',
  label: '/git-log',
  description: 'Drop the last 20 git commits into your prompt',
  visible: true,
  async handler({ clearDraft }) {
    const root = useChat.getState().workspaceRoot;
    if (!root) {
      toast('error', 'No active workspace');
      return;
    }
    let result;
    try {
      result = await window.api.terminal.run(
        'git log --oneline --decorate -20 --no-color',
        root
      );
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    const output = (result.output || '').trim();
    if (!output || result.code !== 0) {
      toast('info', 'git log produced no output (is this a git repo?)');
      return;
    }
    const text = `Last 20 commits:\n\`\`\`\n${output}\n\`\`\``;
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
    toast('info', 'Loaded recent commits.');
  }
};

// /lint — run `npx eslint .` in the workspace, drop the trimmed result
// into the chat input as a fenced block for the agent to triage.
const lintCommand: SlashCommand = {
  id: 'lint',
  label: '/lint',
  description: 'Run `npx eslint .` in the workspace; drop output into your prompt',
  visible: true,
  aliases: ['eslint'],
  async handler({ clearDraft }) {
    const root = useChat.getState().workspaceRoot;
    if (!root) {
      toast('error', 'No active workspace');
      return;
    }
    toast('info', 'Running eslint…');
    let result;
    try {
      result = await window.api.terminal.run('npx eslint . --max-warnings 200', root);
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    const output = (result.output || '').trim() || '(no output)';
    const MAX = 8 * 1024;
    const body = output.length > MAX
      ? `${output.slice(0, MAX)}\n... (truncated; ${output.length - MAX} more chars)`
      : output;
    const status = result.code === 0 ? 'clean (exit 0)' : `failed (exit ${result.code ?? '?'})`;
    const text = `\`npx eslint .\` — ${status}\n\`\`\`\n${body}\n\`\`\``;
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
    toast(result.code === 0 ? 'success' : 'info', `Lint ${status}`);
  }
};

// /types — run `npx tsc --noEmit` and drop type errors into the input.
const typesCommand: SlashCommand = {
  id: 'types',
  label: '/types',
  description: 'Run `npx tsc --noEmit` in the workspace; drop output into your prompt',
  visible: true,
  aliases: ['tsc', 'typecheck'],
  async handler({ clearDraft }) {
    const root = useChat.getState().workspaceRoot;
    if (!root) {
      toast('error', 'No active workspace');
      return;
    }
    toast('info', 'Running tsc…');
    let result;
    try {
      result = await window.api.terminal.run('npx tsc --noEmit --pretty false', root);
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    const output = (result.output || '').trim() || '(no output)';
    const MAX = 8 * 1024;
    const body = output.length > MAX
      ? `${output.slice(0, MAX)}\n... (truncated; ${output.length - MAX} more chars)`
      : output;
    const status = result.code === 0 ? 'clean (exit 0)' : `failed (exit ${result.code ?? '?'})`;
    const text = `\`npx tsc --noEmit\` — ${status}\n\`\`\`\n${body}\n\`\`\``;
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
    toast(result.code === 0 ? 'success' : 'info', `Typecheck ${status}`);
  }
};

// /dna-run — kick off a fresh DNA scan (broadcast lands via onChanged).
const dnaRunCommand: SlashCommand = {
  id: 'dna-run',
  label: '/dna-run',
  description: 'Re-scan project DNA in the background',
  visible: true,
  async handler({ clearDraft }) {
    clearDraft();
    try {
      await window.api.dna.run();
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    toast('info', 'DNA scan kicked off — broadcast will land when done.');
  }
};

// /dna — drop a compact project DNA fingerprint into chat input.
const dnaCommand: SlashCommand = {
  id: 'dna',
  label: '/dna',
  description: 'Show the project DNA fingerprint (naming, tests, style)',
  visible: true,
  async handler({ clearDraft }) {
    let dna;
    try {
      dna = await window.api.dna.get();
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    if (!dna) {
      toast('info', 'No DNA scan yet — open the DNA settings tab to run one');
      return;
    }
    const text = [
      `# Project DNA`,
      ``,
      `_Scanned ${new Date(dna.scannedAt).toLocaleString()}_`,
      ``,
      `## Naming`,
      `- **Files**: ${dna.naming.files}`,
      `- **Components**: ${dna.naming.components}`,
      `- **Variables**: ${dna.naming.variables}`,
      ``,
      `## Tests`,
      `- **Framework**: ${dna.tests.framework}`,
      `- **Location**: ${dna.tests.location}`,
      `- **Pattern**: \`${dna.tests.pattern}\``,
      ``,
      `## Style`,
      `- **Indent**: ${dna.style.indent}`
    ].join('\n');
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
    toast('info', 'DNA fingerprint loaded.');
  }
};

// /audit-clear — wipe the entire LLM audit log. Two-tap confirm pattern
// (same as /clear) since this is destructive.
let _lastAuditClearArmedAt = 0;

const auditClearCommand: SlashCommand = {
  id: 'audit-clear',
  label: '/audit-clear',
  description: 'Wipe the LLM audit log (type twice within 4s to confirm)',
  visible: true,
  aliases: ['clear-audit'],
  async handler({ clearDraft }) {
    const now = Date.now();
    if (now - _lastAuditClearArmedAt > 4_000) {
      _lastAuditClearArmedAt = now;
      toast('info', 'Press /audit-clear again within 4s to wipe the log.');
      return;
    }
    _lastAuditClearArmedAt = 0;
    try {
      await window.api.llmAudit.clear();
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    clearDraft();
    toast('success', 'LLM audit log cleared.');
  }
};

// /audit-export — copy the LLM audit log as JSON to clipboard.
const auditExportCommand: SlashCommand = {
  id: 'audit-export',
  label: '/audit-export',
  description: 'Copy the full LLM audit log as JSON to clipboard',
  visible: true,
  async handler({ clearDraft }) {
    let json: string;
    try {
      json = await window.api.llmAudit.exportJson();
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    if (!json || json.trim() === '' || json.trim() === '[]') {
      toast('info', 'Audit log is empty');
      return;
    }
    try {
      await navigator.clipboard.writeText(json);
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    clearDraft();
    const kb = Math.max(1, Math.ceil(json.length / 1024));
    toast('success', `Copied audit log (${kb}KB)`);
  }
};

// /pr — list open PRs (no arg) or drop a single PR's summary into the chat input.
const prCommand: SlashCommand = {
  id: 'pr',
  label: '/pr',
  description: 'List open PRs (no arg) or load a single PR by number',
  args: [{ name: 'number', description: 'PR number', required: false }],
  visible: true,
  async handler({ rawArgs, clearDraft }) {
    let available: boolean;
    try {
      available = await window.api.pr.available();
    } catch {
      available = false;
    }
    if (!available) {
      toast('error', 'GitHub CLI (gh) not detected on this machine');
      return;
    }

    const arg = rawArgs.trim();

    // No arg → list recent open PRs.
    if (!arg) {
      let prs: { number: number; title: string; author: string; isDraft: boolean; url: string; state: string }[];
      try {
        prs = await window.api.pr.list({ state: 'open', limit: 20 });
      } catch (err) {
        toast('error', unwrapIpcError(err));
        return;
      }
      if (prs.length === 0) {
        toast('info', 'No open PRs in this repository');
        return;
      }
      const bullets = prs
        .map((p) => {
          const draft = p.isDraft ? ' *(draft)*' : '';
          return `- **#${p.number}** ${p.title}${draft} — @${p.author}`;
        })
        .join('\n');
      const text = `Open PRs:\n\n${bullets}\n\n(Use \`/pr <number>\` to load full details.)`;
      clearDraft();
      window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
      toast('info', `Listed ${prs.length} open PR${prs.length === 1 ? '' : 's'}`);
      return;
    }

    // With arg → fetch a single PR's full body + commits + files.
    const num = Number.parseInt(arg, 10);
    if (!Number.isFinite(num) || num <= 0) {
      toast('error', `Invalid PR number: "${arg}"`);
      return;
    }
    let pr: import('@shared/types').GhPR;
    try {
      pr = await window.api.pr.view(num);
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    const files = pr.files
      ? pr.files
          .slice(0, 20)
          .map((f) => `- \`${f.path}\` (+${f.additions} / -${f.deletions})`)
          .join('\n')
      : '';
    const commitLines = pr.commits
      ? pr.commits
          .slice(0, 8)
          .map((c) => `- \`${c.shortSha}\` ${c.message.split('\n')[0]}`)
          .join('\n')
      : '';
    const body = pr.body ? pr.body.slice(0, 2000) : '_(no description)_';
    const text = [
      `# PR #${pr.number} — ${pr.title}`,
      ``,
      `**Author:** @${pr.author} · **${pr.headRef}** → **${pr.baseRef}** · ${pr.state}${pr.isDraft ? ' (draft)' : ''}`,
      ``,
      `## Description`,
      body,
      commitLines ? `\n## Commits\n${commitLines}` : '',
      files ? `\n## Files changed\n${files}` : '',
      ``,
      `_Web: ${pr.url}_`
    ]
      .filter(Boolean)
      .join('\n');
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
    toast('info', `Loaded PR #${pr.number}`);
  }
};

// /clear-archived — bulk-delete every archived session in the current workspace.
const clearArchivedCommand: SlashCommand = {
  id: 'clear-archived',
  label: '/clear-archived',
  description: 'Permanently delete every archived chat session in this workspace',
  visible: true,
  async handler({ clearDraft }) {
    clearDraft();
    const activeProjectId = (() => {
      try {
        const projects = useProjects.getState();
        const project = projects.projects.find((p) => p.id === projects.activeProjectId);
        return project?.workspaceId ?? null;
      } catch {
        return null;
      }
    })();

    let sessions: ChatSession[];
    try {
      sessions = await window.api.chatSessions.list(activeProjectId);
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }

    const archived = sessions.filter((s) => s.archived);
    if (archived.length === 0) {
      toast('info', 'No archived sessions to clear');
      return;
    }

    const results = await Promise.allSettled(
      archived.map((s) => window.api.chatSessions.delete(s.id))
    );
    const deleted = results.filter((r) => r.status === 'fulfilled').length;
    const failed = results.length - deleted;
    if (failed === 0) {
      toast('success', `Deleted ${deleted} archived session${deleted === 1 ? '' : 's'}`);
    } else {
      toast('error', `Deleted ${deleted}, ${failed} failed`);
    }
  }
};

// /forget <id> — delete a single memory entry by id.
const forgetCommand: SlashCommand = {
  id: 'forget',
  label: '/forget',
  description: 'Delete a memory entry by id (usage: /forget <id>)',
  args: [{ name: 'id', description: 'Memory entry id', required: true }],
  visible: true,
  async handler({ rawArgs, clearDraft }) {
    const id = rawArgs.trim();
    if (!id) {
      toast('error', 'Usage: /forget <memory-id>');
      return;
    }
    clearDraft();
    try {
      await window.api.memory.delete(id);
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    toast('success', `Forgot memory "${id}"`);
  }
};

// /export-json — copy the current chat as a JSON blob to clipboard.
const exportJsonCommand: SlashCommand = {
  id: 'export-json',
  label: '/export-json',
  description: 'Copy this conversation as JSON to clipboard (for scripts)',
  visible: true,
  async handler({ clearDraft }) {
    const { turns, toolCalls, provider, model, mode } = useChat.getState();
    if (turns.length === 0) {
      toast('info', 'Empty conversation — nothing to export');
      return;
    }
    const payload = {
      exportedAt: new Date().toISOString(),
      provider,
      model,
      mode,
      turns,
      toolCalls
    };
    const json = JSON.stringify(payload, null, 2);
    try {
      await navigator.clipboard.writeText(json);
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    clearDraft();
    const kb = Math.max(1, Math.ceil(json.length / 1024));
    toast('success', `Copied ${turns.length} turn${turns.length === 1 ? '' : 's'} as JSON (${kb}KB)`);
  }
};

// /snippets-list — list every editor snippet (user + workspace scope) as
// a markdown table. Useful audit when triaging "why isn't my snippet
// firing?" or for sharing the registered set.
const snippetsListCommand: SlashCommand = {
  id: 'snippets-list',
  label: '/snippets-list',
  description: 'List every registered Monaco snippet (user + workspace)',
  visible: true,
  aliases: ['snippets'],
  async handler({ clearDraft }) {
    let entries;
    try {
      entries = await window.api.snippets.list();
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    if (!entries || entries.length === 0) {
      toast('info', 'No snippets registered.');
      return;
    }
    const sorted = [...entries].sort((a, b) => a.prefix.localeCompare(b.prefix));
    const lines = [
      `Snippets (${sorted.length}):`,
      '',
      ...sorted.map((s) =>
        `- \`${s.prefix}\` — ${s.description || '(no description)'} *(${s.source}${s.scope ? `, scope: ${s.scope.join(',')}` : ''})*`
      ),
    ];
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text: lines.join('\n') } }));
    toast('info', `Listed ${sorted.length} snippet${sorted.length === 1 ? '' : 's'}.`);
  }
};

// /skills — drops a markdown list of every loaded skill into the chat input.
const skillsCommand: SlashCommand = {
  id: 'skills',
  label: '/skills',
  description: 'List loaded skills (user + workspace + built-in)',
  visible: true,
  async handler({ clearDraft }) {
    let summaries: { id: string; description?: string; scope?: string }[];
    try {
      summaries = (await window.api.skills.list().catch(() => [])) as typeof summaries;
    } catch (err) {
      toast('error', unwrapIpcError(err));
      return;
    }
    if (!summaries || summaries.length === 0) {
      toast('info', 'No skills loaded');
      return;
    }
    const sorted = [...summaries].sort((a, b) => a.id.localeCompare(b.id));
    const bullets = sorted
      .map((s) => {
        const scope = s.scope ? ` *(${s.scope})*` : '';
        const desc = s.description ? ` — ${s.description}` : '';
        return `- \`/${s.id}\`${scope}${desc}`;
      })
      .join('\n');
    const text = `Loaded skills (${sorted.length}):\n\n${bullets}\n\n(Type a skill slug to invoke it.)`;
    clearDraft();
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
    toast('info', `Listed ${sorted.length} skill${sorted.length === 1 ? '' : 's'}`);
  }
};

/* /clean-archived — delete chat sessions that have been archived for more
 * than `days` days (default 30). Useful for purging accumulated context
 * dumps after a sprint. Defaults to the renderer-known session list, so
 * it operates on whatever the user can see in the Archived sidebar group. */
const cleanArchivedCommand: SlashCommand = {
  id: 'clean-archived',
  label: '/clean-archived',
  description: 'Delete chats archived more than N days ago (default 30)',
  args: [{ name: 'days', description: 'Age threshold in days (default 30)' }],
  visible: true,
  async handler({ rawArgs, clearDraft }) {
    const days = Math.max(1, parseInt(rawArgs.trim(), 10) || 30);
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    const all = useChatSessions.getState().sessions;
    const stale = all.filter((s) => s.archived && s.updated < cutoff);
    if (stale.length === 0) {
      toast('info', `No archived chats older than ${days}d.`);
      return;
    }
    const { confirm: confirmDialog } = await import('@/components/ConfirmDialog');
    const ok = await confirmDialog({
      title: `Delete ${stale.length} archived chat${stale.length === 1 ? '' : 's'}?`,
      body: `Chats archived more than ${days} days ago will be wiped from local storage. This cannot be undone.`,
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    clearDraft();
    let deleted = 0;
    for (const sess of stale) {
      try {
        await window.api.chatSessions.delete(sess.id);
        deleted++;
      } catch { /* skip individual failures */ }
    }
    toast('success', `Deleted ${deleted} archived chat${deleted === 1 ? '' : 's'}.`);
  }
};

const previewCommand: SlashCommand = {
  id: 'preview',
  label: '/preview',
  description: 'Open the live preview — a URL or an HTML file',
  args: [{ name: 'target', description: 'URL (localhost:3000) or file (index.html) — optional' }],
  visible: true,
  aliases: ['serve', 'view'],
  handler({ rawArgs, clearDraft }) {
    clearDraft();
    const raw = rawArgs.trim();
    if (raw) {
      if (looksLikeHtmlPath(raw)) {
        const root = useChat.getState().workspaceRoot;
        usePreview.getState().addFileSource(toFileUrl(raw, root), basename(raw));
      } else {
        const url = /^[a-z]+:\/\//i.test(raw) ? raw : `http://${raw}`;
        usePreview.getState().addManual(url);
      }
    }
    const layout = useLayout.getState();
    layout.setRailTab('preview');
    layout.setRailOpen(true);
    window.dispatchEvent(new CustomEvent('vlm:preview-ensure-width'));
  },
};

/**
 * /brain — the project brain, from anywhere.
 *
 * The welcome screen carries a line for it, and the welcome screen is only on
 * screen before the first message: a reader already deep in a conversation —
 * which is where the brain is worth the most — had no way to reach it (user
 * report 2026-09-15, with a screenshot of a chat and the question "where is
 * the button"). A slash is the surface this app already has eighty-five of,
 * and it costs no chrome.
 */
/**
 * Marginalia is the product name; `brain` stays as an alias because it is what
 * the internals are called and what anyone who used the feature before the
 * naming typed (user call 2026-09-15).
 */
const marginaliaCommand: SlashCommand = {
  id: 'marginalia',
  label: '/marginalia',
  description: 'Marginalia — status, build, or refresh the notes on this repository',
  args: [{ name: 'action', description: 'status (default) · build · refresh' }],
  visible: true,
  aliases: ['brain', 'map'],
  async handler({ rawArgs, clearDraft }) {
    clearDraft();
    if (!useChat.getState().workspaceRoot) {
      toast('error', 'Open a repository first — Marginalia is written from one.');
      return;
    }
    const action = rawArgs.trim().toLowerCase() || 'status';
    try {
      if (action === 'build') {
        const estimate = await window.api.brain.estimate();
        toast('info', `Writing Marginalia — reading ${estimate.targets.length} files${estimate.model ? ` with ${estimate.model}` : ''}…`);
        const report = await window.api.brain.build();
        const claims = report.sections.reduce((sum, sec) => sum + sec.claims, 0);
        toast('success', report.deterministicOnly
          ? `Marginalia written — ${claims} entries, map only (no model selected).`
          : `Marginalia written — ${claims} entries, ${report.kept} of ${report.offered} claims anchored.`);
        return;
      }
      if (action === 'refresh') {
        const result = await window.api.brain.refresh();
        toast('info', `Marginalia refreshed — ${result.reanchored} re-anchored, ${result.stale} stale, ${result.cleared} cleared.`);
        return;
      }
      const status = await window.api.brain.status();
      if (!status.exists) {
        toast('info', 'No Marginalia for this repository yet. Run /marginalia build.');
        return;
      }
      const parts = status.sections
        .filter((sec) => sec.claims > 0)
        .map((sec) => `${sec.section} ${sec.claims}`);
      toast('info', `Marginalia · ${parts.join(' · ')}${status.staleTotal ? ` · ${status.staleTotal} stale` : ''}`);
    } catch (err) {
      toast('error', `Marginalia: ${err instanceof Error ? err.message : String(err)}`);
    }
  },
};

const initCommand: SlashCommand = {
  id: 'init',
  label: '/init',
  description: 'Analyze the codebase and write AGENTS.md — the agent onboarding file',
  visible: true,
  aliases: ['onboard'],
  handler({ clearDraft }) {
    if (!useChat.getState().workspaceRoot) {
      toast('error', 'Open a workspace first — /init writes AGENTS.md at its root.');
      return;
    }
    clearDraft();
    const prompt = [
      'Create (or update) AGENTS.md at the workspace root — the onboarding file every agent session reads.',
      '',
      '1. If AGENTS.md or CLAUDE.md already exists, read it first; improve and correct rather than overwrite blindly.',
      '2. Investigate the codebase: package.json scripts, build/test/lint commands, directory layout, frameworks, code conventions (naming, imports, error handling), and any CI config.',
      '3. Write a CONCISE AGENTS.md (aim well under 150 lines): build/test/lint commands first, then architecture in a few sentences, then the conventions an agent must follow to write code that fits. No marketing prose, no restating what code makes obvious.',
      '4. Verify every command you document actually exists in package.json or the tooling config — never guess a command into the file.',
    ].join('\n');
    useChat.getState().appendUserTurn('Initialize AGENTS.md for this workspace');
    host.send({ type: 'send-message', text: prompt });
  },
};

const undoCommand: SlashCommand = {
  id: 'undo',
  label: '/undo',
  description: "Revert the workspace to the state before the last agent turn",
  visible: true,
  async handler({ clearDraft }) {
    clearDraft();
    const chatId = useChatSessions.getState().activeChatId;
    if (!chatId) { toast('error', 'No active chat session'); return; }
    try {
      const r = await undoOnce(chatId);
      if (r.ok) toast(r.failed > 0 ? 'info' : 'success', `Undid last turn — ${r.restored} file${r.restored === 1 ? '' : 's'} restored (depth ${r.depth})${partial(r.failed)}. /redo to bring it back.`);
      else toast('info', 'Nothing to undo — no earlier snapshot in this session.');
    } catch (err) {
      toast('error', unwrapIpcError(err));
    }
  },
};

const redoCommand: SlashCommand = {
  id: 'redo',
  label: '/redo',
  description: 'Restore the changes the last /undo reverted',
  visible: true,
  async handler({ clearDraft }) {
    clearDraft();
    const chatId = useChatSessions.getState().activeChatId;
    if (!chatId) { toast('error', 'No active chat session'); return; }
    try {
      const r = await redoOnce(chatId);
      if (r.ok) toast(r.failed > 0 ? 'info' : 'success', `Redone — ${r.restored} file${r.restored === 1 ? '' : 's'} restored${partial(r.failed)}.`);
      else toast('info', 'Nothing to redo.');
    } catch (err) {
      toast('error', unwrapIpcError(err));
    }
  },
};

export const slashCommands: SlashCommand[] = [
  compactCommand,
  previewCommand,
  marginaliaCommand,
  initCommand,
  undoCommand,
  redoCommand,
  clearCommand,
  memoryCommand,
  exportMarkdownCommand,
  mdQuickCopyCommand,
  cleanArchivedCommand,
  copyLinkCommand,
  copyIdCommand,
  commitCommand,
  branchCommand,
  effortCommand,
  grepCommand,
  titleCommand,
  modelCommand,
  planCommand,
  hooksCommand,
  mcpCommand,
  automationsCommand,
  mcpRestartCommand,
  snapshotsCommand,
  verifyCommand,
  auditCommand,
  copyCommand,
  retryCommand,
  helpCommand,
  sessionsCommand,
  workspaceCommand,
  restoreCommand,
  reviewPrCommand,
  reviewLocalCommand,
  fixPrCommand,
  fixIssueCommand,
  followUpCommand,
  fixTestsCommand,
  btwCommand,
  tellCommand,
  continueBgCommand,
  attemptsCommand,
  planTasksCommand,
  remoteCommand,
  remoteTaskCommand,
  remotePeekCommand,
  remoteWatchCommand,
  remoteStopCommand,
  requestsCommand,
  designModeCommand,
  debugModeCommand,
  askModeCommand,
  agentModeCommand,
  lastErrorCommand,
  lastToolCommand,
  inspectCommand,
  usageCommand,
  spendSetCommand,
  skillsCommand,
  snippetsListCommand,
  forgetCommand,
  exportJsonCommand,
  clearArchivedCommand,
  prCommand,
  pulseCommand,
  crashesCommand,
  instructionsCommand,
  architectureCommand,
  authorshipCommand,
  recipesCommand,
  dnaCommand,
  dnaRunCommand,
  lintCommand,
  typesCommand,
  gitLogCommand,
  changelogCommand,
  touchedCommand,
  gitStatusCommand,
  gitStashCommand,
  cloneChatCommand,
  gitDiffCommand,
  gitDiffFileCommand,
  gitRestoreCommand,
  gitTagCommand,
  testCommand,
  testNameCommand,
  branchesCommand,
  branchesMergedCommand,
  findCommand,
  jumpCommand,
  changesCommand,
  treeCommand,
  initAgentsCommand,
  autoCommitCommand,
  pushCommand,
  serveCommand,
  pluginsCommand,
  installPluginCommand,
  scopeCommand,
  starredCommand,
  allStarredCommand,
  estimateCommand,
  sparkCommand,
  profileCommand,
  optionsCommand,
  apiKeysCommand,
  infoCommand,
  logTailCommand,
  checkUpdateCommand,
  doctorCommand,
  saveRecipeCommand,
  runRecipeCommand,
  pinCommand,
  unpinAllCommand,
  clearToastsCommand,
  auditExportCommand,
  auditClearCommand,
  abortCommand,
  cwdCommand,
  agentsCommand,
  agentsKillCommand,
  agentsKillAllCommand,
  saveMemoryCommand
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

/**
 * Merge declarative slash commands contributed by enabled plugins.
 * `body` substitution: any occurrence of `$ARGS` is replaced with the
 * raw text the user typed after the command id. The (substituted) body
 * is dumped into the chat input for the user to send.
 *
 * Call on boot AND whenever the plugin list changes (window.api.plugins.onChanged).
 */
export async function loadPluginCommands(): Promise<void> {
  if (typeof window === 'undefined' || !window.api?.plugins?.getCommands) return;

  const contributions = await window.api.plugins.getCommands().catch(() => []);

  // Drop any previously registered plugin commands before re-adding.
  for (let i = slashCommands.length - 1; i >= 0; i--) {
    if (slashCommands[i]!.id.startsWith('plugin.')) {
      slashCommands.splice(i, 1);
    }
  }

  for (const def of contributions) {
    const cmd: SlashCommand = {
      id: `plugin.${def.id}`,
      label: def.label ?? `/${def.id}`,
      description: `${def.description}  [${def.pluginId}]`,
      visible: true,
      aliases: [def.id],
      handler({ rawArgs, clearDraft }) {
        const body = def.body.replace(/\$ARGS\b/g, rawArgs.trim());
        clearDraft();
        window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text: body } }));
        toast('info', `Loaded /${def.id} from plugin "${def.pluginId}"`);
      }
    };
    slashCommands.push(cmd);
  }
}

// ── Markdown export ────────────────────────────────────────────────────────

export function serializeTurnsToMarkdown(turns: Turn[]): string {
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
 * The command a typed name means.
 *
 * The composer used `slashCommands.find((c) => c.id === cmdName)`, so the 104
 * alias names across 67 commands answered `Unknown command`. They are printed
 * beside the id in the help overlay, searched by the shortcut overlay and
 * scored by `fuzzyFilter`, and this type's own doc says they exist so that
 * muscle-memory names still land — which is a description of typing one. The
 * dropdown path always worked, because picking a row inserts the id.
 *
 * Ids first, then aliases, and that order decides real cases rather than
 * tidiness. Five names are claimed twice: `/redo` as an alias of `/retry`
 * resends the last message instead of restoring what `/undo` reverted, and
 * `/restore` as an alias of `/git-restore` discards a file's working-tree
 * changes instead of rewinding a snapshot. Taking whichever came first in the
 * array would have picked the alias in both, silently.
 */
export function findSlashCommand(name: string): SlashCommand | undefined {
  return (
    slashCommands.find((c) => c.id === name) ??
    slashCommands.find((c) => c.aliases?.includes(name))
  );
}

/**
 * Character-skip fuzzy matching. Case-insensitive. Lower score = better.
 * Returns only commands where every character in `query` appears in
 * order inside `command.id` OR any of the command's aliases.
 * Commands with `visible !== false` only.
 */
export function fuzzyFilter(query: string, commands: SlashCommand[]): SlashCommand[] {
  const needle = query.toLowerCase();
  if (!needle) return commands.filter((c) => c.visible !== false);

  // Tries to fit `needle` into `hay` as a subsequence; returns the gap-penalty
  // score (smaller = closer match) or null when no subsequence exists.
  const subseqScore = (hay: string): number | null => {
    let ni = 0;
    let score = 0;
    for (let hi = 0; hi < hay.length && ni < needle.length; hi++) {
      if (hay[hi] === needle[ni]) {
        score += hi - ni;
        ni++;
      }
    }
    return ni === needle.length ? score : null;
  };

  const scored: Array<{ cmd: SlashCommand; score: number }> = [];

  for (const cmd of commands) {
    if (cmd.visible === false) continue;
    // Best score across id + every alias. Alias matches are penalised a touch
    // so id matches outrank them on equal subsequence score.
    let best: number | null = subseqScore(cmd.id.toLowerCase());
    for (const alias of cmd.aliases ?? []) {
      const s = subseqScore(alias.toLowerCase());
      if (s === null) continue;
      const aliasScore = s + 1;
      if (best === null || aliasScore < best) best = aliasScore;
    }
    if (best !== null) scored.push({ cmd, score: best });
  }

  scored.sort((a, b) => a.score - b.score);
  return scored.map((s) => s.cmd);
}
