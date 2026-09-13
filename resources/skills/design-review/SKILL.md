---
name: design-review
description: Use before writing any UI — a page, a component, a colour, a layout, a motion. Forces a design to be decided rather than defaulted, and checks the result with numbers instead of adjectives.
paths:
  - '**/*.tsx'
  - '**/*.jsx'
  - '**/*.vue'
  - '**/*.svelte'
  - '**/*.css'
  - '**/*.scss'
  - '**/*.html'
---

# Design review

Generic design is not a taste failure. It is what comes out when nothing forces
a choice: asked for an interface with no constraints, a model returns the
average of every interface it has seen, and the average of everything looks
like nothing. So this skill does two things a checklist cannot — it hands you
constraints you did not pick, and it turns your claims into numbers.

## 1. The direction — already chosen, not up for negotiation

!`node "$VELLUM_SKILL_DIR/direction.mjs"`

These are structural commitments for this project, derived from it and stable
across every screen in it — which is what makes a product look like itself
rather than like eight different people. **Build inside them.**

You may reject exactly one axis, and only by naming it and saying what the
subject demands instead ("square shape language, but this is a children's
reading app and the corners have to soften"). Rejecting two is not a rejection,
it is a retreat to your default. If a surface genuinely stands apart from the
rest of the product, re-run the generator with its own seed:
`node "$VELLUM_SKILL_DIR/direction.mjs" --seed "checkout"`.

## 2. The subject — where everything else comes from

Answer in two or three sentences, in your visible reply:

- **What is this and who is looking at it?** Name the surface and its one job.
- **What is this thing's world?** Its materials, its instruments, its units,
  its vocabulary, the documents it already has. A jam maker has labels, jar
  lids, net weights and a harvest year. A trading tool has tickers, decimals
  and a market clock. **Every distinctive design decision below comes from
  here, not from a mood.** This is the difference between a page about a
  subject and a page that could be about anything.

Carry at least one detail only this subject would have into the actual
interface — a real unit, a real document convention, a real term of art. As
content, not ornament.

## 3. What is already here

Read before you invent. Find the project's existing answer and use it:

- Tokens, theme files, `globals.css` / `tokens.css`. Name the file you read.
- The component nearest to what you are building — match its spacing, radius,
  type sizes, hover.
- The icon set in use. One library per project, never two.

Where the project has an answer, the project wins over the direction above.
A second way to do what the codebase already does one way is a bug.

## 4. Derive the system

From §1 and §2, write the system out before you build it. Values, not adjectives.

- **Colour.** Semantic roles — surface, ink, accent, danger. Every value from
  the project's tokens where they exist. A colour whose only definition lives
  inside a media query or a `[data-theme]` block does not exist in the other
  theme.
- **Type.** The faces and the scale ratio §1 gave you. Compute the steps and
  list them. Body text near 65 characters a line.
- **Space.** One scale. Layout with flex or grid and `gap`, never per-element
  margins that collapse and double.
- **Shape, separation, motion, density.** Already decided in §1 — say what
  each one means in this specific screen.

## 5. Name the default you are avoiding

Before you build, write the sentence: *"The obvious version of this would be
___, and I am not doing that because ___."* If you cannot fill the first blank
you have not thought about it yet.

These are the defaults. If your plan contains one, it is not a plan yet:

- A purple-to-blue gradient hero.
- A centred card with a shadow on a grey page.
- A three-column icon / title / paragraph feature grid.
- Emoji as icons, or icons from two different libraries.
- Numbered step markers (01 / 02 / 03) on content that is not a sequence.
- An accent bar on the left of every rounded card.
- Inter or Space Grotesk chosen because nothing else was considered.
- "Modern, clean, minimalist" as the entire rationale.

## 6. Build it

Follow what you wrote. Real copy, never lorem ipsum.

## 7. Prove it

Assertions are not evidence, and "I checked" is an assertion. Run both tools on
what you actually wrote, and paste the output.

**The audit** — does a system exist here, or was one averaged?

```
node "$VELLUM_SKILL_DIR/audit.mjs" <the files you wrote>
```

It counts decisions rather than judging taste: whether the sizes sit on a
ratio, whether the spacing has a base, how many radii and colours and shadows
are in play, and whether the defaults §5 bans are actually absent. It also
catches the breakage a reader hits — a token defined only inside a theme block
(undefined in the other theme), `outline: none` with nothing put back, an image
with no alt, a `min-width` wider than a phone, a missing viewport meta.

**Every MUST FIX is fixed before you are done.** A LOOK AT is a question you
answer in your reply: "one radius everywhere" is a finding if it was an
accident and an answer if §1 chose it.

A clean report is not proof the design is good — the tool counts decisions and
cannot see taste. A dirty one is proof it is not finished.

**The contrast** — the palette you actually used:

```
node "$VELLUM_SKILL_DIR/contrast.mjs" "<ink> on <surface>" "<muted> on <surface>"
```

Body text needs 4.5:1. Below 3:1 is not a text colour at any size — change it
or stop calling it text. Check the second theme too; a ratio that passes on one
ground routinely fails on the other.

**Then the things no script can see:**

- **Empty, long and broken states** — a 30-word title, no results, a failed
  load.
- **Nothing overlaps** at the width where two neighbours are closest.
- **Keyboard** reaches every control in a sensible order.

## 8. Say what you decided

Close with: the direction axis you rejected if you rejected one; the subject
detail you carried in; the default you avoided; and the contrast numbers. Four
short lines. A reader of the diff should be able to see the design was decided,
and where.
