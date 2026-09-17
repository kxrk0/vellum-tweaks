## v0.4.3 — 2026-09-18

74 changes, most of them in agent and file-ops.

**Agent.** A tool call the provider threw away was reported as a finished turn. A stuck turn spends its last pass on the account, with nothing left to fail with. A mode refusal offered the model a remedy only the user can perform. Two more changes here.

**File-ops.** Architecture rules were checked on every write and then discarded. The post-write syntax check called correct CSS and HTML broken. A windowed read counted as reading the whole file, and a write then destroyed the rest. Two more changes here.

**Brain.** The project map was presented as present tense, and it is a snapshot. The pill belongs to a repository. Every section needed git or a dependency graph, so most projects got nothing. One more change here.

**Verify.** The auto tests stage runs the tests for what the turn touched, not the whole suite. A stage that cannot run here was reported as a stage that failed. A failed build goes to the model instead of waiting to be clicked. One more change here.

**Index.** The embedder can be chosen, and the choice can be handed back. The embedder's API key stops being written to a plain-text file. Switching project cancelled the index and started nothing in its place.

**Marginalia.** Decay is noticed by the turn that causes it. Two of the seven sections were written, counted, and never read. The feature has a name.

_50 smaller changes across updater, lsp and rewind; 15 internal changes._

### Everything in this release

- **changelog**: a release note somebody reads, instead of every commit in a row
- **updater**: release notes live on the site, the card moves left, and the picker stops waiting on the network
- **updater**: the update is an announcement in the corner, not a glyph beside your email
- **logging**: nine of this machine's fourteen error lines were one typed path
- **agent**: a tool call the provider threw away was reported as a finished turn
- **brain**: the project map was presented as present tense, and it is a snapshot
- **sessions**: a chat never recorded its own mode or model, so coming back put you in someone else's
- **file ops**: a diff cut off ON its divider was told it forgot the closing marker
- **audit**: the harness measured its own bill and could not say why it moved
- **screenshot**: the design loop's eyes captured the page before it had rendered
- **web fetch**: the tool promised clean Markdown and handed the model a JavaScript bundle
- **download**: a server that goes quiet mid-download had nothing to end it
- **providers**: the model picker and the key dialog could both wait forever
- **embedders**: four outbound calls with no deadline, on three paths that are not background work
- **lsp**: the outline that pays for the read budget never arrived for anything but TypeScript
- **dev servers**: the prompt kept offering a URL for half an hour after the server died
- **file-ops**: architecture rules were checked on every write and then discarded
- **verify**: the auto tests stage runs the tests for what the turn touched, not the whole suite
- **pulse**: the dashboard printed "$0.00 today" for a setup it had no prices for
- **toast**: one rejected API key raised three notices, two of them the same one
- **chat**: the harness message showed up as a user bubble after a restart, and its turn opened before the last one closed
- **file-ops**: the post-write syntax check called correct CSS and HTML broken
- **verify**: a stage that cannot run here was reported as a stage that failed
- **design skill**: "try again" returned the same structure, because six of nine axes could not move
- **verify**: a failed build goes to the model instead of waiting to be clicked
- **transcript**: three skill tools printed their own id instead of what they did
- **reanchor**: the SEARCH repair asked for a key this machine does not have, and gave up before it started
- **prompts**: two maps of the same repository, and the worse one was in the expensive half
- **file-map**: the workspace map spent its budget by layout accident, not by where the code is
- **file-ops**: a windowed read counted as reading the whole file, and a write then destroyed the rest
- **cli+docs**: /perms wrote a permissions file nothing has ever read
- **trim-output**: a trimmed test failure told the model what broke and never where
- **file-ops**: a block that matched on its first and last line was reported as a spacing difference
- **telemetry**: the tool-reliability hint was an average of ten models, read by one
- **permissions**: a deny rule read the first two words of the command and nothing else
- **privacy**: OpenRouter and Groq keys were the two this app ships that the redactor let through
- **file-ops**: a SEARCH miss teaches its own fix instead of a count
- **snapshots**: the safety net I added one commit ago was the first thing the cap would drop
- **restore**: the two restore paths that overwrote your tree with nothing to return to
- **rewind**: the confirm says what the rewind will change, not how big the snapshot is
- **index**: the embedder can be chosen, and the choice can be handed back
- **context**: the meter said "16% used, calm" at the moment the harness compacted
- **compactor**: auto-compact had no absolute ceiling, so a 1M-window model never compacted at all
- **lsp**: the app says which languages the agent is editing with nobody checking
- **verify**: the agent's own post-turn typecheck reaches the screen for the first time
- **rewind**: double-Esc threw away your own edits and called it "Restored to turn N"
- **index**: the embedder's API key stops being written to a plain-text file
- **index**: switching project cancelled the index and started nothing in its place
- **tools**: a whole-file write no longer destroys an edit made while the agent was reading
- **agent**: a stuck turn spends its last pass on the account, with nothing left to fail with
- **settings**: the codebase index says whether it can work, not just how big it is
- **terminal**: ask for a command, in the shell that is actually open
- **tooling**: the test sweep killed the user's screenshot tool, and a parent cannot be younger than its child
- **timeline**: a getItemKey written inline repriced the whole conversation on every chunk
- **composer**: a missing API key is said before the message is typed, not after
- **plan**: the plan memo was keyed on the one thing every chunk replaces
- **cli**: the prompt promised bash and the CLI ran cmd.exe
- **agent**: a mode refusal offered the model a remedy only the user can perform
- **agent**: a long turn is told what it has cost
- **agent**: the loop guards compared arguments, and the model was changing arguments
- **cli**: a tool that cannot work is not offered
- **site**: Marginalia gets a section, not a tile
- **evals**: the pitfalls section can finally be measured
- **marginalia**: decay is noticed by the turn that causes it
- **marginalia**: two of the seven sections were written, counted, and never read
- **marginalia**: the feature has a name
- **brain**: the pill belongs to a repository
- **brain**: every section needed git or a dependency graph, so most projects got nothing
- **settings**: About reported a version nobody had been running since 0.1.0
- **brain**: the repository, distilled once, so the model stops looking for it
- **evals**: the harness measures money and seconds, on a real repository
- **rail**: a path printed under a name it does not have, and a count nobody took
- **workspace**: a cloned repository never reached the sidebar
- **timeline**: the list guessed every row's height, and the guess was the stutter

