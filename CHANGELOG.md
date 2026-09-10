# Changelog

## v0.2.0 — 2026-09-10

### Features

- **deploy**: the update feed is ours, and the CI bill stops being macOS
- **cli**: the published package ships a bundle, because the source trick cannot work there
- **brand**: one constant for the domain, and a test that fails on the old ones
- **exec**: a server run in the foreground lets go and becomes a background session
- **chat**: every step is its own line again, and nothing sits under any of them
- **chat**: a question does not break the run, and what the model says between steps is prose
- **chat**: the settled turn folds its steps under "Worked for"; a text with a step after it is never the answer
- **agent+chat**: no step cap, the clock stays over an errored turn, the project pill leaves once anything is bound
- **chat**: the plan docks over the composer, and the answer stands before the receipts
- **settings+hub**: Settings in the frame's register, the app's own list box, the headline's light on its own clock
- **hub+chat**: menus open where there is room, a way out of projects, a composer that rests, a headline that types
- **hub+brand**: the project switch under the composer, and the slab is the app icon
- **chat+hub**: a stretch of work is one line, and the frame says where you are
- **chat**: the Codex register - flat rows, the live step in the list, a files card at the end
- **sessions+workspace**: a sandbox per project-less chat, a sessions tool, and two things the screenshots showed
- **agent**: the plan comes back as a tool, because the loop could not see it in prose
- **index**: a semantic embedder for the key this machine has, and a reindex that embeds only what changed
- **chat**: the live line narrates a dispatch, and the sidebar's chat rows step in once
- **chat**: a tool row says what the call is for, and OpenAI wears its symbol
- **index**: search_code works without anybody's key, and a failed request is one line
- **chat**: the live line rides at the foot of the reply
- **hub**: one door to a repository, and only doors that open
- **chat**: one row per stretch of work, and no fold over it
- **chat**: the line under the composer says what the run is doing
- **chat**: one live line for the whole run
- **agent**: an edit to a file that is not there is a question, not a create
- **pulse+cli**: the crash log reaches a human
- **tools**: a failed SEARCH now says where the file actually differs
- **exec+cli**: the background mode the CLI was promised, and the output a dead process took with it
- **chat**: the pause says why it is pausing
- **index+telemetry**: stop guessing — a dead tool, a blind spend, and a way to check
- **chat+rail**: the status line stops inventing, and the browser stops being two tabs
- **lsp**: edit-time diagnostics for every language, not just TypeScript
- **chat+tools**: a syntax gate the model reads, and the question moves to the composer
- **agent**: five changes measured against how the model actually fails
- **chat**: the answer streams, and the wait says what it is doing
- **plan**: a plan outlives the turn that wrote it
- **tools**: trimmed output stops losing the middle
- **prompts**: one contract written three ways, per model family
- **tools**: 118 tools become 16 — the shell was always the better tool
- **changes**: review in the rail, and make the default folder a real project
- **workspace**: a default working folder the agent adopts, not a hidden one
- **rail**: a real editor beside the chat — Monaco replaces the peek modal
- **agent**: orientation recap on long runs, worked examples for failing tools
- **agent**: the harness drives a plan to the end, one step per push
- **agent**: a working set replaces the repo survey once a task has one
- **workspace**: the agent can write with no folder open — scoped and approved
- **agent**: tool-input errors name the mistake, not just the gap
- **agent**: size the tool surface to the model — budget plus request_tool
- **context**: @docs — the installed package's own README as context
- **chat**: checkpoint rewind — files, transcript and agent memory move together
- **agent**: self-review gate — the agent reads its own diff before finishing
- **review**: line-anchored review notes — comment the diff, send it back
- **review**: hunk-level diff approval — accept part of a write
- **permissions**: danger gate — catastrophe commands confirm even in bypass
- **agent**: tool telemetry — the agent learns its workspace's failure texture
- **context**: tiered compaction — LLM-free prune at 60% fill
- **agent**: completion discipline — no half-finished done
- **verify**: targeted tests — auto-verify grows teeth
- **chat**: quieter tool cards — no disclosure on one-line confirms, structured error bodies
- **composer**: permanent context-window gauge left of the model picker

### Fixes

