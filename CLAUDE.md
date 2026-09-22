# CLAUDE.md — vellum-code

The authoritative guide to this repository. (It used to open by describing a
two-product layout with a `vellum-code/` sub-project; there is no sub-project
and the `vellum-code/` directory — an untracked `node_modules` leftover — is
gone. This repo is the whole product.)

`AGENTS.md` is the short version: the commands, the rules that bite, and the
traps. It deliberately does not repeat the map below.

`docs/engineering-log.md` is the long one: this file as it stood on
2026-09-22, verbatim, before it was cut to fit the prompt. Both files here
are read into this app's own system prompt every turn, and at 321 KB this
one was costing about 80,000 tokens a request. What moved is the record of
WHY — what broke, what was measured, which mutant survived; what stayed is
the map, the counts the gates hold, and the rules. The section headings
match, so a heading here finds its long form there. A paragraph that ends
`…→ log` was cut and has more under that heading. Read it when the
question is why a thing is the way it is, and prefer the code over either
file when they disagree — the log is not gated and its claims carry the
date they were true.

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
| `npm run check:bundle` / `:i18n` / `:contract` / `:deps` | The four gates CI runs beside the tests: renderer bundle budget, an i18n RATCHET, the preload↔host.ts contract, and dependency hygiene. **`check:deps` ran in ONE direction until 2026-09-22.** It asked whether every package main or preload IMPORTS is a production dependency — the direction that crashes a packaged app at boot — and nothing asked the reverse, so a dependency could sit in `package.json` with no caller, be installed by every user of the npm package, and be collected into the asar. Measured across all 3,190 tracked files, **four of 51 were named nowhere but the manifest**: `web-tree-sitter` (4,418 KB — `index/chunker.ts` is brace-matching plus a line-window fallback, which this guide already said), `motion` (1,592 KB — no import in any form; the only hits were `prefers-reduced-motion` in CSS and a `motion.csv` fixture name), `@google/generative-ai` (392 KB — `GoogleProvider extends OpenAICompatibleProvider`, so Gemini is reached through its OpenAI-compatible endpoint and not the SDK) and `@electron-toolkit/preload` (19 KB — `@electron-toolkit/utils` is the sibling that is imported, and is its own dependency). **6.3 MB gone**, plus three `@types` packages moved from `dependencies` to `devDependencies` where the other four already were. The corpus is EVERY file and not just `.ts`, because the three `@fontsource-variable/*` packages arrive by `@import` from `globals.css` and a source-only sweep calls them dead — that was the first version of the rule and it was wrong. Prose is excluded for the reason `export-reach.test.ts` strips comments: the SECOND version passed all four, because CLAUDE.md quotes every one of them in backticks, including the line saying `web-tree-sitter` has never been imported. `countsAsUse` and `unreferencedDeps` are both pure and exported, and the sweep judges every mutant with a dead dependency temporarily present — over a clean tree, five of nine survived. Nine mutants, nine killed. `check:i18n` is `scripts/check-i18n-coverage.mjs` and fails when a component not on `scripts/i18n-allowlist.json` carries hardcoded user-visible English; key parity across the 11 locales is a different gate in a different place (`i18n/i18n.test.ts`), and whether a key a component ASKS for exists at all is a third (`i18n/keys-exist.test.ts`). A green typecheck with a red `check:contract` still breaks at runtime — it is the only thing that compares the preload bridge against the renderer's hand-written mirror. …→ log |
| `npm run lint` / `lint:fix` | ESLint on `.ts,.tsx` (working `.eslintrc.cjs`) |
| `npm test` | Vitest node env — picks up `src/main/**` + `src/shared/**` tests. Goes through `scripts/run-tests.mjs` (hard wall clock + survivor sweep, see below) |
| `npm run test:web` | Vitest jsdom — `src/renderer/**` tests (the node config doesn't have `localStorage`) |
| `npm run eval -- --provider <p> --model <m>` | **`tool-called` means the tool RAN, not that the model reached for it.**
`toolNames` is filled from `tool-execute-start`, and a refused call emits that
event too — deliberately, so the transcript row settles — so the check passed
on a call the harness had rejected. Six tasks use the kind and every one means
the tool was USED: a refused `new_task` is not delegation, a refused
`update_plan` is not a plan. `toolOutcomes` (name, isError, errorKind, first
line) now rides beside the names and a failure says which refusal it was; a
caller that collects no outcomes keeps the old meaning rather than failing
everything. …→ log
| `node scripts/mine-transcripts.mjs` | Read the archive back. Every conversation this app has had sits in `messages` — `tool_use` on the assistant rows, `tool_result` on the user rows after them — and nothing ever read it, so every claim about how the agent behaves came from a hand-counted screenshot or from twelve synthetic eval tasks on one small model. Pairs calls with results by `tool_use_id` across the whole transcript, names what each was AIMED at (path, the command's first word, the pattern), and counts the two things that cost turns: runs of the same failure shape, and whether the model came back to a target it had just failed on. **Every wall now carries the date it was last hit, and the header the window the archive covers (2026-09-22)** — `ts` was not even selected, so the report printed "the walls, by calls spent on them" in the present tense over the whole archive with nothing to date it. This loop was sent at three already-closed walls in a row because of that: the `browser eval failed … Script failed to execute` shape (last hit 09-14, fixed by `wrapEvalExpression`), a 102-line region dump for a one-line drift (fixed by `firstDivergence`), and a deletion block that would not parse (fixed by the block regex) — each costing a full measure-and-verify pass to discover it was history. The same run now reads `6  2026-09-14  browser: …` beside `7  2026-09-21  design_contrast: …`, and only the second was live. `null` and never `0` where a row carries no timestamp, because `Math.min(null, …)` is 0 and 0 prints as `1970-01-01` — a window that never happened, stated as fact — while `Math.min()` of nothing is `Infinity` and `new Date(Infinity).toISOString()` throws on the way to the line. Seven mutants, seven killed. **And it read ONE database and named none (2026-09-22).** `defaultDb()` walked `['vellum-code-dev', 'vellum-code']` and returned the first that existed; this machine has both plus the CLI's, and the report header carried no source at all. Measured: the dev build answers **5 conversations / 112 tool calls**, the whole archive **24 / 564** — so "the walls, by calls spent on them" was a fifth of the evidence presented as all of it, and it hid a class with it (`browser` is the most-called tool on this machine at 102 and did not appear, nor did the retired wrappers that are the only record of what the old tool surface cost). The windows barely overlap either — 09-14→09-21 against 07-05→09-18 — so the short report was not even the recent half. `archiveSources` is the decision, lifted into the tested pure module and taking its `exists` injected, joining with `/` so the candidate order can be asked a question without a platform; it answers a LIST and an empty one when there is nothing, because "I found no archive" and "here is a path that does not exist" send the caller somewhere different. `--db` still means exactly one. Each source's chat ids are namespaced by the build (`chatKey`), insurance at a real boundary rather than a live fix — measured identical with and without it — and `chatIdOf` is its other half, defined beside it because they are one encoding. Splitting them cost a report immediately: the cost table printed `key.slice(0, 8)` and the first eight characters of `vellum-code-dev:<uuid>` are `vellum-c` for every conversation in the archive, so three rows carried one name. The label is the RAW id and not the key, because its job is to hand a reader something they can pass straight back to `--chat`, which filters on the raw id in SQL — verified by feeding a printed label back in. The `tool_outcomes` map is ADDED to and never replaced, which is live: clearing it per database reports `29 kind not recorded` where the truth is `2 a non-zero exit, 27 unrecorded`. Five mutants, five killed, plus those two measured against the real archive. **And "nobody wrote the kind" is not "this build could not" (2026-09-22).** The report read `27 kind not recorded` of 29 errored calls, which sounds like a harness that keeps forgetting. Measured across all three archives the same day: `tool_outcomes` landed at 02:37 (`d83e4a29`), the dev database holds 6 rows against 11 errored calls with the 9 missing all dated BEFORE that, the CLI has the table and no errors — and `vellum-code`, last written 2026-09-18, has **no `tool_outcomes` table at all**, so its 18 can never carry one. The module's own comment had claimed the distinction for months ("An archive written before `tool_outcomes` existed says so instead of guessing") while the catch that notices the missing table swallowed it, so nothing said anything. It reads `2 a non-zero exit — the world answering, 9 kind not recorded, 18 from vellum-code, which has no tool_outcomes table` now. Per BUILD, not per run, because the archives are merged into one walk and only some are old enough to lack it — `sourceOf` is the other half of `chatIdOf`, defined beside it because they are one encoding, and `null` for a bare id rather than `''`, which would read as a build with an empty name. A recorded kind always wins over the archive-wide answer. Seven mutants, seven killed. This is the fourth time the miner has sent this loop at something already closed, and the first time the instrument was fixed rather than the wall. …→ log **And the SEQUENCE facts were computed across conversation boundaries (2026-09-22).** `analyseArchive` states the rule in its own body — "the SEQUENCE facts come from the per-chat runs collected above, not from a second flat walk" — and `mine-transcripts.mjs` states it again at the call site, and then `summarise(allCalls)` took the flat concatenation of every conversation in every database on the machine and recomputed three of them: `retriedImmediately`, `immediateRecovered` and `abandoned`. `analyseArchive` overrode the other three by hand, which is exactly how these were missed — and its override of `topShapes` was a second, better implementation of the one it replaced. Measured against the real archive: one `execute_command` failure on `node` read as `gap=226, recovered` — a success 226 calls later, in a DIFFERENT conversation — so the report printed `5 failure(s) were never returned to at all` where the truth is `7`. The error grows with the archive, since the flat array is every history ever recorded laid end to end. `summarise` takes the CONVERSATIONS now, so there is no flat array to pass and the three hand-written overrides are gone with it. **And the abandoned failures are NAMED.** Every other figure has a breakdown — the walls name their shape, the tool table names the tool, `errorKinds` says whose error it was — while the strongest signal in the report, the one the model by definition could not recover from, was a bare integer; reading the archive by hand for that list is how the `background: "stop"` repair was found. They now print with a date, for the reason the walls carry one. **`reportLines` is the lift that made any of it gatable**, pure and in the tested module for the reason `doctor-lines.ts` and `run-fold.mjs` were: the numbers were gated and the sixty lines of `process.stdout.write` built from them were not, so the first sweep deleted the block that names the abandoned failures and every test still passed. Two gates now: the report is asked for its sentences with a synthetic summary, and a source sweep fails when a field `summarise` answers is read by no line — the other half of the same fault, a number computed and never printed. The `--cost` block moves below the walls, the only output change; it is a different question by its own comment. Fifteen mutants, fifteen killed; the survivor of the first full sweep was the per-tool table, which had no gate of its own at all. |
| `npm run test:guardrail` | Proves the wrapper still catches a hung run and an orphaned process, using the deliberately broken fixtures in `scripts/guardrail/` |
| `npm run test:e2e` | Playwright (`e2e/app.spec.ts`) |
| `npm run build` | typecheck → `electron-vite build` → `out/` |
| `npm run build:win` / `:mac` / `:linux` / `:all` | electron-builder installers into `release/` |
| `npm run release` | changelog → build → `electron-builder --win --publish never` → `scripts/publish-release.mjs`, which scp's the artifacts to the update feed (installer → blockmap → `latest.yml` **last**) and checksums each one. `build:win:publish` was deleted with the move to `provider: generic`: electron-builder's generic provider is download-only, so `--publish always` uploaded nothing and said nothing |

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
- New shared DTO? Add to `shared/types.ts`, import on both sides. **`types-reachable.test.ts` asks the simplest version of that (2026-09-20): is the shared declaration the one anybody uses?** Nine of 235 exported types were named nowhere in `src`, and they were three different faults. **`export-reach.test.ts` is its sibling for VALUES (2026-09-22)** — every `export function|const|class` must be named somewhere, its own file included. Two were not: `license-manager.ts`'s `signLicense`, a DEV-ONLY licence minter with no caller and no test, while `license-manager.test.ts` carried its own one-line `sign` to do the same thing — two implementations of one operation, and the one shipping in the desktop bundle and the npm package was the dead one; and `PlanDock.tsx`'s `currentPlanSteps`, which the 2026-09-14 infinite-render fix replaced with `lastPlanCall` + a `useMemo` and which then survived eight days named only by the sentence explaining why it was NOT used. Deliberately narrow: 51 exports are used only inside their own file (`MAX_TARGET_CHARS`, `TOOL_RESULT_HEAD_CHARS`, `OPENROUTER_EMBED_URL`) and a gate on those would be churn — the question is reachability at all. `unreferencedExports` strips comments ITSELF rather than leaving it to the caller, which is the difference between a gate and a sentence: written the other way, this file's own doc comment named `signLicense` and the sweep passed on the very symbol it was written for, and the mutant that skipped stripping survived because no comment in `src` happened to name a dead export once both had gone. Six mutants, six killed. …→ log

## Main process — subsystem map

Each subdirectory below owns a subsystem. Most expose one or two
classes + register their IPC handlers via a function called from
`main/index.ts`. The summary is one-line "what does this do" so you
know where to look.

### Agent + prompts
- `agent/agent.ts` — `Agent` class, the single-session controller. …→ log
- `agent/agent-defs.ts` — `AgentDef` static catalogue + custom-agent loading (frontmatter + body parser). **The catalogue reaches the MODEL since 2026-09-21; it never did before.** `loadAgentDefs` was called by `SubagentManager` at dispatch, by `ipc/agents.ts` for the Settings tab and by the CLI bridge — and never by the prompt builder, which lists installed SKILLS with their descriptions and said nothing about agents. …→ log
- `agent/claudemd-loader.ts` — global + ancestor + project + local cascade for
  `CLAUDE.md` **and** `AGENTS.md`; chokidar watcher; emits to system prompt.
  **Neither CLI path had one until 2026-09-19**, so the CLI ran with none of
  the project's own instructions — while `sub-commands/chat.ts` printed
  `loaded: CLAUDE.md (48KB)` on the welcome card from a bare `statSync`, and
  `/init` scaffolded an AGENTS.md whose own text says "Code (and friends) read
  this on every turn, alongside CLAUDE.md". …→ log
- `agent/compactor.ts` — auto-compact when context fills, at `min(0.75, 150000/window)` (`AUTO_COMPACT_CEILING_TOKENS`): 0.75 is the ratio, and the 150k ceiling is what it already means on the largest window anyone ships — so on a 1M-context model the real threshold is 15%, not 75%, and on 128k the ratio still decides.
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
  the stuck detector fired. …→ log
- **Skill state is derived from the history, not carried beside it (2026-09-19).** `skillsRun` and `skillsLoaded` are fields on the Agent, and `ensureAgent` replays the persisted MESSAGES and nothing else — so a REBUILT agent came back with both empty while the replayed transcript still held the `run_skill` call and its body. …→ log
- `agent/file-state-tracker.ts` — read-before-edit invariant. Tracks file
  content snapshots. Module registry + `invalidateAllFileState()` —
  SnapshotStore.restore fires an onRestore hook (wired in main/index) that
  marks every tracked path stale on every live tracker (`markAllStale`,
  snapshots kept — edits re-read from disk). the stronger neighbour, used by
  the Compactor: stale means "the bytes moved under us" and keeps the
  snapshot, forget means "the model no longer has the content" and drops it so
  `hasBeenRead` goes false. …→ log
- `agent/file-watcher.ts` — `FileStateWatcher` for the external-change guard in the diff overlay. `start()` returns before chokidar is watching — it is the `ready` event that says the guard is live — so `ready()` exposes it as a promise. …→ log
- `agent/modes.ts` — the `MODES` map, THREE modes: `ask` / `agent` / `design`. Only `agent` and `design` carry the `subagent` capability, which is what decides whether the `## Available agents` block appears at all. `getMode(id)` answers an unknown id with `DEFAULT_MODE` (`agent`), never null — right for a chat row persisted by an older version, wrong as the answer to someone asking for a mode, so `/mode <name>` validates before switching and `setMode` refuses by name as the backstop. `design` is deliberately not offered on the CLI: its protocol screenshots after every UI change, and `take_screenshot` and `browser` are both in `NON_CLI_TOOL_NAMES`. **ModeId is hand-mirrored in FOUR places**: `agent/modes.ts` + `shared/types.ts` + renderer `lib/types.ts` + `cli/types.ts` — and the fourth is not a mirror but a deliberate NARROWING to `ask | agent`. The desktop's `/plan` is a PERMISSION-mode action (`enterPlanMode()`); `/agent` and `/design` are `changeMode`. …→ log
- `agent/subagent-manager.ts` — multitask-mode parallel child agents. **A `model` that names an AGENT is the type repeated, not a model (2026-09-22).** `new_task` declares `subagent_type` and `model` side by side and the second reads "`inherit` (default), `fast`, or a literal model id for the active provider"; a model put the TYPE in it and dispatch took the override verbatim. This machine's CLI audit log holds the result — `{"provider":"ollama","model":"general-purpose","chatId":"subagent-5f3a33bc…","status":"error","errorKind":"model-not-found"}` — a whole dispatch spent to be told the model does not exist, with the child never running and the parent handed a failure it could do nothing with. `sanitizeModelOverride` is the repair, the same class `tool-aliases.ts` and `repairNearMissFields` handle one level up where the wrong thing is the KEY rather than the value: no real model id is an agent name, so the repeat is recognisable with certainty, and even for a custom agent named after a model, inheriting the parent's is a turn that works against one that cannot. `inherit` and `fast` survive an agent of the same name, since taking the schema's own keyword from the caller would be a second bug for the same reason. Proved live by repeating the exact call: it used to end `model-not-found` and now the child answers. Six mutants, six killed — the survivor was the CALL SITE, and its first gate was anchored on `const wanted`, which the helper's own body opens with, so it read red on correct code and killed every mutant for the wrong reason. `new_task` tool spawns them; `SubagentRow` renders inline in timeline. `narrowToolsForAgent` applies a def's `tools:` allowlist but always keeps `interact` tools, the same exemption `toolsForMode` makes: `attempt_completion` and `ask_followup_question` are how a turn ENDS. …→ log
- `agent/prompts/families.ts` — the behaviour contract, written THREE ways. `familyForModel()` (providers/model-profile.ts) picks `anthropic` (terse, no worked examples, no tool-name warnings — Claude degrades when over-specified), `openai` (explicit step order, shown output shape), or `generic` (everything spelled out + exact tool names + one call per message — the open-weights tier). **Its `<tool_names>` block told that tier that ten working names FAIL, on every request, until 2026-09-22.** The line read "These common aliases FAIL:" over `Edit`, `Write`, `Read`, `Bash`, `Glob`, `Grep`, `shell`, `file_read`, `file_write` and `write_file` — and every one of the ten is in `TOOL_ALIASES`, resolved at `executeTool` before the tool is looked up. `write_file` is the sharp case: TWO remedies were applied to one observation on 2026-09-13 (a model losing a turn to `Unknown tool: write_file`, in the archive) and they contradicted each other — the map made the call work, the prompt went on calling it a failure, and a test in `families.test.ts` held the prompt half while `tool-aliases.test.ts` held the map half. The map is the remedy that costs nothing per turn and saves the call; the prompt line was a false statement shipped on every request, and a model that has just watched `Write` work and is then told `Write` fails is being taught to distrust the schema in front of it. What was true stayed (use the schema's names, never invent one, reach for `execute_command`); the list went, for ~262 characters and ~65 tokens a request. `alias-truth.test.ts` holds the seam so adding an alias cannot quietly make the prompt false again, and it deliberately allows a TRUTHFUL claim — the rule is accuracy, not silence. Five mutants, five killed; the survivor was the gate itself, which proved nothing once the prompt carried no claims, so the consult step is now asked with input of its own. …→ log
- `agent/prompts/base.ts` — blocks every family shares verbatim so they cannot drift: identity, shell-is-a-tool, read-before-edit, honesty contract, completion discipline, stop conditions, explore delegation, and durable memory via `AGENTS.md`.
- `agent/prompts/system.ts` — **split in two, and the split is load-bearing.**
  `buildSystemPrompt(args)` is the CACHEABLE half: family contract + mode
  addon + workspace path + installed skills + DNA + CLAUDE.md/AGENTS.md
  fragments + memory digest + taste.md. It is byte-identical for the life of a
  session. …→ log
- `agent/prompts/tasks.ts` — the model calls that are NOT the agent loop: `COMPACTION_SYSTEM` + `buildCompactionPrompt` (named sections; **State** is the one the next agent acts on) and `TITLE_SYSTEM` + `buildTitlePrompt` (mirrors the user's language, bans the "Analyzing…" openers, examples in EN + TR). …→ log
- `agent/textual-tool-call.ts` — a tool call the model TYPED in its chat template's syntax (Gemma 4 over Ollama Cloud, two shapes: `<tool_call:execute_command{command:<|">…<|">}<tool_call|>` and `<call:write_to_file content:<|">…<|">,path:<|">x<|">/>`, no native call streamed; user screenshots 2026-09-05 and 2026-09-06). …→ log
- Turn-recovery ladder in `agent.ts` runLoop: `max_tokens` cutoff → auto-continue nudge; `MidStreamError` after visible output → partial salvaged into history (hard-steer salvage shape) + continue nudge — both share `MAX_TRUNCATION_CONTINUES = 3` and emit `user-injected {auto: true}` (rendered as a centred "auto" system note, never a user bubble; live-session only). …→ log

### Providers
- `providers/types.ts` — canonical `Provider` interface + `ContentBlock` union (text / thinking / tool_use / tool_result — **Anthropic shape is canonical**). **`StreamRequest.effort` is a KEPT SEAM and says so at the declaration since 2026-09-21.** `anthropic.ts` reads it and means it — `low` turns extended thinking off, `medium` is a 4k budget, `high` 12k — and NOTHING SETS IT. …→ log
- `providers/anthropic.ts` — native SDK; `AnthropicProvider`. **`inputTokens` is every prompt token the provider billed for, cache included, and `cacheReadTokens` is a SUBSET of it — stated at the declaration since 2026-09-22 because the two adapters answered with their own providers' conventions and the field meant two different things.** OpenAI-compatible reports `prompt_tokens` INCLUDING `prompt_tokens_details.cached_tokens`, which is five of the six adapters (DeepSeek, OpenRouter, Groq, Ollama, Google all extend it); Anthropic reports `input_tokens`, `cache_read_input_tokens` and `cache_creation_input_tokens` as three DISJOINT counters. Two readers act on the relation and each was wrong for one of them: `PulseAggregator` divides them into `promptCacheRate`, which under the disjoint reading is unbounded rather than a rate — 40,000 cached against 200 fresh reads as 20,000% — and `SpendManager.computeUsage` sums `inputTokens + outputTokens` against a token budget and a price table, where a cached token is simply invisible. Measured across this machine's three audit logs: **93.8M cache-read tokens beside 120.5M counted, 44% of the real volume** — and none of it Anthropic, which is why nothing had surfaced. The subset reading wins because five of six already produce it and because it is the only one under which the ratio means anything; the fold happens once, at the adapter. A counter the provider did not mention stays ABSENT (the SDK types both `number | null`, and `?? 0` would tell `promptCacheRate` that a request with no cache in play scored a 0% hit) while a real 0 is kept. `cacheWriteTokens` rides in the audit row beside the read now, because it is the half that explains a bill — billed at 1.25× input where a read is 0.1×, so a session that rebuilds its prefix every turn costs twelve times one that reuses it — and it had been reported by the adapter since caching landed and read by nothing. `exportCsv` got its first test with it: header and values are two parallel hand-written arrays, and dropping one entry does not throw, it SHIFTS every column after it. Ten mutants, ten killed; the two survivors of the first sweep were both the audit half, which nothing was asking.
- `providers/openai-compatible.ts` — base class; `OpenAIProvider`, `DeepSeekProvider`, `OpenRouterProvider`, `groq.ts` extend it. Translates canonical shape ↔ OpenAI chat-completions.
- `providers/google.ts` — Gemini (GoogleGenAI SDK).
- `providers/ollama.ts` — Ollama CLOUD (`https://ollama.com/v1`, Bearer key): gpt-oss 120b/20b, deepseek-v3.1, qwen3-coder, kimi-k2, glm-4.6 catalog.
- `providers/registry.ts` — `getProvider(id)` factory + model metadata. `ModelMetadata.maxOutputTokens` sets the OpenAI-compat output cap per model (`resolveMaxTokens`: request > model cap > OMITTED). The old fallback was a flat 4096, which clamped every model the catalog had not annotated (gpt-4o, gpt-4.1, several OpenRouter slots) and truncated long writes mid-file for no logged reason. …→ log
- `providers/json-repair.ts` — `tryRepairJson()`: conservative repairs for almost-JSON tool args from weak models (fence strip, object extraction, trailing commas, stack-ordered completion of truncated output; every candidate JSON.parse-validated, mismatched brackets refused). **`parseToolArgs(raw)` is the whole decision and BOTH providers call it (2026-09-22).** Three states, not two: a well-formed object, one repaired from something untidy, and one that parses only because a cut-off value was closed for it — which `agent.ts` refuses (`TRUNCATED_ARGS_KEY`) so a truncated `diff` is not read back to the model as a missing `=======` marker. `anthropic.ts` had NONE of it: every failure became `__invalidJson` under the comment "Model produced malformed JSON", so a turn cut at its output cap was reported as bad JSON the model had not written, on the provider where that is least likely to be true. Its own test held the collapse — `{"a":1` (a missing brace) asserted `__invalidJson`, and that is cut, not malformed. Truncation is an output cap, not a model-quality problem, and every provider has one. The non-object guard came with it and was missing on BOTH sides: `JSON.parse('"hi"')` succeeds and yields a STRING, and `agent.ts` then asks `'__invalidJson' in tu.input` — `in` on a primitive THROWS, taking the turn down rather than refusing the call. Found by reading all twelve failing `replace_in_file` calls in the archive: nine were the 2026-09-13 truncation the `TRUNCATED_ARGS_KEY` fix already closed and three were the `firstDivergence` work, so that tool is a verified negative — what the reading turned up was the provider that could not see the difference. Six mutants, six killed.
- `providers/fast-model.ts` — separate cheaper model handle (used for commit-message generation, title auto-generation, etc.). Haiku → gpt-4o-mini → `pickCheapestDependable` on the current provider. That last step SKIPS free-tier slots (`isFreeTierModel`): a zero price sorts first under "cheapest", so every auto-title went to a promotional OpenRouter model, and a retired one returned `404 This model is unavailable for free` on every request. …→ log
- `providers/retry.ts` — `withRetry()` + `streamWithRetry()` for 429/502/503/504 + network-layer errors. 3 retries, 1s → 2s → 4s backoff. Pre-stream only — mid-stream errors wrap in `MidStreamError` to prevent duplicate output.

### Persistence
- `persistence/db.ts` — `getDb()` returns the singleton `better-sqlite3` handle. `vellum.db` in `userData`. Migration is idempotent. **The file never gave a page back, until 2026-09-22.** SQLite moves a deleted row's pages onto a freelist and reuses them; it does not shrink the file, nothing here ever ran `VACUUM`, and every database was created with `auto_vacuum = 0`. Snapshot manifests are the churn — one per turn, ~183 KB on a 1,392-file repository, deleted steadily by `enforceLimit`. Measured: **`vellum-code-dev/vellum.db` at 601.8 MB with 598.2 MB free (99% empty)** and `vellum-code` at 72.6 MB with 50.5 MB free (70%). `backupIfDue` then copies the file whole and keeps five, so the dev build carried **3.0 GB of backups beside a 601 MB live file, for 3.5 MB of data** — 3.6 GB of AppData, 99% of it nothing. `persistence/reclaim.ts` runs at open and BEFORE the backup, which is why the order is gated: reclaiming after would have written the bloat to disk first. `VACUUM` costs what the LIVE data costs and not what the file costs — measured, **23 ms to take 601.8 MB to 3.5 MB** and 146 ms to take 72.6 MB to 22.0 MB — and it also converts the file to `auto_vacuum = INCREMENTAL`, after which `PRAGMA incremental_vacuum` returns pages without rewriting anything, so the full rewrite happens at most once per database. `shouldReclaim` needs BOTH a 32 MB floor and a 25% share, because each alone is wrong in one direction: 25% of a 4 MB file is a megabyte, and 32 MB of a 2 GB file is 1.6% of a full rewrite. `ReclaimResult.mode` says which path ran, without which the two are indistinguishable — a full rewrite shrinks the file just as well and converting would have bought nothing. It never throws: a database that refuses to vacuum keeps working with a large file, and failing the boot over housekeeping is the worse trade. Ten mutants, ten killed; three of the four survivors of the first sweep were the wiring and the eleventh mutant was dead code that went with it. Creates `chats`, `messages`, `messages_fts` (FTS5), `snapshots`, `vec_index`, etc.
- `persistence/chat-store.ts` — `ChatPersistence`. `createChat`, `appendMessage`, `loadHistory`, `listAllChats`, `listChats(workspaceId)`, `searchChats(query, limit)` (FTS5), `forkChat(srcId, throughIdx)`. **A fork carries the SIDE TABLES since 2026-09-20.** It copies each message’s `content_blocks` verbatim — so the branch holds the same `tool_use_id`s — and it mirrors the FTS rows, because somebody noticed that one. …→ log
- `ipc/secrets.ts` — the six channels the renderer may use, and **none of them returns key material**. That is the namespace's own rule (a renderer XSS — malicious markdown, a compromised extension or webview — could otherwise read every provider key through it), and until 2026-09-21 nothing checked it: writes answer a boolean, reads answer WHICH providers are configured, and the agent and stream code take the real key from `SecretStore` in main. …→ log
- `secrets.ts` — `SecretStore`. DPAPI (Windows safeStorage) at rest. Per-provider + per-workspace key tiers. Generic key/value too (legacy Tavily, etc.). **Neither CLI path handed one to the Agent until 2026-09-22**, and two live tools read `ToolContext.secrets`: `replace_in_file` gates its fast-model RE-ANCHOR repair on it (`if (ctx.secrets && reanchored < MAX_REANCHOR_BLOCKS_PER_CALL)`), so a SEARCH gone stale is repaired against the real buffer on the desktop and simply FAILS in a terminal — on the tool this machine's archive shows failing most, 10 of 61 calls at 16% — and `web_search` reads `getKey('tavily')` and could only take the unauthenticated route. The store was never missing: `~/.vellum/cli/secrets.json` is what `vellum keys` writes and what every provider call already reads, so this was one adapter, not a subsystem. `cliSecretStore()` promises exactly the two methods the tools exercise and NOT a `SecretStore` — that class is DPAPI-backed with per-workspace tiers and writes this host has no equivalent for, and a narrower object cannot pretend to encryption it does not have. `readNamedSecret` completes something the CLI already accepted: `vellum keys set <name> <key>` casts to `ProviderId` and validates nothing, so a `tavily` entry lands in the pool today and nothing could read it back. `null`, never `''`. Seven mutants, seven killed.

### Workspace + filesystem
- `workspace/service.ts` — `WorkspaceService`. …→ log
- **`workspace/canonical-root.ts` — one folder had two identities (2026-09-22).** `setRoot` stored whatever string it was handed, and that string IS the identity of a project: `ToolMetricsStore` keys `byWorkspace`, `byModel` and `faults` on `workspace.getRoot()`, and `workspaceIdFromPath` hashes it for the chat list, the memory directory, the vector index and background tasks. On Windows the same folder arrives spelled two ways — a POSIX shell rewrites `--workspace` into `C:/Users/…` on its way to a native binary while `process.cwd()` and Electron's folder dialog give `C:\Users\…` — so one project accumulated two of everything and each session saw only the half its own shell produced. Measured in this machine's shipped files, not inferred: **both spellings of this repository sit in `tool-metrics.json`**, and `workspaceIdFromPath` answers `1b58653342e2` for one and `ccb2848977c6` for the other — the second is the id the CLI database's six chats are filed under, so `vellum chat` in this folder lists a different set depending on which shell launched it. `resolvePath` had already met this and answered it LOCALLY: it does `path.resolve(this.currentRoot)` before comparing and case-folds on Windows, under a comment saying `c:\work` and `C:\Work` are one directory there and two on Linux. What was missing is the same answer where the identity is decided. `path.resolve` settles separators, `..` and a trailing slash but leaves the DRIVE LETTER, which is a third spelling, so that is folded too — on Windows only, and the platform is a PARAMETER rather than a branch on `process.platform` inside, which is how `systemPrefixes()` shipped four Windows entries that never once ran on CI. Applied at `setRoot` (the chokepoint its own comment describes) and inside `workspaceIdFromPath`, which is not the duplication this guide warns about: one decides what the session's root is, the other is the identity function and is called with paths that never went through the service. `ToolMetricsStore` gained `wsKey` for the same reason — seven entry points took the raw argument — and `mergeSpellings` folds what is already on disk, beside `pruneVanished` and before it, since merging after would fold a live bucket into one just dropped. Counters add; a fault shape takes the LATER `lastSeen`, because that answers "is this still happening" and the older bucket must not make a live shape look stale. Proved live on both halves: two `vellum task` runs on one folder, one launched with the POSIX spelling and one with the Windows one, now land on a single key (`calls: 2`), and the real `tool-metrics.json` went from **16 keys with two split pairs to 14 with none**, `vlm-fault` reading `3 = 1 + 2`. Eleven mutants, eleven killed. Chats, memory and the index are NOT migrated: their history under the other spelling stays where it is, because derived counters can be merged blind and a user's conversations cannot — and canonicalising to `path.resolve` form preserves the majority by construction, since that is what `process.cwd()` and the folder dialog have always produced.
- `editor/diagnostics-bridge.ts` — Monaco markers ↔ main. Round-trips via the renderer because LSP markers live in Monaco state.

### Diff approval
- `diff/queue.ts` — `DiffApprovalQueue`. Every `write_to_file` / `replace_in_file` pauses here. Permission-engine-gated (mode `accept-edits` auto-approves edits, `ask` confirms). Surfaces `IPC.Diff.Request` to renderer; response decision drives apply / edit / reject.

### Tools — seventeen, on purpose

The registry once held 118. A long tool list does not sit quietly in the
context; it competes for attention, and past ~20 definitions selection
accuracy falls (a plausible-looking wrong pick, or an invented name). opencode
ships 12, Cursor ~15. Thirty-four of ours were shell wrappers — `git diff` and
`npx tsc --noEmit` are one `execute_command` away, and a model drives a shell
from training rather than from seventeen tool descriptions it must read first. …→ log

Measured cost of the seventeen: **13.95 KB of definitions ≈ 3,583 tokens on
every request**, the single largest block of the per-turn floor. (It read 13.2
KB / 3,376 until `replace_in_file` gained its `edits` array on 2026-09-19 — 46
tokens a request against a failure class that cost a whole round trip every
time it fired.) `size.test.ts` prints it on every run and fails past 20 KB, so
a description that runs away shows up in the diff rather than only in the
bill. …→ log

- `tools/registry.ts` — the 17-entry `ALL: Tool[]`. `getAllTools(mcpManager?)` merges static + plugin + MCP-bridged. `toolsForMode(mode)` filters by capability.
- `tools/types.ts` — `Tool` contract + `ToolContext`. **14 of its 31 fields were sockets for tools that no longer exist (2026-09-22)**: `compactor`, `memory`, `diagnostics`, `git`, `indexEmbedder`, `vectorStore`, `mcpManager`, `backgroundManager`, `dnaScanner`, `composerQueue`, `snapshotStore`, `chatPersistence`, `dependencyGraph`, `gh` — copied into every context `agent.ts` built and read by nothing, anywhere, not even a test. The registry shrank by two orders and the subsystems correctly stayed; their sockets stayed too. A dead field is not free, because the Quick Reference below sends a tool author *here* to see what a tool may use and every one of those is filled by the DESKTOP and no other host: reaching for `ctx.dependencyGraph` compiles, answers `undefined` in a terminal, and ships the optional-dep bug already fixed five times for `fileStateTracker`, `skillLoader`, `privacy`, `sessions` and `secrets`. `context-fields.test.ts` holds the board — every declared field must be read through a `ctx` receiver in a non-test source; the other direction is TypeScript's, since a field assigned but not declared does not compile. **Four of the 14 reached the context from `AgentDeps` and did nothing else**, so removing the sockets left the wires: `diagnostics`, `backgroundManager`, `composerQueue` and `gh` were declared there, passed by `ipc/chat.ts` into every Agent it built, and read by nothing. `deps-fields.test.ts` is the sibling gate. `backgroundManager` is the one that read as a rule rather than a leftover — `taskDeps` cleared it under the comment "Prevent recursive dispatch", which promises a guard, and nothing consulted the field, so the guard WAS the comment. Recursion is prevented where it always was: no live tool dispatches a background task. The half that is real stays and is still cleared — `new_task` reads `subagentManager`. `editor/diagnostics-bridge.ts` and the rest are untouched: what went is the socket, not the subsystem. It also took two parameters with it — `buildHttpToolRunner` required a `GitService` and a `ChatPersistence` only to place them in fields nothing read, and its allowlist is `read_file` / `list_files` / `search_files` / `search_code`, none of which reaches for either. 118 lines deleted, 8 added.
- `tools/file-ops.ts` — `read_file`, `write_to_file`, `replace_in_file`
  (SEARCH/REPLACE blocks). **The read budget:** without an explicit range
  `read_file` returns `DEFAULT_WINDOW_LINES` (500), then an exact resume line
  and — when a language server can supply one — `LspHost.outline`, the file's
  symbols with their line numbers. An explicit start_line/end_line lifts the
  ceiling to `MAX_WINDOW_LINES` (2000): asking for a range IS the model
  choosing, and the budget exists to make it choose, not to overrule it. 500
  covers 90% of this repo's source files outright (562 of 622, re-measured
  2026-09-22; the comment said 92% from when the repo was smaller), and the
  ceiling was re-examined the day the outline started working and kept. …→ log
  **The outline described the lines the model had just READ (2026-09-22).**
  `tools/outline-view.ts` is the rule now; it was `symbols.slice(0, 60)` — the
  first sixty of a list in whatever order the language server returned, which
  for tsserver is NOT file order. Measured against eight real files in this
  repository with a live server: on `ipc/chat.ts`, `terminal/manager.ts` and
  `cli/bridge/agent-bridge.ts` **all sixty rows sat at line ≤ 500**, the window
  just printed, under a header reading "Outline of the whole file" — so the
  entire ~400-token block said nothing about the hidden 1,000-2,000 lines,
  which got one parenthesis ("+635 more symbols"). On `slash-commands.ts` the
  rows ran L4184 → L1693 and on `agent.ts` L347, L521, L595, L357, L1292: not
  a map, in either direction. Two causes, both measured. The cap took the head
  of an unsorted list, and the list is mostly not landmarks — of 5,824 symbols
  across those files, 468 were `alias` (import and export specifiers, every
  one at depth 0 and at the top of the file) and over 3,000 sat at depth 2,
  which inside a class is a method's own `const` and `let`. The sixty slots
  went to those. `selectOutline` names what the window LEFT OUT (both sides —
  a mid-file read leaves unseen lines above it too, which the trailer beside
  the block already says), in file order, striding with both ends pinned when
  there is more of it than the cap, so `omitted` reads "(+N more symbols
  between these)" and counts only landmarks — counted off the raw list it
  would promise structure the filter deliberately removed. Same cost: the
  biggest stretch of the hidden part with no row in it falls from 104% to 11%
  on `ipc/chat.ts` (over 100% because there was no row in it at all), 107% to
  22% on `terminal/manager.ts`, 54% to 4% on `slash-commands.ts`, at
  1,206-2,262 characters against the old ~1,500. It fixes the generic
  `documentSymbol` path with it, since the ordering was never TypeScript's
  alone. Eleven mutants, eleven killed — the survivor was the `omitted` count,
  which is the one number in the block the model cannot check.
  **The line-number gutter was six columns wide whatever the file, until
  2026-09-22.** Four sites wrote `String(n).padStart(6)` plus a tab — seven
  characters a line, always. Measured over every `read_file` result in this
  machine's archive (85 results, 7,077 numbered lines): **49,539 characters of
  gutter, ~12,385 tokens, 18.6% of the read body**, against 27,681 padded to the
  widest number each block actually shows — a saving of 21,858 characters,
  ~5,465 tokens, 44% of the gutter, with nothing lost and every column still
  aligned. No line in the archive ever needed more than four digits, so two of
  the six had never once been used. It matters because `read_file` is the
  largest single consumer of tool-result characters in the archive at 61%, and
  this harness is input-bound. The numbers themselves are earned — they are how
  the model cites `file:line` and how `replace_in_file` is aimed — so what went
  is the padding, not the gutter. `tools/line-gutter.ts` is the one helper;
  nothing parses it back off, checked across `src` first, so the width is a
  display choice and not a contract. The outline pads to the FILE's last line
  rather than to its widest symbol, because its entries range over the whole
  file and the width is a property of the file. Ten mutants, ten killed — and
  two of them earned the call-site gates in `read-window.test.ts`: the first
  sweep killed every helper case and left BOTH reverts alive, because
  `line-gutter.test.ts` holds the helper and nothing was looking at what
  `read_file` actually shipped.
  **A failed SEARCH names the one line that drifted (`firstDivergence`), and
  the alignment it names it from is a SEARCH, not a first hit (2026-09-22).**
  The answer to a long block with one line of drift used to be the whole
  nearest region — in the archive, a 102-line dump for a ninety-five line
  SEARCH whose opener was on line 57 exactly as sent. Naming the line replaced
  that, and the naming anchored on `indexOf(wanted[0])`: the FIRST occurrence
  of the SEARCH's first line, whatever that line is. `nearestRegion` anchors
  on the first NON-BLANK line, which is why the window sits where it does, so
  the two disagreed the moment a model padded its block — and a bare `}` or
  `});` opening a SEARCH rarely occurs first where the block starts. Either
  way the walk came out offset, every comparison after it was between
  unrelated lines, and the report named a real file line, printed both sides
  and said "Fix that line". Measured against the archive's own failure it named
  `def main():` — a line the region holds, spelled exactly as sent. A region
  dump is verbose; that is WRONG, which is worse, and it had replaced the dump.
  It now anchors on the same line `nearestRegion` did and, among that line's
  occurrences, takes the one whose following lines agree longest; ties keep
  the earliest. Nine mutants, six killed by the suite and three judged
  equivalent — one of them unreachable because `nearestRegion` refuses the
  same input a guard earlier.
- `tools/search.ts` — `list_files`, `search_files`. …→ log
- `tools/semantic-search.ts` — `search_code`: embedding search over the workspace index, wired through `ToolContext.semanticSearch` (assembled in `agent.ts` from `vectorStore` + `indexEmbedder`). Clears the "why can't the shell do it" bar because a weak model writes bad regex — it greps `handleAuth` when the function is `verifySession`, gets nothing, and burns turns guessing synonyms. **An empty index and an index that CANNOT be built are different answers, and it gave the first one's advice to both until 2026-09-22.** Zero chunks answered "it has not been built yet" and told the model to send the user to Settings — which on this machine fails again the same way and says nothing new, because a saved embedder choice can no longer be constructed (both real projects measured at zero chunks the same day). `IndexingPipeline` had recorded that reason since `lastError` landed hours earlier and only the Settings panel could read it; `failure: string | null` on the search result carries it to the model now, and the message says the reason and that reindexing will not help until it is resolved. A recovery that cannot work is worse than none — the model spends a turn on it and reports it as done. The `no-index` branch beside it was checked and left alone: it is unreachable in production (the HTTP runner drops `search_code` from its allowlist without a store, the CLI filters it by name, and the desktop always has one), so its wording was recorded rather than changed. …→ log
- `tools/exec.ts` — `execute_command` (PTY via TerminalManager, 10-min
  timeout). **The replacement for every removed wrapper.** `background:
  start|output|stop|list` runs what `run()` structurally cannot: a process
  with no exit. A dev server used to burn the whole timeout and return
  nothing, so the tool told the model to ask the user to start one — while
  design mode's protocol says to screenshot a running app after every UI
  change. **The ACTION arrived in `command` (2026-09-22).** Out of this
  machine's archive, 2026-09-19, twice in a row:
  `{"command":"stop","session_id":"f5aee49d…","reason":"Stopping the running
  game"}` → `/usr/bin/bash: line 1: stop: command not found` (exit 127). Two
  whole turns spent on it — the only difference between them was the
  `reason` — and the background process was still running at the end; it is
  one of the five failures the archive shows the model never returning to.
  `misplacedBackgroundAction` is the repair, the class `sanitizeModelOverride`
  handles for `new_task`'s `model` and one level below `repairNearMissFields`,
  which renames a KEY rather than reading a value. The discriminator is NOT
  the word: `session_id` is declared only for the background actions and a
  normal shell run has no use for it, so `stop` arriving WITH one is not a
  shell command. A bare `{command: "stop"}` goes to the shell untouched, the
  whole command is matched rather than its first token (`stop nginx` is a
  shell command whatever its first word), and an explicit `background` is
  never overruled. Eight mutants, eight killed — the survivor was
  first-token matching, which the suite could not see until a multi-word case
  existed. …→ log
- `tools/trim-output.ts` — `exceedsBudget` (32 KB OR 2000 lines — bytes and lines are different ways to be too big) + `truncateToolOutput`. Two shapes: `findFailureRegions` detects a failing run (vitest/jest/tsc/npm/pytest/go/rustc patterns, anchored to line starts) and keeps the banner + every failure ±6 lines + the summary, dropping the passes between — head-and-tail is right for a file and WRONG for a test run, where the banner and the count survive and the assertion that failed is exactly what gets thrown away. …→ log
- `tools/output-store.ts` — `ToolOutputStore`. Writes an overflowing result to `userData/tool-output/` before trimming and names the file in the preview, so the hidden middle is recoverable instead of lost. **Both CLI paths have it since 2026-09-20.** `agent.ts` reads `store ? (await store.bound(…)).content : truncateToolOutput(r.content)`, so an absent store is not "no overflow handling" but trimming with nothing kept — on the two surfaces where a build log is most likely. …→ log
- `tools/plan-tool.ts` — `update_plan`, the model's task list (TodoWrite / Cursor to-dos register): the COMPLETE list each call, pending → in_progress → completed. Removed 2026-08-17 as "prose, not a widget" because nothing rendered it; back 2026-09-02 for what the harness could not do with prose — `agent.ts` keeps the last list (`plan`), the recap reports it, and a turn that ends — by `attempt_completion` or by prose — with open steps gets them handed back once (`buildPlanNudge`, `planNudged`). …→ log
- `tools/sessions-tool.ts` — `sessions`: list / read / search / send over the app's other chats, through `SessionControl`. The model could not see parallel sessions at all before; "what did the other chat find" was a guess. **It could not see them from the CLI either, until 2026-09-22.** `AgentDeps.sessions` was set in exactly ONE place — `ipc/chat.ts` — and nothing in `src/cli` built a control, so both CLI paths and `vellum serve` carried the tool through every run and answered `sessions: not available in this host`: measured on the registry, **1,036 characters of definition, ~259 tokens on every request against 13,831 for all seventeen — 7.5% of the tool surface spent on a refusal**, more than the 653 that got `search_code` excluded. Not the same case, though, and the difference is the rule: semantic search needs a vector store nothing there builds, while three of these four actions are direct calls on the `ChatPersistence` the CLI already opens, binds and hands the Agent — the skill-loader shape, one composition from working. `tools/session-reader.ts` is the read half, shared, and the desktop's second copy is gone with it. The two host facts are injected and both default to the honest answer: `isRunning` falls back to "the session asking is the one running", exactly true of a terminal, and `workspaceName` to null, which the tool already renders as `no project`. `send` is NOT lifted — it needs live agents and a steering queue — and the CLI refuses it by name rather than answering `ok` and dropping the message, which is the worse half of the same gap. Eleven mutants, eleven killed. …→ log **And `remove` was never lifted at all (2026-09-22).** `buildSessionReader` answers `Omit<SessionControl, 'send' | 'remove'>` — it says in its own TYPE that both belong to the host — and only `send` was written. `send` was a decision; `remove` was an omission, and it survived because `agent-bridge.ts` declares `const agentDeps: Record<string, unknown>` and casts the constructor to `new (deps: unknown)`, so the compiler compared the literal to nothing. The model met it at the worst point available: `delete` refuses without `confirm: true`, so by the time `sessions.remove is not a function` fired the user had been asked and had said yes, and every id had resolved. Refusing it by name — `send`'s treatment — would have been the wrong call here and the tool's own doc says why: asked to clear the chats belonging to no project, a model opened `vellum.db` and ran DELETE itself, which frees rows and leaves the content-addressed blobs behind. That is MORE likely in a terminal, where the model has a shell and `sqlite3` and nothing else to reach for, so a refusal reopens the exact hole the method exists to close. `cli/bridge/session-remove.ts` owns the two steps the CLI has — there is no parked-agent map and no sidebar to broadcast to — and the ORDER is the part worth stating: the `chats`→`snapshots` cascade frees ROWS, so the blobs go first or they are orphaned forever. A closed database REFUSES rather than reporting a delete, because telling the model a chat is gone when it is not is the one answer worse than refusing. Proved against the real pair, not a fake agreeing with itself: a real `ChatPersistence` and `SnapshotStore`, a chat with a message and a captured snapshot, and after the call the chat row, its history, its snapshot rows and its blob are all gone while a blob a second chat still references survives — which is also where `purgeChat` turned out to fire its GC with `void` and return, so the disk catches up after the call. Nine mutants, nine killed, and a tenth killed by the COMPILER: the literal is bound `const sessionControl: SessionControl` now, verified by dropping `remove` and reading `TS2741`. That annotation is the real remedy and `session-reader.test.ts` asks for IT rather than for any member by name — a second list of members here would be the duplication this guide warns about, when the compiler already refuses the next omission. `vellum task` sets no `sessions` at all and is unaffected; what that path does carry is a tool list filtered by ONE name under a comment reading "Same exclusion as the REPL", which is the next thing to measure.
- `tools/subagent-tools.ts` — `new_task`. Dispatches `explore` (read-only
  survey) or `general-purpose`. …→ log
- `tools/skill-tool.ts` — `run_skill`. RETURNS the resolved skill text; it does not execute it. `SkillExecutor`'s inline path starts a fresh turn, and calling that from inside a tool would re-enter the loop already running.
- `tools/web-tools.ts` — `web_search`, `web_fetch_markdown` (Readability). **A refusal is not an empty web (2026-09-10).** DuckDuckGo serves its bot challenge ("Select all squares containing a duck", code `error-lite+…`) with **HTTP 202** — and `res.ok` is true for 202, so the block sailed past the status check, parsed to zero hits and reached the model as "No results found". …→ log
- `tools/browser-tools.ts` — `take_screenshot` and **`browser`**, which is ONE
  tool with an `action` enum (`navigate`, `click`, `type`, `press`, `scroll`,
  `read`, `screenshot`, `eval`, `wait_for`, `back`, `forward`, `reload`,
  `state`) driving the Browser tab the user can see. …→ log
- `tools/interaction.ts` — `ask_followup_question`, `attempt_completion` (terminal — they stop the loop).
- `tools/plugin-tool-builder.ts` — wraps plugin `contributes.tools` into native Tool objects (shell template + worker_threads JS). Its sibling is `skills/skill-tools.ts` (`buildSkillTool`, a skill's `tools:` — scoped to the session that loaded the skill, so it spends none of the registry's capped slots), and **the two carried their own copies of the reporting half until 2026-09-22**, now `tools/command-tool-result.ts`. Only one copy was ever fixed, and the fix was the HEAD LINE: `faultShapeOf` keeps a result's first line and blanks its numbers and quoted values, so a head of command-plus-exit-code masks to `<value> — exit <n>` whatever went wrong and every failing tool in a workspace collapses into one indistinguishable bucket. The evidence for that fix was `design_contrast` — which is declared in `resources/skills/vellum-design/SKILL.md` and is therefore a SKILL tool, built by the file that did NOT get it. Mining the archive a month later: `7 design_contrast: <value> — exit <n>`, still one shape. The same copy also returned a TIMEOUT with no `errorKind`, which reads as `fault` downstream, while its sibling and `execute_command` both call a timeout `exit` — so a skill tool that timed out was counted against the rate that reaches the system prompt as "this tool is unreliable here". A non-zero exit is the tool's own answer by design: `design_contrast` exits with the number of pairs below target and `design_audit` with the MUST FIX count. Nine mutants, nine killed.
- `tools/mcp-bridge.ts` — `mcpToolsAsVellumTools(mcpManager)` — adapts MCP tools on demand. **Ask mode held every MCP tool, including the writers, until 2026-09-21.** `ask` declares `allowed: ['read', 'mcp-read']` and omits `mcp-all` on purpose — that split is the only reason the two buckets exist — and `modeAllowsCapability` never ran on an MCP tool. …→ log
- `tools/validate-input.ts` — the ARGUMENT half of the same problem `tool-name.ts` solves for names. `repairNearMissFields` renames a key a call can be saved by, in TWO passes that are deliberately not the same rule. An ALIAS (`ARG_ALIASES` in `agent/tool-aliases.ts`: `file_path`→`path`, `todos`→`steps`, `cmd`→`command`) is an identity this codebase asserts by hand, so it applies to any DECLARED field the call is missing. A NEAR MISS (`contents` for `content`) is a guess from spelling, so it stays gated on the schema's `required` list, and two spare keys that both resemble the missing one is a refusal rather than a coin toss. **Both were gated on `required` until 2026-09-22, and the function returned on its first line when a schema declared none.** `execute_command` declares `required: []` ON PURPOSE — marking `command` required rejected a correct `session_id`-only call to `background: "stop"` and cost a turn to work around — so the most-called tool in this machine's archive (124 calls) could not be repaired at all: `cmd` could never fire, and the tool then answered `"command" is required for a normal run`, which is the exact turn the repair exists to save. Widening the alias pass is safe by construction: the alias key must be one the schema does not declare, the canonical must BE declared, and a canonical the call already carries is never overwritten. Seven mutants, seven killed — the survivor was the ambiguity guard, which had been right and untested since it was written.
- `tools/tool-name.ts` — `sanitizeToolName` / `isLegalToolName`: every provider demands `^[a-zA-Z0-9_-]{1,64}$` and enforces it over the WHOLE tools array, so ONE illegal name fails the turn — a dotted MCP name answered every DeepSeek request with `400 Invalid 'tools[17].function.name'` (user screenshot 2026-09-14). …→ log

**Removed, subsystems intact.** Gone from the model's reach: the git / gh /
npm / tsc / eslint / format wrappers, LSP tools, fs-tools, memory tools,
snapshot tools, background-task tools, index tools, DNA / graph / coverage /
mutation / audit / architecture / recipe / codemod / handoff / composer tools,
and the tool-budget + `request_tool` machinery. `GitService`, `SnapshotStore`,
`VectorStore`, `BackgroundManager`, `MemoryStore` and the rest still serve the
UI and the main process exactly as before — only the tool surface shrank. …→ log

**Renderer tool-name sets are not dead code.** `lib/tool-wording.ts`, `ExploreGroup`,
`MessageBubble` and friends still name removed tools; archived transcripts
replay through those sets, so a chat from before this change still renders.

### LSP
- `lsp/lsp-host.ts` — `LspHost`. Owns either a TypeScript tsserver (legacy
  fast path) or an LSP client over stdio depending on the language. Public API:
  `start(root)`, `stop()`, **`rebind(root | null)`**, `restart()`,
  `isRunning()`, `onMissingServer(cb)`, **`onRebindError(cb)`**,
  `workspaceSymbol(query)`, **`outline(path, maxDepth, content?)`** and
  **`previewDiagnostics(path, current, proposed)`** — and that is the whole of
  it.
  **Opening a folder from the welcome screen started no server at all
  (2026-09-22).** `workspace.setRoot` is overridden in `main/index.ts` and
  rebinds ten subsystems, each taking the new `absolutePath`; the language
  server was the one exception and got `lsp.restart()`, which comes back on
  the root it was ALREADY on — captured before `stop()` clears it. `start` is
  the only setter for that root, so `restart()` structurally cannot carry a
  new one. Boot restores a root only when `lastWorkspace` exists AND is a
  registered project, so a first run, a session sandbox, an unregistered
  folder or a deleted directory all left `initialRoot` null and `lsp.start`
  unrun — and the `restart()` on the folder the user then picked restarted
  onto NOTHING. No tsserver for the whole session, which is `read_file`
  offering no outline on any cut file and `replace_in_file` running no
  pre-flight, both silently, because each answers null when no server can be
  reached and null means "nobody looked". `lsp/rebind.ts` is the rule, shared
  with the CLI rather than copied — `createRebinder` serialises and skips a
  superseded bind, because two switches otherwise interleave a `stop` that
  nulls the handle with a `start` still in flight that assigns a fresh child
  over the top, leaving two servers and the OLD root's standing. `restart()`
  stays and is now the only caller that means "the same root", which is what
  a `package.json` change wants. The rebinder cannot REJECT — a folder with
  no TypeScript must not fail the switch — so `onRebindError` is how a failure
  is still heard: every call site it replaced ended in `.catch((err) =>
  warnLspOnce(…))`, and swallowing it here would have deleted the only record
  that a server failed to come up. Fourteen mutants, fourteen killed; the
  survivor of the first sweep was `restart()` reduced to a plain stop, which
  would have killed the server on every dependency install. **Worktree tasks
  were checked at the same time and are NOT affected** — `taskDeps` swaps in a
  `WorkspaceService` rooted at the worktree while `lsp` is inherited from the
  parent, but tsserver opens an inferred project for a file outside its root
  and answers about it: probed directly, a host started on one directory
  returned both the outline and `Type 'string' is not assignable to type
  'number'` for a file in an unrelated one. Recorded rather than changed. This line used to add `openFile(path)` and
  `definition/references/hover/rename/navTree`; none of the six is on this
  class (they belong to `TsServerHost` and `LspClient`), so the guide sent a
  reader to an API that is not there.
  **The TypeScript outline had never once been produced (2026-09-22).**
  `read_file` appends the file's symbols when the budget cuts it — the thing
  this guide calls "what makes the cut affordable" — and measured across every
  archived read on this machine: **86 reads, 33 of them CUT, zero carrying an
  outline.** The cause is the one the non-TS branch of the same function was
  fixed for, in its own words: a server answers out of its own document store,
  and that store is filled by an open. tsserver is stricter still — probed
  directly against this repository, `navtree` on an unopened file does not
  answer empty, it THROWS `Error processing request. No Project.`, which
  `outline`'s catch turns into null. One `openFile` ahead of it and the same
  call answers (`warm=2` on the probe). The CONTENT is what gets opened when
  the caller has it, because `read_file` passes the bytes it just showed the
  model. The rule was already written twice — in the branch below and in
  `_lspPreview`; this was the third path and the only one in this repository's
  own language. **And `TsServerHost.stop()` threw on the ORDINARY path**: its
  `if (!this.proc) return` runs BEFORE the await, and the `exit` request it
  then sends is what makes the process leave and its close handler null the
  field, so the `finally`'s `this.proc.kill()` met null — measured against a
  server still running a millisecond earlier. Both callers swallow it
  (`LspHost.stop` and `restart` each `.catch(() => undefined)`), which is why
  it never surfaced and why a restart could not tell a real failure from this
  one. The handle is captured before the await now. Four mutants killed and
  one judged equivalent — dropping `this.proc = null` is unobservable
  precisely because the close handler already did it, which is the race that
  caused the bug. The PREFLIGHT half was checked at the same time and is
  ALIVE: 185 archived writes carry zero `LSP pre-flight:` notes, and a direct
  probe answers `L24: Type 'string' is not assignable to type 'number'` in
  2.5 s — so the zero means no archived write ever introduced a new error,
  not that nobody looked. Recorded rather than changed. …→ log
- `lsp/lsp-client.ts` — generic JSON-RPC LSP client (`initialize`, `textDocument/didOpen`, `textDocument/definition`, etc.). `publishDiagnostics` is now CAPTURED rather than discarded (`latestDiagnostics`, `waitForDiagnostics`, `isDocumentOpen`): diagnostics are the one thing in LSP the server pushes — there is no request that asks what is wrong with a file — so a caller has to change the document and wait for the next publish. …→ log
- `lsp/tsserver.ts` — `TsServerHost` — TypeScript's own protocol (faster than generic LSP for TS/JS). Defines `NavigationTree`, `DefinitionInfo`, etc. `tsserverPath()` answers WHICH copy is running, for `vellum doctor`, and null once it is not. **The copy of TypeScript the app ships was unreachable under ESM (2026-09-22).** `start` prefers `<workspace>/node_modules/typescript` and falls back to the app's own, resolved by walking node_modules up from this module's file. The `cjsFilename()` guard added hours earlier stopped the `ReferenceError` that a bare `__filename` throws under the CLI's ESM load — and it answers **null** there, so the whole fallback branch was skipped and the comment above it claiming the copy was now found was false. Nothing noticed because nothing in `src/cli` built an `LspHost` at all; the hour one was wired, a real `vellum task` in a project without its own TypeScript cut a 1,200-line file and offered no outline. `appPackageAnchor()` is TOLD rather than guessed, the rule `bundledResourcesDir` states for the same question: `VELLUM_RESOURCES_DIR` is `<app>/resources`, its parent is the package root, `node_modules` sits beside it, and `createRequire` needs only a path to derive a directory from — the file itself need not exist. Asked in a CHILD process loading the module as real ESM, because vitest runs with `__filename` defined and every arm passes there for the wrong reason; the probe installs the CLI's own electron stub first, since its resolve hook is what makes an extensionless specifier find its `.ts`. Proved live on both halves: with no local TypeScript, `read_file` now returns the outline and `replace_in_file` answers `LSP pre-flight: this edit introduces 1 new TypeScript error … L2: Type 'string' is not assignable to type 'number'.`
- `lsp/server-registry.ts` — `ServerRegistry` — language → command + args mapping (Pyright, gopls, rust-analyzer, etc.); broadcasts `MissingServerHint` when a binary is absent.

### MCP
- `mcp/manager.ts` — `MCPManager`. Loads **both** config files and merges
  them, the project winning a name clash: `userData/mcp.json` (the user's own,
  `scope: 'global'`) and `<root>/.vellum/mcp.json` (`scope: 'workspace'`). It
  used to load exactly ONE — the project's whenever a folder was open — so a
  server installed once was invisible in every other project, and installing
  it again wrote a second copy into whatever folder happened to be open (a
  per-session sandbox, in the report that found it: 2026-09-14). …→ log
- `mcp/catalog.ts` — `MCP_CATALOG`, recommended servers bundled with the app (today: GitHub's own hosted MCP server over Streamable HTTP). NOT the plugin marketplace — an MCP server is a config entry, not a tarball, so there is nothing to download and nothing to checksum. `entryToServerConfig` produces the `${secret:…}` shape; installs land in the GLOBAL file (`IPC.McpCatalog.Install` sets `scope: 'global'`) because an account-level server belongs to the user, not to the open folder.

### Skills + recipes + plugins
- `skills/loader.ts` — `SkillLoader`. Discovers `*.md` skill files in `~/.vellum/skills/`, `.vellum/skills/`, and plugin `skills/` dirs. Frontmatter-driven (`name`, `description`, `args`, `disable-model-invocation`). **`loadWorkspace()` answers `[]` until `setWorkspace` is called** — `workspaceRoot` starts null and nothing else sets it — so a loader that is built and never bound returns built-in and user skills and none of the project's. …→ log
- **The CLI built one and never handed it over, until 2026-09-19.**
  `bridge/agent-bridge.ts` constructed a `SkillLoader`, called `loadAll()` and
  gave it to `/skills` — but not to the Agent, and `AgentDeps.skillLoader` is
  the one place it reaches the model. So `run_skill` answered "Skills are not
  available in this session", the write gate matched an empty list, a skill's
  declared tools never appeared and its turn-end checks never ran, while
  `/skills` listed them the whole time. …→ log
- **The trust gate on a workspace skill was right and SILENT in all three of
  its effects (2026-09-21).** A skill that ships in the opened repository is
  attacker-authored until the user trusts the folder, so `resolve()` leaves
  its `!`-blocks unrun, `toolDefsFor` returns `[]` and `checksFor` returns
  `[]`. …→ log
- `skills/executor.ts` — `SkillExecutor`. Renders skill body + injects via the active agent.
- `recipes/store.ts` — `RecipeStore` + module singleton `recipeStore`. Persists to `userData/recipes/` and `.vellum/recipes/`. Schema: `{ id, name, description, source, arguments, steps, tags }`.
- `plugins/plugin-host.ts` — `PluginHost`. Reads `<userData>/plugins/<id>/vellum-plugin.json` manifests. Tracks enabled/disabled state in `plugins-state.json`. Methods: `list`, `setEnabled`, `uninstall`, `installFromDir`, `installFromFolder`, `commandContributions()` (v1.5 declarative slash), `toolContributions()` (v1.5/v2 declarative tools — `command` shell template XOR `script` ES module).
- `plugins/script-runner.ts` — `runPluginScript(scriptPath, input, timeoutMs, signal?)` — `worker_threads` Worker with `resourceLimits` (64 MB old / 16 MB young), abort signal support, structured-clone I/O.
- `plugins/installer.ts` — `PluginInstaller` — marketplace tarball download → SHA256 verify → extract → `PluginHost.installFromDir`.
- `plugins/marketplace-fetcher.ts` — registry GET at
  `${SITE_URL}/plugins.json` + a 30-min cache. `SITE_URL` lives in
  `shared/brand.ts` — the brand domain used to be a literal in three files
  across two different domains, none of them the real one, so it is one
  constant now and `brand.test.ts` fails if a retired domain comes back. **A
  failure is a failure now (2026-09-20).** There was a bundled fallback at
  ~~`resources/marketplace-stub.json`~~, "so the UI has something to show
  offline" by its own comment. …→ log

### Memory + rules + hooks
- `memory/store.ts` — `MemoryStore` — per-workspace memory entries (`type: user|feedback|project|reference`). Persisted under `userData/memory-<workspace-hash>/`.
- `rules/loader.ts` — `RulesLoader` — `.vellum/rules/*.md` with frontmatter
  `paths: ['**/*.ts']` for glob-scoped activation. **Its `Changed` broadcast
  promised the rules and sent nothing (2026-09-21).** `broadcastChanged()` was
  `webContents.send(IPC.Rules.Changed)` with no second argument, against a
  preload bridge declaring `onChanged: (cb: (rules: RuleEntry[]) => void)` and
  a `host.ts` mirror declaring it again — so the callback ran with
  `undefined`. `RulesTab` subscribes with `onChanged(setRules)` over a
  `useState<RuleEntry[] | null>`, and `null` is that component's LOADING state
  while `undefined` is not: the count line reads `rules !== null && ...
  rules.length`, which `undefined` walks straight into, so the Settings
  overlay fell to its ErrorBoundary. All three of the loader's broadcast sites
  call that one function — `save`, `delete`, and the watcher's `reload` —
  which between them are every way the tab changes anything, and `handleSave`
  does not re-fetch afterwards: this broadcast is the only thing that was ever
  going to refresh it. The payload is `list()` and not the raw map, because
  `list()` is what computes `active` per entry and what `IPC.Rules.List`
  already answers with — the initial load and the update have to be the same
  shape, and a mutant sending `Array.from(this.rules.values())` looks right
  and drops the flag every row renders. **Neither CLI path constructed one
  until 2026-09-19**, and `vellum init` scaffolds that very directory with a
  README opening "Path-scoped rules the agent picks up via the system prompt."
  Nothing picked them up — the same shape as the CLAUDE.md cascade, from the
  same command. Rules ride in the VOLATILE half, appended to the last message,
  which is why the test for them reads the messages and not the system prompt.
  Proved end to end: given a `.vellum/rules/units.md` banning miles,
  `gpt-oss:120b` through `vellum task` reasoned "however workspace has a rule:
  metric-only" and answered in kilometres with the rule's own marker.
  `.vellum/taste.md`, scaffolded by the same `init`, was never affected — it
  is read straight off disk from `workspaceRoot` and needs no dep.
- `hooks/manager.ts` — `HookManager`. Event-driven user automation over the 21 `HookEvent`s, which live in **`shared/hook-events.ts` as a VALUE since 2026-09-22** and whose union is derived from it (`typeof HOOK_EVENTS[number]`). A union cannot be iterated, so every surface that OFFERS an event kept a hand copy — and `HookEvent[]` rejects a name the union lacks while saying nothing about a name the array lost, so a 22nd event would fire from main, be honoured out of a config file, and be unofferable in the only place a user picks one. Deriving the type from the array closes it at the COMPILER: dropping `WorktreeCreate` from the list now fails `background/manager.ts` with `TS2345`, verified by running the typecheck against that mutant. `event-producers.test.ts` reads the value instead of regexing the union out of `types.ts` — a parse that answered ZERO the moment the union stopped being a literal, reporting no events rather than failing on one — and it keeps owning "is every event produced", so the new file does not ask it twice. **And a terminal could not find them at all:** `/hooks` answered `(no hooks configured)` and stopped, naming neither the file nor one event, while `vellum init` scaffolds `.vellum/rules/` with a README and `.vellum/env.yaml` with a comment per key. It now names `~/.vellum/cli/hooks.json`, shows the entry shape and lists all 21 — the argument already made for `vellum trust` and for the REPL's list commands, where the command IS the surface. Seven mutants, six killed by the suite and the seventh by the compiler. A hook runs a shell command (or http / prompt / mcp_tool) and answers `outcome: allow | block | transform | error | noop` — this line said `block|continue`, and `continue` has never been one of them. Only `block` stops anything, and that reading is app-wide on purpose: `fire()` returns the result for `block` OR `error`, and every caller tests `block` alone (`ipc/chat.ts` at both send paths, `agent.ts` at PreToolUse), so a hook that fails does not take the session with it. **`UserPromptSubmit` fired on the desktop and nowhere in `src/cli` until 2026-09-22.** Both CLI paths BUILD a real HookManager, load `~/.vellum/cli/hooks.json` and honour every other event from it — `PreToolUse`, `Stop`, `PermissionDenied`, `CwdChanged`, `InstructionsLoaded` — so a hook written to refuse a prompt was enforced in the window and silently ignored in the terminal, including through `vellum serve`, which runs the same bridge and is the network-reachable one. Found by sweeping all 21 events for a fire site and reading the asymmetry: `SessionStart`, `SessionEnd` and `UserPromptSubmit` were the three that named only `ipc/chat.ts`. `cli/bridge/prompt-gate.ts` is the shared reading, lifted because the REPL and `vellum task` are separate send paths and the one thing that must not differ between them is what a verdict MEANS; the payload is `{ text }` byte for byte, since `matches()` exact-matches a payload's values and a prompt under any other key would never match a hook written against the desktop. Proved live with a hook exiting 2: `vellum task "deploy to prod"` printed the reason, exited 1 and ran no turn. Nine mutants, nine killed. It also narrowed both hand-written `HookManagerLike` mirrors from `Promise<unknown>` to what a caller reads — the fault `bridge-shapes.test.ts` exists for, and the reason a dropped verdict would have compiled. **The sweep's other two followed the same day.** `SessionStart` and `SessionEnd` were the remaining events naming only `ipc/chat.ts`, and they carry no verdict — the gap is simply that a user's per-session automation never ran in a terminal. `cli/bridge/session-hooks.ts` fires both, and the one deliberate difference from the window is the AWAIT: `ipc/chat.ts` uses `void` and lives on, while here the lines after the end signal are `await bridge.shutdown()` and `process.exit(0)`, so a detached hook is a hook the exit kills — the lesson the shell teardown records two comments above it. A `SessionStart` left running is the same failure from the other side, a workspace the first turn reads before the hook finished preparing it; `HookManager`'s per-handler timeout bounds both waits. The PAIRING is the part that needed care and the gate that holds it: `vellum task` returns early when a `UserPromptSubmit` hook blocks, and that return sits above the `finally` that ends the session — so a start fired before the gate had no end at all. The window has the same order for the same reason (block checked, then `ensureAgent()`), so the start moved below the gate and a refused prompt begins no session. Proved live on both: a real `vellum task` run wrote `SessionStart SessionEnd`, and the same run with a blocking prompt hook wrote no marker file at all. Ten mutants, ten killed, the pairing regression among them. …→ log

### Permissions + privacy
- `permissions/permission-engine.ts` — `PermissionEngine`. `mode: ask|accept-edits|bypass-permissions|plan`. Decides whether a tool call needs approval. Org policy + workspace permission rules layer on top.
- `permissions/rules-store.ts` — `PermissionRulesStore` — per-tool allow/deny rules in TWO tiers: `userData/permissions.json` (global) and `.vellum/permissions.json` (workspace). Shape is `{rules: [{pattern, effect}]}`; a deny in EITHER tier outranks an allow in either — stated in the store's own comment ("a project file shouldn't be able to re-enable something the user blocked at the user level") and, since 2026-09-20, TESTED. **A file it could not read meant "no rules" until 2026-09-22.** `readFile` was one `try` around all of it, answering `[]` for four different things: the file is absent, the JSON has a trailing comma, the mode bits say no, `data.rules` is not an array. Only the first is "no rules" — and these rules are DENIES, so the other three silently ran the calls the user wrote a rule to stop, which is a larger hole than the one the store's comment guards: a malformed file did not re-enable one rule, it dropped the lot. `rules-load.ts` splits it three ways. ENOENT is the ordinary case and reports nothing; anything else is a `failure` the Settings tab now shows; and one unusable entry costs ONE ENTRY rather than the file, because a list of independent rules has no reading under which a typo on line nine deletes the deny on line one. An entry that does not parse is DROPPED, never kept: `effect: 'alow'` is not `'deny'`, so a matcher asking "does anything deny this" would answer no and the call would run. `PermissionRuleSet.health` carries it per tier; `source` is stamped HERE, so a file cannot claim the other tier and jump the precedence. Eleven mutants, eleven killed. …→ log
- `permissions/danger.ts` — `classifyDanger`: the seatbelt that fires EVEN in bypass-permissions mode, deliberately narrow and catastrophe-class only, because a chatty gate teaches the user to click through it. It runs over the WHOLE line rather than per segment, which is what lets it see through the wrappers the rule layer cannot: `sudo rm -rf /`, `sh -c "rm -rf x"` and `find . | xargs rm -rf` are all caught. …→ log
- `permissions/tool-approval-queue.ts` — `ToolApprovalQueue` — non-edit tool approval surface (edits go through diff queue).
- `privacy/privacy-manager.ts` — `PrivacyManager`. `localOnly` flag, redaction toggles, allowed-host list. Applies org policy.
- **`cli/bridge/cli-lsp.ts` — neither CLI path had a language server until 2026-09-22.** `ToolContext.lsp` is read by exactly two tools and both matter MORE in a terminal: `read_file` appends the file's outline when the 500-line budget cuts it, and `replace_in_file` runs `previewDiagnostics` before it proposes a diff — the errors an edit would INTRODUCE. The desktop has three other ways to surface a type error (Monaco's markers, the build watcher, the diagnostics panel) and `vellum task` has none, because it is one-shot and nothing looks afterwards. `lsp` was set in exactly one place, `main/index.ts`, and `src/cli` named `LspHost` nowhere but in a comment claiming the deps were "stripped (no LSP, no MCP, no persistence)" — two thirds of which had stopped being true. The same optional-dep asymmetry met for `fileStateTracker`, `skillLoader`, `privacy`, `sessions`, `secrets`, `hooks` and `orgPolicy`. One composition, not a subsystem: `LspHost` imports no electron and `typescript` is a real dependency of this package. `bindLsp` is the bind AND the rebind, because `LspHost.start` is the only setter for its root — `restart()` restarts onto the root the session began in — so `/workspace` stops and starts, the gap it already had for the rules, the hooks, the CLAUDE.md cascade and the project's skills. It is SERIALISED with a generation check, which the live tests could not see: a final state cannot observe a start that should never have happened nor a stop that landed in the middle of one, and a mutation sweep left all three race mutants alive until a recording host asked for the SEQUENCE. That rule moved to `main/lsp/rebind.ts` the same day and `bindLsp` delegates to `LspHost.rebind`: the desktop needs it identically, and two copies of one rule is how only one of them ever gets fixed. `stopLsp` is a bind to NOTHING rather than a bare `stop()`, so a short run — a `vellum task` whose prompt a hook refuses — cannot stop a server that has not started and then watch the queued `start` spawn an orphan behind it. Twelve mutants, twelve killed; the survivor was judged equivalent, because `createRequire` walks up and both anchors reach the same `node_modules`. `bridge-shapes.test.ts` now reads the WHOLE bridge directory rather than `agent-bridge.ts` alone — its own first line always said "every hand-written `*Like` type in the CLI bridge" — and its member parser measures the body's own indentation, since a mirror at module level put its multi-line signature's PARAMETERS where the fixed four-space rule read them as members.
- **The CLI had none of this until 2026-09-19.** `redactSecrets` DEFAULTS to
  true and `agent.ts` guards the whole redaction step behind `if
  (this.deps.privacy)` — so an absent PrivacyManager does not turn redaction
  off, it removes it. Both CLI paths sent every outbound prompt exactly as the
  model had read it, and `vellum serve` is the network-reachable one. Proved
  end to end by the model's own reasoning: asked to count the characters in a
  `.env` API key, `gpt-oss:120b` reported reading
  `API_KEY=[REDACTED:api-key]`. …→ log
- `privacy/redactor.ts` — `Redactor`. Strips API keys (`sk-…`, `sk-ant-…`), AWS keys (`AKIA…`), GitHub tokens (`ghp_…`, `glpat-…`), private keys, env-var values, emails, phone numbers.
- `privacy/egress-gate.ts` — `installEgressGate(privacyManager)`: patches `globalThis.fetch` (undici) plus node's `http`/`https` request/get, so a call to a non-allowlisted host throws `LocalOnlyError` while `localOnly` is on. This line called it an Electron `session.webRequest.onBeforeRequest` filter, which it has never been — and that wrong sentence is the shape of the bug below, since a reader believing it is Electron-specific concludes a terminal cannot have one. **Neither CLI path installed it until 2026-09-22.** Both build a real PrivacyManager, apply the org policy to it (including `forceLocalOnly`) and redact every outbound prompt with it — and then sent that prompt to `api.anthropic.com` with the setting reading ON. `PrivacyManager.shouldBlock` decides and this is the only thing that ASKS it, so an absent gate is not "local-only off", it is the promise removed; `vellum serve` is the network-reachable one. The tenth instance of the optional-dep asymmetry, after `fileStateTracker`, `skillLoader`, `privacy`, `sessions`, `secrets`, `hooks`, `orgPolicy`, `lsp` and `architectureValidator`. `cli/bridge/egress.ts` installs it on both paths and brings the MANIFEST half with it, because half a gate is worse than none: a repository commits `.vellum/env.yaml` with `allowedHosts`, `vellum init` scaffolds that file with a comment explaining the key, and nothing in `src/cli` read it — installing the gate alone would have taken a working setup and broken it. `/workspace` rebinds the allowlist, the gap that switch already had five times, and `null` CLEARS it rather than leaving the last project's hosts standing. The gate also installs ONCE now: it holds the manager in a module-level `current` that a later install re-points, so `vellum chat`'s `bridgeFactory` — which calls `createAgentBridge` again on every model switch — neither stacks a wrapper onto every HTTP call in the process nor goes on judging requests by the manager of a session the user has left. Its install had never been exercised by a test at all; only `hostFromRequestArgs` had. **And the banner blamed the provider (same day).** Every SDK catches the thrown `LocalOnlyError` and re-throws its own, so a live `vellum task` with local-only on printed `Ollama Cloud (gpt-oss:120b): Connection error.` — naming the wrong party for a request that never left the machine, and indistinguishable from the network being down. The audit row was already right, because `providerErrorShape` unwraps `cause`; `localOnlyBlock` walks that chain bounded at 5 for `formatProviderError` and `classifyProviderError` too, which is where `local-only` — the kind `AuditLLMRequest.errorKind` names in its own comment and nothing had ever written — comes from. Proved live on three runs in one scratch workspace: blocked with no allowlist, through with `allowedHosts: [ollama.com]` in the repository's own `.vellum/env.yaml`, and the refusal now reading `Blocked by local-only mode — the request to "ollama.com" never left this machine.` Seventeen mutants, seventeen killed. **And one outbound path no patch can reach (2026-09-22).** `plugins/marketplace-fetcher.ts` uses Electron's `net.request`, which runs on Chromium's network stack — not undici, not node's `http` — so none of the three things the gate installs can see it: in local-only mode the registry fetch went out, and so did every plugin TARBALL, whose URL the REMOTE REGISTRY supplies, meaning a user who had said "nothing leaves this machine" was reaching an arbitrary third-party host to install a plugin. The module's own doc claimed it patched "every outbound HTTP entry point in the main process", which is the sentence that let it through and is corrected here — it patches the ones main reaches through NODE. `assertOutboundAllowed(url)` is the same decision asked directly, exported so there is one rule and one wording, and the two call sites are the only `net.request` in `src/main`; a source sweep over the whole directory holds that, with a second case asserting at least one user exists so the sweep cannot pass by finding nothing. A malformed URL passes, the policy the fetch wrapper already takes. Six mutants, six killed — both first-sweep survivors were the TESTS: `current` is module state, so the "inert before any manager exists" case had been made non-inert by every install above it and now asks a freshly imported module; and a stub that blocked EVERY host could not tell a guard asking about the right URL from one asking about localhost, so it blocks by host.
- `privacy/llm-audit-log.ts` — `LLMAuditLog`. Records every outbound LLM request (metadata only: id, ts, provider, model, chatId, in/out tokens, **cacheReadTokens**, redactionCount, userMessageSha256 + systemSha256, durationMs, ttftMs, status, errorKind, errorShape). **And it now records the failures a user actually meets (2026-09-22).** `streamTurn` has eight exits and wrote a row on TWO of them — the end of a successful turn and the provider-error catch. The four in between are requests that WENT OUT and did not complete: `stream-loop` (the model streamed the same passage three times over, the run is killed), `stream-idle` (nothing arrived for two minutes, twice, same), `silent-retry` (the first of those two, before the re-stream) and `mid-stream-drop` (the connection died after visible output). Every one wrote nothing, so the two failures with no HTTP status, no provider message and no trace anywhere else in the system were exactly the two the log could not see — and `digestRequests` ranks models by failure RATE, so a model that stalls on every turn read as 0%. `errorShape` had been added the day before for the opposite half of the same problem (a failure that says only that something went wrong), and these never reached it. Measured over all three of this machine's logs: 4,534 rows, 82 errors, and the shapeless 80 of them all predate the field — a verified negative, recorded rather than fixed. The eight sites are one `recordAudit(failure?)` closure now, which is also how the old error branch's second bug went: it dropped the token counts and the time-to-first-token outright, so a runaway stream on Anthropic — which reports the prompt on `message-start` and never reaches a `message-stop` — burned a full prefix and told `SpendManager.computeUsage` nothing. A user's own Stop is deliberately NOT a row: the request went out, but nothing failed, and putting the Stop key in a model's failure rate is the same lie pointing the other way. The streaming-health measurement moved ABOVE the runaway check for the same reason — a stream that repeated itself still streamed. Proved live through the real log on disk, both halves: an ordinary `vellum task` run writes one `success` row unchanged, and a wrong key writes `errorKind: auth` with `errorShape: "<n> Authentication Fails, Your api key: ****<n> is invalid"`. Fourteen mutants, fourteen killed. It also cost `audit-prefix.test.ts` its own lesson: that gate asked for TWO `systemSha256,` uses, which was the number of CALL SITES and not the property, so it went red on correct code the moment they collapsed — it asks each record for the hash now. …→ log

### Spend + pulse + audit
- **Every hand-written `*Like` type in the CLI bridge is now held against its class (`bridge-shapes.test.ts`, 2026-09-19).** `agent-bridge.ts` reaches main through `await import(urlForSrc(...))` and casts each module to a LOCAL type it writes by hand, so TypeScript checks calls against that mirror and never against the class: a member that does not exist compiles, returns undefined, and a `?? null` beside it turns that into a clean-looking nothing. …→ log
- **The CLI read it by a name it does not have (2026-09-19).** `agent-bridge.ts` builds a real `SpendManager`, loads it, and points it at the audit log `~/.vellum/cli/llm-audit.jsonl` is genuinely filling — then read it with `spendManager?.getStatus() ?? null`. The class has `status()` and `dailySeries()`; there is no `getStatus`. …→ log
- `shared/audit-digest.ts` — `digestRequests`, what `/requests` prints. **Its model ranking had no sample floor until 2026-09-22.** The field's own doc states the rule — "the one you use most is the one you already trust, so the one failing is the one worth seeing" — and without a floor a model tried ONCE that failed once outranks everything. Measured over this machine's three logs: 4,946 requests, 88 failures, **56 models, 37 of them under eight calls**, and all eight rows `/requests` printed were 100% over n≤5. Most of those names do not exist (`ollama/default`, `ollama/glm-5.1`, `ollama/deepseek-v4-flash:preview`) — they are the `model <value> not found` wall from four lines higher in the same report, ranked as unreliable models. `MIN_CALLS_FOR_RATE = 8` is `MIN_CALLS_FOR_HINT`'s number and its argument, from `telemetry/tool-metrics.ts`: below it a rate is noise, and a harness that calls something unreliable on n=1 teaches its reader to ignore it. The list now reads `google/gemini-2.5-flash-lite 4/28 (14.3%)` at the top, with `gpt-oss:120b` at 9/2270 and `deepseek-flash` at 9/1311 — the two models this install runs on, previously invisible. The small-sample rows are KEPT rather than dropped, because "I tried this name once and it failed" is how a typo is spotted and this is the only place that fact appears; they sort after by call count, carry `rated: false`, and `/requests` says how many there were instead of listing them. The test that held the old behaviour is updated — its own comment had conceded the gap ("a model with a single request cannot carry a rate, so ties break on volume"), which handled the tie and not the ranking. Eight mutants, eight killed. **And its wall list held three different kinds of thing (2026-09-22).** `shapes` was `errorShape ?? errorKind ?? 'unknown'`, so one ranking mixed a masked MESSAGE a reader can act on (`<n> model <value> not found`), a CLASSIFICATION (`rate-limit`, `auth`, `bad-request`) and the absence of both. Measured on the real log, the leading item under “walls, commonest first” was **`40 unknown`** — and `errorShape` was first recorded 2026-09-21T21:26, with **zero** of this machine's 80 shapeless failures after it. So the top of a report about what is going wrong was forty rows older than the field, named as though the harness had looked and come up empty. `shapes` now holds only real shapes, `kinds` is the classification on its own axis (dropping it would have lost `21 rate-limit`, which is a real fact), and `shapeless` carries a count AND the newest timestamp — the miner's remedy, since a bare count cannot say whether it is history. `/requests` reads `4 <n> model <value> not found` at the top now, with `80 carried no shape (newest 2026-09-17)` below the kinds. `null` and never 0 for an undated set. Ten mutants, ten killed; the survivors of the first sweep were both `if (false)` around a printing block, which leaves every asserted string in place.
- `spend/spend-manager.ts` — `SpendManager`. Daily + monthly token budgets, optional USD pricing table per model, warn at 80%, block at 100%. `SpendLimitError` thrown by `assertNotBlocked()`. Reads the audit log for usage rollups; `dailySeries(days)` powers `/spark`.
- `pulse/aggregator.ts` — `PulseAggregator`. Session info, spend, git status, LSP diagnostics, audit totals (last hour), background tasks, subagents, served ON DEMAND through `IPC.Pulse.GetSnapshot` with a 1.5s cache. It used to BROADCAST as well, debounced 250ms, on every spend change, every background task change and every `LLMAuditLog.onRecord` — which fires on every outbound request. …→ log
- `telemetry/tool-metrics.ts` — `ToolMetricsStore`, per-workspace AND per-model, JSON in userData. **It kept every folder the app had ever opened, until 2026-09-22.** All three maps — `byWorkspace`, `byModel` and `faults` — are keyed on the workspace root and nothing removed one, so the file carried every throwaway with it: the eval harness makes a fresh `vlm-eval-<task>-<rand>` temp directory per task per run, and a project-less chat gets a `sessions/<uuid>` sandbox. Measured: the CLI's file at **86.9 KB across 91 workspaces of which 77 no longer existed (85%), 89 of them under a temp or session directory**; the dev build's at 99.1 KB across 68. A key whose directory is gone can never be consulted again — `hints()`, `snapshot()` and `byModelSnapshot()` all look up the CURRENT root — so `pruneVanished` drops it on LOAD, the one moment the whole file is in hand, and the pruned shape reaches disk on the next flush rather than being written by a start that touched nothing. The real file goes **86.9 KB → 12.9 KB, 91 workspaces → 14**. A directory that still exists is KEPT however idle: its counters have to survive to reach `MIN_CALLS_FOR_HINT` (8), and a project opened once a month is exactly the one this feature is for. The checker is `statSync(p, { throwIfNoEntry: false })` and NOT `existsSync`, which swallows every error and answers false — an unmounted drive would read as a deletion and take real counters with it; a check that THROWS keeps the entry, because a failed check is not evidence of absence. Nine mutants, nine killed; the three survivors of the first sweep were all the wiring rather than the rule — nothing asked whether the store called the prune at all. Every tool execution records duration, error, and **the size of the result the model actually received** (post-trim). `hints()` turns a ≥30% FAULT rate into a system-prompt line — **and names the failure that tool keeps hitting, since 2026-09-19.** The module's own doc is the argument: "a rate without a shape cannot be acted on. …→ log
- `audit/exporter.ts` — `AuditExporter` — full session export (markdown / JSON), includes every tool call + diff approval.

### Indexing + semantic search
- `index/chunker.ts` — `Chunker`. Splits source files into semantically-cohesive
  chunks for embedding: brace matching and declaration patterns for TS/JS, a
  line-window fallback for everything else. NOT tree-sitter backed — this line
  said `web-tree-sitter` and the module has never imported it.
- `index/vector-store.ts` — `VectorStore`. SQLite-backed `vec_index` table; cosine similarity search.
- `index/code-search.ts` — `buildCodeSearch(store, embedder, indexFailure?)` → what `ToolContext.semanticSearch` actually runs: rank by meaning when an embedding model answers, fall back to the store's own term search when none does or when one refuses, and say which it did. It was forty lines of object literal inside `Agent.buildToolContext`, so it had exactly one caller and no test; the HTTP tool runner allows the same tool and had no way to build it. **The third argument is WHY the index is in the state it is in (2026-09-22)**, a getter for the same reason `embedder` is one — the pipeline records the reason at boot and clears it when a pass succeeds, and a value captured here would go on blaming a key the user has since restored. Wired from `indexPipeline.getLastError()` on both surfaces that have a pipeline: `ipc/chat.ts` through `AgentDeps.indexFailure`, and `main/index.ts` into the HTTP runner's own `buildCodeSearch`. Both hand-offs are gated in `semantic-search.test.ts`, asking for `getLastError` rather than for the field name — a line reading `indexFailure: () => null` carries the field and reports nothing, and the name is the compiler's job. A mutation sweep is what found the gate was needed: six mutants died and "the desktop never wires the pipeline's reason" lived, because nothing was asking. …→ log
- `index/pipeline.ts` — `IndexingPipeline`. Walks workspace files, chunks them, batch-embeds via configured embedder, writes to vector store. Cancellation via shared `AbortController`. **`index/auto-index.ts` is the gate in front of the AUTOMATIC starts (2026-09-21).** `.vellum/settings.json` has carried `disableIndexing` since the type was written and nothing read it — the key sat in the loader's own `KNOWN_KEYS`, so it was accepted without the "unknown key" warning while the walk ran anyway. **And when a pass could not run, only a broadcast said why (2026-09-22).** `fullPass` with no embedder sets `error` and sends `IPC.Index.Error`; the panel that renders it is Settings → General, which nobody has open at boot — so the one sentence explaining an empty index went to a channel with no listener and was gone, and `getStatus` could say the state was `error` but not what the error WAS. Measured straight out of `vec_index` on this machine: the dev database held 274 chunks across two workspaces, both last written 2026-09-02 and **neither a registered project**, while `RawAccel` and `global-brain` — the two in `projects.json` — had zero, and the non-dev database had zero rows against twelve chats. `search_code` had been answering from an empty store in both projects for three weeks. `IndexStatus.lastError` carries it now, cleared at the start of every pass so a fixed problem does not linger, and `CodebaseIndexRow` seeds itself from the status instead of only subscribing. `dropOtherModels` was checked at the same time and is correctly workspace-scoped — switching projects does not wipe another's index. **And WHICH embedder could not be built, not just that there is none.** `initIndexEmbedder` catches a `createEmbedder` throw — a saved provider whose key has since gone — wrote `logger.warn` and called `setEmbedder(null)`, so the reason stopped there and every later pass reported the generic line, which CONTRADICTS what Settings shows: the user's saved choice is on screen while the index says nothing is chosen. `setEmbedder` takes the reason now and `fullPass` prefers it. The two facts need different fixes — nothing chosen means choose one, a choice that cannot be built means the key it needs is gone — and `embedderError` is kept apart from `lastError`, which every pass resets. Nine mutants, nine killed; the survivors each time were the same gap, a suite of source gates with nothing driving a real pass, and the last one was a stale reason resurfacing after a working embedder — worse than a generic line, since it blames a provider the user may have changed since. …→ log
- `index/embedders/auto.ts` — `resolveDefaultEmbedder(secrets)`. `DEFAULT_EMBEDDER` was `{provider:'openai'}` and `createEmbedder` throws without a key, so a machine that had never touched OpenAI booted with NO embedder and `search_code` answered "unavailable" on every call, forever — while costing ~197 tokens of definition on every request, being named as the way out of a failed `search_files`, being the `ALTERNATIVES` target for a flaky one, and riding in the `explore` subagent. …→ log
- `index/embedders/openai.ts` — `text-embedding-3-small/large`.
- `index/embedders/openrouter.ts` — the same `openai/text-embedding-3-small` through OpenRouter's `/api/v1/embeddings` (OpenAI schema, 1536 dims, ~0.9 s a batch, $0.02/M tokens), for the key this machine actually has. Second in `resolveDefaultEmbedder` after a direct OpenAI key; it is what makes `search_code` and auto-context semantic on a setup with no OpenAI. …→ log
- `index/embedders/ollama.ts` — local daemon OR ollama.com. The two speak different dialects and an API key is what selects: native `/api/embeddings` + `{embedding}` + no auth for a local daemon, OpenAI-compatible `/v1/embeddings` + bearer + `{data:[{embedding}]}` + batching for the cloud. Knowing only the first is why an Ollama-Cloud-only setup had no reachable embedder at all.
- The index refreshes on boot and on every workspace change, and the walk is
  incremental by content hash, so an unchanged tree costs a directory walk and
  nothing else. It does NOT follow edits within a session: there was an
  `index-watcher.ts` for that — 258 lines of chokidar plus its own second copy
  of the chunk/embed/upsert path — and nothing in the app ever constructed it.
  Deleted 2026-09-19. …→ log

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

Measured when it landed: median tool calls per task fell 2 → 0 on
`gpt-oss:120b` over 27 tasks, because the questions those calls were asking are
answered in the prompt. The gain is larger on weaker models, which is the point
— it buys a small model the orientation a large one infers.

### Verify + architecture + DNA + dependency graph
- `verify/runner.ts` — `VerificationRunner`. Staged verification — `typecheck`, `lint`, `tests`, `custom` — runs via terminal. Driven by the diff-approval overlay and the `/verify` command. The agent does NOT call it: end-of-turn auto-verify, the plan-stall nudge and self-review were all removed (2026-08-17) — they steered the model after it had finished and made it write its closing summary a second time.
- `architecture/loader.ts` — `ArchitectureLoader`. Reads `.vellum/architecture.yaml`; defines layers, naming rules, forbidden/required imports. **`rules:` is checked for its SHAPE, not for the presence of the key (2026-09-22).** `'rules' in parsed` accepted `rules: oops` and cast it straight to `ArchitectureConfig` — found the minute `vellum doctor` gained a line for it, which then read `arch  4 rule(s) from .vellum/architecture.yaml`, **the length of the string**, with `validateProposed` ready to iterate its characters. A mapping passed the same way. This module exists to keep a typo from switching every rule off in silence and those were two ways of doing exactly that; the wording now separates "no `rules:` key" from "`rules:` is not a list", because they are different mistakes to make. **And every rule is checked for whether it can be applied at all (`architecture/rule-shape.ts`, 2026-09-22).** A typo in ONE rule was a typo in all of them, measured against the real validator: `kind: forbidden_import` made `validateProposed` throw `v is not iterable`, because `evaluateRule` was an exhaustive switch over five kinds with no `default`, so the unknown kind returned `undefined`, the caller's `violations.push(...v)` threw, the loop over EVERY rule aborted, and `file-ops.ts` caught it into `[]` — the valid rule sitting on the next line included. The quieter half is a kind with no block to work from (`kind: forbidden-import` and no `forbiddenImport:`), which returns `[]` from its own evaluator and never fires; that one was written by hand within a minute of using the feature, twice, and neither time said anything. The file is refused as a WHOLE and the reason names the rule, which is stricter than dropping the bad entry and keeping the rest and deliberately so: an architecture file is a short policy document, a partially applied one is indistinguishable from a fully applied one from outside, and refusing it is only louder than what already happened. The message leads with the PROBLEM and ends with the consequence, because `shortReason` trims doctor's row at 90 characters and a preamble-first sentence spent 68 of them before saying anything. `evaluateRule` gained a `default:` as the backstop: the config comes from YAML, not from the type, and a validator reached with one it did not vet must answer rather than destroy the evaluation of the rules beside it. Twelve mutants, twelve killed; the survivor was the early return after a bad kind, which only a rule with a bad kind AND no `id:` can tell from its absence.
- `architecture/validator.ts` — `ArchitectureValidator`. Validates proposed file contents against rules; surfaces `RuleViolation[]` to diff queue.
- **`cli/bridge/cli-architecture.ts` — neither CLI path had the project's own rules until 2026-09-22.** `.vellum/architecture.yaml` rides in the repository and both write tools read `ctx.architectureValidator` before they propose a diff; an absent one is not "no rules declared" but removes the check, and the ARCHITECTURE note built from a violation is the only way the model hears that a write breaks the project's layering — the desktop also puts them in the diff overlay, and a tool result is all a terminal has. `architectureValidator` was set in exactly one place (`ipc/chat.ts`) while `src/cli` already builds every part: the workspace service, the dependency graph store and a stub window. The ninth instance of the same optional-dep asymmetry, after `fileStateTracker`, `skillLoader`, `privacy`, `sessions`, `secrets`, `hooks`, `orgPolicy` and `lsp`. Proved live on a real folder — `ARCHITECTURE: this write breaks 1 rule(s) this project declares in .vellum/architecture.yaml: Forbidden import "axios" … [domain-stays-pure]`. The graph is REQUIRED by the validator, so a host without one gets null rather than a validator that throws on its first import rule. `/workspace` rebinds it, the gap that folder switch already had four times. It also DISPOSES: `setWorkspace` opens a chokidar watch on the rules file, and the last one had nobody to close it — measured as three `EPERM: operation not permitted, watch` unhandled errors the moment a test removed the folder underneath it, which is a handle a command that exits holds open just the same. `bridge/arch-probe.ts` is doctor's half and AWAITS the read `setWorkspace` only starts, because a report that prints and exits cannot race it. Fourteen mutants, fourteen killed; six survived the first sweep and five of them were the composition having no test of its own, the gap that keeps recurring.
- `dna/scanner.ts` — `DNAScanner`. Workspace fingerprint: naming conventions (files/components/variables), tests (framework/location/pattern), style (indent). Result persisted to `.vellum/dna.json`. Injected into system prompt.
- `dependency-graph/parser.ts` — `DependencyGraphParser`. Builds import graph (TS, JS, JSON imports) via TypeScript compiler API or tree-sitter.
- `dependency-graph/store.ts` — `DependencyGraphStore`. Holds the graph; `query()` for downstream/upstream; chokidar incremental updates. **Both CLI paths have it since 2026-09-20**, for `coreFiles` (in-degree over the import graph — "start here" without a symbol map's token cost) and for the `dependents(path)` that `buildWorkingSet` asks. …→ log

### Code intelligence + edit assist
This section listed three modules and two of them have not existed for a long
time: ~~`tab/engine.ts`~~ (`TabEngine`, FIM autocompletion for Monaco) and
~~`inline-ai/engine.ts`~~ (`InlineAIEngine`, `Cmd+K` selection editing) went
with the Monaco IDE surfaces, and no directory of either name is in the tree.
Described in the present tense, they read as features to extend.
- `composer/queue.ts` — `ComposerQueue`. Multi-file change plan review (one tool call → many proposed diffs reviewed together before any applies).

### Snapshots + background + git
- `snapshots/store.ts` — `SnapshotStore`. Per-turn workspace state capture (Phase 22A). `restore(snapshotId)` rewinds the file tree. Backs `/restore` slash + Esc-Esc rewind. **One path it cannot write no longer takes the whole rewind with it (2026-09-20).** The loop already stated the rule for a blob it cannot READ — "skip just that file rather than aborting the whole rewind and losing every other file's restore" — and then left `fs.mkdir` and `fs.writeFile` bare two lines below it. **One ROW it cannot read did the same thing to the listing, until 2026-09-22.** `rowToSnapshot` did `JSON.parse(row.manifest)` unguarded and `list()` maps every row through it, so a single corrupt manifest threw out of the whole listing — which on the CLI lands in `listSnapshots`'s `catch { return [] }` and prints as no snapshots at all, and on the desktop rejects the IPC call with a parse message that names nothing. The listing is what a user reads to CHOOSE a rewind target, so it skips the unreadable row, keeps the rest and warns once with a count. `get`/`getByTurn` deliberately do the opposite and THROW, naming the id: `null` there reaches `restore`'s own `Snapshot ${id} not found`, and "it is gone" and "I cannot read it" send the reader somewhere different. The check is on the SHAPE, not the syntax — `JSON.parse` succeeds on `[]` and on `{"a.ts": 7}`, and a manifest is a path→hash map, so left as one `restore` would walk nothing and then delete every file the map does not list. Nine mutants, nine killed. …→ log
- `background/manager.ts` — `BackgroundManager`. Dispatches long-running agent tasks with optional git worktree isolation. Status broadcasts to renderer.
- `git/service.ts` — `GitService`. SimpleGit factory cached per workspace. `churnSummary(root)` is the prompt's High-churn section: sync off a 30-minute cache, answering `[]` cold and kicking ONE background refresh, so a session's first prompt goes without it and every later one has it. …→ log
- `git/status-poller.ts` — `GitStatusPoller`. 5s polling for branch + dirty/staged/ahead/behind; broadcasts `Git.StatusUpdate`.
- `git/connection.ts` — `GitConnectionService`: the one place that answers "can this machine talk to git and to GitHub, and as whom". Probes the binary + version, `user.name`/`user.email`, repo/branch/upstream/ahead/behind, remotes, and gh (installed / login / scopes / whether the credential is gh's own or our PAT). …→ log
- `git/branch-name.ts` — `branchSlug()`: the slug half of `vellum/<slug>`, cut on a WORD boundary. A raw `slice(40)` produced a real branch called `vellum/add-dna-config-file-and-test-plan-docume` on a user's machine.
- `gh/service.ts` — `GhService`. Wraps `gh` CLI for PR list/view/create/review/comment/merge/close/diff.
- `gh/github.ts` — `GithubService`: the repository side — `listRepos` (owner + collaborator + org, newest-pushed first), `clone`, `publish` (`gh repo create --source --push`). Separate from `GhService` on purpose: that one is a review surface bound to the open workspace, this one runs before a workspace exists. …→ log
- `ipc/git-connection.ts` — the `GitConnection` / `GitHub` / `McpCatalog` namespaces. **Sign-in runs `gh auth login --web` in a REAL PTY** the renderer adopts (`vlm:terminal-adopt`): the one-time code has to be visible, and the token stays in gh's keyring — we never read it. PAT is the fallback, prefix-validated, stored encrypted. …→ log

### Terminal + agent browser
- `terminal/manager.ts` — `TerminalManager`. Owns PTY sessions (xterm.js in renderer). `create`, `list`, `write`, `resize`, `dispose`, `run(command, cwd, opts)` for one-shot agent commands. `startBackground` / `backgroundTail` / `stopBackground` / `listBackground` back `execute_command`'s background mode — ordinary sessions driven through `create` + `write`, so they inherit the PTY, the rolling buffer and the URL sniffer unchanged. …→ log
- `terminal/ai-helper.ts` — NL-to-shell + error-explain helpers; backs `IPC.TerminalAI.*`. **Both halves have a door now.** `suggest` is the ask bar (`TerminalAskBar`, "what do I type?"), which writes the command onto the prompt line and never runs it. …→ log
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
  `App.tsx`) sat behind a surface that could not fire. …→ log
- `browser/rail-browser.ts` — `RailBrowserBridge`: the agent's hands on the
  browser the USER is looking at. There were two — a hidden offscreen
  ~~`AgentBrowser`~~ in its own partition, and the rail's Browser tab, a
  `<webview>` in the `preview` partition — so the model reported "the site is
  open in the harness browser" while the tab on screen showed something else,
  both statements true about different windows (user report 2026-09-13). …→ log

### Seeing agent (design loop)
- `components/hub/AgentCursor.tsx` + `stores/agent-cursor.ts` — the agent's pointer on the Browser tab. `RailBrowserListener` measures the target's rect in the GUEST viewport before a click or a type, shows a soft halo that glides there, waits `CURSOR_TRAVEL_MS`, then acts; a ring lands on a click, the halo breathes while text goes in, and it leaves after `CURSOR_LINGER_MS`. …→ log
- **`core/agent-view-guard.ts` asks about LOCAL-ONLY too, since 2026-09-22.** It is the one chokepoint `take_screenshot` and `browser` share, and it read the workspace's `allowedHosts` while never asking whether the user had said nothing may leave the machine. Both tools are Chromium — a hidden `BrowserWindow` and the rail's `<webview>` — so the egress gate's patches on `globalThis.fetch` and node's http/https see neither, the same blind spot `net.request` had. The check sits ABOVE `assertPublicHttpUrl`, which RESOLVES the hostname: a DNS query is outbound traffic too, and it hands the name to the user's resolver whether or not the page ever loads — the refusal reads the same either way, so only a mocked resolver can tell the two orders apart, which is what the test does. The design loop is untouched because its three cases return above it: a file in the workspace, a dev server this session started, and a host committed to `.vellum/env.yaml`. That ordering is load-bearing rather than incidental — `isLoopbackHost` knows `::1`, `0.0.0.0` and the whole 127/8 block while `PrivacyManager.shouldBlock` exempts only `localhost`, `127.0.0.1` and `.local`, so a gate applied to the loopback branch would refuse a server the session itself started. The guard asks `outboundBlocked`, the PREDICATE half of `assertOutboundAllowed`, because it writes its own refusal for the model (“Screenshot a file in the workspace or a dev server started from this session”) and catching the error to rewrite its message leaves a rethrow branch nothing can reach. Six mutants killed and one judged equivalent: a `file://` URL has an empty hostname, so gating it is a provable no-op. `web_search` and `web_fetch_markdown` were checked at the same time and need nothing — `guardedFetch` calls global `fetch`, which IS patched.
- `core/agent-view-guard.ts` also refuses to RENDER source: `.js`/`.css`/`.md`/`.json` inside the workspace answer with "use read_file". Chromium renders `script.js` as a wall of plain text, and a model reaching for the browser to read it spent a navigation and a screenshot on bytes `read_file` returns directly (user screenshot 2026-09-14). …→ log
- `ToolResult.images` (tools/types.ts) — image channel into the model: agent.ts packs them into the `tool_result` as canonical image blocks (`toResultBlock` helper). openai-compatible drops them (text-only tool messages).
- `take_screenshot` (one-shot URL capture) + `browser` with `action: 'screenshot'` (current interactive session state) both return `images` (≤1200px JPEG-80) + an `image` ToolDisplay (thumbnail on the tool card). Full-res PNG saved to `userData/screenshots/`. **And both say when the frame is blank, since 2026-09-22.** `blank-capture.ts` exists because a capture that is one flat colour came back as a success with the image attached under "inspect it before claiming the page looks right", while design mode's protocol asks the model to judge it — and the module was wired into `take_screenshot` alone. `browser action: 'screenshot'` is the one that captures the tab the agent has been DRIVING and had no check at all. `blankBrowserNote` is its own sentence rather than the same one: `blankCaptureNote` ends "drive it with the browser tool instead", a dead end when the browser tool took the capture, and this one has `wait_for` to offer. It quotes no wait because none was spent — `take_screenshot` opens a fresh window and re-captures while the frame is flat, and re-capturing a live tab blind would invent a settle the caller did not ask for. Still a success with the picture attached: a blank page is an answer. Found by asking whether `browser`'s 1% error rate over 102 archived calls was real — it is: **64 of those calls are `eval`**, 21 navigate, 14 click, and the 23 `eval`s returning under 120 characters are the model deliberately kicking off async work and reading a short ack, not silent failures. The `read`/`eval`-returned-nothing branch reports success and never fired once, so it was recorded rather than changed. Six mutants, six killed.
- Loopback capture: `assertPublicHttpUrl` rejects localhost UNLESS the host is in `.vellum/env.yaml allowedHosts` (user-committed → may open the gate).
- Screenshot GC (`agent.gcHistoryImages`) — only the newest image-bearing tool_result keeps its images; older ones collapse to a text stub each turn.
- `.vellum/taste.md` — user design standards, injected as "Design taste profile" (8 KB cap, read per turn in agent.ts).

### Live preview (rail Preview tab)
- `stores/preview.ts` — source list (dev server / agent-written `.html` file / manual URL), dedup by url, unseen dot, `reloadNonce`; manual URLs persist (`vlm-preview-manual` localStorage), dev/file sources are session-only. **Per conversation (`bindChat`, called from `PreviewWatcher` on `activeChatId`):** what the agent produced belongs to the chat that produced it — a `file:///…/sessions/<id>/index.html` stayed on screen in the NEXT chat, a new conversation opening onto the last one's app (2026-09-14). …→ log
- `PreviewWatcher` (headless, mounted in HubLayout) — polls `IPC.Preview.DevServers` (terminal sniffer, `terminal/dev-server-parse.ts`: https + 0.0.0.0 normalized, scheme preserved, unit-tested) + watches `useChat.toolCalls` for successful write-tool `.html` paths (`lib/preview-url.ts` toFileUrl/basename shared with the `/preview` slash). …→ log
- `PreviewPanel` — live `<webview>` in its own `preview` partition (hardened by will-attach-webview; host will-navigate does NOT apply to guests, so file:// + localhost render). …→ log
- Agent awareness: `IPC.Preview.ReportState` (renderer→main, debounced) → `getActivePreview()` → system-prompt "Live preview" section (URL + up to 5 console errors) — a text-only model can act on what's on screen.

### Remote runners + env manifest
- `ipc/remote.ts` — named `vellum serve` endpoints (URL in app-settings,
  bearer token in SecretStore under `remote-runner:<name>`). **The URL was
  validated on its SCHEME alone until 2026-09-21**, and that broke the
  module's own promise. `https://alice:s3cr3t@host/` passes `/^https?:\/\//i`,
  and `saveAppSettings` writes it verbatim into `app-settings.json` — the
  plaintext file whose header says "the token is stored in the DPAPI-backed
  SecretStore, never in app-settings JSON". …→ log
- `env-manifest/loader.ts` — `.vellum/env.yaml` {setup[], allowedHosts[], env{}}: worktree setup commands (background/manager runs them, 120s/cmd), extra egress hosts (PrivacyManager.setManifestHosts), env vars. Fail-soft empty.

### License + crash + updater
- `license/license-manager.ts` — `LicenseManager`. Token activation flow; persistent storage; status (free / pro / team).
- `core/workspace-trust.ts` — the persisted allowlist of roots the user has let run project-local code, and **it had no test of its own until 2026-09-21**. Its header states the stake: a folder's `.vellum/` can define MCP servers that spawn arbitrary commands and skills with embedded `!`-shell blocks, so auto-running those on folder-open — including remotely through a `vellum://workspace/open` deep link — is remote code execution. …→ log
- **`core/module-dir.ts` — `src/main` is built two ways and three of its modules only knew one (2026-09-22).** electron-vite emits CJS for the desktop, where `__dirname`/`__filename` are module globals; the CLI loads the same files as ESM — from source under type-stripping, and from the esbuild bundle in an install — where a bare reference is a `ReferenceError`. Measured over the **163 main modules the CLI can reach** (followed from `main-modules.ts` rather than guessed), three assumed CJS. `skills/loader.ts` had already met this and guarded it with a direct `eval`, which esbuild cannot see through and warns about on every build. `plugins/plugin-host.ts` was the LIVE one: `seedExample` computed its resources path OUTSIDE the try whose own comment says "skip silently — Non-fatal", so the error escaped the method, escaped `PluginHost.load()`, and the CLI had **never loaded a plugin**, reported as `plugin 0/0 enabled`. `lsp/tsserver.ts` was the QUIET one: its reference sat inside a try blaming "app bundle without typescript", so the TypeScript the app ships was simply never found there. `cjsDirname()`/`cjsFilename()` answer a string or null and never throw — `typeof` on an undeclared identifier is legal, so no `eval` — and `bundledResourcesDir()` follows `builtInSkillsDir`'s rule: TOLD, not guessed, from a `VELLUM_RESOURCES_DIR` the bin shim declares beside the skills one. Eleven mutants, eleven killed, and five earned their case — including the guard's own, which vitest cannot observe because it runs with `__dirname` defined, so the property the module exists for is asked in a CHILD process loading it as real ESM; and a source gate whose comment anchor `stripComments` had eaten, so it was reading the wrong `try`. **`require` is the third, and it hid longest (2026-09-22).** `__dirname` throws where nothing catches it; every bare `require(` in `src/main` sat inside a try, so the `ReferenceError` under ESM was CAUGHT and the module quietly degraded to whatever its guard promised for a missing package. `agent/tokenize.ts` is the one that cost the most: `gpt-tokenizer` was never loaded in a terminal, so every CLI token was counted at char÷4 — measured on the three shapes that matter, prose 201 real against 225 (+12%), code 380 against 200 (-47%), JSON 380 against 165 (-57%). English prose is where char÷4 comes from, which is why `vellum doctor` read the instruction cascade only ~1% low and nothing looked wrong; tool results are code and JSON and they are 61% of this harness's input, so the compactor fired at 75% of a number that can be half the truth — which is the provider refusing the request rather than a compaction. The published bundle was never affected, because esbuild's banner defines `require` through `createRequire`, which is exactly why the two disagreed and the bundle was right. `cjsRequire()` is the remedy beside its two siblings, and `appPackageAnchor()` moved here from `lsp/tsserver.ts` when it got a second caller. A sweep for the rest named five more sites and they are three different things. `agent/claudemd-loader.ts` was LIVE and user-visible: `chokidar` reached through a bare `require` with a catch that `return`s, so the CLAUDE.md watcher never started in a terminal and an edit mid-session did not reach the next turn — proved by loading the module as real ESM, editing the file and reading the cache back, `"first"` before and `"SECOND"` after. Five sibling watchers import `chokidar` statically and it is a hard dependency, so the optionality was imagined; the static import is the fix. `index/vector-store.ts` was the only UNGUARDED one — `ReferenceError: require is not defined` escaping `setWorkspace` rather than degrading, proved the same way — though no CLI path constructs a `VectorStore` today, so it is latent and the comment above it already said "Mirror workspaceIdFromPath pattern used by ChatPersistence", which imports `node:crypto` statically. `core/logger.ts` and `setup/portable-git.ts` are hygiene and are recorded as such: both call sites run only on the desktop, where `require` exists, and `portable-git.ts` already imported `electron` statically two lines above the `require('electron')`. `terminal/manager.ts` is the single EXEMPTION and the exemption is CHECKED, the rule `rebind-coverage.test.ts` states for its own: a PTY is genuinely optional there — two candidate packages, one a native module bound to Electron's ABI — the catch lands on the spawn shim, and that shim is the path a terminal drives anyway, so resolving it properly would dlopen a native module on every `vellum task` for a subsystem no CLI path constructs. What was wrong there was the warning, which read "node-pty unavailable" — a guess about the package when the truth was the module system. Ten mutants, ten killed, and the first sweep's survivor was the gate's own `createRequire|cjsRequire` skip, which the `[^.\w]` prefix had already made unreachable: two mechanisms for one property, deleted.
- `core/watch-guard.ts` — `guardWatcher(watcher, label)`. An unlistened `error` on an EventEmitter THROWS, and all **nine** chokidar watchers in main had no listener: the CLAUDE.md cascade, the diff overlay's external-change guard, the architecture config, the dependency graph, the path-scoped rules, the skills directories, `package.json`. …→ log
- `crash/teardown.ts` — what a crash-log row actually MEANS, applied by `vellum doctor` at read time because the rows are evidence. `collapseTeardown` folds a burst of process deaths into one: Electron fires an event per service it loses, so a killed process tree produced six rows in 27 ms — network, audio, two renderers, GPU, video capture, every one `exitCode: -1` — and a report ranked by count read that as the app's dominant failure when it was a taskkill. **And every class now carries the date it was last seen and where it came from (2026-09-22).** `summarizeCrashes` has computed `lastTs` per class since it was written and nothing ever showed it — a tiebreak in the sort, then dropped — so doctor printed `4× <message>` with no way to tell a crash from this morning from one in a build that has been replaced since. It cost this loop a full measure-and-verify pass: of the two rows this machine reported, `isWorkspaceTrusted is not defined` was 09-19 inside `out/main/index.js`, a build long gone whose import sits at `ipc/workspace.ts:10` today, and `live is not defined` was a dev-server module with NO `?t=` marker — which `isDevReloadTransient` keeps on purpose, since narrowing that rule is exactly what stopped it dismissing a real `SettingsLayout` bug. The classifier cannot read the source; a date lets the reader do what the classifier cannot, the remedy `mine-transcripts.mjs` already took. The SOURCE rides with it because it decides how much to care: one of those two was an unhandled rejection in MAIN and the other a React render. The block moved into `doctor-lines.ts` with it, so it has a test for the first time. Nine mutants, nine killed; the survivor was doctor's own call, which nothing was asking for. …→ log
- `crash/crash-reporter.ts` — `CrashReporter`. Main-process and renderer crash capture; appends to `userData/crashes.jsonl` (one file, one JSON object per line — not a directory). …→ log
- `updater/auto-updater.ts` — `AutoUpdaterService`. `electron-updater` bridge; near-real-time: 5-min poll + powerMonitor resume/unlock + focus (2-min throttle) + OS notification on update-downloaded. …→ log

### Protocol + setup + org + extensions
- `protocol/deep-links.ts` — `DeepLinkRouter` + `registerVellumProtocol`. Handles `vellum://workspace/...`, `vellum://chat/...`, `vellum://license/activate?token=...`.
- `setup/portable-git.ts` — Windows-only auto-installer for portable Git Bash. Fire-and-forget on first launch; agent shell upgrades from PowerShell to bash transparently when present.
- `org/policy-loader.ts` — `OrgPolicyLoader`. Reads enterprise org policy from `vellum-org-policy.json` (this line said YAML; it has always been JSON) at a SYSTEM path — `%PROGRAMDATA%\Vellum`, `/Library/Application Support/Vellum`, `/etc/vellum` — with a userData copy as the weaker fallback, because in the loader's own words "dropping a JSON file in userData defeats forced redaction". Overrides permission + privacy at runtime. **Neither CLI path loaded it until 2026-09-22**, and `orgPolicy` appeared nowhere in `src/cli` at all. Absent it does not mean "no restrictions configured" but removes them: `AgentDeps.orgPolicy` gates the tool LIST the model is shown (`allowedByPolicy`), the EXECUTE path behind it (`policyRefusal`, for a name carried from the transcript) and which MCP SERVERS survive (`allowedMcpByPolicy`) — the same optional-dep asymmetry already met for `fileStateTracker`, `skillLoader`, `privacy`, `sessions`, `secrets` and `hooks`, and the administrator setting a machine-wide file expects it to bind the machine. `cli/bridge/org-policy.ts` loads it for both paths and `vellum serve` with them. The MODEL half rides along and is NOT re-implemented there: filtering tools cannot enforce a forbidden provider the host has already picked, so `org/model-gate.ts`'s `modelRefusal` is asked before the turn — one rule, one wording, one provider-before-model ordering. A refusal ends `vellum task` with exit 1 and starts `vellum serve` read-only carrying the policy's own sentence as its reason, which is what `createServeAgent` already did for a missing key. Proved live on this machine with a real policy file: a forbidden provider refused before any turn, and with `disabledTools: ["execute_command"]` the model's own answer was "blocked by the organization's policy, so I can't execute `echo hi`" — the command never ran. Nine mutants, nine killed; three survived the first sweep because `loadOrgGate` mixed the decision with the I/O, so `buildOrgGate` is the pure half and the loader is injected, the seam `archiveSources` takes its `exists` through. **And the FORCED half the same day.** `forcePermissionMode`, `forceLocalOnly`, `forceRedactSecrets` and `disableTelemetry` are not reached by filtering tools at all: `main/index.ts` applies them by calling `PermissionEngine.applyOrgPolicy` and `PrivacyManager.applyOrgPolicy` at boot, and `src/cli` called neither, though both paths build both subsystems. `policyDocument(gate)` is the one expression — `gate.policy?.get().policy ?? null`, the same `main/index.ts` uses — named once so two hosts cannot spell it differently, and NULL is a real value there: it is how a withdrawn policy stops applying. Writing `CliOrgPolicy.get()` as a hand-picked subset is what hid this, the `*Like` fault `bridge-shapes.test.ts` exists for — typed with only the three fields the model gate reads, the appliers' fields were invisible — so it takes the loader's real `ResolvedOrgPolicy` now. The fail-closed catch written beside it the hour before was REMOVED for the same reason the rest of this delegates: the loader already decides that an unparseable file is NO policy (`load()` swallows one per location, `resolveOrgPolicy(null, null)` answers `policy: null`), so the window enforces nothing in that case and a CLI that locked every model over a bad JSON file would be a second answer and a worse failure. Proved live: with `forcePermissionMode: "plan"` the CLI — whose `PermissionEngine` defaults to `bypass-permissions`, so the write would otherwise have gone straight through — created no file and the model read that it was in plan mode. Seven more mutants, seven killed; the survivor was the GATE, which asked for `applyOrgPolicy` within 120 characters of `permissionEngine` and so matched the privacy call standing next to it, and is now anchored per receiver. **The UI says so since 2026-09-19.** Enforcement was never the gap — `PrivacyManager.get()` merges the overrides over the saved settings and `PermissionEngine.setMode()` is a no-op while a mode is locked, and the renderer reads the merged value so it never showed a wrong state. …→ log
- `extensions/vsix-loader.ts` — `VsixLoader`. Loads VSCode `.vsix` files for **themes, grammars, snippets only** — no extension host, no full VSCode compat. **Of those three, one arrives.** Themes reach Monaco through `IPC.Extensions.GetThemes` and `theme-applier`. Grammars stopped at ~~`grammar-applier.ts`~~, which said so in its own header: full TextMate tokenization needs `monaco-textmate` + `vscode-oniguruma` and neither is installed. **Deleted 2026-09-22** — 86 lines, no importer, no test, and the one real job it claimed (reading grammar contributions off a manifest so the renderer could enumerate them) is already done by `vsix-loader.ts`, which records them and says in its own comment that they are "not actively registered". Its header ended "replace this stub with a real registry integration", which is future-proofing for a package nobody has installed; the line below used to claim it "Registers TextMate grammars to Monaco", which was false twice over. …→ log
- `extensions/theme-applier.ts` — Applies VSCode theme JSON to Monaco token colors.

### API server (Phase B "vellum serve")
- `api-server/server.ts` — `ApiServer`. Localhost-only Node HTTP server on `127.0.0.1` (DNS-rebind defense rejects non-loopback Host headers). Routes:
  - GET `/v1/status`, `/v1/workspace`, `/v1/chats`, `/v1/chats/:id`, `/v1/spend`, `/v1/spend/series?days=N`, `/v1/plugins`, `/v1/recipes`, `/v1/tools`, **`/v1/events`**
  - POST `/v1/chat/send`, `/v1/recipes/:id/run`, `/v1/tools/:name` Two
    per-session bearer tokens gate everything but `GET /v1/status`: the full
    one for POST, a read-only one for GET so a dashboard can never drive the
    agent. `ApiServerStatus.tokenPath` says where they were persisted — the
    server is the only thing that knows, since it resolves against Electron's
    userData, which is the app's directory on the desktop and `~/.vellum/cli`
    under the CLI's stub, and both surfaces that tell a user how to call the
    API used to name a path of their own. …→ log
  **Two of those routes were declared and refused on the host that serves
    them (2026-09-22).** Driven live against a real `vellum serve`, every
    declared GET at once: `/v1/status`, `/v1/workspace`, `/v1/chats`,
    `/v1/spend`, `/v1/spend/series` and `/v1/tools` all 200, while
    `/v1/plugins` answered `503 plugin host not initialised` and
    `/v1/recipes` `503 recipe store not initialised` — and
    `POST /v1/recipes/:id/run` reads the same dep, so it went with them.
    `ApiServerDeps` declares `pluginHost?` and `recipeStore?`; `serve.ts`
    passed neither. Neither is a subsystem this host lacks:
    `loadPluginsHeadless()` already hands back a live `PluginHost` and is
    what `vellum doctor` counts `plugin 1/1 enabled` from, and
    `recipes/store.ts` exports a module singleton the agent bridge binds
    on every session. The pattern had been recognised once ALREADY, four
    lines above the gap, in the comment that says passing `spend: null`
    "made /v1/spend and /v1/spend/series permanent 503s on the host that
    most wants them" — spend was wired and these two were not. The store
    is bound HERE rather than relying on the bridge having done it, since
    a runner whose provider will not start still serves its read routes
    and `setWorkspace` is a setter. Proved live: **503 → 200**, the
    plugin route listing the real installed `vellum-example` and the
    recipe route answering `{"recipes":[]}` — an honest empty list rather
    than a refusal, which matters because `not initialised` reads like a
    startup race a dashboard should retry. Six mutants, six killed; the
    gate asks for the VALUE (`plugins.host`, `recipes`) and not the field
    name, because `pluginHost: () => null` carries the key and answers
    nothing — the fault `semantic-search.test.ts` records for
    `indexFailure`, and a name-only gate survived exactly that mutant.
    Checked at the same time and sound: `POST /v1/chat/send` takes
    `{ message }` — the codebase says `text` everywhere else, but
    `ipc/remote.ts`, our own client, posts `{ message: p }` — and the SSE
    stream carries a whole turn correctly, `turn-started` through two
    `turn-end`s with `final:false` to the last with `final:true`.
- `api-server/sse.ts` — **`GET /v1/events`, the turn as it happens (2026-09-19).** A remote runner could be given work and not watched: the POST answers 202 and `/remote-peek` polls `/v1/chats` for the newest assistant message, so a caller learned that a turn had ENDED and nothing about it while it ran — not which tool, not a failure, not whether it was still thinking. …→ log
- `api-server/tool-runner.ts` — `buildHttpToolRunner(workspace, git,
  chatPersistence, semanticSearch?)`. Allowlist of read-only tools exposed
  over HTTP; minimal `ToolContext` stub with
  `terminal.run`/`requestDiffApproval` throwing so even a misclassified tool
  can't shell out from the HTTP path. That guards one direction; the other
  went unchecked until 2026-09-19 — whether every tool the list NAMES can run
  against the stub. …→ log

### IPC
- `ipc/*.ts` — one file per top-level namespace. 61 files mirror the 70 namespaces in `shared/ipc-channels.ts` — the count is every non-test file in the directory, so it includes the helpers that live beside their handlers (`remote-events.ts`, `remote-url.ts`) rather than registrars alone. Each exports `registerXHandlers(deps...)`; `main/index.ts` calls them in order.
- `ipc/chat.ts` — biggest one (~2.5 K lines). Single source of truth for the chat lifecycle: `SendMessage`, `SendRichMessage`, `Abort`, `Reset`, `ChangeMode`, `ChangeModel`, `EditAndResubmit`, `Fork`, `GetAIAuthorshipForFile`, all of `IPC.ChatSessions.*` including `SendTo`, the auto-titler, memory-suggestion extraction, the @terminal / @codebase / auto-context expanders, and the `getChatDispatcher()` module-level singleton the HTTP API uses to route POST `/v1/chat/send` through the same pipeline as IPC. …→ log

### Parallel sessions (in ipc/chat.ts)
- `agent`/`compactor` module-level vars = the ACTIVE session's shortcuts; instances live in `agentSessions: Map<chatId, ParkedSession>`. Switch/Create/Reset PARK the outgoing pair (running turns keep streaming) instead of resetting; hot re-adopt uses live in-memory history + a synthetic `turn-started` + catch-up text-delta replay. …→ log
- Background TASK agents mirror their events onto `chat:agent-event` under the task's transcript chatId (manager event tap) — open transcript = live spectating; `DiffRequestPayload.sourceChatId` names the requesting chat in the approval overlay.
- Every `chat:agent-event` broadcast carries **chatId as a second IPC argument** (an envelope — NOT a field on AgentEvent, which is hand-mirrored in three places). The renderer's App coalescer routes non-active-session events to `chat-sessions` store (`runningIds` → sidebar amber dot, `liveTails` → hover preview) and never lets them touch the visible timeline.
- `/tell <id> <msg>` (+ hover MessageSquarePlus on running rows) messages a live background session: running → steering queue, idle-parked → new turn. Plain text only by design.
- **`ensureAgent()` is the one place an agent is born, and it replays the chat's persisted history at construction** (2026-09-10). `ChangeModel` drops the agent so the new key and model take effect, and `invalidateStaleAgent` drops it when a key changes; neither replayed anything, so the rebuilt agent started with an EMPTY history while the screen still showed every turn. …→ log

### Fleet (background/manager.ts) — beyond the basics
- A task's deps are `taskDeps(parent, task)`, the same rule `childDeps` states one subsystem over: the dispatcher's `fileStateTracker` and `compactor` are not inherited. A fleet task is the longest-lived agent here and the one most likely to write — its output IS a diff — and the factory never carried a tracker, so read-before-edit was an absence rather than a refusal for every task ever run. …→ log
- Tasks persist in the `background_tasks` table (upsert sweep inside `broadcastUpdate`; boot restores last 50, live-at-shutdown → honest `aborted`).
- Every dispatch creates an ARCHIVED transcript chat (`task.chatId`) and wires the task agent's persistence to it — full history reviewable from the task row (FileText action); the sidebar Archived section filters these out. Opening one shows a TranscriptBanner (messages there run in the MAIN workspace — continuation belongs to `/follow-up`).
- Follow-up (`resumeTaskId` on `BackgroundDispatchRequest`) adopts a finished task's worktree + branch; a preamble (prev brief + outcome) rides to the new agent via `followUpPreambles`.
- The composer fleet button dispatches under the composer's ACTIVE mode (design drafts spawn design tasks) and splits all-list-line drafts into one task per item (`splitTaskList`).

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
`window.api.marketplace`, `PluginManagerSection` calls `api.plugins.list()`
and renders each plugin's `loadError` itself, and `/pulse` calls
`getSnapshot()`. …→ log

**What is scoped to what, and where it is cleared.** A store that describes the BOUND FOLDER is cleared together in `useChat.setWorkspaceRoot` (git status, PR, preview's dev/file sources) and the rail editor's tabs close in `FileOpenListener`. …→ log

### Renderer lib (`lib/`)

- `host.ts` — `class Host` + `window.api` typing via hand-written `VellumCodeApi` interface (drift-prone; keep synced with `preload/index.ts`).
- `slash-commands.ts` — registry of 113 slash commands + alias-aware fuzzy filter. …→ log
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
reports candidates and each one is read before it goes. **`module-reach.test.ts`
is that sweep, standing (2026-09-22).** It found two: ~~`components/TokenMeter.tsx`~~
(110 lines), whose replacement `ContextGauge` says in its own header that
TokenMeter "was mounted nowhere" while `ContextInspectorOverlay` still cites it
as the palette to mirror; and ~~`chat/GitDiffText.tsx`~~ (60 lines), which opens by
describing itself as "shared by the git_diff/git_show tool cards" — tools the
registry lost going from 118 to 17 — and is named nowhere in `src`, not even in
prose. Both gone, with the 66 lines of `vlm-tool-diff-*` CSS only they used,
including a `.vlm-diff-note-add:hover,` left dangling by the review-notes
removal and silently joined onto `.vlm-review-notes-bar`'s rule by its comma.
The bundle did not move (2,210 kB), which is the confirmation: they were
already tree-shaken out of the shipped artifact and alive only for a reader.
Lazy imports COUNT — `OnboardingWizard` and `ConversationGraph` are reached only
through `React.lazy(() => import(...))` and the first version of this sweep
called them dead, so that is the case it is written around. `orphansIn` is pure
and exported for the reason `classify` is in `node-env-coverage`: a sweep over
a tree that is already correct cannot tell a working rule from one that answers
"reached" to everything. Seven mutants, seven killed. …→ log

### Renderer components by area

- `chat/` — the composer is `components/ChatInput.tsx` (not under `chat/`), and it carries neither the fleet dispatch button nor the undo-last-turn button this guide gave it: the user asked both removed on 2026-09-02 (`f766b49f`, "the composer keeps only what sends"), and they live where they already did — the fleet task list, and `/undo` with the turn card's Undo. …→ log
- **`chat/ExploreGroup` is CLOSED until somebody opens it, and wears an ORB while it is live (user call 2026-09-22).** Three fold rules lived there before, each a guess at the moment a reader wants the steps and each one moving the page under them: `growing` folded a run mid-work when the model typed a sentence (2026-09-14), `wasGrowing && turnStreaming` left a long turn a wall of open runs (2026-09-21), and `run.live` — the honest version of that — still opened a dozen stretches on a design loop and shut each one the instant its last call landed. `openOverride === true` is the whole rule now: nothing auto-opens while the work flows past and nothing auto-folds, including a run that FAILED, whose head already counts the failures into its sentence. `chat/RunOrb.tsx` is the mark, the `thinking-orbs` package (MIT, 55 KB unpacked, zero runtime deps, peer react≥18) the user asked for by name — a canvas the package tunes separately at 20px and 64px, so the inline preset is its own design rather than 64 scaled down. **It shipped INVISIBLE and both causes are worth keeping (user screenshot 2026-09-22).** `theme="auto"` resolves a `data-theme="dark|light"` attribute or a `dark`/`light` class on an ancestor and otherwise falls back to the OS `prefers-color-scheme` — and `appearance.ts` DELETES `data-theme` for this app's dark theme, which is the bare `:root`, and writes `hc` for the high-contrast one, neither of which that resolver knows. So on a machine whose OS is light the orb painted dark ink onto `#101010`, and `hc` reached the same place from the other side on `#000000`. `orbThemeFor` is the one source of truth now — what the user picked here, watched with a MutationObserver — and `light` is the only light theme this app has. The second cause was the LIVENESS: keyed on `run.live` alone the mark is present only while a call is actually executing, and between two steps the model is thinking or typing with nothing pending, which is most of a turn and is the state the orb is FOR — the same fact `run.live` got wrong for the FOLD on 2026-09-10. It is `growing || run.live`. And a third possibility neither of those would have caught: that the package draws nothing at all under our props. jsdom has no canvas, so `getContext` throws and the orb bails silently, which is exactly how a component that renders an empty box passes every test above it — `run-orb-paint.test.tsx` mounts a RECORDING 2D context and a BOUNDED rAF pump (the engine re-requests a frame from inside its own callback, so an unconditional mock recurses until the stack goes) and counts what the engine asks the canvas to do, for each of the six states our ten run classes reach. **That gate was blind in both directions and is not any more (user report 2026-09-22, "orbun animasyonu oynamiyor").** The engine draws ONE static frame unconditionally before it decides whether to animate, and under reduced motion it draws one and returns — so `calls.length > 0`, every assertion the file had, is satisfied by a completely frozen orb, which is the reported symptom exactly. And the path it took was one no browser takes: the loop starts from an internal `start()` reached from the engine's own IntersectionObserver callback, or — ONLY when `IntersectionObserver` is undefined — directly at the end of the effect, and jsdom has no IntersectionObserver. The file now installs a browser-shaped one (an initial `isIntersecting: true` delivered in a microtask) and counts FRAMES, `clearRect` by `clearRect`, asserting exactly one draw per requested frame plus the static one; the reduced-motion case is held beside it, because a gate that cannot see the frozen state cannot vouch for the moving one. Five mutants, five killed. The report itself was a verified negative and nothing was changed for it: measured through a hidden Electron window (`show: false`, no focus taken), this renderer reports `prefers-reduced-motion: false`; measured in real Chromium with this component bundled, the orb draws 44 frames in 700 ms at 20px, and its ink moves by ~180/255 of luminance per 120 ms once composited over the chat surface at the span's own 0.85 opacity. It animates, and visibly. What was missing was any way for a test to notice if it stopped. It shows WHAT IS HAPPENING NOW: `orbStateFor` picks the animation from the class of the call IN FLIGHT, falling back to the last call, so a stretch that reads and then writes changes shape as it goes. It renders ONLY while the turn or the run is live — a settled run's sentence already says what happened, and a frozen canvas on every finished stretch would put a permanent mark on every row — and `prefers-reduced-motion` PAUSES it rather than removing it, since the reader still needs to know which run is the live one and the package leaves that call to its host. Decorative (`aria-hidden`): the sentence beside it is the accessible text. Measured: renderer bundle 2,203 → 2,210 kB against a 2,350 kB budget. The three read-shaped classes share one gesture and `create`/`edit` share another, because at a glance they are one thing; an unmapped tool (MCP, plugin, skill) answers `working` rather than blanking, or a live run would read as settled.
- `hub/` — `HubLayout` (sidebar + center + `HubRightRail`), `HubTopBar` (38px on the sidebar surface: `BrandMark` + wordmark + MenuBar, crumbs `repo › chat` with a pulsing dot while busy; the MenuBar drives eight items by SYNTHESISING a keystroke on `window`, so `menu-keystrokes.test.ts` holds the two sides together — `e.key` is case-sensitive), `HubSidebar` (New chat / Search, Repositories / Tasks / Chats / Archived, license tier in the account row), `HubCenter` (welcome: `ProjectPicker` when no repo is bound, else ContextBar + composer + `SuggestedTasks`; conversation: `TranscriptBanner` + `CommitAction` + composer), `HubRightRail` (40px icon strip ↔ resizable panel 280–720 `vlm-rail-width`; `RailTab` is `git` | `preview` | `terminal` | `editor` | `artifacts` — the Browser tab's id is `preview`, and `editor` exists ONLY while a file is open, because a permanent Editor tab invited the window to be an editor; `RETIRED_TABS` carries a persisted `files` or `browser` across), `ChangesPanel`, `RailTerminalPane`, `ProjectsSection`, `ChatRowList`, `TasksSection`, `TaskDiffOverlay`, `TaskLogOverlay`. …→ log
- `chat/ContextBar` — branch ▾ (git:branches IPC + checkout w/ dirty-tree guard) / Local ▾ (remote runners → /remote prefill). The workspace pill went 2026-09-02 (user call: no third place to switch folders — the sidebar's Repositories is where a project is chosen); with no root the bar renders nothing and `hub/ProjectPicker` is the welcome: one frame listing projects that have a root (name + parent folder, hover = left edge) and an "Open a folder…" row that shares `lib/add-project.ts` with the sidebar's "+". …→ log
- ~~`editor/`~~ — REMOVED in the Codex transformation (no Monaco IDE surfaces). Reading code happens in the rail editor (`RailEditorPane` + `useEditorTabs`, Monaco, editable) and the rail's Files tab. `peekFile()` from anywhere — tool cards, diagnostics rows, search hits — dispatches `vlm:peek-file`; `FileOpenListener` turns it into a rail tab and switches the rail to it. …→ log
- `overlays/` — `QuickFileOverlay` (Ctrl+P), `WorkspaceSwitcherOverlay` (Ctrl+Shift+W), `ShortcutOverlay` (Ctrl+/), `ConversationSearchOverlay`, `SettingsOverlay`, `RecipePaletteOverlay`, `CommandPaletteOverlay` (Ctrl+Shift+P), `ConversationGraph` (Ctrl+Shift+G — Time Machine), `SpendBlockedModal`, `ShareOverlay`, `OutlineOverlay`, `McpConnectionsOverlay` (`/mcp` → `vlm:open-mcp`:every  server's live state, its tools, reconnect and a PERSISTED on/off — it replaced the composer's `0/1 MCP` pill, which spent a permanent line of chrome on a number, could only open settings, and assumed `disconnected` until a broadcast happened to land), `GitHubRepoOverlay` (clone from GitHub / publish this folder — `vlm:clone-repo`, `vlm:publish-repo`), more
- `diff/` — `DiffPreviewOverlay` (Monaco diff editor, external-change guard, Apply/Edit/Reject)
- `permissions/` — `ToolApprovalOverlay` (non-edit tool approval queue)
- `settings/` — SIXTEEN tabs in three groups, and `Settings.tsx`'s `ALL_SECTION_IDS` is the list. General: `account`, `general`, `appearance`, `privacy`, `permission-rules`, `spend-limits`. AI: `providers`, `memory`, `rules`, `agents`, `skills`, `recipes`. Integrations: `plugins`, `git`, `mcp`, `hooks`. …→ log
- `terminal/` — xterm.js pane wired to `TerminalManager`
- `timetravel/` — `ConversationGraph`: a SESSION switcher, despite the name.
  It lists every chat for the workspace as a vertical timeline with fork
  parents and switches to the one you click. It restores nothing — verified
  2026-09-17, the component holds no snapshot call at all. Rewinding the tree
  lives in four other places: double-Esc and `/undo` and the turn card's Undo
  (all three through `undoOnce`, which captures a redo target first),
  `/restore <id-prefix>`, and the Rewind on a user bubble (`Chat.RewindTo` —
  files AND transcript).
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
- Color tokens in `globals.css` (dark, NEUTRAL two-level — user swatches, Claude Code's register; the brown cast tried on 2026-09-02 was withdrawn by user call). …→ log
- Helper classes: `vlm-mono-caps` (Geist Mono 10.5px caps + tracking 0.18em + muted), `vlm-h1` / `vlm-h2`, `vlm-rise` keyframe (8px slide-up + fade in 320ms), `vlm-toast-success/error/info`, `vlm-quickfile-*`, `vlm-shortcut-overlay-*`.
  That line used to name two more that have never been in `globals.css`: a third heading
  helper beside the other two, and a status-bar cost pill whose feature — a per-turn token
  count — was never built either, which is why `agent.ts` emits `token-usage` and nothing
  in the renderer reads it. That event is NOT dead: `vellum task --json` streams
  AgentEvents as NDJSON, so a script outside this repo is its consumer.
  `docs-accuracy.test.ts` holds the line against the stylesheet now, scoped to that one
  line because `vlm-rail-width` is named elsewhere and is a localStorage key, not a class.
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
  - **`getByTurn` takes the NEWEST row for its key (2026-09-20).** (chat,
    index, kind) is not unique, so `LIMIT 1` with no ORDER BY asked SQLite to
    choose and it chose the first row it reached — the oldest. A checkpoint’s
    index is a POSITION in the timeline, and the timeline is truncated by
    `Chat.RewindTo`, `EditAndResubmit` and `/undo`: rewind to message 1, send
    another, and that message is at position 1 again under a SECOND checkpoint
    row, since `capture` inserts under a fresh uuid. …→ log
  - **Eviction and listing go by AGE, because `turn_index` is two scales
    (2026-09-20).** A `turn` row carries the agent history’s length, a
    `checkpoint` carries the count of authored user messages — the store’s own
    `SnapshotKind` doc says "the two index spaces are different and must never
    be mixed", and both `enforceLimit` and `list` mixed them by ordering on
    that index. …→ log
  - **`size` is the manifest’s own bytes, not the disk a capture added
    (2026-09-20).** Blobs are content-addressed, so `capture` writes one only
    when that content is not already there — and the byte count sat inside
    that write branch. The FIRST capture of a tree reported its size and every
    capture after it reported almost nothing; an unchanged tree reported
    exactly 0. Measured through the real store on this repository: 1,392
    files, **11.4 MB cold and 0 bytes warm**. …→ log
  - `snapshots(id, chat_id, turn_index, ts, manifest, size, kind)` — `manifest`, not
    `files`; `size` and `kind` are real columns
  - `ui_meta(chat_id, scope, key, payload)` — ONE scope, `tool`; see the replay
    metadata note under **Notifications + evidence**
  - `tool_outcomes(chat_id, tool_use_id, kind)` — whose error a call answered with
    (`fault` / `exit` / `refusal`), written only for errored calls. Its own table and
    not a field on the `tool_result` block, which is canonical provider history and is
    resent verbatim, nor a `ui_meta` scope, which is for the renderer. Its reader is
    the archive miner. **It had never once recorded a `refusal` (2026-09-22)**, which
    is the one kind nothing else can infer: the write sits at the BOTTOM of
    `executeTool` and every refusal returns above it. Measured on this machine's
    archive — 621 tool calls, 46 errored, and `tool_outcomes` holding **six rows,
    every one `exit`**. Time-bounded against the earliest recorded outcome: ten
    errored calls, six recorded, and the four missing were three skill-gate refusals
    and one duplicate-call guard — gates working exactly as written, reported by the
    miner as "kind not recorded". The write moved into `Agent.settleRefusal`, the
    chokepoint, and the kind is now a REQUIRED argument at every site: it was
    optional "for the callers that have not been looked at", and an omitted kind
    reads as `fault` everywhere downstream, so six gates were counted against
    `toolFaultRate` by default. The split is per-site and follows the rule already
    written here — the skill gate, the closing pass, the org policy, the mode gate,
    both stuck tiers and all five permission refusals are `refusal`; `__invalidJson`
    and a truncated argument stay `fault`, because nothing declined a call it could
    have attempted, there was no call to attempt
  - `vec_index(chunk_id, workspace_id, path, start_line, end_line, kind, name,
    content, language, embedding, model_id, updated, content_hash)` — the indexing
    pipeline. There has never been a `vector_chunks` table; the name cost a
    session a turn on 2026-09-18, which is why `docs-accuracy.test.ts` exists
- **JSON files** in `userData/`: `app-settings.json`, `spend-limits.json`, `plugins-state.json`, `hooks.json`, `permissions.json` (global), `marketplace-cache.json`, `crashes.jsonl`, `llm-audit.jsonl`, `projects.json`, `bootstrap-error.log`
- **JSON in workspace**: `.vellum/settings.json` (workspace-scoped overrides — `defaultModel` / `defaultProvider` / `defaultMode` / `disableIndexing` / `env`, and `KNOWN_KEYS` is the whole list — it used to hold ten, and the six nothing read were removed 2026-09-21 rather than built, each duplicating something that already exists). …→ log
- **Logs**: `userData/logs/main.log` (rolling 5 MB × 5 archives) via electron-log
- **Plugins**: `userData/plugins/<id>/vellum-plugin.json` + `skills/`, `tools.json`, `commands.json`, `themes/`, `scripts/*.mjs`

## Important conventions

### Agent loop discipline
**Compaction is a property of the AGENT, not of the desktop app, and it is reached through optional chaining** — `deps.compactor?.maybePrunePass?.()` and `deps.compactor?.shouldAutoCompact()`, twice an iteration — so an absent compactor is silence, not an error: no tier-1 prune of stale tool bodies, no auto-compact, and a long run fills the window until the provider refuses it. …→ log

- No iteration cap per `sendMessage` (the 50-step ceiling went 2026-09-06 — it stopped a Todo app one verification short, and a task is as many steps as it takes). Wall-clock budget 60 minutes (hung-tool defence), stuck-detector, spend limits.
- Streaming events are coalesced into a `requestAnimationFrame` flush in App.tsx so fast providers (50–200 chunks/s) don't melt the renderer.
- Auto-compact fires between iterations when context ≥ 75% full.
- Stuck-detector: 3 identical-input tool failures in a row → abort with `'tool-stuck'` error.
  Its only input is `recentResults`, and **five refusals never reached it (2026-09-22)**
  — the PreToolUse hook block, the policy `ask` with nobody to ask, the hook's
  PermissionRequest deny, the user's own deny, and the queue's error each emitted
  `tool-execute-end` inline and returned, while `refuseCall`'s own doc said "Every
  refusal now lands here". It bit hardest exactly where it fired: a permission
  decision is DETERMINISTIC, so a deny rule denies the same call every time and a
  model re-sending it cannot make progress by definition — the one repetition
  guaranteed to run to the sixty-minute wall clock was the one the brake could not
  see. All five go through `settleRefusal` now, which is `refuseCall` minus the
  `tool-execute-start`: they reject BELOW `executeTool`'s own start, so announcing a
  second would give one call two rows.

### Read-before-edit invariant
Both write tools (`write_to_file`, `replace_in_file`) call `ctx.fileStateTracker.hasBeenRead(path)`; if the file wasn't read first, returns `isError: true` with a refusal message. This stops the model from guessing at file contents.

**`ToolContext.fileStateTracker` is OPTIONAL, and the gate reads
`ctx.fileStateTracker && !hasBeenRead(…)` — so an absent tracker does not fail
loudly, it makes the whole invariant a no-op.** Neither CLI path built one
until 2026-09-19: not `bridge/agent-bridge.ts` (the interactive REPL) and not
`sub-commands/task.ts`, whose `agentDeps` was nine keys with no tracker among
them. …→ log

**And what the model has seen is SPANS, not one window (2026-09-20).** A new
window REPLACED the last one, so the refusal's own way out could not work:
measured on a 900-line file, read 1-500 → "400 line(s) you have not read,
start_line: 501"; do exactly that and the same write is refused again, now
claiming 500 unread and pointing at 901, one line past the end. …→ log

**The order of the two overwrite gates is load-bearing, and one refusal
contradicted itself (2026-09-20).** The partial-read gate sat ABOVE the
changed-on-disk gate, so when both applied the model was told about a file
that is gone: read 1-200 of a 500-line file, let somebody else replace it with
40 lines, and the refusal claimed `lines 1-200 of 500`, `300 line(s) you have
not read` — it had read none of the current bytes — and advised `start_line:
201`, which against a 40-line file answers `past the end`. …→ log

### Path traversal hardening
`workspace.resolvePath()` normalises + checks the canonical resolved path stays inside `currentRoot` (with separator boundary so `/work` and `/workspace-extra` don't both pass). **Every file tool funnels through this** — closes the traversal vector at the chokepoint.

**The refusal list was half dead on every machine (2026-09-21).**
`systemPrefixes()` branched on `process.platform` INSIDE itself, so the four
Windows entries — Windows, Program Files, Program Files (x86), ProgramData —
never ran on the Linux boxes CI uses, and the POSIX ten never run on a
developer's Windows machine. The test above it hides that behind a ternary
that checks `/etc/hosts` instead. …→ log

### Permission engine layers
1. Mode-level default (`ask` / `accept-edits` / `bypass-permissions` / `plan`)
2. Workspace permission rules (`.vellum/permissions.json`)
3. Per-tool global rules
4. Org policy (forces certain fields)

A shell call is judged on EVERY command in the line — deny if any is denied, allow only when all are — and `shellRuleArgs` is what turns the line into that list. It read the command as `tokens[0]`, so two ordinary shapes hid one (2026-09-20): `FOO=1 rm -rf x` keyed as `FOO=1:rm`, and `{ rm -rf x; }` as `{:rm`, where a deny on `rm` matches neither. …→ log

Decision flows through `PermissionEngine.decide(tool, input)` → result drives diff queue vs tool approval queue vs immediate execute.

### TS config
`strict: true` + `noUncheckedIndexedAccess: true` but **not** `noUnusedLocals`/`noUnusedParameters` — unused-import cleanup is an ESLint warning, not a TS error.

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
someone forgets at the 283rd is the same bug again. A rejection matching `No
handler registered for` retries every `RETRY_STEP_MS` (50 ms) while the
renderer is younger than `BOOT_GRACE_MS` (10 s); everything else rethrows
immediately, and after the grace window so does this, because a channel with
no handler AT ALL is a real defect — `KNOWN_DOORLESS` exists for them — and it
must keep failing fast. …→ log

### Renderer ↔ preload type drift gotcha
`preload/index.ts` exports `type VellumCodeApi = typeof api`, but **the renderer doesn't use it**. Instead, the renderer types `window.api` against a **hand-written** `interface VellumCodeApi` in `renderer/src/lib/host.ts` (with `declare global { interface Window { api: VellumCodeApi } }`). The two can drift silently — if you add a new method to the preload bridge and forget to mirror it in `host.ts`, type-check passes but the call breaks at runtime.

### Shell on Windows
Dev shell is PowerShell. Bash tool uses `/usr/bin/bash` from Git Bash; many of its `/tmp/...` paths resolve differently than the Windows `node` binary expects. **Prefer project-relative temp paths** when piping bash output into node.

### Every workspace-scoped subsystem follows the folder

`workspace.setRoot` is overridden in `main/index.ts`: it rebinds ten
subsystems inline and then calls `onWorkspaceChanged(absolutePath)`, a chain
of EIGHT hand-written decorators each capturing the previous one. **Nothing
held either half together until 2026-09-22**, and the language server was the
one line on that list that did not take the new path — `lsp.restart()` comes
back on the root it was ALREADY on. `workspace/rebind-coverage.test.ts` is the
gate, and it asks two things because they break differently: COVERAGE, that
every exported class in `src/main` with a workspace binder has its instance
named in the override or in a chain link (13 classes today, resolved through a
`new` with `const`/`let`, a deferred assignment to a hoisted `let`, and an
imported module singleton — `GitStatusPoller`, `RecipeStore` and
`ServerRegistry` each arrive by a different one of those); and CHAIN, that
every link calls the predecessor it captured, since forgetting that in ONE
stops the rebinding of everything registered before it. Both passed when it
was written, which is when to lock them. `rebind` counts as a binder name
beside `setWorkspace`/`setWorkspaceRoot`/`loadWorkspace`: a sweep without it
left out `LspHost`, the very subsystem the file was written for, and the
mutation sweep's one survivor was today's bug put back. `ServerRegistry` is
the single exemption and the exemption is CHECKED — it claims `LspHost.start`
binds it, and the test reads that file for the call. Eleven mutants, eleven
killed.

### The gates that read source, and the stripper under them

Eight test files answer questions a unit test cannot reach by searching SOURCE TEXT — which deps an Agent is handed (`cli-agent-deps.test.ts`), whether a shutdown hands its shells back (`shutdown-orphan.test.ts`), whether a mode is offered (`cli-modes.test.ts`), whether a channel has a door AND whether anybody walks through it (`ipc-wiring.test.ts`, four `describe`s: the four-edit rule, the preload↔host mirror, renderer subscriptions, and `KNOWN_DOORLESS` — every bridged method needs a caller on screen, and each exemption carries its reason and the date it was checked), whether a wait is bounded (`mcp-start.test.ts`), and whether a tool names a tool that no longer exists (`retired-names.test.ts`, 2026-09-20 — `web_fetch_markdown`'s only recovery for a JavaScript-rendered page named `browser_navigate` and `browser_screenshot` for months after both were consolidated away, surviving the removal, the guide being corrected for the same two names, and every test run in between, because nothing compared prose against the registry). …→ log

All five did it with the same two regexes, and that pair is wrong in the direction that HIDES bugs. A `/*` inside a line comment or a string opens a block comment nobody wrote and everything to the next `*/` disappears. Measured: `agent-bridge.ts` has a line comment naming `.vellum/recipes/*.json`, and that one `/*` swallowed **4,852 characters** including the whole `AgentDeps` literal — so a gate asking whether the REPL passes `claudemd` was reading a file in which it does not appear. …→ log

`shared/strip-comments.ts` is the one scanner now, and each of its rules is a failure that was measured. It works LINE BY LINE because a `'` or `"` string cannot span a newline in JavaScript — a whole-file scanner carried quote state across lines and one mis-paired quote read thousands of characters as a string.

### Test environments
- `vitest.config.ts` — node env, picks `src/main/**` + `src/shared/**`
- `vitest.web.config.ts` — jsdom env, picks `src/renderer/**`
- Running renderer tests under the default config fails (no `localStorage`)
- **jsdom is built per FILE, and 66 of the 108 renderer tests never used it
  (2026-09-22).** The cost does not appear in the number a reader looks at:
  `npm run test:web` reported `tests 12.28s` inside a **17.96s** wall, with
  `environment 96.30s` summed across workers — the environment construction was
  serialising them. Those 66 assert on pure functions; `// @vitest-environment
  node` as their first line took the wall to **6.7s**, a 62% cut, with every
  test still passing. `node-env-coverage.test.ts` keeps it: the saving rots
  silently, since a new pure file defaults to jsdom and nobody notices, which
  is how it reached 66. The rule is ONE-DIRECTIONAL on purpose — a file that
  looks pure and is not fails loudly with `document is not defined`, and one
  that looks DOM-touching and is not merely stays slower, so only the silent
  mistake is gated. It reads COMMENTS STRIPPED, which found three more files
  whose only `document` was in a sentence about something else, and it asks
  `needsJsdom` and `classify` with input of their own: a sweep over a tree that
  is already correct cannot tell an arm that works from one that answers
  `false`, and both arms survived a tree-only version.
- **`src/renderer/src/test-setup.ts` fills the two jsdom gaps this app mounts
  anyway**, and `jsdom-gaps.test.ts` is what keeps them filled. `matchMedia` is
  read by framer-motion's `useReducedMotion` deep inside a render; `getContext`
  by `thinking-orbs` from a mount effect — and jsdom THROWS there rather than
  answering null, so the component cannot guard against it. Seventeen
  `Not implemented: HTMLCanvasElement.prototype.getContext` stacks printed on a
  run where all 877 tests passed (2026-09-22), across `activity-group.test.tsx`
  and `run-render.bench.test.tsx`. A run that prints errors and passes teaches
  its reader to skip errors. The stub is a NO-OP on purpose: whether the orb
  paints is asked in `run-orb-paint.test.tsx`, which installs a recording
  context of its own and counts frames. Neither stub is asserted by the
  components that need them, which is why one going missing would be silent.
- Both configs pin `testTimeout` / `hookTimeout` / `teardownTimeout`. Vitest
  has no setting that bounds a WHOLE run, so `scripts/run-tests.mjs` adds one
  (`VLM_TEST_TIMEOUT_MS`, default 10 min) plus a survivor sweep: it samples
  the process tree while the run is alive and, after it exits, kills and
  reports anything still standing — including orphans whose intermediate
  parent is gone, which a live parent-chain walk cannot find. …→ log
- **And the half of it a user FOLLOWS (2026-09-20).** The prose describes the
  product; the workspace table and the numbers are instructions, and getting
  those wrong wastes an afternoon rather than misleading. …→ log
- **And so is `AGENTS.md`, which is read into the prompt beside this file
  (2026-09-20).** It says as much itself — "Every line here is paid for on
  every turn" — so a stale line there is not a browsing inconvenience but a
  wrong fact handed to the model on every request, and it had rotted in the
  one place a session would act on at once: **"The line is `0.4.x`: the next
  release is `0.4.1`, then `0.4.2`"** against a `package.json` reading 0.4.3. …→ log
- **The README is held to the code too (2026-09-20).** This guide is checked
  because it is read into the system prompt every turn; the README has the
  same problem facing outward — it is the repository’s landing page AND it
  ships inside the npm package, so it is what a user reads before they have
  any way to check it. …→ log
- **The installer called the product an IDE (2026-09-20).** `brand.ts` exists
  because the domain was a literal in three files and all three were wrong at
  once; `electron-builder.yml` is the fourth place, and it had drifted the
  same way — not the name, the CLAIM. …→ log
- **The publish contract is a test now, not a comment (2026-09-20).** The npm
  package IS the CLI, and `package.json` says so in a `//files` comment
  carrying its own evidence: without the `files` list npm falls back to
  `.gitignore` and ships **815 files / 6.6 MB**, including
  `.claude/settings.local.json`, the internal docs and the landing page. A
  rule in prose, checked by nobody. Measured with `npm pack --dry-run` today:
  **38 files, 1.1 MB packed / 5.3 MB unpacked**, no dotfiles — 5.0 MB of it
  `dist/cli/index.mjs`, which esbuild bundles whole but for its externals.
  **That bundle was 8.2 MB until 2026-09-22 and 37% of it was one package.** Its size
  was printed to stderr and enforced by nothing — the renderer has `check:bundle` and
  the CLI had no budget — while the metafile named `gpt-tokenizer` at 2,944 KB.
  `agent/tokenize.ts` reaches it through a guarded `require`, so esbuild inlined the
  whole package, and npm installs it beside the bundle regardless: it shipped TWICE.
  Marking it `external` is the reasoning `better-sqlite3` and `jsdom` already carry in
  that list, and the banner's `createRequire` resolves the installed copy — proved
  against the built file, which tokenises this repository's CLAUDE.md to the same 51,580
  either way. `BUDGET_KB = 5500` locks it in, on the 10% headroom rule
  `check-bundle-size.mjs` states. Nine mutants, nine killed. **And the measurement turned
  up a second defect, recorded and not yet fixed:** from a CHECKOUT, `vellum doctor`
  reports the instruction cascade at ~53,123 tokens where the bundle says ~53,676 — and
  the bundle is right (CLAUDE.md 51,580 + AGENTS.md 2,105 = 53,685). Both entry points of
  `gpt-tokenizer` agree on the same text, so the package is not the difference:
  `tokenize.ts` calls a bare `require`, which is undefined when the CLI loads it as ESM
  under type-stripping, and the guard silently degrades to char÷4 — the `__dirname`
  fault `core/module-dir.ts` exists for, one module over. **And the
  contract read the `files` LIST and never the tarball, until 2026-09-22.**
  `resources/skills` is one entry and npm ships the tree under it whatever has landed
  there: two compiled-Python files were in the box (`__pycache__/core.cpython-311.pyc`,
  `direction.cpython-311.pyc`, 33.6 kB), written by CPython beside the design skill's
  scripts the first time it imported one, tagged with the interpreter that made them,
  and absent from `.gitignore` — so they sat untracked in the tree and shipped to every
  user. `publish-contract.test.ts` runs `npm pack --dry-run --json` now, because the
  `files` list is a pattern and the tarball is a fact; `.gitignore` and ONE negated `files` entry keep them out — a second, `!**/*.pyc`, was written beside it and removed the same hour: it covered every file the directory entry did, so neither could be observed failing and the redundancy was the whole reason. The pack runs ONCE in a `beforeAll` with a 120 s ceiling; called per case it ran three times and hit the 15 s per-test timeout on a full parallel run while passing in isolation. …→ log
- **A skip nobody can see is a gate nobody knows is off (2026-09-20).**
  `describeIfSqlite` skips a suite when `better-sqlite3` cannot load on the
  running Node — right on a developer machine, where the alternative is an
  opaque module-version error. `test-sqlite.ts` used to say the rest in PROSE:
  "CI runs the Node whose ABI matches Electron’s, so the skip never fires
  there", an assertion about another file’s YAML checked by nobody. …→ log
- A test that spawns anything (PTY, shell, server) closes it in `afterEach` /
  `afterAll`. `npm run test:guardrail` is the proof the sweep still works.
- **One test's CPU starves every worker beside it (2026-09-21).**
  `i18n.test.ts`'s dead-key gate asked `haystack.includes("'" + k + "'")` for
  1,296 keys across three quote styles against 7.1 MB of joined source:
  **2,108 ms of pure CPU**, against 49 ms for the 990 file reads that built
  the haystack. On its own it passed in 3.3 s; in a full parallel run it
  reached the 25 s wall and failed about one run in six. …→ log
- **A settle window is a CEILING, and one sized like a duration breaks under
  a heavier suite (2026-09-22).** `TerminalManager.startBackground` used to
  sleep its whole window and read `running` once at the end; it settles on an
  EVENT now — the process exits, a dev-server URL appears, or the window
  closes — so a generous ceiling costs nothing when the event lands early.
  Two `dev-server liveness` tests still passed `2500`, a leftover from the
  sleep era and already widened once for the same reason. The day four suites
  that spawn a real tsserver landed, both began failing EVERY full run while
  the file passed 27/27 in isolation: measured under that load they reached
  3,180 ms and 2,673 ms against a 2,500 ms window. Neither assertion is about
  timing — one is that a stopped session stops being advertised, the other
  that a process which exited on its own does — so the window is sized for a
  loaded machine and the per-test timeout stays the bound. The lesson is the
  one above it with the CPU the other way round: a test that spawns is a cost
  every worker beside it pays.
- **A comment must not send a reader to a test that does not exist
  (2026-09-21).** This codebase explains itself by NAMING the gate that holds
  a rule — "`eol.test.ts` locks both" — so the name IS the documentation, and
  a wrong one costs a reader the search before they conclude the guarantee was
  never written. `agent-bridge.ts` named a spend-shaped gate that has never
  existed and this guide repeated it; the file is `bridge-shapes.test.ts`. …→ log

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
| `vellum` / `vellum chat` | Interactive ink REPL (default). `--resume <id-prefix>`, `--new`. Requires a TTY; prints task/serve alternatives otherwise. **Its welcome card told every user they had a 1M context until 2026-09-22** — `'(1M context)'` was a hard-coded literal beside the version, printed for every provider and every model, including a 131k `gpt-oss:120b`. It was false for Claude there too: `AgentDeps.anthropic1M` is set by `ipc/chat.ts` and by nothing in `src/cli`, so `StreamRequest.beta1M` was false, the `context-1m-2025-08-07` header never went out and the API capped at 200k — while `getContextWindow`, reading the same missing flag, fired the compactor at 75% of 200k, which its own comment calls "~5× too early". Both halves are one defect: a number stated where nobody computed one. `agent/context-window.ts` is the fold, so the card and the compactor cannot disagree, and the card now prints the window the session actually has or says nothing. The opt-in is the user's and stays that way — `vellum config set anthropic1MContext true`, which `config set` already accepted (it validates no keys) and nothing read back, the same shape as `vellum keys set tavily`. The provider gate is load-bearing beside the model gate: OpenRouter carries `anthropic/claude-sonnet-4.5`, so the model check alone would let a 200k session run to a million. Eleven mutants, eleven killed. |
| `vellum task <prompt>` | Single-shot non-interactive run (`--json` = NDJSON, child agents' events ride as `subagent-event`). Builds its own thin `AgentDeps` — the same `createShellRunner` as the REPL (background mode included) and a `SubagentManager`, which it lacked until 2026-09-02, so `new_task` answered "not available in the current mode" on the one path the evals drive. Legacy `vellum --task ...` argv shape preserved verbatim. …→ log **Its tool list was one name where the REPL's is eleven (2026-09-22).** `agent-bridge.ts` held `NON_CLI_TOOL_NAMES` and this path filtered `search_code` by hand under a comment reading "Same exclusion as the REPL" — so the surface `npm run eval` drives carried `take_screenshot` and `browser` on every request. Measured against the real registry: agent mode is 17 tools and 14,289 characters (~3,572 tokens), those two are **2,161 characters, ~540 tokens, 15.1% of the surface** — 3.3× the 653 (~163) that got `search_code` excluded in the comment's own argument. Neither can work here, and the cost is the smaller half: probed under the CLI's own electron stub, `browser` answers a refusal ending "Use take_screenshot for a one-shot capture", so the cheap failure routes the model straight into the expensive one, and `take_screenshot` then fails with `win.webContents.once is not a function` carrying **no `errorKind`**, which reads as `fault` downstream and counts a structurally impossible tool against the reliability line the system prompt shows. `cli/bridge/cli-tools.ts` is the list, once, and both paths call `cliTools`. `sessions` is NOT in the flat set, because it is not a property of terminals — the REPL opens the CLI database, binds it and hands the Agent a real `SessionControl`, while this path opens none — so the host's answer is an ARGUMENT (`{ sessions: true }` / `{ sessions: false }`) rather than a second divergent copy; it was 1,476 characters (~369 tokens) of definition buying `sessions: not available in this host` here. Proved live on a real `vellum task --mode agent` run, the model reading its own schema back: **16 tools before** (`… new_task, sessions, run_skill, web_search, web_fetch_markdown, take_screenshot, browser, …`) and **13 after**. Eight mutants, eight killed. Two gates broke on the move and both had been parsing the SET out of `agent-bridge.ts` by regex rather than asking the value — `cli-modes.test.ts`, which proves `design` is unofferable because its tools are stripped, and `session-reader.test.ts`'s sessions case; both ask `cli-tools.ts` now. The header of `task.ts` was corrected with it: it still opened "Build a stripped AgentDeps (no LSP, no MCP, no persistence)" while the file imports `createCliLsp` and `createCliArchitecture`, two thirds of a sentence that stopped being true the day the language server was wired. |
| `vellum serve` | Standalone HTTP API server (`--port`, default 3839). It RUNS AN AGENT — `POST /v1/chat/send` dispatches a real turn into a `createAgentBridge` session, which is the whole of the remote-runner feature (see **Remote runners**); `--provider`/`--model`/`--mode` pick it, and with no flags it takes the first provider holding a usable key. **It also printed a server nobody could call until 2026-09-19** — three lines, none of them the token, while every route but `GET /v1/status` needs a bearer one. …→ log **And the one route that needs no token reported a version this product has never been on (2026-09-22).** Observed on a real `vellum serve`: `GET /v1/status` answered `{"ok":true,"version":"0.1.0",…}` against a `package.json` reading **0.4.3**. `api-server/server.ts` asks `app.getVersion()`, and under the CLI that is the electron stub, where it was the literal `'0.1.0'` — written when the app was on the 0.1 line and never touched again. The same process already knew better: `src/cli/index.ts`'s `readPkgVersion()` reads the manifest, so `vellum --version` printed `vellum/0.4.3` the whole time. Two answers, and the wrong one is the one a MACHINE reads — `/v1/status` is the health check a dashboard or a remote-runner client calls to learn what it is talking to, and it is deliberately unauthenticated. Blast radius measured rather than assumed: `api-server/server.ts` is the ONLY CLI-reachable caller of `app.getVersion()`; `ipc/app-settings.ts` and `main/index.ts` are desktop-only, and `account/account-service.ts` — which posts `appVersion` to the licence backend and would have been the worse one — is named nowhere in `src/cli`. The stub reads the manifest now, from the `ROOT` it already computes: that is the package root in BOTH layouts, because the file sits at `src/cli/stubs/` in a checkout and `scripts/build-cli.mjs` copies it verbatim to `dist/cli/stubs/`, three levels down either way — nothing guessed. `0.0.0` when it cannot be read, the sentinel `readPkgVersion` already uses, because a version that is merely unknown is a fact and one that is confidently wrong is this bug. Proved live: `"version":"0.4.3"`. Five mutants, five killed — the first sweep's survivor was the catch, which never fires while `package.json` is there, so `readPackageVersion` is exported and asked with a directory that does not exist. Its gate reads COMMENTS STRIPPED, the same rule `export-reach.test.ts` states, for the mirror-image reason: the note above the reader quotes the old literal to say what it was, and a gate a sentence can FAIL is as wrong as one a sentence can satisfy. Checked at the same time and left alone: `getAppPath()` answers the CLI userData directory rather than the package root, and nothing in `src` reads it. |
| `vellum doctor` | Health snapshot: node/os, cli home, db state, mcp/plugins/keys. **It could not tell its own failure from an empty setup until 2026-09-22.** Both headless loaders caught everything and returned a ZEROED summary, so `mcp 0/0 connected · 0 tools` meant either "nothing configured" or "the loader threw and I never looked" — on the one command whose job is to say what is wrong. Not hypothetical: until the bundling fix the same day, every `await import` into main failed in a published install, so `loadMcpHeadless` ALWAYS threw there and doctor reported the machine as clean. `doctor-lines.ts` is the fold (pure, lifted for the reason `run-fold.mjs` was) and the three states are separate: `no servers configured`, a count, and `unavailable — <first line of the reason>`. A failure OUTRANKS a count, since what a loader measured before it threw is not a number anybody should read. **The first honest line it printed found a live bug:** `plugin unavailable — __dirname is not defined`, where it had said `plugin 0/0 enabled` before — and after the fix, `plugin 1/1 enabled`, the CLI loading a plugin for the first time. See `core/module-dir.ts`. **And it said nothing at all about SKILLS**, the subsystem whose last four failures were each silent: a loader built and never bound answers `[]` for a project's own skills, and the workspace-trust gate leaves a repository's inert with the notice reaching only a model, mid-turn, inside a resolved body. `skillsLine` is that place and answers the question a user actually asks — `8 built-in, 1 project — this folder is not trusted, so the project's shell blocks, tools and checks will not run (vellum trust add)` — and the untrusted case IS the line rather than a footnote on a count. It fires only when the folder HAS project skills, since a repository with none is not in that state and a warning there would be noise in every directory. `bridge/skill-loader.ts` calls `setWorkspace`, which is not decoration: `loadWorkspace()` answers `[]` until it does, the exact bug `vellum chat` shipped with. Proved live: untrusted → the warning, `vellum trust add` → `8 built-in, 1 project`. Ten mutants, ten closed — nine by the suite and the tenth by the COMPILER, verified by running `npm run typecheck` against it, since `loadMain` is keyed on the map and an absent entry is a type error rather than a runtime one. **And it said nothing about the LANGUAGE SERVER either, the subsystem that produced three silent failures in one day (2026-09-22):** neither CLI path built a host, the copy of TypeScript the app ships was unreachable under ESM, and on the desktop a folder opened from the welcome screen started no server at all. All three reach the user identically — `read_file` appends no outline on a cut file and `replace_in_file` runs no pre-flight — because both readers answer null when none can be reached, and null means "nobody looked". `bridge/lsp-probe.ts` starts one, asks what it resolved and stops it again (doctor is a command that exits; a spawned tsserver has piped streams). `lspLine` names WHICH copy answered, because that is the fact that was wrong: `lsp tsserver ready · the project's own TypeScript` against `· the copy that ships with Vellum`, both proved live in real folders, and the boundary is a separator test — `/w-other` is not inside `/w`, the rule `workspace.resolvePath` states in its own comment. A failure that is not `tsserver not found` keeps its reason (`unavailable — …`), the split `mcpLine` and `pluginLine` already make, and the ordinary case states the CONSEQUENCE rather than only the fact, since a refusal with no consequence is a line the reader skips. `TsServerHost.tsserverPath()` is the new fact and answers null once the server is gone, or doctor would name a copy nothing is using. Fourteen mutants, fourteen killed; four survived the first sweep and each was a real gap — the prefix boundary, an unbuildable host reading as a clean machine, a stale path, and nothing holding doctor to printing the line at all. |
| `vellum rebuild` | Rebuild better-sqlite3 for host Node ABI — one-time enable for persistence. |
| — | **The instruction cascade had no number in a terminal (2026-09-22).** `CLAUDE.md` / `AGENTS.md` load from four places — the user's global file, every ancestor, the project root, a local override — and every fragment rides in the CACHEABLE half of the system prompt on EVERY request, with no cap anywhere and none wanted: silently truncating a project's own instructions is the worst kind of quiet failure. What was missing is the MEASUREMENT. Measured here: **CLAUDE.md alone is 167,868 characters, ~42,000 tokens**, against a shipped prompt floor of ~7,600 (the family contract at ~4,000 plus 14,289 characters of tool definitions at ~3,572) — and this file reached 321 KB before anyone noticed. The desktop has had `lib/claudemd-summary.ts` for exactly this; a terminal had nothing, and `vellum chat`'s welcome card GUESSED: a `statSync` on two names in the workspace root, printed as `loaded: CLAUDE.md (48KB)`, which sees no global file, no ancestor, no local override, nothing an `@include` pulled in — and reports kilobytes for something paid in tokens. It was named as a guess when the CLI got its real loader on 2026-09-19 and never replaced. `bridge/instructions-probe.ts` is the one reading, used by doctor and by the card: `load` and not `watch`, since a report that prints and exits wants neither the chokidar handle nor the session's hooks, and it disposes what it built. The row is labelled `prompt` and not `claude.md` because `row` pads to eight columns and every other label is six or fewer — a nine-character one runs into its own body — so the names go in the text, where a reader asking why their AGENTS.md does nothing will also find them. Ten mutants, ten killed; the survivor was the card's gate, which asked for the OLD spelling rather than the property and so passed a guess rewritten any other way. |
| `vellum marginalia [build\|refresh\|status]` | The project brain, aliased `vellum brain` — the same `BrainStore` the desktop drives, on the same `.vellum/brain/` files. `build` writes the deterministic sections always and distils the other two only when `--provider`/`--model` name one. It was absent from this table entirely until 2026-09-22, which is how the first version of the CLI's unknown-command list came to leave it out. |
| `vellum init` | Scaffold `.vellum/` + `.vellumignore`. |
| `vellum mcp <list\|add\|remove>` | Manage `.vellum/mcp.json` (`--global` → `~/.vellum/cli/mcp.json`). **`add` could not work in either form it documents, until 2026-09-22.** Its own usage line printed `vellum mcp add <name> --command "..."` and the handler scanned `opts.args` for `--command` — but cac parses a `--flag` as an OPTION, finds it unregistered on the `mcp` command, and throws in `checkUnknownOptions` before any action runs. Driven live, both forms answered `unknown option` and `.vellum/mcp.json` stayed `[]`: there was no way to add an MCP server from the CLI at all. It was invisible until the tick before, because the throw reached the shim's catch-all and printed a `CACError` with five frames of `node_modules` — it read as a crash inside cac rather than as a contradiction between our own usage string and our own parser. The fix is the PARSER: `index.ts` declares `--command <bin>` and `--url <url>`, and the stdio server's own argv follows a `--` separator, which cac collects verbatim. That second half closed a bug only reachable once the first was fixed — `.filter((a) => !a.startsWith('--'))` on the old argv slice, which would have stored `npx -y pkg --port 3000` as `-y pkg 3000` and launched the server with a bare number where a port flag belonged. `planMcpAdd` is the decision, pure and lifted for the reason `planTrust` is: `runMcp` calls `process.exit` on every branch, so nothing there can be asked a question. Naming both transports is an ERROR rather than a silent precedence, and a `--` block with a `--url` is refused rather than dropped. Proved the whole way down, not just to the file: after adding the real GitHub server, `vellum doctor` reports **`mcp 1/2 connected · 26 tools`** — it started and handed over its tools, with the fake `example.com` entry correctly failing beside it. Ten mutants, ten killed; both first-sweep survivors were real gaps — the nameless-server guard is invisible to `planMcpAdd('', {})` because that falls through to the same usage message, and nothing checked that the command passes the planner the name the user typed. |
| `vellum keys <list\|set\|unset\|show>` | Manage `~/.vellum/cli/secrets.json`. **Three of the four said things that were not true, until 2026-09-22.** `keys set anthropc sk-…` answered `saved key for anthropc` and wrote a CREDENTIAL under a name nothing reads — one letter off a provider — while `keys list` went on showing `anthropic ·` unset, so the key is configured as far as the user knows and every turn fails for want of one. `keys unset groq` and `keys unset anthropc` both answered `removed key for …` over nothing: `deleteSecret` early-returns when the name is absent and returned `void`, so the caller printed a removal it had no way to know about — "I deleted my key" is not a sentence to get wrong. And `keys show tavily` reported `no key set` over a key sitting in the file, because `readSecret` knows each PROVIDER's env var (google's is `GEMINI_API_KEY`, not `GOOGLE_API_KEY`, which is why it and `readNamedSecret` are not interchangeable) and answers `''` for anything else. `saveSecret(provider as ProviderId, …)` is the same cast that let an unknown key through `config set` one command over; removing it made the compiler surface the real mismatch, since the pool deliberately holds NAMED secrets too and only the three public signatures narrowed to `ProviderId`. A hard allowlist would have been the wrong fix and the codebase says why: MCP configs reference `${secret:NAME}` with arbitrary names, `web_search` reads `tavily`, an embedder reads `voyage:api-key`. So `planKeyName` refuses only a NEAR MISS of a provider — never a deliberate choice — at a distance of 2, measured against the real named secrets, which sit six or more edits from anything. `keys list` now names what is stored that is not a provider, which is the thing that would have shown the typo. Twelve mutants, twelve killed; FOUR survived the first sweep and two of them needed the CLI driven for real against a throwaway `USERPROFILE` — a signature gate and a call-site gate cannot see whether the store reports what it did or whether the command believes it. |
| `vellum config [action]` | Inspect/edit CLI config (`list` / `get` / `set` / `edit` / `keys`). **`set` validated neither half until 2026-09-22**, and its whole implementation was two lines: `patch[key] = value === 'true' ? true : value === 'false' ? false : value;` then `writePrefs(patch as never)` — the cast is what silenced the compiler about the key. Driven live, four ways of being told yes and getting nothing: `anthropic1Mcontext true` (one wrong capital in a real setting, so the user believes they opted into Anthropic's 1M context and did not), `zzzNotASetting 42` (accepted outright), `theme dark` (a theme this product does not have, ignored in silence) and `bell no`, which is the worst of them — it stored the STRING `"no"` where a boolean is read, and every non-empty string is truthy, so **the bell the user turned off stayed on**. The `Prefs` interface had already recorded the gap in the comment on `anthropic1MContext` ("`config set` validates no keys, so this was already writable") without closing it. `bridge/prefs-schema.ts` is the decision: `PREF_KEYS` is a VALUE and `Prefs` is held against it by the COMPILER — the `shared/hook-events.ts` move, since a union cannot be iterated and a hand-kept second copy is how one of them goes stale; dropping a key from the list now fails with `TS2322` naming it, verified by running the typecheck against that mutant. Values are checked per key: booleans take true/false, yes/no, on/off and 1/0 and REFUSE anything else rather than storing a truthy string, `theme` is held to the three that exist, and `failoverProvider` to `PROVIDER_ENV_VARS` — the map that is already the one place that mapping lives. `failoverModel` takes any non-empty string, because the catalogue belongs to the provider. The echo reports the STORED value and not the input, so `bell no` now answers `set bell → false`. Nine mutants, nine killed; the first sweep's survivor was the near-miss suggestion, whose assertion the settings list in the same message already satisfied — the same shape that survived in `cli-errors.ts` one commit earlier. |
| `vellum trust [list\|add\|remove] [path]` | Let a folder run its own `.vellum` code. **The CLI had no way to say yes until 2026-09-21** — nothing in `src/cli` wrote `trusted-workspaces.json`, which under the electron stub lives at `~/.vellum/cli/`, so every CLI workspace was untrusted forever and a repository's own `.vellum/skills` were permanently inert. A gate that can only ever say no is a feature removed, not a feature guarded. …→ log |
| `vellum upgrade` | Global npm upgrade. |

### Architecture

- **A switch `default` that drops an event is how two of them were lost
  (2026-09-20).** `App.handleAgentEvent` names the events it renders and
  ignores the rest, which is right for the ones with a live surface of their
  own — and its comment even listed the four it meant to drop. Two more fell
  through it. …→ log **And the comment WAS the gate until 2026-09-22.** Its own text said so — "Adding a member to AgentEvent and leaving it to this branch is how failover and user-injected were lost, so weigh it before you do" — which is a request to the next author, not a check. Proved by planting an eighteenth event (`context-pressure`) in all three declarations: `npm run typecheck` passed clean, routed by nobody. Both switches now assign `event.type` to an explicit literal union in their `default`, so TypeScript's narrowing there — which is exactly the members no `case` matched — does the asking: the same plant now fails as `src/cli/repl/App.ts(316,15)` and `chat-reducer.ts(476,13)`, each naming the new event. The renderer's `default` had no comment at all, only `return {}`; its one deliberate drop is `token-usage`, the event emitted for a per-turn cost pill that was never built and whose real consumer is `vellum task --json`. **The other half the compiler cannot reach is the three COPIES.** `AgentEvent` is declared in `main/agent/agent.ts`, `shared/types.ts` and `renderer/src/lib/types.ts`, and the renderer's is a genuine copy — `lib/host.ts` imports it from `./types` and nothing in `src/renderer` imports the shared one — so a member added to main and left out of the renderer compiles everywhere and is then dropped in silence, because narrowing in `default` is relative to the union in front of it. `agent-event-copies.test.ts` compares the three by parsing each declaration; all 17 agree today, which is when to lock it. `eventTypesIn` normalises CRLF ITSELF and the comment says why: this checkout is CRLF, a `\n\n` search for the end of the union finds nothing, and the first version reported **70 members for a 17-member union**. `parsedAUnion` is a pure predicate rather than an inline `length > 10` for the reason `shouldReclaim` and `needsJsdom` are — a mutation sweep left the threshold alive, because a guard that never bites on a correct tree cannot be told from one that answers `true` to everything. Five mutants, five killed, plus the two compiler ones. The three should be ONE declaration one day; `ToolErrorKind` has to move to `shared` first, since a union there cannot reach into `main`.
- **`cli-errors.ts` — the front door answered a typo two different wrong ways (2026-09-22).** Driven live: `vellum frobnicate` printed **zero bytes and exited 0**, because `cli.parse()` matches nothing, falls through and returns — so a script shelling out to a mistyped command read success. And `vellum doctor --provder x` answered with `CACError` plus five frames of `node_modules` and the absolute install path, because `bin/vellum-cli.mjs`'s catch writes `err.stack`, which is right for an unexpected throw and wrong for the one thing cac raises on PURPOSE. cac also camelCases the name on the way into its message, so `--nonsense-flag` came back as `--nonsenseFlag` and the typo was harder to see than before it was reported; `parseErrorNotice` maps it back against the raw argv. `unknownCommandNotice` runs BEFORE parse — afterwards there is nothing left to tell "ran nothing" from "ran and said nothing" — and suggests on two kinds of evidence, a prefix and an edit distance ≤ 3, because `task-typo` is five edits from `task` and still obvious. Fourteen mutants, fourteen killed; the first sweep left three alive and each was a real hole — the suggestion assertion was satisfied by the command list the message also prints, and NOTHING looked at the router, so reverting the wiring passed. **The registry gate reads `.alias(...)` as well as `.command(...)`, and that is not decoration:** the first version of `KNOWN_COMMANDS` omitted `brain`, the alias of `marginalia`, so the fix broke a working command — caught by running it before the commit, not by the suite. 
- `src/cli/repl/` — ink UI as plain `.ts` (direct `React.createElement`,
  no JSX — Node's type-stripping doesn't do JSX): App, Prompt,
  MultiLineInput, SlashDropdown, MentionDropdown, DiffPrompt (y/N/edit),
  ToolCard, ThinkingBlock, Markdown renderer, provider/model/key dialogs.
- `src/cli/bridge/` — headless adapters over main-process modules:
  agent-bridge (Agent wiring), persistence + history-store (SQLite at
  `~/.vellum/cli/vellum.db`, degrade gracefully on ABI mismatch), diff-handler
  (stdin-backed diff approval), slash-dispatcher, mention-expander,
  mcp-loader, plugin-loader, secret-store, agent-rows (the rows `/agents-list`
  prints — built from a NAMED return type, so a description cannot be dropped
  by a hand-written narrowing), provider-catalog, prefs/scope stores,
  cli-lsp (the language server both paths lacked), cli-architecture + arch-probe (the project's own rules, and doctor's line for them), shell-runner (no-PTY execute_command path — background mode included: a dev
  server needs a process that outlives the call, not a terminal emulator, so
  `spawn` covers it and the CLI reads the same URL sniffer), syntax-tint,
  metrics. …→ log
- **`(no recipes)` and "I could not look" were the same line, until 2026-09-22.** `vellum doctor` was fixed for exactly this collapse and the REPL's own list commands were never touched — and they make the stronger claim, since a count is a number to squint at while `(no memory entries)` is a sentence. `/memory`, `/recipes` and `/agents-list` all produced theirs from a `catch { return [] }`; `/skills` from `skillLoader?.list() ?? []`, where a loader that was never BUILT answers the same as a project with no skills, which is the bug `vellum chat` shipped with until 2026-09-19. `bridge/list-outcome.ts` carries `ListOutcome<T> = { items, failure }` — the same field name and reading as `CliMcpSummary.failure`, so the two halves of this host do not describe one state two ways — and the commands check the failure FIRST, because an empty list beside a failure is still a failure and reporting the count is precisely how doctor read a broken machine as clean. On a host with no Settings panel to go and look at, the command IS the surface. Ten mutants, ten killed; one survivor was a gate naming `listFailed` anywhere in a method rather than in its CATCH, which a body reporting only its absent-store branch satisfies.
- **The REPL offered a rewind and never hung the net (2026-09-20).** `vellum chat` builds a real `SnapshotStore` — it opens the CLI database, binds it to the workspace, re-binds it on `/workspace`, and hands it to three slash commands (`/snapshot`, `/snapshots`, `/rewind`). …→ log
- **A workspace SWITCH is a rebind (2026-09-20).** `/workspace <path>` reaches `AgentBridge.setWorkspaceRoot`, which moved the root, the memory store, the snapshots, the recipes, the DNA scan and the MCP config — and left the path-scoped rules, the user's hooks, the CLAUDE.md cascade and the project's skills reading the folder the session STARTED in. …→ log
- CLI home is `~/.vellum/cli/` (db, secrets, prefs, global mcp.json).
- Tests: `npx vitest run src/cli` (~99 tests, node env).

## Quick reference — when you're working on a feature

- Adding an **agent tool**? First answer why the shell can't do it — that is
  the bar now, and `registry.test.ts` enforces the ceiling. If it clears: file
  in `src/main/tools/`, register in `tools/registry.ts`, optionally add to the
  HTTP allowlist in `api-server/tool-runner.ts`, optionally add to
  `lib/tool-wording.ts`’s `TOOL_ICONS` and `describeToolEvent` so the row has
  a mark and a sentence of its own (`registry.test.ts` fails without the
  mark), and to `lib/tool-target.ts` when the call names a file the reader
  should be able to open.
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
  `providers/registry.ts`, and add the env-var name to
  **`shared/provider-env.ts`** — one map, typed `Record<ProviderId, string>`,
  so a provider added to the union without a variable does not compile. This
  line used to say "CLI's ENV_MAP and `/api-keys` slash", which was two of the
  four hand copies. `provider-catalog.ts` had already diagnosed it in its own
  words — "this is the ONE place the mapping lives, because four hand-copied
  versions of it is how Ollama came to be treated as keyless in three of them"
  — and three of its four callers were never converted (2026-09-22): the CLI's
  `/env` listed six names with no `OLLAMA_API_KEY`, the CLI's `/api-keys`
  listed six providers with no ollama row at all, and the desktop's `/api-keys`
  showed `Ollama (local)` / `(local — no key)`. `providers/ollama.ts` is Ollama
  CLOUD — `https://ollama.com/v1`, Bearer key from ollama.com/settings/keys —
  and it is where 100% of this install's measured traffic goes, so all three
  surfaces were wrong about the one provider the user actually runs on. The map
  lives in `shared` because the renderer is one of the readers and cannot
  import from `src/cli`. Seven mutants, seven killed.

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