# Changelog

## v0.4.2 — 2026-09-14

### Features

- **git+github**: the wiring around the work, and the surfaces that report it
- **markdown**: the interface draws the marks, and the table stops being a grid
- **transcript**: a message with a picture in it shows the picture
- **skills**: an auditor that asks whether a system exists, and emphasis that has somewhere to lift from
- **evals+cli**: a task that measures whether the model reaches for a skill, and a CLI path that can see one
- **skills**: the bundled skills were shipped and never loaded, and there is now a design skill worth loading
- **transcript**: one preview of an edit, one row for a retried step, and an eye that watches the work
- **presence+sidebar**: the status says what the agent is doing, and the account row says the plan

### Fixes

- **markdown**: a bold sentence is emphasis, not a heading
- **turn**: a paused turn keeps its receipts, the steps read as steps, and the sweep rests
- **transcript**: a question is not a step, and a step that cannot open stops offering to
- **run**: reasoning stays where it happened
- **run+search_code**: order, duplicates, arrival — and code search that needs no credits
- **turn**: the fold stops flapping, and nothing lands over an answer still arriving
- **run**: one header per step, reasoning with the work, and no line that vanishes
- **run**: the dock looped forever, the fold snapped shut, and the swap becomes a reel
- **providers**: an image the user attached was not representable, so nobody sent it
- **composer**: the provider says whether a model sees, and it was being ignored
- **transcript**: a report the model tidied up after was filed under Worked for
- **agent+inspect**: a tool call nobody answered killed the conversation
- **live preview+composer**: the follower sat out the thinking, and the mode pill wore a plate
- **transcript**: a retry with a different command is still the same step
- **harness**: a cut-off argument is refused, a capital letter is not a secret, and a near-miss tool name is named