- **workspace**: a project folder that is gone should say so, not throw
- **tools**: a bot challenge is not an empty web
- **terminal**: stopping a background session left its process running
- **chat**: a rebuilt agent came back with no memory of the conversation
- **agent**: a model repeating itself is stopped instead of streamed for an hour
- **hub+chat**: the welcome fits a narrow pane, and a <details> block reads as a titled section
- **chat+agent**: template control tokens leave the text, and a typed message keeps its lines
- **settings**: the modal fits the window — 90vh plus the frame's padding overflowed the bottom
- **chat**: the turn stays chronological past a sign-off, and the dock names the step under way
- **agent**: the second shape of Gemma's typed tool call, anywhere in the text
- **settings**: the modal was display:none — a dangling selector from the flatten rule's removal
- **hub**: a typed phrase lights up the moment it stands
- **hub**: the headline's light moves — the entrance rule had replaced its animation
- **chat**: the composer stays awake while one of its menus is open, and settles softly
- **agent**: a tool call typed in the chat template runs as the call it is
- **tools**: a SEARCH that matches twice edits nothing, and drift is matched by level
- **agent+tools**: one end-of-turn nudge, and a parser that reads the markers the model sends
- **subagents+cli**: the parent receives the child's report, and the eval says what failed
- **chat**: the harness's context wears an envelope the bubble strips, and auto-context waits for a real embedder
- **workspace**: node_modules/ is ignored the way every .gitignore writes it
- **providers**: the 20B pick no longer matches 120B
- **agent**: a child that dies on its first request says so, and 'fast' on Ollama stays in the included tier
- **preview**: the runtime-issues tray listens only on the user's own app
- **chat**: SubagentsFor selects the list, not a fresh array — the render loop is gone
- **chat**: dispatching a child wears the agent mark, and the live line names the child's step
- **chat**: the child agent's row lives under the call that spawned it, and its header is its live slot
- **chat**: the subagent row reads its transcript by its real type
- **chat**: the pin follows the measured height, so a settled turn ends at the bottom
- **chat**: a run's row is born where it happens and stays there, and the subagent transcript stops doubling
- **chat+index**: the image lightbox is centred on the window, and cloud embeddings hit the path that exists
- **chat**: the ticker's icon is the step's own, and it leaves with the word
- **chat**: the live ticker rides below the reply, not above it
- **main**: no broadcast can throw at a closed window, and the log learns time-to-first-token
- **crash+prompt**: the crash reporter stops reporting itself, and the model is told there is no keyboard
- **chat+exec**: the ticker keeps only its word, turns breathe, and a keyboard prompt is refused
- **chat**: the run header follows the call in flight, in the model's words
- **chat**: the live line says only what happened
- **tools+agent+chat**: the gate lied in the CLI, the summary claimed work never done, the ticker spun over the answer
- **telemetry**: a failed command is not a failed tool
- **cli**: `vellum task` refuses a workspace that is not a directory
- **cli**: `vellum task` exits 1 on failure instead of aborting into 127
- **providers**: four of six catalogued Ollama models were retired
- **chat**: a reasoning row shimmered forever and never told you how long
- **chat+guardrail**: a sentence cut into four, seven rows for one look around, and a sweep that killed a bystander
- **cli+eval**: `vellum task` stopped at the first tool call, and the eval could not see an answer
- **chat**: syntax highlighting was dead in every packaged build
- **cli**: Ollama is a cloud provider, and four copies of one map said otherwise
- **chat**: the answer arrives whole, the status joins the run, the table stops crushing itself
- **chat**: a run of work is one row, not a stripe of thirteen
- **tools+agent**: six places the harness told the model something untrue
- **agent**: one user message is one run, and a typed tool call is not output
- **chat**: the long-answer fold stops cutting through code
- **chat**: a turn that asked a question is paused, not finished
- **chat**: reasoning keeps the place it happened in
- **harness**: five defects the infrastructure audit turned up
- **workspace**: list_files hands the model a path it can read back
- **chat**: stop eating LaTeX commands out of the model's prose
- **chat**: a sign-off is the answer, everything before it is narration
- **chat**: mid-run narration stops posing as the turn's answer
- **agent+chat**: one turn, one summary, and a reveal that cannot be skipped
- **chat**: the reveal keeps advancing when the window is not on screen
- **guardrail**: the survivor sweep stops killing strangers' processes
- **overlays**: a conditional useState in the share overlay
- **stream**: the sentence leaves whole, and the wait after a tool is visible
- **chat**: the tool card stops jumping above the sentence that announced it
- **agent+chat**: the harness stops talking to the user, and the plan updates as work lands
- **git+ui**: a stale branch after switching projects, and an alarm for a routine retry
- **ui**: a refusal stopped reading like a crash
- **compaction**: a summary was being summarised again, and again
- **edit**: multi-line edits were impossible on a Windows checkout
- **agent+chat**: work without a project from the first tool call, and drop the fold on a turn that only thought
- **verify+chat**: stop verifying what the project isn't, and let the counter tell the truth
- **chat**: scratch writes actually land, the answer survives the fold, write cards stay quiet
- **hub**: a new chat starts clean, and a project is chosen where the work is
- **chat**: the long-answer fold stops cutting through code blocks
- **snapshots**: rewind_to_turn and branch_from_turn address a turn the model can actually name
- **agent**: a running turn refuses to follow the workspace to another repo
- **hub**: deleting a project actually leaves it — session bindings follow
- **snapshots**: checkpoints get their own index space — rewind could never find one
- **chat+agent**: three defects from live use — split words, unbounded tool output, abandoned plans
- **workspace**: picking a recent workspace actually switches
- **rail**: the Files tree follows the workspace in real time

