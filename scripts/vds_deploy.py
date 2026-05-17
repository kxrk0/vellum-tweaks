"""Upload the current build artifacts to the VDS update endpoint via SFTP.

Reads the version from package.json and uploads only:
    Vellum Tweaks-Setup-{version}.exe         (~80 MB)
    Vellum Tweaks-Setup-{version}.exe.blockmap (~80 KB)
    latest.yml                                 (~350 B)

The exe is uploaded FIRST, manifest LAST — so if the connection drops the
manifest never points to a half-uploaded binary. Older versions on the
server are left untouched (kept around for delta updates).

Credentials read from environment variables:
    VDS_HOST     default: 31.210.43.206
    VDS_USER     default: root
    VDS_PASSWORD required
    VDS_DOMAIN   default: vellum.playvalorantguides.com
"""
from __future__ import annotations

import json
import os
import sys
import time
import urllib.request
import urllib.error
from pathlib import Path

import paramiko

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

HOST = os.environ.get("VDS_HOST", "31.210.43.206")
USER = os.environ.get("VDS_USER", "root")
PASSWORD = os.environ.get("VDS_PASSWORD")
SSH_KEY = os.environ.get("VDS_SSH_KEY", str(Path.home() / ".ssh" / "ogar_vds"))
DOMAIN = os.environ.get("VDS_DOMAIN", "updates.vellumtweaks.com")

REMOTE_DIR = "/var/www/updates/vellum-tweaks"
PROJECT_ROOT = Path(__file__).parent.parent
RELEASE_DIR = PROJECT_ROOT / "release"
PACKAGE_JSON = PROJECT_ROOT / "package.json"


def current_version() -> str:
    with PACKAGE_JSON.open(encoding="utf-8") as f:
        return json.load(f)["version"]


def collect_artifacts(version: str) -> list[Path]:
    """Pick exactly the artifacts for this version — binaries first, manifest last."""
    candidates: list[Path] = []
    exe = RELEASE_DIR / f"Vellum Tweaks-Setup-{version}.exe"
    blockmap = RELEASE_DIR / f"Vellum Tweaks-Setup-{version}.exe.blockmap"
    manifest = RELEASE_DIR / "latest.yml"
    for p in (exe, blockmap, manifest):
        if p.exists():
            candidates.append(p)
        else:
            print(f"WARN: missing {p.name}", file=sys.stderr)
    return candidates


def progress_callback(transferred: int, total: int) -> None:
    if total <= 0:
        return
    pct = 100 * transferred / total
    bar = "#" * int(pct / 2.5)
    sys.stdout.write(
        f"\r    [{bar:<40}] {pct:5.1f}%  {transferred / 1_048_576:6.2f} / {total / 1_048_576:6.2f} MB"
    )
    sys.stdout.flush()
    if transferred >= total:
        sys.stdout.write("\n")


def main() -> int:
    version = current_version()
    files = collect_artifacts(version)
    if not files:
        print(f"ERROR: no artifacts for v{version} under {RELEASE_DIR}", file=sys.stderr)
        return 2

    print(f"==> Deploying v{version} ({len(files)} files)")
    print(f"==> Connecting to {USER}@{HOST}")

    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    if PASSWORD:
        client.connect(hostname=HOST, username=USER, password=PASSWORD,
                       timeout=20, allow_agent=False, look_for_keys=False)
    elif Path(SSH_KEY).exists():
        client.connect(hostname=HOST, username=USER, key_filename=SSH_KEY,
                       timeout=20, allow_agent=False, look_for_keys=False)
    else:
        print(f"ERROR: neither VDS_PASSWORD env var nor SSH key at {SSH_KEY} available.",
              file=sys.stderr)
        return 2

    transport = client.get_transport()
    assert transport is not None
    ch = transport.open_session()
    ch.exec_command(
        f"mkdir -p {REMOTE_DIR} && chown -R www-data:www-data {REMOTE_DIR} && chmod -R 755 {REMOTE_DIR}"
    )
    ch.recv_exit_status()

    sftp = client.open_sftp()
    started = time.time()
    total_bytes = sum(p.stat().st_size for p in files)

    for src in files:
        size_mb = src.stat().st_size / 1_048_576
        print(f"  -> {src.name} ({size_mb:.2f} MB)")
        remote_path = f"{REMOTE_DIR}/{src.name}"
        sftp.put(str(src), remote_path, callback=progress_callback, confirm=True)
        sftp.chmod(remote_path, 0o644)

    sftp.close()

    ch = transport.open_session()
    ch.exec_command(
        f"chown -R www-data:www-data {REMOTE_DIR} && chmod 644 {REMOTE_DIR}/*"
    )
    ch.recv_exit_status()
    client.close()

    elapsed = time.time() - started
    mb_s = (total_bytes / 1_048_576) / elapsed if elapsed > 0 else 0
    print(f"==> Uploaded {total_bytes / 1_048_576:.2f} MB in {elapsed:.1f}s ({mb_s:.2f} MB/s)")

    url = f"https://{DOMAIN}/vellum-tweaks/latest.yml"
    print(f"==> Verifying {url}")
    last_err: Exception | None = None
    for attempt in range(1, 4):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "vellum-deploy/2"})
            with urllib.request.urlopen(req, timeout=15) as resp:
                body = resp.read().decode("utf-8")
                print(f"    HTTP {resp.status}")
                for line in body.rstrip().splitlines():
                    print(f"    {line}")
                return 0
        except urllib.error.HTTPError as e:
            last_err = e
            print(f"    attempt {attempt} HTTP {e.code} {e.reason}")
        except Exception as e:
            last_err = e
            print(f"    attempt {attempt} failed: {e}")
        time.sleep(3)

    print(f"==> FAILED to verify endpoint: {last_err}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
