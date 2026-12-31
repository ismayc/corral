// Which herdr spaces are in use, for the /spaces page (Chester, December 30, 2026: "Which spaces have I not
// opened in a long time or ever?", and a page to keep track of them over time and close the ones he does not
// want). Each open space holds a pty for as long as it is open (174 spaces held 171 of the Mac's 511 that day),
// so closing unused ones also keeps the Mac away from the pty limit.
//
// "Used" means a prompt typed in the space's folder or a folder under it. Claude Code deletes transcripts after
// 30 days, so they cannot say what happened earlier; its prompt history (~/.claude/history.jsonl, one line per
// prompt typed: { timestamp, project }) keeps every prompt since April 21, 2026. A prompt in a folder that is
// itself another space's root (or under one) counts for that space, not for the parent. Prompts typed before
// the repos moved from ~/Desktop/repos to ~/repos count for the new place.
//
// The store (space-use.json) keeps what the page adds: spaces marked Keep (until a date, or for good), one row
// of counts a day, and the spaces closed from the page, each list with a limit.
const fs = require('fs');
const path = require('path');

const DAY = 86400000;
const TREND_MAX = 400; // a row a day: more than a year
const CLOSED_MAX = 200;
const KEEP_DAYS_MAX = 3650;
const LINK_ROOTS_MAX = 300; // projects whose links are kept (lib/spacelinks.js)

// The prompt history, read only from where the last read stopped: project folder -> { last, n }, and the
// first prompt's time. A file that got shorter was replaced, so it is read again from the start.
function createPromptIndex(file, home) {
  let at = 0;
  let first = null;
  let byProject = new Map();
  const moved = `${home}/Desktop/repos/`;
  return function read() {
    let size;
    try { size = fs.statSync(file).size; } catch { return { first, byProject }; }
    if (size < at) { at = 0; first = null; byProject = new Map(); }
    if (size > at) {
      const fd = fs.openSync(file, 'r');
      const buf = Buffer.alloc(size - at);
      fs.readSync(fd, buf, 0, buf.length, at);
      fs.closeSync(fd);
      const end = buf.lastIndexOf(0x0a) + 1; // a line still being written waits for the next read
      at += end;
      for (const line of buf.subarray(0, end).toString('utf8').split('\n')) {
        let d;
        try { d = JSON.parse(line); } catch { continue; }
        const t = Number(d?.timestamp);
        if (!t || typeof d.project !== 'string' || !d.project) continue;
        const p = d.project.startsWith(moved) ? `${home}/repos/${d.project.slice(moved.length)}` : d.project;
        const e = byProject.get(p) || { last: 0, n: 0 };
        e.last = Math.max(e.last, t);
        e.n++;
        byProject.set(p, e);
        if (first === null || t < first) first = t;
      }
    }
    return { first, byProject };
  };
}

const under = (p, root) => p === root || p.startsWith(`${root.replace(/\/+$/, '')}/`);

// The space (of `roots`) a project folder counts for: the one with the longest root that holds it.
function spaceFor(project, roots) {
  let best = null;
  for (const r of roots) if (under(project, r) && (!best || r.length > best.length)) best = r;
  return best;
}

// Which group a row goes in: kept (marked Keep and not run out), never (no prompt since the history starts),
// idle90 (none in 90 days), idle30 (none in 30 days), or active.
function bucketOf(row, now) {
  if (row.keep && (row.keep.until == null || row.keep.until > now)) return 'kept';
  if (!row.last) return 'never';
  const days = (now - row.last) / DAY;
  return days > 90 ? 'idle90' : days > 30 ? 'idle30' : 'active';
}