### Performance

- **compactor**: the prune tier was calibrated to a fill level no chat reaches
- **tools**: the read is a window with a map, not a file dump
- **agent**: the prompt stops moving, and five things measured off the log

### Other

- **chat**: the composer no longer rests; its menus leave the card; the rail tab makes room for its badge
- fix(editor)+style(chat): the first file opened blank, and the answer stops being a panel


## v0.1.62 — 2026-07-06

### Features

- **review**: Intent-Diff — the agent's changes grouped by purpose
- **watcher**: Fix action on build-error toasts
- **share**: real conversation sharing — secret gist via the gh CLI
- **agent**: core-files signal — import-graph centrality in the prompt
- **providers**: repair almost-JSON tool arguments from weaker models
- **modes**: teach ASK mode to emit apply-ready code blocks
- **chat**: Apply button on path-tagged code blocks
- **agent**: salvage mid-stream connection drops and auto-continue
- **session**: /init — agent writes the workspace's AGENTS.md
- **session**: /undo and /redo — the coding agent's safety net
- **rail**: panel parity wave — morphing menu, file tree, embedded terminal, real browser
- **rail**: Cursor-register strip — label pills, overview menu, labeled tabs

### Fixes

- **style**: repair the chevron-rotation sweep's broken sites
- **toast**: restore the lost toast surface
- **watcher**: build-error chips move to their own corner
- **share**: scrub secrets before a transcript leaves the machine
- **rail**: Files tree empty state instead of silent blankness
- **agent**: unrepairable tool-arg JSON gets a precise error, not a tool crash
- **rail**: two rail-terminal session routing gaps from self-review
- **chat**: harness-injected messages stop impersonating the user
- **snapshots**: a restore invalidates the agent's read-state
- **hub**: centre the welcome cluster — composer was floating high


## v0.1.61 — 2026-07-06

### Fixes

- **hub**: welcome context bar below the composer + preview address select-all


## v0.1.60 — 2026-07-06

### Fixes

- **preview**: dom-ready crash + editable address bar + agent awareness


## v0.1.59 — 2026-07-06

### Features

- **preview**: /preview accepts an HTML file path too
- **preview**: remember manual preview URLs across restarts
- **preview**: /preview [url] slash command


## v0.1.58 — 2026-07-06

### Features

- **providers**: lift output caps for Groq + DeepSeek models too
- **agent**: auto-continue a turn truncated at the length limit

### Fixes

- **providers**: model-aware output cap — no more 4096 truncation


## v0.1.57 — 2026-07-06

### Features

- **preview**: sniff https + 0.0.0.0 dev servers, preserve scheme
- **preview**: grace period for a just-started dev server
- **preview**: live-reload a file preview when the agent edits its assets
- **preview**: capture runtime errors → one-click fix request


## v0.1.56 — 2026-07-06

### Features

