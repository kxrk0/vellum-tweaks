# AGENTS.md — vellum-code

**Vellum Code** is an agentic coding companion: a standalone Electron app (the
Hub UI). Its headless half, `vellum serve`, runs the same engine on a remote
runner; there is no interactive CLI and no new command is added. MIT, Windows / macOS /
Linux, multi-provider (BYOK — your keys, your machine), MCP-native,
local-first with no Vellum server anywhere in the request path.

This repository is the whole product. There is no sub-project.

## Where the truth lives

**`CLAUDE.md` is the authoritative guide** — the full subsystem map and the
rules that bite. Read it first. The reason behind a decision that looks odd is
in `docs/engineering-log.md`, under the same heading.
Where the work stands right now — what is unreleased, what is blocked, how to
resume — is `docs/handoff.md`; read it at the start of a session.

This file deliberately does **not** repeat that map. A second copy of the same
document is a second copy to rot, and this one did: it went on describing 118
tools long after the registry was cut to its current size. What follows is only what a session needs
before it touches anything.

> Both files are loaded into this app's own system prompt when the workspace is
> this repository. Every line here is paid for on every turn — write for the
> agent that has to act on it, not for a reader browsing GitHub.

## Commands

| Script | What it does |
|---|---|
| `npm run dev` | electron-vite dev — renderer on `:5173`. **Renderer changes hot-reload; main-process changes need a restart.** |
| `npm run typecheck` | `tsc --noEmit` × 2 (`tsconfig.node.json`, then `tsconfig.web.json`). The authoritative correctness check. |
| `npm run lint` / `lint:fix` | ESLint over `.ts`/`.tsx`. |
| `npm test` | Main + shared, node env. Goes through `scripts/run-tests.mjs`. |
| `npm run test:web` | Renderer, jsdom. **A renderer test run under the default config fails — there is no `localStorage`.** |
| `npm run eval -- --provider <p> --model <m>` | Score the agent on `evals/tasks.json`. Deterministic checks only. Baselines live in `evals/BASELINE.md`. |
| `npm run build` | typecheck → `electron-vite build` → `out/`. |
| `npm run build:win` / `:mac` / `:linux` | Installers into `release/`. |
| `npm run release` | changelog → build → installer → `publish-release.mjs` (feed + archive + site deploy). |
| `npm run check:i18n` | Fails on a hardcoded UI string in a component with no dictionary import. |
| `npm run check:contract` | The shared API contract. |
| `npm run check:bundle` | Renderer bundle budget. |
| `npm run check:deps` | Dependency hygiene: every main/preload import is a clean production dependency. |

Single test file: `npx vitest run <path>` (add `--config vitest.web.config.ts`
for anything under `src/renderer`).

## The rules that bite

**Releases move in the third number.** The line is `0.4.x` and the next
release is the next third number, climbing like a build number —
`package.json` is where the current one is, not this sentence. A minor bump says the
product became a different thing and has to be typed out —
`VELLUM_MINOR=1 npm run release`. `assertVersionStep()` in
`scripts/publish-release.mjs` refuses the jump otherwise, before anything is
uploaded.


**A new IPC call touches four files, and type-check catches none of them.**
The constant in `src/shared/ipc-channels.ts`, the handler in `src/main/ipc/`,
the bridge in `src/preload/index.ts`, and the hand-written signature in
`src/renderer/src/lib/host.ts`. Miss the last one and it fails at runtime.

**The tool registry has a ceiling.** `registry.test.ts` fails above twenty tools
and on any `git_*` / `gh_*` / `npm_*` / `format_*` name. The registry once held
118; that is why selection got worse, not better. Adding one back is a decision,
not a side effect — and the first question is always "why can't the shell do
this?".

**A tool name is `^[a-zA-Z0-9_-]{1,64}$`, everywhere.** Providers enforce it over
the WHOLE tools array, so one illegal name fails the turn, not the call — a
dotted MCP name answered every DeepSeek request with HTTP 400. MCP, plugin and
skill names all go through `sanitizeToolName` (`tools/tool-name.ts`); MCP names
are `mcp__<server>__<tool>` and resolve back through the live list, never by
splitting the string.

