#!/usr/bin/env bash
# Deck mode for this computer: the Steam Deck makes the stream, and this computer is only
# the control room. The local vStream service is stopped and disabled (so only the Deck
# talks to YouTube and uses its daily allowance), and the "vStream" app opens the Deck's
# studio at its Tailscale address.
#
#   bash desktop/use-deck.sh          # switch to Deck mode
#   bash desktop/use-deck.sh --off    # run vStream on this computer again
#   DECK_NAME=steamdeck               # the Deck's Tailscale machine name (default: steamdeck)
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONF_DIR="$HOME/.config/vstream"
REMOTE="$CONF_DIR/remote"
PORT=4410
NAME="${DECK_NAME:-steamdeck}"

local_state() { # the engine first (studio may be down), then the studio (older single-service versions)
  for p in $((PORT + 1)) "$PORT"; do
    s=$(curl -fsS --max-time 2 "http://127.0.0.1:$p/api/stream/status" 2>/dev/null | sed -n 's/.*"state":"\([a-z]*\)".*/\1/p' || true)
    [ -n "$s" ] && { echo "$s"; return; }
  done
}

if [ "${1:-}" = "--off" ]; then
  rm -f "$REMOTE"
  systemctl --user enable vstream.service vstream-engine.service >/dev/null 2>&1 || true
  bash "$REPO/desktop/install.sh"
  echo "vStream runs on this computer again."
  exit 0
fi

state=$(local_state)
if [ -n "$state" ] && [ "$state" != "idle" ] && [ "$state" != "stopped" ] && [ "$state" != "failed" ]; then
  echo "vStream on this computer is streaming/recording (state: $state). End it first." >&2
  exit 1
fi

# The Deck's HTTPS address on the tailnet (tailscale serve) and its IP.
dns=$(tailscale status --json | python3 -c "
import json, sys
d = json.load(sys.stdin)
for p in (d.get('Peer') or {}).values():
    if p.get('HostName', '').lower() == '$NAME' or p.get('DNSName', '').split('.')[0].lower() == '$NAME':
        print(p['DNSName'].rstrip('.')); break
")
[ -n "$dns" ] || { echo "No machine called '$NAME' on your tailnet." >&2; exit 1; }
ip=$(tailscale ip -4 "$NAME" | head -1)
URL="https://$dns/"

echo "Checking vStream on $dns…"
version=$(curl -fsS --max-time 20 --resolve "$dns:443:$ip" "${URL}api/version" | sed -n 's/.*"running":{"version":"\([^"]*\)","name":"\([^"]*\)".*/v\1 · \2/p' || true)
[ -n "$version" ] || { echo "The Deck's studio doesn't answer at $URL (is vStream installed there and Tailscale Serve on?)." >&2; exit 1; }
echo "The Deck runs $version"

mkdir -p "$CONF_DIR"
printf 'URL=%s\n' "$URL" > "$REMOTE"
systemctl --user disable --now vstream.service vstream-engine.service >/dev/null 2>&1 || true
bash "$REPO/desktop/install.sh" >/dev/null # refreshes the launcher; doesn't start vStream here in Deck mode
echo "Deck mode on: the vStream app now opens $URL. This computer's engine is off."
