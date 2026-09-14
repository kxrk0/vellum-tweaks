#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Shared machinery for the vellum-design scripts.

Three things live here because every script needs at least two of them:

  * the corpus loader — CSV in `../data`, read with the stdlib, no pandas, no
    install step. A skill that needs a dependency is a skill that does not run;
  * colour maths — sRGB parsing, WCAG relative luminance and contrast, plus the
    mixing used to build an ink ramp. Every claim this skill makes about colour
    is computed here rather than asserted;
  * a small ranked search — a bag-of-words scorer with document-length
    normalisation. Not BM25's full apparatus: the corpus is a few hundred short
    rows, and a scorer nobody can read is worse than one that is slightly less
    clever.

Python 3.8+, standard library only.
"""

from __future__ import annotations

import csv
import io
import math
import os
import re
import sys
from typing import Dict, Iterable, List, Sequence, Tuple

# Windows consoles default to cp1252 and this corpus has typographic
# characters in it. Force UTF-8 rather than lose them to a mojibake.
if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")
if sys.stderr.encoding and sys.stderr.encoding.lower() != "utf-8":
    sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding="utf-8", errors="replace")

SKILL_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(SKILL_DIR, "data")

# domain -> (file, the columns a query is matched against)
DOMAINS: Dict[str, Tuple[str, Sequence[str]]] = {
    "style": ("styles.csv", ("name", "keywords", "best_for", "avoid_for", "signature")),
    "palette": ("palettes.csv", ("name", "mood", "best_for", "surface", "ink", "accent")),
    "type": ("type-pairs.csv", ("display", "body", "mood", "best_for", "scale")),
    "motion": ("motion.csv", ("name", "when", "curve", "duration_ms", "notes")),
    "rule": ("rules.csv", ("rule", "why", "check", "severity", "area")),
    "icons": ("icon-sets.csv", ("name", "mood", "stroke", "best_for", "license")),
}

STOPWORDS = {
    "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "how", "in",
    "is", "it", "of", "on", "or", "that", "the", "this", "to", "with", "what",
    "when", "which", "my", "our", "your", "i", "we",
}


# ── corpus ──────────────────────────────────────────────────────────────────

def load(domain: str) -> List[Dict[str, str]]:
    """Every row of one domain, as dicts. Raises with a usable message."""
    if domain not in DOMAINS:
        raise SystemExit(
            "Unknown domain %r. Known: %s" % (domain, ", ".join(sorted(DOMAINS)))
        )
    path = os.path.join(DATA_DIR, DOMAINS[domain][0])
    if not os.path.exists(path):
        raise SystemExit("Corpus file missing: %s" % path)
    with io.open(path, encoding="utf-8", newline="") as handle:
        return [dict(row) for row in csv.DictReader(handle)]


def load_all() -> Dict[str, List[Dict[str, str]]]:
    return {name: load(name) for name in DOMAINS}


# ── search ──────────────────────────────────────────────────────────────────

def tokenise(text: str) -> List[str]:
    return [t for t in re.split(r"[^a-z0-9]+", text.lower()) if t and t not in STOPWORDS]


def _doc_text(row: Dict[str, str], fields: Sequence[str]) -> str:
    return " ".join(row.get(f, "") for f in fields)


def search(domain: str, query: str, limit: int = 3) -> List[Tuple[float, Dict[str, str]]]:
    """
    Rank the rows of one domain against a query.

    Term frequency, an inverse-document-frequency weight, and a length penalty
    so a row that mentions everything does not win every query. Exact phrase
    hits get a bonus, because "empty state" is one idea and two words.
    """
    rows = load(domain)
    fields = DOMAINS[domain][1]
    terms = tokenise(query)
    if not terms:
        return [(0.0, row) for row in rows[:limit]]

    docs = [tokenise(_doc_text(row, fields)) for row in rows]
    lengths = [len(d) or 1 for d in docs]
    avg_len = sum(lengths) / len(lengths)
    df: Dict[str, int] = {}
    for doc in docs:
        for term in set(doc):
            df[term] = df.get(term, 0) + 1

    phrase = query.strip().lower()
    scored: List[Tuple[float, Dict[str, str]]] = []
    for row, doc, length in zip(rows, docs, lengths):
        score = 0.0
        for term in terms:
            tf = doc.count(term)
            if not tf:
                continue
            idf = math.log(1 + (len(rows) - df.get(term, 0) + 0.5) / (df.get(term, 0) + 0.5))
            score += idf * (tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * length / avg_len))
        if len(phrase) > 4 and phrase in _doc_text(row, fields).lower():
            score += 2.0
        if score > 0:
            scored.append((score, row))

    scored.sort(key=lambda pair: pair[0], reverse=True)
    return scored[:limit]


# ── colour ──────────────────────────────────────────────────────────────────

def parse_color(value: str) -> Tuple[int, int, int]:
    """#rgb, #rrggbb, rgb(r g b) or rgb(r,g,b). Raises on anything else."""
    text = value.strip().lower()
    match = re.fullmatch(r"#?([0-9a-f]{3}|[0-9a-f]{6})", text)
    if match:
        digits = match.group(1)
        if len(digits) == 3:
            digits = "".join(ch * 2 for ch in digits)
        return tuple(int(digits[i:i + 2], 16) for i in (0, 2, 4))  # type: ignore[return-value]
    match = re.fullmatch(r"rgba?\(([^)]+)\)", text)
    if match:
        parts = [p for p in re.split(r"[\s,/]+", match.group(1)) if p]
        if len(parts) >= 3:
            try:
                return tuple(max(0, min(255, int(float(p)))) for p in parts[:3])  # type: ignore[return-value]
            except ValueError:
                pass
    raise ValueError("Not a colour this skill can read: %r" % value)


