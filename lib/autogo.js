// "go" after /pause and /clear. Chester's flow is /pause, /clear, then any message: the SessionStart hook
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

module.exports = { createAutoGo, PROMPT, MAX_AGE_MS };
