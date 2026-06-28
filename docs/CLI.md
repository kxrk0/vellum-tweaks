# Vellum Code CLI

Interactive terminal companion to the Vellum Code desktop app — same
agent loop, same provider mesh, same tools, just rendered through Ink
instead of Electron.

## Install

The bin alias ships with `vellum-code`'s npm package. From the project
root:

```sh
cd vellum-code
npm install
npm link --ignore-scripts
```

`--ignore-scripts` skips the Electron postinstall rebuild, which is
unnecessary for the CLI. After this, `vellum` is on your PATH from any
directory.

If you cloned to a different machine and `npm link` reports a missing
PATH entry, append `%APPDATA%\npm` (Windows) or `~/.npm-global/bin`
(POSIX) to your user PATH.

## Provider keys

API keys come from env vars:

| Provider     | Env var                |
| ------------ | ---------------------- |
| `anthropic`  | `ANTHROPIC_API_KEY`    |
| `openai`     | `OPENAI_API_KEY`       |
| `google`     | `GEMINI_API_KEY`       |
| `openrouter` | `OPENROUTER_API_KEY`   |
| `groq`       | `GROQ_API_KEY`         |
| `deepseek`   | `DEEPSEEK_API_KEY`     |
| `ollama`     | (none — local)         |

Run `vellum doctor` to see which keys are currently set.

## Sub-commands

```sh
vellum                                  # interactive REPL (resumes last chat)
vellum chat [--resume <id>] [--new]     # explicit chat sub-command
vellum task <prompt>                    # single-shot non-interactive run
vellum --task <prompt> ...              # legacy alias, preserved verbatim
vellum serve [--port 3839]              # standalone HTTP API server
vellum doctor                           # health snapshot (versions, paths, db)
vellum rebuild                          # rebuild better-sqlite3 for host Node
vellum --version | -v                   # print version + exit
vellum --help    | -h                   # this help
```

Global flags accepted by every sub-command:

- `--provider <id>` — provider id (anthropic / openai / …)
- `--model <id>` — provider-specific model identifier
- `--workspace <path>` — workspace root (default: cwd)
- `--mode <name>` — `ask` / `plan` / `agent` / `agent-yolo` / `multitask`
- `--json` — emit AgentEvent JSON-lines on stdout (single-shot only)
- `--no-color` — disable colours (also honours `NO_COLOR`)

## REPL controls

- **Enter** submits the prompt; **Shift+Enter** newline (when supported)
- **Ctrl+C** aborts the active turn; double-tap to exit while idle
- **↑/↓** scroll prompt history (persisted at `~/.vellum/cli/history.json`)
- **`/`** opens the slash dropdown (Tab to insert, Up/Down to navigate)
- **`@`** opens the file-mention dropdown
- **Esc** dismisses an open dropdown

## Slash commands

`/help` inside the REPL renders the live list grouped by tag.
`/help <tag>` filters; `/help-search <q>` fuzzy-matches across
names + descriptions. Prefix typing auto-runs the unique match
(e.g. `/prov` → `/provider`); ambiguous prefixes list candidates.

- **core** — `/help` `/help-search <q>` `/exit` `/quit` `/clear` `/reset` `/abort` `/compact` `/login` `/replay` `/retry` `/undo` `/quick <p>` `/clipboard` `/paste` `/thinking <on|off>` `/multi` `/single` `/draft` `/info` `/dashboard` `/welcome` `/about`
- **mode** — `/provider [id]` `/model [id]` `/mode [name]` `/ask` `/agent` `/yolo [confirm]` `/plan` `/key <prov> [value]` `/keys` `/list-providers` `/list-models [id]` `/list-modes` `/mode-info`
- **session** — `/sessions` `/recents` `/session-info <id>` `/find <q>` `/title <text>` `/jump <id>` `/clone-chat` `/star [note]` `/stars` `/unstar <n>` `/quote <idx>` `/show <tool-id>` `/export <md|json>` `/snapshot` `/snapshots` `/rewind <id>` `/archive` `/sessions-archive-old [days]` `/resume` `/last [N]` `/share [N]` `/scope [text|clear]` `/notes [text]` `/history-search <q>`
- **workspace** — `/cwd` `/tree` `/workspace <path>` `/workspace-info` `/workspace-history` `/init-agents` `/shell <cmd>` `/grep <pattern>` `/preview <path>` `/preview-tail <path> [N]` `/open <path>` `/file-create <path>` `/file-tree [depth]` `/dna`
- **git** — `/diff` `/diff-file <f>` `/diff-stat` `/git <args>` `/git-log` `/git-tag` `/git-branch <name>` `/git-restore <f>` `/branches` `/branches-merged` `/push` `/auto-commit [scope]` `/commit-message` `/changelog` `/touched [ref]` `/web <url>`
- **build** — `/types` `/lint` `/test` `/run [script]` `/package`
- **metrics** — `/usage [--json]` `/spend [--json]` `/cost` `/spark` `/profile` `/context` `/api-keys` `/count-tokens <text|@path>` `/chat-info`
- **plugins** — `/plugins` `/agents` `/agents-list` `/agents-kill [id]` `/agent-run <type> <prompt>` `/recipes` `/run-recipe <id>` `/save-memory <text>` `/list-memory` `/forget <id>` `/memory-import <path>` `/skills` `/hooks`
- **system** — `/doctor` `/setup` `/restart` `/env` `/env-set <NAME> <V>` `/perms [allow|deny <tool>]` `/prefs [set …]` `/theme <name>` `/bell <on|off>` `/verbose-errors <on|off>` `/mcp-status` `/mcp-restart <name>` `/audit-clear` `/audit-export <json|csv>` `/tools [capability]` `/search-tools <q>` `/clear-history` `/clear-all confirm` `/uptime` `/version-json` `/shortcut-help`

