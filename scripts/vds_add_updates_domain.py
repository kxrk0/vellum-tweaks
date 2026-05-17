"""Add a Caddyfile block for updates.vellumtweaks.com that serves the same
/var/www/updates directory as the legacy vellum.playvalorantguides.com block.

Idempotent — if the block already exists, leaves it alone.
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
USER = os.environ.get("VDS_USER", "root")
PASSWORD = os.environ["VDS_PASSWORD"]

DOMAIN = "updates.vellumtweaks.com"
CADDYFILE = "/etc/caddy/Caddyfile"
MARK_BEGIN = "# >>> vellum-tweaks updates v2 (vellumtweaks.com) >>>"
MARK_END = "# <<< vellum-tweaks updates v2 (vellumtweaks.com) <<<"

BLOCK = f"""
{MARK_BEGIN}
{DOMAIN} {{
    encode gzip zstd

    @yaml path *.yml
    header @yaml Content-Type "text/yaml; charset=utf-8"
    header @yaml Cache-Control "public, max-age=300, must-revalidate"

    @octet path *.exe *.blockmap
    header @octet Content-Type "application/octet-stream"
    header @octet Cache-Control "public, max-age=86400"

    header X-Content-Type-Options "nosniff"

    root * /var/www/updates
    file_server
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
    print(f"==> Connecting to {USER}@{HOST}")
    c = paramiko.SSHClient()
    c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    c.connect(HOST, username=USER, password=PASSWORD, timeout=20,
              allow_agent=False, look_for_keys=False)

    # Check if block already present
    sftp = c.open_sftp()
    with sftp.open(CADDYFILE, "r") as f:
        current = f.read().decode("utf-8")
    if MARK_BEGIN in current:
        print(f"==> Block for {DOMAIN} already present — skipping insert")
    else:
        print(f"==> Backing up Caddyfile")
        stream(c, f"cp {CADDYFILE} {CADDYFILE}.bak.$(date +%Y%m%d-%H%M%S)")

        print(f"==> Appending block for {DOMAIN}")
        new_content = current.rstrip() + "\n" + BLOCK + "\n"
        with sftp.open(CADDYFILE, "w") as f:
            f.write(new_content)
        sftp.chmod(CADDYFILE, 0o644)

    print(f"==> Validating Caddyfile")
    if stream(c, f"caddy validate --config {CADDYFILE} --adapter caddyfile") != 0:
        print("ERROR: Caddyfile validation failed", file=sys.stderr)
        return 1

    print(f"==> Reloading caddy")
    if stream(c, "systemctl reload caddy") != 0:
        print("ERROR: caddy reload failed", file=sys.stderr)
        return 1

    print(f"==> Probing https://{DOMAIN}/ (cert may take a few seconds to provision)")
    for i in range(1, 11):
        rc = stream(c, f"curl -sI --max-time 8 https://{DOMAIN}/ | head -1")
        if rc == 0:
            break
        print(f"    not ready yet ({i}/10)")

    sftp.close()
    c.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