- **preview**: live Preview tab — see a coded site in the rail


## v0.1.55 — 2026-07-06

### Fixes

- **workspace**: Open workspace actually activates the folder


## v0.1.54 — 2026-07-06

### Fixes

- **hub**: one column for messages, composer, and context bar


## v0.1.53 — 2026-07-06

### Fixes

- **updater**: near-real-time detection + destroyed-window crash


## v0.1.52 — 2026-07-06

### Fixes

- **hub**: context bar without a workspace + pixel-exact column axis


## v0.1.51 — 2026-07-06

### Fixes

- **hub**: collapsed rail is icons-only and actually opens; true column alignment


## v0.1.50 — 2026-07-06

### Fixes

- **hub**: user-reported design repairs + Editor Window removal


## v0.1.49 — 2026-07-06

### Features

- **hub**: Create PR from the task diff overlay - review then merge or PR
- **hub**: fleet PR surface - manual Create PR on finished tasks + PR link on the row

### Fixes

- **background**: push the task branch before gh pr create - manual PR works on unpushed worktrees


## v0.1.48 — 2026-07-05

### Features

- **editor-window**: dirty tab markers + touched-files quick list on the empty state
- **editor-window**: dirty files float to the top of the file list
- **editor-window**: dirty markers on the file list from the shared git store

### Fixes

- **hub**: cap the whole-file diff carried into the composer at 160 lines


## v0.1.47 — 2026-07-05

### Features

- **hub**: unstage-all on the Staged group + whole-file diff to chat
- **hub**: hunk-to-chat bridge - one click carries a change into the composer as a diff block
- **hub**: per-hunk discard - confirmed reverse working-tree apply on unstaged hunks


## v0.1.46 — 2026-07-05

### Features

- **editor-window**: changed-line wash on live refresh - the agent's touch is visible as it lands
- **editor-window**: live tab refresh - FileStateWatcher bridges disk changes to open tabs
- **editor-window**: line focus (highlight + scroll) and fresh re-read on every open
- **hub**: peek promotes to the Editor Window + v0.1.45 changelog + doc catch-up


## v0.1.45 — 2026-07-05

### Features

- **editor-window**: read-only code explorer on #/editor (EW-2 + EW-3)
- **main**: standalone editor window infrastructure - second BrowserWindow on #/editor (EW-1)


## v0.1.44 — 2026-07-05

### Features

- **git**: selective commit — staged selection wins, and a real bug dies
- **hub**: staged/unstaged groups + per-hunk stage/unstage + untracked stage (HS-2)
- **git**: hunk staging infrastructure - stage/unstage-hunk IPC + tested patch envelope (HS-1)


## v0.1.43 — 2026-07-05

### Features

- **hub**: Ctrl+B sidebar / Ctrl+Alt+B rail keyboard toggles
- **hub**: peek icon on Changes rows + instant git-status refresh after checkout/commit
- **hub**: untracked files preview their body as all-added lines in Changes
- **hub**: left sidebar collapse from the top bar + v0.1.42 changelog


## v0.1.42 — 2026-07-05

### Features

- **hub**: untracked files in Changes + draggable rail width + rail e2e (AW Polish finale)
- **hub**: Changes summary row - bulk fold + double-confirmed discard-all
- **hub**: per-file discard in the Changes panel - confirmed, traversal-guarded, untracked-aware
- **hub**: rail Browser tab shows a live agent-browser snapshot (passive, never spawns)

### Fixes

- **hub**: Automations run uses the real /run-recipe slash


## v0.1.41 — 2026-07-05

### Features

- **hub**: license tier in the account row (AW-16)
- **hub**: top bar chat tab + back/forward nav + rail toggle (AW-14 + AW-10)
- **hub**: Create Branch & Commit action + always-on context gauge (AW-15)
- **hub**: right tool rail + embedded Changes panel (AW-12 + AW-18 core)
- **hub**: rotating slash-tip line on the empty state (AW-8)
- **hub**: Automations overlay - hooks + recipes in one panel (AW-5)
- **hub**: sidebar top block - New Agent / Search / Automations / Customize (AW-4)
- **hub**: Agents Window composer placeholder - plan/build/skills/context (AW-7)
- **hub**: ContextBar - workspace/branch/Local breadcrumb pills (AW-2)
- **git**: branch list IPC + dirty-tree checkout guard (AW-3)

