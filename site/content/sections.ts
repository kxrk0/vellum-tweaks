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

/** Stable key for a tile — the icon map and any future translation key off it. */
export type TileId =
  | 'agents-window'
  | 'changes'
  | 'sessions'
  | 'loop'
  | 'apply'
  | 'preview'
  | 'undo';

export interface Tile {
  id: TileId;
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
  // The order is also the layout. Three single cells, then a wide-and-single
  // pair twice, fills a three-column grid exactly — which is what lets the grid
  // drop `grid-auto-flow: dense`, and dense is what made the numbering read
  // 01 02 03 / 04 06 / 05 07.
  tiles: [
    {
      id: 'agents-window',
      title: 'The Agents Window',
      body:
        'A collapsible sidebar, a centred chat column, and a tool rail that folds to a 40px strip. The branch and your remote runners sit at the composer.',
      pills: ['Cursor-register shell'],
    },
    {
      id: 'changes',
      title: 'Changes panel',
      body:
        'The working tree as a reviewable surface: staged and unstaged groups, per-hunk stage, unstage and discard, and a deterministic branch-and-commit.',
      pills: ['Hunk-or-file → chat'],
    },
    {
      id: 'sessions',
      title: 'Parallel sessions',
      body:
        'Switching chats never kills a running turn. It keeps streaming behind an amber dot, and returning catches you up mid-sentence.',
      pills: ['/tell steers without switching'],
    },
    {
      id: 'loop',
      title: 'The agent loop, in the open',
      wide: true,
      body:
        'Streaming tool calls, and a live-writing view where the file grows inside the card as the agent types. Auto-compact before you hit the wall, a files card with undo and review, stuck detection, a wall-clock watchdog, and provider failover.',
      pills: ['Live-writing view', 'Files card', 'Failover'],
    },
    {
      id: 'preview',
      title: 'Live Preview',
      body:
        'A real browser pane in the rail. Dev-server URLs are sniffed from terminal output, and a runtime error becomes a one-click fix request.',
      pills: ['Errors become fix requests'],
    },
    {
      id: 'apply',
      title: 'Trusted apply',
      wide: true,
      body:
        'Edits that match through whitespace and line-ending drift and refuse when a pattern hits twice, edit-time diagnostics from a language server, and reject-with-instruction: say how it should have been done and the retry obeys.',
      pills: ['Ambiguity refused', 'Reject with instruction'],
    },
    {
      id: 'undo',
      title: '/undo and /redo',
      body:
        "Snapshot rollback for the whole workspace. Restoring invalidates the agent's read-state, so it never works from a stale picture.",
      pills: ['Whole-workspace snapshots'],
    },
  ],
};

/**
 * Marginalia — the feature with a name, and its own section.
 *
 * Every number in here is from `evals/BASELINE.md`, measured on this
 * repository with `npm run eval -- --repo . --tasks evals/repo-tasks.json`,
 * nine tasks three times over on each model. Three of the nine are controls
 * that Marginalia should NOT improve; a suite where everything gets better
 * cannot tell a real gain from a harness that got easier. If a claim below
 * stops matching a run, the claim is what changes.
 */
/** The files `.vellum/brain/` actually holds, in the order they ring. */
export const BRAIN_FILES = [
  'map.md',
  'seams.md',
  'decisions.md',
  'pitfalls.md',
  'symbols.md',
  'commands.md',
  'danger.md',
] as const;

export type BrainFile = (typeof BRAIN_FILES)[number];

