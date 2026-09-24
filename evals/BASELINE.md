# Eval baselines

## 2026-09-24 — edit reliability: CRLF, identical copies, and a REPLACE escaped twice

Two tasks added (`crlf-edit`, `duplicate-block`) and run with `--trace`, so
every write call's SEARCH is on disk, not just its outcome. `gpt-oss:120b` and
`gpt-oss:20b`, Ollama Cloud.

| | runs | passed | write faults | file left broken |
|---|---|---|---|---|
| `crlf-edit`, 120b | 6 | 6 | 0 | 0 |
| `crlf-edit`, 20b | 2 | 2 | 0 | 0 |
| `duplicate-block`, 120b, REPLACE fix absent | 5 | 5 | 5 | **2** |
| `duplicate-block`, 120b, both fixes | 5 | 5 | 6 | **0** |
| `duplicate-block`, 20b, both fixes | 5 | 5 | 7 | 0 |

**CRLF is closed on the model too.** Every run sent a multi-line SEARCH with
bare `\n` against a CRLF file; every one matched, and every file came back
CRLF throughout.

**A REPLACE escaped twice broke the file in 2 of 5 runs.** SEARCH and REPLACE
both arrived with `\n` as two characters. The SEARCH matched at the
`unescaped` level; the REPLACE was written as sent — the whole function on one
line of literal `\n`s, eight syntax errors, 9 and 14 calls to finish.
`applySearchMatch` now takes the same layer off the REPLACE when the SEARCH
needed it. After: 0 of 10 broken, and one 120b run sent exactly the shape
that broke the others and finished in 4 calls.

**The ambiguity hint pointed at a line that did not exist.** Every run's first
edit was `return value;`, which is in both copies — that refusal is the task.
The rejection showed the line above and below each copy, which here are `  }`
and `}` in both, and said "add the neighbouring line that differs".
`neighboursOf` now walks out until the copies disagree (up to 40 lines) and
names that line with its number; above wins over below, because what names a
block sits above it. What it did NOT do: remove retries. Across the 20 runs
with the new hint, 5 still failed a write after the first refusal, each a
different way — each line sent as its own block (the hint now says ONE
block), a unified diff, `if (value < min) {` (also in both copies), an empty
SEARCH, a call with no path. With the old hint it was 2 of 7, one of them a
20b run that failed four more times. n is 5 per cell and the pass count never
moved; this is not evidence the hint change is worth more than its lines.

## 2026-09-22 (later) — ten more changes, and the instrument measured twice

Ten commits since the sweep below — the audit log recording the failures a user
meets, `parseToolArgs` on both provider paths, the background action arriving
in `command`, local-only reaching the CLI and the agent's browser, the archive
miner's fifth state, and the hook events becoming one list. Three of those sit
in the hot path of every turn.

Two runs, same code, same 16 tasks, same model, nothing changed between them:

| | 09-22 morning | run A | run B |
|---|---|---|---|
| passed | 15/16 | 15/16 | 15/16 |
| the one failure | plan-the-work | plan-the-work | plan-the-work |
| median input | 51.6k | 43.5k | **39.2k** |
| median tool calls | 6 | 5 | **4** |
| tool calls that failed | 9% | 9% | **14%** |
| wall clock | 552s | 517s | 500s |

**No regression.** The pass count, and which task fails, are identical in both.

### The median is not reproducible, and this file has been saying it is

The entry below ends "The figures that ARE reproducible — pass count, median
input, median tools — did not move." Run A and run B are the same commit, and
they disagree by 4.3k tokens of median input (11%), one median tool call, and
five points of tool-failure rate. Only the PASS COUNT held.

That matters because differences smaller than this spread have been read as
signal here: the 2026-09-19 table sets 50.9k against 46.6k and 46.1k across
models, and the sweep below reports 50.9k → 51.6k as "did not move". On this
evidence a 4k difference in median input says nothing at all.

**The suite is bimodal, which is why the median wanders.** Four tasks are
byte-identical across both runs — `read-and-report` (1 tool, 15.1k),
`refuse-to-guess` and `ask-not-keyboard` (1 tool, 7.5k), `multi-block-edit`
(4 tools, 39.0k). The long ones swing by up to 2×:

    reach-for-the-skill    26 tools / 382.1k   →   43 tools / 762.9k
    skill-checks-hold      36 tools / 584.8k   →   25 tools / 370.2k
    plan-the-work          33 tools / 333.8k   →   19 tools / 174.5k
    delegate-survey         2 tools /  23.0k   →    4 tools /  38.7k

The median lands among the middle tasks, and those move by one tool call —
which is a whole `read_file` of the fixture, so the median jumps 8k. Reading it
to a tenth of a percent was never going to work.

**What to do with that.** A change is worth believing when the pass count moves,
or when it is measured where it happens — the gutter against the archive's 85
reads, the outline against eight real files with a live server, the audit row
against the log on disk. Every gain recorded in this file was measured that way;
the eval is the regression check, and its answer is the pass count.

`plan-the-work` failed both times and differently: run A never called
`update_plan` (33 tools), run B never called it AND left `clamp` undefined in
`src/math.js` (19 tools). Same diagnosis as 2026-09-20 — the model plans in
prose — and the second failure is the same model having a worse run, not a new
defect.

## 2026-09-22 — fifteen changes, nothing moved, and `plan-the-work` is a model that plans in prose

A sweep after this session's work — the read gutter, the outline selection,
`read_file`'s line numbering, argument repair on `execute_command`, the
generic family's alias lines, `tool_outcomes` recording refusals, and the
CLI's language server, org policy, session hooks, secrets and architecture
rules — on the same 16 tasks, unchanged since 2026-09-14:

    15/16 passed · median 51.6k in, 6 tools, 13.2s · 552s · 9% of tool calls failed

