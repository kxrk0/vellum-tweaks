# Vellum Code CLI — Changelog

Milestones since `bin/vellum-cli.mjs` started shipping inside
`vellum-code/`. The desktop Electron app keeps its own changelog
upstream — this file tracks the CLI surface only.

## Unreleased — Phase 9 batch

40+ new slashes and three structural improvements landed in a
single autonomous burn:

### Input + REPL
- **Multi-line input** — `/multi` swaps the prompt to a custom
  `MultiLineInput` (Enter=newline, Ctrl+D=submit, cursor block
  rendered via inverted Text). `/single` exits.
- **Draft via $EDITOR** — `/draft` spawns the user's editor on a
  temp markdown file and submits the saved body. Practical
  fallback when paste doesn't preserve newlines.
- **Auto-retry on transient errors** — bridge.submit() catches
  429/503/ECONNRESET/ETIMEDOUT, surfaces a gray "retrying once…"
  notice, retries after 1.5s.
- **Auto-title on first turn** — fresh chats derive their title
  from the user's first message instead of staying "CLI session".

### Slash registry growth
- Pretty much all of the missing daily-driver commands —
  /clipboard `/paste` `/star` `/stars` `/unstar` `/quote` `/show`
  `/recents` `/session-info` `/audit-export` `/agents-list`
  `/agent-run` `/draft` `/memory-import` `/shell` `/grep` `/web`
  `/preview` `/preview-tail` `/file-tree` `/file-create` `/open`
  `/run` `/package` `/diff-stat` `/git-branch` `/commit-message`
  `/list-providers` `/list-models` `/list-modes` `/mode-info`
  `/help-search` `/info` `/dashboard` `/uptime` `/about` `/welcome`
  `/last` `/share` `/notes` `/history-search` `/quick` `/resume`
  `/retry` `/scope` (persistent) `/version-json` `/count-tokens`
  `/env` `/env-set` `/prefs` `/theme` `/bell` `/verbose-errors`
  `/perms` `/mcp-status` `/mcp-restart` `/audit-clear`
  `/clear-history` `/clear-all` `/tools` `/search-tools` `/cost`
  `/restart` `/chat-info` `/shortcut-help`
- Prefix-matching dispatcher — `/prov` runs `/provider` when
  unique; ambiguous prefixes list candidates instead of "Unknown".

### Visual / rendering
- Markdown rendering now covers block forms — `# heading`,
  `## h2`, `### h3`, `- bullet`, code fences with rounded border.
  Inline rules (**bold**, _italic_, `code`) still apply inside
  paragraphs and bullet bodies.
- Per-language regex syntax tinting in `/preview` /
  `/preview-tail` (ts / js / py / go / rs / sh) — magenta
  keywords, green strings, yellow numbers, gray comments. Pure
  ANSI; zero runtime deps.
- Hint bar gains a context-budget bar (▰▰▰▱▱) + last-turn
  duration line below the prompt.
- Tool cards flip to ⟳ spinner + elapsed seconds after 2s.
- Welcome card shows the active chat id when persistence is up;
  recent chat sessions replace the git-log fallback for
  "What's new"; loaded-CLAUDE.md/AGENTS.md detection.

### Subsystems & safety
- HookManager / DNAScanner / SpendManager / SkillLoader /
  SnapshotStore / LLMAuditLog all wire into the bridge so their
  slashes (`/hooks` `/dna` `/spend` `/skills` `/snapshot` /
  `/audit-*`) have a real backing implementation.
- Secret-in-prompt regex — 8 patterns (Anthropic / OpenAI / Groq /
  OpenRouter / GitHub / AWS / Google / PEM); blocked messages
  name the category, never echo the secret. Opt-out via
  `/prefs set allow-secrets on`.
- @-mention path-traversal guard — `expandMentions` returns
  rejected tokens, App surfaces them in yellow.
- /yolo guardrail — bare `/yolo` warns, `/yolo confirm` flips.
- Crash dump JSONs at `~/.vellum/cli/crashes/<iso>.json`.

### Sub-commands
- `vellum mcp <list|add|remove>` — manage `.vellum/mcp.json`
- `vellum keys <list|set|unset|show>` — manage secrets.json
- `vellum upgrade` — npm-based self-update
- `vellum config <list|get|set|edit|keys>` — merged config
- `vellum doctor --fix` — auto-repair (mkdir / chmod 600 /
  better-sqlite3 rebuild / corrupted history.json prune)

### Tests
- 407 node tests now pass (up from 357 at the loop start).
- New coverage for secret-store, provider-catalog, prefs-store,
  scope-store, syntax-tint, Markdown renderer, the full
  switching-slash dispatch surface (compact / agents / archive /
  tools / agent-run / snapshot / rewind / replay / undo).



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
