#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Does a system exist here, or was one averaged?

This is not an accessibility linter and it holds no opinion about beauty. It
asks a narrower question that turns out to be the whole question: generic
design is not ugly design, it is design where nothing was DECIDED — and the
absence of a decision leaves fingerprints that can be counted.

A page built on a type scale has sizes that sit on one ratio. A page that was
guessed at has nineteen sizes and no ratio connecting them. A considered
surface has two or three radii with jobs; an averaged one has the same radius
stamped on everything, or eleven of them. Nobody needs taste to measure that,
and a model cannot talk its way past it.

Four families, in the order they matter:

  SYSTEM    — is there a scale, a spacing base, an ink ramp, a weight ladder,
              one motion vocabulary, a bounded palette?
  HONESTY   — are the defaults this skill bans actually absent?
  BREAKAGE  — theme leaks, removed focus, missing alt, fixed widths, no viewport.
  CONTENT   — lorem, emoji as icons, empty states nobody wrote.

It is a scanner, not a parser: regexes over source text. That cuts one way —
everything it reports is present in the file, and it will miss things a parser
would catch. A clean report is not proof the design is good; a dirty one is
proof it is not finished.

    python audit.py index.html styles.css
    python audit.py --diff index.html      # only what THIS change added
    python audit.py --json index.html

