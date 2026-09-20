# CLAUDE.md — vellum-code

The authoritative guide to this repository. (It used to open by describing a
two-product layout with a `vellum-code/` sub-project; there is no sub-project
and the `vellum-code/` directory — an untracked `node_modules` leftover — is
gone. This repo is the whole product.)

`AGENTS.md` is the short version: the commands, the rules that bite, and the
traps. It deliberately does not repeat the map below.

## What this is

**Vellum Code** — agentic AI coding companion. Standalone Electron app
(no VSCode dependency despite the stale README). `package.json` v0.4.3,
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
| `npm run check:bundle` / `:i18n` / `:contract` / `:deps` | The four gates CI runs beside the tests: renderer bundle budget, i18n key parity across the 11 locales, the preload↔host.ts contract, and dependency hygiene. A green typecheck with a red `check:contract` still breaks at runtime — it is the only thing that compares the preload bridge against the renderer's hand-written mirror. (There was a fifth, `check:changelog`, guarding a `changelog.body` dictionary key; the key went with the post-update changelog on 2026-09-18 and the gate crashed every CI run from then until 2026-09-19.) |
| `npm run lint` / `lint:fix` | ESLint on `.ts,.tsx` (working `.eslintrc.cjs`) |
| `npm test` | Vitest node env — picks up `src/main/**` + `src/shared/**` tests. Goes through `scripts/run-tests.mjs` (hard wall clock + survivor sweep, see below) |
| `npm run test:web` | Vitest jsdom — `src/renderer/**` tests (the node config doesn't have `localStorage`) |
| `npm run eval -- --provider <p> --model <m>` | **`tool-called` means the tool RAN, not that the model reached for it.**
`toolNames` is filled from `tool-execute-start`, and a refused call emits that
event too — deliberately, so the transcript row settles — so the check passed
on a call the harness had rejected. Six tasks use the kind and every one means
the tool was USED: a refused `new_task` is not delegation, a refused
`update_plan` is not a plan. `toolOutcomes` (name, isError, errorKind, first line) now
rides beside the names and a failure says which refusal it was; a caller that
collects no outcomes keeps the old meaning rather than failing everything. **An `exit`
still counts as having run** — `design_audit` exits with the MUST FIX count by
design, so a tool that measured something and reported findings has plainly
run, while a `refusal` is the harness stopping it before it could. The first
version of the tightened check read `isError` alone and scored a working
`design_audit` as a failure; the weak-tier suite caught it one tick later.  Score the agent on `evals/tasks.json` against a scratch copy of `evals/fixture`. Deterministic checks only — no model judges another model. `--only <id>`, `--json`. Exit code = failed tasks. Records every tool name, input, and the first line of every failed result with its `errorKind`; `toolFaultRate` counts only the harness's own failures (an `exit` is the world answering, a `refusal` is the harness working). This is how a prompt or model change is shown to have helped rather than argued to have. The ACCOUNTING lives in `scripts/run-fold.mjs` — one fold over the agent's NDJSON producing every number the runner prints: token counts, tool totals, the fault split, and the answer the text checks are scored against. It sat inline inside `runAgent` and so could not be reached, which is why a missing `toolOutcomes` could only be found by running a whole eval against a deliberately broken harness and noticing the verdict was wrong. Lifted verbatim 2026-09-19; `run-fold.test.mjs` asks it directly. Scoring lives in `scripts/eval-checks.mjs`, with its own tests: a failed `command-succeeds` carries the exit code and the TAIL of what the command printed, and every other kind names what it found (`wrote src/a.js`, not `no-writes`). Three were still bare until 2026-09-19 and a weak-tier sweep printed them: `[tool-args-have]` and `[tool-arg-is]` told a reader a rule was broken and not which call broke it. They now name the tool and the count, show one of the calls that carried nothing, and list the values actually seen. It used to answer `try/catch → false`, so a FAIL line read `[command-succeeds, command-succeeds]` and three collected runs chasing a pass-rate drop never once said what `npm test` printed. `--repeat N` prints a stability block BEFORE the totals naming any task that neither passed nor failed every time, with the max/min spread in its tool calls — `multi-file-feature` swung 1/3 → 3/3 on unchanged code at a 3.7x spread, and read through the aggregate alone that is a three-point regression that never happened. **A hung task is killed by TREE and its scratch directory is discarded rather than removed (2026-09-19).** Each task gets a temp directory and a five-minute wall clock, and the clock fired `child.kill()` — which on Windows ends that process and nothing below it. Two things followed. The agent runs in a node the bin shim RE-EXECS, so the bare kill ended the outer shim and left the agent running against the provider, holding the inherited stdout pipe, which means the `close` the runner waits on may never arrive and the sweep stalls on a task it has already given up on. And `execute_command` spawns shells whose cwd IS the scratch directory, so `fs.rmSync` in the `finally` answered EPERM, the throw escaped the loop, `main()` handed it to `die()`, and an hour of model calls exited 126 with no summary — every result discarded because one directory would not go. Measured on that exact shape: `child.kill()` then remove THREW EPERM, `killTree` then remove came back REMOVED, and calling `killTree` AFTER the bare kill does not work either, because the parent is already gone from the table and taskkill has no tree to walk. `scripts/scratch-dir.mjs` holds the removal for the reason `run-fold.mjs` does: inline in the `finally` it had one caller and no test, and mutation walked a rethrowing version — the whole bug — straight through a green suite. Baselines in `evals/BASELINE.md` |
| `node scripts/mine-transcripts.mjs` | Read the archive back. Every conversation this app has had sits in `messages` — `tool_use` on the assistant rows, `tool_result` on the user rows after them — and nothing ever read it, so every claim about how the agent behaves came from a hand-counted screenshot or from twelve synthetic eval tasks on one small model. Pairs calls with results by `tool_use_id` across the whole transcript, names what each was AIMED at (path, the command's first word, the pattern), and counts the two things that cost turns: runs of the same failure shape, and whether the model came back to a target it had just failed on. `--db`, `--chat <prefix>`, `--json`. Read-only — it copies the database AND its `-wal` to a temp file first, or the newest conversations are missing and the running app is locked. Pure parts in `scripts/transcript-mining.mjs` with their own tests, and everything goes through `analyseArchive`, which keeps CONVERSATION BOUNDARIES: a flat walk over every chat read a file opened in two of them as a re-read (12 instead of 10) and joined a failure run across a boundary no history spans. `--cost` answers the other question — where the characters are by block kind and by tool, how many reads are a second read of an unchanged range, and the fill estimate per conversation counted both ways. Those three were throwaway scripts that found the reasoning overcount; a number that changed a decision has to be takeable again after the next change. First run, 466 real calls: 8% ANSWERED WITH AN ERROR; the repeated-approach guard's premise held 3 times with a longest run of 4; and an immediate retry of a just-failed target WORKED 4 times in 5 — which is why there is no ledger discouraging one. **That 8% is not a failure rate, and until 2026-09-20 it was printed as one.** A persisted `tool_result` carries `type`, `tool_use_id`, `content` and `is_error` and nothing else, so the archive could not tell the tool's own fault from the world answering or the harness declining — a distinction this codebase draws twice elsewhere with tests, in `toolFaultRate` against `toolErrorRate` and in `ToolMetricsStore` counting only faults, because a rate that includes a non-zero exit teaches a model to hesitate about a tool that works. Measured on this machine's archive: of the 36, at least ELEVEN are not failures — five `write_to_file` refusals from the skill write-gate working as designed, and six `design_contrast` exits, a tool whose own description says the exit code IS the finding, which is how a report came to call it 35% unreliable here. `tool_outcomes` now records the kind at execute time where it is known, `errorKindSplit` reports the four-way split, and a call whose kind was never recorded reads as `unrecorded` rather than as a fault — the rule `cacheReadTokens` follows, since "no hit" and "no answer" are different facts. It fixes nothing retroactively and says so: every one of the 466 archived before the table existed prints as `kind not recorded`. |
| `npm run test:guardrail` | Proves the wrapper still catches a hung run and an orphaned process, using the deliberately broken fixtures in `scripts/guardrail/` |
| `npm run test:e2e` | Playwright (`e2e/app.spec.ts`) |
| `npm run build` | typecheck → `electron-vite build` → `out/` |
| `npm run build:win` / `:mac` / `:linux` / `:all` | electron-builder installers into `release/` |
| `npm run release` | changelog → build → `electron-builder --win --publish never` → `scripts/publish-release.mjs`, which scp's the artifacts to the update feed (installer → blockmap → `latest.yml` **last**) and checksums each one. `build:win:publish` was deleted with the move to `provider: generic`: electron-builder's generic provider is download-only, so `--publish always` uploaded nothing and said nothing |

Single test file: `npx vitest run <path>` (add `--config vitest.web.config.ts` for renderer tests). Single test by name: `... -t "name"` — exposed as the `/test-name <pattern>` slash.

## Architecture — three processes

Standard Electron split:

- **`src/main/`** — Node side. Owns every long-lived service, every
  filesystem operation, every provider call, the SQLite database, and
  every IPC handler. `src/main/index.ts` is the orchestrator: it
  imports ~60 subsystem modules, instantiates singletons in dependency
  order, calls `registerXHandlers(...)` for each, and wires hot-reload
  callbacks via `workspace.setRoot()`. **All boot logic lives in this
  file** — if a handler isn't registering, this is where to look.
- **`src/preload/index.ts`** — `contextBridge.exposeInMainWorld('api', { ... })`.
  `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`,
  `webSecurity: true`. The renderer reaches main **exclusively** through
  `window.api.*`. 1.7 K lines, mirrors the IPC namespaces.
- **`src/shared/`** — `ipc-channels.ts` (the `IPC` constant: 70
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
- New shared DTO? Add to `shared/types.ts`, import on both sides. `ipc-discipline.test.ts` holds it two ways, and the second was added 2026-09-20: the original matches on NAME, so a second copy under a different spelling was invisible to it — exactly the case `architecture/loader.ts` names in its own comment, where it collapsed types "under names the shared layer spells differently" and missed one file over. Comparing BODIES found five, every one a second copy of a shared DTO that the shared side documents and the copy did not: `RuleViolation` (≡ `ArchRuleViolation`, and it rides into the diff-approval payload), `HostDefinition` and `HostReference` (both ≡ `LspLocation`, under a comment saying they are the shape the IPC layer already understands), `MissingServerHint` (≡ `LspMissingServerHint`, broadcast to the renderer), and the CLI's `CompactSummary` (≡ `CompactResult`). All five are aliases now — `ArchLayerDef as LayerDef`, the shape the loader already used — so every call site keeps its name and there is one definition. The gate needs no exemption list; a genuine pair of same-shaped, different-meaning types goes in `KNOWN_SHADOWS` with its reason, like `AgentDef`.

## Main process — subsystem map

Each subdirectory below owns a subsystem. Most expose one or two
classes + register their IPC handlers via a function called from
`main/index.ts`. The summary is one-line "what does this do" so you
know where to look.

### Agent + prompts
- `agent/agent.ts` — `Agent` class, the single-session controller. `runLoop()` has NO step cap (user call 2026-09-06) — a 60-minute wall-clock watchdog, the stuck-detector, spend limits, the 120s stream-idle watchdog and `runaway-stream.ts` (a channel whose 240-char tail already streamed twice before is a model repeating itself — the turn ends with an error, since chunks that keep arriving never trip the idle watchdog and an unannotated model has no `max_tokens`; a free OpenRouter route sat four minutes in Thinking… this way, 2026-09-06) are the guards. Per-iter: `singleTurn()` → provider.stream → emit AgentEvents → if `stop_reason==='tool_use'` execute tools → recurse. Stuck-detector aborts after 3 identical-input failures. (`agent.ts:195`, deps `AgentDeps:90`)
- `agent/agent-defs.ts` — `AgentDef` static catalogue + custom-agent loading (frontmatter + body parser).
- `agent/claudemd-loader.ts` — global + ancestor + project + local cascade for `CLAUDE.md` **and** `AGENTS.md`; chokidar watcher; emits to system prompt. **Neither CLI path had one until
  2026-09-19**, so the CLI ran with none of the project's own instructions —
  while `sub-commands/chat.ts` printed `loaded: CLAUDE.md (48KB)` on the
  welcome card from a bare `statSync`, and `/init` scaffolded an AGENTS.md
  whose own text says "Code (and friends) read this on every turn, alongside
  CLAUDE.md". Told it was loaded, offered a way to write one, never read. The
  REPL loads and WATCHES (a long session should pick up an edit); `vellum task`
  loads once and does not, being one shot. Proved end to end: given a CLAUDE.md
  whose only rule was to sign every answer, `gpt-oss:120b` through
  `vellum task` reasoned "according to rules… must end with line SIGNED:
  VELLUM-MD-OK" and signed it.
- `agent/compactor.ts` — auto-compact when context fills, at `min(0.75, 150000/window)` (`AUTO_COMPACT_CEILING_TOKENS`): 0.75 is the ratio, and the 150k ceiling is what it already means on the largest window anyone ships — so on a 1M-context model the real threshold is 15%, not 75%, and on 128k the ratio still decides. Tier-1 prune fires at 60% fill OR `PRUNE_FLOOR_TOKENS` (20k) absolute — the ratio gate alone was structurally dead: every Ollama model reports a 131k window, so 60% = 78k while the heaviest chat in 1,057 audited requests peaked at 51k, and late-chat requests carried 25-36k of stale tool bodies nothing ever clipped. Fill ratio measures capacity; the bill measures tokens. Replaces `agent.history` in place. **The estimate measures what the PROVIDER is sent, not what history holds.** `Provider.sendsThinking` is true only for Anthropic, which needs a turn's reasoning back to continue it with tools; every other provider here extends `OpenAICompatibleProvider`, whose `buildOpenAiMessages` builds an assistant message from `text` blocks and `tool_calls` and nothing else — Google included. Measured across this machine's archive, reasoning is **62% of everything the transcript holds** (796 KB / ~199k tokens, against 491 KB / ~123k for every tool result put together), and counting it made one real chat read as **112% of a 131k window while actually sitting at 44%**; the tier-1 prune fired at message 24 instead of 65, and that prune clips `read_file` bodies, so the overcount paid for its own re-reads. `estimateMessageTokens`/`estimateContentBlockTokens` take `{countThinking}`, defaulting to TRUE — the errors are not symmetric, over-counting compacts early while under-counting overruns the real window and fails the request, so a provider earns the discount by declaring it.  `splitPriorSummary` lifts the PREVIOUS summary out before building the transcript and passes it to `buildCompactionPrompt` separately — left in place it got summarised again every pass, decaying the original goal. Writer and reader share `COMPACTION_MARKER`. `capSummary` bounds the summariser's output at `MAX_SUMMARY_RATIO` (0.5) of the block it replaces, floor `MIN_SUMMARY_TOKENS` — nothing checked this before, and a verbose local model can return a "summary" the size of the transcript, leaving the fill ratio where it was so the next turn compacts again forever. The cut lands on a paragraph or line boundary and says it was truncated. In `agent.ts`, two consecutive auto-compact failures stop the loop retrying (`MAX_AUTO_COMPACT_FAILURES`) and surface one visible error instead of burning a model call per turn in silence.
  A `run_skill` body is the second casualty, found 2026-09-19 and the same bug
  one subsystem over. `run_skill` RETURNS the skill text, so its `tool_result`
  IS the protocol the model was told to follow, and `Agent.skillsLoaded` was an
  add-only Set with no removal anywhere in main. The `vellum-design` body
  measures 5,422 characters in every one of this machine's seven archived
  loads, far past `MIN_PRUNE_CHARS`, so the FIRST prune cut it to 400 while the
  Set went on vouching for it — and the write gate's own refusal is what says
  what that costs: "This is asked once — every later write to files <skill>
  covers goes straight through." The once it promised was exactly what got
  thrown away, and every later write to a covered path cleared a gate checking
  a fact nobody held. `pruneToolResults` now also returns `forgottenSkills` and
  the Compactor calls `Agent.forgetSkill`, with the same survivor subtraction —
  a skill loaded twice, once in the clipped region and once in a kept turn, is
  still legible. Two things it deliberately does NOT do: it leaves `skillsRun`
  alone, because that is what gives the session the skill's extra TOOLS and its
  turn-end checks and compacting a transcript is no reason to revoke a
  capability; and it reopens the gate ONLY for a skill the model actually ran,
  because the gate also marks a skill it REFUSED on — on purpose, so a model
  that decided the skill does not apply is not asked twice — and reopening that
  one is the loop that marking exists to prevent.
  Both tiers now hand their casualties to the file-state tracker: `pruneToolResults`
  returns `forgottenReads` (the paths whose `read_file` body it clipped) and the
  summarising path forgets every read in the block it replaced, minus anything still
  legible in the survivors. Without that, compaction removed the file content the
  read-before-edit invariant stands on while `hasBeenRead` went on saying yes — so
  the model built a SEARCH block from memory, missed, and did it twice more before
  the stuck detector fired.
- **Skill state is derived from the history, not carried beside it (2026-09-19).** `skillsRun` and `skillsLoaded` are fields on the Agent, and `ensureAgent` replays the persisted MESSAGES and nothing else — so a REBUILT agent came back with both empty while the replayed transcript still held the `run_skill` call and its body. Three things broke silently: the skill's extra TOOLS vanished (`activeSkillTools()` returns nothing on an empty set, so the model called a tool from its own transcript and was told `Unknown tool: design_direction` — measured in the archive, in a conversation where that tool had already answered twice), its turn-end CHECKS stopped running, and the write GATE asked again for a body sitting right there. An agent is rebuilt on a model change, a key change, eviction from the parked-session cache, and resuming a chat after a restart, which is the ordinary case. `replaceHistory` now derives both through `prune.ts`'s `skillsVisibleIn`, at the one place a history is installed, because nine call sites install one. The two halves are NOT symmetric and the asymmetry is the design: `skillsRun` UNIONS (it is a capability — a compaction replaces the history with a summary that names no skill, and revoking the tools for having tidied a transcript is the thing the Compactor deliberately avoids), while `skillsLoaded` is exact (it answers whether the body is in front of the model). Legibility is read off the `</skill>` close that `formatSkillBody` writes, since a clipped result keeps the opening tag and loses the close. The first version cleared both and no test caught it — the mutation sweep did, by showing that removing the clear changed nothing.
- `agent/file-state-tracker.ts` — read-before-edit invariant. Tracks file content snapshots. Module registry + `invalidateAllFileState()` — SnapshotStore.restore fires an onRestore hook (wired in main/index) that marks every tracked path stale on every live tracker (`markAllStale`, snapshots kept — edits re-read from disk). `forgetRead(path)` is
  the stronger neighbour, used by the Compactor: stale means "the bytes moved under
  us" and keeps the snapshot, forget means "the model no longer has the content" and
  drops it so `hasBeenRead` goes false. The refusal that follows returns the file, so
  forgetting costs a re-read at most, never a wrong edit.
- `agent/file-watcher.ts` — `FileStateWatcher` for the external-change guard in the diff overlay. `start()` returns before chokidar is watching — it is the `ready` event that says the guard is live — so `ready()` exposes it as a promise. Its tests used to sleep a guessed 120ms for the initial scan and then a computed `awaitWriteFinish + debounce + slack` before asserting; under a full parallel suite the scan outran the guess and the change went unobserved, failing about one run in six while passing every time in isolation. Positive assertions now wait for the CONDITION; the negative ones keep their sleeps, because proving something did not happen means giving it the time in which it would have.
- `agent/modes.ts` — the `MODES` map, THREE modes: `ask` / `agent` / `design`. **`getMode(id)` answers an id it does not know with `DEFAULT_MODE` (`agent`), never null** — right for a chat row persisted by an older version, and wrong as the answer to someone asking for a mode. `src/cli/types.ts` carried a FOURTH copy of `ModeId` declaring `plan`, `agent-yolo` and `multitask`, so until 2026-09-19 the CLI's `/plan` — description "no writes, design discussion" — set the label to `plan`, persisted `plan`, and ran the agent in AGENT mode: a user asking for the mode that cannot write got the one that can, with the status line agreeing with them. `/yolo` inverted the same way (it warned that every write would auto-apply, then handed over a mode that prompts for each, while `Hint.ts` painted the pill red for it), and two green tests in `slash-switching.test.ts` asserted exactly that behaviour. The CLI's union is now `'ask' | 'agent'` with `CLI_MODE_IDS` beside it as the one runtime list, `/mode <name>` validates before switching (it is the one mode surface taking free text), `asModeId` in `index.ts` exits on an unknown `--mode` rather than casting, and `setMode` refuses by name as the backstop. `design` is deliberately not offered there, for the reason that removed `search_code`: its protocol is to screenshot after every UI change, and `take_screenshot` and `browser` are both in `NON_CLI_TOOL_NAMES`. `cli-modes.test.ts` asserts that exclusion against its CAUSE, so wiring a browser into the CLI fails the test rather than leaving the mode quietly unavailable. Note the two AXES: the desktop's `/plan` is a PERMISSION-mode action (`enterPlanMode()`), while `/agent` and `/design` are `changeMode`; the CLI has no PermissionEngine at all, so it has one axis. The personas and tones (`plan`, `debug`, `multitask`, `architect`, `reviewer`, `tester`, `investigator`, `implementer`, `slow`, `story`) are gone as modes — what survives of them lives in `.vellum/agents/` definitions, which `new_task` dispatches. `design` = the seeing-agent loop as a hard protocol (screenshot after every UI change, judge vs taste.md, iterate). `toolsForMode()` capability filter. **ModeId is hand-mirrored in FOUR places**: modes.ts + shared/types.ts + renderer lib/types.ts + cli/types.ts — and the fourth is not a mirror but a deliberate NARROWING to `ask | agent`, since `design` needs the browser tools the CLI strips.
- `agent/subagent-manager.ts` — multitask-mode parallel child agents. `new_task` tool spawns them; `SubagentRow` renders inline in timeline. `narrowToolsForAgent` applies a def's `tools:` allowlist but always keeps `interact` tools, the same exemption `toolsForMode` makes: `attempt_completion` and `ask_followup_question` are how a turn ENDS. A plain name filter removed them, so built-in `explore` — four read tools, instructions that say "finish with attempt_completion" — was told to call a tool it had not been given, as was every custom agent in `.vellum/agents/` naming `tools:`. **A child's deps are `childDeps(parentDeps, …)`, and two of them are not inherited (2026-09-19).** The spread is right for the workspace, the terminal, the diff queue, CLAUDE.md, the rules and the secrets — those belong to the machine and the folder. `fileStateTracker` does not: it is the read-before-edit invariant's memory, a child is a fresh agent that has read nothing, and sharing the parent's would let it edit on the strength of a read from someone else's context. Passing none is worse — the gate is `ctx.fileStateTracker && !hasBeenRead(…)`, so an absent tracker is no gate, and `general-purpose` declares `tools: []`, which means every write tool the mode permits. Neither the desktop factory nor the REPL's ever passed one, so that is what every child had. `compactor` is not inherited either, because it is BOUND to an agent: a child that hit 75% would rewrite the PARENT's transcript from inside its own loop. `dispatch` builds it one of its own once the agent exists. **The child's report is the `result` ARGUMENT of its `attempt_completion` call**, captured from the `tool-execute-start` event; the tool's own return value is the stub's `(handled by agent core)`, and until 2026-09-02 that placeholder was what every parent received as its child's report. **A child may not hold, or be told to use, a tool its HOST removed (2026-09-20).** `dispatch` built the child's list from `toolsForMode(mode, mcp)` — the REGISTRY — and a host's removals live in the parent's `AgentDeps.tools`, so the narrowing went around them. Measured on the CLI, which strips three: the parent runs with 14 of the registry's 17 and a dispatched `general-purpose` child came back with all three revived — `search_code`, `take_screenshot`, `browser`. Two cannot work in a terminal at all, and `browser`'s own refusal names `take_screenshot` as the way round it, which cannot work there either. `explore` got `search_code` back — the one tool the CLI removed BECAUSE the model kept taking it as the exit from a failed `search_files` and losing a turn to it, three such failures across 27 runs by that exclusion's own comment. `toolsForChild` intersects with the parent, which cannot narrow a mode by accident: only `agent` and `design` carry `new_task` and both carry the whole registry, so what the parent lacks is exactly what its host took away. MCP tools are exempt and have to be — they are merged per TURN in `agent.ts`, never in `deps.tools`, and a name-only intersection would drop every one of them from every child. The second half is the PROSE: a def names its tools in `tools:` and again in `instructions`, and the prose cannot know its host, so `instructionsForChild` compares declared against granted and appends what is missing — no scanning of the text, and a user's own `.vellum/agents/*.md` is covered the same way. A source gate holds the two call sites, since both functions are pure and passing says nothing about the one place that uses them. `joinReport` sends the child's final prose along with a sign-off that only describes it ("Listed all source files") — handed the sentence alone, gemma4 re-dispatched the same survey fifty times.
- `agent/prompts/families.ts` — the behaviour contract, written THREE ways. `familyForModel()` (providers/model-profile.ts) picks `anthropic` (terse, no worked examples, no tool-name warnings — Claude degrades when over-specified), `openai` (explicit step order, shown output shape), or `generic` (everything spelled out + exact tool names + one call per message — the open-weights tier). Keyed on the MODEL id first so `anthropic/claude-*` over OpenRouter still gets the Anthropic contract; unknown → `generic`.
- `agent/prompts/base.ts` — blocks every family shares verbatim so they cannot drift: identity, shell-is-a-tool, read-before-edit, honesty contract, completion discipline, stop conditions, explore delegation, and durable memory via `AGENTS.md`.
- `agent/prompts/system.ts` — **split in two, and the split is load-bearing.** `buildSystemPrompt(args)` is the CACHEABLE half: family contract + mode addon + workspace path + installed skills + DNA + CLAUDE.md/AGENTS.md fragments + memory digest + taste.md. It is byte-identical for the life of a session. `buildVolatileContext(args)` is the per-turn half — working set, path-scoped rules, dev servers, live preview (URL + console errors via `getActivePreview`), high-churn files (`GitService.churnSummary`, 90d/top-8/30-min cache), core files (`DependencyGraphStore.coreFiles`), tool reliability hints, the file map — wrapped in `<workspace-context>` and appended by `agent.ts` to the LAST message instead of stored in history. Every provider that caches matches a PREFIX; the working set changes every turn, so keeping it in the system prompt re-evaluated the whole ~4100-token prefix each time (measured: TTFT flat at ~3.5s, zero cache reads across 500 requests). `prefix-stability.test.ts` fails if a per-turn signal goes back into the system prompt. That guards by inspection; the FIELD says the property does not always hold. Of the four archived conversations with three or more requests and a recorded `systemSha256`, two had more distinct prefixes than their model and mode changes explain — one ran 97 requests on a single model and produced THREE, the second appearing seven minutes in with no switch. The log records the hash of the whole half, so the change was visible and its cause was not; the candidates are the DNA fingerprint read from disk every turn, `.vellum/taste.md` read every turn, and `agentShellDialect()`, which answers null until it resolves and so omits a section and then adds one. `agent/prompts/prefix-watch.ts` hashes each part and logs `[prefix] cacheable half changed: <names>` when one moves — hashes only, never content, since these parts hold a user's CLAUDE.md, memory digest and taste file. Not an error: a user editing CLAUDE.md mid-session SHOULD change it. What makes it worth saying is the bill — measured across the audit log, 77% of this harness's input is read from a provider cache, and every prefix change starts that over. Neither half restates the tool list — those travel in the API's `tools` field.
  Two lines earn their place in the cacheable half: **the shell dialect** (`agentShellDialect()` in terminal/manager — bash or PowerShell, omitted while unresolved) because a model told only `Platform: win32` writes cmd.exe, and `dir /b /s "%USERPROFILE%\.vellum" 2>nul` under Git Bash created a FILE called `nul` in the user's repository (2026-09-14); and in the VOLATILE half **`## Git`** — branch → upstream, the ahead/behind gap, remotes, the signed-in login, and `connectionGap()`'s one blocking fact — which replaces three shell calls and stops a push that was always going to fail.
- `agent/prompts/tasks.ts` — the model calls that are NOT the agent loop: `COMPACTION_SYSTEM` + `buildCompactionPrompt` (named sections; **State** is the one the next agent acts on) and `TITLE_SYSTEM` + `buildTitlePrompt` (mirrors the user's language, bans the "Analyzing…" openers, examples in EN + TR). Both title call sites in `ipc/chat.ts` read from here — they used to be two inline copies that had drifted. The commit-message prompt stays in `git/commit-message-generator.ts`; it belongs to that pipeline.
- `agent/textual-tool-call.ts` — a tool call the model TYPED in its chat template's syntax (Gemma 4 over Ollama Cloud, two shapes: `<tool_call:execute_command{command:<|">…<|">}<tool_call|>` and `<call:write_to_file content:<|">…<|">,path:<|">x<|">/>`, no native call streamed; user screenshots 2026-09-05 and 2026-09-06). The calls are complete, so `singleTurn` turns them into synthetic tool uses the loop executes, emits `tool-use-start/stop` so the rows render, strips the typed forms with `text-replace-tail` — the prose the model typed BETWEEN calls survives as the `replace` — and flips the stop reason to `tool_use`. Bare values in the template's own dialect (`<|">` strings and unquoted keys inside `[{…}]`) are rewritten to JSON before parsing. Only registry names are taken. Same family as the gpt-oss completion leak and `tool-arg-leak`.
- Turn-recovery ladder in `agent.ts` runLoop: `max_tokens` cutoff → auto-continue nudge; `MidStreamError` after visible output → partial salvaged into history (hard-steer salvage shape) + continue nudge — both share `MAX_TRUNCATION_CONTINUES = 3` and emit `user-injected {auto: true}` (rendered as a centred "auto" system note, never a user bubble; live-session only). `executeTool` intercepts `__invalidJson` args (post-repair failures) with a precise re-issue error before the tool body runs (`new_task` exempt — parses concatenated JSON itself).

### Providers
- `providers/types.ts` — canonical `Provider` interface + `ContentBlock` union (text / thinking / tool_use / tool_result — **Anthropic shape is canonical**).
- `providers/anthropic.ts` — native SDK; `AnthropicProvider`.
- `providers/openai-compatible.ts` — base class; `OpenAIProvider`, `DeepSeekProvider`, `OpenRouterProvider`, `groq.ts` extend it. Translates canonical shape ↔ OpenAI chat-completions.
- `providers/google.ts` — Gemini (GoogleGenAI SDK).
- `providers/ollama.ts` — Ollama CLOUD (`https://ollama.com/v1`, Bearer key): gpt-oss 120b/20b, deepseek-v3.1, qwen3-coder, kimi-k2, glm-4.6 catalog.
- `providers/registry.ts` — `getProvider(id)` factory + model metadata. `ModelMetadata.maxOutputTokens` sets the OpenAI-compat output cap per model (`resolveMaxTokens`: request > model cap > OMITTED). The old fallback was a flat 4096, which clamped every model the catalog had not annotated (gpt-4o, gpt-4.1, several OpenRouter slots) and truncated long writes mid-file for no logged reason. Omitting `max_tokens` lets the provider apply the model's real maximum instead of asserting a number we do not know.
- `providers/json-repair.ts` — `tryRepairJson()`: conservative repairs for almost-JSON tool args from weak models (fence strip, object extraction, trailing commas, stack-ordered completion of truncated output; every candidate JSON.parse-validated, mismatched brackets refused). Wired at openai-compatible's tool-use-stop; unrepairable → `{__invalidJson}`.
- `providers/fast-model.ts` — separate cheaper model handle (used for commit-message generation, title auto-generation, etc.). Haiku → gpt-4o-mini → `pickCheapestDependable` on the current provider. That last step SKIPS free-tier slots (`isFreeTierModel`): a zero price sorts first under "cheapest", so every auto-title went to a promotional OpenRouter model, and a retired one returned `404 This model is unavailable for free` on every request. Cost is the tiebreaker, not the whole ordering; a provider offering nothing else still falls back to free.
- `providers/retry.ts` — `withRetry()` + `streamWithRetry()` for 429/502/503/504 + network-layer errors. 3 retries, 1s → 2s → 4s backoff. Pre-stream only — mid-stream errors wrap in `MidStreamError` to prevent duplicate output.

### Persistence
- `persistence/db.ts` — `getDb()` returns the singleton `better-sqlite3` handle. `vellum.db` in `userData`. Migration is idempotent. Creates `chats`, `messages`, `messages_fts` (FTS5), `snapshots`, `vec_index`, etc.
- `persistence/chat-store.ts` — `ChatPersistence`. `createChat`, `appendMessage`, `loadHistory`, `listAllChats`, `listChats(workspaceId)`, `searchChats(query, limit)` (FTS5), `forkChat(srcId, throughIdx)`. **Read-from-FTS only; never trust `--user-controlled` text for queries unsanitised** (the store strips operators).
- `secrets.ts` — `SecretStore`. DPAPI (Windows safeStorage) at rest. Per-provider + per-workspace key tiers. Generic key/value too (legacy Tavily, etc.).

### Workspace + filesystem
- `workspace/service.ts` — `WorkspaceService`. **Per-session sandboxes (2026-09-02):** a chat with no project gets `~/VellumCode/sessions/<id>` on its first tool (`adoptScratchRoot(chatId)` → `sessionRoot`), not the shared default folder; `ChatSessions.Switch` rebinds the root to the chat's project or sandbox (`rebindRootFor`), `Create` detaches from a sandbox so the next chat gets its own, and boot restores `lastWorkspace` ONLY when it is a registered repository (`isRegisteredProjectPath`) — a folder opened once through the switcher used to come back silently as the root of every project-less chat. `getRoot`, `setRoot`, `resolvePath` (**path-traversal hardened — rejects `..` escapes and absolute paths outside root**), `listFiles`, `getAllFiles` (gitignore + `.vellumignore` cascade, 60s cache — dropped by the write tools, a snapshot restore and every `execute_command`; there is no file watcher behind it), `searchFiles`. Also has `fs.{createFile,createDirectory,rename,delete,copy,revealInOS}` for renderer-driven FS ops.
- `editor/diagnostics-bridge.ts` — Monaco markers ↔ main. Round-trips via the renderer because LSP markers live in Monaco state.

### Diff approval
- `diff/queue.ts` — `DiffApprovalQueue`. Every `write_to_file` / `replace_in_file` pauses here. Permission-engine-gated (mode `accept-edits` auto-approves edits, `ask` confirms). Surfaces `IPC.Diff.Request` to renderer; response decision drives apply / edit / reject.

### Tools — seventeen, on purpose

The registry once held 118. A long tool list does not sit quietly in the
context; it competes for attention, and past ~20 definitions selection accuracy
falls (a plausible-looking wrong pick, or an invented name). opencode ships 12,
Cursor ~15. Thirty-four of ours were shell wrappers — `git diff` and
`npx tsc --noEmit` are one `execute_command` away, and a model drives a shell
from training rather than from seventeen tool descriptions it must read first.
**Adding one back is a decision, not a side effect:** `registry.test.ts` fails
above 20 tools and on any `git_*` / `gh_*` / `npm_*` / `format_*` name.

Measured cost of the seventeen: **13.5 KB of definitions ≈ 3,467 tokens on
every request**, the single largest block of the per-turn floor. (It read 13.2
KB / 3,376 until `replace_in_file` gained its `edits` array on 2026-09-19 — 46
tokens a request against a failure class that cost a whole round trip every
time it fired.) `size.test.ts` prints
it on every run and fails past 20 KB, so a description that runs away shows up in
the diff rather than only in the bill. Duplication is the thing to hunt —
`new_task`, `execute_command` and `run_skill` each carried the same facts twice
(the agent list, the timeout numbers, where skill ids come from) and lost 177
tokens to deduplication alone.

- `tools/registry.ts` — the 17-entry `ALL: Tool[]`. `getAllTools(mcpManager?)` merges static + plugin + MCP-bridged. `toolsForMode(mode)` filters by capability.
- `tools/types.ts` — `Tool` contract + `ToolContext`. **`errorKind` has three values and the line between them is not obvious, so: `fault` (the default when the field is absent) is the tool's own failure AND a call the model got wrong — a missing argument, a malformed shape; `sessions`, `update_plan` and `new_task` all treat theirs that way, one of them with a test. `exit` is the world answering. `refusal` is the harness DECLINING something it could otherwise have attempted: read-before-edit, a command that waits for a keyboard nobody is at, a URL this session may not open, a capability this host does not have. The distinction is not cosmetic — `agent.ts` counts only faults, and a fault joins `recentFaults` (a third of a shape appends "has now failed 3 times here"), counts in `ToolMetricsStore` (≥30% becomes a system-prompt line), and has its shape recorded as a pitfall. `browser`, the most-used tool in the archive, spent all three on its own guards until 2026-09-19. **`execute_command`'s BACKGROUND branch was the same mistake, found 2026-09-20.** The blocking path had it right — `Command exited with code N` is an `exit` — and the background branch, written later, left both of its equivalents bare: a start whose process died in the settle window (`EADDRINUSE`, a missing dependency) and a read of a session that has since exited. Both are the world answering and both were charged to the tool, so the ordinary design-loop sequence — start a dev server, screenshot it, read its output — cost two faults for a port already in use, on the busiest tool there is. `NO_BACKGROUND_SUPPORT` was bare too, and "a capability this host does not have" is this paragraph's own wording for a refusal. A session id that was never handed out stays a fault: nothing ran, so there is no world to have answered.** `guard-refusal.test.ts` holds the line by calling the tools. Optional deps: `workspace`, `signal`, `terminal`, `requestDiffApproval`, `skillLoader`, `subagentManager`, `agentBrowser`, `fileStateTracker`, `secrets`, `mcpManager`, and others that outlived their tools (main-process callers still use them).
- `tools/file-ops.ts` — `read_file`, `write_to_file`, `replace_in_file` (SEARCH/REPLACE blocks).
  **The read budget:** without an explicit range `read_file` returns
  `DEFAULT_WINDOW_LINES` (500), then an exact resume line and — when a language
  server can supply one — `LspHost.outline`, the file's symbols with their line
  numbers. An explicit start_line/end_line lifts the ceiling to
  `MAX_WINDOW_LINES` (2000): asking for a range IS the model choosing, and the
  budget exists to make it choose, not to overrule it. 500 leaves 92% of this
  repo's source files whole, so the common read is unchanged; what changes is
  `agent.ts` — 3,199 lines on 2026-09-19, ~25,000 tokens — which used to arrive whole on
  request against a 7,700-token average turn. The outline is the shape of the
  rest for a few hundred tokens. With no server there is no outline and none is
  invented; the cut is still stated exactly. **The re-read the model already has (`tools/unchanged-read.ts`, 2026-09-19):** `read_file` is the largest thing this harness sends — 268,815 of the 490,890 tool-result characters in the archive, 55%, over 466 calls. Walking those reads pairwise, 17 asked for a range already read with no write to that path in between, every one inside a single `gpt-oss:120b` conversation, 13 of them the same 3,662-character `script.js` 1 to 20 steps apart. A default read of a file the model demonstrably still holds now answers with one line saying so instead of the body. It cannot be a refusal: compaction really does take read bodies away, so `hasBeenRead` — false the moment the Compactor calls `forgetRead` — is the signal that separates "already has it" from "correctly noticed it lost it", and `hasChangedSince`, `isStale` and `seenExtent` cover the rest, the last of them so that asking for MORE of a file passes straight through. Two exits, both load-bearing: an EXPLICIT RANGE always delivers (the read budget's own rule — asking for a range IS the model choosing) and it is deliberately NOT advertised since 2026-09-20. The notice used to end "To be sent the text anyway, read it with start_line and end_line", and a model handed a bypass uses it: measured over six runs of one three-part task on `gpt-oss:120b`, counting notices answered by re-reading the SAME path with a range, **8 of 16 (50%) with that sentence against 8 of 37 (22%) without it**. Each one is the body arriving a round trip later — the saving handed back with a turn added, which is worse than never withholding it. A model that wants a part it has NOT seen already passes through on `seenExtent`, so the sentence bought nothing, and it gives up after `MAX_ECHOES` (3), because a model that ignored 3 notices will ignore the 4th and a dead end costs more than the duplication. The count resets on a CHANGE and not on a delivery, or 3 notices and 1 body would alternate forever instead of settling. Replayed over the archive: 41,618 characters, ~10,400 tokens, 15% of everything `read_file` sent. The tool DEFINITION is untouched — it is the per-turn floor, and the notice explains itself only when it fires. **Matching (`tools/search-match.ts`, 2026-09-05):** a SEARCH resolves through `findSearchMatch` — exact substring, then line windows under trailing-whitespace / trimmed / collapsed-whitespace normalisation, then the needle unescaped (`\n` → newline), then a block anchor (first and last line equal, half the middle equal); the strictest level that finds anything wins, and at EVERY level a second location is `ambiguous` and nothing is edited — `includes` + `replace` used to rewrite the first of two occurrences in silence. The O(n²) whitespace fallback is gone. **A miss that started in the right place names the line that drifted.** When the SEARCH's first line IS in the file, `firstDivergence` aligns the two and reports the first line they disagree on — sent against found, with both line numbers. Before it, the answer was the whole nearest region: measured on the archive's own case, a ninety-five line SEARCH of a function whose opener sat on line 57 exactly as sent produced a 4,158-character, 102-line dump and left the model to diff a page by eye. The divergence report is 7 lines — 86% smaller, and it IS the edit. **And it shows what the eye cannot (2026-09-19).** The report printed `you sent` against `the file` and let the reader compare them — which, when the difference is a tab against spaces or a trailing space or a CR, is two lines that render IDENTICALLY under a sentence saying they disagree. Measured in the archive: of 63 `execute_command` calls, **18 (29%) are `cat -A script.js` or `sed -n '12p' script.js | cat -A`** — the model asking the shell for the bytes of one line because the failure would not show them. `readsTheSame` decides whether the two collapse to the same text for a reader who cannot see whitespace, and only then does `revealInvisibles` mark them (· space at the ends, → tab, ␍ CR, ␢ non-breaking space) and a line name the glyphs. An ordinary report is byte-for-byte unchanged: indentation is not noise until it is the difference. Without an anchor the two texts are unrelated and "line 1 differs" teaches nothing, so the region is still shown then. The head line is unchanged on purpose: `faultShapeOf` keeps it, and splitting it would make one wall look like two in the telemetry and in Marginalia's pitfalls. **Marker tolerance:** markers are five-plus characters, not seven (gpt-oss:120b sends six; four of its eight faults on 2026-09-02), `recoverSearchReplace` reads `>>>>>>> REPLACE` standing in for a missing divider and the result says so, the divider also accepts `<<<<<<< REPLACE`, and every parse failure returns `diagnoseSearchReplace` — which names the missing marker and quotes the canonical shape. Two of the three markers name themselves, so a model reasons its way to `<<<<<<< REPLACE` for the middle one; measured in a sandbox run, it sent that same broken divider three times against one file because "Check the marker syntax" never showed the syntax. **Deletion:** an EMPTY replacement removes the searched text. The block regex required a newline between the replacement and the closing marker, and the divider's own newline had already been consumed, so `=======` followed straight by `>>>>>>> REPLACE` could never match — all three markers present, in order, each alone on its line, and the diagnosis said they were out of order. Removing text had no expression in the `diff` path at all (the `edits` path always could). The terminator now belongs to the marker and is stripped back off, so every existing block parses unchanged; the optional group is LAZY, because greedy it read a two-block diff as one block with the rest of the file inside it. **A cut is not a typo:** a replacement over `LONG_REPLACEMENT_CHARS` (200) missing only its closing marker is reported as a cut-off argument with the fix that works — smaller pieces in `edits` — rather than as a forgotten line; measured, two such diffs (706 and 872 characters of replacement) were told to add a terminator eight seconds apart and the model resent the same oversized edit. A SHORT block missing its marker still reads as the forgotten line it usually is. **Line endings:** `normalizeEol`/`detectEol`/`applyEol` — all matching happens in `\n` space and the file is written back in its own style. On a Windows checkout (`core.autocrlf=true`) every file is CRLF, which used to make single-line SEARCH match and MULTI-line SEARCH silently never match; a CRLF *diff* parsed to zero blocks. `eol.test.ts` locks both.
- `tools/search.ts` — `list_files`, `search_files`. The search is a REAL regex
  search: it passes `regex: true`, which it did not until 2026-08-31 — the
  pattern was escaped to a literal, so `verify\\w+\\(` looked for those
  characters, and the no-match message then told the model to escape *more*.
  **The no-match advice names `search_code` only where it can run (2026-09-20).**
  That tool was removed from the CLI BECAUSE the prompt families named it as the
  exit from a failed search and the model took it and lost a turn — three such
  failures across 27 runs, 8% of all tool calls, by that exclusion's own comment.
  The prompts were fixed and this message went on naming it, which is the same
  exit by a shorter route: it is read at exactly the moment the model is deciding
  what to do next. `ctx.semanticSearch` is the gate, the same signal the HTTP
  runner allowlists on. The rest of the advice is unchanged, because a dead end
  costs more than the suggestion it replaces.
  Both caps are now reported instead of silent (`SearchOutcome.hitMatchCap` /
  `filesSkipped`): a truncated result the model believes is complete is worse
  than an error, because it counts the call sites it can see and refactors
  against that number. `globMatches` also retries a leading-globstar pattern
  without it, since minimatch reads `**/*.ts` as at-least-one-directory-deep and
  that is the example in the tool's own schema. `list_files` takes `name:` for a
  fuzzy path match over the whole workspace (`WorkspaceService.findFilesByName`
  + `subsequenceScore`) — Cursor ships a dedicated `file_search` for this; we
  folded it in rather than spend a registry slot. The scorer tries the BASENAME
  first and on its own: a leftmost scan of the full path grabs the earliest
  characters it can, so `compactor` against `src/other/compactor.ts` starts at
  the `c` in `src` and scores as a directory match. Its 200-entry cap now
  reports itself the way search_files' does.
- `tools/semantic-search.ts` — `search_code`: embedding search over the workspace index, wired through `ToolContext.semanticSearch` (assembled in `agent.ts` from `vectorStore` + `indexEmbedder`). Clears the "why can't the shell do it" bar because a weak model writes bad regex — it greps `handleAuth` when the function is `verifySession`, gets nothing, and burns turns guessing synonyms. The index (chunker + VectorStore + embedders) was fully built and reachable ONLY through an opt-in `@codebase` mention in ask mode. Every failure path names `search_files` as the fallback; a dead end without a recovery costs a whole turn. Also in the `explore` subagent's tool list.
- `tools/exec.ts` — `execute_command` (PTY via TerminalManager, 10-min timeout).
  **The replacement for every removed wrapper.** `background: start|output|stop|list`
  runs what `run()` structurally cannot: a process with no exit. A dev server used
  to burn the whole timeout and return nothing, so the tool told the model to ask
  the user to start one — while design mode's protocol says to screenshot a
  running app after every UI change. `start` returns once the process has spoken
  (`timeout_ms` doubles as the settle window), carrying the session id and any URL
  the dev-server sniffer picked up; a process that dies inside that window comes
  back as an error with its own output as the reason, not as a session id that no
  longer exists.
  **`start` settles on an EVENT, not a clock (2026-09-19).** `startBackground`
  was `await new Promise(r => setTimeout(r, settleMs))` and nothing else, then
  read `running` once at the end — so every `background: "start"` cost the FULL
  window even when the process had died in 40ms or printed its address in 200,
  while the tool's own description said it "returns once the process has
  spoken". The agent starts a dev server and then screenshots it, so that wait
  sat on the hot path of the design loop. Two things end it early now: the
  SESSION ENDING (polled every `SETTLE_POLL_MS`, 50ms — polled and not hooked
  on `onExitFns`, because `dispose` deletes a session without running those,
  and a terminal the user closed is the second way a wait ends), and a NEW URL
  that survives `SERVE_GRACE_MS` past it — the grace is load-bearing, since
  returning on the URL alone reported a live server for a process that printed
  its address and died in the same breath, which is the exact failure `; exit`
  exists to prevent. There is deliberately no "spoke, then went quiet"
  heuristic: a PTY echoes the command line back the instant it is written, so
  output exists before the process has started. It also removed a flaky test —
  the exit-path test had been a race with node's own startup, widened 2.5s →
  8s for that reason and still failing under a full parallel suite, because
  widening a sleep is not a fix for a race. The terminal suite went 74.7s →
  18s.
  **Detach on serve (2026-09-06):** a BLOCKING run that prints a local URL and is
  still alive `SERVE_GRACE_MS` (2s) later is a server the model forgot to
  background — `run()` returns `{detached: true, urls}` and the process carries on
  as a background session under the same id (`TerminalManager.run` and the CLI's
  `shell-runner` both), and the tool answers with the session_id and "do not start
  it again". Before this `npx http-server -p 8080` sat in the call until the
  ten-minute timeout killed it.
- `tools/trim-output.ts` — `exceedsBudget` (32 KB OR 2000 lines — bytes and lines are different ways to be too big) + `truncateToolOutput`. Two shapes: `findFailureRegions` detects a failing run (vitest/jest/tsc/npm/pytest/go/rustc patterns, anchored to line starts) and keeps the banner + every failure ±6 lines + the summary, dropping the passes between — head-and-tail is right for a file and WRONG for a test run, where the banner and the count survive and the assertion that failed is exactly what gets thrown away. Everything else falls through to line-aware head/tail with the exact hidden range. Returns the ORIGINAL when trimming would not shrink it: a 2,010-narrow-line result costs more in marker text than it saves.
- `tools/output-store.ts` — `ToolOutputStore`. Writes an overflowing result to `userData/tool-output/` before trimming and names the file in the preview, so the hidden middle is recoverable instead of lost. **Both CLI paths have it since 2026-09-20.** `agent.ts` reads `store ? (await store.bound(…)).content : truncateToolOutput(r.content)`, so an absent store is not "no overflow handling" but trimming with nothing kept — on the two surfaces where a build log is most likely. The MOUNT is half the fix and goes with it: the preview says `read_file "//tool-output/<file>"`, that path resolves only through `WorkspaceService.setManagedReadDir`, and saving without registering it would be worse than not saving, since the model would be told to open a file it cannot. It costs nothing until something overflows — `bound()` hands short output straight back and writes only when trimming would really remove something — and each path sweeps the 7-day retention once at construction, which is what the desktop does at boot. Proved live: through `vellum task`, `gpt-oss:120b` hit the budget and called `read_file "//tool-output/tool_mu96kxrn_call_b584lryp.txt"` on the parked file. Reachable ONLY as `//tool-output/<file>` through `WorkspaceService.setManagedReadDir` — one flat directory, reads only, no listing, `resolvePath` doesn't know it so it stays unwritable. 7-day retention, swept on boot + hourly.
- `tools/plan-tool.ts` — `update_plan`, the model's task list (TodoWrite / Cursor to-dos register): the COMPLETE list each call, pending → in_progress → completed. Removed 2026-08-17 as "prose, not a widget" because nothing rendered it; back 2026-09-02 for what the harness could not do with prose — `agent.ts` keeps the last list (`plan`), the recap reports it, and a turn that ends — by `attempt_completion` or by prose — with open steps gets them handed back once (`buildPlanNudge`, `planNudged`). This is the only end-of-turn nudge: the older "you stopped without attempt_completion" nudge fired on a proper prose close and bought a second summary (2026-09-02). The transcript row IS the tool call: `PlanChecklist` renders the input's steps, `runClass` 'plan', `run.plan.*` / `tool.plan.*` keys. Small on purpose — titles and statuses, an optional note; the old version demanded a summary paragraph every call, which was the resend cost the removal measured. Eval `plan-the-work` checks the model reaches for it unprompted on a three-part task. **The parser is generous about the WRAPPER too, since 2026-09-19.** It was already generous about a step — bare strings, seven keys for the title, a coerced status — and rigid about the envelope, so a model that got the plan right and the wrapper wrong had the whole plan thrown away. Measured on `gpt-oss:20b`: `update_plan called 1x, every call failed` in the one run of five where it reached for the tool the task is about. `unwrapSteps` now takes a list quoted into a JSON string, a single step sent without its array, and a list nested one layer under `steps`/`plan`/`items`/`tasks`/`todos` — bounded at two, because a plan is not nested three deep. And the refusal says what ARRIVED (`describePlanInput`: the type, the object's keys, or how many entries carry no step text under any known key), the same reason `diagnoseSearchReplace` exists.
- `tools/sessions-tool.ts` — `sessions`: list / read / search / send over the app's other chats, through `SessionControl` (built in `ipc/chat.ts`, which alone knows which sessions are live; `sendToSession` is the same path `/tell` uses). The model could not see parallel sessions at all before; "what did the other chat find" was a guess. Desktop only — a headless host without the control gets a refusal.
- `tools/subagent-tools.ts` — `new_task`. Dispatches `explore` (read-only survey) or `general-purpose`. Every prompt family tells the model to delegate repo-wide questions here so the file dumps land in a child's context, not the parent's.
- `tools/skill-tool.ts` — `run_skill`. RETURNS the resolved skill text; it does not execute it. `SkillExecutor`'s inline path starts a fresh turn, and calling that from inside a tool would re-enter the loop already running.
- `tools/web-tools.ts` — `web_search`, `web_fetch_markdown` (Readability). **A refusal is not an empty web (2026-09-10).** DuckDuckGo serves its bot challenge ("Select all squares containing a duck", code `error-lite+…`) with **HTTP 202** — and `res.ok` is true for 202, so the block sailed past the status check, parsed to zero hits and reached the model as "No results found". The agent, told the web was empty, gave up and guessed a URL. Measured: 6 identical requests, 1 answered and 5 were challenge pages; `lite.duckduckgo.com` serves the same wall. Now each engine throws `SearchRefusedError` on a challenge status, a challenge body, or a page with no results section at all, and the engines run as a chain — Tavily (if a key is ever set) → DuckDuckGo → **Brave**, which is keyless, wants a browser UA, answered 5/5 when DDG refused all 5, and parses off the semantic classes (`div.snippet[data-type="web"]`, `.title`, `.content`) rather than the per-deploy `svelte-*` hashes. When every engine refuses the tool returns `isError` with the per-engine reasons and names `web_fetch_markdown` as the way round it; "No results found" is now only reachable from a page that was actually read. `web-tools.test.ts` holds the regression, with the markup both engines really served.
- `tools/browser-tools.ts` — `take_screenshot` and **`browser`**, which is ONE
  tool with an `action` enum (`navigate`, `click`, `type`, `press`, `scroll`,
  `read`, `screenshot`, `eval`, `wait_for`, `back`, `forward`, `reload`,
  `state`) driving the Browser tab the user can see. This line used to name
  `browser_navigate` and `browser_screenshot` as separate tools; they have not
  existed since the surface was consolidated, and `browser` is the most-used
  tool in real work here — 102 of 448 calls across seven conversations, of
  which 64 were `eval`: the model reading state back out of the page
  (`JSON.stringify({url, h1, price, cartBadge, errors})`) to check its own
  work. The design loop's eyes and its assertions both.
- `tools/interaction.ts` — `ask_followup_question`, `attempt_completion` (terminal — they stop the loop).
- `tools/plugin-tool-builder.ts` — wraps plugin `contributes.tools` into native Tool objects (shell template + worker_threads JS).
- `tools/mcp-bridge.ts` — `mcpToolsAsVellumTools(mcpManager)` — adapts MCP tools on demand. **The one place the list can still grow long**, and that is the user's own config to trim. Names are `mcp__<server>__<tool>` (`mcpToolName`), and `resolveMcpTool` maps a name back through the LIVE tool list rather than splitting the string — the name may have been sanitized or cut, and a server whose own name contains the separator cannot be split apart at all. `isMcpToolName` / `mcpToolLabel` also read the retired `mcp.server.tool` shape so archived transcripts still render.
- `tools/tool-name.ts` — `sanitizeToolName` / `isLegalToolName`: every provider demands `^[a-zA-Z0-9_-]{1,64}$` and enforces it over the WHOLE tools array, so ONE illegal name fails the turn — a dotted MCP name answered every DeepSeek request with `400 Invalid 'tools[17].function.name'` (user screenshot 2026-09-14). MCP, plugin (`contributes.tools[].id`) and skill (frontmatter) names all pass through it; `tool-name.test.ts` walks `getAllTools()` and fails on anything that does not match.

**Removed, subsystems intact.** Gone from the model's reach: the git / gh / npm
/ tsc / eslint / format wrappers, LSP tools, fs-tools, memory tools, snapshot
tools, background-task tools, index tools, DNA / graph / coverage / mutation /
audit / architecture / recipe / codemod / handoff / composer tools, and the
tool-budget + `request_tool` machinery. `GitService`, `SnapshotStore`,
`VectorStore`, `BackgroundManager`, `MemoryStore` and the rest still serve the
UI and the main process exactly as before — only the tool surface shrank.
Eight further tool objects (`open_in_browser`, `browser_click`, `browser_type`,
`browser_get_html`, `browser_close`, `fetch_url`, `post_url`,
`check_url_status`) survived that cut as exports nobody imported; they were
deleted outright on 2026-08-31.

**Renderer tool-name sets are not dead code.** `ToolCallCard`, `ExploreGroup`,
`MessageBubble` and friends still name removed tools; archived transcripts
replay through those sets, so a chat from before this change still renders.

### LSP
- `lsp/lsp-host.ts` — `LspHost`. Owns either a TypeScript tsserver (legacy fast path) or an LSP client over stdio depending on the language. Public API: `start(root)`, `stop()`, `openFile(path)`, `definition/references/hover/rename/workspaceSymbol/navTree`, `onMissingServer(cb)`, **`previewDiagnostics(path, current, proposed)`**.
  `previewDiagnostics` is the agent's edit-time feedback loop and routes BOTH
  ways: tsserver's synchronous `semanticDiagnosticsSync` for TS/JS, and for
  everything else open→wait→change→wait against the generic client. It returns
  `null` when nobody looked (no server for the language, binary absent, server
  still indexing so no baseline arrived) and `[]` when the edit introduced
  nothing — a caller must be able to tell those apart. `diffDiagnostics` keys on
  (code, text) and NOT position, since inserting a line moves every diagnostic
  below it. Generic path keeps severity 1 only: a warning is a linter's opinion
  and an edit is not wrong for provoking one.
- `lsp/lsp-client.ts` — generic JSON-RPC LSP client (`initialize`, `textDocument/didOpen`, `textDocument/definition`, etc.). `publishDiagnostics` is now CAPTURED rather than discarded (`latestDiagnostics`, `waitForDiagnostics`, `isDocumentOpen`): diagnostics are the one thing in LSP the server pushes — there is no request that asks what is wrong with a file — so a caller has to change the document and wait for the next publish. A wait that times out falls back to the last known set, because a server that publishes only on CHANGE says nothing when nothing changed.
- `lsp/tsserver.ts` — `TsServerHost` — TypeScript's own protocol (faster than generic LSP for TS/JS). Defines `NavigationTree`, `DefinitionInfo`, etc.
- `lsp/server-registry.ts` — `ServerRegistry` — language → command + args mapping (Pyright, gopls, rust-analyzer, etc.); broadcasts `MissingServerHint` when a binary is absent.

### MCP
- `mcp/manager.ts` — `MCPManager`. Loads **both** config files and merges them, the project winning a name clash: `userData/mcp.json` (the user's own, `scope: 'global'`) and `<root>/.vellum/mcp.json` (`scope: 'workspace'`). It used to load exactly ONE — the project's whenever a folder was open — so a server installed once was invisible in every other project, and installing it again wrote a second copy into whatever folder happened to be open (a per-session sandbox, in the report that found it: 2026-09-14). `saveConfig` writes each entry back to the file it came from; `scope` is derived on load and never written. `countEnabledServers()` (the untrusted-workspace gate) counts only workspace-scoped servers — the user's own config is not a thing to warn about in every folder.
  Transports: `stdio`, `sse`, and **`http`** (Streamable HTTP — what hosted servers speak; `type: 'http' | 'streamable-http'` in the Claude-Desktop object shape). `headers` carry a hosted server's credential. **A credential is NAMED, not inlined:** a value may hold `${secret:<key>}`, resolved at spawn by `setSecretResolver` (main/index wires SecretStore → `gh auth token` fallback for `github:token`), so `.vellum/mcp.json` stays safe to commit. An unresolvable placeholder fails the server BY NAME rather than connecting with an empty `Bearer `. stdio children inherit `process.env` with the server's own vars layered on — passing `env` alone handed the child an environment with no PATH, which is the classic "server exits immediately with no output".
  `stopAll()` is `startAll`'s opposite, for a host that ENDS rather than one that quits: the desktop needs none (an MCP server's lifetime is its stdin, so the child follows the parent down — checked, it was gone three seconds later), but a process that never reaches its own exit is the case stdin cannot answer. **Transport-close listener flips status to `error` on crash.** `callTool(server, tool, args)` translates to/from native Vellum tool result shape.
- `mcp/catalog.ts` — `MCP_CATALOG`, recommended servers bundled with the app (today: GitHub's own hosted MCP server over Streamable HTTP). NOT the plugin marketplace — an MCP server is a config entry, not a tarball, so there is nothing to download and nothing to checksum. `entryToServerConfig` produces the `${secret:…}` shape; installs land in the GLOBAL file (`IPC.McpCatalog.Install` sets `scope: 'global'`) because an account-level server belongs to the user, not to the open folder.

### Skills + recipes + plugins
- `skills/loader.ts` — `SkillLoader`. Discovers `*.md` skill files in `~/.vellum/skills/`, `.vellum/skills/`, and plugin `skills/` dirs. Frontmatter-driven (`name`, `description`, `args`, `disable-model-invocation`). **`loadWorkspace()` answers `[]` until `setWorkspace` is called** — `workspaceRoot` starts null and nothing else sets it — so a loader that is built and never bound returns built-in and user skills and none of the project's. `vellum task` binds its loader on the line after it builds it; the REPL did not until 2026-09-20, so `vellum chat` never saw a `.vellum/skills/` entry while `/skills` listed the rest and looked complete. Measured against the real loader: unbound 0 workspace skills, bound 1, the one in the folder.
- **The CLI built one and never handed it over, until 2026-09-19.**
  `bridge/agent-bridge.ts` constructed a `SkillLoader`, called `loadAll()` and
  gave it to `/skills` — but not to the Agent, and `AgentDeps.skillLoader` is
  the one place it reaches the model. So `run_skill` answered "Skills are not
  available in this session", the write gate matched an empty list, a skill's
  declared tools never appeared and its turn-end checks never ran, while
  `/skills` listed them the whole time. `sub-commands/task.ts` — the path
  `npm run eval` drives — already had one, fifty lines below its deps literal
  and attached with `agent.updateDeps({ skillLoader })`, which is how a gate
  reading only the constructor argument reported it bare and got a second
  loader added to a file that already had one. Both are gone; the original
  stays, because it calls `setWorkspace` and the addition did not. The other choice had a precedent:
  `search_code` was REMOVED from the CLI (`NON_CLI_TOOL_NAMES`) because nothing
  there builds a vector store, so it cost definition tokens on every run and
  could only answer "unavailable". This is the opposite case: the subsystem was
  built, loaded and already shown to the user, one line from working. Proved
  end to end — given a `.vellum/skills/tidy.md`, `gpt-oss:120b` through
  `vellum task` called `run_skill` and quoted the protocol back.
- `skills/executor.ts` — `SkillExecutor`. Renders skill body + injects via the active agent.
- `recipes/store.ts` — `RecipeStore` + module singleton `recipeStore`. Persists to `userData/recipes/` and `.vellum/recipes/`. Schema: `{ id, name, description, source, arguments, steps, tags }`.
- `plugins/plugin-host.ts` — `PluginHost`. Reads `<userData>/plugins/<id>/vellum-plugin.json` manifests. Tracks enabled/disabled state in `plugins-state.json`. Methods: `list`, `setEnabled`, `uninstall`, `installFromDir`, `installFromFolder`, `commandContributions()` (v1.5 declarative slash), `toolContributions()` (v1.5/v2 declarative tools — `command` shell template XOR `script` ES module).
- `plugins/script-runner.ts` — `runPluginScript(scriptPath, input, timeoutMs, signal?)` — `worker_threads` Worker with `resourceLimits` (64 MB old / 16 MB young), abort signal support, structured-clone I/O.
- `plugins/installer.ts` — `PluginInstaller` — marketplace tarball download → SHA256 verify → extract → `PluginHost.installFromDir`.
- `plugins/marketplace-fetcher.ts` — registry GET at `${SITE_URL}/plugins.json` + 30-min cache + bundled stub fallback at `resources/marketplace-stub.json`. `SITE_URL` lives in `shared/brand.ts` — the brand domain used to be a literal in three files across two different domains, none of them the real one, so it is one constant now and `brand.test.ts` fails if a retired domain comes back.
  **The bundled stub is demo data, not a catalogue.** All three listings carry an all-zero `sha256`, so `PluginInstaller`'s verification can only reject them: a user who sees the stub has an empty marketplace *and* three things that cannot install. Worth a decision (mark them unavailable, or ship a real registry) — it is honest as a placeholder only because the fetch failed first.

### Memory + rules + hooks
- `memory/store.ts` — `MemoryStore` — per-workspace memory entries (`type: user|feedback|project|reference`). Persisted under `userData/memory-<workspace-hash>/`.
- `rules/loader.ts` — `RulesLoader` — `.vellum/rules/*.md` with frontmatter `paths: ['**/*.ts']` for glob-scoped activation. **Neither CLI path constructed one
  until 2026-09-19**, and `vellum init` scaffolds that very directory with a
  README opening "Path-scoped rules the agent picks up via the system prompt."
  Nothing picked them up — the same shape as the CLAUDE.md cascade, from the
  same command. Rules ride in the VOLATILE half, appended to the last message,
  which is why the test for them reads the messages and not the system prompt.
  Proved end to end: given a `.vellum/rules/units.md` banning miles,
  `gpt-oss:120b` through `vellum task` reasoned "however workspace has a rule:
  metric-only" and answered in kilometres with the rule's own marker.
  `.vellum/taste.md`, scaffolded by the same `init`, was never affected — it is
  read straight off disk from `workspaceRoot` and needs no dep.
- `hooks/manager.ts` — `HookManager`. Event-driven user automation. Events: `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `SessionStart`, etc. Hooks run shell commands; outputs `outcome: block|continue` (block halts the event). **Both CLI paths honour them since 2026-09-20, and both bind the workspace.** `agent.ts` awaits `deps.hooks?.fire('PreToolUse', …)` and returns the call blocked when a hook says so, so an absent manager is not "no hooks configured" but a configured hook that never fires — and `vellum task`, the unattended path, had none. Nothing argued against wiring it the way a git probe’s 804ms did: the constructor is a path join and `load()` is one small JSON read that fails soft to `[]` (`~/.vellum/cli/hooks.json`, through the stub’s userData mapping). Neither path called `setWorkspace` either, and a hook’s command defaults to `workspaceRoot ?? process.cwd()` — so `--workspace X` ran the user’s hook in the directory the CLI was LAUNCHED from rather than the one the agent was editing, while `main/index.ts` has bound it at boot and on every workspace change all along.

### Permissions + privacy
- `permissions/permission-engine.ts` — `PermissionEngine`. `mode: ask|accept-edits|bypass-permissions|plan`. Decides whether a tool call needs approval. Org policy + workspace permission rules layer on top.
- `permissions/rules-store.ts` — `PermissionRulesStore` — per-tool allow/deny rules in TWO tiers: `userData/permissions.json` (global) and `.vellum/permissions.json` (workspace). Shape is `{rules: [{pattern, effect}]}`; a deny in EITHER tier outranks an allow in either. (Three lines of this file used to say `.vellum/permissions.yaml` — a filename nothing in the codebase has ever read or written but one stray CLI command, now corrected.)
- `permissions/tool-approval-queue.ts` — `ToolApprovalQueue` — non-edit tool approval surface (edits go through diff queue).
- `privacy/privacy-manager.ts` — `PrivacyManager`. `localOnly` flag, redaction toggles, allowed-host list. Applies org policy.
- **The CLI had none of this until 2026-09-19.** `redactSecrets` DEFAULTS to
  true and `agent.ts` guards the whole redaction step behind
  `if (this.deps.privacy)` — so an absent PrivacyManager does not turn
  redaction off, it removes it. Both CLI paths sent every outbound prompt
  exactly as the model had read it, and `vellum serve` is the
  network-reachable one. Proved end to end by the model's own reasoning: asked
  to count the characters in a `.env` API key, `gpt-oss:120b` reported reading
  `API_KEY=[REDACTED:api-key]`. The egress gate stays desktop-only — it is
  Electron's `session.webRequest` — and `setWorkspaceRoot` is not wired
  either, since nothing in the redaction path reads it. `cli-agent-deps.test.ts`
  holds the pair: what a secret looks like leaving an agent with and without a
  manager, and a source gate over the object literal each `new Agent(` is
  handed.
- `privacy/redactor.ts` — `Redactor`. Strips API keys (`sk-…`, `sk-ant-…`), AWS keys (`AKIA…`), GitHub tokens (`ghp_…`, `glpat-…`), private keys, env-var values, emails, phone numbers.
- `privacy/egress-gate.ts` — `installEgressGate(privacyManager)` — Electron `session.webRequest.onBeforeRequest` filter blocking outbound HTTP that isn't allowlisted.
- `privacy/llm-audit-log.ts` — `LLMAuditLog`. Records every outbound LLM request (metadata only: id, ts, provider, model, chatId, in/out tokens, **cacheReadTokens**, redactionCount, promptSha256, durationMs, status). **`inputTokens` and `outputTokens` follow the same rule since 2026-09-19.** They were initialised to 0 in the stream loop, so a turn whose usage chunk never arrived — a route drops it, a proxy truncates, a local daemon answers without one — was recorded as free, and `agent.ts` then guarded the input with `> 0`, a workaround for the assertion. Measured over the whole audit log, 3,380 successful requests: 235 carry no input count and every one of them carries `outputTokens: 0`, 22 of them from September. Anthropic's `message-stop` used to send `inputTokens: 0` ("already emitted at message_start") and now omits it — with the guard gone, a literal zero would have overwritten the real prompt count and audited every Claude turn as free. Measured at scale on the same log: 99.7M input against 1.8M output, **55:1**, and 77% of that input was read from a provider cache — 97% on `deepseek-flash` across 1,146 requests, which is the byte-stable prefix earning its keep. `cacheReadTokens` is `undefined` when the provider said nothing about caching — deliberately NOT 0, because "no hit" and "no answer" are different facts and only the second explains a bill. About half of a median agent turn (~6,600 of 13,600 tokens) is the system prompt plus tool definitions; that prefix is byte-stable on purpose and until this field existed nothing had ever checked whether a provider caches it. Surfaced as PROMPT CACHE in the Pulse audit card and in `/pulse`. **`errorShape`** is what the provider actually said, normalised — first line, paths and numbers and quoted values replaced by `faultShapeOf`, credentials stripped BEFORE that because a provider echoing a request header is the one way a secret reaches this path and the normaliser only blanks quoted strings. `errorKind` is classified from the HTTP status alone, so an error carrying none — a socket reset, a stream that died, a local daemon answering outside HTTP — lands in `unknown`: measured, **40 of the 80 failures** in this machine's log, half of them saying only that something went wrong. Eight models in that same log sit at a 100% failure rate with no way to tell a missing model from a refused key. A shape GROUPS, which is the point: forty sockets resetting is one fact, and the log still holds no content. 10 K record cap; auto-trim past 5 MB. **Nothing read it back until 2026-09-19.** `llm-audit:list` had a handler, a preload bridge and a `host.ts` mirror, and sat in `KNOWN_DOORLESS` the whole time: `/pulse` showed an hour of totals while the log itself — 2,580 records on this machine — could only be read by opening the JSONL by hand, which is exactly how every number in this section was found. `shared/audit-digest.ts` is the fold (pure, shared, because the facts are arithmetic over records rather than a view) and `/requests` is the door. It reports the input:output ratio, the cache share over the records that ANSWERED about caching with the silent ones counted separately, the failure shapes commonest first, and models ranked by failure RATE rather than volume — the one you use most is the one you already trust. Run against this machine's log the first time: **28:1, 85% of the prompt served from a provider cache**, 61 failures whose commonest shape is `unknown` (28 of them — the classification gap above), and four models at a 100% failure rate, every one of them a model id that does not exist.

### Spend + pulse + audit
- **Every hand-written `*Like` type in the CLI bridge is now held against its class (`bridge-shapes.test.ts`, 2026-09-19).** `agent-bridge.ts` reaches main through `await import(urlForSrc(...))` and casts each module to a LOCAL type it writes by hand, so TypeScript checks calls against that mirror and never against the class: a member that does not exist compiles, returns undefined, and a `?? null` beside it turns that into a clean-looking nothing. Two of the eleven were wrong. `SpendManagerLike` is below. **`DNAScannerLike` was worse — three things in twelve lines.** It declared `get()` (the class has `scan(root)` / `save(dna)` / `load(root)`); it declared `scan()` with no arguments, and the bridge called it that way — measured, that REJECTS with `The "path" argument must be of type string. Received undefined`, straight into a `.catch(() => {})`; and it was constructed as `new DNAScanner(workspace, stubWindow)` where the second parameter is a **GitService** (`detectRecentPatterns` calls `this.git.for(root)`). The scan also threw its result away, so nothing was ever saved — and `agent.ts` builds the prompt's DNA section from `load(root)`, which therefore found nothing. So on the CLI the fingerprint was never computed, never saved, never in the prompt, and both `/dna` readouts were empty. Fixed and proved live: `naming.files=kebab-case, tests.framework=vitest, style.indent=2-space`, and `load(root)` now answers the agent. The gate checks ONE direction — declared ⊆ real — because a `*Like` is deliberately a narrow slice; the other direction is the compiler's, verified by mutation (`Property 'load' does not exist on type 'DNAScannerLike'`).
- **The CLI read it by a name it does not have (2026-09-19).** `agent-bridge.ts` builds a real `SpendManager`, loads it, and points it at the audit log `~/.vellum/cli/llm-audit.jsonl` is genuinely filling — then read it with `spendManager?.getStatus() ?? null`. The class has `status()` and `dailySeries()`; there is no `getStatus`. So the call returned undefined, `?? null` made that look deliberate, and all THREE readouts — `/spend` itself and the two status slashes — printed "(spend manager unavailable)" and "(no spend data yet)" on every machine, forever. TypeScript could not see it: the bridge reaches main through `await import(urlForSrc(...))` and casts the module to a HAND-WRITTEN local type that declared the wrong name — the same drift the preload↔host.ts contract gate exists for, one layer over, which is why `spend-shape.test.ts` holds every `*Like` member against the real class rather than guarding the one name. `status()` is also ASYNC, so the fix is not a rename: an unawaited read hands `spend?.usage?.today` a Promise, which is the same empty readout by another route. And `vellum serve` passed `spend: null`, making `/v1/spend` and `/v1/spend/series` permanent 503s on the host that most wants them — a runner spending your budget on a machine you are not sitting at. Proved live: `/v1/spend` → 200 with 209,897 input / 806 output tokens for the day, and the series answered too.
- `spend/spend-manager.ts` — `SpendManager`. Daily + monthly token budgets, optional USD pricing table per model, warn at 80%, block at 100%. `SpendLimitError` thrown by `assertNotBlocked()`. Reads the audit log for usage rollups; `dailySeries(days)` powers `/spark`.
- `pulse/aggregator.ts` — `PulseAggregator`. Session info, spend, git status, LSP diagnostics, audit totals (last hour), background tasks, subagents, served ON DEMAND through `IPC.Pulse.GetSnapshot` with a 1.5s cache. It used to BROADCAST as well, debounced 250ms, on every spend change, every background task change and every `LLMAuditLog.onRecord` — which fires on every outbound request. A snapshot reads up to an hour of the audit JSONL plus git, diagnostics, tasks and subagents, so that was real work once per request, serialised over IPC to a renderer with no listener (the dashboard above). The subscriptions stay and now only `invalidate()`, which is what keeps `/pulse` honest after something changes; `IPC.Pulse.Changed` and its preload and `host.ts` mirrors are gone. `aggregator.test.ts` is its first test.
- `telemetry/tool-metrics.ts` — `ToolMetricsStore`, per-workspace AND per-model, JSON in userData. Every tool execution records duration, error, and **the size of the result the model actually received** (post-trim). `hints()` turns a ≥30% FAULT rate into a system-prompt line — **and names the failure that tool keeps hitting, since 2026-09-19.** The module's own doc is the argument: "a rate without a shape cannot be acted on. A model told `execute_command` fails 30% of the time here learns to hesitate; a model told `&&` is not a chain in this shell learns to stop writing it." The rate half always reached the prompt; the SHAPE half reached `faultShapes()`, whose only reader is the brain's pitfalls section — a deliberate build into `.vellum/brain/`, absent on most projects — so everywhere else the prompt carried exactly the hesitation line the doc argues against. It costs nothing on a healthy workspace: at most `MAX_HINTS` lines, only for tools already past the rate gate, only for a shape seen `MIN_FAULT_OCCURRENCES` times, and `faultShapeOf` has already blanked paths, quoted values, regex literals and digits inside 160 characters, so no content rides along — faults, not errors: `ToolResult.errorKind` separates the tool's own failures from a `refusal` (read-before-edit) and an `exit` (the command ran and returned non-zero), because execute_command measured 31% errors here and every one was the world answering, not the tool failing; **Every tool that shells out now says which it was, not just `execute_command`.** `plugin-tool-builder` (the `command:` template behind every skill and plugin tool) returned a bare `isError` for any non-zero exit, and a skill uses the exit code as a VERDICT on purpose — `design_audit`'s own description is "Exit code is the MUST FIX count". Measured on this machine's archive, `design_contrast` ran 17 times and 6 were counted as faults: 35%, over `ERROR_RATE_FOR_HINT`, so the prompt carried a line saying the one tool that enforces 4.5:1 is unreliable here — computed entirely from it working (`3.01:1 FAILS 4.5:1, nearest ink that passes #696662`). A timeout is `exit` too, the way `execute_command` already had it; an unsafe substitution that never reached a shell stays a fault, because nothing ran. `MCPManager.callTool` had the same collapse one layer lower and THREE different failures behind it — not connected, the server ran the tool and answered no, the transport threw — of which only the middle is the tool working; it now returns the kind and the bridge passes it through, which matters because MCP is the one place the tool list still grows and a `get_issue` for an issue that does not exist is an ordinary answer. the raw rate stays for the Pulse card; `snapshot()` feeds `ToolStatsCard` with calls / error rate / avg duration / **avg tokens per call**. That last column is the only measurement of where the context goes: this harness sent 3.6M input tokens against 59k output across 472 audited requests, 61 to 1, and nearly all of it arrived as tool results. It is a measurement, not a budget — nothing is enforced against it. `size.test.ts` covers the other side, what the definitions cost before any of them run. `byModelSnapshot()` adds the dimension the workspace view could not carry: WHICH of the ten models in rotation is failing which tool here, ranked by error rate rather than volume — the model you use most is the one you already trust, so the one failing is the one worth seeing. Persisted as `{byWorkspace, byModel}`; a file written in the old bare-map shape still loads, so upgrading keeps its history instead of starting over. Surfaced in `/pulse`. **Both CLI paths record and read hints since 2026-09-20**, so the adaptation the module argues for is no longer desktop-only — and the eval harness drives `vellum task`, which means it was never once measured before. `flush()` came with it and is the reason the wiring is not theatre: the debounce is unref'd deliberately (a window must not stay open for a statistics write) and a one-shot run has no hours to wait, so — measured in a child process — ten recorded calls and a drained loop wrote NO file at all. `vellum task` flushes in the same `finally` that hands back its shells and closes its MCP servers. The CLI's lambda passes the MODEL through, because `hints(root, model)` prefers that model's own record over the pooled one and the CLI runs ten models in rotation.
- `audit/exporter.ts` — `AuditExporter` — full session export (markdown / JSON), includes every tool call + diff approval.

### Indexing + semantic search
- `index/chunker.ts` — `Chunker`. Splits source files into semantically-cohesive
  chunks for embedding: brace matching and declaration patterns for TS/JS, a
  line-window fallback for everything else. NOT tree-sitter backed — this line
  said `web-tree-sitter` and the module has never imported it.
- `index/vector-store.ts` — `VectorStore`. SQLite-backed `vec_index` table; cosine similarity search.
- `index/code-search.ts` — `buildCodeSearch(store, embedder)` → what `ToolContext.semanticSearch` actually runs: rank by meaning when an embedding model answers, fall back to the store's own term search when none does or when one refuses, and say which it did. It was forty lines of object literal inside `Agent.buildToolContext`, so it had exactly one caller and no test; the HTTP tool runner allows the same tool and had no way to build it. `embedder` is a GETTER, not a value — it is chosen after boot and can change, so captured once a session that configured a model would keep doing keyword search until restart.
- `index/pipeline.ts` — `IndexingPipeline`. Walks workspace files, chunks them, batch-embeds via configured embedder, writes to vector store. Cancellation via shared `AbortController`.
- `index/embedders/auto.ts` — `resolveDefaultEmbedder(secrets)`. `DEFAULT_EMBEDDER` was `{provider:'openai'}` and `createEmbedder` throws without a key, so a machine that had never touched OpenAI booted with NO embedder and `search_code` answered "unavailable" on every call, forever — while costing ~197 tokens of definition on every request, being named as the way out of a failed `search_files`, being the `ALTERNATIVES` target for a flaky one, and riding in the `explore` subagent. Measured, this user's setup is exactly that case: 100% Ollama + OpenRouter, zero OpenAI. Now the default follows the keys that exist: OpenAI → OpenRouter → the keyless lexical hash. `loadSettings` returns null for "never chosen" instead of the OpenAI default, because those were the same value and there was nothing to fall back FROM.
- `index/embedders/openai.ts` — `text-embedding-3-small/large`.
- `index/embedders/openrouter.ts` — the same `openai/text-embedding-3-small` through OpenRouter's `/api/v1/embeddings` (OpenAI schema, 1536 dims, ~0.9 s a batch, $0.02/M tokens), for the key this machine actually has. Second in `resolveDefaultEmbedder` after a direct OpenAI key; it is what makes `search_code` and auto-context semantic on a setup with no OpenAI. Measured on 220 files of `src/main` with 10 behaviour queries ("where is the read-before-edit invariant enforced"): the lexical hash ranks the right file first 2/10 (MRR 0.29), this one 7/10 (MRR 0.81). `qwen/qwen3-embedding-8b` also answers there (4096 dims, slower); `qwen3-embedding-0.6b` has no endpoint.
- `index/embedders/ollama.ts` — local daemon OR ollama.com. The two speak different dialects and an API key is what selects: native `/api/embeddings` + `{embedding}` + no auth for a local daemon, OpenAI-compatible `/v1/embeddings` + bearer + `{data:[{embedding}]}` + batching for the cloud. Knowing only the first is why an Ollama-Cloud-only setup had no reachable embedder at all.
- The index refreshes on boot and on every workspace change, and the walk is
  incremental by content hash, so an unchanged tree costs a directory walk and
  nothing else. It does NOT follow edits within a session: there was an
  `index-watcher.ts` for that — 258 lines of chokidar plus its own second copy
  of the chunk/embed/upsert path — and nothing in the app ever constructed it.
  Deleted 2026-09-19. In-session freshness, if it is wanted, is a debounced
  `runFullReindex`, not a second implementation.

### Project brain — Marginalia (`.vellum/brain/`)

13 modules under `src/main/brain/` (24 files; the other eleven are their tests), its own IPC namespace
(`ipc/brain.ts`), its own CLI sub-command (`cli/sub-commands/brain.ts`), and
one block injected into the CACHEABLE half of the system prompt. It was absent
from this guide entirely until 2026-09-19, which is how a subsystem this size
goes unnoticed by the next reader.

What it is: five markdown sections the repository carries with it —
`map`, `seams`, `decisions`, `pitfalls`, `symbols` (`BRAIN_SECTIONS`) — written
into `.vellum/brain/<section>.md` so they travel in a diff like anything else.
Writing is a deliberate act routed through the diff queue; nothing here commits
and nothing writes outside that one directory.

- `brain/brain-store.ts` — the store and the build. Picks distill targets
  (`MAX_DISTILL_TARGETS` 10 — the ceiling is attention, not cost: a model asked
  about forty files answers about four), falls back to a bounded scan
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

Measured when it landed: median tool calls per task fell 2 → 0 on
`gpt-oss:120b` over 27 tasks, because the questions those calls were asking are
answered in the prompt. The gain is larger on weaker models, which is the point
— it buys a small model the orientation a large one infers.

### Verify + architecture + DNA + dependency graph
- `verify/runner.ts` — `VerificationRunner`. Staged verification — `typecheck`, `lint`, `tests`, `custom` — runs via terminal. Driven by the diff-approval overlay and the `/verify` command. The agent does NOT call it: end-of-turn auto-verify, the plan-stall nudge and self-review were all removed (2026-08-17) — they steered the model after it had finished and made it write its closing summary a second time.
- `architecture/loader.ts` — `ArchitectureLoader`. Reads `.vellum/architecture.yaml`; defines layers, naming rules, forbidden/required imports.
- `architecture/validator.ts` — `ArchitectureValidator`. Validates proposed file contents against rules; surfaces `RuleViolation[]` to diff queue.
- `dna/scanner.ts` — `DNAScanner`. Workspace fingerprint: naming conventions (files/components/variables), tests (framework/location/pattern), style (indent). Result persisted to `.vellum/dna.json`. Injected into system prompt.
- `dependency-graph/parser.ts` — `DependencyGraphParser`. Builds import graph (TS, JS, JSON imports) via TypeScript compiler API or tree-sitter.
- `dependency-graph/store.ts` — `DependencyGraphStore`. Holds the graph; `query()` for downstream/upstream; chokidar incremental updates. **Both CLI paths have it since 2026-09-20**, for `coreFiles` (in-degree over the import graph — "start here" without a symbol map's token cost) and for the `dependents(path)` that `buildWorkingSet` asks. The build scales with the project rather than charging a flat toll: measured, 4 files build in 2ms and yield NO core files, while this repository's 1,379 build in 399ms and yield 8 — so every eval fixture pays nothing and a repository worth orienting in pays 400ms against a turn that costs seconds. `vellum task` AWAITS the build (the first turn is the only turn, the same rule `warmChurn` follows) and the REPL does not (it has a turn two). **`watch()` is deliberately not called on either**: it is a separate method from `build()`, so the store is usable without opening a chokidar handle — the difference between a command that can exit and one that cannot — and a repository's most-imported files do not move inside one session. Proved live: asked for the first bullet under Core files, `gpt-oss:120b` through `vellum task` answered `src/main/workspace/service.ts ← 47 importers`.

### Code intelligence + edit assist
This section listed three modules and two of them have not existed for a long
time: ~~`tab/engine.ts`~~ (`TabEngine`, FIM autocompletion for Monaco) and
~~`inline-ai/engine.ts`~~ (`InlineAIEngine`, `Cmd+K` selection editing) went
with the Monaco IDE surfaces, and no directory of either name is in the tree.
Described in the present tense, they read as features to extend.
- `composer/queue.ts` — `ComposerQueue`. Multi-file change plan review (one tool call → many proposed diffs reviewed together before any applies).

### Snapshots + background + git
- `snapshots/store.ts` — `SnapshotStore`. Per-turn workspace state capture (Phase 22A). `restore(snapshotId)` rewinds the file tree. Backs `/restore` slash + Esc-Esc rewind.
- `background/manager.ts` — `BackgroundManager`. Dispatches long-running agent tasks with optional git worktree isolation. Status broadcasts to renderer.
- `git/service.ts` — `GitService`. SimpleGit factory cached per workspace. `churnSummary(root)` is the prompt's High-churn section: sync off a 30-minute cache, answering `[]` cold and kicking ONE background refresh, so a session's first prompt goes without it and every later one has it. **`warmChurn(root)` is the same answer for a host with one turn (2026-09-20).** Churn is one of the repo-wide ORIENTATION signals `buildVolatileContext` drops the moment a working set exists — they earn their tokens on the FIRST turn and then stop — so on `vellum task`, where the first turn is the only turn, the sync shape would send an empty section forever, which reads as "this repository has no churn" rather than "nobody asked yet". Measured here: the refresh lands in **164ms** for 8 lines, an order below the 804ms that kept the git connection probe off that path. The REPL keeps the sync shape, because it has turn two. Proved live: asked to quote the first bullet under High-churn files, `gpt-oss:120b` through `vellum task` answered `- src/renderer/src/styles/globals.css (282 changes)`.
- `git/status-poller.ts` — `GitStatusPoller`. 5s polling for branch + dirty/staged/ahead/behind; broadcasts `Git.StatusUpdate`.
- `git/connection.ts` — `GitConnectionService`: the one place that answers "can this machine talk to git and to GitHub, and as whom". Probes the binary + version, `user.name`/`user.email`, repo/branch/upstream/ahead/behind, remotes, and gh (installed / login / scopes / whether the credential is gh's own or our PAT). 15s cache, 60s `snapshot()` for the prompt builder (sync, refreshes in the background — the same shape as `churnSummary`), `setActiveGitConnection` publishes it to `ipc/chat.ts` without threading a service through six positional parameters. **`gitConnectionForPrompt` is the mapping the prompt section is built from** — lifted out of `chat.ts` on 2026-09-20, where it sat inline and so had one caller and no test, the same shape `run-fold.mjs` and `code-search.ts` were lifted for. **`vellum chat` has it now; `vellum task` deliberately does not.** `snapshot()` is SYNC and answers null on a cold cache, kicking one background probe so it never shells on the prompt’s critical path — which means turn one of a session goes without the section and every later one has it. The REPL is many turns, so that is free. A one-shot run is ONE, so it would have to await the probe: measured at 804ms against this repository, on every `vellum task` and all sixteen eval tasks, to serve the minority that touch git at all. `cli-agent-deps.test.ts` pins both halves rather than leaving the absence looking like an oversight. `connectionGap()` names the ONE blocking fact in a fixed order — no binary, no identity, no remote, not signed in — because those are four different problems with four different fixes and they all used to surface as the same red toast. `githubEnv()` exports the PAT (SecretStore key `github:token`) to child processes; gh's keyring needs nothing from us.
- `git/branch-name.ts` — `branchSlug()`: the slug half of `vellum/<slug>`, cut on a WORD boundary. A raw `slice(40)` produced a real branch called `vellum/add-dna-config-file-and-test-plan-docume` on a user's machine.
- `gh/service.ts` — `GhService`. Wraps `gh` CLI for PR list/view/create/review/comment/merge/close/diff.
- `gh/github.ts` — `GithubService`: the repository side — `listRepos` (owner + collaborator + org, newest-pushed first), `clone`, `publish` (`gh repo create --source --push`). Separate from `GhService` on purpose: that one is a review surface bound to the open workspace, this one runs before a workspace exists. `ghErrorMessage` prefers stderr — execFile's `message` is the command line, which is how "Name already exists" reached the user as "Command failed: gh repo create".
- `ipc/git-connection.ts` — the `GitConnection` / `GitHub` / `McpCatalog` namespaces. **Sign-in runs `gh auth login --web` in a REAL PTY** the renderer adopts (`vlm:terminal-adopt`): the one-time code has to be visible, and the token stays in gh's keyring — we never read it. PAT is the fallback, prefix-validated, stored encrypted. Clone/publish/`defaultCloneDir` (`~/VellumCode/repos`) round it out.

### Terminal + agent browser
- `terminal/manager.ts` — `TerminalManager`. Owns PTY sessions (xterm.js in renderer). `create`, `list`, `write`, `resize`, `dispose`, `run(command, cwd, opts)` for one-shot agent commands. `startBackground` / `backgroundTail` / `stopBackground` / `listBackground` back `execute_command`'s background mode — ordinary sessions driven through `create` + `write`, so they inherit the PTY, the rolling buffer and the URL sniffer unchanged. A background session's output SURVIVES its exit (`finalOutput`, captured in `onSessionExit` before the agent session is disposed): the output of a process that died is the reason it died, and it used to go with the buffer, so `background: "output"` answered "it exited" and nothing else — the one case where the account is the whole value. `execute_command` now labels that read EXITED, because output read without knowing the process is gone sends the model to screenshot a URL nobody serves. The command is written as `<cmd>; exit` so the shell's life is the command's: without that the shell outlived a command that died and `running` reported true for a dev server that never bound its port. The sniffer reads `localhost`, `127.0.0.1`, `0.0.0.0` and — since 2026-09-19 — the IPv6 wildcard `[::]` and loopback `[::1]`, because Python prints `Serving HTTP on :: port 8000 (http://[::]:8000/)` on a dual-stack machine and `0.0.0.0` on an IPv4-only one, which made the whole thing host-dependent. Traced in the archive: the model started a server correctly in background mode, the banner was in the very first output block, the registry never learned the port, and `take_screenshot` refused both spellings the model tried with "no dev server was started on port 8000 from this session" — advice to do the thing it had just done. It gave up on the served app and screenshotted `file://`. The refusal (`loopbackRefusal`) now names what IS running: the known dev servers, else a live background session and its command with `background: "output"` as the next move. **`disposeAll` kills SYNCHRONOUSLY, and that is the only reason it is not a loop over `dispose` (2026-09-20).** Its one caller is `window-all-closed`, which runs `app.quit()` four lines later. `dispose` spawns `taskkill /T /F` and returns — right while the app is running, since blocking the main process for the ~86ms taskkill takes, on every background stop, would jank the window — but a spawn that has been REQUESTED and not yet made does not survive that teardown. Measured on the shutdown shape exactly: a parent that fired the async kill and exited at once left the server running, still up three seconds later; the same parent using `spawnSync` left nothing. So closing Vellum left every dev server the agent had started holding its port until a reboot or Task Manager, and the app quit looking clean. Windows only — POSIX signals the group with `process.kill`, which is issued before the call returns and is not cancelled by the sender exiting. The test asserts the tree is gone when `disposeAll` RETURNS, because the caller has nothing else to offer it. `lsp.stop()` three lines below is NOT the same shape: `proc.kill()` is synchronous and a language server has no tree. **`stopBackground` says WHEN the tree is gone, since 2026-09-19.** It returned `{stopped: true}` the moment it had REQUESTED the kill — on Windows a spawned `taskkill /T /F` — and the tree outlives that by a measurable margin: against a real dev server, `stopped: true` came back with the port still EADDRINUSE and it freed 130ms later. `execute_command` reported that to the model as `Stopped <id>.`, and the move after stopping a dev server is to start it again, which the batching rule now puts in the SAME assistant message with no provider round trip to absorb the gap. The tests in this file paid for it too: they fired the kill and returned, and the guardrail sweep caught a node holding port 4319 that had outlived the whole run. It now returns `closed`, resolved by `settleExit` from the top of `onSessionExit` — above the session lookup, and held in a map of its own, because `dispose` deletes the session synchronously and the real exit lands after that, where the handler used to return at its first line and drop the one signal that says the process is gone. Bounded by `CLOSED_TIMEOUT_MS` (`KILL_ESCALATE_MS + 1500`), `run()`'s own number for the same event on the same PTY, because a tree-killed process can leave the conpty alive and never emit an exit and a wait that never settles is a hung tool call; measured, the ordinary case settles in ~440ms, and the test asserts that margin so a promise that only ever resolves on the timer fails. **The CLI's twin has answered this from the start** — `ShellRunner.stopBackground` returns `closed` and says in its own doc that `stopped: true` is a statement about the request, not the process; this is the same statement from the other half of the product, and `ToolContext.terminal` now requires it of both. Also sniffs dev-server URLs from every output chunk (`getDevServers()`, 30-min TTL) — injected into the system prompt as "Running dev servers".
- `terminal/ai-helper.ts` — NL-to-shell + error-explain helpers; backs `IPC.TerminalAI.*`. **Both halves have a door now.** `suggest` is the ask bar (`TerminalAskBar`, "what do I type?"), which writes the command onto the prompt line and never runs it. `explain` is the failure strip (`TerminalFailBar`), which appears ONLY after a command exits non-zero — `lib/osc133.ts` reads the code out of the OSC 133 `D;<exit>` payload the renderer had been dropping (`data.split(';')[0]` took the letter and stopped), and the same markers that let "send to chat" lift the last command give the strip its payload. It answers in two lines, what broke and what to run, as TEXT: no Run button, the same promise the ask bar makes. The exit NUMBER is deliberately not shown — bash sends the real code and the PowerShell integration sends 1 for every failure, so printing it would be a wrong fact on one of the two shells this app ships with. Reported only when the output could be lifted, so the strip never offers an explanation it has nothing to explain from.
- `terminal/ansi.ts` — one `stripAnsi` for main. There were three and they
  disagreed: the manager's took CSI (private `?` parameters included), OSC
  titles and bare CRs; `verify/runner`'s took `\x1b[0-9;]*[a-zA-Z]` only, so a
  spinner's `\x1b[?25l` and a pty's `\x1b]0;title\x07` survived it; the build
  watcher had none at all.
- `watcher/build-watcher.ts` — reads a user terminal's output for compiler and
  linter errors and sends `IPC.Watcher.ErrorDetected`, which `WatcherToast`
  renders bottom-left with a Fix action that fills the composer. **It is the
  only producer on that channel and nothing in main ever constructed one**, so
  four layers (channel, preload bridge, `host.ts` mirror, a toast mounted in
  `App.tsx`) sat behind a surface that could not fire. Fed from
  `TerminalManager.appendBuffer`, the one place every output path goes
  through, and only for sessions where `meta.agent` is false — the agent reads
  its own command output and acts on it, so a toast per error during an agent
  build is a wall in front of the work. Connecting it exposed the second half:
  the input is TERMINAL output, and a program writing to a TTY picks its pretty
  format and colours it, while the patterns knew only the piped shapes and
  nothing stripped the escapes. Measured here — `tsc --pretty false` prints
  `file(10,5): error TS2304:`, `--pretty true` (the TTY default) prints a
  coloured `file:10:5 - error TS2304:`, and eslint's default stylish formatter
  puts the path alone on a line and then `  12:7  error  msg  rule`. Of the
  three patterns, two matched nothing a terminal delivers. Errors only: this
  repo ships lint WARNINGS deliberately, so matching them would spam a toast
  per warning on the first `npm run lint`. The per-session watcher is forgotten
  in BOTH `onSessionExit` and `dispose`, for the reason the dev-server registry
  is.
- `browser/rail-browser.ts` — `RailBrowserBridge`: the agent's hands on the
  browser the USER is looking at. There were two — a hidden offscreen
  ~~`AgentBrowser`~~ in its own partition, and the rail's Browser tab, a
  `<webview>` in the `preview` partition — so the model reported "the site is
  open in the harness browser" while the tab on screen showed something else,
  both statements true about different windows (user report 2026-09-13). The
  hidden one is gone; this guide went on naming it for six days.

### Seeing agent (design loop)
- `components/hub/AgentCursor.tsx` + `stores/agent-cursor.ts` — the agent's pointer on the Browser tab. `RailBrowserListener` measures the target's rect in the GUEST viewport before a click or a type, shows a soft halo that glides there, waits `CURSOR_TRAVEL_MS`, then acts; a ring lands on a click, the halo breathes while text goes in, and it leaves after `CURSOR_LINGER_MS`. Drawn over the panel, never injected into the page, and scaled by (panel box ÷ guest viewport) so a zoomed page still lands right. Navigate and scroll clear it — a point on the old page means nothing on the new one.
- `core/agent-view-guard.ts` also refuses to RENDER source: `.js`/`.css`/`.md`/`.json` inside the workspace answer with "use read_file". Chromium renders `script.js` as a wall of plain text, and a model reaching for the browser to read it spent a navigation and a screenshot on bytes `read_file` returns directly (user screenshot 2026-09-14). `.html`/`.svg`/`.pdf`/images and extension-less paths still open.
- `ToolResult.images` (tools/types.ts) — image channel into the model: agent.ts packs them into the `tool_result` as canonical image blocks (`toResultBlock` helper). openai-compatible drops them (text-only tool messages).
- `take_screenshot` (one-shot URL capture) + `browser` with `action: 'screenshot'` (current interactive session state) both return `images` (≤1200px JPEG-80) + an `image` ToolDisplay (thumbnail on the tool card). Full-res PNG saved to `userData/screenshots/`.
- Loopback capture: `assertPublicHttpUrl` rejects localhost UNLESS the host is in `.vellum/env.yaml allowedHosts` (user-committed → may open the gate).
- Screenshot GC (`agent.gcHistoryImages`) — only the newest image-bearing tool_result keeps its images; older ones collapse to a text stub each turn.
- `.vellum/taste.md` — user design standards, injected as "Design taste profile" (8 KB cap, read per turn in agent.ts).

### Live preview (rail Preview tab)
- `stores/preview.ts` — source list (dev server / agent-written `.html` file / manual URL), dedup by url, unseen dot, `reloadNonce`; manual URLs persist (`vlm-preview-manual` localStorage), dev/file sources are session-only. **Per conversation (`bindChat`, called from `PreviewWatcher` on `activeChatId`):** what the agent produced belongs to the chat that produced it — a `file:///…/sessions/<id>/index.html` stayed on screen in the NEXT chat, a new conversation opening onto the last one's app (2026-09-14). The outgoing chat's sources are parked in memory so returning finds the page where it was left; manual URLs belong to no chat; a chat with no id yet (before its first message) hands its sources to the id it is given rather than dropping them.
- `PreviewWatcher` (headless, mounted in HubLayout) — polls `IPC.Preview.DevServers` (terminal sniffer, `terminal/dev-server-parse.ts`: https + 0.0.0.0 normalized, scheme preserved, unit-tested) + watches `useChat.toolCalls` for successful write-tool `.html` paths (`lib/preview-url.ts` toFileUrl/basename shared with the `/preview` slash). New source auto-opens the rail (never yanks off another tab); non-HTML writes live-reload an ACTIVE file preview (trailing-debounced).
- `PreviewPanel` — live `<webview>` in its own `preview` partition (hardened by will-attach-webview; host will-navigate does NOT apply to guests, so file:// + localhost render). Editable address bar (Enter navigates, empty = explicit error, select-all on focus), dev-server grace retry (10×600ms before CONNECTION_REFUSED shows), runtime-error tray (console-error + failed subresources) with "Send to chat" fix-request, Capture button → `vlm:preview-capture` (composer attachment), reload gated on `dom-ready` (readyRef — early reload() throws). Back/forward/reload sit BEFORE the address bar (browser convention; capture + open-external are this app's own actions and stay right), `nav` state resynced on `did-navigate` / `did-navigate-in-page`.
- Agent awareness: `IPC.Preview.ReportState` (renderer→main, debounced) → `getActivePreview()` → system-prompt "Live preview" section (URL + up to 5 console errors) — a text-only model can act on what's on screen.

### Remote runners + env manifest
- `ipc/remote.ts` — named `vellum serve` endpoints (URL in app-settings, bearer token in SecretStore under `remote-runner:<name>`). `/remote <name> <task>` POSTs `/v1/chat/send` (fire-and-forget 202); `/remote-peek <name>` reads the newest chat's `lastAssistant`. Plain fetch BY DESIGN (SSRF guard blocks loopback, which is where a tunnelled runner lives).
  **`/remote-stop <name>` is the one that ends it (2026-09-19).** A turn could be dispatched and watched and not STOPPED, so a runner given the wrong work ran to the agent's sixty-minute wall clock on the user's own provider budget and the only way out was to kill `vellum serve` on the other machine. `POST /v1/chat/abort` reaches `AgentBridge.abort()`, which had always existed and which nothing could call from here. It is a POST, so it needs the FULL token — stopping is a side effect and a read-only watcher must not reach it — and `aborted: false` is an ANSWER (nothing was running), not a failure. The watcher had to learn the word too: `Agent.abort()` emits `{type:'aborted'}` and nothing else is guaranteed to follow — no `turn-end`, no `error` — so a `RemoteTurn` that knew only those two sat until its ten-minute bound after the user had already stopped the work. `RemoteOutcome.aborted` is the third state `done` alone cannot express: stopped, as against failed and against still running. Proved live: abort answered `{"aborted":true}` and the watcher unblocked one second later with `{done:true, aborted:true, error:null}`.
  **`/remote-watch <name> <task>` is the one that waits (2026-09-19).** Dispatch-and-forget plus a poll meant the only way to learn what a runner did was to keep typing `/remote-peek`, and everything between — which tool, which failure, whether it was still thinking — could only be found by asking again. `Remote.Watch` opens `GET /v1/events` FIRST, then dispatches, then reads the stream to the end of the turn: SSE has no replay, so a watcher that connects after the POST misses whatever already happened, and on a runner answering in two seconds that is the whole turn. `remote-events.ts` holds the two pure halves, tested without a socket — `SseFrames` buffers across reads (a frame split across TCP reads is the normal case and the one a per-chunk `split('\n\n')` loses) and drops comment frames, and `RemoteTurn` folds them into `RemoteOutcome`, reading prose under `text` OR `delta`, skipping a frame it cannot parse rather than letting a malformed one end the watch — the runner is another machine. A watch that reaches `WATCH_TIMEOUT_MS` (10 min) is not an error: `done: false` says the turn is still running. Proved live — subscribe, dispatch, 8 events, `{"text":"WATCHED","done":true}` in 2s.
  **The far end could not run a task until 2026-09-19.** `vellum serve` passed `chatDispatcher: () => null`, so `routeChatSend` answered `503 chat dispatcher not ready` on every call — permanently, not while something booted — while the peek half worked and had nothing to find. A slash command, a settings surface, a SecretStore tier and the ContextBar's Local menu all pointed at an endpoint that had never once accepted work. `sub-commands/serve-agent.ts` is the wrapper: it resolves a provider the way the REPL does (`resolveProviderModel`, lifted out of `chat.ts` into `secret-store.ts` — `chat.ts` builds the ink REPL, so importing it to reuse one lookup would pull a terminal UI into a server process), builds a `createAgentBridge` — the same session `vellum chat` runs on, which is what gives the turn a persisted chat for `/remote-peek` to read — and SERIALISES the turns, because one bridge is one Agent appending to one history and the route answers 202 and drops the promise, so two clients can POST inside one turn. A turn that throws is one failed request, not a poisoned queue. A server with no key still starts and serves its read routes, and the banner says which it is. Proved end to end: POST `/v1/chat/send` → 202, the turn ran on `deepseek/deepseek-chat`, and `GET /v1/chats/<id>` answered `lastAssistant: "PONG"`.
- `env-manifest/loader.ts` — `.vellum/env.yaml` {setup[], allowedHosts[], env{}}: worktree setup commands (background/manager runs them, 120s/cmd), extra egress hosts (PrivacyManager.setManifestHosts), env vars. Fail-soft empty.

### License + crash + updater
- `license/license-manager.ts` — `LicenseManager`. Token activation flow; persistent storage; status (free / pro / team).
- `core/watch-guard.ts` — `guardWatcher(watcher, label)`. An unlistened `error` on an EventEmitter THROWS, and all **nine** chokidar watchers in main had no listener: the CLAUDE.md cascade, the diff overlay's external-change guard, the architecture config, the dependency graph, the path-scoped rules, the skills directories, `package.json`. Found by `vellum doctor`, which reads the desktop app's crash log: 200 crashes in seven days on this machine, **167 of them one line** — `{"source":"main","type":"uncaught","message":"EPERM: operation not permitted, watch"}`. On Windows a deleted watched directory is enough, and a per-session sandbox being cleaned up does it. Losing a watcher is not a crash; it is a watcher with nothing to watch, and the feature behind it degrades to reading on demand. `guardChild(child, label)` is the same rule one API over: the packaged app's ONLY crash in a week was `spawn …\Git\bin\bash.exe ENOENT`, `type: "uncaught"`, with `onErrorNT` in the stack — Node delivering an `error` event to nobody. Auditing every spawn in main, the terminal's two are guarded, the hook runner uses a callback, the portable-git installer and `git init` are guarded, and both LANGUAGE SERVER spawns listened for `exit` and not for `error`. A configured `pyright` that is not installed was enough to take the main process instead of the feature. `watch-guard.test.ts` walks `src/main` and fails on a bare `chokidar.watch(` and on a `spawn(` with no listener within forty lines — proved by mutation, since a unit test can show the guard works and cannot show it is used. `guardPipes(child, label)` is the THIRD member of the family and the one the other two do not cover: the crash log's `write EPIPE` / `at Socket._writeGeneric`, which is a broken PIPE rather than a dead process. Every stdin write in main guarded on `proc?.stdin` first, and existence is not writability — a child's death is observed ASYNCHRONOUSLY, `exit` lands a tick after the process is gone, and in that window `proc` is non-null, `stdin` is an object, and the write hits a closed pipe. No synchronous check closes that window, so the listener is the fix and the `writable` check at the six call sites is only the narrowing. Six: both language servers' JSON-RPC frames, the hook runner (whose `cp.exec` callback owns the CHILD's error and leaves its pipes bare — a hook that exits before reading its payload is an ordinary hook), and `TerminalManager.write`, which is where EVERY KEYSTROKE goes on the no-pty shim path. `guardChild` now delegates to it, so the two language servers were covered the moment it existed; the terminal's two shims and the hook runner needed the call. The gate is stated as a property of the SPAWN, not of the write, because that is where it is decidable — `stdio: ['pipe', …]` is right there in the options — and PER CALL SITE, because written per file one guarded spawn excused every bare one beside it, which mutation caught: removing the shell shim's guard left the suite green while the run shim's guard sat four hundred lines lower in the same file. A second gate requires every stdin write to be reached from a `writable` check with no `await` in between, since a check that was true before a suspension says nothing after it.
- `crash/teardown.ts` — what a crash-log row actually MEANS, applied by `vellum doctor` at read time because the rows are evidence. `collapseTeardown` folds a burst of process deaths into one: Electron fires an event per service it loses, so a killed process tree produced six rows in 27 ms — network, audio, two renderers, GPU, video capture, every one `exitCode: -1` — and a report ranked by count read that as the app's dominant failure when it was a taskkill. A real crash carries its own code (the lone GPU renderer in that week died with `-36861`), which is what separates them; three within a second is the threshold, two is a coincidence. `isDevReloadTransient` marks an error thrown against a hot-replaced module version **whose message is a missing BINDING** — both halves, since 2026-09-19. The timestamp alone says the module was replaced, not that the error cannot be reproduced, and reading it that way dismissed every renderer error in a file the developer was editing, which is where a new bug lives. Of the 23 timestamped rows in this machine's log, 22 are the `X is not defined` class and the 23rd was `TypeError: Cannot read properties of undefined (reading 'toLowerCase')` in `SettingsLayout` — a real bug, swallowed, which survived unacted-on until `7aa8ee99` deleted the line while removing the settings Find field. The shape is the doc's own argument: "every import they name is present in the file today" is a property of a binding, not of undefined data. And a missing binding with NO timestamp stays ranked, because that module is still being served and the error reproduces on a reload — Vite serves those at `?t=<epoch ms>` — so the 19 `Plus is not defined` rows from one afternoon of live editing are counted aside rather than ranked; every import they name is present today and the module they threw in was superseded seconds later. The report went from `200 in 7d` to `172 in 7d (+23 from hot reloads, not reproducible)`, and with the watcher EPERMs fixed what is left is readable.
- `crash/crash-reporter.ts` — `CrashReporter`. Main-process and renderer crash capture; appends to `userData/crashes.jsonl` (one file, one JSON object per line — not a directory).
- `updater/auto-updater.ts` — `AutoUpdaterService`. `electron-updater` bridge; near-real-time: 5-min poll + powerMonitor resume/unlock + focus (2-min throttle) + OS notification on update-downloaded. Takes a getWindow GETTER (a captured instance dies on recreate — "Object has been destroyed").

### Protocol + setup + org + extensions
- `protocol/deep-links.ts` — `DeepLinkRouter` + `registerVellumProtocol`. Handles `vellum://workspace/...`, `vellum://chat/...`, `vellum://license/activate?token=...`.
- `setup/portable-git.ts` — Windows-only auto-installer for portable Git Bash. Fire-and-forget on first launch; agent shell upgrades from PowerShell to bash transparently when present.
- `org/policy-loader.ts` — `OrgPolicyLoader`. Reads enterprise org policy from a YAML file; overrides permission + privacy at runtime. **The UI says so since 2026-09-19.** Enforcement was never the gap — `PrivacyManager.get()` merges the overrides over the saved settings and `PermissionEngine.setMode()` is a no-op while a mode is locked, and the renderer reads the merged value so it never showed a wrong state. What it did was accept the click, save a setting that could not take effect, and re-render with the forced value: a toggle that moves and comes back with nothing said. `hooks/useOrgLock.ts` was written for this, with its integration points listed in its own doc comment, and nothing called it. `SettingsRow` now takes a `lock`, which disables the switch and prints the reason and the contact; PrivacySection passes it for `localOnly` and `redactSecrets`. `permissionMode` and `pluginInstall` are still bare — each needs its own control to grow a disabled state first.
- `extensions/vsix-loader.ts` — `VsixLoader`. Loads VSCode `.vsix` files for **themes, grammars, snippets only** — no extension host, no full VSCode compat. **Of those three, one arrives.** Themes reach Monaco through `IPC.Extensions.GetThemes` and `theme-applier`. Grammars stop at `grammar-applier.ts`, which says so in its own header: full TextMate tokenization needs `monaco-textmate` + `vscode-oniguruma`, neither is installed, and nothing imports the module. Snippets reach `snippets/store.ts`, which is constructed in main, re-bound on every workspace change and exposed over `IPC.Snippets.{List,Save,Changed}` — and no renderer file names any of them; the `snippet` the UI does use is the SINGULAR namespace, code-block Apply. The store is lazy (its `setWorkspace` assigns a field; the directories are read only by `list()`, which nothing calls), so it costs nothing to keep — but a snippet-only `.vsix` installs, is listed, and offers its snippets to no one. Whether to build that surface or stop accepting those extensions is a product call, not a cleanup. **What was NOT a product call, and is fixed since 2026-09-19: there was no way to install one.** Of the namespace's nine channels the renderer called exactly two — `getThemes` and `onChanged` — so themes from a `.vsix` were read, registered with Monaco and offered in Appearance's picker, while `install`, `list` and `uninstall` had handlers, preload bridges and `host.ts` mirrors and no caller at all. The only way to GET a `.vsix` there was to copy it into `userData/extensions/` by hand; the only way to remove one was to delete the folder. The manager now beside the theme picker is deliberately narrow — install a file, see what is installed, remove it — and each row prints the loader's own `kinds`, the contribution kinds it ACTUALLY registered, so an extension that brought nothing this app can use says so on its own line. `install` takes `zipData`, so the file input reads an ArrayBuffer and no new channel was needed. The marketplace half (`searchMarketplace`, `installFromMarketplace`, `importFromVSCode`, `setEnabled`) stays doorless on purpose: offering to install what cannot load is the lie the install button exists to avoid.
- `extensions/theme-applier.ts` — Applies VSCode theme JSON to Monaco token colors.
- `extensions/grammar-applier.ts` — Registers TextMate grammars to Monaco.

### API server (Phase B "vellum serve")
- `api-server/server.ts` — `ApiServer`. Localhost-only Node HTTP server on `127.0.0.1` (DNS-rebind defense rejects non-loopback Host headers). Routes:
  - GET `/v1/status`, `/v1/workspace`, `/v1/chats`, `/v1/chats/:id`, `/v1/spend`, `/v1/spend/series?days=N`, `/v1/plugins`, `/v1/recipes`, `/v1/tools`, **`/v1/events`**
  - POST `/v1/chat/send`, `/v1/recipes/:id/run`, `/v1/tools/:name`
  Two per-session bearer tokens gate everything but `GET /v1/status`: the full one for POST, a read-only one for GET so a dashboard can never drive the agent. `ApiServerStatus.tokenPath` says where they were persisted — the server is the only thing that knows, since it resolves against Electron's userData, which is the app's directory on the desktop and `~/.vellum/cli` under the CLI's stub, and both surfaces that tell a user how to call the API used to name a path of their own. It is null when the write failed, because sending a reader to a file that is not there is the same lie as printing no path at all.
- `api-server/sse.ts` — **`GET /v1/events`, the turn as it happens (2026-09-19).** A remote runner could be given work and not watched: the POST answers 202 and `/remote-peek` polls `/v1/chats` for the newest assistant message, so a caller learned that a turn had ENDED and nothing about it while it ran — not which tool, not a failure, not whether it was still thinking. Server-Sent Events fit this server without adding a protocol: one long-lived GET over the same loopback socket and the same bearer token (a READ-ONLY token can watch), plain text, and a client that recovers by asking again. The payload is the harness's own `AgentEvent` serialised WHOLE — that type is hand-mirrored in three places already and a fourth spelling on the wire is the drift this repo keeps paying for; serialising it whole is also what keeps a `text-delta`'s newlines from ending the frame early. `ApiServerDeps.agentEvents` is optional the way `toolRunner` is, and for the same reason: the CLI's `vellum serve` owns one agent bridge and hands its subscription straight over, while the desktop routes chat through `ipc/chat.ts`, whose events go to the renderer over IPC with no per-connection seam here — that host answers 503 and says which it is rather than holding a socket open forever. ONE teardown, on `close`: the first version also listened for `aborted`, both fired, and the subscription was dropped twice. The heartbeat is a comment frame (`:`), so no client reads it as an event, and `X-Accel-Buffering: no` is there because a remote runner is exactly the thing people put behind a proxy. Proved live: a watcher connected before the work was dispatched received `turn-started`, `message-start`, two `text-delta` frames, `turn-end` and `token-usage`.
- `api-server/tool-runner.ts` — `buildHttpToolRunner(workspace, git, chatPersistence, semanticSearch?)`. Allowlist of read-only tools exposed over HTTP; minimal `ToolContext` stub with `terminal.run`/`requestDiffApproval` throwing so even a misclassified tool can't shell out from the HTTP path. That guards one direction; the other went unchecked until 2026-09-19 — whether every tool the list NAMES can run against the stub. **One could not.** `search_code` reads `ctx.semanticSearch`, the stub never carried one, and an absent backend is not a failure there: `semantic-search.ts` answers with advice to open "Settings → Index", written for a user in front of the desktop app. Over HTTP there is no user and no window, so `GET /v1/tools` advertised a tool whose only possible reply was a pointer to a panel the caller cannot open. The backend is now a parameter and `allowed` drops `search_code` without one — the same list the 403 prints, so a host that cannot do it says so by name. The desktop supplies it from the live pipeline (rebuilt per request, so a model configured after boot is picked up); the CLI does not, having no vector store.
  The other half was one layer out: **`vellum serve` passed no `toolRunner` at all**, so every tool route answered `503 tool runner not initialised` on the one host that exists to be reached over a network — while the `WorkspaceService` and `GitService` it needs were built three lines above the constructor. Same shape as the CLI's CLAUDE.md cascade and its skill loader: the subsystem was there, one key from working. `tool-runner.test.ts` holds both — the behaviour, and a source gate over the `new ApiServer({…})` literal, since `serve.ts` reaches main by file URL and has no seam a unit test can hold.

### IPC
- `ipc/*.ts` — one file per top-level namespace. 60 files mirror the 70 namespaces in `shared/ipc-channels.ts`. Each exports `registerXHandlers(deps...)`; `main/index.ts` calls them in order.
- `ipc/chat.ts` — biggest one (~2.5 K lines). Single source of truth for the chat lifecycle: `SendMessage`, `SendRichMessage`, `Abort`, `Reset`, `ChangeMode`, `ChangeModel`, `EditAndResubmit`, `Fork`, `GetAIAuthorshipForFile`, all of `IPC.ChatSessions.*` (incl. `SendTo` — message a live background session), the auto-titler, memory-suggestion extraction (`CORRECTION_RE` → fast model → `memory:suggestion` broadcast), the @terminal / @codebase / auto-context expanders (`applyTerminalMention` runs FIRST and returns `{context, visible}`; auto-context is opt-in via `appSettings.autoContext`, 0.28 cosine floor), and the **`getChatDispatcher()` module-level singleton** the HTTP API uses to route POST `/v1/chat/send` through the same pipeline as IPC.

### Parallel sessions (in ipc/chat.ts)
- `agent`/`compactor` module-level vars = the ACTIVE session's shortcuts; instances live in `agentSessions: Map<chatId, ParkedSession>`. Switch/Create/Reset PARK the outgoing pair (running turns keep streaming) instead of resetting; hot re-adopt uses live in-memory history + a synthetic `turn-started` + catch-up text-delta replay. Catch-up = committed history tail (`agent.getHistory()`) + the in-flight iteration's partial (`agent.getPartialText()`, shares the streaming buffer ref, nulled at iteration commit) — mid-sentence returns are seamless. LRU cap 6, never evicting running/active. Delete aborts parked agents; `ChatSessions.AbortSession` stops a running background turn from its sidebar row.
- Background TASK agents mirror their events onto `chat:agent-event` under the task's transcript chatId (manager event tap) — open transcript = live spectating; `DiffRequestPayload.sourceChatId` names the requesting chat in the approval overlay.
- Every `chat:agent-event` broadcast carries **chatId as a second IPC argument** (an envelope — NOT a field on AgentEvent, which is hand-mirrored in three places). The renderer's App coalescer routes non-active-session events to `chat-sessions` store (`runningIds` → sidebar amber dot, `liveTails` → hover preview) and never lets them touch the visible timeline.
- `/tell <id> <msg>` (+ hover MessageSquarePlus on running rows) messages a live background session: running → steering queue, idle-parked → new turn. Plain text only by design.
- **`ensureAgent()` is the one place an agent is born, and it replays the chat's persisted history at construction** (2026-09-10). `ChangeModel` drops the agent so the new key and model take effect, and `invalidateStaleAgent` drops it when a key changes; neither replayed anything, so the rebuilt agent started with an EMPTY history while the screen still showed every turn. The model answered each message as if the conversation had just begun — "şu anki oturumda henüz spesifik bir araştırma konusu belirtilmedi", with the topic sitting three messages up (user report, screenshot included). It also silently broke `EditAndResubmit` and `RewindTo`, which slice `agent.getHistory()`: they were slicing nothing. Replaying at the chokepoint rather than at each caller is the point — a new chat finds no rows and stays empty, and the truncating paths still slice afterwards.

### Fleet (background/manager.ts) — beyond the basics
- A task's deps are `taskDeps(parent, task)`, the same rule `childDeps` states one subsystem over: the dispatcher's `fileStateTracker` and `compactor` are not inherited. A fleet task is the longest-lived agent here and the one most likely to write — its output IS a diff — and the factory never carried a tracker, so read-before-edit was an absence rather than a refusal for every task ever run. Sharing the dispatcher's would be wrong too: an ISOLATED task has its own `WorkspaceService` rooted at the worktree, where a read recorded against the main tree says nothing about the same path. `runTask` builds it its own compactor after the agent exists, which is the first compaction a task has had.
- Tasks persist in the `background_tasks` table (upsert sweep inside `broadcastUpdate`; boot restores last 50, live-at-shutdown → honest `aborted`).
- Every dispatch creates an ARCHIVED transcript chat (`task.chatId`) and wires the task agent's persistence to it — full history reviewable from the task row (FileText action); the sidebar Archived section filters these out. Opening one shows a TranscriptBanner (messages there run in the MAIN workspace — continuation belongs to `/follow-up`).
- Follow-up (`resumeTaskId` on `BackgroundDispatchRequest`) adopts a finished task's worktree + branch; a preamble (prev brief + outcome) rides to the new agent via `followUpPreambles`.
- The composer fleet button dispatches under the composer's ACTIVE mode (design drafts spawn design tasks) and splits all-list-line drafts into one task per item (`splitTaskList`).

### Notifications + evidence
- `core/notify.ts` — OS notifications, only-unfocused, gated by `appSettings.osNotifications`: task finished/failed, diff approval waiting, long (>30s) turn done. Click focuses the window.
- `ui_meta` table (persistence) — renderer-only replay payloads OUTSIDE `messages.content_blocks` (which is canonical provider history). **One scope, `tool` — a ToolDisplay by tool_use_id** (screenshots, diagnostics, search hits), written by the single `saveUiMeta` call in `agent.ts` and joined back by `GetHistory`. Replay renders like live. This line used to name three — a scope `turn` holding `VerifyResult[]` by assistant-row ordinal and a scope `plan` holding the chat's AgentPlan — and to say "GetHistory joins the first two back" and to send the reader to a `Plan.Get` channel for the third. It joins ONE, nothing has ever written a `turn` row, `plan` was not in the store's own union, and **there has never been a `Plan` IPC namespace at all**. The plan does replay, by a simpler route the guide had invented a mechanism over: the `update_plan` call is in the transcript, `GetHistory` carries each tool call's `input`, `historyToTurns` hands it on as `finalInput`, and `PlanDock` scans for the newest successful one. The union is narrowed to `'tool'` and `docs-accuracy.test.ts` now holds two properties: every IPC reference the guide makes is a channel that exists, and every scope the store accepts is one something writes AND something reads.
- `ipc/suggestions.ts` — welcome-screen chips from deterministic churn + git-status templates (no model call).

## Renderer architecture

### Single UI mode — Hub

`App.tsx` renders **only** `<HubLayout overlays={...} />`. The legacy IDE
3-column layout is gone. Hub mode:
- Left: `HubSidebar` — Projects section, Chat session list, pinned chats float top
- Center: `HubCenter` — `ChatTimeline` (virtualised), `ChatInput`, `ConversationStatusBar`
- Overlays mounted at root: `ShortcutOverlay`, `ConversationSearchOverlay`, `QuickFileOverlay`, `WorkspaceSwitcherOverlay`, `HooksFiredListener`, `SpendBlockedModal`, settings modal, conversation graph, recipe palette, command palette
- Each overlay wrapped in its own `ErrorBoundary` so a single crash doesn't unmount the app
- `DialogFocusGuard` (mounted beside them, 2026-09-19) is ONE focus trap for
  every dialog in the window. 24 panels carry `role="dialog"`, most with
  `aria-modal="true"`, and not one of them trapped focus — `aria-modal` promises
  assistive technology that the rest of the page is inert, and Tab walked
  straight out of the dialog into the content it was covering.
  ~~`hooks/useDialogFocus.ts`~~ had been written for exactly this and imported
  by nothing (deleted with the fix); wiring it into all of them would
  have been that many chances
  to forget the twentieth, and each panel builds its own portal and backdrop so
  there is no shared shell to put it in. The guard watches the DOCUMENT: the
  last `[role="dialog"]` in the tree is the one on top (they portal to
  `document.body` as they open), focus moves to its first control when it
  appears, Tab and Shift+Tab cycle inside it, and closing hands focus back to
  whatever had it. A panel that focuses its own search field keeps that focus —
  the guard traps Tab, it does not overrule a panel that knows where to start.
  The hook is gone; two mechanisms for one property is the duplication this
  guide warns about.

### Zustand stores (`stores/`)

`chat.ts` (`useChat`) — the heart: `turns: Turn[]`, `toolCalls: Record<id, ToolCallView>`, `provider`, `model`, `mode`, `draft`, `workspaceRoot`, `busy`, `configuredProviders`. `applyAgentEvent()` reducer for the `chat:agent-event` stream.

Other stores: `chat-sessions` (multi-session list + active id), `editor` (multi-pane Monaco state), `editor-settings`, `context` (inspector sections), `debug` (DAP state), `diff` (active diff approval), `git` (status summary), `git-connection` (the wiring around the tree — refreshed on `workspace.onRootChanged`), `agent-cursor` (where the agent last touched the browser tab), `layout` (left/right pane sizes), `license`, `orgPolicy`, `permissions`, `pinned-chats`, `pr`, `projects`, `scope` (per-chat sticky), `security`, `snapshots`, `spend`, `starred` (per-message bookmarks), `subagents`, `terminal` (xterm session map), `updater`, `workspaceSettings`, `background`.

**Three stores nothing read.** ~~`pulse`~~, ~~`marketplace`~~ and
~~`plugins`~~ were all the same shape: a zustand store, a bootstrap that
fetches an initial list and subscribes to a `Changed` broadcast, and no
component importing any of it. The surfaces they were built for read the IPC
directly and hold their own `useState` — `MarketplaceBrowser` calls
`window.api.marketplace`, `PluginManagerSection` calls `api.plugins.list()` and
renders each plugin's `loadError` itself, and `/pulse` calls `getSnapshot()`.
All three removed 2026-09-19. One intent went with them and is worth stating
rather than quietly rebuilding: `bootstrapPlugins` raised a boot toast when a
plugin failed to load, because Settings → Plugins is the only place that says
so. That toast never fired in any build. If it is wanted, it belongs on the
main side, where the failure is already known.

**What is scoped to what, and where it is cleared.** A store that describes the BOUND FOLDER is cleared together in `useChat.setWorkspaceRoot` (git status, PR, preview's dev/file sources) and the rail editor's tabs close in `FileOpenListener`. A store that describes THE CONVERSATION is re-seeded on `activeChatId`: the preview's sources (`bindChat`), the context gauge (`ContextGauge` clears then re-reads, and main publishes the new session's breakdown from BOTH switch paths — the gauge follows a broadcast that only fires during a turn, so a fresh chat read 39% full), and the compaction state (`App.tsx` clears `compactProgress` / `lastCompactResult`). The subagent chip counts only children whose dispatching `new_task` call is in THIS transcript — main's list is every live child in the app. Keyed-by-chat stores (`snapshots`, `starred`, `scope`, the composer draft) need no clearing and get none.

### Renderer lib (`lib/`)

- `host.ts` — `class Host` + `window.api` typing via hand-written `VellumCodeApi` interface (drift-prone; keep synced with `preload/index.ts`).
- `slash-commands.ts` — registry of 113 slash commands + alias-aware fuzzy filter. Each command: `{ id, label, description, args?, handler, visible?, aliases? }`. Recent: `/preview [url|file.html]` (opens the rail preview), `/undo` + `/redo` (`lib/undo-redo.ts` — a walk over the per-turn SnapshotStore: pre-undo capture = redo target, redo captures filtered from the timeline, new turn resets), `/init` (agent writes AGENTS.md — verified commands only).
- `undo-redo.ts` — see above; behavioural tests over a simulated snapshot backend.
- Code-block Apply: `MarkdownCodeBlock` shows an Apply action on path-tagged fences (```ts title=src/foo.ts) → `IPC.Snippet.Apply` (`ipc/snippet-apply.ts`) → the SAME DiffApprovalQueue as agent writes → written on accept/edit. ASK mode instructs the model to title-tag ONLY complete-file blocks (a tagged partial would truncate the file).
- `auto-mode.ts` — `classifyPromptForMode(text)` rule-based permission mode classifier (destructive verbs → `ask`, edit verbs → `accept-edits`, read verbs → `bypass-permissions`); handles English + Turkish.
- `token-estimate.ts` — `estimateTokens(text)` heuristic (max of char/4, word count).
- `sparkline.ts` — Unicode block sparkline (▁▂▃▄▅▆▇█).
- `chat-reducer.ts` — pure-function `applyAgentEvent(state, event)` (testable separately).
- `history.ts` — `historyToTurns(history)` flattens `HistoryTurn[]` back into the renderer's `turns: Turn[]` shape (used when switching sessions).
- `commands.ts` + `command-bootstrap.ts` — VSCode-style command registry (Cmd+Shift+P palette).
- `monaco-*.ts` — Monaco diagnostic adapters, action contributions, utilities.
- `shiki-highlighter.ts` — code-block highlighting; DUAL-theme (`github-dark-default` + `github-light-default`, `defaultColor:false`) — globals.css picks `--shiki-dark/--shiki-light` per `[data-theme]`.
- `remark-callouts.ts` — dependency-free remark plugin: `> [!NOTE]…` blockquotes gain `data-callout` (markdown-config's blockquote reads it; 5 GitHub types).
- `markdown-stream.ts` — `splitMarkdownStable` fence-aware stable/tail split powering streaming markdown memoization.
- `plan-decisions.ts` — approve/reject recorded at click time (localStorage, sig of first 600 chars) — transcripts are decision-identical, so the receipt card NEVER claims an unrecorded decision; also tracks last-approved sig for the live done/total pulse.
- `plan-turn.ts` — `computePlanView` (isPlanTurn / isApprovedPlanTurn / stripped text). NOTE: rendering walks turn.body blocks, not turn.text — strip/suppress must happen per-block (the [PLAN_READY] leak root cause).
- ~~`recent-workspaces.ts`~~ — REMOVED 2026-09-19. It kept a localStorage list of the last eight workspaces and nothing ever read it back: the switcher's recents come from main's `loadRecents`, which stats every path and drops the ones that are gone. `App.tsx` did a read-modify-write into it on every workspace change.
- `plugin-themes.ts` — apply plugin theme CSS files.
- `deep-link-handler.ts` — routes `vellum://` deep links.

**What is no longer here.** A module with no importer is not dead by itself —
it may be reached lazily, by a string path, or only by a test — so the sweep
reports candidates and each one is read before it goes. Five went on
2026-09-19, every one an ORPHAN (the feature was removed and the helper was
left) rather than a disconnected wire (the feature is present and the helper
is never called, which is the bug the `useOrgLock` and CLI-deps fixes were):
`markdown-fold.ts` — the transcript register says the answer renders in full,
and `UserTextBody` folds plain text; `session-sources.ts` — no pinned-summary
surface was ever built; `diff-anchor.ts` and `review-notes.ts` with
`GitDiffText`'s `review` prop — per-line note taking for a review loop that was
never released, whose only call site passes `text` alone, so the surface could
take a note nothing could deliver; and `BackgroundTaskRow.tsx`, which rendered
under the `dispatch_background_task` tool card, one of the removed tools
(`TasksSection` draws its own rows). Their tests went with them: seventeen
green assertions that guarded nothing. The nine i18n keys behind them
(`psum.*`, `review.addNote`, `review.removeNote`) went from all eleven locales.

### Renderer components by area

- `chat/` — the composer is `components/ChatInput.tsx` (not under `chat/`), and it carries neither the fleet dispatch button nor the undo-last-turn button this guide gave it: the user asked both removed on 2026-09-02 (`f766b49f`, "the composer keeps only what sends"), and they live where they already did — the fleet task list, and `/undo` with the turn card's Undo. `undoOnce` has three call sites, none of them the composer. The task-queue split went with the button; `splitTaskList` and its two i18n keys sat uncalled for seventeen days and are gone. `composer-parts.tsx` (attachments, draft persistence, mention/slash dropdowns; mode switching is slash-only by user call 2026-07-05 — `/agent` `/design` `/plan`, no pill), `ComposerStatusLine` (the quiet line under the composer: context pill ≥70%, DiagChip, MemoryChip, diff/tasks/subagent/MCP badges), `ChatTimeline` (virtualised), `MessageBubble` (SPLIT: `message/markdown-config` + `message/AssistantBody` (ThinkingBlock/AssistantText) + `message/PlanReviewCard` + `message/UserMessage` + `message/BeforeAfterCard` — first-vs-last screenshot receipt). **The transcript is in the Claude Code register (user call 2026-09-02):** narration and activity rows inline in the order they happened, each row collapsed on its own, NO outer "Worked 12s" fold — the settled turn renders `segmentBody(activityBlocks)` then the answer (`pickAnswerIndex` still moves tool calls that came after the reply before it) then one quiet `◇ N files changed · 1m 12s` line (→ ReviewChangesOverlay); a turn that only read and answered gets `◇ 1m 12s` alone, so it does not end hanging. **Reading measure (2026-09-05):** the reply and composer column is 720px (≈75 characters a line at the body size; 820 ran to 110), inline `code` is the mono face in the strongest ink with no chip, and a lone bold paragraph takes h3's size — the heading the model meant. **The one-line-per-step register (user call 2026-09-06, reversing the one-sentence stretch of 09-05):** `ExploreGroup` is one line PER STEP — `describeToolEvent` of the call with `stepMetaOf` (its `+16`, `exit 1`, `failed`) at the end, a thinking member as `Thought for 4s — first words`, a step with no body (`toolHasDetail`: the explore tools and `BODYLESS_TOOLS`) is flat, unclickable and wears no chevron. Every other step wears a `ChevronRight` and OPENS IN PLACE — `onToggle(stepKey)` on an `aria-expanded` button, and a `ToolCallCard forceOpen headless` in the disclosure beneath it. **Run v5 (user call 2026-09-10 — "çok tool raw akışı oluyor"):** the register holds, the wall does not. `lib/run-present.ts` presents a run before it is drawn: consecutive calls with the same `name` + target + outcome fold into one row with a `×N` (counted danger when what repeated was failing — the loop is the finding, and six identical rows in a row never said it), a thought under `THINK_FLOOR_MS` (4s) becomes a `⟳ 2s` chip on the step it led to rather than a line of its own (long reasoning, still-arriving reasoning, and reasoning that stands alone all keep their line and their words), and a run past 8 steps windows to head 3 + `… N more steps` + tail 4, which is a window and not a ceiling. What is left gets the `summarizeRun` sentence as its fold: `ExploreGroup` renders that head with the steps folded under it, and its default is keyed on the TURN and not on tool status: the run the streaming turn is still writing (`growing`, passed down by `MessageBubble` for the LAST segment only) stays open the whole time so the work is watched as it happens, and folds on its own the moment the turn settles; a run that failed stays open because the detail is the point. Keying it on "is a call in flight" made it snap shut every time the model paused to think or type between steps, so the progress was invisible exactly while it was happening (user report 2026-09-10, same day) — the head is still the control. Measured on the shape that prompted it (13 thoughts of 1s interleaved with 6 failed edits and 6 reads of two files): 27 rows → 7 rows + one head. `summarizeRun` counts FILES for read/list and distinct targets for writes, so `read 2 files` can no longer mean six passes over one file. `summarizeRun` is the run head. The 09-05 stretch line, for the record, was ONE LINE per stretch of work: a sentence of counts built by `lib/run-summary.ts` `summarizeRun` from `runClass` ("Ran 3 commands (1 failed), read 2 files"), led by an SVG mark that IS the state — `TOOL_ICONS` of the call in flight while one runs, `RUN_CLASS_ICON[dominantClass]` once it settles — and ending, while live, with what that call is doing ("— creating index.html", shimmer). **There is no Inspect rail, and this guide described one for two weeks.** It said "nothing opens in place" and named `useInspect.openRun(members, selectId?)` and ~~`hub/InspectPanel.tsx`~~; neither symbol exists anywhere in the tree, `RailTab` is `git | preview | terminal | editor | artifacts`, and detail opens exactly where the paragraph said it does not — under the line. Whether it was built and withdrawn or only ever written down, the guide is read into the system prompt every turn, so the claim was sending each session to look for it. NOTHING sits under the line (user call the same night, b854c1d1): a write names its file in the sentence (`Created index.html, style.css`, two names max, three writes to one file count as one), the diff stat and a failed command's `exit 1` ride at the line's end, and nothing beneath it until the step is opened — the plan is `chat/PlanDock.tsx`, the composer's upper piece ("2 of 5 to-dos done", the steps, finished ones struck; the last successful `update_plan` in the conversation, so it replays from history). The sign-off (`attempt_completion`) renders BEFORE `TurnFilesCard` and the before/after card — it is the answer and streams last, so a card rendered after it popped in above words still arriving — and while a sign-off exists every text segment before it is a `NarrationLine`. A lone step is a stretch of one; reasoning on its own is `Thought for 4s — first words`. The model's prose BETWEEN steps is a `NarrationLine` (two-line clamp, the step gutter) — only the turn's last text segment is the answer and renders in full. `TurnHeader`: "Working for 12s" is the clock over a running turn with every step open beneath; "Worked for 41s" IS the fold (user call 2026-09-06, reversing the 09-02 no-fold call) — the steps and narration lines close under it, the answer and the files card stand alone, the chevron reopens them. The answer is the text that ENDS the body (nothing after it), else there is none; `LiveLine` and `ActivityTicker` are gone. `TurnFilesCard` ("Created 3 files +43 −0 · Undo · Review", one row a file; Undo = `undoOnce`, Review = `openReviewChanges`) replaced the `◇ N files changed` line. **The frame says where you are (same mock):** `HubTopBar` crumbs `repo › chat` with a pulsing dot on a running chat and a 1px travelling light under the bar while `useChat.busy`; the active `ProjectRow` shows `useGit.status.branch`; the active chat row has a growing `::before` line; the rail's Changes tab carries the uncommitted count; the welcome headline gets a `branch · N uncommitted changes` line; `ToastOverlay` stacks centred above the composer. Four levels of accordion used to grow the page with every click. `lib/activity-run.ts` `segmentBody(body)`: EVERY non-text block joins the run, only narration divides it (a write or command used to break the run, and `isReadOnlyCommand` existed only to soften that — both gone). The phase hook (`useTurnPhase`/`StatusLine`, "Getting started", "Deciding the next step") was deleted on 2026-09-02 — those phrases described nothing the harness knew — and the ticker that replaced it went on 2026-09-05 (above). `ToolCallCard` (live-writing view: streaming write pops its diff open and follows the tail; clickable `path:line` refs → peek), `MarkdownCodeBlock` (dual-theme shiki + fence-meta path + fold; routes ```mermaid to `MermaidBlock` — lazy chunk, themeVariables from CSS tokens, re-init on theme flip), `PlanApprovedCard` (plan afterlife receipt: decision label + live pulse), mini-TOC in `AssistantBody` (5+ headings), user-bubble long-paste fold (`UserTextBody`), `SubagentRow`, `PermissionModePill`
- `hub/` — `HubLayout` (sidebar + center + `HubRightRail`), `HubTopBar` (mock v4, 2026-09-05: 38px on the sidebar surface — `BrandMark` ink slab + wordmark + MenuBar over the sidebar's 240px; the MenuBar drives eight of its items by SYNTHESISING a keystroke on `window` — App's handler and each overlay's own handler pick it up — and nothing types them, so `menu-keystrokes.test.ts` holds the two sides together: `e.key` is case-sensitive, a real Ctrl+P gives `'p'` and a real Ctrl+Shift+P gives `'P'`, and `Quick Open File` sent `'P'` unshifted against a handler matching `'p'`. The shortcut worked and the menu item did nothing, crumbs `repo › chat` with a pulsing dot while busy, panel toggles `[aria-pressed]` beside the window controls; the back/forward arrows went with this pass), `HubSidebar` (top block: New chat / Search — Automations and Customize went 2026-09-02: hooks and recipes already live in settings, and Customize was the account-row gear again; Repositories / Tasks / Chats / Archived (collapsed by default, with a count) — archived filters out task transcripts; license tier in the account row), `HubCenter` (welcome: `ProjectPicker` when no repo is bound, else ContextBar (branch/Local) + composer + `SuggestedTasks` chips + rotating `SlashTipLine`; conversation: `TranscriptBanner` + `CommitAction` + composer + ContextBar below), `HubRightRail` (Agents Window rail, Cursor register: 40px icon strip with hover label pills ↔ resizable panel 280–720 `vlm-rail-width`; « MORPHS the strip into an in-place overview menu — Open Tabs = live terminal sessions, "On <repo>" tool rows with live +/− diff stats; tabs git/**browser**/terminal/**artifacts** (`RailTab` is `git | preview | terminal | editor | artifacts`; the Browser tab's id is `preview`), plus `editor` ONLY while a file is open — it is reached by peeking and leaves with the last closed file, because a permanent Editor tab invited the window to be an editor; `files` (the folder tree, `RailFilesPanel`) was deleted 2026-09-02 as an IDE surface and `RETIRED_TABS` carries a persisted `files` to `git`; active tab = icon+label pill). The Browser tab is `PreviewPanel` — `browser` and `preview` were two tabs over the same hardened `preview` partition, both with an address bar, differing only in who chose the page; they merged 2026-08-31 and `RailTab`'s retired-name map carries a persisted `browser` across (`rail-tab-migration.test.ts`), `ChangesPanel` (Source Control register in this app's language, 2026-09-14: toolbar = branch + ahead/behind sync chips (Pull only when behind, Push when ahead, Publish when there is no remote); `CommitComposer` = message box (Ctrl+Enter), ✦ writes the message from the diff, and a primary Commit + `Commit and push` — the rule is git's own, a staged set commits exactly that and an empty one commits everything; `OutgoingSection` lists the unpushed commits (`git:outgoing`) instead of a number, and survives a clean tree because "committed, not pushed" is exactly when pushing is the only thing left; every fetch keys off the WORKSPACE ROOT as well as the branch, or two clean clones of two `main`s show each other's diff. The old `Create Branch & Commit` dropdown went with this pass; embedded working-tree diff review: git:get-diff + 5s poller refresh, per-file folds, coloured hunks; THREE empty states, not one — `useGit.polled` separates "not polled yet" from "polled, and this folder has no repository", which used to be told its working tree was clean, and the no-repo state carries `git:init-repo`), `RailTerminalPane` (REAL embedded xterm on a DEDICATED PTY — `lib/rail-terminal-session.ts` localStorage id, the bottom dock FILTERS it from its reattach sweep so one PTY never feeds two xterms; cwd verified on mount, workspace change respawns), `ProjectsSection` (mock v4 rows: `Folder` mark, branch on the right, no chevron — the active row folds its chats itself; chat rows are indented text with a mono age and a warning dot only while running; New Agent / Search carry `^N` / `^⇧F` kbd chips; `BrandMark tone="quiet"` in the account row), `ChatRowList` (running amber dot + live-tail tooltip + hover /tell + stop + pin), `TasksSection`, `TaskDiffOverlay`, `TaskLogOverlay`
- `chat/ContextBar` — branch ▾ (git:branches IPC + checkout w/ dirty-tree guard) / Local ▾ (remote runners → /remote prefill). The workspace pill went 2026-09-02 (user call: no third place to switch folders — the sidebar's Repositories is where a project is chosen); with no root the bar renders nothing and `hub/ProjectPicker` is the welcome: one frame listing projects that have a root (name + parent folder, hover = left edge) and an "Open a folder…" row that shares `lib/add-project.ts` with the sidebar's "+". Main's `loadRecents` (the Ctrl+Shift+W switcher's source) stats every path and drops the ones that are gone; `chat/CommitAction` — deterministic Create Branch & Commit (generateCommitMessage → vellum/<slug> → commit, NO agent turn). `AutomationsOverlay` was deleted 2026-09-02 — it duplicated the Hooks and Recipes settings sections behind a sidebar button
- ~~`editor/`~~ — REMOVED in the Codex transformation (no Monaco IDE surfaces). Reading code happens in the rail editor (`RailEditorPane` + `useEditorTabs`, Monaco, editable) and the rail's Files tab. `peekFile()` from anywhere — tool cards, diagnostics rows, search hits — dispatches `vlm:peek-file`; `FileOpenListener` turns it into a rail tab and switches the rail to it. The old centred read-only `FilePeekOverlay` modal went in 29326ff3 (it covered the message you opened the file FOR); its dead CSS and i18n keys were swept 2026-08-31. A standalone "Editor Window" (second BrowserWindow, #/editor) shipped 0.1.45–0.1.49 and was REMOVED in 0.1.50 by user call ("editor window IDE için — iptal"): the identity is chat-first, no IDE surfaces. `WorkspaceService.onRootChanged` (listener infra) survives it.
- `overlays/` — `QuickFileOverlay` (Ctrl+P), `WorkspaceSwitcherOverlay` (Ctrl+Shift+W), `ShortcutOverlay` (Ctrl+/), `ConversationSearchOverlay`, `SettingsOverlay`, `RecipePaletteOverlay`, `CommandPaletteOverlay` (Ctrl+Shift+P), `ConversationGraph` (Ctrl+Shift+G — Time Machine), `SpendBlockedModal`, `ShareOverlay`, `OutlineOverlay`, `McpConnectionsOverlay` (`/mcp` → `vlm:open-mcp`:every  server's live state, its tools, reconnect and a PERSISTED on/off — it replaced the composer's `0/1 MCP` pill, which spent a permanent line of chrome on a number, could only open settings, and assumed `disconnected` until a broadcast happened to land), `GitHubRepoOverlay` (clone from GitHub / publish this folder — `vlm:clone-repo`, `vlm:publish-repo`), more
- `diff/` — `DiffPreviewOverlay` (Monaco diff editor, external-change guard, Apply/Edit/Reject)
- `permissions/` — `ToolApprovalOverlay` (non-edit tool approval queue)
- `settings/` — SIXTEEN tabs in three groups, and `Settings.tsx`'s `ALL_SECTION_IDS` is the list. General: `account`, `general`, `appearance`, `privacy`, `permission-rules`, `spend-limits`. AI: `providers`, `memory`, `rules`, `agents`, `skills`, `recipes`. Integrations: `plugins`, `git`, `mcp`, `hooks`. This line used to say "20+ tabs" and name eighteen, NINE of which were not tabs — models, snapshots, verify, audit, marketplace, themes, accessibility, license, theme — while omitting six that are. Both halves cost the same thing: a reader sent to a Verify tab looks for a surface that was never built, and a reader who never hears of `skills` does not know skills can be managed at all. `docs-accuracy.test.ts` now holds the two lists together. **Git & GitHub** (`GitHubTab`) is the connection as four rows — binary, commit identity, repository, remote — then the GitHub account (sign in / sign out / PAT) and the agent's GitHub tools from the MCP catalogue; sign-in dispatches `vlm:close-settings` because it opens a terminal the panel was covering. **`appearance`** carries the theme picker and, since 2026-09-19, the `.vsix` manager beside it. The rail's find field is `flex: none` and sticky at the foot — as a plain flex item it was SQUASHED once the section list overflowed.
- `terminal/` — xterm.js pane wired to `TerminalManager`
- `timetravel/` — `ConversationGraph`: a SESSION switcher, despite the name.
  It lists every chat for the workspace as a vertical timeline with fork
  parents and switches to the one you click. It restores nothing — verified
  2026-09-17, the component holds no snapshot call at all. Rewinding the
  tree lives in four other places: double-Esc and `/undo` and the turn
  card's Undo (all three through `undoOnce`, which captures a redo target
  first), `/restore <id-prefix>`, and the Rewind on a user bubble
  (`Chat.RewindTo` — files AND transcript).
- `context/` — `ContextInspectorOverlay` (token budget breakdown)
- `pr/` — `PRDetailOverlay`, `PRPanel`
- `debug/` — DAP debugger pane (breakpoints, threads, scopes, variables, output)
- `codebase-map/` — dependency-graph viz
- `composer/` — multi-file plan review
- `recipes/` — recipe editor + palette
- ~~`pulse/`~~ — REMOVED 2026-09-19. Nine cards, a sparkline and `stores/pulse.ts`, and nothing imported any of them: the store's `init()` never ran, so `api.pulse.onChanged` was never subscribed. The feature is the `/pulse` slash command, which calls `getSnapshot()` directly and dumps the result into the prompt
- `share/` — gone 2026-09-02 with `/share` (the gist path was the only thing behind it)
- `marketplace/` — `MarketplaceBrowser`
- `onboarding/` — `OnboardingWizard` + steps (Welcome, Providers, Workspace, Model, Theme), `FeatureTour`
- `outline/` — symbol outline pane
- `listeners/` — `HooksFiredListener`, agent-event coalescer
- `preview/` — image/file attachment preview chips
- `precommit/` — pre-commit checklist UI
- `watcher/` — `WatcherToast`: the bottom-LEFT stack (the general `ToastOverlay` owns bottom-right) of amber chips from `watcher/build-watcher.ts`, each with a Fix action that FILLS the composer rather than sending it. Had no producer until 2026-09-19
- `updater/` — `UpdateAvailableModal`
- `spend/` — `SpendBlockedModal`, spend limits config
- `license/` — license activation modal
- `background/` — background task panel
- `sidebar/` — generic sidebar primitives
- `error/` — `ErrorBoundary` with crash overlay fallback

### Renderer hooks (`hooks/`)

`usePanelWidth`, `useResizeObserver`, `useRebootOnCrash`, various small custom hooks.

### Styling

- Tailwind via `tailwind.config.mjs`. Font stack: `sans` → Geist Variable, `mono` → Geist Mono Variable, `editorial` → Newsreader Variable (italic serif for thinking blocks).
- Color tokens in `globals.css` (dark, NEUTRAL two-level — user swatches, Claude Code's register; the brown cast tried on 2026-09-02 was withdrawn by user call). The canvas and sidebar were darkened again on 2026-09-14: `--bg-base #101010` (chat canvas, the darkest surface), `--bg-sidebar #161616` (the sidebar, one step above it), `--bg-surface #1A1A1A`, `--bg-elevated #212121`, `--bg-overlay #2A2A2A`, `--border-faint #222222`, `--border-default #2C2C2C`, `--border-strong #444444`, `--text-primary #E9E7E3` (= `--accent`), `--text-secondary #ABABA8` (7.9:1 on base), `--text-tertiary #8A8A88` (5.3:1), `--text-muted #5F5F5D` (2.8:1, decorative), `--success #86AD95`, `--warning #CDAD72`, `--danger #CF7069`. Nothing is #000. Light and hc define their own `--bg-sidebar`. The frameless window's pre-paint colour in `main/index.ts`, the Monaco/xterm fallbacks and the onboarding swatch carry the base. **Every token is written twice** — the hex, and an RGB channel triple Tailwind resolves through — and `theme-mirror.test.ts` holds the two in step: the 2026-09-14 darkening updated `--bg-sidebar-rgb` and forgot `--bg-base-rgb`, so for four days the app rendered `#101010` wherever a stylesheet read `var(--bg-base)` and `#151515` wherever a component used the Tailwind class, which eighteen files do.
- Helper classes: `vlm-mono-caps` (Geist Mono 10.5px caps + tracking 0.18em + muted), `vlm-h1` / `vlm-h2` / `vlm-h3`, `vlm-rise` keyframe (8px slide-up + fade in 320ms), `vlm-toast-success/error/info`, `vlm-chat-status-cost-pill`, `vlm-quickfile-*`, `vlm-shortcut-overlay-*`.
- **Design language: full monochrome** (user call 2026-07-05): warm graphite surfaces, `--accent` = the strongest ink of each theme (dark `#ECE7DC` / light `#1A1916` / hc `#FFFFFF`) — the old gilt `#C0A062` is retired. Functional status colours (success/warning/danger) stay. Light + high-contrast `[data-theme]` variants exist; trust `globals.css :root` over any doc.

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
  - `snapshots(id, chat_id, turn_index, ts, manifest, size, kind)` — `manifest`, not
    `files`; `size` and `kind` are real columns
  - `ui_meta(chat_id, scope, key, payload)` — ONE scope, `tool`; see the replay
    metadata note under **Notifications + evidence**
  - `tool_outcomes(chat_id, tool_use_id, kind)` — whose error a call answered with
    (`fault` / `exit` / `refusal`), written only for errored calls. Its own table and
    not a field on the `tool_result` block, which is canonical provider history and is
    resent verbatim, nor a `ui_meta` scope, which is for the renderer. Its reader is
    the archive miner
  - `vec_index(chunk_id, workspace_id, path, start_line, end_line, kind, name,
    content, language, embedding, model_id, updated, content_hash)` — the indexing
    pipeline. There has never been a `vector_chunks` table; the name cost a
    session a turn on 2026-09-18, which is why `docs-accuracy.test.ts` exists
- **JSON files** in `userData/`: `app-settings.json`, `spend-limits.json`, `plugins-state.json`, `hooks.json`, `permissions.json` (global), `marketplace-cache.json`, `crashes.jsonl`, `llm-audit.jsonl`, `projects.json`, `bootstrap-error.log`
- **JSON in workspace**: `.vellum/settings.json` (workspace-scoped overrides), `.vellum/mcp.json`, `.vellum/architecture.yaml`, `.vellum/dna.json`, `.vellum/permissions.json`, `.vellum/rules/*.md`, `.vellum/skills/*.md`, `.vellum/recipes/*.md`, `.vellum/memory/`
- **Logs**: `userData/logs/main.log` (rolling 5 MB × 5 archives) via electron-log
- **Plugins**: `userData/plugins/<id>/vellum-plugin.json` + `skills/`, `tools.json`, `commands.json`, `themes/`, `scripts/*.mjs`

## Important conventions

### Agent loop discipline
**Compaction is a property of the AGENT, not of the desktop app, and it is reached through optional chaining** — `deps.compactor?.maybePrunePass?.()` and `deps.compactor?.shouldAutoCompact()`, twice an iteration — so an absent compactor is silence, not an error: no tier-1 prune of stale tool bodies, no auto-compact, and a long run fills the window until the provider refuses it. `vellum task` had none until 2026-09-19, which is the single-shot path a user scripts AND the one `npm run eval` drives, so every number in `evals/BASELINE.md` was measured on a harness that could not compact. It is assigned into the deps object as well as onto the agent, because `SubagentManager` closes over that object and a `new_task` child is dispatched precisely when the work is large.

- No iteration cap per `sendMessage` (the 50-step ceiling went 2026-09-06 — it stopped a Todo app one verification short, and a task is as many steps as it takes). Wall-clock budget 60 minutes (hung-tool defence), stuck-detector, spend limits.
- Streaming events are coalesced into a `requestAnimationFrame` flush in App.tsx so fast providers (50–200 chunks/s) don't melt the renderer.
- Auto-compact fires between iterations when context ≥ 75% full.
- Stuck-detector: 3 identical-input tool failures in a row → abort with `'tool-stuck'` error.

### Read-before-edit invariant
Both write tools (`write_to_file`, `replace_in_file`) call `ctx.fileStateTracker.hasBeenRead(path)`; if the file wasn't read first, returns `isError: true` with a refusal message. This stops the model from guessing at file contents.

**`ToolContext.fileStateTracker` is OPTIONAL, and the gate reads
`ctx.fileStateTracker && !hasBeenRead(…)` — so an absent tracker does not fail
loudly, it makes the whole invariant a no-op.** Neither CLI path built one
until 2026-09-19: not `bridge/agent-bridge.ts` (the interactive REPL) and not
`sub-commands/task.ts`, whose `agentDeps` was nine keys with no tracker among
them. Both shipped that way, and `npm run eval` drives `vellum task` — so every
baseline in `evals/BASELINE.md` was measured against a harness missing one of
the properties the desktop app is documented as having, including the
partial-read gate that exists because a windowed read satisfies `hasBeenRead`
and a whole-file write then destroys the lines the model never saw. **One
`replace_in_file` used to disarm that gate (2026-09-20).** A successful edit
ended in `recordRead(path, newContent)`, whose own comment says a plain record
means "the model has the whole content: a write it issued, or a refusal that
handed the file back" — true of `write_to_file`, which sends the whole file, and
false of a SEARCH/REPLACE edit, where the model holds its window plus its own
blocks. The record DELETES the partial window, so `seenExtent` answered null and
the gate had nothing to refuse on. Measured: read 500 lines of a 900-line file,
one successful replace, then a whole-file write of 38 characters — accepted, 400
unseen lines gone, where the same write without the edit is refused by name.
`recordEdit` updates the CONTENT (or `hasChangedSince` stays true forever and
every later read re-sends the file) and keeps the WINDOW, carried over unshifted
because an unshifted window can only UNDERSTATE what was seen, which is the safe
direction for a refusal. Both of `replace_in_file`'s write branches record it —
the model's patch and the one the user rewrote in the overlay — and only the
first was ever driven by a test until mutation said so.

**And what the model has seen is SPANS, not one window (2026-09-20).** A new
window REPLACED the last one, so the refusal's own way out could not work:
measured on a 900-line file, read 1-500 → "400 line(s) you have not read,
start_line: 501"; do exactly that and the same write is refused again, now
claiming 500 unread and pointing at 901, one line past the end. A narrowing
re-read was the same bug facing the other way — 1-500 then 100-200 left the
gate claiming 799 unread after the model had been shown 500 of them — and a
model that started in the middle was told to read on from the end of its
window, so the lines ABOVE it were never named. The only way through was one
explicit range covering the whole file, which past `MAX_WINDOW_LINES` does not
exist, so a 2,500-line file could not be rewritten at all. `recordPartialRead`
now merges into a sorted span list — touching counts as overlapping, since
1-500 and 501-900 is exactly the pair the advice produces — and the record is
dropped the moment the spans cover the file, which is what opens the gate.
Disjoint windows are deliberately NOT bridged: a range bounding both would
claim the gap had been read, which is the unsafe direction here, so the gate
says `201 of 500 line(s), in 2 pieces` and points at the first line of the
gap. Carrying over needs the same BYTES, or the old window describes lines
that no longer exist. `SeenExtent` carries the spans, the total, how many
lines were seen and where reading on starts; `extentCovers` is what the
unchanged-read notice asks, since a request for the gap between two windows
is new information and the bounding range answered that it was not. `clear()`
went with it — it wiped snapshots and stale flags and left the windows and
the echo counts behind, both of which are statements about a snapshot.

**The order of the two overwrite gates is load-bearing, and one refusal
contradicted itself (2026-09-20).** The partial-read gate sat ABOVE the
changed-on-disk gate, so when both applied the model was told about a file
that is gone: read 1-200 of a 500-line file, let somebody else replace it with
40 lines, and the refusal claimed `lines 1-200 of 500`, `300 line(s) you have
not read` — it had read none of the current bytes — and advised
`start_line: 201`, which against a 40-line file answers `past the end`. A dead
end, with the gate that hands the current content back sitting one block below,
unreached. The changed check is asked first now; a window drawn on bytes that
no longer exist describes nothing. And `refuseOverwrite` serves BOTH gates and
hard-coded the sentence after the headline, so the changed case read, in one
line: `"app.ts" changed on disk after you read it, so the write was refused —
nothing on disk changed.` The fact and its negation together, followed by the
other caller's instruction — "re-issue the write with the full intended
content" — which on a file somebody else just edited throws that edit away,
the one thing the gate exists to prevent. It takes a `kind` now, so the two
messages sit side by side: `unread` says nothing changed and the content below
is what the write was about to destroy, `changed` says the content below is
newer than what was read and must be MERGED. Past the inline ceiling the
sentence is all there is, so it says read it AGAIN rather than read it first. The CLI's
Compactor was missing it too, which makes `forgetPrunedReads` return early:
compaction would clip the file content the invariant stands on while the
tracker went on vouching for it. `cli-agent-deps.test.ts` holds both halves —
a behaviour pair showing what the absence costs (with a tracker the write is
refused and the file is untouched; without one it lands), and a source gate
that resolves the object literal each `new Agent(` and `new Compactor(` is
ACTUALLY handed, by brace matching, rather than grepping the file for the word.
The first version did grep, and mutation walked three wiring mutants straight
through it: the declaration and the comment explaining it both survive deleting
the deps entry.

### Path traversal hardening
`workspace.resolvePath()` normalises + checks the canonical resolved path stays inside `currentRoot` (with separator boundary so `/work` and `/workspace-extra` don't both pass). **Every file tool funnels through this** — closes the traversal vector at the chokepoint.

### Permission engine layers
1. Mode-level default (`ask` / `accept-edits` / `bypass-permissions` / `plan`)
2. Workspace permission rules (`.vellum/permissions.json`)
3. Per-tool global rules
4. Org policy (forces certain fields)

Decision flows through `PermissionEngine.decide(tool, input)` → result drives diff queue vs tool approval queue vs immediate execute.

### TS config
`strict: true` + `noUncheckedIndexedAccess: true` but **not** `noUnusedLocals`/`noUnusedParameters` — unused-import cleanup is an ESLint warning, not a TS error. **And `npm run typecheck` EXCLUDES `src/**/*.test.ts`**, which is easy to assume otherwise and costs something when you do: narrowing `saveUiMeta` to one scope on 2026-09-20 never reached the two tests still passing `'turn'`, and they stayed green asserting a capability the contract no longer had. Measured before changing it — including them raises 67 errors across ~30 files, and the sharpest ones sampled were NOT defects: `manager.list(true)` passing an argument to a zero-arg method that ignores it, `semantic-search.test.ts` omitting `indexedChunks` on the stubs whose path never reads it, a duplicate `os` import. Forcing all 67 would push authors toward looser casts, which is the opposite of the point. Two were real and are fixed; the rest is the price of a stub. Type-only imports are the one class with no such defence — esbuild erases them, so a test can annotate against a name that does not exist and run happily, which `architecture-note.test.ts` did with `ArchRuleViolation` imported from `architecture/validator`.

### The boot race, and why an early invoke waits

`main/index.ts` calls `createWindow()` and then goes on registering for another
six hundred lines with awaits in between: **57 of the 57 `register*Handlers` groups run AFTER the window
opens** — every one of them, which is stronger than the 47 this line
claimed until 2026-09-19 and makes `invoke-retry` more load-bearing than
the paragraph said, not less. That is deliberate — first paint comes
before the last plugin loads — but it means the renderer mounts and starts
asking while main is still wiring, and a call that lands early used to fail
permanently: `No handler registered for 'projects:list'`, recorded once in this
machine's crash log as an unhandled rejection. The handler exists; it was 632
lines late.

`preload/invoke-retry.ts` patches `ipcRenderer.invoke` ONCE, so all 282 invoke
call sites are covered — 282 edits to add a wait is churn, and a wrapper
someone forgets at the 283rd is the same bug again. A rejection matching
`No handler registered for` retries every `RETRY_STEP_MS` (50 ms) while the
renderer is younger than `BOOT_GRACE_MS` (10 s); everything else rethrows
immediately, and after the grace window so does this, because a channel with
no handler AT ALL is a real defect — `KNOWN_DOORLESS` exists for them — and it
must keep failing fast. The patch is wrapped in try/catch: a future Electron
could make the property non-writable, and a preload that throws takes the
window with it.

### Renderer ↔ preload type drift gotcha
`preload/index.ts` exports `type VellumCodeApi = typeof api`, but **the renderer doesn't use it**. Instead, the renderer types `window.api` against a **hand-written** `interface VellumCodeApi` in `renderer/src/lib/host.ts` (with `declare global { interface Window { api: VellumCodeApi } }`). The two can drift silently — if you add a new method to the preload bridge and forget to mirror it in `host.ts`, type-check passes but the call breaks at runtime. **Always update both.**

### Shell on Windows
Dev shell is PowerShell. Bash tool uses `/usr/bin/bash` from Git Bash; many of its `/tmp/...` paths resolve differently than the Windows `node` binary expects. **Prefer project-relative temp paths** when piping bash output into node.

### The gates that read source, and the stripper under them

Five test files answer questions a unit test cannot reach by searching SOURCE TEXT — which deps an Agent is handed (`cli-agent-deps.test.ts`), whether a shutdown hands its shells back (`shutdown-orphan.test.ts`), whether a mode is offered (`cli-modes.test.ts`), whether a channel has a door (`ipc-wiring.test.ts`), whether a wait is bounded (`mcp-start.test.ts`). Every one strips comments first, because a gate a sentence can satisfy is not a gate: the paragraph above a call names the symbol the gate is looking for.

All five did it with the same two regexes, and that pair is wrong in the direction that HIDES bugs. A `/*` inside a line comment or a string opens a block comment nobody wrote and everything to the next `*/` disappears. Measured: `agent-bridge.ts` has a line comment naming `.vellum/recipes/*.json`, and that one `/*` swallowed **4,852 characters** including the whole `AgentDeps` literal — so a gate asking whether the REPL passes `claudemd` was reading a file in which it does not appear. Across `src`, **115 of 775 files** lose code this way, up to 16 KB in `cli-slash-commands.ts`. No gate was actually blind when this was found, which is luck rather than design.

`shared/strip-comments.ts` is the one scanner now, and each of its rules is a failure that was measured. It works LINE BY LINE because a `'` or `"` string cannot span a newline in JavaScript — a whole-file scanner carried quote state across lines and one mis-paired quote read thousands of characters as a string. It knows REGEX LITERALS because `agent-bridge.ts` contains `.replace(/[`*_>#-]+/g, '')`: a backtick in a character class, which to a scanner without them opens a template literal that never closes, and twelve real line comments after it survived into a gate's input. It tracks character CLASSES because a class holding both a slash and a quote ends the regex early and the quote then hides the `//` behind it. What remains is stated and deliberate: a `//` inside a multi-line template is treated as a comment, which loses text a gate should keep — the safe direction, since it fails loudly rather than passing on prose. Six mutants, six killed.

### Test environments
- `vitest.config.ts` — node env, picks `src/main/**` + `src/shared/**`
- `vitest.web.config.ts` — jsdom env, picks `src/renderer/**`
- Running renderer tests under the default config fails (no `localStorage`)
- Both configs pin `testTimeout` / `hookTimeout` / `teardownTimeout`. Vitest has
  no setting that bounds a WHOLE run, so `scripts/run-tests.mjs` adds one
  (`VLM_TEST_TIMEOUT_MS`, default 10 min) plus a survivor sweep: it samples the
  process tree while the run is alive and, after it exits, kills and reports
  anything still standing — including orphans whose intermediate parent is gone,
  which a live parent-chain walk cannot find. Four vitest runs once sat burning a
  core each for fourteen hours; the wrapper is why that fails loudly now.
- A test that spawns anything (PTY, shell, server) closes it in `afterEach` /
  `afterAll`. `npm run test:guardrail` is the proof the sweep still works.

### Memory feedbacks in scope here
- `feedback_velocity` — ship continuously, no per-step approval
- `feedback_no_subagents` — no Agent tool dispatch until user says otherwise
- `feedback_vellum_design` — full monochrome (accent = strongest ink per theme) + Geist; gilt retired 2026-07-05
- `feedback_language_turkish` — Turkish narration; code/paths stay English
- `feedback_inline_status_ui` — live activity = collapsible timeline rows, **never** floating panels
- `feedback_autonomous_loop` — "loopa gir" = ship continuously until context fills

## CLI — "Vellum Code CLI" (shipped)

The interactive TUI from the old roadmap is BUILT and lives in
`src/cli/`. `bin/vellum-cli.mjs` is a thin shim: re-exec with
`--experimental-transform-types` (Node ≥22), install the electron-stub
loader hook (`src/cli/stubs/electron-stub.mjs`), hand off to
`src/cli/index.ts`'s cac router.

### Sub-commands (`src/cli/sub-commands/`)

| Command | What it does |
|---|---|
| `vellum` / `vellum chat` | Interactive ink REPL (default). `--resume <id-prefix>`, `--new`. Requires a TTY; prints task/serve alternatives otherwise. |
| `vellum task <prompt>` | Single-shot non-interactive run (`--json` = NDJSON, child agents' events ride as `subagent-event`). Builds its own thin `AgentDeps` — the same `createShellRunner` as the REPL (background mode included) and a `SubagentManager`, which it lacked until 2026-09-02, so `new_task` answered "not available in the current mode" on the one path the evals drive. Legacy `vellum --task ...` argv shape preserved verbatim. **It had no spend ceiling until 2026-09-20**, which is the wrong way round: `agent.ts` reads `if (this.deps.spendManager) { await assertNotBlocked(); }`, so an absent manager is not "no limit configured" but no limit ENFORCED — the same asymmetry as the file-state tracker and the privacy manager, and `vellum chat` had built one all along. The daily and monthly budgets held in the session someone was sitting in front of and nowhere else, while the path a user scripts, a cron drives and `npm run eval` runs in a loop went uncapped. Wired WITH `auditLog`, never without: `SpendManager` reads that log for its usage rollups, so a manager built without one sees no spend and never blocks — which looks like a limit and is not. The guard itself had no test anywhere before this; `cli-agent-deps.test.ts` now holds both branches, that a blocked manager stops the turn BEFORE the provider and names the window, and that an open one does not. `devServers` went in beside them, since `createShellRunner` already sniffs the URLs and the REPL already passes exactly that call — without it a one-shot run read its own address once, in the `background: "start"` result, with no "Running dev servers" in the prompt afterwards and nothing for `take_screenshot`'s loopback refusal to name as the way back. **And the MCP manager, since 2026-09-20.** `agent.ts` assembles the model's tool list as `[...deps.tools, ...mcpTools, ...activeSkillTools()]`, where `mcpTools` is `this.deps.mcp ? this.deps.mcp.listTools().map(…) : []` — so an absent manager is not "no servers configured", it is every configured server missing, on the one surface where the tool list still grows because a user deliberately added to it. `vellum mcp add` writes the config; `vellum chat` builds a manager and starts it; `vellum task` did neither, so the server the CLI's own sub-command had just installed was invisible to the CLI's own one-shot run. The start is AWAITED here, unlike the REPL's `void startAll()` — the tool list is built per turn and this path has exactly one, so a start still in flight is a start that never arrives — and BOUNDED, because awaiting it flat makes the run hostage to the slowest server. Measured against the real manager: a local stdio server 155ms, an npx one ~955ms warm and 5,200ms cold, and a server that spawns and never answers `initialize` **60,013ms**, the MCP SDK's own `DEFAULT_REQUEST_TIMEOUT_MSEC`, with a healthy server's tools sitting ready the whole minute because `startAll` is one `allSettled`. `bridge/mcp-start.ts` holds the wait for the reason `run-fold.mjs` and `code-search.ts` were lifted — inline it had one caller and no test — and the budget is a CEILING, not a delay: a healthy set returns at its own speed, and a run that proceeds without tools the user configured says so on stderr rather than leaving a missing tool to read as an empty server. Proved end to end: given a `.vellum/mcp.json` naming a one-tool stdio server, `gpt-oss:120b` through `vellum task` called `mcp__probe__ping` and reported `pong`. **And the memory store, the same day.** `agent.ts` reads `if (this.deps.memory && !this.memoryDigest)` once a session and puts the digest in the CACHEABLE half of the prompt — so an absent store is not "no memories saved", it is every note the user wrote invisible, which is the rules loader's shape again from the same command. `vellum chat` builds one and lists them through `/list-memory`; a note saved there was gone the moment a script ran in the same folder. It costs one `readFile` of a capped `MEMORY.md`, once. `setWorkspace` is not decoration either: `memoryDir()` hashes the root into the path, so an unbound store reads `projects/no-workspace/memory` — a second, empty store that looks exactly like having no notes. Proved end to end: given a `MEMORY.md` whose only note was that the build command is `make thunder`, `gpt-oss:120b` through `vellum task` answered "The only way to build is `make thunder`." Still not passed, and each its own decision: `chatPersistence` / `currentChatId` (one shot, so no transcript), `dnaScanner` and `failover`. **It ends by handing its shells back** (`terminal.stopAllBackground()`, in a `finally` so the error path does too) **and closing its MCP servers** (`mcp?.stopAll()`, added with the wiring above — a stdio server is a spawned child with piped streams and is exactly the same handle: measured, a process that started one and ran off the end was still alive at 20s, against 1s once its servers were closed, and `stop-all-exit.test.ts` holds both arms in a real process because a map going 'disconnected' is not a statement about libuv). A background session is a spawned child with two piped streams and nothing unrefs any of the three, so libuv would not let the loop drain while one was alive — and this command ends by setting `process.exitCode` and returning, on the stated grounds that "the task path holds no long-lived handles". It held one. Measured 2026-09-19 against the real module in a child process: it started a session, printed its id, had nothing left to do, and was still alive twelve seconds later. `execute_command` reaches background mode two ways — the model asking, and a foreground command that printed a local URL and was still up two seconds later, which detaches on its own — so a plain `npx http-server` was enough. The eval harness drives this path and kills at five minutes, which scores a finished task HUNG and then leaves a shell holding the scratch directory that `rmSync` is about to remove. The REPL and `vellum serve` outlive a turn on purpose and do not call it per-turn — a dev server should stay up between turns — which is why **`AgentBridge.shutdown()` does it at the end, since 2026-09-20**, and is `async` for it. Measured on the real path: a bridge that ran one agent turn starting a background server and then did `process.exit(0)`, exactly `serve.ts`'s SIGINT body, left the port serving three seconds later; the same run awaiting `shutdown()` left nothing. `process.exit` ends ONE process, and `killProcessTree` spawns `taskkill` on Windows, so a caller that fires and forgets this is the same cut-off spawn `disposeAll` was fixed for on the desktop — all three call sites await it, and `bridge/shutdown-orphan.test.ts` holds both arms in real processes plus a source gate per caller. The MCP servers deliberately need no such call: a stdio server's lifetime is its stdin, so the child follows the parent down on exit, while a shell inherits no such leash. |
| `vellum serve` | Standalone HTTP API server (`--port`, default 3839). It RUNS AN AGENT — `POST /v1/chat/send` dispatches a real turn into a `createAgentBridge` session, which is the whole of the remote-runner feature (see **Remote runners**); `--provider`/`--model`/`--mode` pick it, and with no flags it takes the first provider holding a usable key. **It also printed a server nobody could call until 2026-09-19** — three lines, none of them the token, while every route but `GET /v1/status` needs a bearer one. Reproduced live: `/v1/status` 200, `/v1/tools` and `/v1/workspace` both `401 unauthorized`, and the same call with the token read out of `~/.vellum/cli/api-server-token` answering 200. The value was in `runServe`'s own `status` variable the whole time. The desktop had no such gap — `/serve` fills the composer with the token and a curl line — so this was one host disagreeing with the other, not a policy about printing secrets. `serve-banner.ts` (its own module so a test can read it without dragging `better-sqlite3` in through the persistence bridge) now prints the auth line, a curl example with the token INLINE — `$(cat …)` is bash and this CLI runs under PowerShell as often as not — the read-only GET token that nothing anywhere had ever mentioned, and where both persist. |
| `vellum doctor` | Health snapshot: node/os, cli home, db state, mcp/plugins/keys. |
| `vellum rebuild` | Rebuild better-sqlite3 for host Node ABI — one-time enable for persistence. |
| `vellum init` | Scaffold `.vellum/` + `.vellumignore`. |
| `vellum mcp <list\|add\|remove>` | Manage `.vellum/mcp.json` (`--global` → `~/.vellum/cli/mcp.json`). |
| `vellum keys <list\|set\|unset\|show>` | Manage `~/.vellum/cli/secrets.json`. |
| `vellum config [action]` | Inspect/edit CLI config. |
| `vellum upgrade` | Global npm upgrade. |

### Architecture

- `src/cli/repl/` — ink UI as plain `.ts` (direct `React.createElement`,
  no JSX — Node's type-stripping doesn't do JSX): App, Prompt,
  MultiLineInput, SlashDropdown, MentionDropdown, DiffPrompt (y/N/edit),
  ToolCard, ThinkingBlock, Markdown renderer, provider/model/key dialogs.
- `src/cli/bridge/` — headless adapters over main-process modules:
  agent-bridge (Agent wiring), persistence + history-store (SQLite at
  `~/.vellum/cli/vellum.db`, degrade gracefully on ABI mismatch),
  diff-handler (stdin-backed diff approval), slash-dispatcher,
  mention-expander, mcp-loader, plugin-loader, secret-store,
  provider-catalog, prefs/scope stores, shell-runner (no-PTY
  execute_command path — background mode included: a dev server needs a process
  that outlives the call, not a terminal emulator, so `spawn` covers it and the
  CLI reads the same URL sniffer), syntax-tint, metrics.
- **A workspace SWITCH is a rebind (2026-09-20).** `/workspace <path>` reaches `AgentBridge.setWorkspaceRoot`, which moved the root, the memory store, the snapshots, the recipes, the DNA scan and the MCP config — and left the path-scoped rules, the user's hooks, the CLAUDE.md cascade and the project's skills reading the folder the session STARTED in. The desktop has no such gap: `main/index.ts` OVERRIDES `workspace.setRoot` (it does not subscribe — `onRootChanged` has no subscribers anywhere in main) and rebinds all of them there, which is the list this was measured against. `cli-agent-deps.test.ts` holds it as a PROPERTY rather than a list, so it keeps up: anything the bridge points at a workspace at construction must be re-pointed on a switch, and with a binding VERB — written as "the name appears in the switch body" it passed a mutant that dropped `skillLoader?.setWorkspace` and kept the `loadAll()` beside it, which is a reload of a loader still aimed at the old folder. Proved end to end: before, the REPL listed 8 skills and 0 workspace ones in both projects; after, project A's own skill on open and project B's after the switch.
- CLI home is `~/.vellum/cli/` (db, secrets, prefs, global mcp.json).
- Tests: `npx vitest run src/cli` (~99 tests, node env).

## Quick reference — when you're working on a feature

- Adding an **agent tool**? First answer why the shell can't do it — that is
  the bar now, and `registry.test.ts` enforces the ceiling. If it clears:
  file in `src/main/tools/`, register in `tools/registry.ts`, optionally add
  to the HTTP allowlist in `api-server/tool-runner.ts`, optionally add to
  ToolCallCard `COLLAPSIBLE_TOOLS`/`COPYABLE_TOOLS` for long output.
- Adding a **slash command**? Definition in
  `src/renderer/src/lib/slash-commands.ts`, push into the `slashCommands`
  array. Aliases via the `aliases?: string[]` field. Optional auto-complete
  appears in the `/help` overlay automatically (registry-driven).
- Adding an **IPC channel**? Constant in `shared/ipc-channels.ts`,
  handler in `main/ipc/<area>.ts`, preload bridge in `preload/index.ts`,
  typed signature in `renderer/src/lib/host.ts`. All four — type-check
  won't catch missing ones.
- Adding **persistent state**? Decide table (`chats` / `messages` /
  `snapshots` / `vec_index`) vs JSON file (`userData/*.json`) vs
  workspace file (`.vellum/*.json`). Migration is idempotent in
  `persistence/db.ts`.
- Adding a **provider**? Implement `Provider` from `providers/types.ts`,
  extend `OpenAICompatibleProvider` when possible, register in
  `providers/registry.ts`, add env-var name to CLI's ENV_MAP and
  `/api-keys` slash.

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
