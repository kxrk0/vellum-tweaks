# Vellum Code CLI — Changelog

Milestones since `bin/vellum-cli.mjs` started shipping inside
`vellum-code/`. The desktop Electron app keeps its own changelog
upstream — this file tracks the CLI surface only.

## Unreleased

### Added — modal pickers & wizard replacement
- **ProviderDialog** — OpenCode-style overlay; Popular / Other
  groups, live search, ✓ on the active provider, "key set" badge.
- **KeyDialog** — focused API-key input (mask: •); pre-fills with the
  existing key when one is on file.
- **ModelDialog** — provider-scoped model picker plus an
  "Other (type a custom id)…" escape hatch.
- Chained flow: `/provider` → ProviderDialog → (KeyDialog if
  needed) → ModelDialog → bridge ready. First-launch auto-opens
  ProviderDialog when no usable config resolves.

### Added — slash registry
- Core: `/help` `/exit` `/quit` `/clear` `/reset` `/abort`
  `/compact` `/login` `/replay` `/undo` `/clipboard` `/thinking`
- Mode: `/provider` `/model` `/mode` `/ask` `/agent` `/yolo` (with
  confirm guardrail) `/plan` `/key` `/keys`
- Session: `/sessions` `/recents` `/find` `/title` `/jump`
  `/clone-chat` `/star` `/stars` `/quote` `/show` `/export`
  `/snapshot` `/snapshots` `/rewind`
- Workspace: `/cwd` `/tree` `/scope` `/workspace` `/init-agents`
- Git: `/diff` `/diff-file` `/git` `/git-log` `/git-tag`
  `/git-restore` `/branches` `/branches-merged` `/push`
  `/auto-commit` `/changelog` `/touched`
- Build: `/types` `/lint` `/test`
- Metrics: `/usage [--json]` `/spend [--json]` `/spark` `/profile`
  `/context` `/api-keys`
- Plugins: `/plugins` `/agents` `/agents-kill` `/recipes`
  `/run-recipe` `/save-memory` `/list-memory` `/forget` `/skills`
- System: `/doctor` `/hooks` `/dna` `/mcp-status` `/mcp-restart`
  `/audit-clear` `/audit-export` `/perms` `/prefs` `/bell`
  `/verbose-errors` `/setup` `/tools`

### Added — UX
- Welcome card adaptive width (60-120 cols), key-pill row, mascot
  pure-block V slab, "What's new" from recent git commits.
- Slash autocomplete dropdown (`/` triggers it; Tab inserts).
- @-mention dropdown with workspace fuzzy ranking.
- Up/down prompt history navigation (256-line ring buffer at
  `~/.vellum/cli/history.json`).
- Inline markdown rendering: `**bold**`, `_italic_`, `` `code` ``.
- Tool progress glyph: ⟳ / ⟲ after 2s + elapsed tag.
- Status row under the hint bar — "last turn: 3.2s · ctx ~12K tok".
- Hint bar context-budget bar (▰▰▰▱▱) green/yellow/red ramp.
- Braille busy spinner (⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏) on 100ms tick.
- Terminal bell on turn-end (opt-in via `/prefs set bell on`).

### Added — sub-commands
- `vellum chat [--resume <id>] [--new]`
- `vellum task <prompt>` + legacy `vellum --task <prompt>`
- `vellum serve [--port N]`
- `vellum doctor` / `vellum doctor --fix`
- `vellum init`
- `vellum rebuild`
- `vellum mcp <list|add|remove>`
- `vellum keys <list|set|unset|show>`
- `vellum upgrade`

### Added — subsystems wired headless
Agent, Provider registry (7 providers + Ollama), Compactor (manual
+ auto), SubagentManager, ChatPersistence, MCPManager, PluginHost,
ApiServer, MemoryStore, RecipeStore, HookManager, DNAScanner,
SpendManager, LLMAuditLog, SkillLoader, SnapshotStore.

### Added — security
- Secret-in-prompt regex (Anthropic / OpenAI / Groq / OpenRouter /
  GitHub / AWS / Google / PEM) — blocks message + names category.
- Path-traversal guard on @-mentions; rejected paths surface as a
  yellow notice and never reach the agent.
- /yolo guardrail: bare /yolo refuses, /yolo confirm flips.
- Crash dump JSONs at `~/.vellum/cli/crashes/<iso>.json` with
  stack + agent config snapshot.

### Added — diff approval
- Myers-LCS unified diff renderer.
- DiffPrompt overlay: `[a]pply` / `[s]kip` / `[e]dit` keystrokes;
  `$EDITOR` spawn for inline edit; bulk apply-all / reject-all
  when queue ≥ 3.

### Added — persistence
- Multi-turn history at `~/.vellum/cli/vellum.db` via better-
  sqlite3. Auto-resume last-active chat per workspace.
- `~/.vellum/cli/secrets.json` (0600) for per-provider keys.
- `~/.vellum/cli/prefs.json` for non-secret prefs.
- `~/.vellum/cli/stars.json` for /star bookmarks.
- `~/.vellum/cli/history.json` for prompt history.

### Tests
- 357 node tests passing. CLI bridge: slash dispatcher,
  mention expander, diff handler, diff renderer, shell runner,
  runtime switching.

## Known caveats

- **better-sqlite3 ABI mismatch.** The shipped binding is compiled
  for the desktop Electron build's Node ABI; the host Node likely
  differs. `vellum doctor` flags it; `vellum rebuild` fixes the
  CLI side (and breaks the desktop app until you re-run
  `npx electron-builder install-app-deps`). Phase 9 will ship
  dual prebuilds.
- **Ink raw-mode requires a TTY.** `vellum chat` blocks non-
  interactive stdin and points users at `vellum task <prompt>`.
- **/perms** appends YAML stanzas but doesn't deduplicate. Phase 9
  rewrite will parse + edit semantically.
