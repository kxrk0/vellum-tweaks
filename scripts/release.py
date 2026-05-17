"""End-to-end release pipeline.

Usage:
  python scripts/release.py 0.6.3                      # interactive, reads release-notes.md
  python scripts/release.py 0.6.3 --notes my-notes.md  # custom notes path
  python scripts/release.py 0.6.3 --skip-build         # skip electron-builder (use existing artifacts)
  python scripts/release.py 0.6.3 --no-web             # only desktop build/upload
  python scripts/release.py 0.6.3 --no-desktop         # only changelog + web deploy

What it does:
  1. Bumps OptimizeToday/package.json version
  2. Parses release-notes.md → ChangelogEntry → prepends to vellumtweaks-web/lib/changelog.json
  3. Builds NSIS installer (npm run build:win)
  4. Uploads installer + manifest to updates.vellumtweaks.com
  5. Deploys vellumtweaks-web (refreshed changelog goes live)

Markdown format expected (see release-notes.md template):
  # Title (h1, required)

  Optional intro paragraph.

  ## Section heading (h2)

  Paragraph 1.

  Paragraph 2.

  - Bullet a
  - Bullet b

  ## Another section

  Just paragraphs.
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from datetime import datetime
from pathlib import Path

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

ROOT = Path(__file__).parent.parent  # OptimizeToday/
WEB = ROOT.parent / "vellumtweaks-web"
PACKAGE_JSON = ROOT / "package.json"
CHANGELOG_JSON = WEB / "lib" / "changelog.json"
DEFAULT_NOTES = ROOT / "release-notes.md"


def read_package_version() -> str:
    return json.loads(PACKAGE_JSON.read_text(encoding="utf-8"))["version"]


def write_package_version(new_version: str) -> str:
    """Update package.json version, preserving formatting and key order."""
    text = PACKAGE_JSON.read_text(encoding="utf-8")
    new_text, count = re.subn(
        r'(\"version\"\s*:\s*\")[^\"]+(\")',
        rf"\g<1>{new_version}\g<2>",
        text,
        count=1,
    )
    if count != 1:
        raise SystemExit("Could not find version field in package.json")
    PACKAGE_JSON.write_text(new_text, encoding="utf-8")
    return new_version


def parse_notes(md: str, version: str, date: str, title_fallback: str) -> dict:
    """Parse the release notes markdown into a ChangelogEntry-shaped dict."""
    lines = md.splitlines()
    title: str | None = None
    intro_lines: list[str] = []
    sections: list[dict] = []

    current: dict | None = None  # the section being filled
    paragraph_buf: list[str] = []
    bullet_buf: list[str] = []
    state: str = "header"  # 'header' | 'intro' | 'section'

    def flush_paragraph(target: dict | None) -> None:
        nonlocal paragraph_buf
        if not paragraph_buf:
            return
        text = " ".join(s.strip() for s in paragraph_buf).strip()
        paragraph_buf = []
        if not text:
            return
        if target is None:
            intro_lines.append(text)
        else:
            target.setdefault("paragraphs", []).append(text)

    def flush_bullets(target: dict | None) -> None:
        nonlocal bullet_buf
        if not bullet_buf or target is None:
            return
        target.setdefault("bullets", []).extend(bullet_buf)
        bullet_buf = []

    for raw in lines:
        line = raw.rstrip()

        # h1 → title
        if line.startswith("# ") and title is None:
            title = line[2:].strip()
            state = "intro"
            continue

        # h2 → new section
        if line.startswith("## "):
            flush_paragraph(current)
            flush_bullets(current)
            current = {"heading": line[3:].strip()}
            sections.append(current)
            state = "section"
            continue

        # bullet
        m = re.match(r"^[-*]\s+(.*)$", line)
        if m:
            flush_paragraph(current)
            bullet_buf.append(m.group(1).strip())
            continue

        # blank line — paragraph/bullet break
        if not line.strip():
            flush_paragraph(current)
            flush_bullets(current)
            continue

        # otherwise body content of current paragraph
        if state == "header":
            # text before any # — treat as title fallback line
            paragraph_buf.append(line.strip())
            continue
        # accumulate paragraph text (multi-line wraps)
        paragraph_buf.append(line.strip())

    flush_paragraph(current)
    flush_bullets(current)

    # Fold accumulated header-state text into title if no h1 was given.
    if title is None and paragraph_buf:
        title = " ".join(paragraph_buf).strip()

    if not title:
        title = title_fallback

    entry: dict = {"version": version, "date": date, "title": title}
    intro = "\n".join(intro_lines).strip()
    if intro:
        entry["intro"] = intro
    entry["sections"] = sections
    return entry


def prepend_changelog(entry: dict) -> None:
    data = json.loads(CHANGELOG_JSON.read_text(encoding="utf-8"))
    if not isinstance(data, list):
        raise SystemExit("changelog.json is not a list")
    # If an entry for this version already exists, replace it.
    data = [e for e in data if e.get("version") != entry["version"]]
    data.insert(0, entry)
    CHANGELOG_JSON.write_text(
        json.dumps(data, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )


def run(cmd: list[str], cwd: Path) -> None:
    print(f"$ {' '.join(cmd)}  (cwd={cwd.name})")
    result = subprocess.run(cmd, cwd=cwd, check=False)
    if result.returncode != 0:
        raise SystemExit(result.returncode)


def kill_stale_electron() -> None:
    """Best-effort: stop any locked Vellum exe so the build doesn't trip on
    in-use DLLs from a previous run."""
    try:
        subprocess.run(
            ["taskkill", "/F", "/T", "/IM", "Vellum Tweaks.exe"],
            check=False,
            capture_output=True,
        )
    except Exception:
        pass


def main() -> int:
    p = argparse.ArgumentParser(description="Release Vellum Tweaks (desktop + web).")
    p.add_argument("version", help="Target version (e.g. 0.6.3)")
    p.add_argument("--notes", default=str(DEFAULT_NOTES), help="Path to release notes markdown")
    p.add_argument("--skip-build", action="store_true", help="Reuse existing release/*.exe")
    p.add_argument("--no-desktop", action="store_true", help="Skip desktop build + upload")
    p.add_argument("--no-web", action="store_true", help="Skip web deploy")
    p.add_argument(
        "--keep-notes",
        action="store_true",
        help="Don't archive release-notes.md after success",
    )
    p.add_argument(
        "-y", "--yes",
        action="store_true",
        help="Skip the interactive confirmation prompt",
    )
    args = p.parse_args()

    version = args.version.strip().lstrip("v")
    if not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise SystemExit(f"version must be MAJOR.MINOR.PATCH, got {version!r}")

    notes_path = Path(args.notes)
    if not notes_path.exists():
        raise SystemExit(
            f"Release notes not found: {notes_path}\n"
            f"Tip: cp scripts/release-notes.template.md {notes_path}"
        )

    md = notes_path.read_text(encoding="utf-8")
    today = datetime.now().strftime("%Y-%m-%d")
    entry = parse_notes(md, version=version, date=today, title_fallback=f"v{version}")

    print("==> Parsed release notes")
    print(f"  version: {entry['version']}  ({entry['date']})")
    print(f"  title:   {entry['title']}")
    if entry.get("intro"):
        snippet = entry["intro"][:80].replace("\n", " ")
        print(f"  intro:   {snippet}{'…' if len(entry['intro']) > 80 else ''}")
    print(f"  sections: {len(entry['sections'])}")
    for i, s in enumerate(entry["sections"], 1):
        head = s.get("heading", "(no heading)")
        ps = len(s.get("paragraphs", []))
        bs = len(s.get("bullets", []))
        print(f"    {i}. {head}  — {ps} paragraph(s), {bs} bullet(s)")

    if not args.yes:
        confirm = input("\nProceed? [y/N] ").strip().lower()
        if confirm not in ("y", "yes"):
            print("Aborted.")
            return 1

    print(f"\n==> Bumping package.json → {version}")
    write_package_version(version)

    print(f"==> Prepending entry to {CHANGELOG_JSON.relative_to(WEB)}")
    prepend_changelog(entry)

    if not args.no_desktop:
        if not args.skip_build:
            print("\n==> Building desktop installer")
            kill_stale_electron()
            run(["npm.cmd", "run", "build:win"], cwd=ROOT)
        else:
            print("==> Skipping build (--skip-build)")

        print("\n==> Uploading installer + manifest")
        run(["python", "scripts/vds_deploy.py"], cwd=ROOT)

    if not args.no_web:
        print("\n==> Deploying vellumtweaks-web")
        run(["python", "scripts/deploy.py"], cwd=WEB)

    if not args.keep_notes:
        # Archive into release-notes/ so the project root stays clean. The
        # directory is created lazily — keeps `git add` happy on a fresh
        # clone where nothing has been released yet.
        archive_dir = ROOT / "release-notes"
        archive_dir.mkdir(exist_ok=True)
        archive = archive_dir / f"release-notes.v{version}.md"
        notes_path.rename(archive)
        print(f"\n==> Archived notes → release-notes/{archive.name}")

    print(f"\n==> Done. v{version} released.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
