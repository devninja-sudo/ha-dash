#!/bin/sh
set -eu

URL="${HA_DASH_URL:-http://127.0.0.1:3001/}"
CACHE_DIR="${XDG_CACHE_HOME:-${HOME}/.cache}/ha-dash"
mkdir -p "$CACHE_DIR"
exec 9>"$CACHE_DIR/kiosk.lock"
flock -n 9 || exit 0

if command -v chromium >/dev/null 2>&1; then
  BROWSER="$(command -v chromium)"
elif command -v chromium-browser >/dev/null 2>&1; then
  BROWSER="$(command -v chromium-browser)"
else
  echo "Neither chromium nor chromium-browser is installed" >&2
  exit 1
fi

while :; do
  "$BROWSER" \
    --kiosk \
    --no-first-run \
    --user-data-dir="$CACHE_DIR/profile-v2" \
    "$URL" || true
  sleep 3
done
