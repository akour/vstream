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

# Never restart the app under a running stream: that would cut the feed and
# YouTube would end the broadcast. Pass --force only if you really mean it.
# Checked before building and again right before the restart, because a stream
# can be started while the build runs.
check_idle() {
  [ "${FORCE:-}" = 1 ] && return 0
  state=$(curl -fsS --max-time 2 "http://127.0.0.1:$PORT/api/stream/status" 2>/dev/null | sed -n 's/.*"state":"\([a-z]*\)".*/\1/p' || true)
  if [ -n "$state" ] && [ "$state" != "idle" ] && [ "$state" != "stopped" ] && [ "$state" != "failed" ]; then
    echo "vStream is currently streaming/recording (state: $state). Not $1 now — stop the stream first." >&2
    exit 1
  fi
}
[ "${1:-}" = "--force" ] && FORCE=1
check_idle "reinstalling"

echo "Building vStream from $REPO"
(cd "$REPO" && npm install --no-audit --no-fund --silent && npm run build --silent)

mkdir -p "$APP_DIR" "$DATA_DIR" "$UNIT_DIR" "$HOME/.local/share/applications"
chmod 700 "$APP_DIR" "$DATA_DIR"

# First install: carry over the project, settings and uploads from the dev data folder.
if [ ! -e "$DATA_DIR/project.json" ] && [ -d "$REPO/data" ]; then
  echo "Copying existing project and settings into $DATA_DIR"
  for item in project.json settings.json uploads; do
    [ -e "$REPO/data/$item" ] && cp -a "$REPO/data/$item" "$DATA_DIR/"
  done
fi

cp "$REPO/desktop/vstream.svg" "$APP_DIR/vstream.svg"

cat > "$UNIT_DIR/vstream.service" <<EOF
[Unit]
Description=vStream vertical streaming studio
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

cat > "$APP_DIR/open-vstream" <<EOF
#!/usr/bin/env bash
set -euo pipefail
systemctl --user start vstream.service
for attempt in {1..40}; do
  if curl -fsS --max-time 1 http://127.0.0.1:$PORT/api/settings >/dev/null; then
    if command -v flatpak >/dev/null && flatpak info com.google.Chrome >/dev/null 2>&1; then
      exec flatpak run com.google.Chrome --class=vstream --app=http://127.0.0.1:$PORT/ --no-first-run
    fi
    for b in google-chrome google-chrome-stable chromium chromium-browser brave-browser; do
      command -v "\$b" >/dev/null && exec "\$b" --class=vstream --app=http://127.0.0.1:$PORT/ --no-first-run
    done
    exec xdg-open http://127.0.0.1:$PORT/
  fi
  sleep .25
done
command -v zenity >/dev/null && zenity --error --text="vStream did not start. Check: journalctl --user -u vstream"
exit 1
EOF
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

systemctl --user daemon-reload
check_idle "restarting (the new version is built and will load on the next restart)"
systemctl --user restart vstream.service
command -v update-desktop-database >/dev/null && update-desktop-database "$HOME/.local/share/applications" >/dev/null 2>&1 || true
echo "Installed. Open “vStream” from the app menu (or run $APP_DIR/open-vstream)."