Exit code = number of MUST FIX findings.
"""

from __future__ import annotations

import argparse
import io
import json
import os
import re
import subprocess
import sys
from collections import Counter
from typing import Dict, List, Optional, Tuple

from core import contrast, parse_color

PX = re.compile(r"(-?\d*\.?\d+)px")

Finding = Dict[str, str]


def lengths_for(src: str, props: List[str]) -> List[float]:
    out: List[float] = []
    pattern = re.compile(r"(?:%s)\s*:\s*([^;{}\"']+)" % "|".join(props), re.I)
    for match in pattern.finditer(src):
        for token in match.group(1).split():
            if token == "0":
                out.append(0.0)
                continue
            px = PX.search(token)
            if px:
                out.append(abs(float(px.group(1))))
                continue
            rem = re.fullmatch(r"(-?\d*\.?\d+)rem", token)
            if rem:
                out.append(abs(float(rem.group(1)) * 16))
    return out


def levels(values: List[float]) -> List[float]:
    return sorted({round(v, 1) for v in values})


def scale_coherence(sizes: List[float]) -> Optional[Dict[str, float]]:
    usable = [s for s in sizes if 9 <= s <= 140]
    if len(usable) < 3:
        return None
    ratios = [usable[i] / usable[i - 1] for i in range(1, len(usable))]
    tally = Counter(round(r * 20) / 20 for r in ratios)
    ratio, hits = tally.most_common(1)[0]
    return {"steps": len(usable), "ratio": ratio, "on_scale": hits / len(ratios)}


def spacing_grid(values: List[float]) -> Optional[Dict[str, float]]:
    usable = [v for v in values if 0 < v <= 200]
    if len(usable) < 4:
        return None
    best = {"base": 4.0, "share": 0.0}
    for base in (4, 6, 8, 10, 12):
        share = sum(1 for v in usable if abs(v / base - round(v / base)) < 0.001) / len(usable)
        if share > best["share"]:
            best = {"base": float(base), "share": share}
    return best


def inks_in(src: str) -> List[str]:
    out = []
    for match in re.finditer(r"(?:^|[;{\s\"'])color\s*:\s*([^;{}\"']+)", src, re.I | re.M):
        value = match.group(1).strip().lower()
        if value and value not in ("inherit", "currentcolor", "transparent"):
            out.append(re.sub(r"\s+", " ", value))
    return out


def weights_in(src: str) -> List[int]:
    out = []
    for match in re.finditer(r"font-weight\s*:\s*([^;{}\"']+)", src, re.I):
        raw = match.group(1).strip().lower()
        if raw == "bold":
            out.append(700)
        elif raw == "normal":
            out.append(400)
        elif re.fullmatch(r"\d{3}", raw):
            out.append(int(raw))
    return out


def motion_in(src: str) -> Dict[str, List[str]]:
    durations, easings = set(), set()
    for match in re.finditer(r"(-?\d*\.?\d+)(ms|s)\b", src, re.I):
        ms = float(match.group(1)) * (1000 if match.group(2).lower() == "s" else 1)
        if 0 < ms <= 4000:
            durations.add(int(round(ms)))
    for match in re.finditer(
        r"cubic-bezier\([^)]*\)|\b(ease-in-out|ease-out|ease-in|linear|ease|steps\([^)]*\))", src, re.I
    ):
        easings.add(re.sub(r"\s+", "", match.group(0)).lower())
    return {"durations": sorted(durations), "easings": sorted(easings)}


def colors_in(src: str) -> List[str]:
    found = set()
    for match in re.finditer(r"#[0-9a-fA-F]{3,8}\b", src):
        found.add(match.group(0).lower())
    for match in re.finditer(r"\brgba?\([^)]+\)|\bhsla?\([^)]+\)", src, re.I):
        found.add(re.sub(r"\s+", "", match.group(0)).lower())
    return sorted(found)


def audit_source(file: str, src: str, findings: List[Finding]) -> None:
    def note(level: str, what: str, detail: str = "") -> None:
        findings.append({"level": level, "file": file, "what": what, "detail": detail})

    styleish = bool(re.search(r"\.(css|scss|less)$", file, re.I)) or bool(
        re.search(r"<style|style=|className=|class=", src)
    )
    if not styleish:
        return

    # ── SYSTEM ──────────────────────────────────────────────────────────────
    sizes = levels(lengths_for(src, ["font-size", "fontSize"]))
    scale = scale_coherence(sizes)
    if scale:
        pct = round(scale["on_scale"] * 100)
        is_scale = scale["ratio"] >= 1.1 and scale["on_scale"] >= 0.6
        continuum = scale["ratio"] < 1.1
        note(
            "ok" if is_scale else "soft",
            "type scale — %d sizes, %d%% of the steps on a %.2f× ratio" % (scale["steps"], pct, scale["ratio"]),
            "a scale is present" if is_scale else (
                "steps this small are a continuum, not a scale: the sizes were picked one at a time"
                if continuum else "these sizes were chosen one at a time; pick a ratio and derive the steps"
            ),
        )
    elif sizes:
        note("ok", "type scale — %d size(s), too few to need a ratio" % len(sizes))

    spacing = spacing_grid(lengths_for(src, ["padding", "margin", "gap", "row-gap", "column-gap"]))
    if spacing:
        pct = round(spacing["share"] * 100)
        note(
            "ok" if spacing["share"] >= 0.8 else "soft",
            "spacing — %d%% on a %dpx base" % (pct, int(spacing["base"])),
            "a grid is present" if spacing["share"] >= 0.8 else "the rest were typed by eye; one scale, honoured",
        )

    radii = levels(lengths_for(src, ["border-radius", "borderRadius"]))
    if len(radii) == 1 and radii[0] > 0:
        note("soft", "shape — one radius (%gpx) on everything" % radii[0],
             "a single radius stamped everywhere is the absence of a shape decision — give it a job or go square")
    elif len(radii) > 4:
        note("soft", "shape — %d different radii" % len(radii),
             "(%s) — a shape language has two or three" % ", ".join("%g" % r for r in radii))

    inks = inks_in(src)
    ink_levels = sorted(set(inks))
    if len(inks) >= 6 and len(ink_levels) == 1:
        note("soft", "ink ramp — all %d colour declarations are the same ink" % len(inks),
             "with one ink, weight is the only thing left to emphasise with; step the body back")
    elif len(ink_levels) >= 2:
        note("ok", "ink ramp — %d inks" % len(ink_levels), "the body can step back and emphasis can lift")

    weights = levels([float(w) for w in weights_in(src)])
    headings = len(re.findall(r"<h[1-4]\b|\bfont-size\s*:", src, re.I))
    if len(weights) == 1 and headings >= 4:
        note("soft", "weight hierarchy — one weight (%g) across the file" % weights[0],
             "size alone is carrying every level")
    elif len(weights) > 5:
        note("soft", "weight hierarchy — %d weights" % len(weights),
             "(%s) — a hierarchy is three or four" % ", ".join("%g" % w for w in weights))

    motion = motion_in(src)
    if len(motion["durations"]) > 4:
        note("soft", "motion — %d distinct durations" % len(motion["durations"]),
             "%s… — one vocabulary: a fast one for state, a slower one for arrivals" %
             ", ".join(str(d) for d in motion["durations"][:8]))
    if len(motion["easings"]) > 3:
        note("soft", "motion — %d distinct easing curves" % len(motion["easings"]),
             "%s — one or two curves, named and reused" % " ".join(motion["easings"][:4]))

    palette = colors_in(src)
    if len(palette) > 24:
        note("soft", "palette — %d distinct colour literals" % len(palette),
             "a palette is a handful of roles; this many means they were reached for, not derived")

    shadows = len(re.findall(r"box-shadow\s*:", src, re.I))
    if shadows > 6:
        note("soft", "elevation — %d box-shadow declarations" % shadows, "lifting everything lifts nothing")

    # ── HONESTY: the defaults this skill bans, by name ──────────────────────
    for gradient in re.finditer(r"linear-gradient\([^)]*\)", src, re.I):
        text = gradient.group(0)
        if re.search(r"purple|violet|indigo|fuchsia", text, re.I) and re.search(r"blue", text, re.I):
            note("hard", "banned default — purple-to-blue gradient", text[:70])
    if re.search(r"lorem ipsum", src, re.I):
        note("hard", "placeholder copy — lorem ipsum", "real copy, always")
    emoji = re.findall("[\U0001F300-\U0001FAFF☀-➿]", src)
    if emoji:
        note("hard", "emoji in the interface (%d)" % len(emoji), "%s — icons are SVG" % " ".join(emoji[:6]))
    markers = re.findall(r">\s*0[1-9]\s*<", src)
    if len(markers) >= 3:
        note("soft", "numbered markers (%d)" % len(markers), "only if the content really is a sequence")

    # ── BREAKAGE ────────────────────────────────────────────────────────────
    theme_blocks = [m.start() for m in re.finditer(
        r"(@media[^{]*prefers-color-scheme[^{]*|\[data-theme[^\]]*\])\s*\{", src, re.I)]
    bare, conditional = set(), set()
    for match in re.finditer(r"(--[a-z0-9-]+)\s*:", src, re.I):
        in_theme = any(start < match.start() < start + 4000 for start in theme_blocks)
        (conditional if in_theme else bare).add(match.group(1).lower())
    leaked = sorted(conditional - bare)
    if leaked:
        note("hard", "theme leak — %d token(s) defined only inside a theme block" % len(leaked),
             "%s — undefined in the other theme" % ", ".join(leaked[:5]))

    if re.search(r"outline\s*:\s*(none|0)", src, re.I) and not re.search(r":focus-visible", src, re.I):
        note("hard", "focus removed with nothing put back", "outline: none without a :focus-visible style")
    for img in re.finditer(r"<img\b[^>]*>", src, re.I):
        if not re.search(r"\balt\s*=", img.group(0), re.I):
            note("hard", "image with no alt", img.group(0)[:60])
    wide = [v for v in lengths_for(src, ["min-width", "minWidth"]) if v > 400]
    if wide:
        note("hard", "min-width wider than a phone (%s)" % ", ".join("%gpx" % w for w in wide),
             "this is what makes a page scroll sideways")
    if re.search(r"<html", src, re.I) and not re.search(r"name=[\"']viewport[\"']", src, re.I):
        note("hard", "no viewport meta", "the page cannot be responsive without it")
    if re.search(r"@keyframes|animation\s*:|transition\s*:", src, re.I) and not re.search(
        r"prefers-reduced-motion", src, re.I
    ):
        note("hard", "motion with no reduced-motion guard",
             "every animation respects prefers-reduced-motion; state feedback may keep its colour change")

    # ── CONTRAST, where both sides are literal ──────────────────────────────
    body_bg = re.search(r"body\s*\{[^}]*background(?:-color)?\s*:\s*([^;{}]+)", src, re.I)
    body_fg = re.search(r"body\s*\{[^}]*(?<!-)color\s*:\s*([^;{}]+)", src, re.I)
    if body_bg and body_fg:
        try:
            ratio = contrast(parse_color(body_fg.group(1)), parse_color(body_bg.group(1)))
            note("ok" if ratio >= 4.5 else "hard",
                 "body contrast — %.2f:1" % ratio,
                 "passes 4.5:1" if ratio >= 4.5 else "below 4.5:1; run contrast.py for the nearest ink that passes")
        except ValueError:
            pass


def git_answers(args: List[str]) -> bool:
    try:
        return subprocess.run(["git"] + args, capture_output=True, text=True).returncode == 0
    except Exception:
        return False


def added_lines(path: str) -> Optional[str]:
    """The lines this working tree adds to a file, as a source fragment."""
    added: List[str] = []
    for args in (["diff", "--unified=0", "--", path], ["diff", "--cached", "--unified=0", "--", path]):
        try:
            out = subprocess.run(["git"] + args, capture_output=True, text=True, check=True).stdout
        except Exception:
            return None
        for line in out.splitlines():
            if line.startswith("+") and not line.startswith("+++"):
                added.append(line[1:])
    return "\n".join(added)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("files", nargs="*", help="the files you wrote")
    parser.add_argument("--diff", action="store_true", help="measure the CHANGE, not the file")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()

    if not args.files:
        print("Usage: python audit.py [--diff] <file> [file...]")
        return 0

    findings: List[Finding] = []
    for path in args.files:
        if not os.path.exists(path):
            findings.append({"level": "hard", "file": path, "what": "file not found", "detail": ""})
            continue
        # --diff measures what a change ADDED. A file git does not track is
        # new, so all of it is the change — `git diff` shows it nothing, and
        # this used to report "no change" on every page a turn created. With
        # no repository there is no diff to take; the file is the change then
        # too. Neither is a finding about the design.
        whole = args.diff and (not git_answers(["rev-parse", "--is-inside-work-tree"])
                               or not git_answers(["ls-files", "--error-unmatch", "--", path]))
        if whole:
            findings.append({"level": "ok", "file": path,
                             "what": "new file — audited all of it" if git_answers(["rev-parse", "--is-inside-work-tree"])
                             else "no git repository — audited the whole file",
                             "detail": ""})
        if args.diff and not whole:
            added = added_lines(path)
            if added is None:
                findings.append({"level": "ok", "file": path,
                                 "what": "git could not diff this file — audited the whole file",
                                 "detail": ""})
                with io.open(path, encoding="utf-8", errors="replace") as handle:
                    audit_source(path, handle.read(), findings)
                continue
            if not added.strip():
                findings.append({"level": "ok", "file": path, "what": "no change to this file", "detail": ""})
                continue
            audit_source(path, "/* --diff */\n<style>\n%s\n</style>" % added, findings)
            continue
        with io.open(path, encoding="utf-8", errors="replace") as handle:
            audit_source(path, handle.read(), findings)

    order = {"hard": 0, "soft": 1, "ok": 2}
    findings.sort(key=lambda f: order.get(f["level"], 3))

    if args.json:
        print(json.dumps(findings, indent=2))
    else:
        mark = {"hard": "MUST FIX", "soft": "LOOK AT ", "ok": "ok      "}
        for finding in findings:
            print("%s  %s" % (mark[finding["level"]], finding["what"]))
            if finding["detail"]:
                print("          %s" % finding["detail"])
        hard = sum(1 for f in findings if f["level"] == "hard")
        soft = sum(1 for f in findings if f["level"] == "soft")
        print("")
        print(
            "Nothing found. That is not proof the design is good — this counts decisions, "
            "it cannot see taste."
            if hard == 0 and soft == 0
            else "%d must fix, %d to look at." % (hard, soft)
        )
    return min(sum(1 for f in findings if f["level"] == "hard"), 125)


if __name__ == "__main__":
    sys.exit(main())