### Performance

- **renderer**: a streamed delta stops re-rendering the whole turn


## v0.4.1 — 2026-09-13

A paste that arrived twice, a terminal that came back blank, and one look for
every menu in the app.

### The terminal

- One right-click pasted the clipboard twice, the second copy arriving about a
  second later on its own. Every terminal program asks for mouse tracking, and
  once it is on, the right button was reported to the program — which answers a
  right-click by pasting the clipboard itself. Two pastes for one click. The
  right button now stops at the panel and never reaches the program; measured
  against a bare pty, where the click alone inserted the clipboard with nothing
  pasted by us.
- Pasting goes through the terminal's own paste path, so text arrives wrapped
  as a paste rather than as a burst of keystrokes. A program that reads it as
  typing has to guess where the paste ended, and guessing is what made the
  same text land a second time.
- A program that copies something now reaches the system clipboard. It would
  announce that it had copied and nothing was there — the sequence it uses to
  hand text to the terminal had no handler. Reading the clipboard back is
  refused: anything that can print to a terminal could otherwise ask what you
  last copied.
- Switching to another terminal and back left the pane blank with a stray block
  in the corner, until selecting text brought it back. While a tab is hidden it
  has no box to draw into and the GPU renderer keeps nothing for it; returning
  now rebuilds and repaints.
- The session column is as wide as its longest name instead of a fixed width
  that left a short name in a field of nothing. The toolbar separates what you
  do to the shell from what you do to the panel. Right-clicking a session opens
  its actions: new, restart, send output to chat, clear, close others, close.

### One menu, everywhere

- Every dropdown, popover and right-click menu was drawing its own surface —
  five greys stacked on a grey window in the worst of them. They now share one:
  a single ground, one hairline, the theme's own shadow, labels in full ink,
  icons a step behind, and the same quiet hover the rest of the app uses. It
  resolves through theme tokens, so light and high-contrast get their own
  answer rather than a dark one with the lights turned up.
- Settings joined it. The left column sat on a lighter ground than the pane
  beside it and read as a pale block; it shares the pane's ground now, with the
  hairline doing the separating, and its names are legible at rest instead of
  looking disabled.

### Discord

- The presence card carried a "View Repository" button pointing at whatever
  remote the open project had — a private repository handed to everyone on a
  friends list. It is one button to the product site now, and the app no longer
  reads the git remote for presence at all.

## v0.4.0 — 2026-09-13

Accounts. Signing in is optional, carries your plan between machines, and
never sees your code — and the tiers stopped charging for things that run on
your own computer.

### Accounts

- Sign in from Settings → Account, or from the one optional step in
  onboarding. The app shows a code, your own browser approves it, and a
  license comes back. There is no password field in the app and no embedded
  web view: the sign-in page renders in a window with an address bar, which is
  the only place a person can check who is asking.
- The app knows who you are — name and avatar from Google, fetched once in the
  main process and stored locally, because the renderer refuses remote images
  and a profile picture is not worth widening that policy for.
- Signed out, the settings rail showed a hardcoded email address — a
  placeholder from development, shown to everyone who installed the app. It now
  says it is not signed in and offers the tab that changes that.
- Licenses run thirty days and renew themselves every twelve hours, quietly. A
  revoked device stops working within a day rather than within a year; a
  laptop that is offline for a fortnight opens anyway.
- vellumcode.com/account is a dashboard: your plan, your devices with what
  each one's license is doing, and a history of what has happened to the
  account — with no IP addresses and no browsers in it, because that answers
  what happened to your account and not where you have been.

### Plans

- Free, Pro and Max. Every tier reaches every provider and every model with
  your own keys, and no tier limits how much you use them.
- The old entitlements gated the fleet, the codebase map and the reviewer —
  three things that run on your machine against your key. Charging for local
  compute is charging for nothing, so the fleet's Pro lock is gone. What the
  paid tiers will sell is the part that costs something to run: settings and
  memory following your account between machines, a chat archive, a relay to
  your own `vellum serve`, and the controls an organisation asks for.
- Nothing is on sale yet, and the plan cards say so rather than offering a
  button that does nothing.

