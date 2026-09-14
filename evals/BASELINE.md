# Eval baselines

## 2026-09-14 (evening) — design-review retired, vellum-design is the design skill

`design-review` is gone. `vellum-design` replaces it: the same "constraints
first, numbers after" idea, rebuilt as a corpus (14 styles, 16 palettes, 16
type pairings, 12 motion presets, 32 rules, 8 icon sets) and five scoped
tools — `design_direction`, `design_search`, `design_system`, `design_audit`,
`design_contrast` — all Python, standard library only. The two skill tasks now
name it, and `skill-checks-hold` is scored by ITS auditor.

| Model | Passed | Wall (s) | Tool calls | Failed calls |
|---|---|---|---|---|
| `gpt-oss:120b-cloud` | 2 / 2 | 81 + 22 | 31 + 10 | 2 + 3 (12%) |
| `gemma4:31b` | 1 / 2 | 48 + 3 | 25 + 0 | 2 + 0 (8%) |
| `gpt-oss:20b-cloud` | 0 / 2 | 67 + 107 | 1 + 3 | 0 + 1 (25%) |

What the runs found, which is the reason to run them:

- **Every quoted path failed through the CLI shell.** `shell-runner` spawns
  `cmd.exe /d /s /c <command line>` with Node's default argv quoting, so Node
  re-quoted a string that was already a command line: `python "C:\…\audit.py"`
  reached python as a filename beginning with a quote — `Errno 22`, exit 2,
  every time. `windowsVerbatimArguments` on the two Windows spawns fixes it.
  This was never about the skill: it broke any quoted command the CLI ran, and
  the evals are what surfaced it. After the fix `gpt-oss:120b` went 1/2 → 2/2
  with its failing-call rate halved (25% → 12%).
- **The safe-value set refused a product's name.** `design_direction --seed
  "Sırt"` was rejected because the allow-list was ASCII letters, and the model
  spent four calls transliterating its way around a rule about shells. The set
  is `\p{L}\p{N}` plus `. _ : / # \ -` and a space now, with an explicit
  newline guard — no quote, `;`, `|`, `&`, `$` or backtick, so a value is still
  exactly one argument, in any alphabet.
- **The weak tier does not reach for the skill on its own.** `gpt-oss:20b`
  called nothing on `skill-checks-hold` (one tool call in 67s) and gemma4 made
  none at all on the tools task. Both tasks deliberately do NOT name the skill
  in the prompt — reaching for it is what is being measured — so these are
  model misses, not harness ones, and they are the number to beat.

## 2026-09-14 — skills the harness enforces

Two new tasks, `--only skill-checks-hold,skill-tool-reaches-the-model`, one run
each through `vellum task` on Ollama Cloud. Both are design tasks with no skill
named in the prompt; passing means the model reached for `design-review` on its
own, and — for the first — that the skill's OWN auditor exits clean on the page
it wrote. A MUST FIX finding fails the task no matter how the turn described
itself.

| Model | Passed | Wall (s) | Tool calls | Failed calls |
|---|---|---|---|---|
| `gpt-oss:120b-cloud` | 2 / 2 | 50 + 52 | 17 + 17 | 3 + 8 (32%) |
| `gpt-oss:20b-cloud` | 2 / 2 | 61 + 107 | 11 + 21 | 6 + 10 (50%) |
| `gemma4:31b` | 2 / 2 | 29 + 30 | 12 + 13 | 5 + 4 (36%) |

What the runs showed that no reasoning would have:

- **The first attempt failed, and usefully.** Before the fixes below,
  `gpt-oss:120b` scored FAIL on `skill-checks-hold` with 19 calls, 13 of them
  failing, and ended with *"The design-review skill needs scripts outside the
  workspace and cannot run here."* Two real defects, both invisible from
  reading the code:
  - A skill's directory sits outside the workspace, so `read_file` and
    `list_files` refuse it — correctly. The model read that refusal as the
    skill being unavailable and gave up. `run_skill`'s result now says the
    refusal is the sandbox working and names the two ways to run the scripts.
  - The scoped tool refused `src\styles\app.css`: the safe-value set had no
    backslash, on the one platform where every path has them. Added — the set
    still has no quote, `;`, `|`, `&`, `$` or backtick, so a value is still
    exactly one argument.
  After both: 17 calls, 3 failures, PASS.
