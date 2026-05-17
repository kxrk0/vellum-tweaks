# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this repo actually is

The directory is named `OptimizeToday`, but it holds **two unrelated Electron products under the "Vellum" brand**. They each have their own `package.json` / build / tests — always run npm commands **from the relevant project directory**.

| Path | Project | What it is |
|---|---|---|
| `.` (repo root) | **`vellum-tweaks`** (`package.json#name`, v0.22.x) | "Vellum Tweaks" — a Windows 11 PC optimization/tweaks toolkit. Requires admin; modifies registry & Windows services; backs up `.reg` before each tweak. Auto-update via `electron-updater` against a self-hosted server. |
| `vellum-code/` | **`vellum-code`** | "Vellum Code" — an agentic AI coding assistant (multi-provider, MCP-native, SQLite chat persistence). **This is the actively-developed app.** Its `README.md` says "for VSCode" — that's stale; it is now a standalone Electron app. |

Other notes on repo state:
- The entire `vellum-code/` directory is **untracked** in git (never `git add`ed). The root `vellum-tweaks` also has substantial untracked work-in-progress under `src/main/`.
- No CI, no git hooks anywhere. `vellum-code/` has a working ESLint config (`.eslintrc.cjs`); the root `vellum-tweaks` `lint` script has **no config and will fail** until one is added.
- `scripts/release.py` is the release pipeline for the **root `vellum-tweaks` app only** (not `vellum-code/`): it bumps `package.json`, builds the NSIS installer, uploads update artifacts, and deploys the marketing site. Treat it as a production action — don't run it unless asked.

## Commands

Both Electron apps (`vellum-tweaks` at the root, and `vellum-code/`) use `electron-vite` + `electron-builder` and share these:

- `npm run dev` — electron-vite dev server (renderer on port 5173, frameless window).
- `npm run typecheck` — runs `tsc --noEmit` twice: `tsconfig.node.json` (main + preload + shared) then `tsconfig.web.json` (renderer + shared). This is the authoritative correctness check.
- `npm run lint` — `eslint . --ext .ts,.tsx`. (Works in `vellum-code/`; not yet configured at the root.)
- `npm run build` — type-check then `electron-vite build` into `out/`.
- `npm run build:win` — full Windows NSIS installer into `release/`.

**`vellum-code/` only** (`cd vellum-code` first):
- `npm test` — Vitest in **node** env; picks up `src/main/**` and `src/shared/**` tests. Renderer tests are excluded here.
- `npm run test:web` — Vitest with the **jsdom** config; this is the one for `src/renderer/**` tests (running renderer tests under plain `npm test` fails — no `localStorage`).
- `npm run test:e2e` — Playwright (`e2e/app.spec.ts`).
- Single test file: `npx vitest run <path/to/file.test.ts>` (add `--config vitest.web.config.ts` for renderer tests). Single test by name: `... -t "test name"`.
- `npm run lint:fix` — eslint with `--fix`.

**Root `vellum-tweaks` only:** `npm run build:win` → `release/Vellum Tweaks-Setup-{version}.exe` (+ `latest.yml`, `*.blockmap`). Release/deploy tooling lives in `scripts/` (`release.py`, `deploy.ps1`, `vds_*.py` for server provisioning).

## Shared architecture (both Electron apps)

Standard Electron three-process layout:

- **`src/main/`** — Node side. `src/main/index.ts` is the entry: single-instance lock, frameless window, `electron-log` rotating logs, and a series of `registerXHandlers(...)` calls that wire up each subsystem's IPC. Domain logic lives in subdirectories.
- **`src/preload/index.ts`** — `contextBridge.exposeInMainWorld('api', { ... })`. `nodeIntegration: false`, `contextIsolation: true`. The renderer reaches the main process exclusively through `window.api.*`.
- **`src/shared/`** — `ipc-channels.ts` (the `IPC` object: all channel-name constants, grouped by subsystem) and `types.ts` (DTOs shared across the IPC boundary). Both processes import from here. Path alias `@shared/*`.
- **`src/renderer/src/`** — React + Tailwind + Zustand stores. Aliases: `@renderer/*` → `src/renderer/src/*`, `@shared/*` → `src/shared/*` (and in `vellum-code` also `@/*` → `src/renderer/src/*`). Renderer code must never import `electron`/`fs`/`child_process` directly.

## `vellum-code/` — the AI assistant

### Agent loop (main process)
`src/main/agent/agent.ts` is the core. `sendMessage(text)` pushes a user message, persists it, then `runLoop()` runs up to 25 iterations. Each iteration is one provider round-trip; the assistant message (text + `thinking` + `tool_use` blocks) is appended to in-memory history *and* persisted. If `stop_reason === 'tool_use'`, the tools execute, their results are appended as a `role:'user'` message containing `tool_result` blocks (also persisted), and the loop continues. `ask_followup_question` / `attempt_completion` are terminal tools (they stop the loop). Streaming progress is emitted as `AgentEvent`s.

