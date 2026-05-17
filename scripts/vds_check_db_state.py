"""Verify users + licenses + activations rows exist in production Postgres."""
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

QUERIES = [
    ("users (last 5)", '''SELECT id, email, name,
        CASE WHEN "passwordHash" IS NULL THEN 'oauth' ELSE 'credentials' END AS auth_method,
        "emailVerified" IS NOT NULL AS verified,
        "createdAt"
        FROM users ORDER BY "createdAt" DESC LIMIT 5;'''),
    ("accounts (oauth links, last 5)",
        'SELECT provider, "providerAccountId", "userId" FROM accounts ORDER BY 1 LIMIT 5;'),
    ("licenses (last 5)", '''SELECT id, "userId", key, tier, "machinesAllowed",
        "createdAt", "revokedAt"
        FROM licenses ORDER BY "createdAt" DESC LIMIT 5;'''),
    ("licenseActivations (last 5)", '''SELECT id, "licenseId", "machineId", "machineName",
        "osVersion", "lastSeenAt"
        FROM "licenseActivations" ORDER BY "activatedAt" DESC LIMIT 5;'''),
    ("desktopLoginSessions (last 5)", '''SELECT id, state, "userId" IS NOT NULL AS claimed,
        "consumedAt" IS NOT NULL AS consumed, "expiresAt"
        FROM "desktopLoginSessions" ORDER BY "createdAt" DESC LIMIT 5;'''),
    ("counts",
        '''SELECT
        (SELECT COUNT(*) FROM users) AS users,
        (SELECT COUNT(*) FROM accounts) AS oauth_links,
        (SELECT COUNT(*) FROM licenses) AS licenses,
        (SELECT COUNT(*) FROM "licenseActivations" WHERE "revokedAt" IS NULL) AS active_activations;''')
]

t = c.get_transport()
assert t is not None
for label, sql in QUERIES:
    print(f"\n=== {label} ===")
    cmd = f'sudo -u postgres psql -d vellum_web -P pager=off -c "{sql}"'
    ch = t.open_session()
    ch.set_combine_stderr(True)
    ch.exec_command(cmd)
    out = ch.makefile("rb").read().decode("utf-8", errors="replace").rstrip()
    ch.recv_exit_status()
    print(out or "(empty)")
c.close()
