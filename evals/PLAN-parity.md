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

## 2. Agentic behaviour, closed against the evals
- Reasoning-only empty turn (gpt-oss): escalate the nudge on the second retry ("do not reason; emit the call"), measured on sandbox 2.
- Survey coverage: the recap says "the map lists M files, you have read N" when a task is a survey.
- Delegation asked for and not done: one nudge naming `new_task` at end_turn (same shape as the completion nudge).
- Per-family prompt tuning only where an eval moves.

## 3. Harness
- TTFT on the Pulse card and in `/pulse` (field exists since today).
- Prompt caching: send `cache_control` on Anthropic and observe `cacheReadTokens`; OpenAI-compatible providers report `prompt_tokens_details.cached_tokens` — surface it.
- Tool-output budget: when a tool's avg tokens/call exceeds a floor, the prompt says so once ("read_file averages 3k tokens here — read ranges").
- Stream-idle watchdog adaptive to the provider's observed p90 first-token time.

## 4. Design — quieter still
- Menu bar (File/Edit/…): last IDE chrome → one overflow menu on the brand.
- Composer: permission pill → icon + short word; model pill; send. Nothing else on the row.
- Welcome: headline + composer + one tip line. Suggested chips only when churn exists.
- Rail: icon strip labels on hover only; panel headers in mono caps.
- Every message-level colour audited: diff stat and failure icon remain the only colour in the transcript.

## 5. Ship
- e2e smoke: welcome → send → tool row → settled; run in CI.
- Release notes from the commits since v0.1.62; the release itself only on the user's word.
