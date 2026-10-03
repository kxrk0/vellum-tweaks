# Vellum Code

GUI-first agentic coding app. Standalone Electron desktop (Hub UI).
Multi-provider, MCP-native, local-first —
monochrome ink aesthetic on warm graphite.

## What it does

A chat-first agent that reads your project, makes the change, verifies it,
and reports back — with the whole operation visible:

- **Agents Window layout** — collapsible left sidebar, centered chat column,
  and a right tool rail (Changes / Browser / Terminal / Artifacts, Marginalia in a git
  repository, plus Editor
  only while a file is open) that collapses to a 40px icon strip. The composer's context bar
  pins the branch (guarded checkout) and remote runners; the repository is
  chosen in the sidebar.
- **Changes panel** — the working tree as a reviewable surface: staged /
  unstaged groups, per-hunk stage · unstage · discard, untracked previews,
  hunk-or-file "send to chat" as a diff block, ahead/behind sync chips, and
  the unpushed commits listed rather than counted. Committing is the
  composer’s own action, not the panel’s — the panel reviews the diff.
- **Parallel sessions** — switching chats never kills a running turn; it
  keeps streaming in the background with an amber dot + live-tail hover on
  its sidebar row. `/tell` steers it without switching; returning catches
  you up mid-sentence.
- **Agent loop** — streaming tool calls, a live-writing view (watch the file
  grow inside the tool card as the agent types), tiered auto-compaction,
  stuck-detection, a wall-clock watchdog, provider failover — and a
  **one-line-per-step transcript** that folds repeated calls into `×N` and keeps
  a run's own sentence as its fold, so a research turn reads as four lines
  instead of forty.
- **Evidence, not vibes** — every finished turn carries the files it changed
  with their diff stats (`Undo` / `Review`), design turns carry a before/after
  screenshot receipt, and the post-turn check is advisory and shown only to
  you: the model is never told, so it cannot answer the same turn twice.
- **Trusted apply** — SEARCH/REPLACE with fast-model re-anchoring, tsserver
  shadow pre-flight (composer diagnostics chip), and reject-with-instruction:
  tell the diff overlay how it should have been done and the retry obeys.
- **Design mode** — the seeing agent as a hard protocol: screenshot after
  every UI change, judge against `.vellum/taste.md`, iterate; before/after
  receipt on the finished turn. Dev-server URLs sniffed live from terminal.
- **Fleet** — background tasks in git worktrees with full transcripts
  (every task gets a real archived chat), persistent history across
  restarts, live log + diff overlays, follow-up runs that adopt the same
  worktree, mode-aware dispatch, remote runners,
  and PRs end-to-end: review the diff, then merge or Create PR (push-first,
  `gh`-backed) from the task row or the diff overlay.
- **Automations** — `/automations`: a fleet task on a timer, at a time of
  day, or after each commit on the current branch. Each run is an ordinary
  task (worktree, transcript, review before merge). Runs while the app is
  open; a run missed while it was closed happens once when it opens.
- **Sentinel** — give the project a goal and it proposes the next pieces of
  work toward it, from the repository, its issues and its red checks. You
  decide once whether it starts them itself, what happens to work that
  finished green (left for you, merged, or opened as a pull request), and
  which paths it must never touch. It learns from what you keep and skip.
- **Cockpit extras** — deep PR review
  (`/review-pr` with a confirmed-post gate), `/fix-tests` greening loop,
  welcome-screen suggested tasks from churn + git status, OS notifications
  when you're tabbed away, one-click memory suggestions distilled from
  your corrections.
- **Context engine** — semantic code index (brace-matched chunks + embeddings),
  opt-in auto-context retrieval, `@codebase` / `@docs` / `@terminal`
  mentions, CLAUDE.md/AGENTS.md cascade, project DNA, high-churn risk
  signal in the system prompt, per-workspace memory.
- **Safety rails** — diff approval queue, command-pattern permission rules,
  privacy redactor + egress allowlist, read-only attached folders,
  path-traversal-hardened workspace service, loopback-only API server.

## Does it actually work?

Most agent products ask you to take this on faith. This one is scored, and the
score is published — including the runs where it did worse.

`npm run eval` drives the agent through 18 real coding tasks in a scratch
fixture and scores it with deterministic checks. No model judges another model.
From [`evals/BASELINE.md`](evals/BASELINE.md) (2026-09-02, one run each):

| Model | Passed | Tool calls | Harness faults | Wall |
|---|---|---|---|---|
| `gemma4:31b` — **local, $0** | **12 / 12** | 49 | **0** | 73 s |
| `gpt-oss:120b-cloud` | 11 / 12 | 62 | 2 | 124 s |
| `gpt-oss:20b-cloud` | 12 / 12 | 78 | 1 | 298 s |

*Faults* counts only the harness's own tool failures. A command that ran and
returned non-zero is the world answering, not the agent failing — the fixture
has a failing test in it on purpose, and that is most of the non-zero exits.

Reproduce it on your own machine, with a model that costs nothing:

```bash
ollama pull gemma4:31b
npm run eval -- --provider ollama --model gemma4:31b
```

Exit code is the number of failed tasks. `--only <id>` runs one; `--json` gives
you NDJSON with every tool call, its input, and the first line of every failed
result.

## Install

Windows installer from [Releases](https://github.com/kxrk0/vellum-code-releases/releases)
— auto-updates in-app afterwards.

```bash
npm install        # dev setup
npm run dev        # Electron + Vite dev (renderer on :5173)
```

## Remote runner

A machine with no screen runs the same engine headless, and the desktop app
sends it work:

```bash
vellum serve --provider <id> --model <id>   # 127.0.0.1:3839, bearer tokens
vellum serve --trust                         # also let .vellum/env.yaml setup run
```

Keys come from the provider's environment variable (`ANTHROPIC_API_KEY`,
`OPENROUTER_API_KEY`, …).

## Workspace config (`.vellum/`)

| File | Purpose |
|---|---|
| `taste.md` | Your design standards — injected into the system prompt, judges UI screenshots |
| `env.yaml` | Worktree setup commands, extra allowed hosts (incl. localhost for screenshots), env vars |
| `permissions.json` | Per-tool + command-pattern allow/ask/deny rules |
| `mcp.json` | MCP servers (stdio / SSE / Streamable HTTP) |
| `rules/*.md` | Path-scoped prompt rules |
| `skills/*.md` | Project-local skills |
| `architecture.yaml` | Layer/import rules validated at diff time |
| `review-rules.md` | This project's review standards, one per line — read by `/review-pr` and `/fix-pr` |

## Providers

Anthropic, OpenAI, Google, OpenRouter, Groq, DeepSeek, Ollama (a local daemon
or ollama.com). BYOK — keys are stored with OS-level encryption (DPAPI on
Windows), never in plain JSON, and nothing routes through a Vellum server
because there isn't one.

## Development

```bash
npm run typecheck   # authoritative correctness check (node + web)
npm test            # main + shared (vitest, node env)
npm run test:web    # renderer (vitest, jsdom)
npm run test:e2e    # Playwright against the built app
npm run build:win   # installer into release/
```

Architecture notes live in `CLAUDE.md` (three-process Electron split, IPC
discipline, subsystem map).

## License

MIT
