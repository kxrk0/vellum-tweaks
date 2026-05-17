"""Run the VDS setup remotely via paramiko.

Uploads setup-vds.sh to the server and executes it, streaming stdout/stderr
back to this terminal. Designed for one-shot use; safe to re-run.

Credentials read from environment variables to avoid command-line leakage:
    VDS_HOST     default: 31.210.43.206
    VDS_USER     default: root
    VDS_PASSWORD required (no default)
    VDS_DOMAIN   default: vellum.playvalorantguides.com
    VDS_EMAIL    default: irealfrex@gmail.com
"""
from __future__ import annotations

import os
import sys
import time
from pathlib import Path

import paramiko

# Force UTF-8 stdio so apt/dpkg arrows (→) don't crash PowerShell's cp1252.
try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[union-attr]
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[union-attr]
except Exception:
    pass

HOST = os.environ.get("VDS_HOST", "31.210.43.206")
USER = os.environ.get("VDS_USER", "root")
PASSWORD = os.environ.get("VDS_PASSWORD")
DOMAIN = os.environ.get("VDS_DOMAIN", "vellum.playvalorantguides.com")
EMAIL = os.environ.get("VDS_EMAIL", "irealfrex@gmail.com")

LOCAL_SCRIPT = Path(__file__).parent / "setup-vds.sh"
REMOTE_SCRIPT = "/root/setup-vds.sh"


def stream_command(client: paramiko.SSHClient, command: str) -> int:
    """Run a command and stream stdout/stderr line-by-line. Returns exit code."""
    transport = client.get_transport()
    assert transport is not None
    channel = transport.open_session()
    # Avoid get_pty(): apt/dpkg under a pty emit progress bars and ANSI codes.
    # Without a pty + DEBIAN_FRONTEND=noninteractive, output stays clean.
    channel.set_combine_stderr(False)
    channel.exec_command(command)

    stdout_buf = b""
    stderr_buf = b""
    while True:
        if channel.recv_ready():
            chunk = channel.recv(4096)
            stdout_buf += chunk
            while b"\n" in stdout_buf:
                line, stdout_buf = stdout_buf.split(b"\n", 1)
                sys.stdout.write(line.decode("utf-8", errors="replace") + "\n")
                sys.stdout.flush()
        if channel.recv_stderr_ready():
            chunk = channel.recv_stderr(4096)
            stderr_buf += chunk
            while b"\n" in stderr_buf:
                line, stderr_buf = stderr_buf.split(b"\n", 1)
                sys.stderr.write("[stderr] " + line.decode("utf-8", errors="replace") + "\n")
                sys.stderr.flush()
        if channel.exit_status_ready() and not channel.recv_ready() and not channel.recv_stderr_ready():
            break
        time.sleep(0.05)

    # Flush remaining buffered output
    if stdout_buf:
        sys.stdout.write(stdout_buf.decode("utf-8", errors="replace"))
        sys.stdout.flush()
    if stderr_buf:
        sys.stderr.write("[stderr] " + stderr_buf.decode("utf-8", errors="replace"))
        sys.stderr.flush()

    return channel.recv_exit_status()


def main() -> int:
    if not PASSWORD:
        print("ERROR: set VDS_PASSWORD environment variable.", file=sys.stderr)
        return 2
    if not LOCAL_SCRIPT.exists():
        print(f"ERROR: local script not found: {LOCAL_SCRIPT}", file=sys.stderr)
        return 2

    print(f"==> Connecting to {USER}@{HOST}")
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    client.connect(
        hostname=HOST,
        username=USER,
        password=PASSWORD,
        timeout=20,
        allow_agent=False,
        look_for_keys=False,
    )
    print("    connected.")

    print(f"==> Uploading {LOCAL_SCRIPT.name} -> {REMOTE_SCRIPT}")
    sftp = client.open_sftp()
    sftp.put(str(LOCAL_SCRIPT), REMOTE_SCRIPT)
    sftp.chmod(REMOTE_SCRIPT, 0o755)
    sftp.close()
    print("    uploaded.")

    print(f"==> Running setup script (domain={DOMAIN}, email={EMAIL})")
    print("    This may take 3-5 minutes. Output streams below.")
    print("-" * 60)

    cmd = f"bash {REMOTE_SCRIPT} {DOMAIN} {EMAIL}"
    code = stream_command(client, cmd)

    print("-" * 60)
    print(f"==> setup-vds.sh exit code: {code}")

    if code == 0:
        print("==> Verifying HTTPS endpoint")
        check_cmd = (
            f"curl -sI --max-time 10 https://{DOMAIN}/vellum-tweaks/ | head -1"
        )
        stream_command(client, check_cmd)

    client.close()
    return code


if __name__ == "__main__":
    sys.exit(main())
