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
// Claude Code 2.1.334 then "Changed auto-compact's per-model auto setting to near 400K on most current 1M
// models" (rolling out). On this Mac the four auto-compacts from December 2, 2026 20:38 to December 3, 2026
// 06:29 came at 319k to 369k tokens, but one on 2.1.334 on December 1 still came at 210k. So the line is
// learned: 80% of the lowest of the newest RECENT auto-compacts (lib/transcripts.js reads them), and
// CONTEXT_TOKENS until RECENT have been seen.
//
// Limits: each limit (5-hour, weekly, weekly Fable) warns once per step of LIMIT_STEPS in each reset window,
// at most 5 times a window (Chester's choice, December 6, 2026, after 80% warned too often). A jump past
// several steps sends one warning, for the highest. A limit marked unreliable (a scoped limit with no reset
// time) never warns. The API gives the same reset with a new fraction of a second on each fetch
// (2026-12-08T10:00:00.013933, then .468374, ...), which sent "Weekly limit at 80%" six times on December 6,
// 2026; so reset times less than SAME_RESET apart are one window. A percent that dips back under a step (79.6%
// rounds to 80%, then 79%) keeps the steps already told until the window changes.
//
// The first look only records what is already there, as the turn and permission pushes do, so a restart
// does not repeat old warnings.
const CONTEXT_TOKENS = 160000;
const RECENT = 4;
const LINE_SHARE = 0.8;
const LIMIT_STEPS = [90, 93, 96, 98, 99];
const LIMIT_NAMES = { five: '5-hour limit', week: 'Weekly limit', fable: 'Weekly Fable limit' };
const SAME_RESET = 60 * 60 * 1000;
const sameWindow = (a, b) => (a == null || b == null ? a === b : Math.abs(a - b) < SAME_RESET);

const kTokens = (n) => `${Math.round(n / 1000)}k`;

// The warning line from the context sizes of the newest auto-compacts (newest first): { tokens, lowest }, where
// lowest is the lowest compact point seen, or null when too few were seen to learn from.
function contextLine(seen = []) {
  if (seen.length < RECENT) return { tokens: CONTEXT_TOKENS, lowest: null };
  const lowest = Math.min(...seen.slice(0, RECENT));
  return { tokens: Math.round(lowest * LINE_SHARE), lowest };
}
// A reset time as the Mac's clock shows it: 3:40 PM, or Mon 9:00 AM when it is not today.
function resetText(at, now = Date.now()) {
  const d = new Date(at);
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return new Date(now).toDateString() === d.toDateString() ? `resets at ${time}` : `resets ${d.toLocaleDateString('en-US', { weekday: 'short' })} ${time}`;
}

function createAlerts({ steps = LIMIT_STEPS } = {}) {
  const over = new Map(); // window id -> conversation id that is past the line and was told (or recorded)
  const told = new Map(); // limit key -> { resetsAt, step } of the window and the highest step told (or recorded)
  let primed = false;

  // rows: [{ id, label, sessionId, used }] for each live Claude window; line: what contextLine() gave. Returns
  // the events to send.
  function context(rows, line = contextLine()) {
    const events = [];
    for (const r of rows) {
      if (!r.sessionId || typeof r.used !== 'number') continue;
      if (r.used < line.tokens) { over.delete(r.id); continue; }
      if (over.get(r.id) === r.sessionId) continue;
      over.set(r.id, r.sessionId);
      if (!primed) continue;
      events.push({
        kind: 'context', brief: `Context is at ${kTokens(r.used)} tokens.`,
        title: `${r.label}: context at ${kTokens(r.used)} tokens`,
        body: `${line.lowest ? `The last ${RECENT} auto-compacts on this Mac came at ${kTokens(line.lowest)} tokens or more.` : 'Claude Code auto-compacts at about 200k tokens.'} This conversation is at ${kTokens(r.used)}.`,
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
      const prev = told.get(it.key);
      const known = prev && sameWindow(prev.resetsAt, it.resetsAt);
      const step = steps.filter((s) => it.pct >= s).pop();
      if (it.unreliable || step == null) { if (!known) told.delete(it.key); continue; }
      if (known && prev.step >= step) continue;
      told.set(it.key, { resetsAt: known ? prev.resetsAt : it.resetsAt, step });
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

module.exports = { CONTEXT_TOKENS, RECENT, LINE_SHARE, contextLine, LIMIT_STEPS, LIMIT_NAMES, kTokens, resetText, createAlerts };
