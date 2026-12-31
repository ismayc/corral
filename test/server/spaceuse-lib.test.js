// lib/spaceuse.js: which herdr spaces are in use, from the prompt history, and the /spaces page's own file.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const lib = require('../../lib/spaceuse');

const DAY = lib.DAY;
const NOW = new Date(2026, 11, 30, 17, 0).getTime();
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'spaceuse-'));
const line = (project, t) => `${JSON.stringify({ display: 'x', timestamp: t, project })}\n`;

test('the prompt index reads the history once, then only what was added, and starts over when it shrinks', () => {
  const dir = tmp();
  const file = path.join(dir, 'history.jsonl');
  const read = lib.createPromptIndex(file, '/Users/me');
  assert.deepEqual(read(), { first: null, byProject: new Map() }); // no file yet
  fs.writeFileSync(file, line('/Users/me/repos/a', 300) + line('/Users/me/Desktop/repos/a', 100) + 'not json\n'
    + `${JSON.stringify({ timestamp: 5 })}\n${JSON.stringify({ project: '/x' })}\n${JSON.stringify({ project: '', timestamp: 1 })}\nnull\n`);
  let r = read();
  assert.equal(r.first, 100);
  assert.deepEqual([...r.byProject], [['/Users/me/repos/a', { last: 300, n: 2 }]]); // the old Desktop path counts for ~/repos
  fs.appendFileSync(file, line('/Users/me/repos/b', 50) + '{"timestamp": 9, "project": "/half'); // a line still being written
  r = read();
  assert.equal(r.first, 50);
  assert.deepEqual(r.byProject.get('/Users/me/repos/b'), { last: 50, n: 1 });
  assert.equal(r.byProject.size, 2);
  assert.equal(read().byProject.size, 2); // nothing new
  fs.writeFileSync(file, line('/Users/me/repos/c', 70));
  r = read();
  assert.deepEqual([...r.byProject.keys()], ['/Users/me/repos/c']);
  assert.equal(r.first, 70);
});

test('spaceFor picks the space with the longest root that holds the folder', () => {
  const roots = ['/r/bball', '/r/bball/aging', '/r/b'];
  assert.equal(lib.spaceFor('/r/bball', roots), '/r/bball');
  assert.equal(lib.spaceFor('/r/bball/aging/x', roots), '/r/bball/aging');
  assert.equal(lib.spaceFor('/r/bball/other', roots), '/r/bball');
  assert.equal(lib.spaceFor('/r/bballx', roots), null); // a longer name is not a folder under it
  assert.equal(lib.spaceFor('/r/b/', ['/r/b/']), '/r/b/');
});

test('bucketOf: kept until the mark runs out, then never, over 90, 31 to 90, or active', () => {
  const b = (last, keep) => lib.bucketOf({ last, keep }, NOW);
  assert.equal(b(null, null), 'never');
  assert.equal(b(NOW - 91 * DAY), 'idle90');
  assert.equal(b(NOW - 90 * DAY), 'idle30');
  assert.equal(b(NOW - 31 * DAY), 'idle30');
  assert.equal(b(NOW - 30 * DAY), 'active');
  assert.equal(b(NOW - 200 * DAY, { until: null }), 'kept');
  assert.equal(b(NOW - 200 * DAY, { until: NOW + 1 }), 'kept');
  assert.equal(b(NOW - 200 * DAY, { until: NOW }), 'idle90'); // run out
});

test('build gives each open space its last prompt, count, group, windows, keep mark, and bucket', () => {
  const prompts = { first: 1, byProject: new Map([
    ['/r/bball', { last: NOW - 2 * DAY, n: 5 }],
    ['/r/bball/notes', { last: NOW - DAY, n: 1 }],
    ['/r/bball/aging', { last: NOW - 100 * DAY, n: 3 }],
    ['/elsewhere', { last: NOW, n: 9 }],
  ]) };
  const spaces = [
    { id: 'w1', label: 'bball', root: '/r/bball' },
    { id: 'w2', label: 'aging', root: '/r/bball/aging' },
    { id: 'w3', label: null, root: '/r/gone' },
    { id: 'w4', label: null, root: null },
  ];
  const rows = lib.build({ spaces, prompts, keep: { '/r/gone': { until: null, at: 1 } }, groups: { '/r/bball': 'Sports' }, windows: new Map([['w1', 2]]), now: NOW, exists: (p) => p !== '/r/gone' });
  assert.deepEqual(rows, [
    { id: 'w1', label: 'bball', root: '/r/bball', group: 'Sports', last: NOW - DAY, prompts: 6, windows: 2, keep: null, missing: false, bucket: 'active' },
    { id: 'w2', label: 'aging', root: '/r/bball/aging', group: null, last: NOW - 100 * DAY, prompts: 3, windows: 0, keep: null, missing: false, bucket: 'idle90' },
    { id: 'w3', label: 'gone', root: '/r/gone', group: null, last: null, prompts: 0, windows: 0, keep: { until: null, at: 1 }, missing: true, bucket: 'kept' },
    { id: 'w4', label: 'w4', root: null, group: null, last: null, prompts: 0, windows: 0, keep: null, missing: false, bucket: 'never' },
  ]);
  assert.deepEqual(lib.counts(rows), { open: 4, never: 1, idle90: 1, idle30: 0, active: 1, kept: 1 });
  // The defaults: no keep marks, groups, or windows, now, and the real folder check.
  const [row] = lib.build({ spaces: [{ id: 'w9', label: 'tmp', root: os.tmpdir() }], prompts: { byProject: new Map() } });
  assert.equal(row.missing, false);
  assert.equal(row.bucket, 'never');
});