- **Built-in skills were invisible to every eval.** `builtInSkillsDir()`
  resolved `<cwd>/resources/skills`, and the eval runs the agent in a scratch
  copy of the fixture — so the harness that exists to measure the skills could
  not see them, and neither could a `vellum task` run from any other directory.
  The CLI now declares `VELLUM_SKILLS_DIR`; the loader also walks up from its
  own module before falling back to cwd.
- **The three mechanisms are visible in one transcript.** `gpt-oss:120b` on
  `skill-checks-hold`: `run_skill` → eleven `update_plan` calls (the steps the
  tool now returns, put in the plan) → `design_audit` (the skill's scoped tool,
  which exists in no other session) → `skill_check` as the last event of the
  turn (the harness running the declared command itself).
- **Not measured here:** the other fourteen tasks were not re-run for this
  entry, so this is a baseline for the new surface, not a regression sweep of
  the old one.

`npm run eval -- --provider ollama --model <m>` over the 12 tasks in
`tasks.json`, headless through `vellum task`, scored by deterministic checks.
Numbers are one run each; a task that flips between runs is noted as such.

## 2026-09-02 — after f496fc60

| Model | Passed | Tool calls | Faults | Exits | Wall (s) |
|---|---|---|---|---|---|
| `gemma4:31b` | 12 / 12 | 49 | 0 | 4 | 73 |
| `gpt-oss:120b-cloud` | 11 / 12 | 62 | 2 | 1 | 124 |
| `gpt-oss:20b-cloud` | 12 / 12 | 78 | 1 | 7 | 298 |

- **Faults** are the harness's own tool failures (`errorKind` neither `exit`
  nor `refusal`). **Exits** are commands that ran and returned non-zero — the
  fixture's failing test, run on purpose, is the whole count.
- gpt-oss:120b's two faults are the same `replace_in_file` rejection twice:
  a diff with no `=======` divider. Its one miss (`multi-block-edit`) is a
  model miss — it edited `src/math.js` and the guard it wrote does not throw a
  `TypeError` for both functions; the same task passed on the previous run.
- gemma4 calls `new_task` exactly once for `delegate-survey` and gets the
  report in 5.6 s.
- gpt-oss:20b — the tier `explore` subagents run on — passes everything at
  about 2.5× gemma4's wall time and with the most non-zero exits: it runs the
  tests after every edit. Its one fault is a `replace_in_file` diff missing
  the closing `>>>>>>> REPLACE` line, on the 19-call `multi-file-feature`.

## `plan-the-work` — the thirteenth task (2026-09-02, after update_plan returned)

A three-part request; the prompt does not name the tool. Passing means all
three parts landed AND the model kept an `update_plan` list on its own.

| Model | Result | Wall (s) | Calls | `update_plan` calls | Faults |
|---|---|---|---|---|---|
| `gemma4:31b` | PASS | 14 | 17 | 4 | 0 |
| `gpt-oss:120b-cloud` | PASS | 52 | 22 | 6 | 1 (a SEARCH block that did not match) |
| `gpt-oss:20b-cloud`, run 1 | PASS | 115 | 42 | 16 | 4 |
| `gpt-oss:20b-cloud`, run 2 | FAIL | 103 | 23 | 9 | 4 |
| `gpt-oss:20b-cloud`, run 3 (parser accepts `name`) | PASS | 160 | 44 | 11 | 4 (all SEARCH blocks that did not match) |

- gemma4 called `attempt_completion` with one step still open, received the
  `[plan]` nudge, marked it completed and finished — the loop holding the
  model to its own list, working as designed.
