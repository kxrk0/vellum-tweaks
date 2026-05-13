---
name: loop
description: Watch a long-running task and react to its output. Useful for build watchers, test runners, deployment polling.
arguments:
  - name: command
    description: Shell command to monitor. Required.
  - name: interval
    description: Seconds between checks. Default 5.
---

# Loop watcher

Monitor `$command` every $interval seconds.

Each iteration:
1. Run the command via `execute_command`.
2. Inspect output for errors, warnings, success patterns.
3. If errors: propose a fix and apply with diff approval.
4. If success: stop the loop.

Use `attempt_completion` only when stopping.
