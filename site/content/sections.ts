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

export interface SectionHead {
  eyebrow: string;
  title: string;
  lede: string;
}

/**
 * What Marginalia measured. Every number is from `evals/BASELINE.md`, on this
 * repository, nine tasks three times over on each model. If a claim stops
 * matching a run, the claim is what changes.
 */
export const MEASURED: {
  numbers: ReadonlyArray<{
    label: string;
    /** Before and after, the same run with and without Marginalia. */
    from: number;
    to: number;
    /** How the figure is written: a count, thousands of tokens, or a pass
     *  count out of `of`. */
    unit: 'count' | 'k' | 'of';
    of?: number;
    /** The change, said the way a reader would say it. */
    delta: string;
    model: string;
  }>;
} = {
  numbers: [
    { label: 'median tool calls', from: 2, to: 0, unit: 'count', delta: '−2 calls', model: 'gpt-oss:120b' },
    { label: 'median input tokens', from: 27.6, to: 8.6, unit: 'k', delta: '−69%', model: 'gpt-oss:120b' },
    { label: 'tasks passed', from: 21, to: 25, unit: 'of', of: 27, delta: '+4 tasks', model: 'gpt-oss:20b' },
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

/* ─────────────────────────────────────────────────────────────────────────────
   The tool flow: one turn from the running app, call by call, and nothing else
   of the window around it. Strings follow the app's own (i18n/en.ts): a call
   that is running reads `Reading {target}`, a finished one `Read {target}`,
   and the run's head `Working for {time}` until it is `Worked for {time}`.

   The counts are this repository's, not invented: CHANGELOG.md carries 69
   release headings in 1,193 lines, and a read without a range returns the
   first 500 of them; lib/changelog.ts is 221 lines. */

export interface FlowCall {
  live: string;
  done: string;
  target: string;
  /** What the call returned, in the transcript's own terms. */
  meta?: string;
  /** A write's line counts. */
  add?: number;
  del?: number;
}

export const FLOW: {
  title: string;
  ask: string;
  workedSeconds: number;
  calls: readonly FlowCall[];
  answer: string;
  result: { files: string; add: number; del: number };
} = {
  title: 'Ship the changelog page',
  ask: 'Read CHANGELOG.md and build the changelog page off it.',
  workedSeconds: 41,
  calls: [
    { live: 'Searching for', done: 'Searched for', target: '"^## v"', meta: '69 matches' },
    { live: 'Reading', done: 'Read', target: 'CHANGELOG.md', meta: 'lines 1–500' },
    { live: 'Reading', done: 'Read', target: 'lib/changelog.ts', meta: '221 lines' },
    { live: 'Creating', done: 'Created', target: 'app/changelog/page.tsx', add: 6, del: 0 },
    { live: 'Editing', done: 'Edited', target: 'lib/changelog.ts', add: 4, del: 2 },
    { live: 'Running', done: 'Ran', target: 'npm run typecheck', meta: 'exit 0' },
  ],
  answer: 'The page reads CHANGELOG.md at build time, so the site and the release script cannot disagree.',
  result: { files: '2 files changed', add: 10, del: 2 },
};

/* ─────────────────────────────────────────────────────────────────────────────
   The hero's chart: turns the sky draws, one call at a time. Each call falls as
   a meteor and stays as a star, lettered in the order it landed the way an
   atlas letters the stars of a figure. Rows use the app's own wording
   (`Read {target}`, `Searched for "{q}"`, `Edited {target}`, `Ran {target}`),
   and the summary is the run line the transcript prints under a finished run.

   Places are fractions of the hero's chart box, set twice: `wide` for the
   desktop layout, where the chart is the sky above the name, beside the
   headline, and `narrow` for a phone, where the chart is the top of the
   screen and the name and the copy are under it. On a phone there is no room for labels on
   both sides, so the figure runs down the left edge with every label to its
   right — read top to bottom, the way the transcript is. */

export interface ChartedCall {
  verb: 'Read' | 'Searched for' | 'Edited' | 'Created' | 'Ran';
  target: string;
  wide: readonly [number, number];
  narrow: readonly [number, number];
}

export interface ChartedTurn {
  ask: string;
  summary: string;
  calls: readonly ChartedCall[];
}

export const HERO_TURNS: readonly ChartedTurn[] = [
  {
    ask: FLOW.title,
    summary: 'Searched once, read 2 files, created 1 file',
    calls: [
      { verb: 'Searched for', target: '"^## v"', wide: [0.06, 0.26], narrow: [0.05, 0.22] },
      { verb: 'Read', target: 'CHANGELOG.md', wide: [0.3, 0.62], narrow: [0.2, 0.44] },
      { verb: 'Read', target: 'lib/changelog.ts', wide: [0.52, 0.3], narrow: [0.09, 0.66] },
      { verb: 'Created', target: 'app/changelog/page.tsx', wide: [0.44, 0.9], narrow: [0.24, 0.88] },
    ],
  },
  {
    ask: 'The changelog dates are a day off',
    summary: 'Searched once, read 1 file, edited 1 file, ran 1 command',
    calls: [
      { verb: 'Searched for', target: '"formatReleaseDate"', wide: [0.08, 0.66], narrow: [0.2, 0.22] },
      { verb: 'Read', target: 'lib/changelog.ts', wide: [0.22, 0.3], narrow: [0.06, 0.44] },
      { verb: 'Edited', target: 'lib/changelog.ts', wide: [0.5, 0.42], narrow: [0.19, 0.66] },
      { verb: 'Ran', target: 'npm run typecheck', wide: [0.6, 0.86], narrow: [0.07, 0.88] },
    ],
  },
  {
    ask: 'Why does the page flash white on load?',
    summary: 'Searched once, read 2 files',
    calls: [
      { verb: 'Searched for', target: '"data-theme"', wide: [0.1, 0.36], narrow: [0.06, 0.3] },
      { verb: 'Read', target: 'lib/theme.ts', wide: [0.34, 0.8], narrow: [0.22, 0.58] },
      { verb: 'Read', target: 'app/layout.tsx', wide: [0.56, 0.44], narrow: [0.1, 0.86] },
    ],
  },
];

/* ─────────────────────────────────────────────────────────────────────────────
   The loop: four steps in the order a turn runs them — the hero's own sentence
   ("reads your project, makes the change, verifies it, and reports back"). The
   Greek letters are the manuscript's sigla, the way an atlas letters the stars
   of a figure; they carry the order, so the list reads as a sequence without
   numbering it. */

export const LOOP = {
  title: 'The same four steps, every turn.',
  line: 'Each turn reads the project, makes the change, checks it and reports back, and every step is a line in the transcript you can open.',
  // `at` is the star's place in the figure, as fractions of its box, and
  // `side` the column its entry is set in. The figure is a closed square, the
  // way the Great Square of Pegasus is: four stars, walked round in order.
  stars: [
    { greek: 'α', name: 'Read', note: 'The files the task needs, not the whole tree.', at: [0.1, 0.16], side: 'left' },
    {
      greek: 'β',
      name: 'Change',
      note: 'Edits arrive as diffs, and every turn can be undone.',
      at: [0.9, 0.1],
      side: 'right',
    },
    { greek: 'γ', name: 'Verify', note: 'Your own checks, run as calls you can open.', at: [0.94, 0.86], side: 'right' },
    { greek: 'δ', name: 'Report', note: 'What changed, and what it could not do.', at: [0.05, 0.82], side: 'left' },
  ],
} as const;