- **Modes**: `src/main/agent/modes.ts` (`MODES` map — Ask / Plan / Debug / Agent / etc.); `toolsForMode()` gates which tools are available.
- **Compaction**: `src/main/agent/compactor.ts` auto-summarizes history when the context window fills (it can call `agent.replaceHistory()`).
- **Subagents**: `src/main/agent/subagent-manager.ts` — parallel child agents (run with no `chatPersistence` so they're isolated).

### Providers
`src/main/providers/` — the Anthropic message shape is **canonical**: `ContentBlock` is a union of `text` / `thinking` (with opaque `signature`) / `tool_use` / `tool_result`. OpenAI / Gemini / OpenRouter / Groq / DeepSeek adapters translate down on send and back up on receive. BYOK API keys are stored via `src/main/secrets.ts` (DPAPI-backed on Windows).

### Chat persistence
`src/main/persistence/chat-store.ts` (`ChatPersistence`) over SQLite — `src/main/persistence/db.ts` opens `vellum.db` in `userData` and runs the (idempotent) migration. Tables: `chats` (id, workspace_id, title, created, updated, provider, model, mode, archived) and `messages` (chat_id, role, content_blocks JSON, ts). `appendMessage()` writes one row per turn; `loadHistory(chatId)` returns `Message[]`. On session switch the IPC handler calls `agent.replaceHistory(loadHistory(...))` to re-hydrate.

The renderer-facing replay path: `chat-sessions:get-history` flattens `Message[]` → `HistoryTurn[]` (carrying `text`, `thinking`, and `toolCalls` with their results); `src/renderer/src/lib/history.ts` `historyToTurns()` rebuilds the chat store's `turns` array **and** the `toolCalls` map. Index-based turn operations (`Chat.Fork`, `Chat.EditAndResubmit`) must skip the `role:'user'` tool-result frames when counting user turns.

### Renderer chat UI
`src/renderer/src/stores/chat.ts` — `useChat` Zustand store: `turns: Turn[]` (`{kind:'user'|'assistant', turn}`), `toolCalls: Record<id, ToolCallView>`, plus mode/provider/model. `applyAgentEvent()` is the reducer for the `chat:agent-event` stream (each agent-loop iteration that closes spawns a *new* assistant bubble — reading order matches reasoning order). `ChatTimeline.tsx` virtualizes the turn list (`@tanstack/react-virtual`) and renders `MessageBubble.tsx` → `UserMessage` / `AssistantMessage` (which composes `ThinkingBlock` + `AssistantText` + `ToolCallSummary`/`ToolCallCard`). `src/renderer/src/components/hub/` is "Hub mode" — the project / chat-session sidebar (`HubSidebar`, `ProjectsSection`, `ChatRowList`, `ChatRowMenu`). IDE mode has the Monaco editor pane, file tree, terminal, diff overlay, etc.

### The renderer ↔ preload type contract (important gotcha)
The preload exports `export type VellumCodeApi = typeof api`, but **that export is unused**. The renderer types `window.api` against a **hand-written** `interface VellumCodeApi` in `src/renderer/src/lib/host.ts` (which has `declare global { interface Window { api: VellumCodeApi } }`). The hand-written interface has drifted from the real preload (extra methods, different signatures). Consequence: editing `src/preload/index.ts` does **not** get type-checked against renderer call sites — if you add/change a `window.api.*` method, update `host.ts` too.

### Big modular main
`src/main/` has ~50 subdirectories; each owns a subsystem and registers its IPC handlers from `index.ts`. Notable: `lsp/` (LSP host), `git/` + `gh/`, `mcp/` (MCP servers), `terminal/`, `diff/` (`DiffApprovalQueue` — file edits queue for user approval), `composer/`, `permissions/` (tool-approval queue), `index/` (vector store + `@codebase` retrieval), `dna/` (project fingerprint scan), `snapshots/`, `audit/` + `privacy/` (LLM audit log), `spend/`, `tools/` (the agent tool implementations + `registry.ts`), `hooks/` (user-configurable hooks), `settings/`, `setup/` (portable git, etc.). `src/shared/types.ts` is large — it's the contract surface for all of these.

## Root `vellum-tweaks` — the PC optimizer

- **Tweaks**: `src/main/tweaks/<category>/*.ts`. Each tweak is one idempotent file exposing apply / revert / check, built on a `registryToggle()`-style helper. Dangerous tweaks export the affected registry keys as `.reg` before applying; the "High" risk tier is flagged in the UI and bulk dialog.
- **PowerShell**: every PowerShell invocation goes through a single wrapper in `src/main/core/` (`-NoProfile -NonInteractive -ExecutionPolicy Bypass`, ~30s timeout with SIGTERM on hang, `windowsHide`). Renderer never spawns processes — all through IPC.
- **Other main subsystems**: `games/` (game-boost, GPU/NVIDIA overrides, prefs), `nvidia/` (display scaling), `network/`, `account/` (machine auth, DPAPI-stored credentials), `discord/`, `analyzer/`, `system/`, `updater/` (`electron-updater` against the generic provider in `electron-builder.yml`), `ipc/` (per-subsystem handler files).
- **Renderer**: React 18 + Tailwind + Radix primitives + Zustand + `react-router` (HashRouter). "Undo all changes" (Settings) reverts everything in one click. Bulk operations always require explicit user confirmation.
- **Runtime state**: logs at `%APPDATA%/vellum-tweaks/logs/main.log` (5 MB rolling ×5), backups at `%APPDATA%/vellum-tweaks/backups/`, applied-tweak ledger at `%APPDATA%/vellum-tweaks/applied-tweaks.json`.
- **CSP**: `default-src 'self'; script-src 'self'` — no inline scripts.
- See the root `README.md` for the full feature list and the auto-update server (nginx config, `scripts/release.py` flow, code-signing notes).

## Environment notes

- Dev shell on this machine is **PowerShell** (Windows). When piping command output to `node`, prefer project-relative temp files — Git-Bash's `/tmp/...` and a Windows `node` binary resolve that path differently.
- `tsconfig`s use `strict: true` + `noUncheckedIndexedAccess` but **not** `noUnusedLocals`/`noUnusedParameters` — unused-import cleanup is surfaced by ESLint (as warnings), not the type-checker.
