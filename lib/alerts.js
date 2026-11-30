// Early warnings, sent through the same Web Push and ntfy paths as a finished turn: a window whose
// conversation is near Claude Code's auto-compact, and a plan usage limit that is nearly used up.
//
// Context: Claude Code auto-compacted 110 of this Mac's conversations between October 28 and November 28, 2026,
// and every one of them at 200,876 tokens or more (median about 270,000), on models with a 1M-token window.
// So the percent of the window that Corral shows reads only 20% to 30% when a compact starts, and a percent
// threshold would warn too late or never. The warning is a token count instead: CONTEXT_TOKENS, 80% of the
// lowest point seen. It is sent once per conversation, and again only after the context falls below the
// line (a compact or /clear) and rises past it again.
//
// Limits: each limit (5-hour, weekly, weekly Fable) warns once per reset window when it reaches LIMIT_PCT. A
// limit marked unreliable (a scoped limit with no reset time) never warns.
//
// The first look only records what is already there, as the turn and permission pushes do, so a restart
// does not repeat old warnings.
const CONTEXT_TOKENS = 160000;
const LIMIT_PCT = 80;
const LIMIT_NAMES = { five: '5-hour limit', week: 'Weekly limit', fable: 'Weekly Fable limit' };

const kTokens = (n) => `${Math.round(n / 1000)}k`;
// A reset time as the Mac's clock shows it: 3:40 PM, or Mon 9:00 AM when it is not today.
function resetText(at, now = Date.now()) {
  const d = new Date(at);
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return new Date(now).toDateString() === d.toDateString() ? `resets at ${time}` : `resets ${d.toLocaleDateString('en-US', { weekday: 'short' })} ${time}`;
}

function createAlerts({ contextTokens = CONTEXT_TOKENS, limitPct = LIMIT_PCT } = {}) {
  const over = new Map(); // window id -> conversation id that is past the line and was told (or recorded)
  const told = new Map(); // limit key -> resetsAt it was told for (or recorded)
  let primed = false;

  // rows: [{ id, label, sessionId, used }] for each live Claude window. Returns the events to send.
  function context(rows) {
    const events = [];
    for (const r of rows) {
      if (!r.sessionId || typeof r.used !== 'number') continue;
      if (r.used < contextTokens) { over.delete(r.id); continue; }
      if (over.get(r.id) === r.sessionId) continue;
      over.set(r.id, r.sessionId);
      if (!primed) continue;
      events.push({
        kind: 'context', brief: `Context is at ${kTokens(r.used)} tokens.`,
        title: `${r.label}: context at ${kTokens(r.used)} tokens`,
        body: `Claude Code auto-compacts at about 200k tokens. This conversation is at ${kTokens(r.used)}.`,
        tag: `${r.id}-context`, url: `/m?w=${r.id}`,
      });
    }
    for (const id of over.keys()) if (!rows.some((r) => r.id === id)) over.delete(id);
    return events;
  }

  // snapshot: what lib/limits.js read ({ items: [{ key, pct, resetsAt, unreliable }] }), or null.
  function limits(snapshot, now = Date.now()) {
    const events = [];
    for (const it of snapshot?.items || []) {
      if (it.unreliable || it.pct < limitPct) { told.delete(it.key); continue; }
      if (told.has(it.key) && told.get(it.key) === it.resetsAt) continue;
      told.set(it.key, it.resetsAt);
      if (!primed) continue;
      const name = LIMIT_NAMES[it.key] || it.key;
      events.push({
        kind: 'limit', brief: `${name} is at ${it.pct}%.`,
        title: `${name} at ${it.pct}%`, body: it.resetsAt ? `The ${name.toLowerCase()} ${resetText(it.resetsAt, now)}.` : 'No reset time was given.',
        tag: `limit-${it.key}`, url: '/m',
      });
    }
    return events;
  }

  return {
    context, limits,
    prime() { primed = true; },
    reset() { over.clear(); told.clear(); primed = false; },
    get primed() { return primed; },
  };
}

module.exports = { CONTEXT_TOKENS, LIMIT_PCT, LIMIT_NAMES, kTokens, resetText, createAlerts };
