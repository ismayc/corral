// The weekly limit over time (lib/weekly.js) and the /weekly page's API.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const weekly = require('../../lib/weekly');
const { setup } = require('../helpers/claude');
const { listen } = require('../helpers/server');

const H = 3600000;
const reset = (s) => Date.parse(`${s}T10:00:00Z`);
// Real reset times: every Tuesday 10:00 UTC.
test('weekEnd gives the next Tuesday 10:00 UTC, and a time at the reset starts the next week', () => {
  assert.equal(weekly.weekEnd(Date.parse('2026-12-06T16:00:00Z')), reset('2026-12-08')); // Sunday
  assert.equal(weekly.weekEnd(Date.parse('2026-12-08T09:59:59Z')), reset('2026-12-08')); // Tuesday before
  assert.equal(weekly.weekEnd(reset('2026-12-08')), reset('2026-12-15')); // at the reset
  assert.equal(weekly.weekEnd(Date.parse('2026-12-09T00:00:00Z')), reset('2026-12-15')); // Wednesday
  assert.equal(weekly.weekEnd(Date.parse('2026-12-07T23:00:00Z')), reset('2026-12-08')); // Monday
});

function files(quota, history, config) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corral-weekly-'));
  const f = { quotaFile: path.join(dir, 'q.jsonl'), historyFile: path.join(dir, 'h.jsonl'), configFile: path.join(dir, 'c.json') };
  if (quota != null) fs.writeFileSync(f.quotaFile, quota);
  if (history != null) fs.writeFileSync(f.historyFile, history);
  if (config != null) fs.writeFileSync(f.configFile, config);
  return f;
}
const jl = (rows) => `${rows.map((r) => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n')}\n\n`;

test('build gives each ended week from the first start, its peak, its prompts, and the counts past 80, 90, and 99', () => {
  const now = Date.parse('2026-12-06T16:00:00Z'); // the week ending December 8 has not ended
  const q = jl([
    { t: (reset('2026-11-24') - 30 * H) / 1000, weekly_all: 85 },
    { t: (reset('2026-11-24') - 20 * H) / 1000, weekly_all: 91 },
    { t: (reset('2026-11-24') - 10 * H) / 1000, weekly_all: 40 },
    { t: (reset('2026-12-01') - 5 * H) / 1000, weekly_all: 99 },
    { t: (reset('2026-12-08') - 50 * H) / 1000, weekly_all: 80 }, // the current week: not shown
    { t: (reset('2026-11-17') - 5 * H) / 1000, err: 'timeout' }, // no reading
    { t: 'x', weekly_all: 5 },
    '{bad',
  ]);
  const h = jl([{ timestamp: reset('2026-11-10') - H }, { timestamp: reset('2026-11-24') - H }, { timestamp: reset('2026-11-24') - 2 * H }, { timestamp: 0 }, {}]);
  const r = weekly.build({ ...files(q, h, JSON.stringify({ firstStartTime: '2026-11-04T12:00:00Z' })), now });
  assert.equal(r.asOf, reset('2026-12-01'));
  assert.equal(r.firstStart, Date.parse('2026-11-04T12:00:00Z'));
  assert.equal(r.limitFrom, reset('2026-11-24') - 30 * H);
  assert.equal(r.promptsFrom, reset('2026-11-10') - H);
  assert.deepEqual(r.weeks, [
    { end: reset('2026-11-10'), peak: null, prompts: 1 },
    { end: reset('2026-11-17'), peak: null, prompts: 0 },
    { end: reset('2026-11-24'), peak: 91, prompts: 2 },
    { end: reset('2026-12-01'), peak: 99, prompts: 0 },
  ]);
  assert.deepEqual(r.counts, { of: 2, 80: 2, 90: 2, 99: 1 });
});

test('build starts at the oldest record when the first start is missing, and gives no weeks with no files', () => {
  const now = Date.parse('2026-12-06T16:00:00Z');
  const q = jl([{ t: (reset('2026-11-24') - H) / 1000, weekly_all: 10 }]);
  const r = weekly.build({ ...files(q, null, '{'), now });
  assert.equal(r.firstStart, null);
  assert.equal(weekly.build({ ...files(q, null, '{}'), now }).firstStart, null, 'a config with no first start');
  assert.deepEqual(r.weeks.map((w) => w.end), [reset('2026-11-24'), reset('2026-12-01')]);
  const none = weekly.build({ ...files(null, null, null), now });
  assert.deepEqual({ weeks: none.weeks, counts: none.counts, limitFrom: none.limitFrom, promptsFrom: none.promptsFrom },
    { weeks: [], counts: { of: 0, 80: 0, 90: 0, 99: 0 }, limitFrom: null, promptsFrom: null });
  // The default clock reads today's date; with no files there is still nothing to show.
  assert.deepEqual(weekly.build(files(null, null, null)).weeks, []);
});

test('createWeekly works the weeks out again only after a Tuesday reset', () => {
  const f = files(jl([{ t: (reset('2026-12-01') - H) / 1000, weekly_all: 50 }]), null, null);
  const get = weekly.createWeekly(f);
  const a = get(Date.parse('2026-12-06T16:00:00Z'));
  fs.writeFileSync(f.quotaFile, jl([{ t: (reset('2026-12-01') - H) / 1000, weekly_all: 95 }]));
  assert.equal(get(Date.parse('2026-12-08T09:00:00Z')), a, 'same week: the kept answer');
  const b = get(Date.parse('2026-12-08T10:00:01Z'));
  assert.notEqual(b, a);
  assert.equal(b.weeks.find((w) => w.end === reset('2026-12-01')).peak, 95);
  assert.ok(weekly.createWeekly(f)().weeks.length >= 1, 'the default clock');
});

test('GET /api/weekly reads ~/.claude, and GET /weekly serves the page', async () => {
  const c = setup({});
  const now = Date.now();
  const q = path.join(c.home, '.claude/cache/statusline-usage/quota-history.jsonl');
  fs.mkdirSync(path.dirname(q), { recursive: true });
  fs.writeFileSync(q, jl([{ t: (now - 10 * 86400000) / 1000, weekly_all: 92 }]));
  fs.writeFileSync(path.join(c.home, '.claude/history.jsonl'), jl([{ timestamp: now - 10 * 86400000 }]));
  fs.writeFileSync(path.join(c.home, '.claude.json'), JSON.stringify({ firstStartTime: new Date(now - 20 * 86400000).toISOString() }));
  const h = await listen(c.srv);
  try {
    const r = (await h.request('GET', '/api/weekly')).json;
    assert.equal(r.counts[90], 1);
    assert.ok(r.weeks.some((w) => w.peak === 92 && w.prompts === 1));
    const page = await h.request('GET', '/weekly');
    assert.equal(page.status, 200);
    assert.match(page.text, /<title>Weekly limit · Corral<\/title>/);
  } finally { await h.close(); }
});
