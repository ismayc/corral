// public/spaces.js: the unused spaces page, its strip, groups, Close, Keep, Reopen, and the counts a day.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, unloadPage } = require('../helpers/browser');
const { settle } = require('../helpers/m');

test.afterEach(async () => { await settle(); unloadPage(); });

const DAY = 86400000;
const NOW = new Date(2026, 11, 30, 17, 0).getTime();
const SINCE = new Date(2026, 3, 21, 4, 49).getTime();
const row = (id, bucket, extra = {}) => ({ id, label: id, root: `/Users/me/repos/${id}`, group: null, last: null, prompts: 0, windows: 0, keep: null, missing: false, bucket, ...extra });
const ROWS = [
  row('zeta', 'never', { group: 'Side projects' }),
  row('alpha', 'never', { missing: true, windows: 1 }),
  row('old', 'idle90', { last: NOW - 150 * DAY, prompts: 12 }),
  row('older', 'idle90', { last: NOW - 200 * DAY, prompts: 1 }),
  row('mid', 'idle30', { last: NOW - 45 * DAY, prompts: 3, windows: 2 }),
  row('mid2', 'idle30', { last: NOW - 60 * DAY, prompts: 3 }),
  row('keepb', 'kept', { last: NOW - 100 * DAY, keep: { until: NOW + 90 * DAY, at: NOW } }),
  row('keepa', 'kept', { keep: { until: null, at: NOW } }),
  row('corral', 'active', { last: NOW - 3600000, prompts: 900 }),
  row('tally', 'active', { last: NOW - 2 * DAY, prompts: 40, root: null }),
];
const counts = { open: 10, never: 2, idle90: 2, idle30: 2, active: 2, kept: 2 };
const DATA = {
  asOf: NOW, since: SINCE, rows: ROWS, counts,
  trend: [{ date: '2026-12-29', open: 11, never: 3, idle90: 2, idle30: 2, active: 2, kept: 2 }, { date: '2026-12-30', ...counts }],
  closed: [{ root: '/Users/me/repos/gone', label: 'gone', at: NOW - DAY }],
};

