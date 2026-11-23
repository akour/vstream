#!/usr/bin/env bash
# Runs on the laptop: sends this checkout's committed code to the Steam Deck
# over Tailscale SSH and installs it there (desktop/deck-install.sh).
#
#   bash desktop/deck-deploy.sh               # update the Deck
#   bash desktop/deck-deploy.sh --copy-data   # first time: also copy the YouTube sign-in,
#                                             # settings, scenes, games and uploads (never overwrites)
set -euo pipefail

DECK="${DECK:-deck@100.85.106.39}"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
LOCAL_DATA="$HOME/.local/share/vstream/data"
SSH=(ssh -o BatchMode=yes -o ConnectTimeout=15 "$DECK")

echo "Sending vStream $(git -C "$REPO" describe --tags --always) to $DECK"
# Only tracked files (no node_modules, build output or data). .git goes too, so the Deck knows its version.
(cd "$REPO" && { git ls-files; find .git -type f; } | tar -czf - -T -) | "${SSH[@]}" 'mkdir -p ~/vstream && tar -xzf - -C ~/vstream'
# Remove source files that were deleted here (they would still be built on the Deck).
git -C "$REPO" ls-files | sort | "${SSH[@]}" 'cd ~/vstream && sort > /tmp/vstream-keep && find src server plugins desktop -type f 2>/dev/null | sort | comm -23 - /tmp/vstream-keep | while read -r f; do rm -f -- "$f" && echo "removed $f"; done; rm -f /tmp/vstream-keep'

if [ "${1:-}" = "--copy-data" ]; then
  echo "Copying your vStream data (files already on the Deck are kept)"
  (cd "$LOCAL_DATA" && tar -czf - --ignore-failed-read youtube.json settings.json project.json cards.json trivia.json uploads 2>/dev/null) \
    | "${SSH[@]}" 'mkdir -p ~/.local/share/vstream/data && chmod 700 ~/.local/share/vstream ~/.local/share/vstream/data && tar -xzf - --skip-old-files -C ~/.local/share/vstream/data'
fi

"${SSH[@]}" 'bash ~/vstream/desktop/deck-install.sh'
