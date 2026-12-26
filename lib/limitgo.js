// Typing "continue" into a window that a plan limit stopped, once the limit resets (Chester, December 25,
// 2026: "continue after limit"). Claude Code ends such a turn with an assistant entry in the transcript that
// has "isApiErrorMessage": true, "error": "rate_limit", and words that name the reset, as seen on November 26
// and 28, 2026: "You've hit your monthly spend limit · your 5-hour limit resets 2pm (America/Phoenix)".
// server.js runLimitGo types the word once per stop, MARGIN after the reset, while the window is idle with
// nothing typed in its input box.

const MARGIN = 3 * 60 * 1000; // Claude Code 2.1.358 has a built-in "limit-auto-resume" (behind an experiment, not seen here): let it go first
const MAX_AGE = 24 * 3600 * 1000; // a stop older than this is left alone: its work is likely set aside
const WORD = 'continue';
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

// The plan-limit stop at the end of a transcript, from its last lines (strings, oldest first): { at, text }
// when the last entry you or Claude wrote is that error, else null. Entries that are neither (titles,
// summaries, system lines) are passed over, and so are lines that are not JSON.
function limitStop(lines) {
  for (let i = lines.length - 1; i >= 0; i--) {
    let d;
    try { d = JSON.parse(lines[i]); } catch { continue; }
    if (d?.type === 'user') return null;
    if (d?.type !== 'assistant') continue;
    if (d.isApiErrorMessage !== true || d.error !== 'rate_limit') return null;
    const at = Date.parse(d.timestamp);
    const content = Array.isArray(d.message?.content) ? d.message.content : [];
    const text = content.map((x) => (x && typeof x.text === 'string' ? x.text : '')).join(' ');
    return Number.isFinite(at) ? { at, text } : null;
  }
  return null;
}

// Which limit the words name: 'week' for a weekly one, else 'five'.
const limitKind = (text) => (/week/i.test(text) ? 'week' : 'five');

// The local time of day (minutes after midnight) and weekday (0 is Sunday) of `ms` in `tz`.
function localParts(ms, tz) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', hour: '2-digit', minute: '2-digit', weekday: 'short' }).formatToParts(new Date(ms));
  const get = (type) => parts.find((p) => p.type === type).value;
  return { minutes: Number(get('hour')) * 60 + Number(get('minute')), day: DAYS.indexOf(get('weekday').toLowerCase()) };
}

// When the limit resets, from words such as "resets 2pm (America/Phoenix)", "resets 10:20am", or "resets Tue
// 3am": the first such moment after `at`, in the zone the words name, else `tz`. null when the words name no
// time or an unknown zone.
function resetTime(text, at, tz) {
  const m = /resets\s+(?:(sun|mon|tue|wed|thu|fri|sat)\w*\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)(?:\s*\(([^)]+)\))?/i.exec(text || '');
  if (!m) return null;
  const zone = m[5] || tz;
  try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); } catch { return null; }
  const hour = Number(m[2]) % 12 + (m[4].toLowerCase() === 'pm' ? 12 : 0);
  const target = hour * 60 + Number(m[3] || 0);
  const want = m[1] ? DAYS.indexOf(m[1].toLowerCase()) : null;
  // Step a day at a time from `at`, then correct by the zone's own clock (which also covers a change of
  // daylight saving time in between).
  const now = localParts(at, zone);
  let delta = (target - now.minutes + 1440) % 1440 || 1440;
  if (want !== null) delta += ((want - now.day + 7) % 7 - (now.minutes + delta >= 1440 ? 1 : 0) + 7) % 7 * 1440;
  let t = Math.floor(at / 60000) * 60000 + delta * 60000;
  const off = target - localParts(t, zone).minutes;
  if (off) t += (((off + 720) % 1440 + 1440) % 1440 - 720) * 60000;
  return t;
}

// The moment to type the word for a stop, or null: its own words first, else the reset time that the limits
// strip (lib/limits.js) has for the limit the words name, if that comes after the stop.
function dueAt(stop, tz, limits) {
  const own = resetTime(stop.text, stop.at, tz);
  if (own) return own + MARGIN;
  const item = limits?.items?.find((x) => x.key === limitKind(stop.text));
  return item?.resetsAt && item.resetsAt > stop.at ? item.resetsAt + MARGIN : null;
}

// Remembers the stops it typed the word for (or gave up on), by conversation and time, so each gets it once.
function createLimitGo() {
  const done = new Set();
  return {
    // Whether to type the word now for this stop.
    due(sessionId, stop, now, tz, limits) {
      if (!stop || done.has(`${sessionId}:${stop.at}`)) return false;
      if (now - stop.at > MAX_AGE) { done.add(`${sessionId}:${stop.at}`); return false; }
      const at = dueAt(stop, tz, limits);
      return at !== null && now >= at;
    },
    sent(sessionId, stop) { done.add(`${sessionId}:${stop.at}`); },
  };
}

module.exports = { MARGIN, MAX_AGE, WORD, limitStop, limitKind, resetTime, dueAt, createLimitGo };
