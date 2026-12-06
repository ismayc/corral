// public/weekly.js: the weekly limit page, counts past 80, 90, and 99%, and a row for each week.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, unloadPage } = require('../helpers/browser');
const { settle } = require('../helpers/m');

test.afterEach(async () => { await settle(); unloadPage(); });

const reset = (s) => Date.parse(`${s}T10:00:00Z`);
const DATA = {
  asOf: reset('2026-12-01'), firstStart: Date.parse('2026-10-30T12:00:00Z'), limitFrom: Date.parse('2026-11-12T12:00:00Z'), promptsFrom: Date.parse('2026-11-04T12:00:00Z'),
  weeks: [
    { end: reset('2026-11-03'), peak: null, prompts: 0 },
    { end: reset('2026-11-10'), peak: null, prompts: 120 },
    { end: reset('2026-11-17'), peak: 41, prompts: 573 },
    { end: reset('2026-11-24'), peak: 84, prompts: 857 },
    { end: reset('2026-12-01'), peak: 96, prompts: 1018 },
  ],
  counts: { of: 3, 80: 2, 90: 1, 99: 0 },
};

async function page(route) {
  const p = loadPage('weekly', { routes: { 'GET /api/weekly': route } });
  await settle();
  p.$ = (s) => p.window.document.querySelector(s);
  p.$$ = (s) => [...p.window.document.querySelectorAll(s)];
  return p;
}

test('the page shows the weeks past each line, the span of the record, and a row per week, newest first', async () => {
  const p = await page(DATA);
  assert.match(p.$('#asof').textContent, /^Through the week that ended December 1, 2026\. The next week is added after the reset on Tuesday, Dec 8\.$/);
  assert.deepEqual(p.$$('.tile').map((t) => t.textContent), ['2 of 3weeks past 80%', '1 of 3weeks past 90%', '0 of 3weeks past 99%']);
  assert.equal(p.$('#span').textContent, 'Claude Code was first started on this Mac on October 30, 2026, 5 weeks ago. 3 of the 5 weeks have a limit reading, from November 12, 2026.');
  assert.deepEqual(p.$$('.month').map((m) => m.textContent), ['December 2026', 'November 2026']);
  assert.deepEqual(p.$$('.when').map((w) => w.textContent), ['Dec 1', 'Nov 24', 'Nov 17', 'Nov 10', 'Nov 3']);
  const fills = p.$$('.fill').map((f) => `${f.className} ${f.style.width}`);
  assert.deepEqual(fills.slice(0, 2), ['fill s90 96%', 'fill p 100%']);
  assert.deepEqual(fills.filter((f) => !f.includes(' p ')), ['fill s90 96%', 'fill s80 84%', 'fill 41%']);
  assert.deepEqual(p.$$('.line').slice(0, 2).map((l) => l.style.left), ['80%', '90%']);
  assert.deepEqual(p.$$('.none').map((n) => n.textContent), ['No reading', 'No reading', 'No record']);
  assert.deepEqual(p.$$('.rows > .num').map((n) => n.textContent).filter(Boolean), ['96%', '1,018', '84%', '857', '41%', '573', '120']);
});

test('with every week read and no first start, the span line is empty', async () => {
  const p = await page({ ...DATA, firstStart: null, limitFrom: null, weeks: DATA.weeks.slice(2), counts: { ...DATA.counts, of: 3 } });
  assert.equal(p.$('#span').textContent, '');
  const q = await page({ ...DATA, firstStart: null, limitFrom: null });
  assert.equal(q.$('#span').textContent, '3 of the 5 weeks have a limit reading.');
  const r = await page({ ...DATA, promptsFrom: null });
  assert.equal(r.$$('.fill.p').length, 0, 'no prompt history: no prompt bars');
  const z = await page({ ...DATA, promptsFrom: reset('2026-10-20') });
  assert.equal(z.$$('.fill.p').length, 5, 'a week of 0 prompts in the record gets an empty bar');
  assert.equal(z.$$('.none').length, 2);
});

test('a failed read says so', async () => {
  const p = await page((req) => ({ __reply: true, status: 500, body: { error: 'x' } }));
  assert.equal(p.$('#error').hidden, false);
  assert.equal(p.$('#error').textContent, 'The weeks could not be read (HTTP 500).');
  assert.equal(p.$('#asof').textContent, '');
  const q = await page(new Error('offline'));
  assert.equal(q.$('#error').textContent, 'The weeks could not be read (offline).');
});