// One row per open space: its id, label, root, group (category), last prompt and count, Corral windows open in
// it now, Keep mark, whether its folder still exists, and its bucket. `windows` maps space id -> count.
function build({ spaces, prompts, keep = {}, groups = {}, windows = new Map(), now = Date.now(), exists = (p) => fs.existsSync(p) }) {
  const roots = spaces.map((s) => s.root).filter(Boolean);
  const use = new Map();
  for (const [p, e] of prompts.byProject) {
    const r = spaceFor(p, roots);
    if (!r) continue;
    const u = use.get(r) || { last: 0, n: 0 };
    u.last = Math.max(u.last, e.last);
    u.n += e.n;
    use.set(r, u);
  }
  return spaces.map((s) => {
    const u = (s.root && use.get(s.root)) || { last: 0, n: 0 };
    const row = {
      id: s.id, label: s.label || (s.root ? path.basename(s.root) : s.id), root: s.root || null,
      group: (s.root && groups[s.root]) || null, last: u.last || null, prompts: u.n,
      windows: windows.get(s.id) || 0, keep: (s.root && keep[s.root]) || null, missing: Boolean(s.root) && !exists(s.root),
    };
    row.bucket = bucketOf(row, now);
    return row;
  });
}

// The counts kept once a day for the "Over time" table.
function counts(rows) {
  const c = { open: rows.length, never: 0, idle90: 0, idle30: 0, active: 0, kept: 0 };
  for (const r of rows) c[r.bucket]++;
  return c;
}

// A date on the Mac's clock as 2026-12-30.
function dayKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// The page's own file: { keep: { root: { until, at } }, trend: [{ date, ...counts }], closed: [{ root, label, at }],
// links: { root: { at, items } } } (each space's links and files, kept after Claude Code deletes the transcripts).
function createStore(file) {
  const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  const blank = () => ({ keep: {}, trend: [], closed: [], links: {} });
  let data;
  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    data = { keep: obj(d.keep), trend: Array.isArray(d.trend) ? d.trend : [], closed: Array.isArray(d.closed) ? d.closed : [], links: obj(d.links) };
  } catch { data = blank(); }
  const save = () => {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, `${JSON.stringify(data, null, 1)}\n`, { mode: 0o600 });
  };
  return {
    get data() { return data; },
    // Keep a root for `days` days, or for good with null; 0 stops keeping it. Answers an error or null.
    keep(root, days, now = Date.now()) {
      if (typeof root !== 'string' || !root.startsWith('/')) return 'root must be a folder path';
      if (days === 0) { delete data.keep[root]; save(); return null; }
      if (days !== null && !(Number.isInteger(days) && days > 0 && days <= KEEP_DAYS_MAX)) return `days must be null, 0, or a whole number up to ${KEEP_DAYS_MAX}`;
      data.keep[root] = { until: days === null ? null : now + days * DAY, at: now };
      save();
      return null;
    },
    // Today's counts; a later call the same day replaces them. Saves only when they changed.
    record(c, now = Date.now()) {
      const date = dayKey(now);
      const last = data.trend[data.trend.length - 1];
      const row = { date, ...c };
      if (last && last.date === date) {
        if (JSON.stringify(last) === JSON.stringify(row)) return;
        data.trend[data.trend.length - 1] = row;
      } else data.trend.push(row);
      data.trend = data.trend.slice(-TREND_MAX);
      save();
    },
    closed(root, label, now = Date.now()) {
      data.closed = [{ root, label, at: now }, ...data.closed.filter((c) => c.root !== root)].slice(0, CLOSED_MAX);
      save();
    },
    // A space's links and files as last found; the projects looked at longest ago go past LINK_ROOTS_MAX.
    links(root, items, now = Date.now()) {
      data.links[root] = { at: now, items };
      const roots = Object.keys(data.links);
      if (roots.length > LINK_ROOTS_MAX) {
        for (const r of roots.sort((a, b) => data.links[a].at - data.links[b].at).slice(0, roots.length - LINK_ROOTS_MAX)) delete data.links[r];
      }
      save();
    },
    reopened(root) {
      const before = data.closed.length;
      data.closed = data.closed.filter((c) => c.root !== root);
      if (data.closed.length !== before) save();
    },
  };
}

module.exports = { DAY, TREND_MAX, CLOSED_MAX, KEEP_DAYS_MAX, LINK_ROOTS_MAX, createPromptIndex, spaceFor, bucketOf, build, counts, dayKey, createStore };