export const MARGINALIA: SectionHead & {
  /** What it writes, one line each — the sections of `.vellum/brain/`. */
  parts: ReadonlyArray<{ name: string; body: string; files: ReadonlyArray<BrainFile> }>;
  /** A real line, as it is stored. The anchor is the point. */
  sample: { line: string; caption: string };
  /** Measured, with the run that produced each number. */
  /** `bar` is the same measurement as a length. A number that moved should
   *  be seen to move; the row draws from `from` to `to` against `max`. */
  numbers: ReadonlyArray<{
    value: string;
    label: string;
    note: string;
    bar: { from: number; to: number; max: number };
  }>;
  anchoring: { title: string; body: string };
} = {
  eyebrow: 'Marginalia',
  title: 'It reads the repository once.',
  lede:
    'Notes in the margins of your project, written by your own model and anchored to the exact lines they came from. The agent is handed them every turn, so it goes to the file instead of searching for it.',

  parts: [
    {
      name: 'The map',
      files: ['map.md'],
      body:
        'One line per directory: how many files, which one the rest of them point at, and a sentence saying what it is for.',
    },
    {
      name: 'Seams and decisions',
      files: ['seams.md', 'decisions.md'],
      body:
        'The rules a maintainer wrote down and the ones only the code knows — distilled from your CLAUDE.md and the files that change most.',
    },
    {
      name: 'The symbol index',
      files: ['symbols.md', 'commands.md'],
      body:
        'Every declaration and the line it lives on. It never enters the prompt whole: name something in your question and only those entries are handed over.',
    },
    {
      name: 'Pitfalls',
      files: ['pitfalls.md', 'danger.md'],
      body:
        'What has already gone wrong in this workspace often enough to be a pattern, taken from the agent\u2019s own history rather than from the code.',
    },
  ],

  sample: {
    line:
      '- A new IPC channel needs four edits and type-check catches none of them. `CLAUDE.md:214` @9f3e2e',
    caption:
      'Every note carries the file, the line, and a hash of that line. A note whose line moved is followed to where it went; one whose line is gone is marked stale and never quoted as fact.',
  },

  numbers: [
    {
      value: '2 \u2192 0',
      bar: { from: 2, to: 0, max: 2 },
      label: 'median tool calls',
      note: 'gpt-oss:120b, nine tasks \u00d7 three runs. Over half the tasks are answered without opening a file.',
    },
    {
      value: '\u221269%',
      bar: { from: 27.6, to: 8.6, max: 27.6 },
      label: 'median input tokens',
      note: '27.6k \u2192 8.6k on the same run. This harness sends 61 input tokens for every one it gets back.',
    },
    {
      value: '21 \u2192 25',
      bar: { from: 21, to: 25, max: 27 },
      label: 'of 27 passed',
      note: 'gpt-oss:20b. The weaker the model, the larger the gain \u2014 orientation is what it was short of.',
    },
  ],

  anchoring: {
    title: 'A note that cannot be checked is not kept.',
    body:
      'When your model proposes a note it has to quote the line it came from, and the quote is verified against the file before the note is stored \u2014 a claim that does not match is dropped rather than believed. Afterwards the turn that edits a file re-checks the notes pointing into it, so decay is found by the edit that caused it instead of waiting to be suspected.',
  },
};

export interface WindowCopy extends SectionHead {
  /** The repository and chat the mock is sitting in. */
  repo: string;
  branch: string;
  chat: string;
  /** The sidebar's foot: the app names itself and the folder it is bound to. */
  account: { name: string; folder: string };
  projects: ReadonlyArray<{ name: string; branch: string; active?: boolean }>;
  tasks: ReadonlyArray<{ title: string; state: string }>;
  counts: { repositories: number; tasks: number; chats: number };
  chats: ReadonlyArray<{ title: string; age: string; running?: boolean }>;
  archivedCount: number;
  /** The turn on screen, in the order the transcript lays it out. */
  turn: {
    header: string;
    ask: string;
    run: string;
    steps: ReadonlyArray<{
      label: string;
      meta?: string;
      /** A short thought rides as a chip on the step it led to. */
      thought?: string;
      /** Consecutive identical calls fold into one row with a count. */
      repeat?: number;
      failed?: boolean;
    }>;
    /** The model's prose between steps — a clamped line, not the answer. */
    narration: string;
    /** The live-writing view: the file growing inside the tool card. */
    write: {
      tool: string;
      path: string;
      stat: string;
      lines: ReadonlyArray<{ n: number; text: string; added?: boolean }>;
    };
    answer: string;
    files: { summary: string; added: string; removed: string };
  };
  plan: { progress: string; steps: ReadonlyArray<{ label: string; done?: boolean }> };
  composer: { placeholder: string; mode: string; model: string };
  /** The rotating hint under the composer, in the app's mono face. */
  tip: string;
  /** The quiet line under the composer. Each of these is a real badge. */
  status: ReadonlyArray<{ label: string; tone?: 'warn' | 'danger' }>;
  rail: { activeLabel: string; uncommitted: number };
}

/**
 * The Agents Window, as the app actually renders it.
 *
 * Every string here is the shape the product produces, not a dressed-up
 * invention: the run line is what `summarizeRun` writes, a short thought rides
 * as a chip on the step it led to, repeated failing calls fold into one row
 * with a counted `×3`, the files card is the real "Created 2 files · Undo ·
 * Review", and the plan dock counts to-dos the way `update_plan` reports them.
 * A mock that shows a UI the app does not have is a promise the download
 * breaks.
 */