### Fixes

- The branch pill's caret was drawn across the model picker's mark. Each pill
  sits in its own positioned wrapper, and a flex item will not shrink below its
  content unless told to — so the bar shrank past them and the overflow landed
  on the neighbour.
- The terminal kept fragments of scrolled-away lines in its left gutter. The
  GPU renderer paints only the rows it believes are dirty, and neither a scroll
  nor a resize leaves the canvas cleared underneath.
- The rail could take more width than the conversation beside it on a restored
  window. Its ceiling is a share of the space now, not whatever is left above a
  floor.
- Bypass wore a warning-coloured icon on the composer and a plain one in the
  menu below it. One ink for every tier, and the mode menu sits a step darker
  than the surface it opens over.

## v0.3.2 — 2026-09-13

Settings rebuilt around what each preference affects, the dialogs stopped
being see-through, and the browser tool learned to stop a server.

### Settings

- Preferences are grouped into panels that say what they govern. The window
  was one column where Language and Hardware Acceleration were the same row
  with the same control, and every row carried two lines that mostly restated
  its own label. The explanation lives on the group now; a row keeps its own
  line only where the label genuinely is not enough — a pending restart, say.
- The rail is a jump list: no pills, no fills, names at 13px with their icons
  held right down, and the mark against the one you are reading grows into
  place rather than blinking between rows.
- Find moved to the foot of the rail. At the top it read as a fifteenth
  destination; over the content it pushed each tab's own title down a row.
- Five tabs wrapped themselves in a second scroll container inside the pane's
  own, which is why Permissions showed a scrollbar floating mid-pane with its
  content squeezed beside it. Marketplace carried its own width and padding
  too, so the Plugins tab had two left edges.
- The modal is 980x780 rather than 1120x960, and the panels fill the pane.

### Dialogs

- The six settings dialogs were built on a class that is deliberately
  transparent inside the settings modal, so the form had no surface at all —
  the search field and the empty state behind it read straight through it.
- Making them opaque exposed the next one: the modal paints every input
  transparent, which is right on the pane and left the dialog's own fields as
  labels floating over nothing.
- The scrim covers the whole settings window now, rail included. It used to
  resolve against the tab that opened it and cut off square at the rail.

### Tools

- `execute_command` declared `command` unconditionally required, so
  `background: "stop"` — which acts on a session id and has no command to
  give — was refused before it ran. The model worked around it by sending
  `echo stop`, which stopped nothing.
- A 1264px screenshot was being resampled to 1200: a 5% cut that saves no
  meaningful image tokens and softens exactly what a design loop is reading.
  Captures near the budget are sent as they are.

### The window

- The rail's width ceiling comes from the window. A 700px rail is right
  maximized and ruinous restored, where it left the centre column 410px; the
  stored width is clamped for display and never rewritten, so maximizing
  gives back the rail you chose.
- The terminal can take the whole centre column — drag its top edge,
  double-click the handle, or use the new maximize button. Binding a
  workspace or starting a new chat puts the composer back.
- A numbered list in the transcript reads as steps: items sat closer together
  than the lines inside one of them, so a six-step answer came out as one
  paragraph with numbers scattered through it.
- The branch pill gives up its width first and earlier, and the controls
  beside it stop compressing into ovals.
- The context dropdown had no border at all — it named a colour token that
  does not exist, which makes the whole declaration invalid.

## v0.3.1 — 2026-09-13

The seeing agent could not see, the browser it drove was not the one you were
looking at, and the model table named two models that no longer answer.

### The agent can look at its own work

- `take_screenshot` ran every URL through the SSRF rule written for `fetch`.
  There are exactly two things a design loop ever screenshots — a file the
  agent just wrote and a dev server it just started — and both were refused,
  so the loop was blind by default on every machine. A new guard opens on
  evidence: `file://` only inside the workspace, through the same containment
  check every file tool uses, and loopback only on a port this app watched a
  process bind. Cloud metadata, private ranges and a port nobody started stay
  refused, and a refusal now says what to do instead.
