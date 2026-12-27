#!/bin/zsh
# Weekly Remote Control scan, for the Mac mini (com.chester.rc-scan.plist, Mondays
# 07:15, after the 06:30 jobs). Fetches the pages in sources.txt (the Remote Control
# docs, the Claude Code changelog, and the Claude apps changelog), diffs each against
# last week's copy, and has headless Claude compare the changes with
# docs/remote-control-parity.md and email Chester what is new and which Corral gaps it
# opens or closes. Every week sends an email, a one-line one when nothing relevant
# changed, so a missing email means the job failed. Report only: no repo edits.
#
# A failed page is never reported on an early try. launchd runs this hourly from
# 07:15 to 12:15; when a page fails before the last try, fetchcheck.py logs the
# cause, and the run sends nothing, saves no page copies, and exits 0. The 12:15
# try sends the report with the failed pages and their causes, or a short alert
# when every page failed. sent-<date>.ok stops a second send that day.
#
# Test overrides: RC_CURL (the curl to run), RC_HOUR (the current hour), and
# RC_PAUSE (seconds between fetches).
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
CURL="${RC_CURL:-/usr/bin/curl}"
SENT="$STATE/sent-$STAMP.ok"
LAST_HOUR=12
HOUR="${RC_HOUR:-$(date +%H)}"
FINAL=0
(( 10#$HOUR >= LAST_HOUR )) && FINAL=1

mkdir -p "$LOGDIR" "$STATE"

log() { print -r -- "$(date '+%Y-%m-%d %H:%M:%S') $*" >> "$RUNLOG"; }
die() { log "ERROR $1"; exit 1; }

[[ -f "$SENT" ]] && { log "already sent for $STAMP, nothing to do"; exit 0; }
# An earlier try today leaves its files here; none of them belong to this one.
rm -rf "$WORK/changes" "$WORK/new" "$WORK/email.html"
mkdir -p "$WORK/changes" "$WORK/new"

log "=== rc-scan run $STAMP ==="
[[ -x "$CLAUDE" ]] || die "no claude at $CLAUDE"
[[ -n "$RECIPIENT" ]] || die "no git user.email to send to"
# Pull, then restart if the pull changed this repo: zsh reads a script as it
# runs, so a file changed mid-run would mix old and new lines.
if [[ -z "${RC_PULLED:-}" ]]; then
  old_head=$(/usr/bin/git -C "$REPO" rev-parse HEAD 2>/dev/null)
  /usr/bin/git -C "$REPO" pull --ff-only -q >> "$RUNLOG" 2>&1 || log "git pull failed; using the copy on disk"
  if [[ "$(/usr/bin/git -C "$REPO" rev-parse HEAD 2>/dev/null)" != "$old_head" ]]; then
    log "pulled a new version; restarting run.sh"
    RC_PULLED=1 exec /bin/zsh "$DIR/run.sh" "$@"
  fi
fi
cp "$DIR/sources.txt" "$WORK/"

# Fetch each page once, 3 s apart, and diff its text against the copy from the last
# week whose email went out (saved at the end, so a failed week is diffed again).
: > "$WORK/failures.tsv"; : > "$WORK/baseline.txt"
total=0
while read -r name kind url; do
  [[ -z "$name" || "$name" == \#* ]] && continue
  (( total += 1 ))
  raw="$WORK/new/$name.raw"
  code="$("$CURL" -sSL --max-time 60 -A 'corral-rc-scan/1.0' -o "$raw" -w '%{http_code}' "$url" 2>>"$RUNLOG")"
  rc=$?
  if (( rc != 0 )) || [[ "$code" != 200 ]] || ! /usr/bin/python3 "$DIR/extract.py" "$kind" "$raw" "$WORK/new/$name.txt"; then
    # Remove the empty text of a failed page, so it never replaces a saved copy.
    rm -f "$WORK/new/$name.txt"
    print -r -- "$name"$'\t'"$url"$'\t'"$rc"$'\t'"$code" >> "$WORK/failures.tsv"
    log "fetch failed: $name curl=$rc HTTP $code"
  elif [[ -f "$STATE/$name.txt" ]]; then
    /usr/bin/diff -u "$STATE/$name.txt" "$WORK/new/$name.txt" > "$WORK/changes/$name.diff" && rm -f "$WORK/changes/$name.diff"
  else
    print -r -- "$name" >> "$WORK/baseline.txt"
  fi
  sleep "${RC_PAUSE:-3}"
done < "$DIR/sources.txt"
[[ -s "$WORK/baseline.txt" ]] || rm -f "$WORK/baseline.txt"

# Exit 3 from fetchcheck.py means retry, and 4 means every page failed.
/usr/bin/python3 "$DIR/fetchcheck.py" "$WORK" "$FINAL" "$total" >> "$RUNLOG" 2>&1
VERDICT=$?
if (( VERDICT == 3 )); then
  log "a page failed (cause above), no email and no page copies saved; next try in an hour"
  exit 0
elif (( VERDICT != 0 && VERDICT != 4 )); then
  die "fetchcheck.py rc=$VERDICT"
fi
log "changed: $(ls "$WORK/changes" | tr '\n' ' ')"

# Setup-token fallback when the stored login has ended (as feature-digest does).
[[ -f "$HOME/.claude/scripts/claude-job-auth.sh" ]] && source "$HOME/.claude/scripts/claude-job-auth.sh" >> "$RUNLOG" 2>&1

# --tools with --permission-mode dontAsk is what limits the tools; --allowedTools
# alone does not under defaultMode auto (claude-goodies findings, claude-p-tool-access).
SUBJECT="[Remote Control scan] week of $(date '+%B %-d, %Y')"
PROMPT="$(cat "$DIR/prompt.md")
---
Runtime for THIS run:
- Working directory (inputs, and where to write email.html): $WORK
- Corral repository: $REPO
- Email recipient: $RECIPIENT, subject: $SUBJECT"
if (( VERDICT == 4 )); then
  PROMPT="Send one email, exactly once, with the Gmail send tool (find it with ToolSearch, \"gmail send\").
Read $WORK/email.html and send its exact content in the htmlBody field, with body left out.
- to: $RECIPIENT
- subject: $SUBJECT: no scan this week
Send it, do not draft it, and change no files.
Finish with one line on its own: STATUS: OK when sent, or STATUS: NOSEND when the send failed."
fi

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
: > "$SENT"
# Only pages that were read have a .txt here; (N) allows for none.
fetched=("$WORK"/new/*.txt(N))
(( $#fetched )) && cp $fetched "$STATE/"
log "done"
