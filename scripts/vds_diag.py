"""Diagnose Caddy reload failure."""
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

CMDS = [
    ("caddy active?", "systemctl is-active caddy"),
    ("ports 80/443 now", "ss -tlnp 2>/dev/null | grep -E ':(80|443)\\b' || echo 'NOTHING LISTENING'"),
    ("journalctl tail", "journalctl -u caddy --no-pager -n 50"),
    ("Caddyfile (current)", "cat /etc/caddy/Caddyfile"),
    ("caddy validate again", "caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile 2>&1 || true"),
]


def main() -> int:
    c = paramiko.SSHClient()
    c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    c.connect(HOST, username="root", password=PASSWORD, timeout=20,
              allow_agent=False, look_for_keys=False)
    t = c.get_transport()
    assert t is not None
    for label, cmd in CMDS:
        print(f"--- {label}")
        ch = t.open_session()
        ch.set_combine_stderr(True)
        ch.exec_command(cmd)
        out = ch.makefile("rb").read().decode("utf-8", errors="replace").rstrip()
        ch.recv_exit_status()
        print(out if out else "(empty)")
        print()
    c.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
