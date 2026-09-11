/**
 * The page's copy, kept apart from the page's layout.
 *
 * Two reasons. Translation arrives next and needs one place to translate, not
 * thirteen components to edit. And a claim about the product is a fact that can
 * go stale — keeping them in a list makes them auditable against the code,
 * which the old hand-written HTML was not: four of its sentences described
 * behaviour that had been removed, some of it weeks earlier.
 *
 * Corrections made while porting, each verified against the source:
 *   - "end-of-turn auto-verify with proof chips" — removed 2026-08-17. The
 *     agent does not call VerificationRunner; /verify and the diff overlay do.
 *   - "a 'N files changed' chip on every finished turn" — replaced by the files
 *     card ("Created 3 files +43 −0 · Undo · Review").
 *   - "a context bar pins workspace, branch, and runners" — the workspace pill
 *     went 2026-09-02 and the project switch on 2026-09-11. Branch and runners.
 *   - "a tsserver shadow pre-flight" — understated: edit-time diagnostics now
 *     route through a generic LSP client for every language with a server.
 */

export interface Tile {
  title: string;
  body: string;
  /** Renders across two columns in the grid. */
  wide?: boolean;
  pills?: string[];
}

export interface SectionHead {
  eyebrow: string;
  title: string;
  lede: string;
}

export const FEATURES: SectionHead & { tiles: Tile[] } = {
  eyebrow: 'What it does',
  title: 'Everything visible.',
  lede:
    'A chat-first agent that reads your project, makes the change, verifies it, and reports back — with the whole operation on screen. No black boxes, no silent edits.',
  tiles: [
    {
      title: 'The Agents Window',
      body:
        'A collapsible left sidebar, a centered chat column, and a right tool rail that collapses to a 40px icon strip. A context bar pins the branch and your remote runners right at the composer.',
      pills: ['Cursor-register shell'],
    },
    {
      title: 'Changes panel',
      body:
        'The working tree as a reviewable surface: staged and unstaged groups, per-hunk stage · unstage · discard, untracked previews, and a deterministic branch-and-commit that respects your selection.',
      pills: ['Hunk-or-file → chat'],
    },
    {
      title: 'Parallel sessions',
      body:
        'Switching chats never kills a running turn. It keeps streaming in the background behind an amber dot and a live-tail hover — and returning catches you up mid-sentence.',
      pills: ['/tell steers without switching'],
    },
    {
      title: 'The agent loop, in the open',
      wide: true,
      body:
        'Streaming tool calls, and a live-writing view where you watch the file grow inside the tool card as the agent types. Auto-compact before you hit the wall, a files card on every finished turn with undo and review, stuck detection, a wall-clock watchdog, and provider failover.',
      pills: ['Live-writing view', 'Files card', 'Failover'],
    },
    {
      title: 'Trusted apply',
      wide: true,
      body:
        'SEARCH/REPLACE edits that match through whitespace and line-ending drift and refuse when a pattern hits twice, edit-time diagnostics from a language server for every language that has one, and reject-with-instruction: tell the diff overlay how it should have been done and the retry obeys.',
      pills: ['Ambiguity refused', 'Reject with instruction'],
    },
    {
      title: 'Live Preview',
      body:
        'A real browser pane in the rail. Dev-server URLs are sniffed from terminal output, runtime errors are captured, and any of them becomes a one-click fix request.',
    },
    {
      title: '/undo and /redo',
      body:
        "Snapshot-based rollback for the whole workspace — the coding agent's safety net, and yours. Restoring a snapshot invalidates the agent's read-state so it never works from a stale picture.",
    },
    {
      title: 'Cockpit extras',
      body:
        'Deep PR review with a confirmed-post gate, a /fix-tests greening loop, welcome-screen task suggestions derived from churn and git status, OS notifications when you are tabbed away, and memory suggestions distilled from your own corrections.',
    },
  ],
};

export interface Faq {
  q: string;
  a: string;
}

export const FAQ: SectionHead & { items: Faq[] } = {
  eyebrow: 'FAQ',
  title: 'The questions that matter.',
  lede: '',
  items: [
    {
      q: 'Do I need a subscription?',
      a: 'No. The app is MIT-licensed and free. You pay your model provider directly, with your own key — there is no account here to buy.',
    },
    {
      q: 'Does it need VSCode?',
      a: 'No. It is a standalone desktop application. It can load VSCode themes and grammars, but there is no extension host and nothing to install into an editor you already have.',
    },
    {
      q: 'Is my code sent anywhere?',
      a: 'Only to the model provider you configured, and only what the turn needs. Keys are stored encrypted on your machine, an audit log records every outbound request as metadata, and a local-only mode blocks egress that is not on your allow-list.',
    },
    {
      q: 'Can I run local models?',
      a: 'Yes. Anything that speaks the OpenAI-compatible API works, including a local Ollama daemon. The semantic index has a keyless fallback, so search works without a provider at all.',
    },
    {
      q: 'How does it handle two tasks at once?',
      a: 'Each chat keeps its own agent. Switching does not interrupt a running turn — it goes on streaming behind an amber dot, and /tell steers it without switching back. Longer work can be dispatched to the fleet, which runs in an isolated git worktree.',
    },
    {
      q: 'What about very large repositories?',
      a: 'Reads return a window with the file’s symbol outline rather than the whole file, the context compacts itself before it fills, and repo-wide questions are delegated to a child agent so the file dumps land in its context instead of yours.',
    },
  ],
};

export const DOWNLOAD: SectionHead = {
  eyebrow: 'Get started',
  title: 'Point it at a repo.',
  lede:
    "Install the desktop app, run vellum init, and give it a first task. It will show you everything it does next.",
};
