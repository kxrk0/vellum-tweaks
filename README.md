# Vellum Code

Agentic AI coding companion. Standalone Electron desktop app (Hub UI) plus a
full interactive CLI (`vellum`). Multi-provider, MCP-native, local-first —
Ink & Gilt aesthetic (warm graphite + gilt accent).

## What it does

A chat-first agent that reads your project, makes the change, verifies it,
and reports back:

- **Agent loop** — streaming tool calls, parallel-safe batching, auto-compact,
  end-of-turn auto-verify (typecheck by default) with proof chips on every
  finished turn, stuck-detection, 15-minute wall-clock watchdog.
- **Trusted apply** — SEARCH/REPLACE with fuzzy matching, fast-model
  re-anchoring on mismatch, and a tsserver shadow pre-flight that tells both
  the model and you (composer diagnostics chip) about new TypeScript errors
  an edit would introduce.
- **Seeing agent** — `take_screenshot` / `browser_screenshot` feed the
  rendered page back into the model as images; dev-server URLs are sniffed
  live from terminal output; `.vellum/taste.md` defines what "good" looks
  like. UI iteration converges on your standards, visually.
- **Fleet** — background tasks in git worktrees (`/bestof` N parallel
  attempts + judge, dispatched tasks, remote runners over your SSH tunnel),
  all visible in the sidebar Tasks section with one-click merge.
- **Ship** — one click from reviewed diff to draft PR (branch + commit +
  secret scan + `gh` PR create).
- **Context engine** — semantic code index (tree-sitter chunks + embeddings),
  `@docs` ingestion for library documentation, `@`-mentions with semantic
  search, CLAUDE.md/AGENTS.md cascade, project DNA scan, per-workspace memory.
- **Safety rails** — diff approval queue, permission rules with command
  patterns (`.vellum/permissions.yaml`), privacy redactor + egress allowlist,
  read-only attached folders, path-traversal-hardened workspace service,
  loopback-only API server with bearer scopes.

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
