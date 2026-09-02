# Eval baselines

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
