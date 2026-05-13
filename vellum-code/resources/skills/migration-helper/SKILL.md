---
name: migration-helper
description: Guide a framework migration (e.g., React 18 → 19, Next 14 → 15). Reads breaking changes, makes changes incrementally with verification gates.
arguments:
  - name: from
    description: Current version. Required.
  - name: to
    description: Target version. Required.
  - name: framework
    description: Framework name. Default = inferred from package.json.
---

# Migration helper

Migrate $framework from $from to $to.

Steps:
1. Fetch the framework's migration guide (`web_fetch_markdown`)
2. List breaking changes that affect this codebase
3. For each breaking change: search workspace for affected code (`semantic_search` or `search_files`)
4. Apply fixes incrementally, running `run_tsc` after each
5. Update package.json, run `npm_install`
6. Run tests
7. Final commit via `secure-commit`
