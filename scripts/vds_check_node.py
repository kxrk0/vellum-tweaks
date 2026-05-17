"""Quick check what's on the VDS."""
from __future__ import annotations
import os
import sys
import paramiko

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

c = paramiko.SSHClient()
c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
c.connect("31.210.43.206", username="root", password=os.environ["VDS_PASSWORD"],
          timeout=20, allow_agent=False, look_for_keys=False)

CMDS = [
    ("node", "node --version 2>/dev/null || echo MISSING"),
    ("npm", "npm --version 2>/dev/null || echo MISSING"),
    ("pm2", "pm2 --version 2>/dev/null || echo MISSING"),
    ("port 3000", "ss -tlnp 2>/dev/null | grep ':3000' || echo 'free'"),
    ("/opt", "ls -la /opt/ 2>/dev/null | head -10"),
    ("uname", "lsb_release -d 2>/dev/null || head -1 /etc/os-release"),
]
t = c.get_transport()
assert t is not None
for label, cmd in CMDS:
    print(f"--- {label}")
    ch = t.open_session()
    ch.set_combine_stderr(True)
    ch.exec_command(cmd)
    out = ch.makefile("rb").read().decode("utf-8", errors="replace").rstrip()
    ch.recv_exit_status()
    print(out or "(empty)")
c.close()