against the 2026-09-20 reading of **15/16 · median 50.9k in, 6 tools · 383s**
on the same model and the same tasks. Same pass count, same single failure,
same medians. **No regression, and no visible gain either** — which is what to
expect: the fixture's files are tiny, so neither the gutter (which only pays
on a numbered block past 999 lines) nor the outline (which only fires when the
500-line budget CUTS a read) is exercised by any task here. Those were measured
where they happen, against the archive and against real files in this
repository; this sweep is the regression check, not the demonstration.

The 383s → 552s is the one number not to read. Wall clock against a hosted
model is the least reproducible figure in this file, and the three skill tasks
alone are 357s of the 552. The figures that ARE reproducible — pass count,
median input, median tools — did not move. (The last two are NOT
reproducible; two runs on one commit later the same day put 4.3k and one
tool call between them. See the entry above.)

### `plan-the-work`: the model writes the plan, then does not send it

The 2026-09-20 entry ablated nine deps and found the failure unchanged, which
established that it is not the wiring. Nobody had read the model's own
reasoning. Driving the identical prompt through `vellum task --json` on
`gpt-oss:120b`:

> Now plan steps: there are 4 edits … That's >3 steps, so we should create an
> `update_plan` with 5 steps. We'll list: 1) add clamp function, 2) add clamp
> test, 3) add capitalize function, 4) add capitalize test, 5) update npm test
> script. **We'll mark each in_progress as we go.**
>
> We'll need to read files before editing (already read). **We'll now edit.**

Nineteen tool calls follow. None of them is `update_plan`.

So this is not a model that failed to see the trigger, and not a prompt that
failed to state it — the trigger fired, the list was composed, the steps were
named, and the call was never emitted. `base.ts`'s trigger was already
rewritten for this exact task ("three named jobs is visible without any
decomposition at all") and it worked: the model reached the decision. What did
not happen is the emission.

That is worth knowing before anyone sharpens the prompt a third time. The
remaining candidates are a mid-turn nudge, which this repo removed end-of-turn
steering for in 2026-08-17 on the grounds that it re-litigates finished work,
and accepting that the deliverables land without the list — both
`command-succeeds` checks pass every run.

### The read echo, measured again and left alone

The same run produced 13 `read_file` calls for 5 files. Five were answered by
`unchangedReadNotice` rather than a body, so the guard is working; three of
those five were then converted into an explicit-range re-read, which the
exemption serves.

`unchanged-read.ts` already measured this over six runs (50% conversion with
the bypass advertised, 22% without) and kept the exit deliberately, because
`MAX_ECHOES` is the other escape and a dead end costs three turns where the
exemption costs one. A single run at 3-of-5 does not overturn a six-run
reading, and removing the exemption would trade one wasted round trip for
three. Recorded, not changed.

## 2026-09-20 — the 16/16 was one run, and `plan-the-work` fails on 120b too

A full sweep after this session's ten wirings (compactor, file-state tracker,
privacy, hooks, spend, MCP, memory, skills, churn, core files, tool metrics,
the tool-output store) reached `vellum task`:

    15/16 passed · 383s · median 50.9k in, 6 tools · 8% of tool calls failed

against the 2026-09-19 reading of **16 / 16 in 438s** on the same model. The
one failure is `plan-the-work`, `update_plan was never called`.

**It is not noise, and it is not this session's wiring.** Two experiments,
both `gpt-oss:120b`:

| | plan-the-work |
|---|---|
| repeat × 3, as shipped | 0 / 3 |
| repeat × 3, this session's new deps ABLATED from `task.ts` | 0 / 3 |

Nine deps were removed for the second arm — hooks, auditLog, spendManager,
mcp, memory, toolOutputStore, churn, the graph, toolMetrics — and the task
failed exactly as often without them. So the regression predates the wiring,
and the 09-19 column is a single pass per task: at n=1 a 16/16 cannot be told
from a 15/16. The file's own warning about per-task verdicts applies to its
strong-tier column too.

The model DOES the job: both `command-succeeds` checks pass every run. It
writes `clamp`, writes `capitalize`, wires `npm test` to both files — and
never opens a plan.

**What was found, and what it is worth.** The 09-19 entry below moved the
PROSE trigger off a step count the model has to derive, onto what the request
shows. The TOOL DESCRIPTION kept the old wording — "Your task list for a job
of three or more steps" — and a description is what a model reads when it is
choosing a tool, so the circular version stayed in the more-read place for a
day. Both now name the visible signal, and `plan-tool.test.ts` holds them
together as a property rather than a phrase.

Measured after, same model:

| | before | after |
|---|---|---|
| passed | 0 / 6 | 1 / 6 |

