#!/usr/bin/env bash
set -Eeuo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run this installer as root (for example: sudo ./scripts/install-rpi.sh)." >&2
  exit 1
fi

ARCH="$(dpkg --print-architecture)"
if [[ "$ARCH" != "arm64" ]]; then
  echo "Unsupported architecture: $ARCH. Raspberry Pi OS 64-bit (arm64) is required." >&2
  exit 1
fi

NODE_VERSION="${NODE_VERSION:-22.24.0}"
GITHUB_REPOSITORY="${GITHUB_REPOSITORY:-devninja-sudo/ha-dash}"
GITHUB_REF="${GITHUB_REF:-main}"
UPDATE_CHANNEL="${UPDATE_CHANNEL:-branch}"
UPDATE_INTERVAL="${UPDATE_INTERVAL:-1d}"
KIOSK_USER="${KIOSK_USER:-${SUDO_USER:-}}"
INSTALL_ROOT=/opt/ha-dash
CONFIG_DIR=/etc/ha-dash
DATA_DIR=/var/lib/ha-dash
BACKUP_DIR=/var/backups/ha-dash
NODE_ARCHIVE="node-v${NODE_VERSION}-linux-arm64.tar.xz"

if [[ ! "$NODE_VERSION" =~ ^22\.[0-9]+\.[0-9]+$ ]]; then
  echo "NODE_VERSION must be a Node.js 22.x LTS version." >&2
  exit 1
fi
if [[ ! "$GITHUB_REPOSITORY" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]]; then
  echo "GITHUB_REPOSITORY must use owner/repository format." >&2
  exit 1
fi
if [[ "$UPDATE_CHANNEL" != "branch" && "$UPDATE_CHANNEL" != "release" ]]; then
  echo "UPDATE_CHANNEL must be branch or release." >&2
  exit 1
fi
if [[ ! "$UPDATE_INTERVAL" =~ ^[1-9][0-9]*(m|h|d|w)$ ]]; then
  echo "UPDATE_INTERVAL must be a systemd duration such as 12h or 1d." >&2
  exit 1
fi
if [[ -z "$KIOSK_USER" ]] || ! id "$KIOSK_USER" >/dev/null 2>&1; then
  echo "Set KIOSK_USER to an existing Raspberry Pi OS desktop user." >&2
  exit 1
fi
if [[ ! "$GITHUB_REF" =~ ^[A-Za-z0-9_.\/-]+$ || "$GITHUB_REF" == *".."* ]]; then
  echo "GITHUB_REF contains unsupported characters." >&2
  exit 1
fi
if [[ -L "$INSTALL_ROOT/current" || -e "$INSTALL_ROOT/current" ]]; then
  echo "An installation already exists. Use the staged update service instead of reinstalling over it." >&2
  exit 1
fi

echo "Installing OS packages..."
apt-get update
apt-get install -y --no-install-recommends \
  ca-certificates curl git sqlite3 xz-utils build-essential python3 util-linux \
  chromium systemd

install -d -m 0755 "$INSTALL_ROOT"/{versions,staging}
if ! id ha-dash >/dev/null 2>&1; then
  useradd --system --home-dir /var/lib/ha-dash --shell /usr/sbin/nologin ha-dash
fi
if ! id ha-dash-build >/dev/null 2>&1; then
  useradd --system --home-dir /nonexistent --shell /usr/sbin/nologin ha-dash-build
fi
install -d -o ha-dash -g ha-dash -m 0700 "$DATA_DIR"
install -d -o root -g root -m 0700 "$BACKUP_DIR"
install -d -o root -g root -m 0750 "$CONFIG_DIR"
install -d -o root -g root -m 0755 /usr/local/lib/ha-dash
chown ha-dash:ha-dash "$DATA_DIR"
chmod 0700 "$DATA_DIR"
if [[ -f "$DATA_DIR/ha-dash.sqlite" ]]; then
  chown ha-dash:ha-dash "$DATA_DIR/ha-dash.sqlite"
  chmod 0600 "$DATA_DIR/ha-dash.sqlite"
fi
for sidecar in "$DATA_DIR/ha-dash.sqlite-wal" "$DATA_DIR/ha-dash.sqlite-shm"; do
  if [[ -f "$sidecar" ]]; then
    chown ha-dash:ha-dash "$sidecar"
    chmod 0600 "$sidecar"
  fi
done

if [[ ! -x "$INSTALL_ROOT/node/bin/node" ]] || [[ "$("$INSTALL_ROOT/node/bin/node" --version)" != "v${NODE_VERSION}" ]]; then
  temporary_dir="$(mktemp -d)"
  trap 'rm -rf "$temporary_dir"' EXIT
  curl --fail --silent --show-error --location \
    "https://nodejs.org/dist/v${NODE_VERSION}/SHASUMS256.txt" \
    -o "$temporary_dir/SHASUMS256.txt"
  curl --fail --silent --show-error --location \
    "https://nodejs.org/dist/v${NODE_VERSION}/${NODE_ARCHIVE}" \
    -o "$temporary_dir/$NODE_ARCHIVE"
  (cd "$temporary_dir" && grep "  ${NODE_ARCHIVE}$" SHASUMS256.txt | sha256sum --check --status)
  install -d -m 0755 "$INSTALL_ROOT/node-v${NODE_VERSION}"
  tar -xJf "$temporary_dir/$NODE_ARCHIVE" --strip-components=1 -C "$INSTALL_ROOT/node-v${NODE_VERSION}"
  ln -sfn "$INSTALL_ROOT/node-v${NODE_VERSION}" "$INSTALL_ROOT/node.next"
  mv -Tf "$INSTALL_ROOT/node.next" "$INSTALL_ROOT/node"
  rm -rf "$temporary_dir"
  trap - EXIT
