#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
A starting point that is not the model's favourite one.

Asked to design something, a language model lands in the same small region
every time: one accent hue, one card, one radius, a grid of three. The problem
is not missing taste — it is that nothing forces a CHOICE, so the average of
everything comes back, and the average of everything looks like nothing.

This holds no opinions about what is good. It picks structural commitments from
a space too large to average, deterministically, and hands them over as
constraints. A constraint the model did not choose is the one thing it cannot
regress to the mean on.

DETERMINISTIC BY PROJECT, not by call: one project, one direction — that is
what makes a product look like itself. Two projects differ; two screens in one
project agree. `--seed` gives a deliberately separate surface its own, and
`--avoid` takes the id of a direction already seen and derives past it, so
"try again" means something.

    python direction.py
    python direction.py --seed checkout
    python direction.py --avoid 3f2a91c4 --avoid 7b0d5e12
    python direction.py --json
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from typing import Dict, List

from core import load

# Each axis is a real decision with consequences, and every option is a
# position somebody has shipped. The model still decides everything below the
# axis; what it does not get to do is start from the middle.
AXES: Dict[str, List[str]] = {
    "type_strategy": [
        "One family, many weights — hierarchy from weight and size alone, no second face.",
        "A display face with real character against a quiet workhorse body face.",
        "A serif for reading and a grotesque for chrome — the two never mix within a block.",
        "Monospace as the voice of the product, with a proportional face only for long prose.",
        "A condensed face for headings against a wide body face — contrast from width, not size.",
    ],
    "scale": [
        "1.2 (minor third) — dense, technical, many steps close together.",
        "1.25 (major third) — the safe middle; earn it or move off it.",
        "1.333 (perfect fourth) — editorial, clear jumps.",
        "1.5 (perfect fifth) — few sizes, each decisive.",
    ],
    "layout": [
        "Single column, generous measure — the page is a document and reads top to bottom.",
        "Asymmetric two-column: a narrow rail of orientation against a wide field of work.",
        "Dense grid, hairline-divided — a register where alignment does the work.",
        "Stacked full-bleed bands, each one a single idea at its own rhythm.",
        "Centre-weighted with deliberate margin — the content is an object on a surface.",
    ],
    "separation": [
        "Hairlines only — no fills, no shadows; structure is drawn, not stacked.",
        "Ground changes — surfaces differ by one step of lightness and nothing else.",
        "Space alone — no borders at all; grouping is entirely a function of distance.",
        "One elevated object per screen; everything else sits flat on the ground.",
    ],
    "accent": [
        "One accent, on at most two things per screen; everything else is ink.",
        "No accent at all — the strongest ink IS the emphasis; colour is reserved for status.",
        "A warm and a cool ink in dialogue, neither of them a brand colour.",
        "Accent as a surface, never as text — colour arrives as a ground you read on.",
    ],
    "shape": [
        "Square. No radius anywhere; the grid is visible and unapologetic.",
        "One small radius (4–6px) on everything, applied consistently.",
        "Pill for controls, square for containers — shape says what is pressable.",
        "Large radius on surfaces (12–16px), square on inline elements.",
    ],
    "motion": [
        "None beyond state feedback. Nothing moves that is not answering a click.",
        "Transitions on state only, 120–180ms, no easing theatrics.",
        "One orchestrated moment on entry; everything after it is still.",
        "Motion carries hierarchy — things arrive in the order they matter, once.",
    ],
    "density": [
        "Airy — the page can afford to breathe and the content is short.",
        "Tight — a professional tool where more on screen beats more comfortable.",
        "Mixed — dense where the work is, airy where the reading is.",
    ],
    "structure": [
        "Numbered sections — the page is a specification and says so.",
        "Eyebrow labels over every section, set in the smallest size in the system.",
        "Rules that run to the edge, dividing the page into registers.",
        "No structural devices at all — position and space carry everything.",
    ],
}


def fnv1a(text: str) -> int:
    """FNV-1a: small, stable across machines and versions, no dependency."""
    h = 0x811C9DC5
    for ch in text:
        h ^= ord(ch) & 0xFF
        h = (h * 0x01000193) & 0xFFFFFFFF
    return h


