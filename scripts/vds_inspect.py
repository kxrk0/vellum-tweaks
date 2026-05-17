"""Diagnose what's running on the VDS so we can plug in cleanly."""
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

CMDS = [
    ("OS", "lsb_release -d 2>/dev/null || cat /etc/os-release | head -2"),
    ("Listeners on 80/443", "ss -tlnp 2>/dev/null | grep -E ':(80|443)\\b' || echo 'none'"),
    ("nginx status", "systemctl is-active nginx; systemctl is-enabled nginx 2>/dev/null"),
    ("caddy status", "systemctl is-active caddy 2>/dev/null; systemctl is-enabled caddy 2>/dev/null"),
    ("apache status", "systemctl is-active apache2 2>/dev/null"),
    ("Caddyfile path", "ls -la /etc/caddy/ 2>/dev/null"),
    ("Caddyfile head", "head -60 /etc/caddy/Caddyfile 2>/dev/null"),
    ("Docker containers", "docker ps --format '{{.Names}}\\t{{.Ports}}\\t{{.Image}}' 2>/dev/null"),
    ("nginx sites-enabled", "ls /etc/nginx/sites-enabled/ 2>/dev/null"),
]


def main() -> int:
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    client.connect(HOST, username=USER, password=PASSWORD, timeout=20,
                   allow_agent=False, look_for_keys=False)
    transport = client.get_transport()
    assert transport is not None

    for label, cmd in CMDS:
        print(f"--- {label}")
        ch = transport.open_session()
        ch.set_combine_stderr(True)
        ch.exec_command(cmd)
        out = ch.makefile("rb").read().decode("utf-8", errors="replace").rstrip()
        ch.recv_exit_status()
        print(out if out else "(empty)")
        print()

    client.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