### Fixes

- **hub**: license store export name
- **hub**: ContextBar toast API calls


## v0.1.40 — 2026-07-05

### Features

- **context**: @problems mention - workspace diagnostics as a compact context list
- **context**: @git mention — working tree status + diff as context


## v0.1.39 — 2026-07-05

### Features

- **chat**: user bubble folds long pastes behind an expander

### Fixes

- **fleet**: composer locks while spectating a RUNNING task transcript - prevents a second agent attaching to the same chat
- **chat**: mermaid re-inits with fresh theme tokens after a theme switch


## v0.1.38 — 2026-07-05

### Features

- **plan**: live execution pulse on the approved receipt - done/total from update_plan
- **plan**: approved-plan receipt card — the plan's afterlife

### Fixes

- **plan**: receipt card records the actual decision - rejected plans no longer claim APPROVED


## v0.1.37 — 2026-07-05

### Features

- **chat**: mermaid diagrams - lazy themed render with plain-code fallback
- **chat**: mini-TOC - folding outline above long sectioned answers
- **chat**: markdown images - framed figures, captions, click-to-zoom
- **chat**: link polish - external-link marker + file-path links peek
- **chat**: callouts - GitHub alert syntax via a dependency-free remark plugin
- **chat**: code block header path - fence meta title= becomes click-to-peek

### Fixes

- **chat**: theme-following code blocks - shiki dual-theme output + tokenised surface


## v0.1.36 — 2026-07-05

### Fixes

- **fleet**: refuse isolated dispatch without a workspace; hide the fleet button too


## v0.1.35 — 2026-07-05


## v0.1.34 — 2026-07-05

### Features

- **composer**: retire the mode pill — mode switching is slash-only


## v0.1.33 — 2026-07-05


## v0.1.32 — 2026-07-05


## v0.1.31 — 2026-07-05

### Features

- **sessions**: catch-up includes the in-flight iteration's partial text


## v0.1.30 — 2026-07-05

### Features

- **fleet+chat**: live task spectating + one-click verify repair


## v0.1.29 — 2026-07-05

### Features

- **onboarding**: mode pill joins the feature tour
- **diff**: name the requesting chat when a background turn raises the overlay
- **sessions**: stop a running background chat from its sidebar row


## v0.1.28 — 2026-07-05

### Features

- **cockpit**: new-chat parks the running turn + plan nudge + Ctrl+N + perf


## v0.1.27 — 2026-07-05

### Features

- **fleet**: /continue-bg — hand the conversation off to a worktree task


## v0.1.26 — 2026-07-05

### Features

- **fleet+composer**: transcript guard, mode-aware dispatch, archive hygiene


## v0.1.25 — 2026-07-05

### Features

- **design**: before/after receipt — first vs last screenshot of a turn
- **fleet**: full task transcripts — every background run gets a real chat
- **sessions**: catch-up replay on returning to a running chat


## v0.1.24 — 2026-07-05

### Features

- **chat**: changed-files chip on the worked-fold header
- **sessions**: live hover preview for running background chats
- **composer**: mode pill — Agent / Design / Plan as a visible cycle
- **chat**: live-writing view — watch the file grow while the agent types
- **sessions**: /tell — steer a background chat without switching to it


## v0.1.23 — 2026-07-05

### Features

- **sessions**: parallel sessions — switching no longer kills a running turn (slice C)
- **sessions**: chatId-stamped agent events + cross-session guard (parallel sessions, slice B)

### Other

- test+fix(hardening): adversarial sweep of the 0.1.18-0.1.22 wave


## v0.1.22 — 2026-07-05


## v0.1.21 — 2026-07-05

### Features

- **fleet+agent**: follow-up on finished tasks + /fix-tests loop
- **chat**: clickable file references — path:line inline code peeks the file
- **notify**: OS notifications for agent milestones
- **fleet**: persistent task history — the fleet survives a restart


## v0.1.20 — 2026-07-05

### Features

- **memory**: learn from corrections — one-click preference save
- **context+fleet**: auto-context retrieval (opt-in) + task-queue dispatch


## v0.1.19 — 2026-07-05

### Features

