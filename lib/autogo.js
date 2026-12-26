// /clear after /pause, and "go" after that /clear. Chester's flow is /pause, /clear, then any message: the SessionStart hook
// ~/.claude/hooks/pause-resume-on-clear.py loads the fresh pause note into the new conversation, and the
// model starts the resume with the first message. A hook cannot send that message itself (tested on Claude
// Code 2.1.349), so the hook writes a marker naming the conversation it loaded the note into
// (~/.claude/state/pause-resume-injected.json: { session_id, cwd, at }), and Corral types "go" into the
// window that runs that conversation, once Claude is idle with nothing typed. Only Corral windows get this;
// Park (/clear from Clean up) writes no pause note, so a parked window stays parked.
const fs = require('fs');

const PROMPT = 'go';
const MAX_AGE_MS = 2 * 60000; // a marker older than this is from a /clear that no window picked up

function createAutoGo(file, now = Date.now) {
  let cache = { mtimeMs: -1, marker: null };
  const done = new Set();
  // The marker, read again only when the file changes, since this runs every few seconds.
  function marker() {
    let mtimeMs;
    try { ({ mtimeMs } = fs.statSync(file)); } catch { return null; }
    if (mtimeMs !== cache.mtimeMs) {
      let m = null;
      try { m = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
      cache = { mtimeMs, marker: m && typeof m.session_id === 'string' && Number.isFinite(m.at) ? m : null };
    }
    return cache.marker;
  }
  return {
    // The prompt to type into a window whose Claude is `claude` ({ sessionId, status, waitingFor }), or null.
    due(claude) {
      const m = marker();
      if (!m || !claude || claude.sessionId !== m.session_id || done.has(m.session_id)) return null;
      if (now() - m.at > MAX_AGE_MS) return null;
      if (claude.status !== 'idle' || claude.waitingFor) return null;
      return PROMPT;
    },
    sent(sessionId) { done.add(sessionId); },
  };
}

// The step before: a typed /pause, then /clear by itself. Once the turn that ran /pause has ended (Claude idle
// since the /pause was sent, nothing on screen to answer) and that turn wrote the folder's pause note, Corral
// types /clear; the hook then loads the note and createAutoGo types "go". So /pause alone sets the work aside
// and resumes it in a clean conversation (Chester's choice, December 25, 2026). A /pause whose turn wrote no
// note (it failed, or was stopped) leaves the window alone.
const PAUSE = /^\/pause(\s|$)/;
const NOTE_FRESH_MS = 10 * 60000;

// notePath(cwd): the pause note file for a folder, as ~/.claude/scripts/pause-path.sh names it, or null.
function createAutoClear(notePath, now = Date.now) {
  const paths = new Map(); // folder -> note file, asked once per folder
  const done = new Set();
  const keyOf = (claude, sent) => `${claude.sessionId}:${sent.at}`;
  return {
    // "/clear" for a window whose Claude is `claude` ({ sessionId, status, waitingFor, since }), in folder `cwd`,
    // whose last typed prompt is `sent` ({ text, at }), or null.
    due(claude, sent, cwd) {
      if (!claude || claude.status !== 'idle' || claude.waitingFor || !sent || !PAUSE.test(sent.text) || !Number.isFinite(sent.at)) return null;
      if (done.has(keyOf(claude, sent)) || !(claude.since >= sent.at)) return null;
      if (!paths.has(cwd)) paths.set(cwd, notePath(cwd));
      let mtimeMs;
      try { ({ mtimeMs } = fs.statSync(paths.get(cwd))); } catch { return null; }
      if (mtimeMs < sent.at || now() - mtimeMs > NOTE_FRESH_MS) return null;
      return '/clear';
    },
    sent(claude, sent) { done.add(keyOf(claude, sent)); },
  };
}

module.exports = { createAutoGo, createAutoClear, PROMPT, MAX_AGE_MS, NOTE_FRESH_MS };