test('dayKey names a day on the Mac clock', () => {
  assert.equal(lib.dayKey(new Date(2026, 0, 5, 23, 59).getTime()), '2026-01-05');
});

test('the store keeps Keep marks, one row of counts a day, and closed spaces, each with a limit', () => {
  const file = path.join(tmp(), 'sub', 'space-use.json');
  const s = lib.createStore(file);
  assert.deepEqual(s.data, { keep: {}, trend: [], closed: [], links: {} });
  assert.equal(s.keep('rel/path', null), 'root must be a folder path');
  assert.equal(s.keep(5, null), 'root must be a folder path');
  for (const bad of [-1, 1.5, '3', lib.KEEP_DAYS_MAX + 1, undefined]) assert.match(s.keep('/r/a', bad, NOW), /days must be null, 0, or a whole number/);
  assert.equal(s.keep('/r/a', 90, NOW), null);
  assert.equal(s.keep('/r/b', null, NOW), null);
  assert.deepEqual(s.data.keep, { '/r/a': { until: NOW + 90 * DAY, at: NOW }, '/r/b': { until: null, at: NOW } });
  assert.equal(s.keep('/r/a', 0), null);
  assert.deepEqual(Object.keys(s.data.keep), ['/r/b']);

  const c = { open: 3, never: 1, idle90: 1, idle30: 0, active: 1, kept: 0 };
  s.record(c, NOW);
  const mtime = fs.statSync(file).mtimeMs;
  s.record(c, NOW + 1000); // the same counts the same day: no write
  assert.equal(fs.statSync(file).mtimeMs, mtime);
  s.record({ ...c, open: 2 }, NOW + 2000); // changed: replaces today's row
  s.record(c, NOW + DAY);
  assert.deepEqual(s.data.trend.map((t) => [t.date, t.open]), [['2026-12-30', 2], ['2026-12-31', 3]]);
  for (let i = 2; i < lib.TREND_MAX + 5; i++) s.record(c, NOW + i * DAY);
  assert.equal(s.data.trend.length, lib.TREND_MAX);

  s.closed('/r/x', 'x', NOW);
  s.closed('/r/y', 'y', NOW + 1);
  s.closed('/r/x', 'x', NOW + 2); // again: moves to the top, once
  assert.deepEqual(s.data.closed.map((x) => x.root), ['/r/x', '/r/y']);
  for (let i = 0; i < lib.CLOSED_MAX + 5; i++) s.closed(`/r/n${i}`, `n${i}`, NOW);
  assert.equal(s.data.closed.length, lib.CLOSED_MAX);
  s.reopened('/r/n0'); // fell off the end already: nothing to save
  s.reopened(`/r/n${lib.CLOSED_MAX + 4}`);
  assert.equal(s.data.closed.length, lib.CLOSED_MAX - 1);

  // Each space's links, with the projects looked at longest ago dropped past the limit.
  s.links('/r/a', [{ kind: 'tailnet', href: 'https://m.t.ts.net', label: null, at: 1 }], NOW);
  assert.deepEqual(s.data.links['/r/a'].items.length, 1);
  for (let i = 0; i < lib.LINK_ROOTS_MAX; i++) s.links(`/r/l${i}`, [], NOW + 1 + i);
  assert.equal(Object.keys(s.data.links).length, lib.LINK_ROOTS_MAX);
  assert.equal(s.data.links['/r/a'], undefined);

  // A new store reads the file back; a broken or odd file starts empty.
  assert.deepEqual(lib.createStore(file).data, s.data);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const odd = path.join(tmp(), 'odd.json');
  fs.writeFileSync(odd, JSON.stringify({ keep: [], trend: {}, closed: 'x', links: 3 }));
  assert.deepEqual(lib.createStore(odd).data, { keep: {}, trend: [], closed: [], links: {} });
  fs.writeFileSync(odd, JSON.stringify({ keep: null }));
  assert.deepEqual(lib.createStore(odd).data, { keep: {}, trend: [], closed: [], links: {} });
  fs.writeFileSync(odd, 'not json');
  assert.deepEqual(lib.createStore(odd).data, { keep: {}, trend: [], closed: [], links: {} });
});
