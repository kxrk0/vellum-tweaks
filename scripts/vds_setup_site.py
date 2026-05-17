"""Add a Caddyfile block for vellumtweaks.com (+ www) that reverse-proxies
to a local Next.js process on port 3000. Idempotent.
"""
from __future__ import annotations
import os
import sys
import paramiko

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

HOST = os.environ.get("VDS_HOST", "31.210.43.206")
PASSWORD = os.environ["VDS_PASSWORD"]
CADDYFILE = "/etc/caddy/Caddyfile"
MARK_BEGIN = "# >>> vellumtweaks.com site >>>"
MARK_END = "# <<< vellumtweaks.com site <<<"

BLOCK = f"""
{MARK_BEGIN}
www.vellumtweaks.com {{
    redir https://vellumtweaks.com{{uri}} permanent
}}

vellumtweaks.com {{
    encode gzip zstd

    header X-Content-Type-Options "nosniff"
    header X-Frame-Options "SAMEORIGIN"
    header Referrer-Policy "strict-origin-when-cross-origin"
    header Permissions-Policy "interest-cohort=()"

    # Aggressive caching for hashed Next.js assets
    @assets path /_next/static/*
    header @assets Cache-Control "public, max-age=31536000, immutable"

    @images path /icon.svg /favicon.ico /og-image.png
    header @images Cache-Control "public, max-age=86400"

    reverse_proxy localhost:3000
}}
{MARK_END}
"""


def stream(client: paramiko.SSHClient, cmd: str) -> int:
    transport = client.get_transport()
    assert transport is not None
    ch = transport.open_session()
    ch.set_combine_stderr(True)
    ch.exec_command(cmd)
    out = ch.makefile("rb").read().decode("utf-8", errors="replace")
    code = ch.recv_exit_status()
    if out.strip():
        for line in out.rstrip().splitlines():
            print(f"  {line}")
    return code


def main() -> int:
    print(f"==> Connecting to root@{HOST}")
    c = paramiko.SSHClient()
    c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    c.connect(HOST, username="root", password=PASSWORD, timeout=20,
              allow_agent=False, look_for_keys=False)

    sftp = c.open_sftp()
    with sftp.open(CADDYFILE, "r") as f:
        current = f.read().decode("utf-8")

    if MARK_BEGIN in current:
        print("==> Block already present — skipping insert")
    else:
        stream(c, f"cp {CADDYFILE} {CADDYFILE}.bak.$(date +%Y%m%d-%H%M%S)")
        new_content = current.rstrip() + "\n" + BLOCK + "\n"
        with sftp.open(CADDYFILE, "w") as f:
            f.write(new_content)
        sftp.chmod(CADDYFILE, 0o644)
        print("==> Block appended")

    print("==> Validating Caddyfile")
    if stream(c, f"caddy validate --config {CADDYFILE} --adapter caddyfile") != 0:
        return 1

    print("==> Reloading caddy")
    if stream(c, "systemctl reload caddy") != 0:
        return 1

    print("==> Done. Caddy ready to proxy vellumtweaks.com → :3000")
    sftp.close()
    c.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
