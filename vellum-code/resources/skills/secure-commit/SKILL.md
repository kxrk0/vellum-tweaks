---
name: secure-commit
description: Stage + commit + sign + push the current changes with a well-formed commit message. Runs lint + tests first.
arguments:
  - name: message
    description: Commit message. If omitted, agent infers from diff.
---

# Secure commit

Pre-flight:
1. `git_status` — confirm there are changes
2. `run_eslint` + `run_tsc` — must pass (or ask user to fix first)

Commit:
3. Stage relevant files (`git_branch` info to confirm we're on a feature branch, NOT main)
4. `git_commit` with $message (or generate one from diff if missing)
5. Wait for diff approval

Push (only if user confirms):
6. `git_push` to current branch's tracking remote

Output a summary with the commit hash and PR URL guess.
