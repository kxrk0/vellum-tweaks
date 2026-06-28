---
name: init
description: Analyze the current workspace and generate a CLAUDE.md with the right conventions, build commands, and pitfalls. Interactive — asks confirmation before writing.
disable-model-invocation: true
---

# Initialize project memory

You are about to create or refresh CLAUDE.md for this workspace. Follow this flow:

1. **Scan the workspace** using `analyze_project` to capture conventions.
2. **Read README + package.json** to extract project description + scripts.
3. **Survey 3-5 source files** to absorb code style.
4. **Draft CLAUDE.md** with sections: Project name, Stack, Build commands, Test commands, Conventions, Watch-outs, Compact instructions.
5. **Show the draft**, ask the user to approve. Use `ask_followup_question` with apply/edit/reject options.
6. **Write CLAUDE.md** via `write_to_file` (with diff approval).

Keep it under 200 lines. Lead with the most-violated conventions.