- **diff**: reject-with-instruction — steer the retry from the diff overlay
- **hub**: suggested tasks — workspace-derived chips on the welcome screen
- **review**: /review-pr — deep agent PR review with confirmed posting
- **composer**: drop the token counter and the effort dial
- **context**: @terminal mention — recent terminal output as agent context


## v0.1.18 — 2026-07-05

### Features

- **council**: /council — parallel second opinions from configured models
- **agent**: high-churn files as risk context in the system prompt
- **fleet**: dispatch from the composer + live log panel (Fleet v2)
- **persistence**: evidence replay — verify chips + rich tool displays survive reload
- **cli**: dual-ABI sqlite — persistence works without `vellum rebuild`
- **agent**: Design mode — the seeing-agent loop as a first-class mode


## v0.1.17 — 2026-07-05

### Features

- **release**: real notes in the update modal — body = changelog section

### Fixes

- **lsp**: log each distinct start/restart failure once per workspace


## v0.1.16 — 2026-07-05

### Fixes

- **boot**: show the window on did-finish-load — kills the 4s blank launch
- **chat**: repair the remaining dead event wires


## v0.1.15 — 2026-07-05

### Fixes

- **chat**: wire the vlm:fill-chat-input bus to the composer


## v0.1.14 — 2026-07-05

### Features

- **bestof**: Diff button on attempt cards — full review before merge
- **hub**: task diff review — click a fleet row to see the changes


## v0.1.13 — 2026-07-05

### Features

- **tools**: browser_screenshot — mid-session eyes for the agent browser
- **agent**: dev-server awareness — sniffed URLs land in the system prompt
- **hub**: task row tooltip shows the live output tail

### Fixes

- **compactor**: keep tool_result text when content is a text+image mix


## v0.1.12 — 2026-07-05

### Features

- **agent**: screenshot GC + init scaffolds taste.md and env.yaml
- **agent**: design taste profile — .vellum/taste.md in the system prompt


## v0.1.11 — 2026-07-05

### Features

- **chat**: screenshot thumbnail on the tool card
- **agent**: seeing agent — screenshots flow back into the model's eyes
- **chat**: proof chips — auto-verify outcomes on the worked-fold header


## v0.1.10 — 2026-07-05

### Features

- **hub**: fleet view — Tasks section in the sidebar
- **remote**: /remote-peek — read a dispatched task's outcome
- **chat**: diagnostics chip — pre-flight findings surface under the composer

### Fixes

- **remote**: lastAssistant reads canonical Message shape, not renderer turns


## v0.1.9 — 2026-07-05

### Features

- **remote**: remote runners — dispatch a task to another machine's vellum serve
- **workspace**: multi-root — attach read-only secondary folders


## v0.1.8 — 2026-07-05

### Features

- **env**: .vellum/env.yaml environment manifest
- **review**: Ship — one click from diff to draft PR
- **agent**: best-of-N — parallel worktree attempts, judged and ranked
- **agent**: reasoning-effort dial — composer pill wired to thinking budgets
- **index**: @docs UI — manage documentation sources from Settings
- **index**: @docs sources — ingest library documentation into the vector index
- **permissions**: loose-star matching for shell command rules
- **agent**: trusted apply layer — fast-model re-anchor + tsserver pre-flight


## v0.1.7 — 2026-07-05


## v0.1.6 — 2026-07-05

### Fixes

- **updater**: app-level focus re-check + Settings About block


## v0.1.5 — 2026-07-04

### Features

- **chat**: composer status line + assistant action strip; drop the YOU chip
- **chat**: Codex-style "Worked for X" fold + tighter rhythm + under-bubble actions
- **chat**: arrow-key message recall + decluttered surface + Codex-scale density

### Fixes

- **chat**: user action row no longer vanishes under the pointer


## v0.1.4 — 2026-07-04

### Fixes

- **updater**: re-check on focus + 30-min interval so auto-detection actually works


## v0.1.3 — 2026-07-04


## v0.1.2 — 2026-07-04

### Features

