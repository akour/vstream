#!/usr/bin/env bash
# Runs ON the Steam Deck (deck-deploy.sh copies the code and calls it).
# Builds vStream and installs it as two user services, both local only:
#   vstream         the studio (port 4410): page, scenes, YouTube, chat, games.
#                   Updated right away, even during a stream.
#   vstream-engine  the engine (port 4411): makes the stream. Only restarted when no
#                   stream runs; otherwise it updates itself after the stream.
# The studio is published on the tailnet with `tailscale serve`, so it opens from other
# computers at https://<deck>.<tailnet>.ts.net/ (secure, so the microphone is allowed).
set -euo pipefail

REPO="$HOME/vstream"
PORT=4410
DATA_DIR="$HOME/.local/share/vstream/data"
UNIT_DIR="$HOME/.config/systemd/user"
TS=/opt/tailscale/tailscale
export PATH="$HOME/.local/bin:$PATH"

command -v node >/dev/null || { echo "Node.js is missing in ~/.local/bin." >&2; exit 1; }

ENGINE_PORT=$((PORT + 1))
stream_state() { # the engine first (the studio may be down), then the studio (older single-service versions)
  for p in "$ENGINE_PORT" "$PORT"; do
    s=$(curl -fsS --max-time 2 "http://127.0.0.1:$p/api/stream/status" 2>/dev/null | sed -n 's/.*"state":"\([a-z]*\)".*/\1/p' || true)
    [ -n "$s" ] && { echo "$s"; return; }
  done
}
is_live() {
  [ "${FORCE:-}" = 1 ] && return 1
  case "$(stream_state)" in ""|idle|stopped|failed) return 1;; *) return 0;; esac
}
[ "${1:-}" = "--force" ] && FORCE=1
# Before the split, one service held the engine: any restart would cut a stream.
if [ ! -f "$UNIT_DIR/vstream-engine.service" ] && is_live; then
  echo "vStream on the Deck is streaming, and this update splits it into studio + engine. It installs after the stream." >&2
  exit 1
fi
echo "Building vStream on the Deck"
cd "$REPO"
# Dependencies only when they changed: the running engine uses them.
LOCK_HASH=$(node desktop/deps-hash.mjs package-lock.json) # dependencies only, not our version
DEPS_FILE="$HOME/.local/share/vstream/.deps"
if [ "$(cat "$DEPS_FILE" 2>/dev/null)" != "$LOCK_HASH" ] || [ ! -d node_modules ]; then
  if is_live; then
    echo "This update changes dependencies, which the running engine uses. It installs after the stream." >&2
    exit 1
  fi
  nice -n 10 npm ci --no-audit --no-fund --silent
fi
nice -n 10 npm run build --silent # low priority: a stream may be running

# A Chromium for the engine and plugin pages (Playwright's, if there is none yet).
if ! node -e "import('./server/plugins.mjs').then(m=>process.exit(m.findChrome()?0:1))"; then
  echo "Installing Chromium for the engine"
  npx --yes playwright@1.56.1 install chromium
fi

mkdir -p "$DATA_DIR" "$UNIT_DIR"
chmod 700 "$HOME/.local/share/vstream" "$DATA_DIR"
echo "$LOCK_HASH" > "$DEPS_FILE"

# The Deck's tailnet address, allowed as the studio's origin.
ORIGIN=""
if [ -x "$TS" ]; then
  name=$("$TS" status --self --json 2>/dev/null | python3 -c 'import json,sys; print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))' 2>/dev/null || true)
  [ -n "$name" ] && ORIGIN="https://$name"
fi

unit() { # $1 description, $2 entry file, $3 extra [Unit] lines
cat <<EOF
[Unit]
Description=$1
After=network-online.target
$3
[Service]
Type=simple
Environment=PORT=$PORT
Environment="VSTREAM_DATA_DIR=$DATA_DIR"
Environment="VSTREAM_ORIGINS=$ORIGIN"
Environment="PATH=$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin"
WorkingDirectory=$REPO
ExecStart=$(command -v node) $REPO/server/$2
Restart=on-failure
RestartSec=3
UMask=0077
[Install]
WantedBy=default.target
EOF
}
unit "vStream engine (makes the stream)" engine-main.mjs "" > "$UNIT_DIR/vstream-engine.service"
unit "vStream studio (page, scenes, YouTube, chat, games)" index.mjs "Wants=vstream-engine.service" > "$UNIT_DIR/vstream.service"

systemctl --user daemon-reload
systemctl --user enable vstream.service vstream-engine.service >/dev/null 2>&1 || true
systemctl --user restart vstream.service # the studio: safe during a stream
if is_live; then
  echo "A stream is running: the engine keeps its version and updates itself when the stream is over."
else
  systemctl --user restart vstream-engine.service
fi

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
echo "vStream on the Deck: studio $(systemctl --user is-active vstream.service), engine $(systemctl --user is-active vstream-engine.service)"
