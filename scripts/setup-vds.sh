#!/usr/bin/env bash
# Vellum Tweaks update endpoint setup on a Caddy-managed host.
#
# Usage (on the VDS as root):
#   bash setup-vds.sh vellum.playvalorantguides.com
#
# This host already runs Caddy on :80/:443 with auto-HTTPS for other sites,
# so we just append a server block and reload. nginx that we previously
# tried to install is disabled to free the port conflict it caused.
#
# Idempotent: safe to re-run.

set -euo pipefail

DOMAIN="${1:-vellum.playvalorantguides.com}"
CADDYFILE="/etc/caddy/Caddyfile"
ROOT="/var/www/updates"
MARK_BEGIN="# >>> vellum-tweaks updates >>>"
MARK_END="# <<< vellum-tweaks updates <<<"

if ! command -v caddy >/dev/null 2>&1; then
  echo "ERROR: caddy not installed on this host." >&2
  exit 1
fi

echo "==> Disabling nginx if it was installed (Caddy owns the ports)"
if systemctl list-unit-files | grep -q '^nginx.service'; then
  systemctl disable --now nginx >/dev/null 2>&1 || true
fi
rm -f /etc/nginx/sites-enabled/vellum-updates 2>/dev/null || true

echo "==> Creating ${ROOT}/vellum-tweaks"
mkdir -p "${ROOT}/vellum-tweaks"
# Caddy runs as 'caddy' user by default on Ubuntu's package; www-data also fine.
# Use 0755 so caddy can read; 0644 for files.
chown -R caddy:caddy "${ROOT}" 2>/dev/null || chown -R www-data:www-data "${ROOT}"
find "${ROOT}" -type d -exec chmod 755 {} \;
find "${ROOT}" -type f -exec chmod 644 {} \;

echo "==> Backing up Caddyfile"
cp "${CADDYFILE}" "${CADDYFILE}.bak.$(date +%Y%m%d-%H%M%S)"

echo "==> Updating Caddyfile (replacing managed block if present)"
# Strip any prior managed block, then append a fresh one.
TMP="$(mktemp)"
awk -v b="${MARK_BEGIN}" -v e="${MARK_END}" '
  $0==b {skip=1; next}
  $0==e {skip=0; next}
  !skip {print}
' "${CADDYFILE}" > "${TMP}"
mv "${TMP}" "${CADDYFILE}"

# Trim trailing blank lines
sed -i -e :a -e '/^$/{$d;N;ba' -e '}' "${CADDYFILE}"

cat >> "${CADDYFILE}" <<EOF

${MARK_BEGIN}
${DOMAIN} {
    encode gzip zstd

    @yaml path *.yml
    header @yaml Content-Type "text/yaml; charset=utf-8"
    header @yaml Cache-Control "public, max-age=300, must-revalidate"

    @octet path *.exe *.blockmap
    header @octet Content-Type "application/octet-stream"
    header @octet Cache-Control "public, max-age=86400"

    header X-Content-Type-Options "nosniff"

    root * ${ROOT}
    file_server
}
${MARK_END}
EOF

# Caddy reloads run as the 'caddy' user. mktemp left the file at 0600 root:root
# which the daemon cannot read. Restore world-readable perms.
chown root:root "${CADDYFILE}"
chmod 0644 "${CADDYFILE}"

echo "==> Validating Caddyfile"
caddy validate --config "${CADDYFILE}" --adapter caddyfile

echo "==> Reloading caddy"
systemctl reload caddy

echo "==> Waiting briefly for cert provisioning"
for i in 1 2 3 4 5 6 7 8 9 10; do
  sleep 2
  if curl -sI --max-time 5 "https://${DOMAIN}/" >/dev/null 2>&1; then
    echo "    HTTPS is up."
    break
  fi
  echo "    not ready yet (${i}/10) ..."
done

echo "==> Final probes"
curl -sI --max-time 10 "https://${DOMAIN}/" | head -1 || true
curl -sI --max-time 10 "https://${DOMAIN}/vellum-tweaks/" | head -1 || true

echo
echo "DONE. Upload your release artifacts to ${ROOT}/vellum-tweaks/:"
echo "  - latest.yml"
echo "  - 'Vellum Tweaks-Setup-X.Y.Z.exe'"
echo "  - 'Vellum Tweaks-Setup-X.Y.Z.exe.blockmap'"
