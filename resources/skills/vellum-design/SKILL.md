---
name: vellum-design
description: >-
  Frontend design, decided rather than defaulted. Use before writing ANY UI — a
  page, a component, a colour, a layout, a motion — and when reviewing or
  rebuilding one. Hands over constraints the model did not choose, compiles them
  into a real token system, and proves the result with numbers instead of
  adjectives. Searchable local corpus: 14 styles, 16 palettes, 16 type pairings,
  12 motion presets, 32 rules, 8 icon sets.
paths:
  - '**/*.tsx'
  - '**/*.jsx'
  - '**/*.vue'
  - '**/*.svelte'
  - '**/*.css'
  - '**/*.scss'
  - '**/*.html'
# The harness runs these; skipping them is not an option the model has.
checks:
  - name: design audit of the lines this turn added
    when: turn-end
    run: python "$VELLUM_SKILL_DIR/scripts/audit.py" --diff $VELLUM_TOUCHED_FILES
# Tools that exist only in a session that loaded this skill — they cost no
# tokens anywhere else.
tools:
  - name: design_direction
    description: >-
      Structural constraints for this project — type strategy, scale, layout,
      separation, accent, shape, motion, density, structure — derived
      deterministically from the project name. Pass avoid=<id> to derive past a
      direction already seen. Run this FIRST, before any design decision.
    command: python "{{skill_dir}}/scripts/direction.py" --seed "{{seed}}" --avoid {{avoid}}
    input_schema:
      properties:
        seed:
          type: string
          description: Project or surface name. One project, one direction.
        avoid:
          type: string
          description: >-
            A direction id already shown, to derive past. Pass "none" on the
            first call — an argument cannot be empty.
      required: [seed, avoid]
  - name: design_search
    description: >-
      Ask the local corpus. Domains: style, palette, type, motion, rule, icons.
      Two to five meaningful words. Returns rows with ids you can pass to
      design_system.
    command: python "{{skill_dir}}/scripts/search.py" "{{query}}" --domain {{domain}}
    input_schema:
      properties:
        query:
          type: string
        domain:
          type: string
          description: style | palette | type | motion | rule | icons
      required: [query, domain]
  - name: design_system
    description: >-
      Compile a palette id and a type-pairing id into real values — a computed
      type scale, a spacing scale, an ink ramp measured against its own ground,
      radii and one motion vocabulary — written as tokens.css and SYSTEM.md.
      Exit code is the number of contrast failures.
    command: python "{{skill_dir}}/scripts/system.py" --palette {{palette}} --type {{type}} --out {{out}}
    input_schema:
      properties:
        palette:
          type: string
          description: An id from the palette domain.
        type:
          type: string
          description: An id from the type domain.
        out:
          type: string
          description: Directory to write tokens.css and SYSTEM.md into.
      required: [palette, type, out]
  - name: design_audit
    description: >-
      Count the decisions in what you wrote — type scale, spacing base, ink
      ramp, weight hierarchy, motion vocabulary, banned defaults, theme leaks,
      focus, alt, viewport, reduced motion. Exit code is the MUST FIX count.
    command: python "{{skill_dir}}/scripts/audit.py" {{files}}
    input_schema:
      properties:
        files:
          type: string
          description: Space-separated paths, relative to the workspace root.
      required: [files]
  - name: design_contrast
    description: >-
      The real contrast ratio of an ink on a surface, and the nearest ink that
      would pass when it does not. Body text needs 4.5:1.
    command: python "{{skill_dir}}/scripts/contrast.py" "{{ink}} on {{surface}}"
    input_schema:
      properties:
        ink:
          type: string
        surface:
          type: string
      required: [ink, surface]
---

# Vellum design

Generic design is not a taste failure. It is what comes out when nothing forces
a choice: asked for an interface with no constraints, a model returns the
average of every interface it has seen, and the average of everything looks
like nothing.

So this skill does two things a checklist cannot. It hands you constraints you
did not pick, and it turns your claims into numbers.

Work through the steps in order. Put them in `update_plan` first.

## 1. Take the direction

Call `design_direction` with the project name. Eight structural axes come back,
deterministic for this project — which is what makes two screens of one product
look like one product.

**Build inside them.** You may reject exactly ONE axis, by naming it and saying
what the subject demands instead ("square shape language, but this is a
children's reading app and the corners have to soften"). Rejecting two is not a
rejection, it is a retreat to your default.

A second attempt at the same surface passes the id back as `avoid` — otherwise
"try again" returns the same eight lines.

## 2. Name the subject

Answer in two or three sentences, in your visible reply:

- **What is this and who is looking at it?** The surface and its one job.
- **What is this thing's world?** Its materials, instruments, units,
  vocabulary, the documents it already has. A bookbindery has signatures, board
  thickness, grain direction and a press. A trading tool has tickers, decimals
  and a market clock.

Every distinctive decision below comes from here, not from a mood. Carry at
least one detail only this subject would have into the interface — as content,
not ornament.

## 3. Read what is already here

Find the project's existing answer and use it:

- Tokens, theme files, `globals.css` / `tokens.css`. Name the file you read.
- The component nearest to what you are building — match its spacing, radius,
  type sizes, hover.
- The icon set in use. One library per project, never two.

Where the project has an answer, the project wins over the direction. A second
way to do what the codebase already does one way is a bug.

## 4. Compile the system

Search the corpus for a palette and a type pairing that fit §1 and §2
(`design_search`, domains `palette` and `type`), then call `design_system` with
both ids. It writes `tokens.css` and `SYSTEM.md`: a computed type scale, one
spacing scale, an ink ramp **measured** against its own ground, radii and one
motion vocabulary.

Read the contrast table it prints. Where a level fails, it names the nearest
ink that passes — take it, or stop calling that level text.

If the project already has tokens, do not overwrite them: build the system, then
say in one line which of its values differ from the project's and which wins.

## 5. Name the default you are avoiding

Write the sentence before you build:

> The obvious version of this would be ___, and I am not doing that because ___.

If the first blank cannot be filled, the thinking has not happened yet. The
banned defaults are in `references/law.md` §3 — read it if you want the list.

## 6. Build it

Follow what you wrote. Real copy, never lorem ipsum. Empty, loading and error
states are part of the build, not a follow-up.

## 7. Prove it

Assertions are not evidence, and "I checked" is an assertion.

- `design_audit` on every file you wrote. **Every MUST FIX is fixed before you
  are done.** A LOOK AT is a question you answer in your reply: "one radius
  everywhere" is a finding if it was an accident and an answer if §1 chose it.
- `design_contrast` on the real pairs — body ink, muted ink, accent on its
  ground — **in both themes**. A ratio that passes on one ground routinely
  fails on the other.
- Then the things no script can see: the 30-word title, the empty state, the
  360px width, the tab order.

**The harness runs the audit for you** after any turn that writes a file this
skill covers, and hands back what failed. That is not a suggestion to run it
again — it is the result.

Reviewing a change to a file that already existed? Add `--diff` on the command
line: it measures what you ADDED rather than what the file already was.

## 8. Say what you decided

Close with four short lines and no more:

1. The axis you rejected, if you rejected one.
2. The subject detail you carried in.
3. The default you avoided.
4. The contrast numbers, as numbers.

---

**Files.** `references/law.md` is the reasoning behind every rule above — read
it when a decision is contested. `references/checklist.md` is the pre-delivery
list. `scripts/selftest.py` proves the tools work on this machine; run it if a
script ever answers strangely.
