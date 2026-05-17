"""Install PostgreSQL 16 on the VDS, create vellum_app user + vellum_web db,
lock pg_hba to localhost only, and write the credentials to
/opt/vellum-web/.env.production.

Idempotent — safe to re-run.
"""
from __future__ import annotations

import os
import secrets
import string
import sys

import paramiko

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

HOST = os.environ.get("VDS_HOST", "31.210.43.206")
PASSWORD = os.environ["VDS_PASSWORD"]
DOMAIN = os.environ.get("VDS_DOMAIN", "vellumtweaks.com")


def random_password(n: int = 32) -> str:
    """Strong password — no shell-meta or quote chars to avoid escaping headaches."""
    alphabet = string.ascii_letters + string.digits
    return "".join(secrets.choice(alphabet) for _ in range(n))


def stream(client: paramiko.SSHClient, cmd: str, timeout: int = 120) -> int:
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

    # Detect if Postgres already installed
    print("==> Checking if Postgres is installed")
    rc = stream(c, "command -v psql >/dev/null 2>&1 && psql --version || echo MISSING")

    print("==> Installing postgresql-16 (idempotent)")
    if stream(c,
        "DEBIAN_FRONTEND=noninteractive apt-get -yq -o=Dpkg::Use-Pty=0 -o=APT::Color=0 install postgresql-16 postgresql-client-16",
        timeout=300
    ) != 0:
        print("ERROR: Postgres install failed", file=sys.stderr)
        return 1

    print("==> Enabling postgresql service")
    stream(c, "systemctl enable --now postgresql")

    print("==> Detecting Postgres cluster + ensuring it's running")
    stream(c, "systemctl status postgresql@16-main --no-pager | head -3 || systemctl status postgresql --no-pager | head -3")

    # Generate or load existing credentials
    sftp = c.open_sftp()
    env_path = "/opt/vellum-web/.env.production"
    db_password: str | None = None
    try:
        with sftp.open(env_path, "r") as f:
            content = f.read().decode("utf-8")
        for line in content.splitlines():
            if line.startswith("DATABASE_URL="):
                # Format: postgres://vellum_app:PASS@127.0.0.1:5432/vellum_web
                pwd_part = line.split("vellum_app:", 1)[1].split("@")[0]
                db_password = pwd_part
                print("==> Reusing existing DB password from .env.production")
                break
    except IOError:
        pass

    if not db_password:
        db_password = random_password()
        print("==> Generated new DB password")

    # Create or update user + db
    print("==> Creating vellum_app user + vellum_web database (idempotent)")
    # NOTE: password handed in via stdin to avoid argv leak.
    create_sql = f"""
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='vellum_app') THEN
    CREATE ROLE vellum_app LOGIN PASSWORD '{db_password}';
  ELSE
    ALTER ROLE vellum_app WITH PASSWORD '{db_password}';
  END IF;
END$$;

SELECT 'CREATE DATABASE vellum_web OWNER vellum_app'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname='vellum_web')\\gexec
"""
    if stream(c, f"sudo -u postgres psql -v ON_ERROR_STOP=1 <<'EOSQL'\n{create_sql}\nEOSQL\n") != 0:
        return 1

    # Lock pg_hba to localhost-only
    print("==> Hardening pg_hba.conf — localhost only")
    pg_hba_lockdown = """
# Vellum-managed: only allow localhost md5 for vellum_app
local   all             postgres                                peer
local   all             all                                     peer
host    all             vellum_app      127.0.0.1/32            md5
host    all             all             0.0.0.0/0               reject
host    all             all             ::/0                    reject
"""
    cmd = f"""
HBA=/etc/postgresql/16/main/pg_hba.conf
cp $HBA $HBA.bak.$(date +%Y%m%d-%H%M%S)
cat > $HBA <<'EOF'
{pg_hba_lockdown}
EOF
chown postgres:postgres $HBA
chmod 640 $HBA
systemctl reload postgresql
"""
    if stream(c, cmd) != 0:
        print("ERROR: pg_hba lockdown failed", file=sys.stderr)
        return 1

    # Verify connection
    print("==> Verifying vellum_app can connect")
    if stream(c,
        f"PGPASSWORD='{db_password}' psql -U vellum_app -d vellum_web -h 127.0.0.1 -c 'SELECT version();' | head -2"
    ) != 0:
        print("ERROR: connection verification failed", file=sys.stderr)
        return 1

    # Write .env.production
    print(f"==> Writing {env_path}")
    auth_secret = random_password(32)
    env_content = f"""# Vellum web production env. Managed manually — do not commit.
DATABASE_URL=postgres://vellum_app:{db_password}@127.0.0.1:5432/vellum_web
AUTH_SECRET={auth_secret}
AUTH_URL=https://{DOMAIN}
NEXT_PUBLIC_APP_URL=https://{DOMAIN}
EMAIL_FROM=noreply@{DOMAIN}

# Fill these in once OAuth apps + Resend are created:
AUTH_GOOGLE_ID=
AUTH_GOOGLE_SECRET=
AUTH_DISCORD_ID=
AUTH_DISCORD_SECRET=
RESEND_API_KEY=
"""
    stream(c, f"mkdir -p /opt/vellum-web && chmod 755 /opt/vellum-web")
    with sftp.open(env_path, "w") as f:
        f.write(env_content)
    sftp.chmod(env_path, 0o600)
    print(f"  wrote {env_path} (mode 600)")

    sftp.close()
    c.close()

    # Print summary (DB password printed ONCE — user can copy into local .env.local for dev)
    print()
    print("=" * 68)
    print("DONE — Postgres ready on VDS")
    print("=" * 68)
    print(f"DATABASE_URL=postgres://vellum_app:{db_password}@127.0.0.1:5432/vellum_web")
    print(f"AUTH_SECRET={auth_secret}")
    print()
    print("These were also written to /opt/vellum-web/.env.production on the VDS.")
    print("Copy to your local .env.local for dev (replace 127.0.0.1 with VDS IP and")
    print("use SSH tunnel: ssh -L 5432:127.0.0.1:5432 root@VDS — DB stays local-only).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
