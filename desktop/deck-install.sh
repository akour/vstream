#!/usr/bin/env bash
# Runs ON the Steam Deck (deck-deploy.sh copies the code and calls it).
# Builds vStream, installs it as the user service "vstream" (port 4410, local
# only) and publishes it on the tailnet with `tailscale serve`, so the studio
# opens from other computers at https://<deck>.<tailnet>.ts.net/ (a secure
# address: browsers only allow the microphone on those).
set -euo pipefail

REPO="$HOME/vstream"
PORT=4410
DATA_DIR="$HOME/.local/share/vstream/data"
UNIT_DIR="$HOME/.config/systemd/user"
TS=/opt/tailscale/tailscale
export PATH="$HOME/.local/bin:$PATH"

command -v node >/dev/null || { echo "Node.js is missing in ~/.local/bin." >&2; exit 1; }

# Never restart under a running stream (same rule as the laptop installer).
check_idle() {
  [ "${FORCE:-}" = 1 ] && return 0
  state=$(curl -fsS --max-time 2 "http://127.0.0.1:$PORT/api/stream/status" 2>/dev/null | sed -n 's/.*"state":"\([a-z]*\)".*/\1/p' || true)
  if [ -n "$state" ] && [ "$state" != "idle" ] && [ "$state" != "stopped" ] && [ "$state" != "failed" ]; then
    echo "vStream on the Deck is streaming/recording (state: $state). Not $1 now." >&2
    exit 1
  fi
}
[ "${1:-}" = "--force" ] && FORCE=1
check_idle "updating"

echo "Building vStream on the Deck"
cd "$REPO"
npm ci --no-audit --no-fund --silent
npm run build --silent

# A Chromium for the engine and plugin pages (Playwright's, if there is none yet).
if ! node -e "import('./server/plugins.mjs').then(m=>process.exit(m.findChrome()?0:1))"; then
  echo "Installing Chromium for the engine"
  npx --yes playwright@1.56.1 install chromium
fi

mkdir -p "$DATA_DIR" "$UNIT_DIR"
chmod 700 "$HOME/.local/share/vstream" "$DATA_DIR"

# The Deck's tailnet address, allowed as the studio's origin.
ORIGIN=""
if [ -x "$TS" ]; then
  name=$("$TS" status --self --json 2>/dev/null | python3 -c 'import json,sys; print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))' 2>/dev/null || true)
  [ -n "$name" ] && ORIGIN="https://$name"
fi

cat > "$UNIT_DIR/vstream.service" <<EOF
[Unit]
Description=vStream engine (Steam Deck)
After=network-online.target
[Service]
Type=simple
Environment=PORT=$PORT
Environment="VSTREAM_DATA_DIR=$DATA_DIR"
Environment="VSTREAM_ORIGINS=$ORIGIN"
Environment="PATH=$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin"
WorkingDirectory=$REPO
ExecStart=$(command -v node) $REPO/server/index.mjs
Restart=on-failure
RestartSec=3
UMask=0077
[Install]
WantedBy=default.target
EOF

systemctl --user daemon-reload
systemctl --user enable vstream.service >/dev/null 2>&1 || true
check_idle "restarting (the new version is built and loads on the next restart)"
systemctl --user restart vstream.service

# Keep it running when nobody is logged in to the desktop (best effort; may need a password once).
loginctl enable-linger "$USER" >/dev/null 2>&1 || echo "Note: could not enable lingering (vStream runs while the Deck's session is up)."

# Publish on the tailnet over HTTPS (only devices on your tailnet can reach it).
# The first time, Tailscale may ask to turn on Serve/HTTPS for the tailnet: it prints a link and waits, so cap it.
if [ -x "$TS" ] && [ -n "$ORIGIN" ]; then
  out=$(timeout 15 "$TS" serve --bg --https=443 "http://127.0.0.1:$PORT" 2>&1 || true)
  if "$TS" serve status 2>/dev/null | grep -q "127.0.0.1:$PORT"; then
    echo "Studio: $ORIGIN/"
  else
    echo "Tailscale Serve is not set up yet:" >&2
    echo "$out" | grep -E "https://|operator|enable" >&2 || true
  fi
fi

for i in $(seq 1 30); do
  curl -fsS --max-time 1 "http://127.0.0.1:$PORT/api/version" >/dev/null 2>&1 && break
  sleep 1
done
echo "vStream on the Deck: $(systemctl --user is-active vstream.service)"
