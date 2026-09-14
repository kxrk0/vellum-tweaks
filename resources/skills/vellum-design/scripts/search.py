#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Ask the corpus.

    python search.py "dense dashboard for exit codes" --domain style
    python search.py "warm paper editorial" --domain palette --limit 2
    python search.py "focus ring" --domain rule
    python search.py "panel opening" --domain motion
    python search.py --list

Domains: style, palette, type, motion, rule, icons.

This returns what the corpus HAS. It does not return an opinion about the
project — that is the reader's job, and the corpus is small on purpose so the
reader can disagree with it and know what they are disagreeing with.
"""

from __future__ import annotations

import argparse
import json
import sys

from core import DOMAINS, load, print_rows, search


def main() -> int:
    parser = argparse.ArgumentParser(add_help=True, description=__doc__)
    parser.add_argument("query", nargs="?", default="", help="two to five meaningful words")
    parser.add_argument("--domain", choices=sorted(DOMAINS), help="which table to ask")
    parser.add_argument("--limit", type=int, default=3)
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--list", action="store_true", help="every row of a domain, names only")
    args = parser.parse_args()

    if args.list:
        domains = [args.domain] if args.domain else sorted(DOMAINS)
        for domain in domains:
            rows = load(domain)
            print("\n%s (%d)" % (domain, len(rows)))
            for row in rows:
                label = row.get("name") or row.get("display") or row.get("rule") or row.get("id")
                print("  %-28s %s" % (row.get("id", ""), label))
        return 0

    if not args.query:
        parser.error("a query, or --list")

    # No domain named: ask every table and keep the best few overall. A reader
    # who knows which table they want says so; one who does not should still
    # get an answer rather than a menu.
    domains = [args.domain] if args.domain else sorted(DOMAINS)
    hits = []
    for domain in domains:
        for score, row in search(domain, args.query, args.limit):
            hits.append((score, domain, row))
    hits.sort(key=lambda h: h[0], reverse=True)
    hits = hits[: args.limit if args.domain else max(args.limit, 4)]

    if args.json:
        print(json.dumps([{"domain": d, "score": round(s, 3), **r} for s, d, r in hits], indent=2))
        return 0

    if not hits:
        print('No match for %r. Narrow it once — then say it was not found and label any' % args.query)
        print("fallback guidance as exactly that.")
        return 0

    for domain in domains:
        rows = [(s, r) for s, d, r in hits if d == domain]
        if not rows:
            continue
        print("\n── %s %s" % (domain, "─" * (60 - len(domain))))
        print_rows(rows, DOMAINS[domain][1])
    return 0


if __name__ == "__main__":
    sys.exit(main())
