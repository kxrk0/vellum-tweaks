# CLAUDE.md — vellum-code

The authoritative guide to this repository: where each thing lives and which
rule bites. There is no sub-project — the old `vellum-code/` directory is
gone; this repo is the whole product.

`AGENTS.md` is the short version (commands, rules, traps) and does not repeat
the map below. `docs/engineering-log.md` is the long one: WHY each thing is the
way it is — what broke, what was measured, which mutant survived — kept
verbatim under the same headings as here. A line ending `…→ log` has more
there. Both this file and `AGENTS.md` are read into this app's own system
prompt every turn, so this file holds rules and the map, never stories: a fix
records its history in the commit message and the log, and states here only
the rule it leaves behind. `docs-numbers.test.ts` holds the size. Prefer the
code over either file when they disagree; the log is not gated.

## What this is

**Vellum Code** — agentic AI coding companion. Standalone Electron app
(no VSCode dependency despite the stale README). `package.json` v0.4.12,
MIT licensed, single-instance, frameless 1320×860 dark window
(`#101010`, the pre-paint colour `theme-mirror.test.ts` holds against
`--bg-base`), HashRouter renderer. Bin alias `vellum` → `bin/vellum-cli.mjs`.

Two distribution targets: Electron desktop app (Hub UI) **and** the
Vellum Code CLI (the bin alias) — a full interactive ink TUI
(`vellum chat`, the default) plus task/serve/doctor/mcp/keys/config
sub-commands. See the **CLI** section at the bottom.

## Commands