export const WINDOW: WindowCopy = {
  eyebrow: 'The Agents Window',
  title: 'The whole operation, on one screen.',
  lede:
    'Projects and chats on the left, the transcript in the middle, the tools on the right. Every step the agent takes is a line you can open — including the ones that failed.',
  repo: 'vellum-tweaks',
  branch: 'main',
  chat: 'Ship the changelog page',
  account: { name: 'Vellum Code', folder: 'vellum-tweaks' },
  projects: [
    { name: 'vellum-tweaks', branch: 'main', active: true },
    { name: 'wooji-digital', branch: 'feat/pricing' },
  ],
  tasks: [{ title: 'Migrate the update feed', state: 'running' }],
  /** Section headers carry a caret, a count, and — on Repositories — a plus. */
  counts: { repositories: 2, tasks: 1, chats: 3 },
  chats: [
    { title: 'Ship the changelog page', age: '2m ago', running: true },
    { title: 'Why does the feed 404', age: '1h ago' },
    { title: 'Rail tabs, one door', age: '4h ago' },
  ],
  archivedCount: 12,
  turn: {
    header: 'Worked for 41s',
    ask: 'Read CHANGELOG.md and build the changelog page off it.',
    run: 'Ran 3 commands (1 failed), read 2 files, created 2 files',
    steps: [
      { label: 'Read CHANGELOG.md', meta: '62 releases', thought: '2s' },
      { label: 'search_files  "^## v"', meta: 'no matches', repeat: 3, failed: true },
      { label: 'npm run build', meta: 'exit 1', thought: '4s', failed: true },
    ],
    narration: 'The build trips on a stale type in the release feed — fixing that before the page.',
    write: {
      tool: 'write_to_file',
      path: 'app/changelog/page.tsx',
      stat: '+52 −0',
      lines: [
        { n: 18, text: 'export default function ChangelogPage() {' },
        { n: 19, text: '  const releases = getReleases();' },
        { n: 20, text: '  return <ReleaseFlow releases={releases} />;', added: true },
      ],
    },
    answer:
      'The page renders from CHANGELOG.md at build time, so the site and the release script cannot disagree. Eight entries show; a button opens the other fifty-four.',
    files: { summary: 'Created 2 files · Undo · Review', added: '+94', removed: '−0' },
  },
  plan: {
    progress: '3 of 4 to-dos done',
    steps: [
      { label: 'Parse the changelog', done: true },
      { label: 'Render the flow', done: true },
      { label: 'Fold the tail', done: true },
      { label: 'Link it from the home page' },
    ],
  },
  composer: { placeholder: 'Ask, plan, build…', mode: 'Agent', model: 'kimi-k2.6' },
  tip: 'Use /review-pr to deep-review a pull request',
  status: [
    { label: '72% context', tone: 'warn' },
    { label: '2 diagnostics', tone: 'danger' },
    { label: '1 task' },
    { label: 'MCP 3' },
  ],
  rail: { activeLabel: 'Changes', uncommitted: 5 },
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

/* ─────────────────────────────────────────────────────────────────────────────
   The half of the product the window does not show.
   The landing page described the desktop app and stopped there, while the CLI,
   the provider list and the .vellum directory are what a developer actually
   asks about before installing anything. */

export interface CliCommand {
  command: string;
  body: string;
}

export const TOOLKIT: SectionHead & {
  cli: { title: string; body: string; install: string; commands: CliCommand[] };
  providers: { title: string; body: string; names: string[]; note: string };
  config: { title: string; body: string; tree: Array<{ path: string; body: string }> };
} = {
  eyebrow: 'Beyond the window',
  title: 'The same engine, without the window.',
  lede:
    'The desktop app is one face of it. The other is a terminal client that shares the agent loop, the tools and the database — and under both, a directory of plain files you can read, commit and review.',

  cli: {
    title: 'Vellum Code CLI',
    body:
      'An interactive REPL by default, a one-shot runner when you pass a prompt, and an HTTP endpoint when you want the agent reachable from somewhere else. Same tools, same permission modes, same chat history.',
    install: 'npm i -g vellum-code',
    commands: [
      { command: 'vellum', body: 'The interactive session. Slash commands, diff approval, mentions.' },
      { command: 'vellum task "fix the failing test"', body: 'One run, no TTY needed. --json streams NDJSON for a pipeline.' },
      { command: 'vellum serve', body: 'Localhost HTTP API — the app reaches it as a remote runner.' },
      { command: 'vellum mcp add', body: 'Register an MCP server for this project or globally.' },
      { command: 'vellum doctor', body: 'What is configured, what is missing, and where it lives.' },
    ],
  },

  providers: {
    title: 'Seven providers, your keys',
    body:
      "Keys are stored with your operating system's own encryption and used from your machine. Nothing routes through a server of ours — there is no server of ours in the path between you and the model.",
    names: ['Anthropic', 'OpenAI', 'Google', 'DeepSeek', 'Groq', 'Ollama', 'OpenRouter'],
    note: "Model facts — context window, pricing, vision — are read from the provider's own catalogue, so a new model shows up without waiting for us to ship a release.",
  },

  config: {
    title: 'Configuration is files',
    body:
      'Everything the agent is told lives in your repository as markdown and YAML. Review it in a pull request; a teammate gets the same agent you have.',
    tree: [
      { path: 'AGENTS.md', body: "How this project works, in the agent's system prompt." },
      { path: '.vellum/rules/', body: 'Instructions scoped to paths with a glob.' },
      { path: '.vellum/skills/', body: 'Reusable procedures the agent can run by name.' },
      { path: '.vellum/permissions.yaml', body: 'What may run without asking, per tool.' },
      { path: '.vellum/mcp.json', body: 'The MCP servers this project expects.' },
    ],
  },
};