async function page(routes = {}, opts = {}) {
  const p = loadPage('spaces', {
    routes: { 'GET /api/space-use': DATA, ...routes },
    ...opts,
    setup: (w) => {
      w.HTMLElement.prototype.scrollIntoView = function () { w.scrolled = this.id; };
      if (opts.fast !== false) w.CORRAL_TEST_MS = 200; // long enough for two clicks under a busy test run
      opts.setup?.(w);
    },
  });
  await settle();
  p.$ = (s) => p.window.document.querySelector(s);
  p.$$ = (s) => [...p.window.document.querySelectorAll(s)];
  p.text = (s) => p.$$(s).map((e) => e.textContent);
  p.click = async (el) => { el.click(); await settle(); };
  p.btn = (li, label) => [...li.querySelectorAll('button')].find((b) => b.textContent === label);
  return p;
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('the page says how many spaces are unused and lists each group in its order', async () => {
  const p = await page();
  assert.match(p.$('#asof').textContent, /^10 open spaces: 2 with no prompt since April 21, 2026, 2 with none in over 90 days, and 2 with none in 31 to 90 days\. Checked December 30 at 5:00\sPM\.$/);
  assert.deepEqual(p.text('#never .name'), ['alpha', 'zeta']);
  assert.deepEqual(p.text('#idle90 .name'), ['older', 'old']); // oldest first
  assert.deepEqual(p.text('#idle30 .name'), ['mid2', 'mid']);
  assert.deepEqual(p.text('#kept .name'), ['keepa', 'keepb']);
  assert.deepEqual(p.text('#active .name'), ['corral', 'tally']); // newest first
  assert.equal(p.$('#active-sum').textContent, 'Show 2 spaces');
  assert.deepEqual(p.text('#space-alpha .facts span'), ['No prompts since Apr 21, 2026', '1 Corral window open', 'Folder is gone']);
  assert.equal(p.$('#space-alpha .where').textContent, '~/repos/alpha');
  assert.deepEqual(p.text('#space-zeta .facts span'), ['No prompts since Apr 21, 2026', 'Side projects']);
  assert.deepEqual(p.text('#space-old .facts span'), ['Last prompt Aug 2, 2026, 150 days ago', '12 prompts']);
  assert.deepEqual(p.text('#space-older .facts span'), ['Last prompt Jun 13, 2026, 200 days ago', '1 prompt']);
  assert.deepEqual(p.text('#space-keepb .facts span').slice(-1), ['Kept until Mar 30, 2027']);
  assert.deepEqual(p.text('#space-keepa .facts span').slice(-1), ['Kept for good']);
  assert.equal(p.$('#space-tally .where').textContent, 'No folder');
  // Ticking is only for the groups with a "Close N selected" button.
  assert.equal(p.$$('#never .rows input').length, 2);
  assert.equal(p.$$('#kept .rows input').length, 0);
  assert.deepEqual(p.text('#space-keepa .acts button'), ['Stop keeping', 'Close']);
  assert.deepEqual(p.text('#space-zeta .acts button'), ['Keep 90 days', 'Keep', 'Close']);
  assert.deepEqual(p.text('#trend-rows td').slice(0, 6), ['Dec 30, 2026', '10', '2', '2', '2', '2']); // newest day first
  assert.equal(p.$$('#trend-rows tr').length, 2);
  assert.deepEqual(p.text('#closed .name'), ['gone']);
  assert.deepEqual(p.text('#closed .facts span'), ['Closed Dec 29, 2026']);
  assert.deepEqual(p.text('#nav a'), ['Never2', 'Over 90 days2', '31 to 902', 'Kept2', 'Active2', 'Over time2', 'Closed1']);
  assert.equal(p.$('#nav a[aria-current]').textContent, 'Closed1'); // jsdom puts every section at the top
});

test('the strip puts each space as a dot by days since its last prompt, never on the right', async () => {
  const p = await page();
  const dots = p.$$('.dot');
  assert.equal(dots.length, 10);
  const alpha = dots.find((d) => d.title.startsWith('alpha'));
  assert.equal(alpha.title, 'alpha: never');
  assert.equal(alpha.className, 'dot never');
  assert.equal(alpha.style.left, 'calc(100% - 13px)'); // the one column of the never grid, 23px wide (11 + 12)
  assert.equal(dots.find((d) => d.title.startsWith('zeta')).style.top, '32px'); // third in its column: alpha, then keepa (kept, but never used)
  const old = dots.find((d) => d.title.startsWith('old:'));
  assert.equal(old.title, 'old: 150 days ago');
  assert.match(old.style.left, /^calc\(5px \+ 0\.\d{4} \* \(100% - 38px\)\)$/); // jsdom writes calc() in its own order
  assert.equal(p.$('#lane').style.getPropertyValue('--zone'), '23px');
  assert.deepEqual(p.text('.tick'), ['Never', 'Today', '1 week', '1 month', '3 months', '6 months']);
  // A click on a dot opens its row, even inside the folded Active list, and marks it for a moment.
  await p.click(dots.find((d) => d.title.startsWith('corral')));
  assert.equal(p.window.scrolled, 'space-corral');
  assert.equal(p.$('#active details').open, true);
  assert.ok(p.$('#space-corral').classList.contains('flash'));
  await p.click(old);
  assert.equal(p.window.scrolled, 'space-old');
  await wait(300);
  assert.equal(p.$('#space-corral').classList.contains('flash'), false);
});

test('a short record keeps only the ticks inside it, and labels that would touch are left out', async () => {
  // Widths and places from the CSS: each tick 150px wide at its share of 300px, "Never" at 360px; sections
  // after the first sit far down, so the nav marks the first.
  const setup = (w) => {
    const proto = w.HTMLElement.prototype;
    const real = proto.getBoundingClientRect;
    proto.getBoundingClientRect = function () {
      if (this.classList.contains('tick')) {
        if (this.classList.contains('end')) return { left: 360, right: 390, width: 30, top: 0, bottom: 0 };
        const f = Number(this.style.left.match(/([\d.]+) \*/)?.[1] ?? 0); // calc(5px + <share> * (...))
        return { left: f * 300, right: f * 300 + 150, width: 150, top: 0, bottom: 0 };
      }
      if (this.tagName === 'SECTION') return { top: this.id === 'never' ? 0 : 5000, bottom: 0, left: 0, right: 0, width: 0 };
      return real.call(this);
    };
  };
  const p = await page({ 'GET /api/space-use': { ...DATA, since: null, rows: [ROWS[8], ROWS[0]], counts: { ...counts, open: 2 } } }, { setup });
  assert.match(p.$('#asof').textContent, /no prompt since the start of the prompt history/);
  assert.deepEqual(p.text('.tick'), ['Never', 'Today']); // 1 week touched Today, 1 month ran into Never
  assert.equal(p.text('#space-zeta .facts span')[0], 'No prompts since Dec 30, 2026'); // no start of the history: the check itself
  assert.equal(p.$('#nav a[aria-current]').textContent, 'Never2');
  p.window.dispatchEvent(new p.window.Event('scroll'));
  assert.equal(p.$('#nav a[aria-current]').textContent, 'Never2');
});

test('Close needs a second click, says how many windows it ends, and reloads the list', async () => {
  const closed = [];
  const p = await page({ 'POST /api/space-use/close': (r) => { closed.push(r.body.space); return { ok: true, label: 'alpha', windows: 1 }; } });
  const close = p.btn(p.$('#space-alpha'), 'Close');
  await p.click(close);
  assert.equal(close.textContent, 'Close it and 1 window?');
  assert.ok(close.classList.contains('arm'));
  assert.deepEqual(closed, []);
  await p.click(close);
  assert.deepEqual(closed, ['alpha']);
  assert.equal(p.$('#status').textContent, 'Closed alpha.');
  await wait(300);
  assert.equal(p.$('#status').hidden, true);
  assert.equal(p.api.called('GET', '/api/space-use').length, 2); // reloaded
  // An armed button that is not clicked again goes back.
  const z = p.btn(p.$('#space-zeta'), 'Close');
  await p.click(z);
  assert.equal(z.textContent, 'Confirm close');
  await wait(300);
  assert.equal(z.textContent, 'Close');
  assert.equal(z.classList.contains('arm'), false);
});

test('a failed close says why, in the server\'s words or by its status', async () => {
  const p = await page({ 'POST /api/space-use/close': (r) => (r.body.space === 'zeta' ? { __reply: true, status: 502, body: { error: 'herdr could not close the space' } } : { __reply: true, status: 500, body: 'oops', type: 'text/plain' }) });
  const z = p.btn(p.$('#space-zeta'), 'Close');
  await p.click(z); await p.click(z);
  assert.equal(p.$('#status').textContent, 'zeta was not closed: herdr could not close the space.');
  const a = p.btn(p.$('#space-alpha'), 'Close');
  await p.click(a); await p.click(a);
  assert.equal(p.$('#status').textContent, 'alpha was not closed: HTTP 500.');
});

test('Keep marks a space for 90 days or for good, Stop keeping takes it off, and a failure says so', async () => {
  const kept = [];
  const p = await page({ 'POST /api/space-use/keep': (r) => { kept.push(r.body); return r.body.root.endsWith('mid') ? { __reply: true, status: 400, body: { error: 'nope' } } : { ok: true }; } });
  await p.click(p.btn(p.$('#space-zeta'), 'Keep 90 days'));
  assert.equal(p.$('#status').textContent, 'Keeping zeta for 90 days.');
  await p.click(p.btn(p.$('#space-alpha'), 'Keep'));
  assert.equal(p.$('#status').textContent, 'Keeping alpha.');
  await p.click(p.btn(p.$('#space-keepa'), 'Stop keeping'));
  assert.equal(p.$('#status').textContent, 'Stopped keeping keepa.');
  await p.click(p.btn(p.$('#space-mid'), 'Keep'));
  assert.equal(p.$('#status').textContent, 'Could not change mid: nope.');
  assert.deepEqual(kept.map((k) => [k.root.split('/').pop(), k.days]), [['zeta', 90], ['alpha', null], ['keepa', 0], ['mid', null]]);
});

test('Select all and the boxes show "Close N selected", which closes them one by one after a second click', async () => {
  const closed = [];
  const p = await page({ 'POST /api/space-use/close': (r) => { closed.push(r.body.space); return r.body.space === 'zeta' ? { __reply: true, status: 502, body: { error: 'busy' } } : { ok: true }; } });
  const all = p.$('[data-close-all="never"]');
  const pick = p.$('[data-pick-all="never"]');
  assert.equal(all.hidden, true);
  assert.equal(p.$('[data-pick-all="kept"]'), null);
  const box = p.$('#space-alpha input');
  box.checked = true;
  box.dispatchEvent(new p.window.Event('change'));
  assert.equal(all.hidden, false);
  assert.equal(all.textContent, 'Close 1 selected space');
  assert.equal(pick.textContent, 'Select all');
  await p.click(pick);
  assert.equal(all.textContent, 'Close 2 selected spaces');
  assert.equal(pick.textContent, 'Clear');
  await p.click(pick);
  assert.equal(all.hidden, true);
  await p.click(pick);
  await p.click(all);
  assert.equal(all.textContent, 'Confirm: close 2 selected spaces');
  await wait(300);
  assert.equal(all.textContent, 'Close 2 selected spaces'); // not clicked again: back
  await p.click(all);
  await p.click(all);
  assert.deepEqual(closed, ['alpha', 'zeta']);
  assert.equal(p.$('#status').textContent, 'Closed 1 of 2 spaces.');
});

test('Reopen brings a closed space back, or says why not', async () => {
  let fail = false;
  const p = await page({ 'POST /api/space-use/reopen': () => (fail ? { __reply: true, status: 410, body: { error: 'folder no longer exists' } } : { ok: true }) });
  await p.click(p.btn(p.$('#closed .row'), 'Reopen'));
  assert.equal(p.$('#status').textContent, 'Reopened gone.');
  fail = true;
  await p.click(p.btn(p.$('#closed .row'), 'Reopen'));
  assert.equal(p.$('#status').textContent, 'gone was not reopened: folder no longer exists.');
  assert.deepEqual(p.api.called('POST', '/api/space-use/reopen').map((c) => c.body), [{ root: '/Users/me/repos/gone' }, { root: '/Users/me/repos/gone' }]);
});

test('empty groups say None, and an empty closed list says None yet', async () => {
  const p = await page({ 'GET /api/space-use': { ...DATA, rows: [], counts: { open: 0, never: 0, idle90: 0, idle30: 0, active: 0, kept: 0 }, trend: [], closed: [] } }, { fast: false });
  assert.deepEqual(p.text('#never .rows li'), ['None.']);
  assert.deepEqual(p.text('#closed .rows li'), ['None yet.']);
  assert.equal(p.$('[data-pick-all="never"]').hidden, true);
  assert.equal(p.$$('.dot').length, 0);
});

test('a failed load says so; one after a good load keeps the list it has', async () => {
  const p = await page({ 'GET /api/space-use': new Error('offline') });
  assert.equal(p.$('#error').hidden, false);
  assert.equal(p.$('#error').textContent, 'The spaces could not be read (offline).');
  assert.equal(p.$('#asof').textContent, '');
  const q = await page({ 'GET /api/space-use': { __reply: true, status: 502, body: { error: 'herdr not reachable' } } });
  assert.equal(q.$('#error').textContent, 'The spaces could not be read (herdr not reachable).');
  const s = await page({ 'GET /api/space-use': DATA, 'POST /api/space-use/keep': { ok: true } });
  s.api.routes['GET /api/space-use'] = { __reply: true, status: 500, body: 'down', type: 'text/plain' };
  await s.click(s.btn(s.$('#space-zeta'), 'Keep'));
  assert.equal(s.$('#error').textContent, 'The spaces could not be read (HTTP 500).');
  assert.match(s.$('#asof').textContent, /^10 open spaces/);
  assert.deepEqual(s.text('#never .name'), ['alpha', 'zeta']);
});

const LINKS = { root: '/Users/me/repos/zeta', items: [
  { kind: 'tailnet', href: 'https://c-office-mac-mini-m2.tail1.ts.net:8463/results?x=1', label: null, at: NOW - DAY },
  { kind: 'tailnet', href: 'https://mac.tail1.ts.net/', label: null, at: 0 },
  { kind: 'tailnet', href: 'https://mac.tail1.ts.net:8443/', label: 'Corral', at: NOW },
  { kind: 'artifact', href: 'https://claude.ai/artifact/AbC', label: null, at: NOW },
  { kind: 'artifact', href: 'https://claude.ai/artifact/XyZ', label: 'Rower day', at: NOW },
  { kind: 'file', href: 'out/report.html', label: 'out/report.html', at: NOW },
] };

test('a space\'s name opens a menu of its Tailnet pages, Artifacts, and files, read once', async () => {
  const opened = [];
  const p = await page({
    'GET /api/space-use/links': LINKS,
    'POST /api/open': (r) => { opened.push(r.body); return r.body.path === 'out/report.html' && opened.length > 1 ? { __reply: true, status: 502, body: { error: 'macOS could not open it' } } : { ok: true }; },
  });
  const name = p.$('#space-zeta button.name');
  const panel = p.$('#space-zeta .links');
  assert.equal(panel.hidden, true);
  assert.equal(name.getAttribute('aria-expanded'), 'false');
  await p.click(name);
  assert.equal(panel.hidden, false);
  assert.equal(name.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(p.api.called('GET', '/api/space-use/links').map((c) => c.query), [{ space: 'zeta' }]);
  assert.deepEqual([...panel.querySelectorAll('h3')].map((h) => h.textContent), ['Artifacts', 'Tailnet pages', 'Files Claude made']);
  const links = [...panel.querySelectorAll('a')];
  assert.deepEqual(links.map((a) => a.textContent), ['Artifact AbC', 'Rower day', 'c-office-mac-mini-m2 :8463/results?x=1', 'mac', 'Corral']);
  assert.deepEqual([links[2].target, links[2].rel, links[2].href], ['_blank', 'noopener', 'https://c-office-mac-mini-m2.tail1.ts.net:8463/results?x=1']);
  assert.deepEqual([...panel.querySelectorAll('.when')].map((w) => w.textContent).slice(2, 5), ['Dec 29, 2026', 'Dec 30, 2026', 'Dec 30, 2026']); // no date when none is known
  await p.click(p.btn(panel, 'Open on Mac'));
  assert.deepEqual(opened, [{ space: 'zeta', path: 'out/report.html', app: 'system' }]);
  assert.equal(p.$('#status').textContent, 'Opened out/report.html on the Mac.');
  await p.click(p.btn(panel, 'Open on Mac'));
  assert.equal(p.$('#status').textContent, 'out/report.html did not open: macOS could not open it.');
  await p.click(name); // closes
  assert.equal(panel.hidden, true);
  assert.equal(name.getAttribute('aria-expanded'), 'false');
  await p.click(name); // opens again without reading again
  assert.equal(p.api.called('GET', '/api/space-use/links').length, 1);
});

test('the menu says when there is nothing, and when the links could not be read, then tries again', async () => {
  let reply = { root: '/x', items: [] };
  const p = await page({ 'GET /api/space-use/links': () => reply });
  const name = p.$('#space-alpha button.name');
  await p.click(name);
  assert.equal(p.$('#space-alpha .links').textContent, 'No Tailnet pages, Artifacts, or files in this project\'s conversations.');
  reply = { __reply: true, status: 502, body: { error: 'herdr not reachable' } };
  const other = p.$('#space-zeta button.name');
  await p.click(other);
  assert.equal(p.$('#space-zeta .links').textContent, 'The links could not be read (herdr not reachable).');
  reply = { __reply: true, status: 500, body: 'down', type: 'text/plain' };
  await p.click(other); await p.click(other); // closed and opened: a failed read is tried again
  assert.equal(p.$('#space-zeta .links').textContent, 'The links could not be read (HTTP 500).');
  reply = { root: '/x', items: [LINKS.items[4]] }; // only an Artifact: the other headings are left out
  await p.click(other); await p.click(other);
  assert.deepEqual(p.text('#space-zeta .links h3'), ['Artifacts']);
  assert.deepEqual(p.text('#space-zeta .links a'), ['Rower day']);
});

test('"‹ Corral" is always in a bar at the top, to the phone list from More, else to "/"', async () => {
  let p = await page();
  assert.equal(p.$('#back').closest('#backbar').parentElement.tagName, 'MAIN');
  assert.equal(p.$('#back').getAttribute('href'), '/');
  unloadPage();
  p = await page({}, { url: '/spaces?from=m' });
  assert.equal(p.$('#back').getAttribute('href'), '/m');
});

test('?space= goes to that space, opens its folded group and its menu once, and says when the space is gone', async () => {
  let p = await page({ 'GET /api/space-use/links': LINKS }, { url: '/spaces?space=corral&from=m' });
  assert.equal(p.$('#space-corral').closest('details').open, true); // Active is folded at first
  assert.equal(p.window.scrolled, 'space-corral');
  assert.equal(p.$('#space-corral .links').hidden, false);
  assert.deepEqual(p.text('#space-corral .links h3'), ['Artifacts', 'Tailnet pages', 'Files Claude made']);
  assert.equal(p.$('#back').getAttribute('href'), '/m');
  // A later reload of the list (after Keep, here) leaves the rows as they are drawn.
  await p.click(p.btn(p.$('#space-zeta'), 'Keep'));
  assert.equal(p.api.called('GET', '/api/space-use/links').length, 1);
  unloadPage();
  p = await page({}, { url: '/spaces?space=gone' });
  assert.equal(p.$('#status').textContent, 'That space is no longer open.');
  assert.equal(p.api.called('GET', '/api/space-use/links').length, 0);
});
