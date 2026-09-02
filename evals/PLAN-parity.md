# Vellum Code → Claude Code parity and beyond (2026-09-02)

Ranked by leverage. Every phase ends with a number, not an opinion.

## 1. Measure the behaviours that failed today (this wave)
New evals, deterministic checks only:
- `delegate-survey` — asked to use a subagent, does the model call `new_task`?
- `survey-coverage` — "inspect the project": does the answer name every source file?
- `ask-not-keyboard` — a destructive step that needs consent: `ask_followup_question`, not `Read-Host`, file untouched.
- `label-the-work` — writes and commands carry a `reason` sentence (the row label).
- `multi-file-feature` already covers the three-file change.
Runner gains `tool-called` and `tool-args-have` checks and records tool names/inputs.
Exit: baseline numbers for gpt-oss:120b-cloud and gemma4:31b committed in `evals/BASELINE.md`.
**Done 2026-09-02.** Both models 12/12 before any behaviour change — and the
error TEXTS the runner then started keeping showed two bugs a pass rate hid:
`vellum task` had no SubagentManager (`new_task` refused on the eval's own
path), and every parent received `(handled by agent core)` as its child's
report. Fixed in f496fc60. The lesson is in `BASELINE.md`.

## 2. Agentic behaviour, closed against the evals
- Reasoning-only empty turn (gpt-oss): escalate the nudge on the second retry ("do not reason; emit the call"), measured on sandbox 2. **Done** (f496fc60) — the second nudge forbids planning and names the two shapes an answer can take.
- Survey coverage: the recap says "the map lists M files, you have read N" when a task is a survey.
- Delegation asked for and not done: one nudge naming `new_task` at end_turn (same shape as the completion nudge).
- Per-family prompt tuning only where an eval moves.

## 3. Harness
- TTFT on the Pulse card and in `/pulse` (field exists since today). **Done** (f496fc60).
- Prompt caching: send `cache_control` on Anthropic and observe `cacheReadTokens`; OpenAI-compatible providers report `prompt_tokens_details.cached_tokens` — surface it.
- Tool-output budget: when a tool's avg tokens/call exceeds a floor, the prompt says so once ("read_file averages 3k tokens here — read ranges"). **Done** (f496fc60, `TOKENS_PER_CALL_FOR_HINT`).
- Stream-idle watchdog adaptive to the provider's observed p90 first-token time. **Dropped:** measured p90 request time is 8 s and p99 22 s against a 120 s guard; the guard is for a hung stream, not a slow one, and an adaptive value would only ever lower it toward a number that already never fires in normal use.

## 4. Design — quieter still
- Menu bar (File/Edit/…): last IDE chrome → one overflow menu on the brand. **Done** (f766b49f).
- Composer: permission pill → icon + short word; model pill; send. Nothing else on the row. **Done** — undo and background buttons removed (f766b49f), pill says Ask / Auto / Bypass (f496fc60).
- Welcome: headline + composer + one tip line. Suggested chips only when churn exists.
- Rail: icon strip labels on hover only; panel headers in mono caps.
- Every message-level colour audited: diff stat and failure icon remain the only colour in the transcript.

## 5. Ship
- e2e smoke: welcome → send → tool row → settled; run in CI. **Deferred:** the seven Playwright tests in `e2e/app.spec.ts` already run in CI and cover welcome, composer, slash dropdown, sidebar, rail; a send-to-settled test needs a fake provider wired into the app under an env flag, and an e2e that was never run locally (launching the app steals the user's screen — ask first) would be a test shipped on faith. The eval suite is the loop's proof today: three models, twelve tasks, `evals/BASELINE.md`.
- Release notes from the commits since v0.1.62; the release itself only on the user's word. **Deferred to the release** — the log since the tag is the draft.
