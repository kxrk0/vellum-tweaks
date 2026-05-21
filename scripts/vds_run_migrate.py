"""Push the migrations folder + migrate.ts to the VDS and run db:migrate
against the local Postgres. Idempotent.
"""
from __future__ import annotations

import os
import sys
import tarfile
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

WEB_ROOT = Path(r"C:\Users\oguz\Desktop\vellumtweaks-web")


def connect(c: paramiko.SSHClient) -> None:
    """Connect via password (if set) or SSH key (default)."""
    if PASSWORD:
        c.connect(HOST, username=USER, password=PASSWORD, timeout=20,
                  allow_agent=False, look_for_keys=False)
    elif Path(SSH_KEY).exists():
        c.connect(HOST, username=USER, key_filename=SSH_KEY, timeout=20,
                  allow_agent=False, look_for_keys=False)
    else:
        raise SystemExit(
            f"ERROR: neither VDS_PASSWORD env var nor SSH key at {SSH_KEY}."
        )


def stream(c: paramiko.SSHClient, cmd: str, timeout: int = 120) -> int:
    transport = c.get_transport()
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
    connect(c)

    # Bundle migrations + migrate.ts + schema + drizzle config
    print("==> Bundling migration files")
    bundle_dir = WEB_ROOT / ".migrate-bundle"
    if bundle_dir.exists():
        import shutil
        shutil.rmtree(bundle_dir)
    bundle_dir.mkdir()

    import shutil
    shutil.copytree(WEB_ROOT / "db", bundle_dir / "db")
    shutil.copy(WEB_ROOT / "drizzle.config.ts", bundle_dir / "drizzle.config.ts")
    shutil.copy(WEB_ROOT / "package.json", bundle_dir / "package.json")
    # tsconfig for tsx target resolution
    if (WEB_ROOT / "tsconfig.json").exists():
        shutil.copy(WEB_ROOT / "tsconfig.json", bundle_dir / "tsconfig.json")

    tarball = WEB_ROOT / "migrate-bundle.tar.gz"
    with tarfile.open(tarball, "w:gz") as tf:
        for entry in bundle_dir.rglob("*"):
            tf.add(entry, arcname=str(entry.relative_to(bundle_dir)))

    print(f"==> Uploading bundle ({tarball.stat().st_size / 1024:.1f} KB)")
    sftp = c.open_sftp()
    sftp.put(str(tarball), "/tmp/vellum-migrate.tar.gz")
    sftp.close()

    print("==> Extracting on VDS to /tmp/vellum-migrate")
    if stream(c,
        "rm -rf /tmp/vellum-migrate && "
        "mkdir -p /tmp/vellum-migrate && "
        "tar -xzf /tmp/vellum-migrate.tar.gz -C /tmp/vellum-migrate && "
        "rm /tmp/vellum-migrate.tar.gz"
    ) != 0:
        return 1

    print("==> Installing minimal deps for migrate (drizzle-orm, postgres, tsx, dotenv)")
    if stream(c,
        "cd /tmp/vellum-migrate && "
        "npm install --no-audit --no-fund "
        "drizzle-orm postgres tsx dotenv --silent 2>&1 | tail -3",
        timeout=180
    ) != 0:
        return 1

    print("==> Running migrations against vellum_web db")
    if stream(c,
        "cd /tmp/vellum-migrate && "
        "set -a; source /opt/vellum-web/.env.production; set +a; "
        "npx tsx db/migrate.ts"
    ) != 0:
        return 1

    print("==> Verifying schema (tables created)")
    stream(c,
        "PGPASSWORD=$(grep DATABASE_URL /opt/vellum-web/.env.production | sed 's/.*vellum_app://;s/@.*//') "
        "psql -U vellum_app -d vellum_web -h 127.0.0.1 -c '\\dt'"
    )

    print("==> Cleaning up bundle")
    stream(c, "rm -rf /tmp/vellum-migrate")

    # Local cleanup
    import shutil as _sh
    if bundle_dir.exists():
        _sh.rmtree(bundle_dir)
    if tarball.exists():
        tarball.unlink()

    c.close()
    print("==> Done.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
