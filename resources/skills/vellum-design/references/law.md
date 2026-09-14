# The law

Read this when a decision is contested, not on every turn. The SKILL.md says
what to do; this says why, and what to answer when the model's instinct
disagrees.

## 1. Generic is not a taste failure

Asked for an interface with no constraints, a model returns the average of
every interface it has seen, and the average of everything looks like nothing.
That is the whole mechanism. It is not fixed by trying harder or by adding
adjectives to a prompt — it is fixed by constraints the model did not choose
and by measurements it cannot argue with.

Hence the two halves of this skill: `direction.py` hands over commitments, and
`audit.py` / `contrast.py` / `system.py` turn claims into numbers.

## 2. The subject is the source

Every distinctive decision comes from the subject's own world — its materials,
instruments, units, vocabulary and documents. A bookbindery has signatures,
board thickness, grain direction and a press. A trading tool has tickers,
decimals and a market clock. A page about a subject that could be about
anything else was designed from a mood, not from the work.

Carry at least one detail only this subject would have into the interface, as
**content**, not ornament.

## 3. The banned defaults

If the plan contains one of these, it is not a plan yet:

- A purple-to-blue gradient hero.
- A centred card with a shadow on a grey page.
- A three-column icon / title / paragraph feature grid.
- Emoji as icons, or icons from two libraries.
- Numbered step markers (01 / 02 / 03) on content that is not a sequence.
- An accent bar on the left of every rounded card.
- Inter or Space Grotesk chosen because nothing else was considered.
- A single word in a headline coloured or italicised for emphasis.
- "Modern, clean, minimalist" as the entire rationale.

`audit.py` catches the ones a scanner can see. The rest are caught by writing
the sentence in §6 before building.

## 4. Emphasis needs somewhere to lift from

A page set in one ink is a grey field: nothing can stand out of it, because
everything is already at the top. The ink ramp — a body ink stepped back from
the strongest, a muted ink under that — is what makes bold, headings and links
mean anything. `system.py` computes the ramp and measures every level against
its own ground.

The same logic holds for weight (two to four, each with a job), for motion
(one vocabulary, three or four durations) and for colour (one accent, spent
once per screen).

## 5. Structure is information

A rule, a number, an eyebrow, a divider, a border: each one should encode
something about the content. Structure that means nothing is noise with
alignment. Before adding a device, say what it tells the reader; if the answer
is "it looks more designed", remove it.

## 6. Name the default you are avoiding

Before building, write the sentence:

> The obvious version of this would be ___, and I am not doing that because ___.

If the first blank cannot be filled, the thinking has not happened yet.

## 7. Evidence, not adjectives

- "AA compliant" is a claim; `contrast.py` is a number.
- "It has a type scale" is a claim; `audit.py` reports the ratio and how much
  of the scale honours it.
- "I checked the design" is a claim; the harness runs `audit.py --diff` after
  a turn that writes a file this skill covers, and hands back what failed.

A clean report is not proof the design is good — these tools count decisions
and cannot see taste. A dirty report is proof it is not finished.

## 8. The quality floor

Below this, nothing else counts:

- Real copy. Empty, loading and error states written, not defaulted.
- Keyboard reaches every control, and focus is visible.
- Body text at 4.5:1; large text at 3:1; both themes.
- Nothing overlaps at the width where two neighbours are closest.
- `prefers-reduced-motion` honoured by everything that travels.
- One icon set, SVG, with accessible names.
- No layout shift on load; images sized; fonts with a fallback stack.

## 9. When the corpus and the subject disagree

The corpus is an input, not an authority. A returned palette that does not fit
the product is a rejected palette, not a new brand. Say which row was rejected
and why — one sentence — then proceed with the subject's answer.
