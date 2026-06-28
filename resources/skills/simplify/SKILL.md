---
name: simplify
description: Review uncommitted changes for refactoring opportunities — duplicated code, unnecessary complexity, missed reuse.
arguments:
  - name: target
    description: Optional file or path glob. Default = uncommitted changes.
---

# Simplify review

Run a focused refactor pass on $ARGUMENTS (or `git_diff` output if no argument).

For each candidate change:
- Identify duplication, deep nesting, magic numbers, missed abstraction.
- Propose 1-3 concrete refactors with diff approval.
- Skip subjective "could be cleaner" comments — only suggest where there's real gain.

End with `attempt_completion` summarizing what was changed and what was deferred.