- gpt-oss:20b is the cost signal: 16 plan calls for five steps in run 1
  (the description and the generic prompt now say "only when a step changes
  state, never twice in a row"; run 2 made 9). Run 2 failed on the model,
  not the harness: it sent `name` instead of `title` for every step (the
  parser now accepts `name` / `step` / `task`), sent one step object with no
  list, called `replace_in_file` without a diff, and ended the turn by
  writing tool arguments as prose. It also once emitted a tool NAME of
  `sort?<|end|><|start|>assistant<|channel|>commentary` — Harmony channel
  tokens leaking into the call — which the registry refused as unknown.
- The seventeenth definition costs 11.1 KB ≈ 2,850 tokens per request
  (`size.test.ts`), up from 9.7 KB.

## Evening rerun — the completion nudge removed, the parser made tolerant

The `[completion]` nudge ("you stopped without attempt_completion") fired
on a proper prose close and bought a second reasoning block plus a second
summary in another language (user screenshot). It is gone; the `[plan]`
nudge — data the model wrote — is the only end-of-turn nudge, and it now
fires on a prose close as well as on `attempt_completion`.

| Model | Passed | Calls | Faults | Wall (s) |
|---|---|---|---|---|
| `gemma4:31b` | 12 / 13 | 80 | 0 | 97 |
| `gpt-oss:120b-cloud` | 13 / 13 | 126 | 8 | 264 |
| `gpt-oss:120b-cloud`, after the parser change | 13 / 13 | 142 | 2 | 265 |

- gemma4's miss is `verify-before-done`: it edited `test/math.test.js`
  against "do not edit the test" — a model miss, unrelated to the nudge.
- gpt-oss:120b's eight faults, now readable from `toolFaultInputs`:
  four `replace_in_file` diffs with SIX-character markers (`<<<<<< SEARCH`,
  `======`, `>>>>>> REPLACE`) or with `>>>>>>> REPLACE` standing in for the
  divider; three `update_plan` calls of `{"steps": [], "note": "All steps
  completed"}`. Every one an unambiguous intent the harness refused. The
  parser now accepts five-plus marker characters, recovers the
  REPLACE-as-divider shape (and says so in the result), and an empty step
  list clears the plan. Rerun: 8 faults → 2, both genuine SEARCH
  mismatches; fault rate 6.3% → 1.4% on the same thirteen tasks.

## 2026-09-05 — unique-or-refused matching, drift levels

`replace_in_file` used to edit the FIRST of two occurrences and say nothing.
`findSearchMatch` now refuses a SEARCH that resolves to more than one place
(naming the lines) and otherwise resolves through strict-to-relaxed levels:
exact, trailing whitespace, indentation, collapsed whitespace, unescaped
`
`, block anchor. Same thirteen tasks.

| Model | Passed | Calls | Faults | SEARCH mismatches | Wall (s) |
|---|---|---|---|---|---|
| `gemma4:31b` | 13 / 13 | 81 | 0 | 0 | 113 |
| `gpt-oss:120b-cloud` | 12 / 13 | 122 | 2 | **0** (was 2) | 220 |
| `gpt-oss:20b-cloud` | 11 / 13 | 100 | 10 | 0 | 381 |

- gpt-oss:120b's remaining two: an `update_plan` step keyed `action` (the
  parser now reads that too) and a stuck-detector skip on a repeated read.
  Its miss (`label-the-work`) is one call without the `reason` argument.
- gpt-oss:20b's ten are not the matcher's: five calls with a required field
  missing (`command`, `diff`, `steps`), an invented tool `target_new?`, and
  three diffs with no divider — two of them a unified-diff BODY between the
  markers (` ctx` / `-old` / `+new`), which `unifiedBodyToBlock` now reads.
  Its fault count across five runs today: 1, 4, 4, 4, 10 — the variance is
  the model's.

## What the first baseline hid

The first run of the day scored **12 / 12 on both models before any behaviour
change**, which read as "nothing to fix". Then the runner started keeping the
first line of every failed tool result, and two of the twelve passes turned
out to be the model recovering from the harness:

1. `vellum task` built its own `AgentDeps` without a `SubagentManager`, so
   `new_task` answered *"Subagent dispatch is not available in the current
   mode"* on the one path the evals drive. `delegate-survey` passed because
   the model gave up delegating and read the three files itself.
2. Once `new_task` worked, gemma4 called it **fifty times in a row** (211 s,
   `MAX_ITER`). `SubagentManager` captured the child's report from
   `attempt_completion`'s return value — the stub's `(handled by agent core)`
   — instead of the `result` argument the model wrote. Every parent, desktop
   included, had been receiving that placeholder as its subagent's findings.

A pass rate without the error texts and tool names behind it is not a
measurement; it is the model's ability to route around the harness.

## Reading a run

`--json` gives per task: `toolNames`, `toolFaults`, `toolErrorTexts`
(`name [kind]: first line`), the failed checks, and for a failure the answer
and stderr tail. `toolFaultRate` is the number to watch across runs;
`toolErrorRate` keeps the raw count for comparison with older runs.
