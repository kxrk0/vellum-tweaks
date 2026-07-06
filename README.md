# Vellum Code

GUI-first agentic coding app. Standalone Electron desktop (Hub UI) plus a
full interactive CLI (`vellum`). Multi-provider, MCP-native, local-first —
monochrome ink aesthetic on warm graphite.

## What it does

A chat-first agent that reads your project, makes the change, verifies it,
and reports back — with the whole operation visible:

- **Agents Window layout** — Cursor-style shell: collapsible left sidebar,
  centered chat column, and a right tool rail (Changes / Browser / Terminal
  / Files) that collapses to a 40px icon strip. A context bar pins
  workspace, branch (guarded checkout), and remote runners at the composer.
- **Changes panel** — the working tree as a reviewable surface: staged /
  unstaged groups, per-hunk stage · unstage · discard, untracked previews,
  hunk-or-file "send to chat" as a diff block, and a deterministic Create
  Branch & Commit that respects your staged selection.
- **Editor Window** — a second OS window, read-only by design (the agent
  edits, the human reads): tabs re-read themselves the moment the agent
  touches a file, changed lines flash, dirty files float to the top.
- **Parallel sessions** — switching chats never kills a running turn; it
  keeps streaming in the background with an amber dot + live-tail hover on
  its sidebar row. `/tell` steers it without switching; returning catches
  you up mid-sentence.
- **Agent loop** — streaming tool calls, live-writing view (watch the file
  grow inside the tool card as the agent types), auto-compact, end-of-turn
  auto-verify with proof chips + a "N files changed" chip on every finished
  turn, stuck-detection, wall-clock watchdog, provider failover.
- **Trusted apply** — SEARCH/REPLACE with fast-model re-anchoring, tsserver
  shadow pre-flight (composer diagnostics chip), and reject-with-instruction:
  tell the diff overlay how it should have been done and the retry obeys.
- **Design mode** — the seeing agent as a hard protocol: screenshot after
  every UI change, judge against `.vellum/taste.md`, iterate; before/after
  receipt on the finished turn. Dev-server URLs sniffed live from terminal.
- **Fleet** — background tasks in git worktrees with full transcripts
  (every task gets a real archived chat), persistent history across
  restarts, live log + diff overlays, follow-up runs that adopt the same
  worktree, mode-aware dispatch, `/bestof` N-attempt judge, remote runners,
  and PRs end-to-end: review the diff, then merge or Create PR (push-first,
  `gh`-backed) from the task row or the diff overlay.
- **Cockpit extras** — model council (`/council`), deep PR review
  (`/review-pr` with a confirmed-post gate), `/fix-tests` greening loop,
  welcome-screen suggested tasks from churn + git status, OS notifications
  when you're tabbed away, one-click memory suggestions distilled from
  your corrections.
- **Context engine** — semantic code index (tree-sitter + embeddings),
  opt-in auto-context retrieval, `@codebase` / `@docs` / `@terminal`
  mentions, CLAUDE.md/AGENTS.md cascade, project DNA, high-churn risk
  signal in the system prompt, per-workspace memory.
- **Safety rails** — diff approval queue, command-pattern permission rules,
  privacy redactor + egress allowlist, read-only attached folders,
  path-traversal-hardened workspace service, loopback-only API server.

## Install

Windows installer from [Releases](https://github.com/kxrk0/vellum-code-releases/releases)
— auto-updates in-app afterwards.

```bash
npm install        # dev setup
npm run dev        # Electron + Vite dev (renderer on :5173)
```

## CLI

```bash
vellum             # interactive TUI (ink) — default
vellum task "..."  # single-shot non-interactive run (--json = NDJSON)
vellum serve       # localhost HTTP API (127.0.0.1, bearer tokens)
vellum init        # scaffold .vellum/ (mcp, rules, skills, taste.md, env.yaml)
vellum doctor      # health snapshot
```

## Workspace config (`.vellum/`)

| File | Purpose |
|---|---|
| `taste.md` | Your design standards — injected into the system prompt, judges UI screenshots |
| `env.yaml` | Worktree setup commands, extra allowed hosts (incl. localhost for screenshots), env vars |
| `permissions.yaml` | Per-tool + command-pattern allow/ask/deny rules |
| `mcp.json` | MCP servers (stdio/SSE) |
| `rules/*.md` | Path-scoped prompt rules |
| `skills/*.md` | Project-local skills |
| `architecture.yaml` | Layer/import rules validated at diff time |

## Providers

Anthropic, OpenAI, Google, OpenRouter, Groq, DeepSeek, Ollama (local).
BYOK — keys stored via OS-level encryption (DPAPI on Windows), never in
plain JSON.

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
