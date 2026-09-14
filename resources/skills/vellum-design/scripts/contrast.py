#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Contrast, computed rather than asserted.

"AA compliant" is the easiest sentence in the world to write and one of the
easiest to be wrong about: the eye is a poor photometer and a model has none.
This turns the claim into a number, so a palette either passes or is shown not
to — and when it fails, it says which value would have passed.

    python contrast.py "#E9E7E3 on #151515" "#8A8A88 on #151515"
    python contrast.py --pairs ink=#E9E7E3,muted=#8A8A88 --on #151515
    python contrast.py "#9E2B3F on #F4F1EC" --large

Exit code is the number of pairs below target, so a caller can gate on it.
"""

from __future__ import annotations

import argparse
import sys
from typing import List, Tuple

from core import contrast, parse_color, readable_on, to_hex

BODY_TARGET = 4.5
LARGE_TARGET = 3.0


def parse_pairs(args: argparse.Namespace) -> List[Tuple[str, str, str]]:
    """(label, fg, bg) for every pair the caller described."""
    out: List[Tuple[str, str, str]] = []
    for spec in args.pair or []:
        if " on " not in spec:
            raise SystemExit('A pair reads "<ink> on <surface>": %r' % spec)
        fg, bg = spec.split(" on ", 1)
        out.append((fg.strip(), fg.strip(), bg.strip()))
    if args.pairs:
        if not args.on:
            raise SystemExit("--pairs needs --on <surface>")
        for item in args.pairs.split(","):
            if "=" not in item:
                raise SystemExit("--pairs reads name=#hex,name=#hex")
            label, value = item.split("=", 1)
            out.append((label.strip(), value.strip(), args.on.strip()))
    return out


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pair", nargs="*", help='"<ink> on <surface>"')
    parser.add_argument("--pairs", help="name=#hex,name=#hex")
    parser.add_argument("--on", help="the surface for --pairs")
    parser.add_argument("--large", action="store_true", help="score against the large-text target (3:1)")
    parser.add_argument("--quiet", action="store_true", help="only the failures")
    args = parser.parse_args()

    pairs = parse_pairs(args)
    if not pairs:
        parser.error('nothing to measure — pass "<ink> on <surface>" or --pairs/--on')

    target = LARGE_TARGET if args.large else BODY_TARGET
    failures = 0
    for label, fg, bg in pairs:
        try:
            fg_rgb, bg_rgb = parse_color(fg), parse_color(bg)
        except ValueError as err:
            print("? %s — %s" % (label, err))
            failures += 1
            continue
        ratio = contrast(fg_rgb, bg_rgb)
        ok = ratio >= target
        if not ok:
            failures += 1
        if ok and args.quiet:
            continue
        line = "%-18s %s on %s   %5.2f:1  %s" % (
            label, to_hex(fg_rgb), to_hex(bg_rgb), ratio, "ok" if ok else "FAILS %.1f:1" % target
        )
        print(line)
        if not ok:
            fixed = readable_on(bg_rgb, target)
            print("%-18s nearest ink that passes on this ground: %s (%.2f:1)" % (
                "", to_hex(fixed), contrast(fixed, bg_rgb)
            ))
            if ratio < 3.0:
                print("%-18s below 3:1 this is not a text colour at any size." % "")

    if not args.quiet:
        print("")
        print("%d pair(s), %d below %.1f:1." % (len(pairs), failures, target))
        print("Check the other theme too: a ratio that passes on one ground routinely")
        print("fails on the other.")
    return min(failures, 125)


if __name__ == "__main__":
    sys.exit(main())