def to_hex(rgb: Sequence[int]) -> str:
    return "#%02X%02X%02X" % tuple(max(0, min(255, int(round(c)))) for c in rgb)


def luminance(rgb: Sequence[int]) -> float:
    """WCAG 2.x relative luminance."""
    def channel(value: float) -> float:
        c = value / 255.0
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    r, g, b = (channel(c) for c in rgb)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contrast(a: Sequence[int], b: Sequence[int]) -> float:
    la, lb = luminance(a), luminance(b)
    lighter, darker = max(la, lb), min(la, lb)
    return (lighter + 0.05) / (darker + 0.05)


def mix(a: Sequence[int], b: Sequence[int], ratio: float) -> Tuple[int, int, int]:
    """`ratio` of a, the rest b — the same arithmetic as CSS color-mix in sRGB."""
    ratio = max(0.0, min(1.0, ratio))
    return tuple(int(round(x * ratio + y * (1 - ratio))) for x, y in zip(a, b))  # type: ignore[return-value]


def ink_ramp(ink: Sequence[int], surface: Sequence[int], steps: Sequence[float]) -> List[Tuple[int, int, int]]:
    """The body/secondary/muted ladder, mixed toward the surface it sits on."""
    return [mix(ink, surface, step) for step in steps]


def readable_on(surface: Sequence[int], target: float = 4.5) -> Tuple[int, int, int]:
    """
    The nearest ink to the surface that still clears `target`.

    Used to repair a palette rather than to invent one: the hue comes from the
    designer, the distance from the maths.
    """
    white, black = (255, 255, 255), (0, 0, 0)
    ink = white if contrast(white, surface) >= contrast(black, surface) else black
    lo, hi = 0.0, 1.0
    for _ in range(24):
        mid = (lo + hi) / 2
        if contrast(mix(ink, surface, mid), surface) >= target:
            hi = mid
        else:
            lo = mid
    return mix(ink, surface, hi)


# ── output helpers ──────────────────────────────────────────────────────────

def rule(title: str = "") -> str:
    line = "─" * 66
    return "%s %s" % (title, line[: max(0, 66 - len(title) - 1)]) if title else line


def wrap(text: str, width: int = 78, indent: str = "  ") -> str:
    words, lines, current = text.split(), [], ""
    for word in words:
        if len(current) + len(word) + 1 > width:
            lines.append(current)
            current = word
        else:
            current = "%s %s" % (current, word) if current else word
    if current:
        lines.append(current)
    return "\n".join(indent + line for line in lines)


def print_rows(rows: Iterable[Tuple[float, Dict[str, str]]], fields: Sequence[str]) -> None:
    any_row = False
    for score, row in rows:
        any_row = True
        head = row.get(fields[0], "?")
        # The id is what system.py and the scoped tools take as an argument,
        # so it rides with the name — a result nobody can act on is half a
        # result.
        ident = row.get("id", "")
        print("\n%s%s   (%.2f)" % (head, ("  [%s]" % ident) if ident else "", score))
        for field in fields[1:]:
            value = (row.get(field) or "").strip()
            if value:
                print("  %-12s %s" % (field + ":", value))
    if not any_row:
        print("No match. Narrow the query once, then say it was not found.")