**MCP config is TWO files, merged.** `userData/mcp.json` is the user's own and
`<root>/.vellum/mcp.json` is the project's, project winning a name clash; each
entry is written back to the file it came from. A credential is named there
(`${secret:<key>}`) and resolved at spawn — never inlined, because the project
file is committed.

**Every registered tool needs a mark.** `TOOL_ICONS` in `ToolCallCard.tsx` is
hand-mirrored from the registry; a name missing from it silently wears the
`read_file` glyph. `registry.test.ts` now guards it.

**Every user-facing string goes through `src/renderer/src/i18n`.** Eleven
dictionaries, and `i18n.test.ts` requires each to carry exactly the keys `en.ts`
has. A missing key renders itself; it never throws.

**`ModeId` is mirrored in four places** — `agent/modes.ts`,
`shared/types.ts`, `renderer/src/lib/types.ts`, and `cli/types.ts`. The
fourth is not a mirror: it NARROWS to `ask | agent | debug`, the ones the CLI
can run, because `design` needs the browser tools that host strips. It declared
`plan`, `agent-yolo` and `multitask` until 2026-09-19 — none of which exist,
and `getMode` answers an unknown id with the DEFAULT, so `/plan` said plan
and ran the agent in agent mode.

**Read before edit.** Both write tools refuse a file the model has not read this
session. That refusal is the invariant working, not a bug.

**A rebuilt agent replays its chat's history.** `ensureAgent()` is the one place
an agent is born, and it loads the transcript there. Anything that drops the
agent — a model switch, a key change — depends on that.

**State is scoped to a folder or to a conversation, and something has to clear
it.** Folder-scoped stores are cleared together in `useChat.setWorkspaceRoot`;
conversation-scoped ones are re-seeded on `activeChatId` (preview sources, the
context gauge, compaction state). A store keyed BY chat id needs neither. When
you add state that describes one of the two, add it to that list — every bug of
this shape has been the same bug: a panel still showing the place you left.

**Fail loudly or fail soft, never silently wrong.** A tool that cannot do its
job says which of "nothing found" and "I was refused" happened; they mean
opposite things to the model. Same rule for the transcript: a count, a duration
or a status the harness is not sure of does not get invented.

## Traps

- `npm test` runs under a wrapper with a hard wall clock and a survivor sweep.
  A test that leaves a process behind makes the whole run exit 1 **after** every
  test passed — the message names the process.
- `better-sqlite3` is built for Electron's ABI, so a plain `node` script cannot
  open the app's database. Use `node:sqlite` if you need to read it.
- A dev run keeps its data in `%APPDATA%\vellum-code-dev`; the installed app
  uses `%APPDATA%\vellum-code`. Different worlds — a bug reproduced in one may
  not exist in the other.
- The shell on Windows is Git Bash. `/tmp/...` paths resolve differently for the
  Windows `node` binary; prefer project-relative temp paths when piping between
  the two. It is also what the AGENT gets, and the system prompt now says so:
  cmd.exe syntax there does not fail cleanly — `2>nul` writes a file called
  `nul` into the repository.
- A heredoc in this shell eats backslashes. Write patch scripts with the Write
  tool: a `\n` inside one arrives as a real newline and breaks the file you
  are patching. This very bullet was written with a heredoc and lost its own
  `\n` for weeks — the warning was the bug.

## Don'ts

- No premature abstraction — three similar lines beat a wrong abstraction.
- No defensive bloat — validate at boundaries, not everywhere.
- No half-shipped work — finish it or don't start it.
- No comments that narrate *what*; only ones that record a non-obvious *why*.
- No backwards-compat shims unless asked, and no `// removed` markers.
- Edit over write; delete fully rather than commenting out.
- Security is not negotiable: no command injection, no path traversal, no SSRF.
- Fix the cause, not the symptom — and never weaken a safety check to get there.
