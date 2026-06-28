---
name: batch
description: Plan a large-scale change across N independent worktrees, each delegated to a subagent that opens its own PR.
context: fork
arguments:
  - name: change
    description: Description of the change to apply across files. Required.
  - name: count
    description: How many parallel subagents (5-30). Default 10.
---

# Batch parallel refactor

Decompose this change into $count independent slices: $change

For each slice:
1. Create a git worktree on a feature branch
2. Spawn a subagent (`new_task`) to apply the change in isolation
3. Open a PR for that worktree's branch

Coordinate at the end: list all PRs, dependencies, conflicts.