Mode shortcuts switch in place via `agent.updateDeps()`; the hint bar
reflects the change immediately. Total registry is ~110 entries —
`/help` is the canonical source.

## @-mentions

Typing `@<partial-path>` after a space (or at start of message) opens
the file picker. Tab inserts the highlighted file as `@<path>`, which
the bridge expands into an `[Attached files]` preamble on submit. The
agent gets the full contents inline (64 KB cap per file) plus the
original message.

## Persistence

Chat history persists at `~/.vellum/cli/vellum.db` (SQLite via
`better-sqlite3`). On launch, the last-active chat for the current
workspace auto-resumes; pass `chat --new` to force a fresh session.

**SQLite ABI note.** `better-sqlite3` ships with a native binding
compiled for the desktop Electron app's Node ABI. The host Node you
run `vellum` from likely has a different ABI, so persistence may
fail at boot. `vellum doctor` flags this; `vellum rebuild` fixes
the CLI side. Re-running `npx electron-builder install-app-deps`
restores Electron ABI for the desktop app — they're mutually
exclusive until prebuilt artefacts ship for both.

## MCP servers

`.vellum/mcp.json` at workspace root (or `~/.vellum/cli/mcp.json` for
global) is loaded headlessly on launch. Tool counts surface in the
welcome card. Crash recovery, status feedback, and per-server restart
all share the desktop app's `MCPManager` code path.

## Plugins

`~/.vellum/cli/plugins/<id>/` directories with a `vellum-plugin.json`
manifest are picked up at launch. Both v1.5 declarative tools and v2
worker_threads scripts work in the CLI.

## Troubleshooting

- **Welcome card looks broken on cmd.exe** — codepage isn't UTF-8.
  Run `chcp 65001`, or use Windows Terminal / VS Code's integrated
  terminal which set UTF-8 automatically.
- **"Missing env var: …"** — set the appropriate `*_API_KEY` env var
  for the provider, or `--provider ollama` for local (no key).
- **Ink raw-mode error** — running `vellum chat` outside a TTY (piped
  input) is blocked. Use `vellum task <prompt>` for non-interactive.
- **Unhandled rejection messages on stderr** — the bridge surfaces
  swallowed promise errors so they don't vanish silently. If they
  reproduce, capture with `vellum --task "..." --json 2>err.log` and
  open an issue.

## Single-shot mode (`vellum task`)

```sh
vellum task "list files in src/main/agent" \
  --provider anthropic --model claude-sonnet-4-6
```

- Default mode is `ask` — read-only tools, every write rejected
- `--mode agent` enables write tools with auto-apply (no diff prompt
  in non-interactive mode)
- `--json` emits one JSON line per `AgentEvent` — pipe to `jq` for
  structured processing
- Exit code: 0 on `turn-end`, 1 on `error` / missing env var

## Roadmap

- Phase 8: multi-step recipe runner, hook firing parity, plugin install via slash
- Phase 9: dual-prebuild bundling so `vellum chat` persistence and the
  desktop app coexist without rebuild swaps
- Phase 10: kitty/iTerm graphics protocol image attachments
