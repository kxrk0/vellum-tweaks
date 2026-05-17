"""Update /opt/vellum-web/.env.production with OAuth credentials.

Reads new values from environment variables (no command-line leak), writes
them into the existing .env.production preserving the rest.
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
PASSWORD = os.environ["VDS_PASSWORD"]

UPDATES = {
    "AUTH_GOOGLE_ID": os.environ.get("VLM_GOOGLE_ID", ""),
    "AUTH_GOOGLE_SECRET": os.environ.get("VLM_GOOGLE_SECRET", ""),
    "AUTH_DISCORD_ID": os.environ.get("VLM_DISCORD_ID", ""),
    "AUTH_DISCORD_SECRET": os.environ.get("VLM_DISCORD_SECRET", ""),
    "RESEND_API_KEY": os.environ.get("VLM_RESEND_KEY", "")
}

ENV_PATH = "/opt/vellum-web/.env.production"


def main() -> int:
    if not all(UPDATES.values()):
        print("ERROR: set VLM_GOOGLE_ID, VLM_GOOGLE_SECRET, VLM_DISCORD_ID, VLM_DISCORD_SECRET",
              file=sys.stderr)
        return 2

    print(f"==> Connecting to root@{HOST}")
    c = paramiko.SSHClient()
    c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    c.connect(HOST, username="root", password=PASSWORD, timeout=20,
              allow_agent=False, look_for_keys=False)

    sftp = c.open_sftp()
    print(f"==> Reading {ENV_PATH}")
    with sftp.open(ENV_PATH, "r") as f:
        lines = f.read().decode("utf-8").splitlines()

    seen = set()
    new_lines: list[str] = []
    for line in lines:
        replaced = False
        for key, value in UPDATES.items():
            if line.startswith(f"{key}="):
                new_lines.append(f"{key}={value}")
                seen.add(key)
                replaced = True
                break
        if not replaced:
            new_lines.append(line)

    # Append any keys that weren't in the file
    for key, value in UPDATES.items():
        if key not in seen:
            new_lines.append(f"{key}={value}")

    new_content = "\n".join(new_lines)
    if not new_content.endswith("\n"):
        new_content += "\n"

    print(f"==> Writing {ENV_PATH}")
    with sftp.open(ENV_PATH, "w") as f:
        f.write(new_content)
    sftp.chmod(ENV_PATH, 0o600)

    # Show keys (NOT values) for verification
    print("==> Current env keys:")
    for line in new_lines:
        if "=" in line and not line.startswith("#"):
            key = line.split("=", 1)[0]
            value = line.split("=", 1)[1]
            shown = "(set)" if value else "(empty)"
            print(f"  {key}: {shown}")

    sftp.close()
    c.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
