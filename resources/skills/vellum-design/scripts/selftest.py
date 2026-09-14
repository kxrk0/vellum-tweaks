#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Proof that this skill's tools work, on this machine, right now.

A skill whose scripts fail is worse than no skill: the model is told to measure
something, the measurement errors, and it carries on with a claim it cannot
support. This runs every script against fixtures with KNOWN answers and fails
loudly when one of them drifts.

    python selftest.py          # exit 0 when everything holds
    python selftest.py -v       # say what passed too
"""

from __future__ import annotations

import io
import os
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))

BAD_PAGE = """<!doctype html>
<html lang="en">
<head><title>t</title>
<style>
  :root { --ink: #111; }
  @media (prefers-color-scheme: dark) { :root { --only-dark: #fff; } }
  body { background: #ffffff; color: #eeeeee; font-size: 16px; }
  .hero { background: linear-gradient(90deg, purple, blue); min-width: 900px; }
  .btn { outline: none; border-radius: 7px; }
  h1 { font-size: 41px; } h2 { font-size: 33px; } h3 { font-size: 22px; }
  .a { transition: 120ms; } .b { transition: 133ms; } .c { transition: 177ms; }
  .d { transition: 199ms; } .e { transition: 233ms; }
</style></head>
<body>
  <img src="a.png">
  <p>Lorem ipsum dolor sit amet 🎉</p>
</body></html>
"""

GOOD_PAGE = """<!doctype html>
<html lang="en">
<head><meta name="viewport" content="width=device-width, initial-scale=1"><title>t</title>
<style>
  :root { --surface: #151515; --ink-body: #D8D6D2; --ink-muted: #9A9996; }
  @media (prefers-color-scheme: light) { :root { --surface: #F4F1EC; --ink-body: #221F1B; } }
  body { background: #151515; color: #D8D6D2; font-size: 16px; line-height: 1.6; }
  h3 { font-size: 20px; font-weight: 600; } h2 { font-size: 25px; } h1 { font-size: 31px; }
  .row { display: grid; gap: 16px; padding: 24px; }
  .card { border-radius: 6px; }
  .btn:focus-visible { outline: 2px solid var(--ink-body); }
  .btn { transition: background 120ms cubic-bezier(0.4, 0.14, 0.2, 1); }
  @media (prefers-reduced-motion: reduce) { .btn { transition: none; } }
</style></head>
<body><img src="a.png" alt="A pressed cover"><p>Real words, written for this page.</p></body></html>
"""


def run(script: str, *args: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, os.path.join(HERE, script), *args],
        capture_output=True, text=True, cwd=HERE,
    )


def main() -> int:
    verbose = "-v" in sys.argv
    failures = []

    def check(name: str, condition: bool, detail: str = "") -> None:
        if condition:
            if verbose:
                print("ok    %s" % name)
        else:
            failures.append("%s%s" % (name, (" — " + detail) if detail else ""))
            print("FAIL  %s%s" % (name, (" — " + detail) if detail else ""))

    # ── search ──────────────────────────────────────────────────────────────
    out = run("search.py", "dense dashboard exit codes", "--domain", "style")
    check("search finds the technical register", "technical-register" in out.stdout, out.stderr.strip()[:120])

    out = run("search.py", "focus ring keyboard", "--domain", "rule")
    check("search finds the focus rule", "focus" in out.stdout.lower(), out.stderr.strip()[:120])

    out = run("search.py", "--list", "--domain", "palette")
    check("every palette lists", out.returncode == 0 and "vellum-warm" in out.stdout)

    # ── direction ───────────────────────────────────────────────────────────
    a = run("direction.py", "--seed", "kenar", "--json")
    b = run("direction.py", "--seed", "kenar", "--json")
    check("direction is deterministic per seed", a.stdout == b.stdout)

    c = run("direction.py", "--seed", "baska", "--json")
    check("two seeds differ", a.stdout != c.stdout)

    import json as _json
    first_id = _json.loads(a.stdout)["id"]
    avoided = run("direction.py", "--seed", "kenar", "--avoid", first_id, "--json")
    check("--avoid derives past a known direction", _json.loads(avoided.stdout)["id"] != first_id)

    # ── contrast ────────────────────────────────────────────────────────────
    out = run("contrast.py", "#FFFFFF on #000000")
    check("white on black passes", out.returncode == 0 and "21.00:1" in out.stdout)

    out = run("contrast.py", "#777777 on #808080")
    check("grey on grey fails and says so", out.returncode == 1 and "FAILS" in out.stdout)
    check("a failing pair is offered a fix", "nearest ink" in out.stdout)

    # ── system ──────────────────────────────────────────────────────────────
    out = run("system.py", "--palette", "graphite-bone", "--type", "newsreader-geist", "--json")
    check("system builds from a palette and a pairing", out.returncode == 0, out.stderr.strip()[:200])
    if out.returncode == 0:
        system = _json.loads(out.stdout)
        check("the ink ramp has four levels", len(system["ramp"]) == 4)
        check("every ramp level was measured", len(system["contrast"]) >= 4)
        body = next(c for c in system["contrast"] if c["pair"].startswith("body"))
        check("the body ink clears 4.5:1 on its own ground", body["pass"], str(body))
        sizes = [size for _, size in system["scale"]]
        check("the type scale climbs", sizes == sorted(sizes))

    with tempfile.TemporaryDirectory() as tmp:
        out = run("system.py", "--palette", "paper-iron", "--type", "lora-karla", "--out", tmp)
        css_path = os.path.join(tmp, "tokens.css")
        check("system writes tokens.css", os.path.exists(css_path), out.stderr.strip()[:200])
        if os.path.exists(css_path):
            css = io.open(css_path, encoding="utf-8").read()
            check("tokens.css carries the ramp", "--ink-body" in css and "--ink-muted" in css)
            check("tokens.css guards motion", "prefers-reduced-motion" in css)

    # ── audit ───────────────────────────────────────────────────────────────
    with tempfile.TemporaryDirectory() as tmp:
        bad = os.path.join(tmp, "bad.html")
        good = os.path.join(tmp, "good.html")
        io.open(bad, "w", encoding="utf-8").write(BAD_PAGE)
        io.open(good, "w", encoding="utf-8").write(GOOD_PAGE)

        out = run("audit.py", "--json", bad)
        findings = _json.loads(out.stdout)
        whats = " | ".join(f["what"] for f in findings)
        check("audit catches the purple-to-blue gradient", "purple-to-blue" in whats)
        check("audit catches lorem ipsum", "lorem ipsum" in whats)
        check("audit catches the emoji", "emoji" in whats)
        check("audit catches the missing alt", "no alt" in whats)
        check("audit catches the removed focus ring", "focus removed" in whats)
        check("audit catches the phone-breaking min-width", "min-width wider" in whats)
        check("audit catches the missing viewport", "no viewport" in whats)
        check("audit catches the theme leak", "theme leak" in whats)
        check("audit catches unreadable body text", "body contrast" in whats)
        check("audit counts the motion vocabulary", "distinct durations" in whats)
        check("audit exits with the MUST FIX count", out.returncode >= 7, "exit %d" % out.returncode)

        out = run("audit.py", "--json", good)
        findings = _json.loads(out.stdout)
        hard = [f for f in findings if f["level"] == "hard"]
        check("a considered page has no MUST FIX", not hard, " | ".join(f["what"] for f in hard))
        check("a considered page exits clean", out.returncode == 0)

    print("")
    if failures:
        print("%d check(s) failed." % len(failures))
        return min(len(failures), 125)
    print("All checks passed. The skill's tools work on this machine.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