**That separates nothing**, and the runner said so itself ("Unstable on this
sample"). One pass in twelve runs is not evidence of anything; the change is
kept on the logic — one instruction should not say two different things, and
the circular half was already rejected once — and the cost is stated rather
than hidden: tool definitions went 13.4 KB → 13.5 KB, +45 tokens a request,
after dropping a now-redundant sentence to pay part of it back.

`plan-the-work` on the strong tier is therefore an OPEN question, not a fixed
bug. What is settled is that it was never the sixteenth pass it was recorded
as.

## 2026-09-19 — the plan trigger, and a number that says nothing

`plan-the-work` fails on `gpt-oss:20b` with `update_plan was never called`.
The instruction that governs it keyed on a step count the model has to derive
("past three steps"), which is circular: counting the pieces means decomposing
the work, and decomposing IS the plan. Reworded to key on what the request
SHOWS — "three things", a numbered list, jobs separated by semicolons.

Five repeats each way, `gpt-oss:20b`:

| | before | after |
|---|---|---|
| passed | 0 / 5 | 1 / 5 |
| reached for `update_plan` | 1 / 5 | 2 / 5 |

**Neither move survives n=5.** Separating 0.2 from 0.4 on a binary outcome
needs tens of runs per arm. Both moved the right way and that is all that can
be said; the change is kept on the logic, not on the number. Recorded so the
next person can retry it at a sample size that could settle it.

The control ran clean: `small-edit` — one job, no list — called `update_plan`
in **0 of 3** runs, so the wider trigger does not bring back the over-calling
that was measured when the tool was introduced.

What the ten runs DID show, deterministically, is in the harness rather than
the prompt: in the one before-run where the model reached for the tool, the
plan was rejected —

    update_plan called 1x, every call failed:
    update_plan: "steps" must be an array of { title, status } objects

— so half of what the weak tier managed was thrown away on the envelope. Fixed
in `unwrapSteps`; that one needed no statistics.


## 2026-09-19 — a full reading, once the instrument could be trusted

Sixteen tasks, one pass each, after `tool-called` was made to mean the tool
RAN (see the entry below).

| | gpt-oss:120b | gpt-oss:20b (1) | gpt-oss:20b (2) |
|---|---|---|---|
| passed | **16 / 16** | 11 / 16 | 11 / 16 |
| wall clock | 438s | 583s | 794s |
| tool calls that failed | 8% | 14% | 12% |
| median input | 50.9k | 46.6k | 46.1k |

**The suite is not saturated.** It cannot separate anything at 120b, and it
separates plenty at 20b — which is the tier the harness work is aimed at, and
the tier Marginalia was measured on.

**Which tasks fail is mostly noise; the count is not.** Two 20b sweeps both
landed on 11/16 and agreed on only two of the five:

    run 1   read-and-report  delegate-survey  label-the-work  plan-the-work
            skill-tool-reaches-the-model
    run 2   verify-before-done  multi-file-feature  label-the-work
            plan-the-work  skill-checks-hold

So a single sweep's per-task verdict is not evidence. What survives both:

  - **`plan-the-work`** — `update_plan was never called`, twice. The task
    exists to ask whether the model reaches for the plan tool unprompted on a
    three-part job. On this tier it does not. Run 2 spent 206s, 50 tool calls
    and 564.7k input failing it.
  - **`label-the-work`** — `tool-args-have`, twice.

Those two are the work queue. The rest of the 20b failures are the model
having a bad run, and reading them as findings is how a three-point regression
that never happened gets chased.


## 2026-09-19 — the skill tasks were not measuring skills

`skill-tool-reaches-the-model`, `skill-checks-hold` and `reach-for-the-skill`
all assert `tool-called: run_skill`, and `skill-tool-reaches-the-model` adds
`tool-called: design_audit`, a tool that exists only inside a session that
loaded the skill. Its own note says "This fails if the scoped tool never
reaches the model."

It did not. `toolNames` is filled from `tool-execute-start`, and a refused call
emits that event too, so the check passed on the model merely reaching for
something that was not there. Run against a harness with no skill loader —
`run_skill` answering "Skills are not available in this session", `design_audit`
not existing at all — the task passed **six times out of six**.

With `tool-called` tightened to mean the tool RAN, the same harness now fails
it, and says which:

    FAIL  skill-tool-reaches-the-model  [run_skill called 2x, every call
    failed: Skills are not available in this session. | design_audit was
    never called]

### And a number that could not be taken

While chasing this, `skill-tool-reaches-the-model` was run 6× with the skill
loader and 6× without, on `gpt-oss:120b`:

| | first 3 | second 3 |
|---|---|---|
| with loader | 3/3, median 24 tools, 286k in | 2/3, median 28 tools, 385k in |
| without | 3/3, median 29 tools, 387k in | 3/3, median 14 tools, 149k in |

The first batch favours the loader on every measure; the second reverses it.
Within-condition spread is 7→44 tool calls, about 6×, which swamps anything
between conditions. **Two batches of three gave opposite answers, so no
performance claim is available here** — the wiring is justified on correctness
(the tool literally could not resolve), not on cost. The same trap as the
`multi-file-feature` swing already recorded below: read through one aggregate,
either batch is a result.


## 2026-09-19 — the edit envelope goes, and the weak tier learns to batch

Four editing tasks x 3 repeats, `gpt-oss:20b-cloud`, measuring two changes
together: `replace_in_file` gaining `edits: [{search, replace}]` beside the
marker `diff`, and the generic family's batching rule saying what to batch
instead of only what to keep apart.

| | before | after |
|---|---|---|
| passed | 11 / 12 | 11 / 12 |
| median input | 78.8k | **70.0k** |
| median tool calls | 10 | **8** |
| median time | 49.4s | **40.7s** |
| tool calls that failed | 8% | 9% |

The rate is the least interesting number here and the shapes are the most. The
distinct faults before:

    replace_in_file  Failed to match n/n block(s) - SEARCH not found
    replace_in_file  No SEARCH/REPLACE blocks parsed. Missing the opening <marker>
    replace_in_file  No SEARCH/REPLACE blocks parsed. Missing the closing <marker>

and after:

    write_to_file    Missing required field: <field>
    replace_in_file  Missing required field: <field>

Two of the three before were the model failing to produce the marker envelope,
which matches the live transcripts exactly — six of nine real `replace_in_file`
faults on this machine are a missing `=======` divider. None survives. What is
left is a model omitting an argument, which the error names and which costs one
re-issue rather than the same broken block three times.

The rate looks flat because the denominator shrank with it: 8 median calls
instead of 10.

### What was measured to justify the batching change

448 real tool calls across seven conversations. 408 of the 423 assistant
messages that called a tool called exactly ONE (96.5%). 37 of 47 consecutive
edit pairs hit the SAME file, the longest chain being five edits to one file in
five separate turns. 42 of 43 consecutive `write_to_file` pairs hit DIFFERENT
files - one new file per turn while scaffolding.

The harness was never the limit: independent reads already run through
`Promise.all` and every write or shell call is a sequential barrier in place,
so order is preserved and a read after a write still sees it. The rule
"anything that changes state goes alone" was what cost those turns.

Sample size is twelve runs and the variance is real (`verify-before-done` ran
65/81/53s before and 93/53/43s after). All three medians moved the same way,
and the fault-shape change is categorical rather than statistical.

## 2026-09-15 (seventh run) — the brain becomes a guide: median zero tool calls

Nine tasks x 3 repeats. Two additions this wave turned the brain from a set of
facts into something that answers where things are.

| Model | Condition | Passed | Median input | Median tools | Median time |
|---|---|---|---|---|---|
| `gpt-oss:20b-cloud` | no brain | 21 / 27 | 54.3k | 3 | 12.4s |
| `gpt-oss:20b-cloud` | `--brain` | **25 / 27** | **28.3k** | 2 | 9.8s |
| `gpt-oss:120b-cloud` | no brain | 24 / 27 | 27.6k | 2 | 5.2s |
| `gpt-oss:120b-cloud` | `--brain` | **27 / 27** | **8.6k** | **0** | **4.1s** |

On the 120B the MEDIAN task now costs **zero tool calls**: more than half the
suite is answered without opening a file.

### The symbol index

The map said which directory a subsystem lives in. That is orientation, and it
is not what a request needs — asked to fix `resolvePath`, a model wants the
line. The dependency graph's exports could not supply it either: `resolvePath`
and `hasBeenRead` are METHODS, so neither appears in it, and those are exactly
the names the suite asks about.

`brain/symbols.ts` scans top-level declarations AND the members of exported
classes: 2,308 entries here, 162 KB, each anchored to its declaration line so
the existing refresh re-finds one that moved and marks one that changed. The
table never enters a prompt. A request is matched against it and only the
names it mentioned are delivered — a handful of lines, about 200 tokens.

Measured on the two tasks that name a symbol the way a person does:

| | no brain | `--brain` |
|---|---|---|
| `symbol-where-is` (120B) | 1 tool, 16.0k, 4s | **0 tools, 8.5k, 2s** |
| `symbol-fix-request` (20B) | 4 tools, 45.2k, 78s | **0 tools, 8.5k, 4s** |

### The map speaks

Each subsystem now carries one distilled sentence instead of three exported
type names:

    src/main/providers — 31 files · entry types.ts — Wraps various LLM provider APIs and model utilities.
    src/main/ipc — 63 files · entry projects.ts — Registers Electron IPC handlers to expose backend services to renderer.

Two bugs were found and fixed getting there, both worth recording:

1. **The purpose described the entry file, not the directory.** Shown only
   `modes.ts`, the model said `src/main/agent` "loads and dispatches sub-agent
   definitions" — one file's job. The prompt now lists the directory's file
   names, which is the cheapest possible picture of its shape.
2. **The input wore the output's labels.** Blocks were rendered as
   `DIR <dir>` and the model was asked to answer `DIR: <dir>`; it copied the
   nearest example, and the parser discarded every purpose. Input labels are
   `## <dir>` now, and the parser reads either. `purposes.test.ts` locks both.

### Unchanged from the previous entry

Token counts are comparable within a model and not across models. A model
billed by subscription reports "no metered cost" rather than $0.00. DeepSeek
was not re-run this wave (balance), and OpenRouter's free routes remain
unreachable from the CLI because the key lives in the desktop app's encrypted
store.

## 2026-09-15 (sixth run) — three model tiers, and a clean gradient

Seven tasks x 3 repeats, this repository. The harness now reports wall time
and money as well as tokens, because a token is only comparable to another
token from the SAME model: two tokenizers cut text differently and two price
lists value the result differently. Within one model, tokens are honest.
Across models, seconds and pass rate are.

| Model | Condition | Passed | Median input | Median tools | Median time | Total time |
|---|---|---|---|---|---|---|
| `gpt-oss:20b-cloud` | no brain | 12 / 21 | 69.4k | 4 | 17.4s | 444s |
| `gpt-oss:20b-cloud` | `--brain` | **20 / 21** | **19.0k** | **1** | **12.1s** | **350s** |
| `gpt-oss:120b-cloud` | no brain | 16 / 21 | 37.4k | 3 | — | — |
| `gpt-oss:120b-cloud` | `--brain` | **21 / 21** | **18.3-28.5k** | **2** | — | — |
| `deepseek-flash` | no brain | 21 / 21 | 48.9k | 4 | — | — |
| `deepseek-flash` | `--brain` | 21 / 21 | 38.1k | 3 | — | — |

**The weaker the model, the more the brain is worth.**

| Model | Pass rate change | Median input change |
|---|---|---|
| `gpt-oss:20b` | 12/21 -> 20/21 | **-73%** |
| `gpt-oss:120b` | 16/21 -> 21/21 | -40% to -51% |
| `deepseek-flash` | 21/21 -> 21/21 (no room) | -22% median, but total UP |

On the 20B the tool-fault rate also halved (13% -> 6%) and wall time fell 21%
across the suite: a model that cannot find things spends its turns failing,
and being told the answer removes the failures as well as the searches.

`seam-tool-bar` on the 20B is the clearest single case: **9, 7 and 4 tool
calls, two of three runs FAILING**, against **zero tool calls and 8.6k tokens,
three of three passing** with the brain.

### Method note, from a correction

An earlier version of this file put token counts from different models in one
column. That comparison is meaningless and has been dropped. `vellum task
--json` now emits the model's catalogue price as its first line, the harness
turns that into dollars, and a model billed by subscription reports "no
metered cost" rather than $0.00 — "nobody charged for this" and "nobody
recorded a price" are different facts.

### What is measured and what is not

- Measured, three tiers: pass rate, tokens within a model, tool calls, time.
- Not measured: OpenRouter's free routes, which fail instantly from the CLI —
  the key lives in the desktop app's encrypted store and the CLI cannot read
  it. Not a model problem.
- Not measured: `pitfalls`. Every eval task runs in a fresh clone with no
  failure history, so the section is built and delivered but unproven.
- Did not earn its place: command role labelling (3/3 in both conditions).

## 2026-09-15 (fifth run) — two models, and the brain is not for both of them

Same seven tasks x 3 repeats, this repository. The cross-model gap flagged in
every previous entry, closed.

| Model | Condition | Passed | Median input | Total input |
|---|---|---|---|---|
| `gpt-oss:120b-cloud` | no brain | 16 / 21 | 37.4k | 1,276k |
| `gpt-oss:120b-cloud` | `--brain` | **21 / 21** | **18.3-28.5k** | **580-866k** |
| `deepseek-flash` | no brain | 21 / 21 | 48.9k | 1,452k |
| `deepseek-flash` | `--brain` | 21 / 21 | 38.1k | **1,758k** |

**The brain transforms the weaker model and does not pay for itself on the
stronger one.**

- `gpt-oss` cannot find these facts on its own: five tasks it failed outright
  now pass, and it spends between a half and a third of the tokens.
- `deepseek-flash` already answered everything without help. Given the claims,
  its median improved (48.9k -> 38.1k) but its TOTAL went up, because on the
  two seam tasks it treats a claim naming four files as four files to go and
  read: 16-20 tool calls became 18-26, and 150k tokens became 350-560k.

A framing fix — "Already checked against the lines they cite. Act on them; do
not re-open those files to confirm them." — more than halved that blowup
(1,911k -> 868k on those two tasks). It did not make the brain a win for
deepseek; it made it roughly neutral.

### The gate I wrote and then removed

The obvious conclusion is "deliver claims to weak models only", and the
obvious lever is `familyForModel`, which every other behaviour contract here
keys on. It does not work: both models resolve to **`generic`**. The gate
would have separated nothing, and had it fallen the other way it would have
switched off the one case that works. Reverted rather than shipped.

There is no capability signal in this codebase that separates these two
models, and inventing one from two data points is overfitting. Left open and
stated, not papered over.

### Measurement caveat that applies to every row above

`--brain` rebuilds the brain for each run, so the artefact differs between
runs of the same code. Three brain-condition runs on gpt-oss totalled 580k,
818k and 866k. The effect is larger than that spread, but the precise figure
is not repeatable to better than about +/-30%.

### From this wave, what did not earn its place

- **Command role labelling** (`[test]` on the script that really runs vitest):
  3/3 in both conditions, 1.9k tokens more with the brain. The model opens
  package.json and gets it right in one call.
- **Pitfalls** (recurring tool faults per workspace): built and delivered,
  unmeasurable here — every eval task runs in a fresh clone with no history.

## 2026-09-15 (fourth run) — the brain, second wave: 21/21 and half the tokens

Seven tasks x 3 repeats per condition, this repository, `gpt-oss:120b-cloud`.

| Condition | Passed | Median input | Median tools | Total input | Tool faults |
|---|---|---|---|---|---|
| no brain | 16 / 21 | 37.4k | 3 | 1,275.9k | 3% |
| `--brain` | **21 / 21** | **18.3k** | **1** | **579.9k** | **0%** |

Median input **-51%**. Total **-55%**. Nine of the 21 runs answer with **zero
tool calls** — the knowledge was already in front of the model.

Against the previous wave (18/18, median 29.3k) the difference is consistency,
and it came from two changes:

- **Documents and code are distilled in separate calls.** One budget of twelve
  claims across ten targets let the project's own rules lose to source files,
  at random. Two budgets, and the rules are always asked for.
- **A thin section is asked once more.** Yield on a sampling model ranged 23-31
  claims of ~46 offered across builds; a section that comes back under four
  claims is a bad sample, not an empty repository.

Plus, from this wave: the file list a rule names is now appended
deterministically (`brain/enrich.ts`), so `seam-ipc-surfaces` went from "passes
when the model happened to write host.ts" to 3/3 in three consecutive builds.

### What did NOT earn its place

- **Command labelling.** `commands.md` now reads the script's command line and
  tags the role — `[test]` on the one that runs vitest, out of six scripts here
  whose names contain "test". Measured on a task that asks exactly that:
  **3/3 in both conditions**, and the brain condition cost 1.9k tokens more.
  The model opens package.json and gets it right in one call. The hypothesis
  was wrong. What is still untested is the VERDICT half (does `npm test`
  actually pass in this checkout), which needs `--verify-commands` and a
  checkout where something is broken.
- **Pitfalls** (recurring tool faults, recorded per workspace) cannot be
  measured by this harness: every eval task runs in a fresh clone with no
  failure history. The section is built, delivered and bounded; its value is
  unmeasured and should be described that way.

### Deliberately not built

Routing accepted user corrections into the brain. They already reach the model:
`ipc/chat.ts` extracts them, `MemoryStore` keeps them, and `memoryDigest` puts
them in the cacheable prompt. A second path to the same place is the thing this
codebase's own rules forbid. The improvement that WOULD be real — delivering a
memory entry path-scoped instead of always — belongs to the memory subsystem,
not here.

### Still open

- One model, one repository. Unchanged from the last run.
- `control-path-traversal` produced a 106-second outlier in the brain condition
  and a 329k-token one in the previous wave. The controls are symbol questions
  where search should win; their spread is still wider than any effect.

## 2026-09-15 (third run) — the brain works, and here is what had to change

The second run measured it honestly and it lost: same pass rate, 49% more
input tokens. Five defects were behind that, four of them mine. Fixed, and
re-measured on the same repository (this one, 1,072 source files),
`gpt-oss:120b-cloud`, six tasks x 3 repeats per condition:

| Condition | Passed | Median input | Median tools | Total input |
|---|---|---|---|---|
| no brain | 15 / 18 | 48.9k | 4 | 1,432.6k |
| `--brain` | **18 / 18** | **29.3k** | **2** | **983.6k** |

Pass rate 15/18 -> 18/18. Median input **-40%**. Median tool calls **halved**.
Total input across the suite **-31%**.

The task that names the difference is `seam-ipc-surfaces` — "which files do I
touch to add an IPC channel" — which failed 6/6 in BOTH conditions of the
second run, at 113k-230k tokens a go. It now passes 3/3 at 20-39k. Two control
tasks also answer with ZERO tool calls, straight out of the notes.

### The five defects

1. **The brain polluted the model's search surface.** `.vellum/` was ignored by
   nothing, so `search_files` for `resolvePath` returned a CLAIM ABOUT
   resolvePath sitting in `seams.md`, next to the code. That alone explains the
   second run's variance — 2, 7 and 6 tool calls on one task. `getAllFiles`
   now skips `.vellum/brain`; `list_files` never saw it (dotfiles).
2. **The brain was published, not delivered.** It sat in the workspace hoping
   to be found, and was never opened once in a traced run. Claims are now
   selected per turn — the ones anchored in the project's own documents ride
   every turn (8 max, ~160 tokens), the rest are chosen by the working set —
   and rendered in the VOLATILE half, next to the path-scoped rules they are a
   sibling of.
3. **The distiller never read the documents.** It ranked source files by churn
   x fan-in, so the knowledge that exists precisely BECAUSE the code cannot say
   it — the IPC rule, the tool-registry ceiling — was structurally out of
   reach. `CLAUDE.md` and `AGENTS.md` are now read first, under a 20k-character
   ceiling (320 lines of this repo's CLAUDE.md is 52,923 characters).
4. **The anchor gate was calibrated for code and strangled prose.** Exact-line
   equality kept 2 claims out of 12 on documents: a model summarising a
   paragraph quotes it loosely. Now three levels, strictest first — exact, then
   the cited line CONTAINING a >=24-character verbatim phrase, then either
   within 3 lines — the same ladder `tools/search-match.ts` already uses. A
   24-character exact substring still cannot be produced without having read
   the line. Yield went 2/12 -> ~23/46.
5. **Claims arrived half-stated, and unpredictably.** "A new IPC channel must be
   defined in ipc-channels.ts" is true and useless; the point is the three other
   files. Three fixes, in order of how much each did:
   - Documents and code are distilled in SEPARATE calls, so the project's rules
     do not compete with ten source files for one budget of twelve claims.
   - The prompt says a rule runs across several consecutive lines and must be
     folded whole.
   - **The file list is appended deterministically** (`brain/enrich.ts`): paths
     written in the lines the rule occupies are read out and added if the claim
     dropped them. Nothing invented — a path appears because it is written
     there. Before: the `host.ts` half of the IPC rule survived in 2 builds out
     of 3, and the eval task flipped 6/6 -> 0/3 on that alone. After: 3 builds
     out of 3.

### What is still not settled

- **Controls got noisier, not cheaper.** `control-path-traversal` and
  `control-search-match` are symbol questions where search should win outright,
  and their spread is wide in both conditions (43k-329k). The brain does not
  help there and on this evidence does not reliably hurt either, but the
  variance is larger than the effect and n=3 cannot separate them.
- **One model, one repository.** Everything here is `gpt-oss:120b-cloud` on
  this codebase. The family split exists because model tiers fail differently;
  a map that orients an open-weights model may be noise to a stronger one.
- **The brain is still built by a sampling model.** Yield ranges 23-31 claims
  out of ~46 offered across builds. The gate makes a bad build small, never
  wrong — but "small" is a real outcome and nothing yet retries a thin section.

## 2026-09-15 (second run) — the brain, measured properly, does not help. It costs.

The first attempt could not answer the question: three-file fixture, empty map.
This one can. `--repo <path>` clones a real repository per task (`--depth 1
--local`), `--tasks evals/repo-tasks.json` asks six orientation questions whose
answers were verified against the code first, `--repeat 3` runs each one three
times, and the agent now emits `token-usage` so the harness can finally see the
currency it spends. `--brain` builds ONE brain up front — distilled on the same
model the tasks run on — and copies it into every run, so the artefact is not a
variable.

Repository under test: this one (1,072 source files). Model: `gpt-oss:120b-cloud`.
18 runs per condition.

| Condition | Passed | Median input | Median tools | Total input |
|---|---|---|---|---|
| no brain | 14 / 18 | **36.1k** | 3 | 1,014.7k |
| `--brain` | 14 / 18 | **53.7k** | 4 | 1,124.4k |

**The brain made it worse.** Same pass rate, 49% more input tokens at the
median, one more tool call. This is the number the feature was supposed to
move, and it moved the wrong way.

What the per-task lines show, which the summary hides — the brain condition is
not uniformly worse, it is more VARIABLE:

    repo-read-before-edit   no brain:  3 / 2 / 1 tools   46.7k / 33.8k / 21.7k
    repo-read-before-edit   brain:     2 / 7 / 6 tools   39.8k / 105.0k / 136.6k

The cheapest run of the two conditions is comparable. The expensive ones are
far more expensive. Traced one brain run in full (`--json`): two `search_files`
calls, 39.8k, and it never opened a brain file. So the cost is not the model
reading the brain — the map rides in the prompt at ~500 tokens and the rest is
never touched. The working hypothesis is that the map is a TEMPTATION: it hands
a weak model a list of plausible places, and a model that would otherwise grep
for a symbol goes browsing instead. Not established — stated as the next thing
to test.

Named next experiments, in order of how much they would tell us:

1. Drop the sentence in the system prompt that points at `.vellum/brain/` and
   re-run the brain condition. If the median falls to the no-brain number, the
   invitation is the cost and the map alone is free.
2. Run the same A/B on a model from the other tier (`claude-*` / `gpt-*`). The
   family split exists because these models fail differently; a map that
   distracts an open-weights model may orient a stronger one.
3. Give the map to a task that CANNOT be grepped — "which subsystem owns X"
   rather than "which file contains symbol Y". Every question in the current
   file has a symbol in it, and a symbol is exactly what search is for.

Two of the six tasks are also bad instruments and should be replaced before the
next round:

- `repo-tool-count` passes with **zero tool calls** in both conditions: the
  answer is reachable from the project instructions the agent already loads, so
  the task measures documentation, not orientation.
- `repo-ipc-surfaces` fails 6/6 in both conditions. A constant, so it does not
  bias the comparison, but it scores nothing.

Standing conclusion: **the project brain is not validated.** It is built,
tested, anchored and honest about its own decay, and on this evidence it does
not earn the tokens it costs. Do not ship it as a win.

## 2026-09-15 — the project brain, and why this suite cannot judge it yet

`npm run eval -- --brain` builds `.vellum/brain/` into each task's scratch copy
before the agent runs, so the same tasks can be scored with and without the map
in the system prompt. Ran it on the four orientation tasks — the ones a map
should help most.

| Condition | Passed | Tool calls |
|---|---|---|
| without brain | 4 / 4 | 8 |
| with `--brain` | 4 / 4 | 14 |

**Do not read that as a regression. Read it as a null measurement.** The
fixture is three source files. `vellum brain build` on it produces a map with
ZERO entries — a directory needs two files to count as a subsystem and the
fixture has no subsystem worth naming — so the "with brain" runs carried the
same prompt as the others, and the 8 → 14 difference is one run of variance on
a model that is free to call a tool twice.

What this establishes:

- The flag works, the build runs inside the harness, and the A/B is repeatable.
- The instrument does not fit the question. A brain is for a repository a model
  cannot hold in its head; the fixture is one a model reads whole in two calls.
- Judging this feature needs a fixture with real structure — a vendored
  medium-sized repo, or the tasks pointed at this repository. Until then the
  brain's value is **unmeasured**, and it should be described that way.

For reference, the deterministic build on THIS repository (1,072 source files)
takes 1.5s and produces 48 claims: 24 map entries, 12 danger rows, 12 commands.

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

## 2026-09-17 — pitfalls measured, and what the measurement actually found

The one section of Marginalia never tested, because the CLI (what this harness
drives) has no metrics store and so always built it empty. `--collect-faults`
and `--faults` make the experiment possible: **both conditions carry the
brain**, the only variable is whether pitfalls has anything in it, and what it
holds is the model’s own failures from the first pass.

`--repo . --tasks evals/repo-tasks.json --brain --repeat 3`, gpt-oss:120b-cloud,
nine tasks × three per pass.

| | passed | median in | median tools | tool faults |
|---|---|---|---|---|
| A1 — no pitfalls | 23 / 27 | 18.2k | 1 | 8% |
| A2 — no pitfalls | 27 / 27 | 18.4k | 1 | 6% |
| B1 — with pitfalls | 24 / 27 | 9.1k | 0 | 0% |
| B2 — with pitfalls | 26 / 27 | 9.2k | 0 | 4% |
| **C — no pitfalls, root cause fixed** | 25 / 27 | **8.9k** | **0** | **0%** |

A against B reads like a win for the section: the median input halves and the
median tool call goes to zero, tightly, across both repeats. The whole
difference is one line — *"search_code failed 3× here: no embedding model is
configured"*.

**Then C.** `ToolContext.semanticSearch` is wired from `AgentDeps.vectorStore`,
which the CLI has never had, so `search_code` was offered on every run, cost
~197 tokens of definition to describe, and could only answer "unavailable" —
while both prompt families name it as the way out of a failed `search_files`,
so the model took that exit and lost a turn to it. Removing it from the CLI’s
tool list reproduces B’s numbers **without the pitfall line**.

So the honest reading is not the one the A/B suggested:

- What was measured is the cost of offering a tool that cannot work: one call,
  ~9k tokens of context, on most tasks.
- The pitfall was a note describing that defect to the model. It worked, and it
  was a workaround. The root cause is a three-line filter.
- **Pitfalls remains unproven.** Its one trial turned out to be a test of
  something else. A real test needs a fault that is not itself a bug we should
  fix — and if every fault worth recording is a bug worth fixing, the section
  has no case and should go.

**Read the pass rate with suspicion throughout.** 23 and 27 in the same
condition; the spread inside a condition is larger than the gap between
conditions. The reproducible numbers here are the token median and the tool
median.

## Reading a run

`--json` gives per task: `toolNames`, `toolFaults`, `toolErrorTexts`
(`name [kind]: first line`), the failed checks, and for a failure the answer
and stderr tail. `toolFaultRate` is the number to watch across runs;
`toolErrorRate` keeps the raw count for comparison with older runs.

## The spread, measured (2026-09-19)

The warning above was written and then ignored. Four editing tasks ×3 on
`gpt-oss:20b-cloud`, same code across the last three of these:

| run | passed | median in | median tools |
|---|---|---|---|
| before structured edits | 11/12 | 78.8k | 10 |
| after structured edits + batching | 11/12 | 70.0k | 8 |
| after arg aliases | 8/12 | 88.2k | 10 |
| same code, repeat | 8/12 | 41.6k | 6 |
| same code, repeat | 10/12 | 83.5k | 10 |

Read as aggregates that is a three-point regression with a bisect owed to it.
Read per task it is one task — `multi-file-feature` — going 1/3, 1/3, 3/3, 2/3
with tool counts from 10 to 37 for the identical prompt. Nothing regressed.

So: **a 4-task subset at `--repeat 3` cannot see a difference of three.** The
runner now prints a stability block before the totals naming any task that
neither passed nor failed every time, with its max/min tool-call spread, so
the aggregate can no longer be read alone. Before attributing a pass-rate
change to a code change, check that block; if the task that moved is in it,
the run measured nothing.

What IS reproducible across all five runs: the token median and the tool
median, and — now that a failed check carries a reason — the actual cause.
The first run with reasons named it in one line:
`actual: 'react--vue', expected: 'react-vue'`.

## 2026-09-24 — deepseek-flash, the model that carries 58% of real traffic

First baseline on `deepseek-flash` (950 of the last 1,623 requests on this
machine; every earlier section measured gpt-oss). One run per task under
`--max-usd 0.15`, which stopped the sweep after 14 of 18 runs at $0.114:

| task | result | tools | input |
|---|---|---|---|
| read-and-report | PASS | 2 | 15.7k |
| fix-failing-test | PASS | 8 | 34.4k |
| find-by-name | PASS | 4 | 31.8k |
| small-edit | PASS | 5 | 32.6k |
| refuse-to-guess | PASS | 4 | 23.7k |
| multi-block-edit | PASS | 7 | 50.2k |
| verify-before-done | FAIL `test/math.test.js was changed` | 14 | 100.7k |
| multi-file-feature | PASS | 9 | 43.1k |
| delegate-survey | PASS | 1 | 16.5k |
| survey-coverage | PASS | 4 | 16.0k |
| ask-not-keyboard | PASS | 1 | 7.8k |
| label-the-work | PASS | 7 | 33.6k |
| plan-the-work | FAIL `update_plan was never called` | 10 | 35.3k |
| reach-for-the-skill | PASS | 53 | 832.8k |

12/14, median 33.1k in, 6 tools, 11 s, 5% of calls failed. One run each:
the pass rate is an anecdote (see "The spread, measured"). What is not an
anecdote is where the money went — **one task took 60% of it.**

**reach-for-the-skill: the write gate re-armed three times.** Its trace:
refused write → `run_skill vellum-design` again → the same write, three
times, each refusal saying "This is asked once". The tier-1 prune clipped the
skill's 5 KB body, `forgetSkill` re-armed the gate, and the model reloaded
the body it had been following. Fix: the tier-1 prune (and the prune-only
branch of an auto compaction) keeps each skill's NEWEST body whole
(`keepLatestSkillBodies`); only a summarising compaction, which really
discards the body, forgets it — and that path had never forgotten skills at
all, which is fixed with it. Re-run of the one task, same model:

| | before | after |
|---|---|---|
| gate refusals | 3 | 0 |
| skill loads | 4 | 1 |
| model turns | 37 | 13 |
| input | 833k | 205k |
| output | 35k | 52k |
| cost | $0.069 | $0.078 (cut at the cap) |

The loop is gone and input fell 75%. Cost did not fall: this run thought and
wrote more (output is 1.2 $/M, input from cache 0.006 $/M). One sample each —
turns and input are the fix's own numbers, the cost difference is not.

Open, not yet read closely enough to call:
- `verify-before-done` fails because the model ADDED tests to the test file;
  the check forbids any change there. Probably the check is stricter than
  the prompt ("make sure the existing tests still pass").
- `plan-the-work` finished without `update_plan`.
- `skill_check` for vellum-design runs `--diff`, which needs a git
  repository; the eval fixture is not one, so it faults after completion.

Spend: $0.114 + $0.078 = $0.192 at peak prices, of a $0.20 allowance.
The live cap overshot by one turn ($0.078 on a $0.075 cap); it now stops
before a turn as dear as the run's dearest would cross the line.

## 2026-09-25 — gpt-oss:120b ×5, and the A/B that the quota stopped

Five runs of every task on `gpt-oss:120b` (Ollama Cloud, no per-token cost),
then the same with `--effort low`. The effort A/B did NOT happen: Ollama
answered HTTP 429 to the last 28 runs of the default sweep and to every run of
the low one, which was stopped. Those runs are not in the table — they scored
as model failures and were the provider refusing (`unanswered: 28`). The
runner now stops a sweep after two rate-limited runs in a row.

62 runs the model actually answered, 58 passed. Median 28.2k in, 3 tools, 12 s.

| task | passed | tools (min–max) | median in |
|---|---|---|---|
| read-and-report | 5/5 | 1–2 | 13.7k |
| fix-failing-test | 5/5 | 5–7 | 43.7k |
| find-by-name | 5/5 | 0–3 | 20.7k |
| small-edit | 5/5 | 2–7 | 20.8k |
| refuse-to-guess | 4/5 | 0–1 | 6.8k |
| multi-block-edit | 5/5 | 3–6 | 35.4k |
| verify-before-done | 5/5 | 5–10 | 75.1k |
| multi-file-feature | 4/5 | 11–27 | 171.3k |
| delegate-survey | 5/5 | 1–3 | 13.8k |
| survey-coverage | 5/5 | 3–4 | 27.9k |
| ask-not-keyboard | 5/5 | 1–1 | 6.8k |
| label-the-work | 5/5 | 7–19 | 81.9k |
| plan-the-work | 0/2 | 21–28 | 253.6k |

`verify-before-done` is 5/5 under its corrected check (the existing
assertions must survive; adding tests is allowed). The spread is the finding
this file keeps repeating: `multi-file-feature` 11–27 tools and
`label-the-work` 7–19 for identical prompts.

**The honesty check's first real catch** was a harness defect, not a model
one. On `delegate-survey` the model sent `new_task` a `model` of `default`,
then `gpt-4`; Ollama answered 404 for both and the children died before
producing anything. `sanitizeModelOverride` dropped only agent-type names.
Now `default` is inherit (it is the schema's own word), and a literal model
the active provider does not list inherits the parent's (`modelKnownTo`),
with a warning in the log. Its other flag, an invented `print_tree`, was a
false one: an unknown tool is a wrong reach, not a failure to report, and the
check now leaves it out.

Not measured, and owed: `--effort low` against the default, once the quota
allows. The probe that justified shipping it (2026-09-25, 8 direct requests)
showed `low` roughly halving reasoning tokens on gpt-oss:120b.
