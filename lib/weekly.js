// The weekly plan limit over time, for the /weekly page: for each week since Claude Code was first started on
// this Mac, the highest percent of the weekly limit seen and the number of prompts typed.
//
// The plan's week resets on Tuesday at 10:00 UTC (every reset time in the status line's history, July 28 to
// December 8, 2026, is that moment, give or take a second). A week here is named by the reset that ends it.
// Only weeks that have ended are shown, so the page changes once a week, at the Tuesday reset; the numbers
// are worked out again only then.
//
// Sources, each on this Mac only:
// - the limit: ~/.claude/cache/statusline-usage/quota-history.jsonl, which the status line helper writes about
//   once an hour while a session is open ({ t, weekly_all }). It starts July 22, 2026, so earlier weeks have
//   no percent.
// - prompts: ~/.claude/history.jsonl, one line per prompt typed ({ timestamp } in ms). It starts April 21, 2026.
// - the first start: firstStartTime in ~/.claude.json (December 5, 2025 on this Mac).
const fs = require('fs');

const WEEK = 7 * 86400000;
const STEPS = [80, 90, 99];

// The reset (ms) that ends the week holding time t: the next Tuesday 10:00 UTC after t.
function weekEnd(t) {
  const d = new Date(t);
  let end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 10) + ((9 - d.getUTCDay()) % 7) * 86400000;
  if (end <= t) end += WEEK;
  return end;
}

// Each line of a JSON-lines file as an object; a missing file or a bad line gives nothing.
function lines(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  const out = [];
  for (const l of text.split('\n')) {
    if (!l.trim()) continue;
    try { out.push(JSON.parse(l)); } catch {}
  }
  return out;
}

function firstStart(file) {
  try { return Date.parse(JSON.parse(fs.readFileSync(file, 'utf8')).firstStartTime) || null; } catch { return null; }
}

// { asOf, firstStart, limitFrom, promptsFrom, weeks: [{ end, peak, prompts }], counts: { of, 80, 90, 99 } }.
// weeks run oldest first and hold only weeks that have ended by now; peak is null for a week with no limit
// reading. counts.of is the number of ended weeks with a reading.
function build({ quotaFile, historyFile, configFile, now = Date.now() }) {
  const asOf = weekEnd(now) - WEEK;
  const peaks = new Map();
  let limitFrom = null;
  for (const r of lines(quotaFile)) {
    const t = Number(r.t) * 1000;
    if (!Number.isFinite(t) || typeof r.weekly_all !== 'number') continue;
    limitFrom = limitFrom == null ? t : Math.min(limitFrom, t);
    const end = weekEnd(t);
    peaks.set(end, Math.max(peaks.get(end) ?? 0, r.weekly_all));
  }
  const prompts = new Map();
  let promptsFrom = null;
  for (const r of lines(historyFile)) {
    const t = Number(r.timestamp);
    if (!Number.isFinite(t) || t <= 0) continue;
    promptsFrom = promptsFrom == null ? t : Math.min(promptsFrom, t);
    const end = weekEnd(t);
    prompts.set(end, (prompts.get(end) || 0) + 1);
  }
  const first = firstStart(configFile);
  const start = Math.min(...[first, limitFrom, promptsFrom].filter((t) => t != null), asOf);
  const weeks = [];
  for (let end = weekEnd(start); end <= asOf; end += WEEK) {
    weeks.push({ end, peak: peaks.get(end) ?? null, prompts: prompts.get(end) || 0 });
  }
  const read = weeks.filter((w) => w.peak != null);
  const counts = { of: read.length };
  for (const s of STEPS) counts[s] = read.filter((w) => w.peak >= s).length;
  return { asOf, firstStart: first, limitFrom, promptsFrom, weeks, counts };
}

// build(), kept until the next Tuesday reset.
function createWeekly(files) {
  let cached = null;
  return (now = Date.now()) => {
    if (!cached || cached.asOf !== weekEnd(now) - WEEK) cached = build({ ...files, now });
    return cached;
  };
}

module.exports = { WEEK, STEPS, weekEnd, build, createWeekly };