- **shell**: VS Code-style menu bar in the title bar, drop the terminal dock
- **updater**: sidebar update button + real per-version changelog
- **debate**: per-response cost + token counts — multi-model compare shows spend side-by-side
- **providers**: surface mid-session key auth failures with actionable toast + health reset
- **settings**: provider cards show model count + last-validated key health
- **model-picker**: keyboard nav (arrows/Enter) + cross-provider recents band
- **ci**: guard changelog.body against CHANGELOG.md drift
- **model-picker**: provider selector expands in place instead of a side-scrolling rail
- **model-picker**: provider rail — browse every provider's catalogue, key-gated pick
- **model-picker**: span all configured providers, grouped, with add-provider footer
- **i18n**: security, marketplace, codemod, agent center, PR overlays localized (11 languages)
- **i18n**: composer, debate, conversation graph localized (11 languages)
- **i18n**: preview, diff, precommit, context inspector, recipe palette localized (11 languages)
- **i18n**: permission rules + plugins + settings import localized (11 languages)
- **i18n**: agents + MCP + extensions settings tabs localized (11 languages)
- **i18n**: spend limits + privacy settings localized (11 languages)
- **i18n**: hooks + web settings tabs localized (11 languages)
- **i18n**: recipes settings tab localized (11 languages)
- **i18n**: skills settings tab localized (11 languages)
- **i18n**: memory + rules settings tabs localized (11 languages)
- **i18n**: settings layout, account, share, upgrade modal localized (11 languages)
- **i18n**: hub headline, slash help, onboarding key flow, settings chrome localized (11 languages)
- **i18n**: pulse dashboard cards localized (11 languages)
- **i18n**: full onboarding wizard + feature tour localized (11 languages)
- **i18n**: command palette, crash overlay, changelog, pinned summary, timeline chrome localized (11 languages)
- **i18n**: shared vocabulary expansion — 26 common keys in 11 languages
- **i18n**: spend guardrails + update banner localized (11 languages)
- **i18n**: slash + mention dropdowns localized (11 languages)
- **i18n**: model picker + session strip localized (11 languages)
- **i18n**: shortcut reference + workspace switcher + conversation search localized (11 languages)
- **i18n**: empty state + tool approval overlay localized (11 languages)
- **i18n**: subagent + background task rows localized (11 languages)
- **i18n**: completion + follow-up question cards localized (11 languages)
- **i18n**: 4 new languages — Japanese, Korean, Portuguese, Italian (11 total)
- **i18n**: coverage ratchet in CI, localized settings nav, CLI failover parity
- **i18n**: diff approval overlay + quick file picker localized in 7 languages
- **i18n**: conversation status bar localized — states, pills, badges in 7 languages
- **i18n**: tool activity fully localized — verbs, cards, folds, summaries in 7 languages
- **plugins**: ed25519 publisher signatures on marketplace tarballs
- **terminal**: OSC 133 shell integration — send-to-chat captures the exact last command
- **review**: commit straight from the Review Changes overlay, secret-gated
- **settings**: API Server panel — start/stop + both bearer tokens in the UI
- **agent**: provider failover — transient failures re-stream on a fallback model
- **i18n**: 7-locale dictionary + sweep of chat, hub, plan, and overlay surfaces
- **chat**: turn-level Review Changes overlay — full git diff HEAD in one surface
- **chat**: rendered HTML preview, changed-files footer chips, single-toggle edit cards
- **agent+chat**: hard steering, tool auto-expand prefs, turn footer
- **chat**: opencode-style tool activity — explore groups, bodyless reads, no JSON dumps
- **agent+chat**: structured tool displays, eager tool exec, file peek, faster streaming
- prune-first compaction, resume-interrupted banner, scoped API tokens
- i18n foundation (EN/TR), feedback memory, dependabot + bundle guard + changelog
- **agent**: auto-verify loop, workspace map injection, commit secret gate
- parallel tool batching, terminal-to-chat bridge, CI + signing gaps
- **terminal**: tabs — multiple shells, reattach-per-session, key-remount restarts
- **persistence**: daily rotating backup of vellum.db
- **chat**: harden mid-run steering — attachments, queue chip, no lost messages
- **chat**: mid-run steering + finish notifications
- **terminal**: select-to-copy, right-click paste, and COLUMNS/LINES env
- **terminal**: make the terminal reachable from the welcome screen
- **security**: require a bearer token on the local API server
- **security**: actually redact secrets from outbound LLM requests
- **security**: gate code-running extensions behind explicit trust
- **onboarding**: drop provider + model steps; gate chat send on a configured key
- **onboarding**: make provider setup optional — key can be added later in Settings
- **ux**: welcome/terminal/chat/onboarding polish + fix editor-era UI regressions
- **security**: close RCE/SSRF/key-leak holes across the agent + Electron shell
- **terminal**: integrated toggle terminal with real node-pty PTY
- installer + auto-update changelog + onboarding setup + composer polish

