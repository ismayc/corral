#!/bin/zsh
# Weekly Remote Control scan, for the Mac mini (com.chester.rc-scan.plist, Mondays
# 07:15, after the 06:30 jobs). Fetches the pages in sources.txt (the Remote Control
# docs, the Claude Code changelog, and the Claude apps changelog), diffs each against
# last week's copy, and has headless Claude compare the changes with
# docs/remote-control-parity.md and email Chester what is new and which Corral gaps it
# opens or closes. Every week sends an email, a one-line one when nothing relevant
# changed, so a missing email means the job failed. Report only: no repo edits.
#
# The mini has no Corral clone of its own for work; this job keeps one at
# ~/repos/corral (public, cloned over https) and pulls it each run. Created
# December 6, 2026, on the pattern of ~/bin/feature-digest/run-feature-digest.sh.

set -uo pipefail

REPO="$HOME/repos/corral"
DIR="$REPO/scripts/rc-scan"
STATE="$HOME/.local/share/rc-scan"       # last week's copy of each page
LOGDIR="$HOME/Library/Logs/rc-scan"
STAMP="$(date +%Y-%m-%d)"
RUNLOG="$LOGDIR/run-$STAMP.log"
WORK="$LOGDIR/work-$STAMP"
CLAUDE="$HOME/.local/bin/claude"
TIMEOUT_SECS=1200
RECIPIENT="$(/usr/bin/git config --global user.email)"

mkdir -p "$LOGDIR" "$STATE" "$WORK/changes" "$WORK/new"

log() { print -r -- "$(date '+%Y-%m-%d %H:%M:%S') $*" >> "$RUNLOG"; }
die() { log "ERROR $1"; exit 1; }

log "=== rc-scan run $STAMP ==="
[[ -x "$CLAUDE" ]] || die "no claude at $CLAUDE"
[[ -n "$RECIPIENT" ]] || die "no git user.email to send to"
/usr/bin/git -C "$REPO" pull --ff-only -q >> "$RUNLOG" 2>&1 || log "git pull failed; using the copy on disk"
cp "$DIR/sources.txt" "$WORK/"

# Fetch each page once, 3 s apart, and diff its text against the copy from the last
# week whose email went out (saved at the end, so a failed week is diffed again).
: > "$WORK/errors.txt"; : > "$WORK/baseline.txt"
while read -r name kind url; do
  [[ -z "$name" || "$name" == \#* ]] && continue
  raw="$WORK/new/$name.raw"
  code="$(/usr/bin/curl -sSL --max-time 60 -A 'corral-rc-scan/1.0' -o "$raw" -w '%{http_code}' "$url" 2>>"$RUNLOG")"
  if [[ "$code" != 200 ]] || ! /usr/bin/python3 "$DIR/extract.py" "$kind" "$raw" "$WORK/new/$name.txt"; then
    print -r -- "$name $url: HTTP $code" >> "$WORK/errors.txt"; log "fetch failed: $name HTTP $code"
  elif [[ -f "$STATE/$name.txt" ]]; then
    /usr/bin/diff -u "$STATE/$name.txt" "$WORK/new/$name.txt" > "$WORK/changes/$name.diff" && rm -f "$WORK/changes/$name.diff"
  else
    print -r -- "$name" >> "$WORK/baseline.txt"
  fi
  sleep 3
done < "$DIR/sources.txt"
[[ -s "$WORK/errors.txt" ]] || rm -f "$WORK/errors.txt"
[[ -s "$WORK/baseline.txt" ]] || rm -f "$WORK/baseline.txt"
log "changed: $(ls "$WORK/changes" | tr '\n' ' ')"

# Setup-token fallback when the stored login has ended (as feature-digest does).
[[ -f "$HOME/.claude/scripts/claude-job-auth.sh" ]] && source "$HOME/.claude/scripts/claude-job-auth.sh" >> "$RUNLOG" 2>&1

# --tools with --permission-mode dontAsk is what limits the tools; --allowedTools
# alone does not under defaultMode auto (claude-goodies findings, claude-p-tool-access).
PROMPT="$(cat "$DIR/prompt.md")
---
Runtime for THIS run:
- Working directory (inputs, and where to write email.html): $WORK
- Corral repository: $REPO
- Email recipient: $RECIPIENT, subject: [Remote Control scan] week of $(date '+%B %-d, %Y')"

cd "$WORK" || die "cannot cd to $WORK"
OUTPUT="$(/usr/bin/perl -e 'alarm shift; exec @ARGV' "$TIMEOUT_SECS" \
            "$CLAUDE" -p "$PROMPT" --model sonnet \
            --add-dir "$REPO" \
            --tools "Read,Grep,Glob,Write,ToolSearch" --permission-mode dontAsk \
            --allowedTools "Read,Grep,Glob,Write,ToolSearch,mcp__claude_ai_Gmail__send_message" \
            2>>"$RUNLOG" < /dev/null)"
RC=$?
print -r -- "$OUTPUT" >> "$RUNLOG"
[[ $RC -eq 142 ]] && die "claude timed out after ${TIMEOUT_SECS}s"
[[ $RC -ne 0 ]] && die "claude rc=$RC"
STATUS="$(print -r -- "$OUTPUT" | /usr/bin/grep -m1 '^STATUS:' | /usr/bin/awk '{print $2}')"
log "STATUS=$STATUS"
[[ "$STATUS" == OK ]] || die "no email sent (STATUS=${STATUS:-none}); email.html is in $WORK"
cp "$WORK"/new/*.txt "$STATE/" 2>/dev/null
log "done"