| Script | What it does |
|---|---|
| `npm run dev` | electron-vite dev — renderer on `:5173`, devtools detached |
| `npm run typecheck` | `tsc --noEmit` × 2 (`tsconfig.node.json` then `tsconfig.web.json`) — the type half of correctness, not the whole of it |
| `npm run check:bundle` / `:i18n` / `:contract` / `:deps` | The four gates CI runs beside the tests. `check:bundle`: renderer bundle budget. `check:i18n` (`scripts/check-i18n-coverage.mjs`): a RATCHET — fails when a component not on `scripts/i18n-allowlist.json` carries hardcoded user-visible English; key parity across the 11 locales is `i18n/i18n.test.ts`, and whether a key a component asks for exists is `i18n/keys-exist.test.ts`. `check:contract`: the only thing comparing the preload bridge against the renderer's hand-written mirror — a green typecheck with a red contract still breaks at runtime. `check:deps`: BOTH directions — every package main/preload imports is a production dependency, and every dependency is named somewhere outside prose (the corpus is every tracked file, because fonts arrive by CSS `@import`). …→ log |
| `npm run lint` / `lint:fix` | ESLint on `.ts,.tsx` (working `.eslintrc.cjs`) |
| `npm test` | Vitest node env — picks up `src/main/**` + `src/shared/**` tests. Goes through `scripts/run-tests.mjs` (hard wall clock + survivor sweep, see below) |
| `npm run test:web` | Vitest jsdom — `src/renderer/**` tests (the node config doesn't have `localStorage`) |
| `npm run eval -- --provider <p> --model <m>` | Eval harness. `--max-usd <n>` is a hard cap (`scripts/eval-budget.mjs`): no run starts without room for the dearest so far, a live run is cut before a turn that would cross it (marked `CUT`, never a pass), cache reads and child agents priced in. `tool-called` means the tool RAN, not that the model reached for it: a refused call also emits `tool-execute-start`, so checks read `toolOutcomes` (name, isError, errorKind, first line) beside `toolNames`. …→ log |
| `node scripts/mine-transcripts.mjs` | Reads the archive back: pairs `tool_use` with `tool_result` by id across every database this machine has (`archiveSources`; `--db` means exactly one), names what each call aimed at, and reports walls (repeated failure shapes, each with the date last hit — check the date before chasing one), abandoned failures (named, dated) and error kinds (per BUILD: an archive older than `tool_outcomes` says so). Sequence facts are computed per conversation, never across them. `reportLines` is the pure, gated half. …→ log |
| `npm run test:guardrail` | Proves the wrapper still catches a hung run and an orphaned process, using the deliberately broken fixtures in `scripts/guardrail/` |
| `npm run test:e2e` | Playwright (`e2e/app.spec.ts`) |
| `npm run build` | typecheck → `electron-vite build` → `out/` |
| `npm run build:win` / `:mac` / `:linux` / `:all` | electron-builder installers into `release/` |
| `npm run release` | changelog → build → `electron-builder --win --publish never` → `scripts/publish-release.mjs`, which signs each installer into its feed with the key at `~/.vellum-release/update-signing-key.pem` (`scripts/update-signing.mjs`; refuses without it — never regenerate it, installs trust the old one), scp's the artifacts to the update feed (installer → blockmap → `latest.yml` **last**) and checksums each one. There is no `build:win:publish`: the generic provider is download-only, so `--publish always` uploads nothing |

Single test file: `npx vitest run <path>` (add `--config vitest.web.config.ts` for renderer tests). Single test by name: `... -t "name"` — exposed as the `/test-name <pattern>` slash.

## Architecture — three processes

Standard Electron split:

- **`src/main/`** — Node side. Owns every long-lived service, every filesystem
  operation, every provider call, the SQLite database, and every IPC handler.
  `src/main/index.ts` is the orchestrator: it imports ~60 subsystem modules,
  instantiates singletons in dependency order, calls `registerXHandlers(...)`
  for each, and wires hot-reload callbacks via `workspace.setRoot()`. **All
  boot logic lives in this file** — if a handler isn't registering, this is
  where to look.
- **`src/preload/index.ts`** — `contextBridge.exposeInMainWorld('api', { ... })`.
  `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`,
  `webSecurity: true`. The renderer reaches main **exclusively** through
  `window.api.*`. 1.7 K lines, mirrors the IPC namespaces.
- **`src/shared/`** — `ipc-channels.ts` (the `IPC` constant: 73
  top-level namespaces × N channels each) and `types.ts` (~3.0 K lines
  of DTOs shared across the boundary). Path alias `@shared/*`.
- **`src/renderer/src/`** — React 19 + Tailwind + Zustand. Aliases
  `@renderer/*`, `@shared/*`, `@/*` → `src/renderer/src/*`. **Never**
  imports `electron` / `fs` / `child_process` directly.

### IPC discipline — non-negotiable

- New channel? **`IPC.Foo.Bar = 'foo:bar'`** in `ipc-channels.ts` first.
  No magic strings in handlers or preload.
- New `window.api.foo.bar(...)` method? Mirror it in `preload/index.ts`
  **and** in `renderer/src/lib/host.ts`'s hand-written interface. The
  preload's `typeof api` is exported but the renderer uses its own
  hand-written `VellumCodeApi` interface — **these can drift silently
  unless you update both.** Type-check won't catch it.
- New shared DTO? Add to `shared/types.ts`, import on both sides.
  `types-reachable.test.ts` fails on an exported type named nowhere, and
  `export-reach.test.ts` on an exported function/const/class named nowhere
  (comments stripped; own-file use counts). …→ log

## Main process — subsystem map

Each subdirectory below owns a subsystem. Most expose one or two
classes + register their IPC handlers via a function called from
`main/index.ts`. The summary is one-line "what does this do" so you
know where to look.

### Agent + prompts
- `agent/agent.ts` — `Agent` class, the single-session controller. …→ log
- `agent/agent-defs.ts` — `AgentDef` static catalogue + custom-agent loading (frontmatter + body parser). The prompt builder lists the catalogue to the model as `## Available agents`, in modes with the `subagent` capability. …→ log
- `agent/claudemd-loader.ts` — global + ancestor + project + local cascade for
  `CLAUDE.md` **and** `AGENTS.md`; chokidar watcher; emits to system prompt.
  Both CLI paths load it (`AgentDeps.claudemd`). No cap on size, on purpose —
  the cost is measured instead (`vellum doctor`'s `prompt` row). …→ log
- `agent/compactor.ts` — auto-compact when context fills, at `min(0.75, 150000/window)` (`AUTO_COMPACT_CEILING_TOKENS`): On a 1M-context model the threshold is 15%; on 128k the ratio decides. Both tiers report casualties: `pruneToolResults` returns `forgottenReads` and `forgottenSkills`, and the Compactor tells the file-state tracker and `Agent.forgetSkill` — content the model no longer holds must not vouch for read-before-edit or a skill gate. The exception is each skill's NEWEST `run_skill` body, which the tier-1 prune and the prune-only compaction keep whole (`keepLatestSkillBodies`): it is the protocol the task runs under. A summarising compaction discards it and forgets the skill. `skillsRun` is NOT revoked (compaction does not remove a capability), and a skill the model REFUSED stays marked. …→ log
- **Skill state is derived from the history, not carried beside it.** `skillsRun` / `skillsLoaded` are rebuilt from the replayed transcript when `ensureAgent` rebuilds an agent. …→ log
- `agent/file-state-tracker.ts` — read-before-edit invariant. Tracks file
  content snapshots. Module registry + `invalidateAllFileState()` —
  SnapshotStore.restore fires an onRestore hook (wired in main/index) that
  marks every tracked path stale on every live tracker (`markAllStale`,
  snapshots kept — edits re-read from disk). `forget` is the stronger
  neighbour, used by the Compactor: stale means "the bytes moved under us" and
  keeps the snapshot, forget means "the model no longer has the content" and
  drops it so `hasBeenRead` goes false. …→ log
- `agent/file-watcher.ts` — `FileStateWatcher` for the external-change guard in the diff overlay. `start()` returns before chokidar is watching; `ready()` is the promise that says the guard is live. …→ log
- `agent/modes.ts` — the `MODES` map, FOUR modes: `ask` / `agent` / `design` / `debug`. Only `agent` and `design` carry the `subagent` capability, which is what decides whether the `## Available agents` block appears at all. `getMode(id)` answers an unknown id with `DEFAULT_MODE` (`agent`), never null — so `/mode <name>` validates before switching and `setMode` refuses by name. `design` is not offered on the CLI (its tools are stripped there). `debug` is an evidence protocol, and the harness holds its last step: a debug turn that ends with `vellum-debug` lines in the files it wrote gets them handed back once, by path and line (`agent/debug-mode.ts`). **ModeId is hand-mirrored in FOUR places**: `agent/modes.ts` + `shared/types.ts` + renderer `lib/types.ts` + `cli/types.ts` — and the fourth is not a mirror but a deliberate NARROWING to `ask | agent | debug`. The desktop's `/plan` is a PERMISSION-mode action (`enterPlanMode()`); `/agent` and `/design` are `changeMode`. …→ log
- `agent/subagent-manager.ts` — multitask-mode parallel child agents. `new_task` spawns them; `SubagentRow` renders inline in the timeline. Dispatch nests ONE level: a child whose mode carries `new_task` gets a manager of its own (`MAX_SUBAGENT_DEPTH` 2), which may send only read-only children (`isReadOnlyToolSet`), at most `NESTED_DISPATCH_BUDGET` (4) per child; the whole tree shares one session registry, so the renderer's list is never overwritten by a level, and a grandchild renders under its parent's step inside the child's row. `sanitizeModelOverride` drops a `model` that names an agent type (the type repeated) or says `default`, and inherits instead; `inherit`/`fast` keywords survive. A literal model the active provider does not list inherits the parent's (`modelKnownTo`) rather than dispatch a child that dies on a 404. `narrowToolsForAgent` applies a def's `tools:` allowlist but always keeps `interact` tools (`attempt_completion`, `ask_followup_question` end a turn). …→ log
- `agent/prompts/families.ts` — the behaviour contract, written THREE ways. `familyForModel()` (providers/model-profile.ts) picks `anthropic` (terse, no worked examples, no tool-name warnings — Claude degrades when over-specified), `openai` (explicit step order, shown output shape), or `generic` (everything spelled out + exact tool names + one call per message — the open-weights tier). A prompt claim about tool names must stay TRUE against `TOOL_ALIASES` — aliases like `Write`/`Bash` work — and `alias-truth.test.ts` holds that seam. …→ log
- `agent/prompts/base.ts` — blocks every family shares verbatim so they cannot drift: identity, shell-is-a-tool, read-before-edit, honesty contract, completion discipline, stop conditions, explore delegation, and durable memory via `AGENTS.md`.
- `agent/prompts/system.ts` — **split in two, and the split is load-bearing.**
  `buildSystemPrompt(args)` is the CACHEABLE half: family contract + mode
  addon + workspace path + installed skills + DNA + CLAUDE.md/AGENTS.md
  fragments + memory digest + taste.md. It is byte-identical for the life of a
  session. Per-turn facts (rules, live preview, working set) ride in the
  VOLATILE half, appended to the last message. …→ log
- `agent/prompts/tasks.ts` — the model calls that are NOT the agent loop: `COMPACTION_SYSTEM` + `buildCompactionPrompt` (named sections; **State** is the one the next agent acts on) and `TITLE_SYSTEM` + `buildTitlePrompt` (mirrors the user's language, bans the "Analyzing…" openers, examples in EN + TR). …→ log
- `agent/side-question.ts` — `/btw` (`IPC.Chat.SideQuestion`): the agent's history READ as text (tool output left out, newest kept), redacted, under the spend limit, one audit row, answered by the fast model with no tools — and written into nothing. The answer docks on the composer (`SideAnswerDock`), scoped to the chat it was asked in. Provider failures are worded and classified by `agent/provider-error.ts`, the one place for both.
- `agent/textual-tool-call.ts` — recovers a tool call the model TYPED in its chat template's syntax instead of streaming a native one (Gemma 4 over Ollama Cloud: `<tool_call:execute_command{command:<|">…<|">}<tool_call|>` and `<call:write_to_file content:<|">…<|">,path:<|">x<|">/>`). …→ log
- Turn-recovery ladder in `agent.ts` runLoop: `max_tokens` cutoff → auto-continue nudge; `MidStreamError` after visible output → partial salvaged into history (hard-steer salvage shape) + continue nudge — both share `MAX_TRUNCATION_CONTINUES = 3` and emit `user-injected {auto: true}` (rendered as a centred "auto" system note, never a user bubble; live-session only). …→ log

### Providers
- `providers/types.ts` — canonical `Provider` interface + `ContentBlock` union (text / thinking / tool_use / tool_result — **Anthropic shape is canonical**). `StreamRequest.effort` comes from `/effort` (desktop app setting, CLI pref, `vellum task --effort`, eval `--effort`; the values are the one list in `shared/reasoning-effort.ts`), read per request through `AgentDeps.effort`; unset sends nothing. `anthropic.ts` maps it to the thinking budget (`low` = none, `medium` 4k, `high` 12k); an OpenAI-compatible provider sends it only through a verified `effortParam` (today Ollama's `reasoning_effort`), and `Provider.honoursEffort` is held equal to `EFFORT_HONOURED_BY` by `reasoning-effort.test.ts`. There is no composer control. Usage contract: `inputTokens` is every prompt token billed, cache included; `cacheReadTokens` is a SUBSET of it (adapters fold to this once); an unreported counter stays ABSENT, never `0`. …→ log
- `providers/anthropic.ts` — native SDK; `AnthropicProvider`. Folds Anthropic's disjoint `input_tokens` / `cache_read_input_tokens` / `cache_creation_input_tokens` into the subset contract above; `cacheWriteTokens` rides in the audit row. …→ log
- `providers/openai-compatible.ts` — base class; `OpenAIProvider`, `DeepSeekProvider`, `OpenRouterProvider`, `groq.ts` extend it. Translates canonical shape ↔ OpenAI chat-completions.
- `providers/google.ts` — Gemini, through its OpenAI-compatible endpoint (`GoogleProvider extends OpenAICompatibleProvider`; there is no Google SDK dependency).
- `providers/ollama.ts` — Ollama CLOUD (`https://ollama.com/v1`, Bearer key): gpt-oss 120b/20b, deepseek-v3.1, qwen3-coder, kimi-k2, glm-4.6 catalog.
- `providers/registry.ts` — `getProvider(id)` factory + model metadata. `ModelMetadata.maxOutputTokens` sets the OpenAI-compat output cap per model (`resolveMaxTokens`: request > model cap > OMITTED — never a flat default, which truncates long writes). …→ log
- `providers/json-repair.ts` — `tryRepairJson()`: conservative repairs for almost-JSON tool args from weak models (fence strip, object extraction, trailing commas, stack-ordered completion of truncated output; every candidate JSON.parse-validated, mismatched brackets refused). `parseToolArgs(raw)` is the whole decision and BOTH providers call it: well-formed, repaired, or truncated (refused as `TRUNCATED_ARGS_KEY`, not reported as bad JSON); a non-object parse is refused. …→ log
- `providers/fast-model.ts` — separate cheaper model handle (commit messages, titles). Haiku → gpt-4o-mini → `pickCheapestDependable` on the current provider, which SKIPS free-tier slots (`isFreeTierModel`). …→ log
- `providers/retry.ts` — `withRetry()` + `streamWithRetry()` for 429/502/503/504 + network-layer errors. 3 retries, 1s → 2s → 4s backoff. Pre-stream only — mid-stream errors wrap in `MidStreamError` to prevent duplicate output. `isBillingProviderError` (a 402, or a 429 naming the account with no stated wait) is never retried, fails over and audits as `billing`; the index pipeline stops a walk at the first one. Every classified failure (`PROVIDER_ERROR_KINDS` in `shared/types.ts`) rides the `error` event with its provider, and the chat's error row says it in the reader's language with the one action that fits: settings for a key or local-only, another model for an empty account or a missing model, Retry otherwise.

### Persistence
- `persistence/db.ts` — `getDb()` returns the singleton `better-sqlite3` handle. `vellum.db` in `userData`. Migration is idempotent. Creates `chats`, `messages`, `messages_fts` (FTS5), `snapshots`, `vec_index`, etc. `persistence/reclaim.ts` runs at open and BEFORE the backup: a full `VACUUM` once (converting to `auto_vacuum = INCREMENTAL`), `incremental_vacuum` after; `shouldReclaim` needs both a 32 MB floor and a 25% free share; it never throws. …→ log
- `persistence/chat-store.ts` — `ChatPersistence`. `createChat`, `appendMessage`, `loadHistory`, `listAllChats`, `listChats(workspaceId)`, `searchChats(query, limit)` (FTS5), `forkChat(srcId, throughIdx)`. A fork copies the side tables (`ui_meta`, `tool_outcomes`) with the messages, since it keeps the same `tool_use_id`s. …→ log
- `ipc/secrets.ts` — the six channels the renderer may use, and **none of them returns key material** (a renderer XSS could otherwise read every key): writes answer a boolean, reads answer WHICH providers are configured. The real key is read from `SecretStore` in main. …→ log
- `secrets.ts` — `SecretStore`. DPAPI (Windows safeStorage) at rest. Per-provider + per-workspace key tiers. Generic key/value too (legacy Tavily, etc.). The CLI's equivalent is `cliSecretStore()` over `~/.vellum/cli/secrets.json`, exposing only the two methods tools use. …→ log

### Workspace + filesystem
- `workspace/service.ts` — `WorkspaceService`. …→ log
- `workspace/canonical-root.ts` — ONE spelling per folder. `setRoot` and `workspaceIdFromPath` canonicalise (`path.resolve`, plus drive-letter case on Windows — the platform is a parameter, not a `process.platform` branch), because the root string IS the project's identity for metrics, chats, memory and the index. `ToolMetricsStore.mergeSpellings` folds old split buckets; chats, memory and the index are not migrated. …→ log
- `editor/diagnostics-bridge.ts` — Monaco markers ↔ main. Round-trips via the renderer because LSP markers live in Monaco state.

### Diff approval
- `diff/queue.ts` — `DiffApprovalQueue`. Every `write_to_file` / `replace_in_file` pauses here. Permission-engine-gated (mode `accept-edits` auto-approves edits, `ask` confirms). Surfaces `IPC.Diff.Request` to renderer; response decision drives apply / edit / reject.

### Tools — seventeen, on purpose

A long tool list competes for attention. Shell wrappers are gone —
`git diff` and `npx tsc --noEmit` are one `execute_command` away. **The bar for
a new tool: why can't the shell do it?** `registry.test.ts` enforces the
ceiling. …→ log

Measured cost of the seventeen: **14.12 KB of definitions ≈ 3,616 tokens on
every request**, the single largest block of the per-turn floor.
`size.test.ts` prints it on every run, fails past 20 KB, and holds this number
to within 0.15 KB. …→ log

- `tools/registry.ts` — the 17-entry `ALL: Tool[]`. `getAllTools(mcpManager?)` merges static + plugin + MCP-bridged. `toolsForMode(mode)` filters by capability.
- `tools/types.ts` — `Tool` contract + `ToolContext`. Every declared `ToolContext` field must be read by a tool (`context-fields.test.ts`) and every `AgentDeps` field by something (`deps-fields.test.ts`) — no dead sockets. Most fields are optional; see **Optional deps are silent** below before reaching for one. …→ log
- `tools/file-ops.ts` — `read_file`, `write_to_file`, `replace_in_file`
  (SEARCH/REPLACE blocks, or an `edits` array). **The read budget:** without an
  explicit range `read_file` returns `DEFAULT_WINDOW_LINES` (500), then an
  exact resume line and — when a language server can supply one — the file's
  outline (`LspHost.outline`, selected by `tools/outline-view.ts`: landmarks of
  the part the window LEFT OUT, in file order, both ends pinned). An explicit
  range lifts the ceiling to `MAX_WINDOW_LINES` (2000). Line numbers are
  padded only to the widest number shown (`tools/line-gutter.ts`). `symbol`
  reads one function/class/method by name instead of a range
  (`tools/symbol-range.ts`, over the outline's `endLine`); a bare name shared
  by two symbols is a question, answered with the qualified names. A failed
  SEARCH names the one line that drifted (`firstDivergence`), aligned on the
  same first non-blank line `nearestRegion` uses. An applied edit echoes the
  changed lines as the file now numbers them (`tools/edit-echo.ts`), so the
  model does not re-read to check. …→ log
- `tools/search.ts` — `list_files`, `search_files`. …→ log
- `tools/semantic-search.ts` — `search_code`: embedding search over the workspace index, wired through `ToolContext.semanticSearch` (assembled in `agent.ts` from `vectorStore` + `indexEmbedder`). It exists because a weak model writes bad regex. An index that cannot be BUILT is a different answer from an empty one: `failure` carries the pipeline's reason to the model. …→ log
- `tools/exec.ts` — `execute_command` (PTY via TerminalManager, 10-min
  timeout). **The replacement for every removed wrapper.** `background:
  start|output|stop|list` runs a process with no exit (dev servers). It
  declares `required: []` on purpose (a `session_id`-only stop is valid), and
  `misplacedBackgroundAction` repairs `{command: "stop", session_id}` into the
  background action — only with a `session_id`, only an exact whole-command
  match, never over an explicit `background`. …→ log
- `tools/trim-output.ts` — `exceedsBudget` (32 KB OR 2000 lines) + `truncateToolOutput`. A failing test/build run (`findFailureRegions`: vitest/jest/tsc/npm/pytest/go/rustc, anchored to line starts) keeps banner + every failure ±6 lines + summary; anything else gets head-and-tail. …→ log
- `tools/output-store.ts` — `ToolOutputStore`. Writes an overflowing result to `userData/tool-output/` before trimming and names the file in the preview, so the hidden middle is recoverable. All three hosts have one; without it trimming keeps nothing. …→ log
- `tools/plan-tool.ts` — `update_plan`, the model's task list: the COMPLETE list each call, pending → in_progress → completed. `agent.ts` keeps the last list (`plan`), the recap reports it, and a turn that ends with open steps gets them handed back once (`buildPlanNudge`, `planNudged`). …→ log
- `tools/sessions-tool.ts` — `sessions`: list / read / search / send / delete over the app's other chats, through `SessionControl`. `tools/session-reader.ts` is the shared read half; the CLI REPL binds a real control (typed `const sessionControl: SessionControl`, so an omitted member is a compile error), refuses `send` by name, and deletes through `cli/bridge/session-remove.ts` (blobs before rows). `vellum task` carries no `sessions`. …→ log
- `tools/subagent-tools.ts` — `new_task`. Dispatches `explore` (read-only
  survey) or `general-purpose`. …→ log
- `tools/skill-tool.ts` — `run_skill`. RETURNS the resolved skill text; it does not execute it. `SkillExecutor`'s inline path starts a fresh turn, and calling that from inside a tool would re-enter the loop already running.
- `tools/web-tools.ts` — `web_search`, `web_fetch_markdown` (Readability). A bot challenge is a refusal, not an empty result — DuckDuckGo serves it with HTTP 202, so it is detected by content, not `res.ok`. …→ log
- `tools/browser-tools.ts` — `take_screenshot` and **`browser`**, which is ONE
  tool with an `action` enum (`navigate`, `click`, `type`, `press`, `scroll`,
  `read`, `screenshot`, `eval`, `wait_for`, `back`, `forward`, `reload`,
  `state`) driving the Browser tab the user can see. …→ log
- `tools/interaction.ts` — `ask_followup_question`, `attempt_completion` (terminal — they stop the loop).
- `tools/plugin-tool-builder.ts` — wraps plugin `contributes.tools` into native Tool objects (shell template + worker_threads JS). Its sibling `skills/skill-tools.ts` (`buildSkillTool`) builds a skill's `tools:`; both report through `tools/command-tool-result.ts`, where a non-zero exit and a timeout are `exit`, not `fault`. …→ log
- `tools/mcp-bridge.ts` — `mcpToolsAsVellumTools(mcpManager)` — adapts MCP tools on demand. Mode capabilities apply to MCP tools too: `ask` allows `mcp-read` and not `mcp-all`. …→ log
- `tools/validate-input.ts` — the ARGUMENT half of `tool-name.ts`. `repairNearMissFields` renames a key in two passes: an ALIAS (`ARG_ALIASES` in `agent/tool-aliases.ts`: `file_path`→`path`, `cmd`→`command`) applies to any declared field the call lacks; a NEAR MISS (spelling) only to a `required` field, and an ambiguous one is refused. Never overwrites a field the call already has. …→ log
- `tools/tool-name.ts` — `sanitizeToolName` / `isLegalToolName`: every provider demands `^[a-zA-Z0-9_-]{1,64}$` over the WHOLE tools array, so ONE illegal name fails the turn (MCP names become `mcp__server__tool`). …→ log

**Removed, subsystems intact.** The subsystems behind the removed tools —
`GitService`, `SnapshotStore`, `VectorStore`, `BackgroundManager`,
`MemoryStore` and the rest — still serve the UI and the main process; only
the tool surface shrank. …→ log

**Renderer tool-name sets are not dead code.** `lib/tool-wording.ts`, `ExploreGroup`,
`MessageBubble` and friends still name removed tools; archived transcripts
replay through those sets, so a chat from before this change still renders.

### LSP
- `lsp/lsp-host.ts` — `LspHost`. Owns either a TypeScript tsserver or an LSP
  client over stdio depending on the language. Public API: `start(root)`,
  `stop()`, `rebind(root | null)`, `restart()`, `isRunning()`,
  `onMissingServer(cb)`, `onRebindError(cb)`, `workspaceSymbol(query)`,
  `outline(path, maxDepth, content?)`, `previewDiagnostics(path, current,
  proposed)`. A folder switch calls `rebind` (`lsp/rebind.ts`, serialised,
  superseded binds skipped, shared with the CLI); `restart()` means "same
  root". `outline` opens the file first — tsserver throws `No Project` on an
  unopened file. …→ log
- `lsp/lsp-client.ts` — generic JSON-RPC LSP client (`initialize`, `textDocument/didOpen`, `textDocument/definition`, etc.). `publishDiagnostics` is CAPTURED (`latestDiagnostics`, `waitForDiagnostics`, `isDocumentOpen`): to learn what is wrong with a file, change the document and wait for the next publish. …→ log
- `lsp/tsserver.ts` — `TsServerHost` — TypeScript's own protocol (faster than generic LSP for TS/JS). Defines `NavigationTree`, `DefinitionInfo`, etc. Prefers `<workspace>/node_modules/typescript`, falls back to the app's copy via `appPackageAnchor()`. `tsserverPath()` answers WHICH copy is running, null once stopped. …→ log
- `lsp/server-registry.ts` — `ServerRegistry` — language → command + args mapping (Pyright, gopls, rust-analyzer, etc.); broadcasts `MissingServerHint` when a binary is absent.

### MCP
- `mcp/manager.ts` — `MCPManager`. Loads **both** config files and merges
  them, the project winning a name clash: `userData/mcp.json` (the user's own,
  `scope: 'global'`) and `<root>/.vellum/mcp.json` (`scope: 'workspace'`).
  Secrets are referenced as `${secret:NAME}`, never written into the file. …→ log
- `mcp/catalog.ts` — `MCP_CATALOG`, recommended servers bundled with the app (today: GitHub's own hosted MCP server over Streamable HTTP). NOT the plugin marketplace — an MCP server is a config entry, not a tarball, so there is nothing to download and nothing to checksum. `entryToServerConfig` produces the `${secret:…}` shape; installs land in the GLOBAL file (`IPC.McpCatalog.Install` sets `scope: 'global'`) because an account-level server belongs to the user, not to the open folder.

### Skills + recipes + plugins
- `skills/loader.ts` — `SkillLoader`. Discovers `*.md` skill files in `~/.vellum/skills/`, `.vellum/skills/`, and plugin `skills/` dirs. Frontmatter-driven (`name`, `description`, `args`, `disable-model-invocation`). **`loadWorkspace()` answers `[]` until `setWorkspace` is called** — a loader that is built and never bound returns no project skills. It reaches the model only through `AgentDeps.skillLoader`. …→ log
- **Workspace trust gates repository skills, and says so.** A skill shipped in the opened repo is attacker-authored until the folder is trusted (`core/workspace-trust.ts`): `resolve()` leaves its `!`-blocks unrun, `toolDefsFor` and `checksFor` return `[]`, and the resolved body tells the model why. …→ log
- `skills/executor.ts` — `SkillExecutor`. Renders skill body + injects via the active agent.
- `recipes/store.ts` — `RecipeStore` + module singleton `recipeStore`. Persists to `userData/recipes/` and `.vellum/recipes/`. Schema: `{ id, name, description, source, arguments, steps, tags }`.
- `plugins/plugin-host.ts` — `PluginHost`. Reads `<userData>/plugins/<id>/vellum-plugin.json` manifests. Tracks enabled/disabled state in `plugins-state.json`. Methods: `list`, `setEnabled`, `uninstall`, `installFromDir`, `installFromFolder`, `commandContributions()` (v1.5 declarative slash), `toolContributions()` (v1.5/v2 declarative tools — `command` shell template XOR `script` ES module).
- `plugins/script-runner.ts` — `runPluginScript(scriptPath, input, timeoutMs, signal?)` — `worker_threads` Worker with `resourceLimits` (64 MB old / 16 MB young), abort signal support, structured-clone I/O.
- `plugins/installer.ts` — `PluginInstaller` — marketplace tarball download → SHA256 verify → extract → `PluginHost.installFromDir`.
- `plugins/marketplace-fetcher.ts` — registry GET at
  `${SITE_URL}/plugins.json` + a 30-min cache. `SITE_URL` lives in
  `shared/brand.ts` — one constant, and `brand.test.ts` fails if a retired
  domain comes back. A fetch failure is reported as a failure; there is no
  bundled fallback (~~`resources/marketplace-stub.json`~~). Uses Electron
  `net.request`, so it calls `assertOutboundAllowed` itself. …→ log

### Memory + rules + hooks
- `memory/store.ts` — `MemoryStore` — per-workspace memory entries (`type: user|feedback|project|reference`). Persisted under `userData/memory-<workspace-hash>/`.
- `rules/loader.ts` — `RulesLoader` — `.vellum/rules/*.md` with frontmatter
  `paths: ['**/*.ts']` for glob-scoped activation. Rules ride in the VOLATILE
  half of the prompt. `IPC.Rules.Changed` carries `list()` (with `active` per
  entry) — the same shape `IPC.Rules.List` answers. …→ log
- `hooks/manager.ts` — `HookManager`. User automation over the 21 `HookEvent`s, which live in **`shared/hook-events.ts` as a VALUE** — the union is derived from it (`typeof HOOK_EVENTS[number]`), so an event dropped from the list is a compile error. A hook runs a shell command (or http / prompt / mcp_tool) and answers `outcome: allow | block | transform | error | noop`; only `block` stops anything. Every event fires on BOTH surfaces: the CLI fires `UserPromptSubmit` (`cli/bridge/prompt-gate.ts`, payload `{ text }`) and `SessionStart`/`SessionEnd` (`cli/bridge/session-hooks.ts`, awaited, start AFTER the prompt gate). `event-producers.test.ts` holds that each event has a producer. …→ log

### Permissions + privacy
- `permissions/permission-engine.ts` — `PermissionEngine`. `mode: ask|accept-edits|bypass-permissions|plan`. Decides whether a tool call needs approval. Org policy + workspace permission rules layer on top.
- `permissions/rules-store.ts` — `PermissionRulesStore` — per-tool allow/deny rules in TWO tiers: `userData/permissions.json` (global) and `.vellum/permissions.json` (workspace). Shape `{rules: [{pattern, effect}]}`; a deny in EITHER tier outranks an allow in either. Loading (`rules-load.ts`): a missing file is "no rules"; an unreadable one is a `failure` shown in Settings; one bad entry drops that entry only, never the file. `source` is stamped by the store, not read from the file. …→ log
- `permissions/danger.ts` — `classifyDanger`: the seatbelt that fires EVEN in bypass-permissions mode, deliberately narrow and catastrophe-class only, because a chatty gate teaches the user to click through it. It runs over the WHOLE line rather than per segment, which is what lets it see through the wrappers the rule layer cannot: `sudo rm -rf /`, `sh -c "rm -rf x"` and `find . | xargs rm -rf` are all caught. …→ log
- `permissions/egress-command.ts` — `classifyNetworkEgress`: the second seatbelt, armed only once external content is in the turn (`untrusted-sources.ts`: web, browser, screenshot, MCP results, and a subagent report that carried one via `ToolResult.untrustedSource` — framed as data on the way in; `Agent.untrustedSource`, reset per turn). Then a shell line that can carry data off the machine asks; loopback and plain `git push` are exempt. `read_file` is not a source. …→ log
- `permissions/tool-approval-queue.ts` — `ToolApprovalQueue` — non-edit tool approval surface (edits go through diff queue). Bypass mode auto-allows every ask EXCEPT a `seatbelt` one (`ToolPermissionDecision.source === 'seatbelt'`), which reaches the overlay with its `reason`.
- `privacy/privacy-manager.ts` — `PrivacyManager`. `localOnly` flag, redaction toggles, allowed-host list. Applies org policy. `redactSecrets` defaults on, and redaction runs only when a manager is present — both CLI paths build one. …→ log
- `privacy/redactor.ts` — `Redactor`. Strips API keys (`sk-…`, `sk-ant-…`), AWS keys (`AKIA…`), GitHub tokens (`ghp_…`, `glpat-…`), private keys, env-var values, emails, phone numbers.
- `privacy/egress-gate.ts` — `installEgressGate(privacyManager)`: patches `globalThis.fetch` (undici) plus node's `http`/`https` request/get, so a call to a non-allowlisted host throws `LocalOnlyError` while `localOnly` is on. It does NOT see Chromium traffic: Electron `net.request` callers call `assertOutboundAllowed(url)` themselves (a source sweep holds that), and `core/agent-view-guard.ts` asks `outboundBlocked` for the browser tools. Installs ONCE per process and re-points at the current manager. On the CLI, `cli/bridge/egress.ts` installs it and reads `.vellum/env.yaml` `allowedHosts`; `localOnlyBlock` makes the error name local-only, not the provider. …→ log
- `privacy/llm-audit-log.ts` — `LLMAuditLog`. Records every outbound LLM request (metadata only: id, ts, provider, model, chatId, in/out tokens, **cacheReadTokens**, cacheWriteTokens, redactionCount, userMessageSha256 + systemSha256, durationMs, ttftMs, status, errorKind, errorShape). Every exit of `streamTurn` that sent a request writes a row through one `recordAudit(failure?)` closure — including `stream-loop`, `stream-idle`, `silent-retry` and `mid-stream-drop` — with tokens and TTFT kept. A user's Stop is not a row. …→ log

### Spend + pulse + audit
- `shared/audit-digest.ts` — `digestRequests`, what `/requests` prints. Model failure rates only rank at `MIN_CALLS_FOR_RATE = 8` calls (smaller samples are kept, unranked, `rated: false`). Walls are real `errorShape`s only; `kinds` is the classification on its own axis; `shapeless` is a count with its newest timestamp. …→ log
- `spend/spend-manager.ts` — `SpendManager`. Daily + monthly token budgets, optional USD pricing table per model, warn at 80%, block at 100%. `SpendLimitError` thrown by `assertNotBlocked()`. Reads the audit log for usage rollups; `dailySeries(days)` powers `/spark`. The accessor is `status()` — there is no `getStatus`.
- `pulse/aggregator.ts` — `PulseAggregator`. Session info, spend, git status, LSP diagnostics, audit totals (last hour), background tasks, subagents, served ON DEMAND through `IPC.Pulse.GetSnapshot` with a 1.5s cache. It does not broadcast. …→ log
- `telemetry/tool-metrics.ts` — `ToolMetricsStore`, per-workspace AND per-model, JSON in userData. Records duration, error, error kind, and the size of the result the model received (post-trim). `hints()` turns a ≥30% FAULT rate (at ≥ `MIN_CALLS_FOR_HINT` = 8 calls) into a system-prompt line naming the failure shape. On load, `pruneVanished` drops workspaces whose directory is gone (`statSync` with `throwIfNoEntry: false` — a failed check keeps the entry) after `mergeSpellings`. It also keeps each model's HABITS (`telemetry/model-habits.ts`, per model, not per workspace): the repairs the harness made to its output, counted against its turns; a habit in one turn in eight earns that model a prompt line through `hints()`, and Settings → Providers shows the record (`ModelReportPanel`). …→ log
- `audit/exporter.ts` — `AuditExporter` — full session export (markdown / JSON), includes every tool call + diff approval.

### Indexing + semantic search
- `index/chunker.ts` — `Chunker`. Splits source files into semantically-cohesive
  chunks for embedding: brace matching and declaration patterns for TS/JS, a
  line-window fallback for everything else. NOT tree-sitter backed.
- `index/vector-store.ts` — `VectorStore`. SQLite-backed `vec_index` table; cosine similarity search.
- `index/code-search.ts` — `buildCodeSearch(store, embedder, indexFailure?)` → what `ToolContext.semanticSearch` actually runs: rank by meaning when an embedding model answers, fall back to the store's own term search when none does or when one refuses, and say which it did. `indexFailure` is a getter wired to `indexPipeline.getLastError()` on the desktop and in the HTTP runner. …→ log
- `index/pipeline.ts` — `IndexingPipeline`. Walks workspace files, chunks them, batch-embeds via configured embedder, writes to vector store. Cancellation via shared `AbortController`. `IndexStatus.lastError` carries why a pass could not run (cleared at the start of each pass); `embedderError` separately carries why a saved embedder could not be built. `index/auto-index.ts` gates the automatic starts on `.vellum/settings.json` `disableIndexing`. …→ log
- `index/embedders/auto.ts` — `resolveDefaultEmbedder(secrets)` picks the first embedder a configured key can actually build (direct OpenAI, then OpenRouter, then Ollama), rather than a fixed default that throws without its key. …→ log
- `index/embedders/openai.ts` — `text-embedding-3-small/large`.
- `index/embedders/openrouter.ts` — the same `openai/text-embedding-3-small` through OpenRouter's `/api/v1/embeddings` (OpenAI schema, 1536 dims, ~0.9 s a batch, $0.02/M tokens), for the key this machine actually has. Second in `resolveDefaultEmbedder` after a direct OpenAI key; it is what makes `search_code` and auto-context semantic on a setup with no OpenAI. …→ log
- `index/embedders/ollama.ts` — local daemon OR ollama.com. The two speak different dialects and an API key is what selects: native `/api/embeddings` + `{embedding}` + no auth for a local daemon, OpenAI-compatible `/v1/embeddings` + bearer + `{data:[{embedding}]}` + batching for the cloud.
- The index refreshes on boot and on every workspace change, and the walk is
  incremental by content hash, so an unchanged tree costs a directory walk and
  nothing else. It also follows every write inside the root:
  `WorkspaceService.onFileWritten` → `IndexingPipeline.noteWritten`, settled
  1.5 s and queued behind full walks, and only for a root a walk has finished
  over. …→ log

### Project brain — Marginalia (`.vellum/brain/`)

15 modules under `src/main/brain/` (27 files; the other twelve are their tests), its own IPC namespace
(`ipc/brain.ts`), its own CLI sub-command (`cli/sub-commands/brain.ts`), and
one block injected into the CACHEABLE half of the system prompt.

What it is: five markdown sections the repository carries with it —
`map`, `seams`, `decisions`, `pitfalls`, `symbols` (`BRAIN_SECTIONS`) — written
into `.vellum/brain/<section>.md` so they travel in a diff like anything else.
Writing is a deliberate act routed through the diff queue; nothing here commits
and nothing writes outside that one directory.

- `brain/brain-store.ts` — the store and the build. Picks distill targets
  (`MAX_DISTILL_TARGETS` 10 — the ceiling is attention, not cost: a model
  asked about forty files answers about four), falls back to a bounded scan
  (`MAX_FALLBACK_SCAN` 60) only for a project with no git history AND no
  parsable imports, and refuses a section below `MIN_CLAIMS_PER_SECTION` as a
  bad sample rather than an empty repository.
- `brain/brain-doc.ts` — the on-disk format: sections, claims, and the
  frontmatter that survives a round trip.
- `brain/anchors.ts` — every claim carries `path`, `line`, and a hash of that
  line's trimmed content, so a claim can say whether the code it was drawn from
  has moved under it. That is what keeps the document from becoming folklore.
- `brain/symbols.ts` / `survey.ts` / `purposes.ts` / `distiller.ts` — the four
  passes that turn the import graph, git churn and the files themselves into
  claims; `distiller.ts` is the only one that spends a model call, on the
  model the user is actually working with.
- `brain/notes.ts` — the per-file notes and pitfalls the turn reads;
  `read-for-turn.ts` is what `agent.ts` calls, `refresh-touched.ts` re-checks
  the claims a turn's own writes may have invalidated.
- `brain/enrich.ts`, `workspace-facts.ts`, `model-call.ts`, `map-age.ts` — the
  supporting cast: context the prompt builder folds in, the age gate that stops
  a stale map being presented as current, and the model handle.

What it saved when it landed is in the log. It LEARNS too: a landed task's pitfalls and decisions (`brain/lesson-harvester.ts`, each quoting a current line) wait in "Needs you"; only kept ones are written. …→ log

### Verify + architecture + DNA + dependency graph
- `verify/runner.ts` — `VerificationRunner`. Staged verification — `typecheck`, `lint`, `tests`, `custom` — runs via terminal. Driven by the diff-approval overlay and the `/verify` command. The agent does not call it. …→ log
- `architecture/loader.ts` — `ArchitectureLoader`. Reads `.vellum/architecture.yaml`; defines layers, naming rules, forbidden/required imports. `rules:` must be a list, and every rule must be applicable (`architecture/rule-shape.ts`: a known `kind` with its matching block); otherwise the WHOLE file is refused with a reason naming the rule. `evaluateRule` has a `default:` so one unvetted rule cannot abort the rest. …→ log
- `architecture/validator.ts` — `ArchitectureValidator`. Validates proposed file contents against rules; surfaces `RuleViolation[]` to diff queue and, as an ARCHITECTURE note, to the tool result. On the CLI, `cli/bridge/cli-architecture.ts` builds it (needs the dependency graph; null without one), rebinds on `/workspace` and disposes its watcher; `bridge/arch-probe.ts` is doctor's line. …→ log
- `dna/scanner.ts` — `DNAScanner`. Workspace fingerprint: naming conventions (files/components/variables), tests (framework/location/pattern), style (indent). Result persisted to `.vellum/dna.json`. Injected into system prompt.
- `dependency-graph/parser.ts` — `DependencyGraphParser`. Builds the import graph (TS, JS, JSON imports) via the TypeScript compiler API.
- `dependency-graph/store.ts` — `DependencyGraphStore`. Holds the graph; `query()` for downstream/upstream; chokidar incremental updates. Both CLI paths have it, for `coreFiles` (in-degree) and `dependents(path)` in `buildWorkingSet`. …→ log

### Code intelligence + edit assist
- `composer/queue.ts` — `ComposerQueue`. Multi-file change plan review (one tool call → many proposed diffs reviewed together before any applies).

### Snapshots + background + git
- `snapshots/store.ts` — `SnapshotStore`. Per-turn workspace state capture. `restore(snapshotId)` rewinds the file tree; one path it cannot read or write is skipped, not fatal to the rewind. `list()` skips (and warns about) a row whose manifest does not parse to a path→hash map; `get`/`getByTurn` THROW naming the id instead. Backs `/restore` slash + Esc-Esc rewind. …→ log
- `background/manager.ts` — `BackgroundManager`. Dispatches long-running agent tasks with optional git worktree isolation. Status broadcasts to renderer.
- `git/service.ts` — `GitService`. SimpleGit factory cached per workspace. `churnSummary(root)` is the prompt's High-churn section: sync off a 30-minute cache, answering `[]` cold and kicking ONE background refresh. …→ log
- `git/status-poller.ts` — `GitStatusPoller`. 5s polling for branch + dirty/staged/ahead/behind; broadcasts `Git.StatusUpdate`.
- `git/connection.ts` — `GitConnectionService`: the one place that answers "can this machine talk to git and to GitHub, and as whom". Probes the binary + version, `user.name`/`user.email`, repo/branch/upstream/ahead/behind, remotes, and gh (installed / login / scopes / whether the credential is gh's own or our PAT). gh's own login outranks the PAT fallback. …→ log
- `git/branch-name.ts` — `branchSlug()`: the slug half of `vellum/<slug>`, cut on a WORD boundary.
- `gh/service.ts` — `GhService`. Wraps `gh` CLI for PR list/view/create/review/merge/close/diff. The agent reviews a PR through `execute_command` (`shared/pr-review-brief.ts`), not through this. `/review [ref]` and the Changes panel's review button run the same kind of review on local work (`buildLocalReviewPrompt`: the uncommitted tree, or the branch since a ref, which `isReviewableRef` checks before it reaches a command line).
- `gh/github.ts` — `GithubService`: the repository side — `listRepos` (owner + collaborator + org, newest-pushed first), `clone`, `publish` (`gh repo create --source --push`). Separate from `GhService` on purpose: that one is a review surface bound to the open workspace, this one runs before a workspace exists. …→ log
- `ipc/git-connection.ts` — the `GitConnection` / `GitHub` / `McpCatalog` namespaces. **Sign-in runs `gh auth login --web` in a REAL PTY** the renderer adopts (`vlm:terminal-adopt`): the one-time code has to be visible, and the token stays in gh's keyring — we never read it. PAT is the fallback, prefix-validated, stored encrypted. …→ log

### Terminal + agent browser
- `terminal/manager.ts` — `TerminalManager`. Owns PTY sessions (xterm.js in renderer). `create`, `list`, `write`, `resize`, `dispose`, `run(command, cwd, opts)` for one-shot agent commands. `startBackground` / `backgroundTail` / `stopBackground` / `listBackground` back `execute_command`'s background mode — ordinary sessions, so they inherit the PTY, the rolling buffer and the URL sniffer. `startBackground` settles on an EVENT (exit, URL, or window end); its window is a ceiling. …→ log
- `terminal/ai-helper.ts` — NL-to-shell + error-explain helpers; backs `IPC.TerminalAI.*`. `suggest` is the ask bar (`TerminalAskBar`), which writes the command onto the prompt line and never runs it. …→ log
- `terminal/ansi.ts` — the one `stripAnsi` for main (CSI incl. private `?` parameters, OSC titles, bare CRs). Do not write another.
- `watcher/build-watcher.ts` — reads a user terminal's output for compiler and
  linter errors and sends `IPC.Watcher.ErrorDetected`, which `WatcherToast`
  renders bottom-left with a Fix action that fills the composer. It is the
  only producer on that channel. …→ log
- `browser/rail-browser.ts` — `RailBrowserBridge`: the agent's hands on the
  browser the USER is looking at (the rail's Browser tab, a `<webview>` in the
  `preview` partition). There is one browser; the hidden offscreen
  ~~`AgentBrowser`~~ is gone. …→ log

### Seeing agent (design loop)
- `components/hub/AgentCursor.tsx` + `stores/agent-cursor.ts` — the agent's pointer on the Browser tab. `RailBrowserListener` measures the target's rect in the GUEST viewport before a click or a type, shows a soft halo that glides there, waits `CURSOR_TRAVEL_MS`, then acts; a ring lands on a click, the halo breathes while text goes in, and it leaves after `CURSOR_LINGER_MS`. …→ log
- `core/agent-view-guard.ts` — the one chokepoint `take_screenshot` and `browser` share. Order is load-bearing: workspace files, dev servers this session started and `.vellum/env.yaml` hosts return first; then local-only (`outboundBlocked`) is asked BEFORE `assertPublicHttpUrl` resolves DNS. It refuses to RENDER source (`.js`/`.css`/`.md`/`.json` in the workspace → "use read_file"). …→ log
- `ToolResult.images` (tools/types.ts) — image channel into the model: agent.ts packs them into the `tool_result` as canonical image blocks (`toResultBlock` helper). openai-compatible drops them (text-only tool messages).
- `take_screenshot` (one-shot URL capture) + `browser` with `action: 'screenshot'` (current interactive session state) both return `images` (≤1200px JPEG-80) + an `image` ToolDisplay (thumbnail on the tool card). Full-res PNG saved to `userData/screenshots/`. Both say when the frame is blank (`blank-capture.ts`: `blankCaptureNote` / `blankBrowserNote`) and still succeed. …→ log
- Loopback capture: `assertPublicHttpUrl` rejects localhost UNLESS the host is in `.vellum/env.yaml allowedHosts` (user-committed → may open the gate).
- Screenshot GC (`agent.gcHistoryImages`) — only the newest image-bearing tool_result keeps its images; older ones collapse to a text stub each turn.
- `.vellum/taste.md` — user design standards, injected as "Design taste profile" (8 KB cap, read per turn in agent.ts).

### Live preview (rail Preview tab)
- `stores/preview.ts` — source list (dev server / agent-written `.html` file / manual URL), dedup by url, unseen dot, `reloadNonce`; manual URLs persist (`vlm-preview-manual` localStorage), dev/file sources are session-only and PER CONVERSATION (`bindChat`, called from `PreviewWatcher` on `activeChatId`). …→ log
- `PreviewWatcher` (headless, mounted in HubLayout) — polls `IPC.Preview.DevServers` (terminal sniffer, `terminal/dev-server-parse.ts`: https + 0.0.0.0 normalized, scheme preserved, unit-tested) + watches `useChat.toolCalls` for successful write-tool `.html` paths (`lib/preview-url.ts` toFileUrl/basename shared with the `/preview` slash). …→ log
- `PreviewPanel` — live `<webview>` in its own `preview` partition (hardened by will-attach-webview; host will-navigate does NOT apply to guests, so file:// + localhost render). …→ log
- Agent awareness: `IPC.Preview.ReportState` (renderer→main, debounced) → `getActivePreview()` → system-prompt "Live preview" section (URL + up to 5 console errors) — a text-only model can act on what's on screen.

### Remote runners + env manifest
- `ipc/remote.ts` — named `vellum serve` endpoints (URL in app-settings,
  bearer token in SecretStore under `remote-runner:<name>`). A URL with
  userinfo (`https://user:pass@host/`) or a `?token=` is refused
  (`normalizeRunnerUrl`): `app-settings.json` is plaintext. …→ log
- Remote fleet: `vellum serve` runs a `BackgroundManager` behind `/v1/tasks`
  (`api-server/fleet-routes.ts`, `background/served-fleet.ts`,
  `cli/sub-commands/serve-fleet.ts`) — worktree or nothing (`requireWorktree`),
  tools through `cliTools`, checked by `VerificationRunner.checkIn`, untrusted `env.yaml` setup refused
  (`vellum trust add`). The desktop polls it (`IPC.Remote.Fleets`,
  `RemoteTasksSection`); review notes and the transcript's note box go back as a `followUp`, the transcript reads through `GET /v1/chats/:id/turns` (`persistence/history-turns.ts`, GetHistory's builder too), and `/continue-bg --on <runner>` hands a conversation over.
  Work returns as a PR or, with Bring here, as a bundle (`GET /v1/tasks/:id/bundle`, `git/branch-bundle.ts`) fetched into `runner/<name>/` — never forced, never onto the user's branch.
  A runner is probed before it is saved (`probeRunner`: `/v1/whoami`, and `/v1/workspace`'s `origin` against this repo's).
  `ipc/remote-client.ts` is the one request helper. …→ log
- `env-manifest/loader.ts` — `.vellum/env.yaml` {setup[], allowedHosts[], env{}}: worktree setup commands (background/manager runs them, 120s/cmd), extra egress hosts (PrivacyManager.setManifestHosts), env vars. Fail-soft empty.

### License + crash + updater
- `license/license-manager.ts` — `LicenseManager`. Token activation flow; persistent storage; status (free / pro / team).
- `core/workspace-trust.ts` — the persisted allowlist of roots the user has let run project-local code (`.vellum/` MCP servers and skill `!`-blocks — auto-running those on open, including via a `vellum://workspace/open` deep link, would be remote code execution). The CLI edits it with `vellum trust`. …→ log
- `core/module-dir.ts` — `src/main` is built as CJS (desktop) AND loaded as ESM (CLI, source and bundle). Never write a bare `__dirname`, `__filename` or `require` in a module the CLI can reach: use `cjsDirname()` / `cjsFilename()` / `cjsRequire()` (null, never throw) and `bundledResourcesDir()` / `appPackageAnchor()` (TOLD via `VELLUM_RESOURCES_DIR`, not guessed). A bare `require` inside a try degrades silently under ESM. `terminal/manager.ts`'s PTY load is the one checked exemption. …→ log
- `core/watch-guard.ts` — `guardWatcher(watcher, label)`. An unlistened `error` on an EventEmitter THROWS; every chokidar watcher in main goes through this. …→ log
- `crash/teardown.ts` — what a crash-log row MEANS, applied by `vellum doctor` at read time: `collapseTeardown` folds a burst of process deaths into one; every class carries its last-seen date and source (main/renderer). …→ log
- `crash/crash-reporter.ts` — `CrashReporter`. Main-process and renderer crash capture; appends to `userData/crashes.jsonl` (one file, one JSON object per line — not a directory). …→ log
- `updater/auto-updater.ts` — `AutoUpdaterService`. `electron-updater` bridge; near-real-time: 5-min poll + powerMonitor resume/unlock + focus (2-min throttle) + OS notification on update-downloaded. `downloaded` (and install-on-quit) is reached only after `updater/update-signature.ts` verifies OUR Ed25519 signature (`latest.yml` `vellumSignature`, over version + the file's own sha512) — the installer has no Authenticode signature, so without it the update host alone decided what every install runs. Only `blockUpdateChecks` (Privacy, default OFF) stops the probe. …→ log …→ log

### Protocol + setup + org + extensions
- `protocol/deep-links.ts` — `DeepLinkRouter` + `registerVellumProtocol`. Handles `vellum://workspace/...`, `vellum://chat/...`, `vellum://license/activate?token=...`.
- `setup/portable-git.ts` — Windows-only auto-installer for portable Git Bash. Fire-and-forget on first launch; agent shell upgrades from PowerShell to bash transparently when present.
- `org/policy-loader.ts` — `OrgPolicyLoader`. Reads `vellum-org-policy.json` (JSON, not YAML) from a SYSTEM path — `%PROGRAMDATA%\Vellum`, `/Library/Application Support/Vellum`, `/etc/vellum` — with a userData copy as the weaker fallback. An unparseable file is NO policy, on every host. It gates the tool list (`allowedByPolicy`), execution (`policyRefusal`), MCP servers (`allowedMcpByPolicy`) and the model (`org/model-gate.ts` `modelRefusal`, checked before the turn); its forced fields reach `PermissionEngine.applyOrgPolicy` and `PrivacyManager.applyOrgPolicy`. The CLI loads it in `cli/bridge/org-policy.ts` (`buildOrgGate` pure, `policyDocument(gate)` the one expression). The UI shows locked settings as locked. …→ log
- `extensions/vsix-loader.ts` — `VsixLoader`. Loads VSCode `.vsix` files for **themes, grammars, snippets only** — no extension host. Only themes arrive (through `IPC.Extensions.GetThemes` and `theme-applier`); grammars are recorded and not registered (~~`grammar-applier.ts`~~ is gone). …→ log
- `extensions/theme-applier.ts` — Applies VSCode theme JSON to Monaco token colors.

### API server (Phase B "vellum serve")
- `api-server/server.ts` — `ApiServer`. Localhost-only Node HTTP server on `127.0.0.1` (DNS-rebind defense rejects non-loopback Host headers). Routes:
  - GET `/v1/status`, `/v1/workspace`, `/v1/chats`, `/v1/chats/:id`, `/v1/spend`, `/v1/spend/series?days=N`, `/v1/plugins`, `/v1/recipes`, `/v1/tools`, `/v1/events`, `/v1/whoami`, `/v1/tasks`
  - POST `/v1/chat/send` (`{ message }`), `/v1/recipes/:id/run`, `/v1/tools/:name`

  Two per-session bearer tokens gate everything but `GET /v1/status`: the full
  one for POST, a read-only one for GET. `ApiServerStatus.tokenPath` says where
  they were persisted. Every `ApiServerDeps` field a route reads must be passed
  by `serve.ts` — an absent one is a permanent 503. …→ log
- `api-server/sse.ts` — `GET /v1/events`: the turn as it happens (`turn-started` … `turn-end` with `final`), so a remote runner can be watched, not only polled. …→ log
- `api-server/tool-runner.ts` — `buildHttpToolRunner(workspace, semanticSearch?)`. Allowlist of read-only tools exposed
  over HTTP; minimal `ToolContext` stub with
  `terminal.run`/`requestDiffApproval` throwing so even a misclassified tool
  can't shell out from the HTTP path, and every allowlisted tool must run
  against the stub. …→ log

### IPC
- `ipc/*.ts` — one file per top-level namespace. 65 files mirror the 73 namespaces in `shared/ipc-channels.ts` — the count is every non-test file in the directory, so it includes the helpers that live beside their handlers (`remote-events.ts`, `remote-url.ts`) rather than registrars alone. Each exports `registerXHandlers(deps...)`; `main/index.ts` calls them in order.
- `ipc/chat.ts` — biggest one (~2.5 K lines). Single source of truth for the chat lifecycle: `SendMessage`, `SendRichMessage`, `Abort`, `Reset`, `ChangeMode`, `ChangeModel`, `EditAndResubmit`, `Fork`, `GetAIAuthorshipForFile`, all of `IPC.ChatSessions.*` including `SendTo`, the auto-titler, memory-suggestion extraction, the @terminal / @codebase / auto-context expanders, and the `getChatDispatcher()` module-level singleton the HTTP API uses to route POST `/v1/chat/send` through the same pipeline as IPC. …→ log

### Parallel sessions (in ipc/chat.ts)
- `agent`/`compactor` module-level vars = the ACTIVE session's shortcuts; instances live in `agentSessions: Map<chatId, ParkedSession>`. Switch/Create/Reset PARK the outgoing pair (running turns keep streaming) instead of resetting; hot re-adopt uses live in-memory history + a synthetic `turn-started` + catch-up text-delta replay. …→ log
- Background TASK agents mirror their events onto `chat:agent-event` under the task's transcript chatId (manager event tap) — open transcript = live spectating; `DiffRequestPayload.sourceChatId` names the requesting chat in the approval overlay.
- Every `chat:agent-event` broadcast carries **chatId as a second IPC argument** (an envelope — NOT a field on AgentEvent, which is hand-mirrored in three places). The renderer's App coalescer routes non-active-session events to `chat-sessions` store (`runningIds` → sidebar amber dot, `liveTails` → hover preview) and never lets them touch the visible timeline.
- `/tell <id> <msg>` (+ hover MessageSquarePlus on running rows) messages a live background session: running → steering queue, idle-parked → new turn. Plain text only by design.
- **`ensureAgent()` is the one place an agent is born, and it replays the chat's persisted history at construction.** `ChangeModel` and `invalidateStaleAgent` drop the agent and rely on that replay. …→ log

### Automations (automations/)
- `automations/scheduler.ts` — `AutomationScheduler`: the bound project's scheduled fleet tasks — `every` N minutes, `daily` at HH:MM, `on-commit` (a HEAD move on the same branch), and watchers polled every `PR_POLL_MS`, each state fixed once (`prSeen`): `pr-review` / `pr-checks` / `pr-mention` / `pr-auto-review` over the user's open PRs (`pr-watch.ts`; a `@vellum` comment counts only from the account gh is signed in as; a review runs read-only and the harness posts its findings, on their lines where the diff shows them, `background/pr-auto-review.ts`) and `issue-label` (`issue-watch.ts`, a `/fix-issue` task each). A run missed while the app was closed happens ONCE; a run whose last task is live is skipped; only the bound folder's automations run. `schedule.ts` is the pure half; `store.ts` keeps them in `userData/automations.json` — never in the repository, where opening a folder would start agent runs. `/automations` opens `AutomationsOverlay`. …→ log

### Fleet (background/manager.ts) — beyond the basics
- A task's deps are `taskDeps(parent, task)`, the same rule `childDeps` states: the task gets its OWN `fileStateTracker` and `compactor`, never the dispatcher's. `subagentManager` is cleared (recursion guard). …→ log
- **A task's work is committed by the harness, never left to the model** (`background/task-commit.ts`): on completion, and again before Merge and Create PR, everything in the worktree is committed onto the task's branch (subject = the brief's first line). A failed commit (a hook, no identity) keeps the worktree and names git's reason — Merge never removes a worktree that still holds uncommitted work. `fleet-loop.test.ts` walks the whole loop against a real repository — dispatch, write, commit, check, merge, cleanup — because every step had a unit test while the loop deleted the work.
- **A finished task is checked in its own worktree** (`VerificationRunner.checkIn`: the same auto stages and targeted tests as a chat turn, its own abort, no broadcast) over the files its branch changed; the `TaskCheck` rides on the summary and persists (`check_json`). A worktree with a `package.json` and no `node_modules` is `skipped` with that reason — never a fail. Merge asks first when the check failed or is still running.
- Tasks persist in the `background_tasks` table (upsert sweep inside `broadcastUpdate`; boot restores last 50, live-at-shutdown → honest `aborted`).
- A `/fix-pr N` task (`background/pr-task.ts`) runs in a worktree cut from the PR head, fetched into `refs/vellum/pr/N` — and fails rather than fall back to the main tree. Its diff is against that ref; it is never merged or opened as a PR of its own, only pushed to the PR's branch from the row (confirmed, never forced, refused for a fork). At dispatch it reads what reviewers wrote on GitHub (`prFeedbackArgs`: unresolved, current threads, reviews and comments; bots left out) into the brief as a fenced data block, and starts without it when `gh` cannot answer. Red CI is the same task with `fixChecks` (the PR Checks tab's Fix): the failing Actions jobs' logs ride in the brief as `<ci-log>`. …→ log `taskSummary` is the one summary builder.
- The task diff overlay takes notes on its lines (`hub/AnnotatedDiff`, notes scoped `task:<id>` so they never mix with the Changes panel's); Request changes sends them as a follow-up in the same worktree. The two markers `taskDiff` writes into the text are `TASK_DIFF_*` in `shared/hunk-split.ts`, split on rather than shown.
- Every dispatch creates an ARCHIVED transcript chat (`task.chatId`) and wires the task agent's persistence to it — full history reviewable from the task row (FileText action); the sidebar Archived section filters these out. Opening one shows a TranscriptBanner (messages there run in the MAIN workspace — continuation belongs to `/follow-up`).
- Follow-up (`resumeTaskId` on `BackgroundDispatchRequest`) adopts a finished task's worktree + branch; a preamble (prev brief + outcome) rides to the new agent via `followUpPreambles`.
- **Attempts** (`/attempts`, `hub/AttemptsOverlay`): one brief in 2–4 worktrees under one `attemptGroup`; Keep waits for every lane, merges one, and `discardTask` removes the others. On a runner (`--on <name>`) every lane runs there, and Keep opens the kept lane's PR there instead. …→ log
- **Needs you** (`hub/AttentionSection`, `attentionItems`): derived, never stored — what waits on the user, one action each, a runner's tasks included (`stores/remote-fleet.ts`; main notifies on a finish between polls, `newlyFinished`). A task leaves it once its work `landed` (merged or pushed) or was set aside. …→ log
- **Task plans** (`/plan-tasks`, `background/task-plans.ts`, `shared/task-plan.ts`): the chat's model drafts a TREE of steps (one parent each); nothing runs until Start. A step starts when its parent is `done`, from the parent's branch; Merge all goes parents first. …→ log
- `/fix-issue N` (`background/issue-task.ts`): the issue is read at dispatch into the brief as fenced data, and the turn starts with the egress seatbelt armed (`sendMessage`'s `untrustedSource`; PR review comments and CI logs arm it too). Its PR says `Closes #N`; an unreadable or closed issue fails the task.
- **Landing a task.** Merge asks `git merge-tree` first (`background/merge-preflight.ts`): a conflict refuses with the files named and the tree untouched — `conflicts` on the summary, Needs you, and "Let it resolve", a follow-up that merges the user's branch in its own worktree (`shared/merge-conflict-brief.ts`). A merge of the user's own in progress is refused; a failed merge is aborted. Apply to my tree (`background/apply-to-tree.ts`) writes the change, or the files checked, uncommitted after `git apply --check`; only the whole change is `landed: 'applied'`, and a runner's comes through a `refs/vellum/` scratch ref. Preview (`previewTask`, `background/task-preview.ts`) runs the worktree's dev script and stops with the worktree. …→ log
- **Running tasks.** At most `MAX_RUNNING_TASKS` (4) run; the rest are `pending` + `queued` and start oldest first. A running task takes a note (`tellTask`, the steering queue; `POST /v1/tasks/:id/tell`). `task.usage` sums its `token-usage` events; dollars come only from the user's price table. What env.yaml setup left in a worktree is kept out of the task's commit until the task changes it (`recordSetupFootprint`, in the worktree's own git dir). The row shows its current step (`taskActivity`: short fields only). A failed or stopped task retries the way it was asked (`retryTask`); a red check or done-when line goes back as a follow-up (`shared/task-fix-brief.ts`). `tidyWorktrees` drops what landed, was retried or produced nothing — never a worktree a follow-up still uses. …→ log
- **Done when** (`shared/acceptance.ts`): a brief's `done: <command>` lines become `acceptance`, run in the worktree after the commit and reported per line — never sent back to the model. …→ log

### Notifications + evidence
- `core/notify.ts` — OS notifications, only-unfocused, gated by `appSettings.osNotifications`: task finished/failed, diff approval waiting, long (>30s) turn done. Click focuses the window.
- `ui_meta` table (persistence) — renderer-only replay payloads OUTSIDE `messages.content_blocks` (which is canonical provider history). **One scope, `tool` — a ToolDisplay by tool_use_id** (screenshots, diagnostics, search hits), written by the single `saveUiMeta` call in `agent.ts` and joined back by `GetHistory`. …→ log
- `ipc/suggestions.ts` — welcome-screen chips from deterministic churn + git-status templates (no model call).

## Renderer architecture

### Single UI mode — Hub

`App.tsx` renders **only** `<HubLayout overlays={...} />`. The legacy IDE
3-column layout is gone. Hub mode:
- Left: `HubSidebar` — Projects section, Chat session list, pinned chats float top
- Center: `HubCenter` — `ChatTimeline` (virtualised), `ChatInput`, `ConversationStatusBar`
- Overlays mounted at root: `ShortcutOverlay`, `ConversationSearchOverlay`, `QuickFileOverlay`, `WorkspaceSwitcherOverlay`, `HooksFiredListener`, `SpendBlockedModal`, settings modal, conversation graph, recipe palette, command palette
- Each overlay wrapped in its own `ErrorBoundary` so a single crash doesn't unmount the app
- `DialogFocusGuard` (mounted beside them) is ONE focus trap for every dialog
  in the window. 29 panels carry `role="dialog"`. It watches the document: the
  last `[role="dialog"]` is the top one, focus moves into it, Tab cycles inside,
  closing restores focus; a panel that focuses its own field keeps that focus.
  Do not add per-panel traps (~~`hooks/useDialogFocus.ts`~~ is gone). …→ log

### Zustand stores (`stores/`)

`chat.ts` (`useChat`) — the heart: `turns: Turn[]`, `toolCalls: Record<id, ToolCallView>`, `provider`, `model`, `mode`, `draft`, `workspaceRoot`, `busy`, `configuredProviders`. `applyAgentEvent()` reducer for the `chat:agent-event` stream.

Other stores: `chat-sessions` (multi-session list + active id), `attention` (how a background chat's last turn ended), `editor` (multi-pane Monaco state), `editor-settings`, `context` (inspector sections), `debug` (DAP state), `diff` (active diff approval), `git` (status summary), `git-connection` (the wiring around the tree — refreshed on `workspace.onRootChanged`), `agent-cursor` (where the agent last touched the browser tab), `layout` (left/right pane sizes), `license`, `orgPolicy`, `permissions`, `pinned-chats`, `pr`, `projects`, `review-notes` (notes on Changes-panel diff lines, sent to the agent as one review by `sendReviewNotes`), `scope` (per-chat sticky), `security`, `snapshots`, `spend`, `starred` (per-message bookmarks), `subagents`, `terminal` (xterm session map), `updater`, `workspaceSettings`, `background`, `remote-fleet` (every runner's tasks, last poll).

**What is scoped to what, and where it is cleared.** A store that describes the BOUND FOLDER is cleared together in `useChat.setWorkspaceRoot` (git status, PR, preview's dev/file sources, review notes) and the rail editor's tabs close in `FileOpenListener`. …→ log

### Renderer lib (`lib/`)

- `host.ts` — `class Host` + `window.api` typing via hand-written `VellumCodeApi` interface (drift-prone; keep synced with `preload/index.ts`).
- `slash-commands.ts` — registry of 123 slash commands + alias-aware fuzzy filter. …→ log
- Code-block Apply: `MarkdownCodeBlock` shows an Apply action on path-tagged fences (```ts title=src/foo.ts) → `IPC.Snippet.Apply` (`ipc/snippet-apply.ts`) → the SAME DiffApprovalQueue as agent writes → written on accept/edit. ASK mode instructs the model to title-tag ONLY complete-file blocks (a tagged partial would truncate the file).
- `auto-mode.ts` — `classifyPromptForMode(text)` rule-based permission mode classifier (destructive verbs → `ask`, edit verbs → `accept-edits`, read verbs → `bypass-permissions`); handles English + Turkish.
- `chat-reducer.ts` — pure-function `applyAgentEvent(state, event)` (testable separately).
- `shiki-highlighter.ts` — code-block highlighting; DUAL-theme (`github-dark-default` + `github-light-default`, `defaultColor:false`) — globals.css picks `--shiki-dark/--shiki-light` per `[data-theme]`.
- `plan-decisions.ts` — approve/reject recorded at click time (localStorage, sig of first 600 chars) — transcripts are decision-identical, so the receipt card NEVER claims an unrecorded decision; also tracks last-approved sig for the live done/total pulse.
- `plan-turn.ts` — `computePlanView` (isPlanTurn / isApprovedPlanTurn / stripped text). NOTE: rendering walks turn.body blocks, not turn.text — strip/suppress must happen per-block (the [PLAN_READY] leak root cause).

**Dead modules.** `module-reach.test.ts` fails on a renderer module no one
imports (lazy `import()` counts). A candidate is read before it is deleted —
it may be reached by a string path. Already gone: ~~`components/TokenMeter.tsx`~~,
~~`chat/GitDiffText.tsx`~~. …→ log

### Renderer components by area

- `chat/` — the composer is `components/ChatInput.tsx` (not under `chat/`), and it carries only what sends: no fleet dispatch button, no undo-last-turn button. Those live in the fleet task list, `/undo` and the turn card's Undo. …→ log
- `message/FitTable.tsx` — every Markdown table, chat and document: it fits its box with words whole, or stacks each row with the column names above its cells. Nothing in a transcript or a document scrolls sideways. A ```findings fence (the review briefs' closing block, `lib/review-findings.ts`) renders as `chat/FindingsCard`: rows that open the file at the line, Fix per row and for every blocker and major, and `/fix-pr` for a pull request's.
- `chat/ExploreGroup` — a run of tool calls, CLOSED until the user opens it (`openOverride === true` is the whole rule: nothing auto-opens or auto-folds, failures included). While the turn or run is live (`growing || run.live`) it shows `chat/RunOrb.tsx` (`thinking-orbs`): the theme comes from `orbThemeFor` (this app's theme, not the OS), the animation from `orbStateFor` (the in-flight call's class), paused — not removed — under reduced motion, `aria-hidden`. …→ log
- `hub/` — `HubLayout` (sidebar + center + `HubRightRail`), `HubTopBar` (38px on the sidebar surface: `BrandMark` + wordmark + MenuBar, crumbs `repo › chat` with a pulsing dot while busy; the MenuBar drives eight items by SYNTHESISING a keystroke on `window`, so `menu-keystrokes.test.ts` holds the two sides together — `e.key` is case-sensitive), `HubSidebar` (New chat / Search, Needs you / Repositories / Tasks / Chats / Archived, license tier in the account row), `HubCenter` (welcome: `ProjectPicker` when no repo is bound, else ContextBar + composer + `SuggestedTasks`; conversation: `TranscriptBanner` + `CommitAction` + composer), `HubRightRail` (40px icon strip ↔ resizable panel 280–720 `vlm-rail-width`; `RailTab` is `git` | `preview` | `terminal` | `editor` | `artifacts` — the Browser tab's id is `preview`, and `editor` exists ONLY while a file is open; `RETIRED_TABS` carries a persisted `files` or `browser` across), `ChangesPanel`, `RailTerminalPane`, `ProjectsSection`, `ChatRowList`, `TasksSection`, `TaskDiffOverlay`, `TaskLogOverlay`. …→ log
- `chat/ContextBar` — branch ▾ (git:branches IPC + checkout w/ dirty-tree guard) / Local ▾ (remote runners → /remote prefill). No workspace pill: the sidebar's Repositories is the one place a project is chosen. With no root the bar renders nothing and `hub/ProjectPicker` is the welcome (projects with a root + "Open a folder…", sharing `lib/add-project.ts` with the sidebar's "+"). …→ log
- ~~`editor/`~~ — REMOVED in the Codex transformation (no Monaco IDE surfaces). Reading code happens in the rail editor (`RailEditorPane` + `useEditorTabs`, Monaco, editable). `peekFile()` from anywhere — tool cards, diagnostics rows, search hits — dispatches `vlm:peek-file`; `FileOpenListener` turns it into a rail tab and switches the rail to it. …→ log
- `overlays/` — `QuickFileOverlay` (Ctrl+P), `WorkspaceSwitcherOverlay` (Ctrl+Shift+W), `ShortcutOverlay` (Ctrl+/), `ConversationSearchOverlay`, `SettingsOverlay`, `RecipePaletteOverlay`, `CommandPaletteOverlay` (Ctrl+Shift+P), `ConversationGraph` (Ctrl+Shift+G — Time Machine), `SpendBlockedModal`, `ShareOverlay`, `OutlineOverlay`, `McpConnectionsOverlay` (`/mcp` → `vlm:open-mcp`: every server's live state, its tools, reconnect and a PERSISTED on/off), `GitHubRepoOverlay` (clone from GitHub / publish this folder — `vlm:clone-repo`, `vlm:publish-repo`), more
- `diff/` — `DiffPreviewOverlay` (Monaco diff editor, external-change guard, Apply/Edit/Reject)
- `permissions/` — `ToolApprovalOverlay` (non-edit tool approval queue)
- `settings/` — SIXTEEN tabs in three groups, and `Settings.tsx`'s `ALL_SECTION_IDS` is the list. General: `account`, `general`, `appearance`, `privacy`, `permission-rules`, `spend-limits`. AI: `providers`, `memory`, `rules`, `agents`, `skills`, `recipes`. Integrations: `plugins`, `git`, `mcp`, `hooks`. …→ log
- `terminal/` — xterm.js pane wired to `TerminalManager`
- `timetravel/` — `ConversationGraph`: a SESSION switcher, despite the name. It
  lists every chat for the workspace as a timeline with fork parents and
  restores nothing. Rewinding the tree: double-Esc, `/undo` and the turn card's
  Undo (all through `undoOnce`), `/restore <id-prefix>`, and the Rewind on a
  user bubble (`Chat.RewindTo` — files AND transcript).
- `context/` — `ContextInspectorOverlay` (token budget breakdown)
- `pr/` — `PRDetailOverlay`, `PRPanel`
- `debug/` — DAP debugger pane (breakpoints, threads, scopes, variables, output)
- `codebase-map/` — dependency-graph viz
- `composer/` — multi-file plan review
- `recipes/` — recipe editor + palette
- `marketplace/` — `MarketplaceBrowser`
- `onboarding/` — `OnboardingWizard` + steps (Welcome, Providers, Workspace, Model, Theme), `FeatureTour`
- `listeners/` — `HooksFiredListener`, agent-event coalescer
- `preview/` — image/file attachment preview chips
- `watcher/` — `WatcherToast`: the bottom-LEFT stack (the general `ToastOverlay` owns bottom-right) of amber chips from `watcher/build-watcher.ts`, each with a Fix action that FILLS the composer rather than sending it
- `spend/` — `SpendBlockedModal`, spend limits config
- `error/` — `ErrorBoundary` with crash overlay fallback

### Renderer hooks (`hooks/`)

`usePanelWidth`, `useResizeObserver`, `useRebootOnCrash`, various small custom hooks.

### Styling

- Tailwind via `tailwind.config.mjs`. Font stack: `sans` → Geist Variable, `mono` → Geist Mono Variable, `editorial` → Newsreader Variable (italic serif for thinking blocks).
- Color tokens in `globals.css` (dark, NEUTRAL two-level — user swatches, Claude Code's register). …→ log
- Helper classes: `vlm-mono-caps` (Geist Mono 10.5px caps + tracking 0.18em + muted), `vlm-h1` / `vlm-h2`, `vlm-rise` keyframe (8px slide-up + fade in 320ms), `vlm-toast-success/error/info`, `vlm-quickfile-*`, `vlm-shortcut-overlay-*`. Only classes in `globals.css` belong on this line; `docs-accuracy.test.ts` holds it. The `token-usage` event has no renderer reader on purpose — `vellum task --json` streams it.
- **Design language: full monochrome**: warm graphite surfaces, `--accent` = the strongest ink of each theme (dark `#ECE7DC` / light `#1A1916` / hc `#FFFFFF`). Functional status colours (success/warning/danger) stay. Light + high-contrast `[data-theme]` variants exist; trust `globals.css :root` over any doc.

## Persistence layout

- **SQLite**: `userData/vellum.db` (single file).
  - `chats(id, workspace_id, title, created, updated, provider, model, mode, archived)`
  - `messages(id, chat_id, role, content_blocks JSON, ts)`
  - `messages_fts(chat_id, role, body)` — FTS5 (`unicode61 remove_diacritics 2`), `chat_id`
    and `role` UNINDEXED. NOT contentless: it carries its own copy. There is
    exactly ONE trigger, `messages_fts_delete`; every INSERT is the manual one in
    `appendMessage`, which SKIPS an empty body — so a message with no prose (a
    tool_result, an image) has no row, and the two tables are legitimately not
    the same length
  - `snapshots(id, chat_id, turn_index, ts, manifest, size, kind)` — `manifest`,
    not `files`. `turn_index` is TWO scales (`turn` = agent history length,
    `checkpoint` = authored user messages; never mix them), so eviction and
    listing go by AGE, and `getByTurn` takes the NEWEST row for its key.
    `size` is the manifest's own bytes, not the disk a capture added (blobs are
    content-addressed and shared). …→ log
  - `ui_meta(chat_id, scope, key, payload)` — ONE scope, `tool`; see the replay
    metadata note under **Notifications + evidence**
  - `tool_outcomes(chat_id, tool_use_id, kind)` — whose error an errored call
    answered with (`fault` / `exit` / `refusal`). Its own table, not a field on
    the canonical `tool_result` block. Written in `Agent.settleRefusal` for every
    refusal (the kind is a REQUIRED argument) and at the end of `executeTool`;
    permission, policy, mode, skill-gate and stuck refusals are `refusal`,
    invalid/truncated arguments are `fault`. Read by the archive miner. …→ log
  - `vec_index(chunk_id, workspace_id, path, start_line, end_line, kind, name,
    content, language, embedding, model_id, updated, content_hash)` — the
    indexing pipeline. There has never been a `vector_chunks` table.
- **JSON files** in `userData/`: `app-settings.json`, `spend-limits.json`, `plugins-state.json`, `hooks.json`, `permissions.json` (global), `marketplace-cache.json`, `crashes.jsonl`, `llm-audit.jsonl`, `projects.json`, `automations.json`, `bootstrap-error.log`
- **JSON in workspace**: `.vellum/settings.json` (workspace-scoped overrides — `defaultModel` / `defaultProvider` / `defaultMode` / `disableIndexing` / `env`, and `KNOWN_KEYS` is the whole list). …→ log
- **Logs**: `userData/logs/main.log` (rolling 5 MB × 5 archives) via electron-log
- **Plugins**: `userData/plugins/<id>/vellum-plugin.json` + `skills/`, `tools.json`, `commands.json`, `themes/`, `scripts/*.mjs`

## Important conventions

### Optional deps are silent — the most repeated bug here

Most `AgentDeps` / `ToolContext` fields are optional and read through `?.` or
`if (deps.x)`. **An absent dep does not fail; it removes the feature**:
no `fileStateTracker` = no read-before-edit, no `privacy` = no redaction, no
egress gate = local-only is a lie, no `compactor` = the window fills until the
provider refuses. This has shipped on the CLI for `fileStateTracker`,
`skillLoader`, `privacy`, `sessions`, `secrets`, `hooks`, `orgPolicy`, `lsp`,
`architectureValidator`, the egress gate and the tool-output store. Rules:
- A dep the desktop sets (`ipc/chat.ts`, `main/index.ts`) is set on BOTH CLI
  paths (`cli/bridge/agent-bridge.ts`, `cli/sub-commands/task.ts`) and on
  `vellum serve`, or the tool/feature is refused BY NAME there — never left
  to answer `undefined`. `cli-agent-deps.test.ts` holds the list.
- The CLI tool list is ONE value, `cli/bridge/cli-tools.ts` (`cliTools`), with
  the host's facts as arguments (`{ sessions }`); no hand-filtered copies.
- A workspace-scoped dep REBINDS on a folder switch — on the desktop through
  the `workspace.setRoot` override (see below), on the CLI through
  `/workspace` → `AgentBridge.setWorkspaceRoot` (rules, hooks, CLAUDE.md
  cascade, skills, LSP, architecture, egress allowlist; `null` clears).

### Hand-written mirrors drift — each has a gate

TypeScript cannot see across these, so each pair has its own test:
preload ↔ `lib/host.ts` (`check:contract`, `ipc-wiring.test.ts`); the three
`AgentEvent` declarations (`agent-event-copies.test.ts`, plus exhaustive
`default` branches in `App.handleAgentEvent` and `chat-reducer.ts` that assign
`event.type` to a literal union of the deliberately dropped events); the four
`ModeId` declarations; every hand-written `*Like` type in the CLI bridge
against its class (`bridge-shapes.test.ts`). Where a list can be a VALUE, make
it one and derive the type (`HOOK_EVENTS`, `PREF_KEYS`, `shared/provider-env.ts`)
so the compiler refuses the next omission.

### Agent loop discipline
Compaction is a property of the AGENT: `deps.compactor?.maybePrunePass?.()` and `deps.compactor?.shouldAutoCompact()` run twice an iteration. …→ log

- No iteration cap per `sendMessage` (a task is as many steps as it takes). Wall-clock budget 60 minutes (hung-tool defence), stuck-detector, spend limits.
- Streaming events are coalesced into a `requestAnimationFrame` flush in App.tsx so fast providers (50–200 chunks/s) don't melt the renderer.
- Auto-compact fires between iterations at the compactor threshold above.
- Stuck-detector: 3 identical-input tool failures in a row → abort with `'tool-stuck'` error. Its input is `recentResults`, so EVERY refusal must go through `settleRefusal` (or `refuseCall`) — a permission denial is deterministic and a model resending it can only loop. …→ log

### Read-before-edit invariant
Both write tools (`write_to_file`, `replace_in_file`) call `ctx.fileStateTracker.hasBeenRead(path)`; if the file wasn't read first, returns `isError: true` with a refusal message. This stops the model from guessing at file contents.

- The gate reads `ctx.fileStateTracker && !hasBeenRead(…)` — an absent tracker
  makes it a no-op (see **Optional deps are silent**). …→ log
- What the model has seen is SPANS, not one window: reading 1-500 then 501-900
  covers the file. …→ log
- The changed-on-disk gate runs BEFORE the partial-read gate, so a refusal
  never describes a file that is gone. …→ log

### Path traversal hardening
`workspace.resolvePath()` normalises + checks the canonical resolved path stays inside `currentRoot` (with separator boundary so `/work` and `/workspace-extra` don't both pass). **Every file tool funnels through this** — closes the traversal vector at the chokepoint. `systemPrefixes()` takes the platform as a PARAMETER so both lists are tested on every machine. …→ log

### Permission engine layers
1. Mode-level default (`ask` / `accept-edits` / `bypass-permissions` / `plan`)
2. Workspace permission rules (`.vellum/permissions.json`)
3. Per-tool global rules
4. Org policy (forces certain fields)

A shell call is judged on EVERY command in the line — deny if any is denied, allow only when all are. `shellRuleArgs` turns the line into that list and skips env assignments (`FOO=1 rm`) and grouping (`{ rm -rf x; }`) to find the real command. …→ log

Decision flows through `PermissionEngine.decide(tool, input)` → result drives diff queue vs tool approval queue vs immediate execute.

### TS config
`strict: true` + `noUncheckedIndexedAccess: true` but **not** `noUnusedLocals`/`noUnusedParameters` — unused-import cleanup is an ESLint warning, not a TS error.

### The boot race, and why an early invoke waits

`main/index.ts` calls `createWindow()` and then keeps registering, with awaits
in between: **61 of the 61 `register*Handlers` groups run AFTER the window
opens.** First paint comes first on purpose, so the renderer can ask before a
handler exists.

`preload/invoke-retry.ts` patches `ipcRenderer.invoke` ONCE, covering every
call site. A rejection matching `No handler registered for` retries every
`RETRY_STEP_MS` (50 ms) while the renderer is younger than `BOOT_GRACE_MS`
(10 s); everything else rethrows immediately, and after the grace window so
does this — a channel with no handler at all is a real defect
(`KNOWN_DOORLESS` lists the deliberate ones). …→ log

### Shell on Windows
Dev shell is PowerShell. Bash tool uses `/usr/bin/bash` from Git Bash; many of its `/tmp/...` paths resolve differently than the Windows `node` binary expects. **Prefer project-relative temp paths** when piping bash output into node.

### Every workspace-scoped subsystem follows the folder

`workspace.setRoot` is overridden in `main/index.ts`: it rebinds ten
subsystems inline (each taking the NEW path — the LSP through `rebind`, not
`restart`) and then calls `onWorkspaceChanged(absolutePath)`, a chain of NINE
hand-written decorators each capturing the previous one.
`workspace/rebind-coverage.test.ts` holds both halves: every class with a
workspace binder (`setWorkspace`/`setWorkspaceRoot`/`loadWorkspace`/`rebind`)
is named in the override or a chain link, and every link calls its
predecessor. `ServerRegistry` is the one checked exemption. …→ log

### The gates that read source, and the stripper under them

Several gates answer questions a unit test cannot reach by searching SOURCE
TEXT: `cli-agent-deps.test.ts` (which deps an Agent is handed),
`shutdown-orphan.test.ts`, `cli-modes.test.ts`, `ipc-wiring.test.ts` (the
four-edit rule, the preload↔host mirror, renderer subscriptions, and
`KNOWN_DOORLESS` — each exemption with its reason and date), `mcp-start.test.ts`,
and `retired-names.test.ts` (prose naming a tool that no longer exists). Rules
for writing one:
- Strip comments with `shared/strip-comments.ts` (line by line; never an ad-hoc
  regex pair — a `/*` inside a string swallows thousands of characters).
- Ask for the VALUE, not the field name (`indexFailure: () => null` carries the
  key and reports nothing), and anchor on the receiver, not on nearby text.
- Give each pure predicate input of its own: a sweep over an already-correct
  tree cannot tell a working rule from one that always passes.
- Mutation-sweep the gate; a gate no mutant can turn red is not a gate. …→ log

### Test environments
- `vitest.config.ts` — node env, picks `src/main/**` + `src/shared/**`
- `vitest.web.config.ts` — jsdom env, picks `src/renderer/**`
- Running renderer tests under the default config fails (no `localStorage`)
- A renderer test that touches no DOM starts with `// @vitest-environment node`
  (jsdom is built per file and serialises workers). `node-env-coverage.test.ts`
  enforces it in that one direction. …→ log
- `src/renderer/src/test-setup.ts` fills the two jsdom gaps this app mounts
  anyway (`matchMedia`, canvas `getContext` as a no-op); `jsdom-gaps.test.ts`
  keeps them filled. A passing run must print no errors. …→ log
- Both configs pin `testTimeout` / `hookTimeout` / `teardownTimeout`. Vitest
  has no setting that bounds a WHOLE run, so `scripts/run-tests.mjs` adds one
  (`VLM_TEST_TIMEOUT_MS`, default 10 min) plus a survivor sweep: it samples
  the process tree while the run is alive and, after it exits, kills and
  reports anything still standing — including orphans whose intermediate
  parent is gone. …→ log
- The docs are gated: `docs-accuracy.test.ts` (paths, tools, channels, classes,
  settings tabs named here must exist), `docs-numbers.test.ts` (every count
  here, `AGENTS.md`'s too, and this file's size), `test-names.test.ts` (a named
  test file must exist), plus the README, `electron-builder.yml` and
  `brand.test.ts` against the code. A docs change runs them. …→ log
- `publish-contract.test.ts` runs `npm pack --dry-run --json` once (the tarball
  is the fact, the `files` list a pattern): no dotfiles, no `.pyc`, the CLI
  bundle under `BUDGET_KB = 5500`. `gpt-tokenizer` stays `external` in the
  bundle. …→ log
- `describeIfSqlite` skips a suite when `better-sqlite3` cannot load on the
  running Node; CI must not skip, and that is checked, not asserted in prose. …→ log
- A test that spawns anything (PTY, shell, server) closes it in `afterEach` /
  `afterAll`. `npm run test:guardrail` is the proof the sweep still works.
- Heavy CPU in one test starves every worker beside it, and a settle window is
  a CEILING sized for a loaded machine, not a duration. …→ log
- A comment that names a gate names a real file — the name IS the
  documentation (`test-names.test.ts`). …→ log

### Memory feedbacks in scope here
- `feedback_velocity` — ship continuously, no per-step approval
- `feedback_subagents` — subagents only for reading and research, on the small model; writing, deciding and verifying stay in the main session
- `feedback_vellum_design` — full monochrome (accent = strongest ink per theme) + Geist
- `feedback_language_turkish` — Turkish narration; code/paths stay English
- `feedback_inline_status_ui` — live activity = collapsible timeline rows, **never** floating panels
- `feedback_autonomous_loop` — "loopa gir" = ship continuously until context fills

## CLI — "Vellum Code CLI" (shipped)

The interactive TUI from the old roadmap is BUILT and lives in
`src/cli/`. `bin/vellum-cli.mjs` is a thin shim: re-exec with
`--experimental-transform-types` (Node ≥22), install the electron-stub
loader hook (`src/cli/stubs/electron-stub.mjs`, whose `app.getVersion()` reads
`package.json`), hand off to `src/cli/index.ts`'s cac router.

### Sub-commands (`src/cli/sub-commands/`)

| Command | What it does |
|---|---|
| `vellum` / `vellum chat` | Interactive ink REPL (default). `--resume <id-prefix>`, `--new`. Requires a TTY; prints task/serve alternatives otherwise. The welcome card prints the context window the session actually has (`agent/context-window.ts`, shared with the compactor) and the measured instruction cascade (`bridge/instructions-probe.ts`). Anthropic 1M is opt-in: `vellum config set anthropic1MContext true`, Anthropic provider only. …→ log |
| `vellum task <prompt>` | Single-shot non-interactive run (`--json` = NDJSON, child agents' events ride as `subagent-event`). Builds its own thin `AgentDeps` with the same shell runner (background mode included) and a `SubagentManager`; tools from `cliTools(…, { sessions: false })`. Exit 1 on a blocked prompt or refused model. Legacy `vellum --task ...` argv shape preserved verbatim. …→ log |
| `vellum serve` | Standalone HTTP API server (`--port`, default 3839). It RUNS AN AGENT — `POST /v1/chat/send` dispatches a real turn into a `createAgentBridge` session, which is the whole of the remote-runner feature (see **Remote runners**); `--provider`/`--model`/`--mode` pick it, and with no flags it takes the first provider holding a usable key. It prints the token paths it needs. …→ log |
| `vellum doctor` | Health snapshot: node/os, cli home, db state, mcp, plugins, keys, skills, lsp, arch, prompt size, crashes. Built from `doctor-lines.ts` (pure). Each line keeps three states apart — nothing configured, a count, and `unavailable — <reason>` (a failure outranks a count). …→ log |
| `vellum rebuild` | Rebuild better-sqlite3 for host Node ABI — one-time enable for persistence. |
| `vellum marginalia [build\|refresh\|status]` | The project brain, aliased `vellum brain` — the same `BrainStore` the desktop drives, on the same `.vellum/brain/` files. `build` writes the deterministic sections always and distils the other two only when `--provider`/`--model` name one. |
| `vellum init` | Scaffold `.vellum/` + `.vellumignore`. |
| `vellum mcp <list\|add\|remove>` | Manage `.vellum/mcp.json` (`--global` → `~/.vellum/cli/mcp.json`). `add <name> --url <url>` or `add <name> --command <bin> -- <args…>` (cac collects argv after `--` verbatim); `planMcpAdd` is the pure decision and refuses both transports at once. …→ log |
| `vellum keys <list\|set\|unset\|show>` | Manage `~/.vellum/cli/secrets.json`. The pool holds provider keys AND named secrets (`tavily`, `${secret:NAME}` targets). `planKeyName` refuses a near miss of a provider name; `unset` reports whether anything was removed; `show` reads named secrets; `list` names non-provider entries. …→ log |
| `vellum config [action]` | Inspect/edit CLI config (`list` / `get` / `set` / `edit` / `keys`). `set` validates key and value against `bridge/prefs-schema.ts` (`PREF_KEYS` is a value; `Prefs` is held against it by the compiler): booleans accept true/false/yes/no/on/off/1/0 and nothing else, `theme` and `failoverProvider` are enums, and the echo shows the STORED value. …→ log |
| `vellum trust [list\|add\|remove] [path]` | Let a folder run its own `.vellum` code (writes `trusted-workspaces.json` under `~/.vellum/cli/`). `planTrust` is the pure decision. …→ log |
| `vellum upgrade` | Global npm upgrade. |

### Architecture

- `cli-errors.ts` — the front door. `unknownCommandNotice` runs BEFORE `cli.parse()` (a mistyped command must exit non-zero, not silently 0) and suggests by prefix or edit distance ≤ 3; `parseErrorNotice` turns a cac `CACError` into one line with the flag as typed, not a stack. `KNOWN_COMMANDS` is read from both `.command(...)` and `.alias(...)`. …→ log
- `src/cli/repl/` — ink UI as plain `.ts` (direct `React.createElement`,
  no JSX — Node's type-stripping doesn't do JSX): App, Prompt,
  MultiLineInput, SlashDropdown, MentionDropdown, DiffPrompt (y/N/edit),
  ToolCard, ThinkingBlock, Markdown renderer, provider/model/key dialogs.
- `src/cli/bridge/` — headless adapters over main-process modules:
  agent-bridge (Agent wiring), persistence + history-store (SQLite at
  `~/.vellum/cli/vellum.db`, degrade gracefully on ABI mismatch), diff-handler
  (stdin-backed diff approval), slash-dispatcher, mention-expander,
  mcp-loader, plugin-loader, secret-store, agent-rows, provider-catalog,
  prefs/scope stores, cli-tools, cli-lsp, cli-architecture + arch-probe,
  shell-runner (no-PTY execute_command path, background mode included),
  syntax-tint, metrics. …→ log
- List commands (`/memory`, `/recipes`, `/agents-list`, `/skills`) return a
  `ListOutcome<T> = { items, failure }` (`bridge/list-outcome.ts`) and check
  the failure FIRST: "(no recipes)" and "I could not look" are different
  answers. …→ log
- The REPL captures a snapshot per turn, so `/snapshots` and `/rewind` have
  something to rewind to.
- After a turn that wrote files both CLI paths typecheck (`bridge/turn-check.ts` `followTurnWithCheck`: the desktop's applicability rule, its `AutoFixBudget`, its fix prompt from `verify/fix-prompt.ts`), print a failure as an `(auto)` notice (`vellum task --json`: a `user-injected` line) and send it back to the model once. A turn that errored or was stopped is not checked. …→ log
- CLI home is `~/.vellum/cli/` (db, secrets, prefs, global mcp.json, hooks.json).
- Tests: `npx vitest run src/cli` (node env).

## Quick reference — when you're working on a feature

- Adding an **agent tool**? First answer why the shell can't do it — that is
  the bar now, and `registry.test.ts` enforces the ceiling. If it clears: file
  in `src/main/tools/`, register in `tools/registry.ts`, optionally add to the
  HTTP allowlist in `api-server/tool-runner.ts`, optionally add to
  `lib/tool-wording.ts`’s `TOOL_ICONS` and `describeToolEvent` so the row has
  a mark and a sentence of its own (`registry.test.ts` fails without the
  mark), and to `lib/tool-target.ts` when the call names a file the reader
  should be able to open. Then decide the CLI: works there, or excluded in
  `cli/bridge/cli-tools.ts`.
- Adding a **slash command**? Definition in
  `src/renderer/src/lib/slash-commands.ts`, push into the `slashCommands`
  array. Aliases via the `aliases?: string[]` field. Optional auto-complete
  appears in the `/help` overlay automatically (registry-driven).
- Adding an **IPC channel**? Constant in `shared/ipc-channels.ts`,
  handler in `main/ipc/<area>.ts`, preload bridge in `preload/index.ts`,
  typed signature in `renderer/src/lib/host.ts`. All four — type-check
  won't catch missing ones.
- Adding an **`AgentDeps` field**? Set it on the desktop AND both CLI paths,
  or refuse its feature by name there (see **Optional deps are silent**).
- Adding **persistent state**? Decide table (`chats` / `messages` /
  `snapshots` / `vec_index`) vs JSON file (`userData/*.json`) vs
  workspace file (`.vellum/*.json`). Migration is idempotent in
  `persistence/db.ts`.
- Adding a **provider**? Implement `Provider` from `providers/types.ts`,
  extend `OpenAICompatibleProvider` when possible, register in
  `providers/registry.ts`, and add the env-var name to
  **`shared/provider-env.ts`** — one map, typed `Record<ProviderId, string>`,
  so a provider added to the union without a variable does not compile. Every
  surface that lists providers or env vars reads that map. …→ log
- Fixing a bug? The story goes in the commit message and, if it explains a
  rule, in `docs/engineering-log.md` under the matching heading. Here, state
  only the rule it leaves behind, in the present tense.

## Don'ts (also in CLAUDE.md root + global)
- No premature abstraction — three similar lines beats a wrong abstraction
- No defensive bloat — only validate at system boundaries
- No half-shipped work — finish or don't start
- Comments only for non-obvious WHY; never narrate WHAT
- No backwards-compat shims unless asked
- No `// removed` markers — delete fully
- Edit > Write — modify existing files, don't create new ones unless required
- Security non-negotiable — no command injection, no path traversal, no SSRF
- Root cause, not workaround — don't bypass safety checks as a shortcut
