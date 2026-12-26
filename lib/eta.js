// A window's projected end time, from what Claude said (Chester, December 25, 2026: a projected end time on
// long-running spaces such as nba-starters and critical-thinking, taken from Claude's own timeline). Chester's
// rules have Claude give a clock end time for any job over about a minute, and its words keep to a few forms,
// as read in the transcripts of December 12 to 16, 2026:
//   "should end at about 1:18 PM", "ends near 10:35", "finish by about 15:34", "end at about 9:03 AM Phoenix",
//   "**New end time:** about 15:35", "Estimated end: 4:30 PM", "the run should end about 3 minutes from now,
//   near 16:00".
// A clock time is read in the Mac's own zone as the first such moment after the message (a time with no am or
// pm and an hour of 12 or less takes whichever of its two readings comes first).

const SAID = /\b(?:end|ends|finish|finishes|done|ready)\b[^.\n]{0,40}?\b(?:at|near|by)\s+(?:about\s+|around\s+|roughly\s+)?(\d{1,2}):(\d{2})(?:\s*(am|pm)\b)?/gi;
const LABELED = /\bend(?:\s+time)?:\**\s*(?:about\s+|around\s+)?(\d{1,2}):(\d{2})(?:\s*(am|pm)\b)?/gi;
const MAX_ENTRIES = 60; // assistant entries looked through, newest first

// Minutes after midnight, in `tz`, of the moment `ms`.
function minutesOf(ms, tz) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(ms));
  return Number(parts.find((p) => p.type === 'hour').value) * 60 + Number(parts.find((p) => p.type === 'minute').value);
}
// The first moment after `at` whose clock in `tz` reads `minutes`.
function nextClock(minutes, at, tz) {
  const delta = (minutes - minutesOf(at, tz) + 1440) % 1440;
  return Math.floor(at / 60000) * 60000 + delta * 60000;
}

// The end time the words give, as a moment after `at` (when they were written), or null. The last statement
// in the text wins: a later line corrects an earlier one.
function statedEnd(text, at, tz) {
  let last = null;
  for (const re of [SAID, LABELED]) {
    re.lastIndex = 0;
    for (let m; (m = re.exec(text || ''));) if (!last || m.index >= last.index) last = m;
  }
  if (!last) return null;
  const [, hh, mm, half] = last;
  const h = Number(hh);
  const min = Number(mm);
  if (h > 23 || min > 59 || (half && (h < 1 || h > 12))) return null;
  if (half) return nextClock((h % 12 + (half.toLowerCase() === 'pm' ? 12 : 0)) * 60 + min, at, tz);
  const first = nextClock(h * 60 + min, at, tz);
  return h >= 1 && h <= 12 ? Math.min(first, nextClock(((h % 12) + 12) * 60 + min, at, tz)) : first;
}

// The newest end time Claude stated in a transcript, from its last lines (strings, oldest first):
// { at, said } (the end, and when it was said), or null.
function latestEnd(lines, tz) {
  let seen = 0;
  for (let i = lines.length - 1; i >= 0 && seen < MAX_ENTRIES; i--) {
    if (!lines[i].includes('"assistant"')) continue;
    let d;
    try { d = JSON.parse(lines[i]); } catch { continue; }
    if (d?.type !== 'assistant' || !Array.isArray(d.message?.content)) continue;
    seen++;
    const said = Date.parse(d.timestamp);
    if (!Number.isFinite(said)) continue;
    const text = d.message.content.filter((x) => x?.type === 'text').map((x) => x.text).join('\n');
    const at = statedEnd(text, said, tz);
    if (at !== null) return { at, said };
  }
  return null;
}

module.exports = { MAX_ENTRIES, statedEnd, latestEnd, nextClock };