- Screenshots reached the model on Anthropic and nowhere else. Chat
  Completions has no place for an image inside a tool message, so five of
  seven providers silently dropped them while the tool text said "the
  screenshot is attached". A vision model now receives them as a follow-up
  message; a text-only model is told they were dropped instead of being
  invited to judge a picture it never got.
- One `browser` tool replaces `browser_navigate` and `browser_screenshot`, and
  it drives the app's own Browser tab rather than a hidden window — the model
  used to report opening a page you could not see. It can also click, type,
  press, scroll, read and wait now; the registry went from 18 tools to 17.

### Models

- DeepSeek's catalogue named `deepseek-chat` and `deepseek-reasoner`. Both are
  retired: the API serves `deepseek-flash` and `deepseek-v4-pro`, which
  therefore arrived wearing a 32K window and a price of zero.
- Context windows, prices and capabilities now come from a live catalogue
  instead of a hand-typed table, with the static table as the fallback for
  anything it does not carry. Every direct provider's `/models` answers with
  bare ids and nothing else, which is why the facts went stale in silence.

### The window

- Eight named menus are back in the title bar. File / Edit / Selection / View /
  Go / Run / Terminal / Help had been folded into one anonymous ellipsis.
- Back and forward over chat history return beside the sidebar toggle, the
  crumbs sit at the centre of the bar, and the bar is 34px rather than 38.
- The permission menu drops from its pill instead of opening upward, with
  icon-led rows and two or three words each. The approval prompt lost four of
  its five weights of chrome.
- A chat with no project no longer files its sandbox under Repositories — the
  sidebar was filling with folders named after chat ids. Existing ones are
  cleaned up on launch.

### The terminal

- Sessions sit in a column beside the terminal and carry their names, instead
  of numbered pills saying "1 2 3" about three identical things.
- Dragging the top edge follows the pointer. The panel's height transition was
  restarting on every mouse move, so the edge chased the cursor the whole way.
- A terminal no longer opens onto a stack of old prompts. A resize that changed
  nothing still raised SIGWINCH, the shell redrew its prompt, and that redraw
  went into the buffer the next attach replays.

### The transcript

- Screenshots are one grid at one aspect ratio, with no truncated `file://`
  path under each. Opening one shows the full-resolution capture rather than
  the downscaled copy the model was budgeted.
- BEFORE / AFTER is gone. It labelled the first and last image of a turn as two
  states of one page, which nothing in the data supported.
- The run folds under "Worked for" when the model stops working and starts
  explaining, rather than after the last word of the answer.

## v0.3.0 — 2026-09-13

Thirteen modes became three, the window stopped opening edge to edge, and the
product got a site with a changelog on it.

### Three modes, not thirteen

A mode is one thing structurally: the capability set the tool list is filtered
against. Counted that way the thirteen collapsed to four, and nine of them were
another mode's permissions wearing an adjective — `architect` and `reviewer`
could do nothing `ask` could not, `investigator` was `debug`, `slow` and `story`
were tone rather than capability.

- **agent**, **design** and **ask** survive. Each differs in what the agent may
  actually do or in the protocol it must follow: everything, the seeing loop,
  read-only.
- `/ask` exists now. Two of the thirteen were reachable from the composer;
  three of three are.
- A chat saved with a retired mode opens in Agent rather than crashing — every
  lookup goes through one resolver now, which is what `getMode` was for and
  what nothing was calling.
- Settings' Agents tab was two jobs under one word: the MODE a chat runs in and
  the SUBAGENT `new_task` dispatches to. It is the subagent catalogue now —
  `general-purpose`, `explore`, and whatever is in `.vellum/agents/`.

### The window and the first run

- The window opens at **1320×860**. The comment above the old numbers described
  a three-column IDE — file tree, editor, chat — that has not existed for
  months; on a 1488-wide display it opened nearly edge to edge.
- The first-run column is 860px rather than 560, so the three cards have copy in
  them instead of two words each.

### Settings

- The provider key fields read "🔑nthropic key". The `pl-8` those inputs carried
  never applied — the stylesheet loads after Tailwind's utilities and its
  `padding` shorthand beat the longhand — so the icon sat on the placeholder.
