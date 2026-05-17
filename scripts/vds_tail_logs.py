import os, sys
import paramiko
try: sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception: pass

c = paramiko.SSHClient()
c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
c.connect("31.210.43.206", username="root", password=os.environ["VDS_PASSWORD"],
          timeout=20, allow_agent=False, look_for_keys=False)
t = c.get_transport()
for f in ["/var/log/vellum-web.err.log", "/var/log/vellum-web.out.log"]:
    print(f"\n=== {f} ===")
    ch = t.open_session(); ch.set_combine_stderr(True)
    ch.exec_command(f"tail -n 60 {f} 2>&1 || echo NOLOG")
    out = ch.makefile("rb").read().decode("utf-8", errors="replace").rstrip()
    print(out)
    ch.recv_exit_status()
c.close()