### Fixes

- **dev**: electron-vite dev --watch so main/preload hot-restart on change
- **providers**: Ollama key validation via authed chat-completions probe (public /models auto-passed)
- **providers**: Google Gemini key validation via native models endpoint (was auto-passing)
- **providers**: OpenRouter key validation hits authed /auth/key, not public /models; reset invalid state on edit
- **model-picker**: min-h-0 so the list scrolls instead of overflowing with large catalogues; guard NaN cost
- **changelog**: localize release notes body across 11 languages, follow UI locale
- **tour**: gate feature tour on changelog visibility inside the component so every trigger waits
- **onboarding**: defer feature tour until changelog closes; detect OS locale via app.getLocale()
- **i18n**: non-empty headline prefixes for tr/ja/ko (completeness test)
- **i18n-guard**: --update scans ground truth — filtering first emptied the allowlist and disarmed the guard
- **e2e**: first-launch test gets the same 120s budget as the terminal test
- **a11y**: focus management for the peek/review/preview dialogs
- **theme**: popovers and soft surfaces now follow the active theme
- **updater**: errors are a single toast, never a banner
- **updater**: missing release feed is not an error
- **boot**: windowless-zombie class of launch failures
- **packaging**: jsdom + chokidar were missing from the packaged app
- **onboarding**: flatten the wizard - content column on plain bg, no shell chrome
- **e2e**: suite now runs alongside a live dev instance
- **providers**: force native fetch in SDK clients — node-fetch@2 dies on Electron 43
- **lsp**: run tsserver with ELECTRON_RUN_AS_NODE
- **lsp**: app-bundled tsserver fallback actually resolves after bundling
- **security**: close the symlink traversal and http egress bypass
- **terminal**: make full-screen TUIs render and fit correctly
- **terminal**: spawn the pty at the fitted size so TUIs don't overflow
- **terminal**: re-fit after webfont load so full-screen TUIs don't overflow
- **chat**: re-resolve the API key each turn so removing a key takes effect
- **cli**: tree-kill POSIX process group + force-resolve so run() always settles
- **onboarding**: opaque backdrop, auto-height shell, contained buttons
- **installer**: localize Additional Tasks page (TR/EN) + fix license mojibake

### Performance

- **i18n**: lazy-load non-English dictionaries — boot bundle 2908->2211 kB (under budget)
- **providers**: moving cache breakpoint on the conversation tail
- **renderer**: split the boot bundle — index chunk 3.1 MB -> 2.1 MB

### Other

- ﻿feat(release): one-command cross-repo publisher (npm run release)
- ﻿build(release): publish to public vellum-code-releases repo for private-source auto-update
- ﻿feat(chat): Codex-style @-mention dropdown — single-line rows, pill highlight
- ﻿feat(agent): configurable auto-verify stages — opt-in autonomous fix loop
- ﻿feat(chat): semantic @-mention — surface index-relevant files, not just filenames
- ﻿fix(cli): handle text-replace-tail so leak salvage repairs the REPL tail too
- ﻿fix(review): harden leak-salvage, GFM table alignment, explore hysteresis
- ﻿style(ui): soft-UI backlog drained — overlays, settings, recipe palette
- ﻿style(ui): soft-UI wave — diff/approval surfaces on shared tokens and soft motion
- ﻿feat(chat): calmer markdown — neutral inline-code chips, GFM tables, list rhythm
- ﻿fix(chat): explore rows hover as link-underline, title flicker hysteresis
- ﻿fix(agent+chat): strip textual attempt_completion JSON leaked by weak models
- **win**: make installer build reproducible without a signing toolchain


All notable changes to Vellum Code are documented here. The newest version
appears first, and the app shows the matching section automatically after it
updates. Sections are generated from commit history at release time by
`scripts/generate-changelog.mjs`, so each entry reflects what actually shipped.