- The left rail is 200px rather than 240. Eighteen short words did not need a
  wall, and the 40px went to the pane that did.

### Fixes

- A turn holding an unanswered question said it had finished.
- A new chat showed git info for a project nobody had opened.
- The test-run survivor sweep did not guard on Linux at all: it looked for a
  dead parent, and Linux reparents orphans to init, which is alive.
- Two e2e assertions were censuses of things that had moved, and the two
  self-hosted runners shared one Electron cache they are not safe to share.

### vellumcode.com

The site is a Next.js app now, with a **/changelog** page rendered from this
file — so the page and the release script cannot disagree — and it is deployed
behind Caddy under systemd rather than served as three static files.

## v0.2.0 — 2026-09-10

Two hundred and twenty commits since v0.1.62. The agent got smaller and more
honest, the transcript got readable, and updates now come from our own feed.

### The tool surface: 118 became 16

A long tool list does not sit quietly in the model's context — it competes for
attention, and past about twenty definitions the model starts picking a
plausible wrong one or inventing a name. Thirty-four of ours were shell
wrappers, and a model drives a shell from training rather than from sixteen
descriptions it has to read first.

- The git, gh, npm, tsc, eslint, format, LSP, snapshot, memory and index tools
  are gone. `execute_command` replaced all of them.
- `search_code` works with no key of anybody's: the embedder now follows the
  keys that exist instead of defaulting to one nobody had.
- `read_file` returns a window with a map — 500 lines plus the file's symbol
  outline — instead of a 17,000-token dump.
- `update_plan` came back, because the harness could not see a plan written in
  prose. The transcript row is the tool call.
- `sessions` lets a chat read and message the app's other chats.
- A registry test fails above twenty tools, so adding one back is a decision
  rather than a side effect.

### The transcript reads like a record of work

- One line per step, folded into a run with a sentence that says what happened:
  "Ran 3 commands (1 failed), read 2 files".
- Repeated calls collapse into one row with a count, and a repeat that was
  failing is marked — the loop is the finding.
- Short thoughts ride as a chip on the step they led to; long reasoning keeps
  its words.
- A run past eight steps windows down, and Inspect opens the whole truth in
  the rail.
- The plan docks over the composer; the answer stands before the receipts.

### Updates come from our own feed

- The updater reads `updates.vellumcode.com` rather than a public GitHub repo,
  which keeps real client IPs in the logs and lets the feed file carry
  `no-store` while installers stay immutable.
- Release notes travel inside the feed, so the update modal is never blank.
- CI dropped macOS — ten times the minutes for an installer Gatekeeper blocks —
  and the Linux checks moved to a self-hosted runner.

### The CLI is a real package

`npm i -g vellum-code` now works: the published package ships a bundle, because
Node refuses to strip types under `node_modules`. `vellum task` gained the
subagents it was missing, and background commands work without a terminal
emulator.

### The model is told the truth more often

- One behaviour contract written three ways — terse for Claude, explicit for
  OpenAI, spelled out for open-weights models.
- The system prompt splits into a cacheable half and a per-turn half, so the
  ~4,100-token prefix stops being re-evaluated every turn.
- A tool call the model *typed* in its chat template's syntax now runs as the
  call it is.
- A SEARCH that matches twice edits nothing and says so; a failed SEARCH says
  where the file actually differs; CRLF checkouts match.
- A model repeating itself is stopped instead of streamed for an hour.
- Edit-time diagnostics for every language with a server, not just TypeScript.
- Compaction prunes on an absolute token floor, not only a fill ratio, and
  hands its casualties to the read-before-edit tracker.

### Fixes worth naming

- A rebuilt agent came back with no memory of the conversation — a model switch
  made it answer as if the chat had just begun.
- Stopping a background session left its process running, so a dev server kept
  its port after the tool said it was stopped.
- A search engine's bot challenge was read as an empty web, and the agent gave
  up and guessed a URL.
- A project folder that is gone says so instead of throwing.
- Every project-less chat gets its own sandbox instead of sharing one folder.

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
