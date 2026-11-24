#!/usr/bin/env bash
# Installs vStream as a desktop app for this user (same layout as Deck Studio):
#   ~/.local/share/vstream/            launcher, icon, data/
#   ~/.config/systemd/user/vstream.service   runs the backend on 127.0.0.1:4410
#   ~/.local/share/applications/vstream.desktop
# Re-run it after pulling or changing code: it rebuilds and restarts the app.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_DIR="$HOME/.local/share/vstream"
DATA_DIR="$APP_DIR/data"
UNIT_DIR="$HOME/.config/systemd/user"
PORT=4410
NODE="$(command -v node)"

# vStream is two services: the studio (vstream: page, scenes, YouTube, chat, games) can be
# updated any time; the engine (vstream-engine: makes the stream) is only restarted when no
# stream runs, otherwise it updates itself after the stream. Restarting the engine under a
# stream would cut it. --force skips these checks (only if you really mean it).
ENGINE_PORT=$((PORT + 1))
stream_state() {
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
# Before the split (one service held the engine), any restart cuts a stream: only update when idle.
SPLIT_BEFORE=0
[ -f "$UNIT_DIR/vstream-engine.service" ] && SPLIT_BEFORE=1
if [ "$SPLIT_BEFORE" = 0 ] && is_live; then
  echo "vStream is streaming/recording, and this update splits it into studio + engine. Run it again after the stream." >&2
  exit 1
fi
echo "Building vStream from $REPO"
LOCK_HASH=$("$NODE" "$REPO/desktop/deps-hash.mjs" "$REPO/package-lock.json") # dependencies only, not our version
if [ "$(cat "$APP_DIR/.deps" 2>/dev/null)" != "$LOCK_HASH" ] || [ ! -d "$REPO/node_modules" ]; then
  if is_live; then
    echo "The update changes dependencies, which the running engine uses. Run it again after the stream." >&2
    exit 1
  fi
  (cd "$REPO" && npm install --no-audit --no-fund --silent)
fi
(cd "$REPO" && npm run build --silent)

mkdir -p "$APP_DIR" "$DATA_DIR" "$UNIT_DIR" "$HOME/.local/share/applications"
echo "$LOCK_HASH" > "$APP_DIR/.deps"
chmod 700 "$APP_DIR" "$DATA_DIR"

# First install: carry over the project, settings and uploads from the dev data folder.
if [ ! -e "$DATA_DIR/project.json" ] && [ -d "$REPO/data" ]; then
  echo "Copying existing project and settings into $DATA_DIR"
  for item in project.json settings.json uploads; do
    [ -e "$REPO/data/$item" ] && cp -a "$REPO/data/$item" "$DATA_DIR/"
  done
fi

cp "$REPO/desktop/vstream.svg" "$APP_DIR/vstream.svg"

cat > "$UNIT_DIR/vstream-engine.service" <<EOF
[Unit]
Description=vStream engine (makes the stream)
[Service]
Type=simple
Environment=PORT=$PORT
Environment="VSTREAM_DATA_DIR=$DATA_DIR"
WorkingDirectory=$REPO
ExecStart="$NODE" "$REPO/server/engine-main.mjs"
Restart=on-failure
RestartSec=3
UMask=0077
[Install]
WantedBy=default.target
EOF

cat > "$UNIT_DIR/vstream.service" <<EOF
[Unit]
Description=vStream studio (page, scenes, YouTube, chat, games)
Wants=vstream-engine.service
[Service]
Type=simple
Environment=PORT=$PORT
Environment="VSTREAM_DATA_DIR=$DATA_DIR"
WorkingDirectory=$REPO
ExecStart="$NODE" "$REPO/server/index.mjs"
Restart=on-failure
RestartSec=3
UMask=0077
[Install]
WantedBy=default.target
EOF

cat > "$APP_DIR/open-vstream" <<'EOF'
#!/usr/bin/env bash
# Opens vStream. Normally it runs here (the local service); in Deck mode (desktop/use-deck.sh)
# it opens the studio running on the Steam Deck instead. VSTREAM_DRY_RUN=1 prints the command.
set -euo pipefail
PORT=__PORT__
REMOTE="$HOME/.config/vstream/remote"
run() { if [ -n "${VSTREAM_DRY_RUN:-}" ]; then printf '%q ' "$@"; echo; exit 0; fi; exec "$@"; }
has_flatpak_chrome() { command -v flatpak >/dev/null && flatpak info com.google.Chrome >/dev/null 2>&1; }

if [ -f "$REMOTE" ]; then
  URL=$(sed -n 's/^URL=//p' "$REMOTE")
  host=${URL#https://}; host=${host%%/*}
  # Its own Chrome profile: a separate window process, so the address rule below always applies.
  # The rule finds the Deck through Tailscale even when this computer doesn't use Tailscale DNS.
  ip=$(tailscale ip -4 "${host%%.*}" 2>/dev/null | head -1 || true)
  args=(--class=vstream --app="$URL" --no-first-run --no-default-browser-check)
  [ -n "$ip" ] && args+=("--host-resolver-rules=MAP $host $ip")
  if has_flatpak_chrome; then
    run flatpak run com.google.Chrome --user-data-dir="$HOME/.var/app/com.google.Chrome/vstream-remote" "${args[@]}"
  fi
  for b in google-chrome google-chrome-stable chromium chromium-browser brave-browser; do
    command -v "$b" >/dev/null && run "$b" --user-data-dir="$HOME/.local/share/vstream/remote-profile" "${args[@]}"
  done
  run xdg-open "$URL"
fi

systemctl --user start vstream-engine.service vstream.service
for attempt in {1..40}; do
  if curl -fsS --max-time 1 "http://127.0.0.1:$PORT/api/settings" >/dev/null; then
    if has_flatpak_chrome; then
      run flatpak run com.google.Chrome --class=vstream --app="http://127.0.0.1:$PORT/" --no-first-run
    fi
    for b in google-chrome google-chrome-stable chromium chromium-browser brave-browser; do
      command -v "$b" >/dev/null && run "$b" --class=vstream --app="http://127.0.0.1:$PORT/" --no-first-run
    done
    run xdg-open "http://127.0.0.1:$PORT/"
  fi
  sleep .25
done
command -v zenity >/dev/null && zenity --error --text="vStream did not start. Check: journalctl --user -u vstream"
exit 1
EOF
sed -i "s/__PORT__/$PORT/" "$APP_DIR/open-vstream"
chmod +x "$APP_DIR/open-vstream"

cat > "$HOME/.local/share/applications/vstream.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=vStream
Comment=Vertical (9:16) live streaming studio with plugins and chat games
Exec="$APP_DIR/open-vstream"
Icon=$APP_DIR/vstream.svg
Terminal=false
Categories=AudioVideo;Video;
StartupWMClass=vstream
EOF

# Deck mode only: Google's sign-in returns to 127.0.0.1:$PORT on this computer; this passes it to the Deck.
cat > "$UNIT_DIR/vstream-bridge.service" <<EOF
[Unit]
Description=vStream Deck bridge (finishes YouTube sign-in on the Steam Deck)
[Service]
Type=simple
Environment=PORT=$PORT
Environment="PATH=$(dirname "$(command -v tailscale || echo /usr/bin/tailscale)"):/usr/local/bin:/usr/bin:/bin"
ExecStart="$NODE" "$REPO/desktop/deck-bridge.mjs"
Restart=on-failure
RestartSec=3
[Install]
WantedBy=default.target
EOF

systemctl --user daemon-reload
if [ -f "$HOME/.config/vstream/remote" ]; then
  # Deck mode: this computer opens the Deck's studio; the local engine stays off.
  systemctl --user enable vstream-bridge.service >/dev/null 2>&1 || true
  systemctl --user restart vstream-bridge.service
  echo "Deck mode: vStream is not started here (bash desktop/use-deck.sh --off runs it here again)."
else
  # The bridge holds the studio's port: it only runs in Deck mode.
  systemctl --user disable --now vstream-bridge.service >/dev/null 2>&1 || true
  systemctl --user restart vstream.service # the studio: safe while live
  if is_live; then
    echo "A stream is running: the engine keeps its version and updates itself when the stream is over."
  else
    systemctl --user restart vstream-engine.service
  fi
fi
command -v update-desktop-database >/dev/null && update-desktop-database "$HOME/.local/share/applications" >/dev/null 2>&1 || true
echo "Installed. Open “vStream” from the app menu (or run $APP_DIR/open-vstream)."