fi
export PATH="$INSTALL_ROOT/node/bin:$PATH"

install -o root -g root -m 0755 scripts/git-askpass.sh /usr/local/lib/ha-dash/git-askpass
if [[ -f "$CONFIG_DIR/github-token" ]]; then
  chmod 0600 "$CONFIG_DIR/github-token"
  chown root:root "$CONFIG_DIR/github-token"
fi
if [[ -f "$CONFIG_DIR/github-token" ]]; then
  export GIT_ASKPASS=/usr/local/lib/ha-dash/git-askpass
  export GIT_TERMINAL_PROMPT=0
fi

staging="$(mktemp -d "$INSTALL_ROOT/staging/install.XXXXXX")"
git clone --depth 1 --single-branch --branch "$GITHUB_REF" \
  "https://github.com/${GITHUB_REPOSITORY}.git" "$staging"
revision="$(git -C "$staging" rev-parse HEAD)"
chown -R ha-dash-build:ha-dash-build "$staging"
install -d -o ha-dash-build -g ha-dash-build -m 0700 "$staging/.home"
(
  cd "$staging"
  runuser -u ha-dash-build -- env PATH="$INSTALL_ROOT/node/bin:/usr/bin:/bin" npm_config_jobs=1 \
    HOME="$staging/.home" npm ci --cache "$staging/.npm-cache"
  runuser -u ha-dash-build -- env PATH="$INSTALL_ROOT/node/bin:/usr/bin:/bin" npm_config_jobs=1 \
    HOME="$staging/.home" npm run build
  runuser -u ha-dash-build -- env PATH="$INSTALL_ROOT/node/bin:/usr/bin:/bin" npm_config_jobs=1 \
    HOME="$staging/.home" npm prune --omit=dev
)
printf '%s\n' "$revision" > "$staging/.ha-dash-revision"
chmod 0755 "$staging/scripts/kiosk.sh" "$staging/scripts/update.mjs"
rm -rf "$staging/.npm-cache" "$staging/.home"
rm -rf "$staging/.git"
version_path="$INSTALL_ROOT/versions/${GITHUB_REF//\//-}-${revision:0:12}"
if [[ -e "$version_path" ]]; then
  echo "Version already exists at $version_path; refusing to overwrite it." >&2
  exit 1
fi
mv "$staging" "$version_path"
chown -R root:ha-dash "$version_path"
chmod -R u=rwX,g=rX,o=rX "$version_path"
ln -sfn "$version_path" "$INSTALL_ROOT/current.next"
mv -Tf "$INSTALL_ROOT/current.next" "$INSTALL_ROOT/current"

if [[ ! -e "$CONFIG_DIR/ha-dash.env" ]]; then
  cat > "$CONFIG_DIR/ha-dash.env" <<EOF
NODE_ENV=production
HOST=0.0.0.0
PORT=3001
DATA_DIR=$DATA_DIR
WEB_ROOT=$INSTALL_ROOT/current/apps/web/dist
EOF
  chmod 0640 "$CONFIG_DIR/ha-dash.env"
  chown root:ha-dash "$CONFIG_DIR/ha-dash.env"
fi
if [[ ! -e "$CONFIG_DIR/update.conf" ]]; then
  cat > "$CONFIG_DIR/update.conf" <<EOF
GITHUB_REPOSITORY=$GITHUB_REPOSITORY
UPDATE_CHANNEL=$UPDATE_CHANNEL
UPDATE_BRANCH=$GITHUB_REF
EOF
  chmod 0600 "$CONFIG_DIR/update.conf"
  chown root:root "$CONFIG_DIR/update.conf"
fi

install -o root -g root -m 0644 deploy/systemd/ha-dash.service /etc/systemd/system/ha-dash.service
install -o root -g root -m 0644 deploy/systemd/ha-dash-update.service /etc/systemd/system/ha-dash-update.service
install -o root -g root -m 0644 deploy/systemd/ha-dash-update.timer /etc/systemd/system/ha-dash-update.timer
install -o root -g root -m 0644 deploy/systemd/ha-dash-update.path /etc/systemd/system/ha-dash-update.path
systemd_dropin=/etc/systemd/system/ha-dash-update.timer.d
install -d -m 0755 "$systemd_dropin"
cat > "$systemd_dropin/interval.conf" <<EOF
[Timer]
OnUnitActiveSec=
OnUnitActiveSec=$UPDATE_INTERVAL
EOF

kiosk_home="$(getent passwd "$KIOSK_USER" | cut -d: -f6)"
install -d -o "$KIOSK_USER" -g "$(id -gn "$KIOSK_USER")" -m 0755 "$kiosk_home/.config/autostart"
install -o "$KIOSK_USER" -g "$(id -gn "$KIOSK_USER")" -m 0644 deploy/kiosk.desktop \
  "$kiosk_home/.config/autostart/ha-dash-kiosk.desktop"
if command -v raspi-config >/dev/null 2>&1; then
  raspi-config nonint do_boot_behaviour B4 || \
    echo "Could not enable desktop autologin automatically; see deployment documentation."
fi

systemctl daemon-reload
systemctl enable --now ha-dash.service
systemctl enable --now ha-dash-update.timer ha-dash-update.path
for attempt in $(seq 1 30); do
  if curl --silent --fail http://127.0.0.1:3001/api/health >/dev/null; then
    break
  fi
  if [[ "$attempt" -eq 30 ]]; then
    echo "ha-dash did not become healthy; inspect: journalctl -u ha-dash.service" >&2
    exit 1
  fi
  sleep 1
done

echo "Installation complete."
echo "Dashboard: http://127.0.0.1:3001/"
echo "Kiosk autostart installed for: $KIOSK_USER"
