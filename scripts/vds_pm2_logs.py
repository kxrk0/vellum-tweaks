"""Tail pm2 logs for vellum-web."""
import os, sys
import paramiko
try: sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception: pass

c = paramiko.SSHClient()
c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
c.connect("31.210.43.206", username="root", password=os.environ["VDS_PASSWORD"],
          timeout=20, allow_agent=False, look_for_keys=False)
t = c.get_transport()
for label, cmd in [
    ("pm2 list", "pm2 list"),
    ("env vars (count)", "pm2 env 0 2>/dev/null | wc -l"),
    ("AUTH_* keys present", "pm2 env 0 2>/dev/null | grep -c '^AUTH_'"),
    ("err log tail", "tail -40 /var/log/vellum-web.err.log 2>/dev/null || echo NOLOG"),
    ("out log tail", "tail -20 /var/log/vellum-web.out.log 2>/dev/null || echo NOLOG"),
]:
    print(f"--- {label}")
    ch = t.open_session()
    ch.set_combine_stderr(True)
    ch.exec_command(cmd)
    print(ch.makefile("rb").read().decode("utf-8", errors="replace").rstrip())
    ch.recv_exit_status()
c.close()
