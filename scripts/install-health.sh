#!/bin/zsh
# Sets up scripts/corral-health.js on the Mac that runs Corral: a LaunchAgent that runs one check every 5
# minutes (and once at login), so a Corral server that stopped is reported within about 10 minutes, on this
# Mac, the phone (Web Push), and ntfy when it is on. Re-run after moving the repo. To remove it:
#   launchctl bootout gui/$(id -u)/com.github.ismayc.corral-health; rm ~/Library/LaunchAgents/com.github.ismayc.corral-health.plist
set -eu
REPO="${0:A:h:h}"
LABEL=com.github.ismayc.corral-health
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/.local/share/corral/health.log"

# As in install-watch.sh: a LaunchAgent starts with a bare PATH, so find node now and write its full path.
NODE="$(command -v node || true)"
for n in /opt/homebrew/bin/node /usr/local/bin/node; do [[ -z "$NODE" && -x "$n" ]] && NODE="$n"; done
[[ -z "$NODE" ]] && NODE="$(ls -d "$HOME"/.nvm/versions/node/*/bin/node 2>/dev/null | sort -V | tail -1)"
[[ -x "$NODE" ]] || { echo "install-health: node was not found" >&2; exit 1; }

xml() { print -r -- "${1//&/&amp;}" | sed 's/</\&lt;/g; s/>/\&gt;/g'; }

mkdir -p "${PLIST:h}" "${LOG:h}"
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>$(xml "$NODE")</string><string>$(xml "$REPO/scripts/corral-health.js")</string></array>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
  <key>StartInterval</key><integer>300</integer>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>$(xml "$LOG")</string>
  <key>StandardErrorPath</key><string>$(xml "$LOG")</string>
</dict>
</plist>
EOF

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Corral health check installed: $LABEL, every 5 minutes. Log: $LOG"
