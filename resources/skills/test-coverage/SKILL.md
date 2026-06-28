---
name: test-coverage
description: Find files with low or missing test coverage and write tests for them.
arguments:
  - name: threshold
    description: Coverage % threshold below which to suggest tests. Default 70.
---

# Test coverage gap finder

Find untested code and write tests for it.

Steps:
1. Run the project's test suite with coverage (`npm test -- --coverage` or framework-specific)
2. Parse the report for files below $threshold% coverage
3. For each file:
   - Read it (`read_file`)
   - Identify untested branches / functions
   - Write tests in the project's existing test pattern
   - Apply with diff approval
4. Re-run coverage to confirm improvement