def mix32(h: int) -> int:
    """
    Avalanche the hash so every output bit depends on every input bit.

    `pick` reduces with `% len(options)`, and six of the nine axes have four
    options — so those six were decided by the LOW TWO BITS of the hash alone.
    In FNV-1a the low k bits are a self-contained state machine: `h = (h ^ c) * P`
    taken mod 4 depends only on the previous value mod 4 and the character, so
    hashing two related strings walks those bits through a fixed permutation. For
    the seed suffix the old code used on a retry, that permutation was the
    IDENTITY — measured, appending "#1" left the value mod 4 unchanged in 2000 of
    2000 samples. Prefixing instead does not help either, for the same reason.

    So it is not the string that has to change, it is the reduction. This is
    murmur3's finalizer, which mixes the high bits down before anything is taken
    modulo. NOTE: it moves every direction, including canonical ones — a project
    seeded today derives differently than it did before this commit. That is a
    one-time change, taken deliberately rather than carrying a reduction that
    could only see two bits.
    """
    h = (h ^ (h >> 16)) & 0xFFFFFFFF
    h = (h * 0x85EBCA6B) & 0xFFFFFFFF
    h = (h ^ (h >> 13)) & 0xFFFFFFFF
    h = (h * 0xC2B2AE35) & 0xFFFFFFFF
    return (h ^ (h >> 16)) & 0xFFFFFFFF


def pick(options: List[str], seed: str, salt: str) -> str:
    return options[mix32(fnv1a("%s:%s" % (salt, seed))) % len(options)]


def derive(seed: str, attempt: int = 0) -> Dict[str, str]:
    """
    The direction for `seed`. `attempt` walks past directions already seen.

    The attempt rides in the SALT rather than on the end of the seed. That is
    not what fixes a retry — `mix32` is — but it keeps the varying part out of
    the project name, so a seed is only ever a seed.

    Retries used to barely retry: measured across eight project names,
    `--avoid <id>` moved a mean of 2.5 axes out of 9, always the same three.
    See `mix32` for why, and `scripts/skill-direction.test.mjs` for the floor
    that now holds it: a retry moves more than half the structure, and no axis
    is frozen across six different projects.
    """
    if attempt == 0:
        return {axis: pick(options, seed, axis) for axis, options in AXES.items()}
    return {
        axis: pick(options, seed, "%d/%s" % (attempt, axis))
        for axis, options in AXES.items()
    }


def direction_id(direction: Dict[str, str]) -> str:
    return "%08x" % fnv1a("|".join(direction.values()))


def suggest_from_corpus(direction: Dict[str, str]) -> Dict[str, str]:
    """
    One style, one palette and one type pairing that FIT the axes.

    Not a fourth source of truth: a starting row from the corpus, scored on the
    words the axes already used. The reader overrules it freely — and has to,
    when the subject says otherwise.
    """
    from core import search as corpus_search

    style_q = " ".join([direction["layout"], direction["separation"], direction["density"]])
    palette_q = " ".join([direction["accent"], direction["motion"]])
    type_q = " ".join([direction["type_strategy"], direction["scale"]])
    out = {}
    for key, domain, query in (
        ("style", "style", style_q),
        ("palette", "palette", palette_q),
        ("type", "type", type_q),
    ):
        hits = corpus_search(domain, query, 1)
        if hits:
            row = hits[0][1]
            out[key] = row.get("id", "")
    return out


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seed", default="", help="defaults to the current directory name")
    parser.add_argument("--avoid", action="append", default=[], help="a direction id to derive past")
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--no-suggest", action="store_true", help="axes only, no corpus rows")
    args = parser.parse_args()

    seed = args.seed or os.path.basename(os.getcwd()) or "vellum"
    avoid = {a.strip().lower() for a in args.avoid if a.strip()}

    direction = derive(seed)
    attempt = 0
    while direction_id(direction) in avoid and attempt < 64:
        attempt += 1
        direction = derive(seed, attempt)
    ident = direction_id(direction)
    exhausted = ident in avoid

    suggestions = {} if args.no_suggest else suggest_from_corpus(direction)

    if args.json:
        print(json.dumps(
            {"seed": seed, "id": ident, "attempt": attempt, "direction": direction,
             "suggestions": suggestions},
            indent=2,
        ))
        return 0

    label = lambda k: k.replace("_", " ")
    print('Direction for "%s" — the starting constraints for this project:' % seed)
    print("")
    for axis, choice in direction.items():
        print("- **%s** — %s" % (label(axis), choice))
    if suggestions:
        print("")
        print("Nearest rows in the corpus (starting points, not verdicts):")
        for key, value in suggestions.items():
            print("- %-8s %s" % (key, value))
    print("")
    if exhausted:
        print("id: %s — every derivation up to the limit is on the avoid list; this one repeats." % ident)
    elif attempt == 0:
        print("id: %s — pass `--avoid %s` for a different direction on a second attempt." % (ident, ident))
    else:
        print("id: %s — derivation %d, past %d avoided direction(s)." % (ident, attempt, len(avoid)))
    print("")
    print("You may reject exactly ONE axis, by naming it and saying what the subject")
    print("demands instead. Rejecting two is a retreat to your default.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
