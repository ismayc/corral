// Search every conversation and Usage totals (public/tools.js): the Mac page's panels and the phone's sheets.
const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../helpers/app');
const m = require('../helpers/m');

test.afterEach(async () => { await m.settle(); app.stop(); });

const NOW = Date.now();
const ID = (n) => `${String(n).padStart(8, '0')}-aaaa-4bbb-8ccc-dddddddddddd`;
const hit = (who, text, at = NOW - 5 * 60000) => ({ who, text, at });
const RESULTS = { query: 'walrus', total: 6, results: [
  { id: ID(1), cwd: '/Users/me/repos/alpha', folder: '-Users-me-repos-alpha', title: 'Find the walrus', count: 2, last: NOW - 5 * 60000,
    space: { id: 'sp1', label: 'alpha' }, open: false, running: false, hits: [hit('you', 'where is the walrus'), hit('claude', 'The walrus is here.')] },
  { id: ID(2), cwd: '/Users/me/notes', folder: '-x', title: 'Open one', count: 1, last: NOW - 3 * 3600000, space: null, open: false, running: true, hits: [] },
  { id: ID(3), cwd: '/Users/me/repos/beta', folder: '-x', title: 'Space busy', count: 1, last: NOW - 3 * 86400000, space: { id: 'sp2', label: 'beta' }, open: true, running: false, hits: [] },
  { id: ID(4), cwd: null, folder: '-lost-folder', title: 'No folder', count: 1, last: NOW - 60 * 86400000, space: null, open: false, running: false, hits: [] },
  { id: ID(5), cwd: '/x', folder: '-x', title: 'Just now', count: 1, last: NOW, space: null, open: false, running: false, hits: [] },
  { id: ID(6), cwd: '/x', folder: '-x', title: 'No time', count: 1, last: 0, space: null, open: false, running: false, hits: [] },
] };
const DAY = (date, cost, tokens) => ({ date, cost, tokens, input: tokens, output: 0, cacheRead: 0, cacheWrite: 0, unpriced: 0 });
const TOTALS = {
  days: [DAY('2026-11-16', 0, 0), ...Array.from({ length: 12 }, (_, i) => DAY(`2026-11-${17 + i}`, 50 + i, 2e8)), DAY('2026-11-29', 194.25, 4.8e8)],
  today: { ...DAY('', 194.25, 4.8e8), output: 1676905 }, week: { ...DAY('', 1348.76, 2.5e9), output: 9e6, unpriced: 3 },
  projects: [{ cwd: '/Users/me/repos/claude-goodies', name: 'claude-goodies', cost: 302, tokens: 5e8 }, { cwd: '/x/y', name: 'y', cost: 4.5, tokens: 1500 }],
  at: NOW,
};

async function macSearch(routes = {}) {
  const p = await app.start({ routes: { 'GET /api/search': RESULTS, ...routes } });
  p.$('#searchbtn').click();
  return p;
}
const type = async (p, q, key = 'Enter') => {
  const input = p.$('.tpanel input.tsearch');
  input.value = q;
  app.fire(input, 'keydown', { key });
  await app.flush();
};

test('Search lists each conversation with its folder, matches, age, and snippets, and disables Resume when it cannot', async () => {
  const p = await macSearch();
  assert.equal(p.$('#searchpanel .jhead b').textContent, 'Search every conversation');
  assert.equal(p.doc.activeElement.className, 'tsearch'); // the box to type in has the keyboard
  await type(p, 'walrus');
  assert.deepEqual(p.api.called('GET', '/api/search')[0].query, { q: 'walrus' });
  assert.equal(p.$('.tpanel .tnote').textContent, '6 conversations match.');
  const rows = p.$$('.tresult');
  assert.deepEqual(rows.map((r) => r.querySelector('.tmeta').textContent), [
    'alpha · 2 matches · 5 min ago', '~/notes · 1 match · 3 h ago', 'beta · 1 match · 3 days ago', '-lost-folder · 1 match · ' + new Date(NOW - 60 * 86400000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
    '/x · 1 match · just now', '/x · 1 match · ',
  ]);
  assert.deepEqual(rows[0].querySelectorAll('.thit').length, 2);
  assert.equal(rows[0].querySelector('.thit.you').textContent, 'You: where is the walrus');
  assert.equal(rows[0].querySelector('.thit.claude').textContent, 'Claude: The walrus is here.');
  const btn = (i) => rows[i].querySelector('.tbtns button');
  assert.deepEqual([0, 1, 2, 3].map((i) => [btn(i).textContent, btn(i).disabled, btn(i).title]), [
    ['Resume', false, ''], ['Open now', true, 'This conversation is open in a window now.'],
    ['Resume', true, 'beta has a window open. Close it first.'], ['Resume', true, 'Its folder is not known.'],
  ]);
});

test('Search says how many match, asks for two letters, and reports a failure', async () => {
  const p = await macSearch();
  await type(p, 'w');
  assert.equal(p.$('.tpanel .tnote').textContent, 'Type at least two letters.');
  assert.equal(p.api.called('GET', '/api/search').length, 0);
  p.api.routes['GET /api/search'] = { query: 'x', total: 1, results: [RESULTS.results[4]] };
  await type(p, 'xy');
  assert.equal(p.$('.tpanel .tnote').textContent, '1 conversation match.');
  p.api.routes['GET /api/search'] = { query: 'x', total: 2, results: [RESULTS.results[4], RESULTS.results[5]] };
  await type(p, 'xy');
  assert.equal(p.$('.tpanel .tnote').textContent, '2 conversations match.');
  p.api.routes['GET /api/search'] = { query: 'x', total: 50, results: [RESULTS.results[4]] };
  await type(p, 'xy');
  assert.equal(p.$('.tpanel .tnote').textContent, '50 conversations match; the 1 with the newest matches are listed.');
  p.api.routes['GET /api/search'] = { query: 'x', total: 0, results: [] };
  await type(p, 'zz');
  assert.equal(p.$('.tpanel .tnote').textContent, 'No conversation has all of those words.');
  p.api.routes['GET /api/search'] = p.api.reply(500, { error: 'boom' });
  await type(p, 'zz');
  assert.equal(p.$('.tpanel .tnote').textContent, 'Could not search: boom');
  p.api.routes['GET /api/search'] = p.api.reply(502, 'Bad gateway', 'text/plain');
  await type(p, 'zz');
  assert.equal(p.$('.tpanel .tnote').textContent, 'Could not search: HTTP 502');
  await type(p, 'zz', 'a'); // other keys do not search
  assert.equal(p.api.called('GET', '/api/search').length, 6);
});

test('Search runs by itself a moment after typing stops, and an older answer never replaces a newer one', async () => {
  let release;
  const p = await macSearch({ 'GET /api/search': (req) => (req.query.q === 'slow' ? new Promise((r) => { release = () => r(RESULTS); }) : { query: 'fast', total: 0, results: [] }) });
  const input = p.$('.tpanel input.tsearch');
  input.value = 'slow';
  app.fire(input, 'input');
  app.fire(input, 'input'); // the pause starts again
  await new Promise((r) => setTimeout(r, 450));
  await app.flush();
  assert.equal(p.api.called('GET', '/api/search').length, 1);
  await type(p, 'fast');
  release();
  await app.flush();
  assert.equal(p.$$('.tresult').length, 0);
  assert.equal(p.$('.tpanel .tnote').textContent, 'No conversation has all of those words.');
  // A failure of the older search is not shown either.
  p.api.routes['GET /api/search'] = (req) => (req.query.q === 'slow' ? new Promise((_, no) => { release = () => no(new Error('late')); }) : { query: 'fast', total: 0, results: [] });
  input.value = 'slow';
  app.fire(input, 'keydown', { key: 'Enter' });
  await type(p, 'fast');
  release();
  await app.flush();
  assert.equal(p.$('.tpanel .tnote').textContent, 'No conversation has all of those words.');
});

test('Resume opens the window on the Mac page and closes the panel; a refusal says why and allows a retry', async () => {
  const p = await macSearch({ 'POST /api/search/resume': app.session('w9', { label: 'alpha', space: 'sp1' }) });
  await type(p, 'walrus');
  p.$('.tresult .tbtns button').click();
  await app.flush();
  assert.deepEqual(p.api.called('POST', '/api/search/resume')[0].body, { id: ID(1) });
  assert.equal(p.$('#searchpanel'), null);
  assert.ok(p.wins().includes('alpha'));
  assert.equal(p.toast(), 'Resumed "Find the walrus".');
  p.$('#searchbtn').click();
  p.api.routes['POST /api/search/resume'] = p.api.reply(409, { error: 'this space already has a window; close it first' });
  await type(p, 'walrus');
  const b = p.$('.tresult .tbtns button');
  b.click();
  await app.flush();
  assert.equal(p.toast(), 'Could not resume it: this space already has a window; close it first');
  assert.equal(b.disabled, false);
  assert.ok(p.$('#searchpanel'));
});

test('the palette opens Search and Usage totals', async () => {
  const p = await app.start({ routes: { 'GET /api/totals': TOTALS } });
  for (const [q, id] of [['search every', '#searchpanel'], ['usage totals', '#totalspanel']]) {
    app.fire(p.doc.body, 'keydown', { key: 'k', metaKey: true, bubbles: true });
    p.$('#palette input').value = q;
    app.fire(p.$('#palette input'), 'input');
    app.fire(p.$('#palette input'), 'keydown', { key: 'Enter' });
    await app.flush();
    assert.ok(p.$(id));
    p.$(`${id} .jclose`).click();
  }
});

test('Usage totals show today, the week, a bar per day beside its date and amount, and the week\'s projects', async () => {
  const p = await app.start({ routes: { 'GET /api/totals': TOTALS } });
  p.$('#totalsbtn').click();
  await app.flush();
  const box = p.$('#totalspanel .jbody');
  assert.deepEqual([...box.querySelectorAll('.ttile')].map((t) => [...t.children].map((c) => c.textContent)), [
    ['Today', '$194', '480M tokens · 1.7M written'], ['Last 7 days', '$1,349', '2.5B tokens · 9.0M written'],
  ]);
  const days = [...box.querySelectorAll('.tday')];
  assert.equal(days.length, 14);
  assert.equal(days[0].querySelector('.tbar').style.width, '0%');
  assert.equal(days[0].querySelector('.tval').textContent, '$0.00');
  assert.equal(days.at(-1).querySelector('.tbar').style.width, '100%');
  assert.match(days.at(-1).querySelector('.tdate').textContent, /Nov 29/);
  assert.match(days.at(-1).title, /\$194 at API prices, 480,000,000 tokens/);
  assert.equal(box.querySelector('.tchart').getAttribute('aria-label'), 'Estimated cost by day, last 14 days');
  assert.deepEqual([...box.querySelectorAll('.tproj')].map((r) => [r.title, r.textContent]), [['~/repos/claude-goodies', 'claude-goodies$302'], ['/x/y', 'y$4.50']]);
  assert.match(box.lastElementChild.textContent, /^Dollar amounts are estimates.*3 replies from models with no known price/);
});

test('with dollar amounts hidden, totals show tokens; no projects and no unpriced replies leave those out', async () => {
  const p = await app.start({ storage: { 'corral.cost': false }, routes: { 'GET /api/totals': { ...TOTALS, projects: [], week: { ...TOTALS.week, unpriced: 0 }, days: TOTALS.days.map((d, i) => ({ ...d, tokens: [0, 999, 5e4, 2e6][i] ?? d.tokens })) } } });
  p.$('#totalsbtn').click();
  await app.flush();
  const box = p.$('#totalspanel .jbody');
  assert.equal(box.querySelector('.tbig').textContent, '480M');
  assert.deepEqual([...box.querySelectorAll('.tday .tval')].slice(0, 4).map((n) => n.textContent), ['0', '999', '50k', '2.0M']);
  assert.equal(box.querySelectorAll('.tproj').length, 0);
  assert.equal(box.lastElementChild.textContent, 'Counts every Claude Code conversation and subagent on this Mac, including scheduled claude -p runs.');
  p.api.routes['GET /api/totals'] = new Error('offline');
  p.$('#totalsbtn').click();
  await app.flush();
  assert.match(p.$('#totalspanel .tnote').textContent, /^Could not add them up: /);
});

test('a day with nothing at all draws an empty chart without dividing by zero', async () => {
  const p = await app.start({ routes: { 'GET /api/totals': { ...TOTALS, days: [DAY('2026-11-29', 0, 0)], today: DAY('', 0, 0) } } });
  p.$('#totalsbtn').click();
  await app.flush();
  assert.equal(p.$('#totalspanel .tbar').style.width, '0%');
  assert.equal(p.$$('#totalspanel .timpact .trow')[1].children[1].textContent, '0.00.0–0.0≈ 0.0');
});

test('Usage totals estimate energy, water, and carbon from each token type, with a range for cache reads, and link the sources', async () => {
  const MIX = { today: { ...TOTALS.today, input: 0, output: 1e6, cacheRead: 4e8, cacheWrite: 2e7 },
    week: { ...TOTALS.week, input: 1e6, output: 1.3e7, cacheRead: 3.475e9, cacheWrite: 6.5e7 } };
  const p = await app.start({ storage: { 'corral.cost': false }, routes: { 'GET /api/totals': { ...TOTALS, ...MIX } } });
  p.$('#totalsbtn').click();
  await app.flush();
  const box = p.$('#totalspanel .jbody');
  assert.deepEqual([...box.querySelectorAll('.timpact .trow')].map((r) => [...r.children].map((c) => c.textContent)), [
    ['', 'Today', '7 days', 'A year at this rate'],
    ['Energy (kWh)range≈ days of a US home\'s electricity', '2713–51≈ 0.9', '19371–396≈ 6.5', '10,0703,710–20,670≈ 341'],
    ['Water (L)range≈ showers', '6733–125≈ 1.1', '476175–977≈ 8.0', '24,8119,140–50,930≈ 415'],
    ['Carbon (kg CO₂)range≈ miles driven in an average car', '9.54.6–18≈ 24', '6725–138≈ 168', '3,5041,291–7,193≈ 8,761'],
  ]);
  const [method, like] = [...box.querySelectorAll('.timpact ~ .tnote')];
  assert.deepEqual([...method.querySelectorAll('a')].map((a) => [a.href, a.target]), [
    ['https://www.simonpcouch.com/blog/2026-01-20-cc-impact/', '_blank'],
    ['https://www.theclimatebrink.com/p/the-real-energy-use-of-agentic-ai', '_blank'],
    ['https://substack.hadley.nz/p/whats-the-environmental-impact-of', '_blank'],
  ]);
  assert.match(method.textContent, /1% to 25% of an input token/);
  assert.match(method.textContent, /price-based method gives 274 kWh for these 7 days/);
  assert.match(like.textContent, /10,791 kWh a year \(EIA, 2022\)/);
});

test('the phone\'s More menu opens Search and Usage totals in sheets, and a resumed conversation opens', async () => {
  const p = await m.phone([], { routes: { 'GET /api/search': RESULTS, 'GET /api/totals': TOTALS, 'POST /api/search/resume': { id: 'w9', label: 'alpha' } } });
  p.$('#toolsbtn').click();
  assert.deepEqual([...p.$$('#genbody .menu button')].map((b) => b.textContent), ['Search every conversation', 'Usage totals by day', 'Clean up windows', 'Closed until a date', 'Scheduled Claude jobs']);
  // The spaces page (pages, Artifacts, and files by space) is a link that brings its own way back.
  assert.deepEqual([...p.$$('#genbody .menu a')].map((a) => [a.textContent, a.getAttribute('href')]), [['Spaces: pages, Artifacts, and files', '/spaces?from=m']]);
  p.button('Usage totals by day').click();
  await m.settle();
  assert.equal(p.sheetTitle(), 'Usage totals');
  assert.equal(p.$('#gen .tbig').textContent, '$194');
  assert.equal(p.$('#gen').classList.contains('tall'), false);
  p.$('#toolsbtn').click();
  p.button('Search every conversation').click();
  assert.equal(p.sheetTitle(), 'Search every conversation');
  // A search sheet keeps its box near the top of the screen, above the keyboard.
  assert.equal(p.$('#gen').classList.contains('tall'), true);
  assert.equal(p.$('#genbody').firstChild.firstChild.className, 'tsearch');
  const input = p.$('#gen input.tsearch');
  input.value = 'walrus';
  input.dispatchEvent(new p.window.KeyboardEvent('keydown', { key: 'Enter' }));
  await m.settle();
  assert.equal(p.$$('#gen .tresult').length, 6);
  p.$('#gen .tresult .tbtns button').click();
  await m.settle();
  assert.equal(p.$('#gen').hidden, true);
});

const HOUR = 3600000;
const WINDOWS = { windows: [
  { id: 'w1', label: 'old talk', space: 'sp1', cwd: '/Users/me/repos/alpha', claude: true, status: 'idle', last: NOW - 10 * 24 * HOUR, used: 172000 },
  { id: 'w2', label: 'busy talk', space: null, cwd: '/x', claude: true, status: 'busy', last: NOW - 5 * 24 * HOUR, used: null },
  { id: 'w3', label: 'old shell', space: null, cwd: '/x', claude: false, status: null, last: NOW - 30 * HOUR, used: null },
  { id: 'w4', label: 'new', space: null, cwd: '/x', claude: true, status: 'idle', last: NOW - HOUR, used: 5000 },
] };
const cleanRows = (root) => [...root.querySelectorAll('.tresult')].map((r) => [r.querySelector('.ttitle').textContent, r.querySelector('.tmeta').textContent,
  [...r.querySelectorAll('.tbtns button')].map((b) => `${b.textContent}${b.disabled ? ' (off)' : ''}`).join(', ')]);

test('Clean up lists windows not used for 3 days, oldest first, and other spans on request', async () => {
  const p = await app.start({ routes: { 'GET /api/cleanup': WINDOWS } });
  p.$('#cleanbtn').click();
  await app.flush();
  const box = p.$('#cleanpanel .jbody');
  assert.equal(p.$('#cleanpanel .jhead b').textContent, 'Clean up windows');
  assert.deepEqual(cleanRows(box), [
    ['old talk', '~/repos/alpha · not used for 10 days · 172k tokens of context', 'Park (/clear), Close…'],
    ['busy talk', '/x · not used for 5 days · Claude Code', 'Park (/clear) (off), Close…'],
  ]);
  assert.equal(box.querySelectorAll('.tnote')[1].textContent, '2 of 4 windows. 2 used more recently are not listed.');
  const pick = (t) => [...box.querySelectorAll('.tbtns button')].find((b) => b.textContent === t);
  assert.equal(pick('3 days').disabled, true);
  pick('1 day').click();
  await app.flush();
  assert.deepEqual(cleanRows(box).map((r) => r[0]), ['old talk', 'busy talk', 'old shell']);
  assert.equal(cleanRows(box)[2][1], '/x · not used for 30 h · shell');
  assert.equal(box.querySelectorAll('.tnote')[1].textContent, '3 of 4 windows. 1 used more recently is not listed.');
  pick('14 days').click();
  await app.flush();
  assert.equal(box.querySelectorAll('.tnote')[1].textContent, 'Every window was used in the last 14 days.');
  p.api.routes['GET /api/cleanup'] = { windows: [WINDOWS.windows[3]] };
  pick('1 day').click();
  await app.flush();
  assert.equal(box.querySelectorAll('.tnote')[1].textContent, 'Every window was used in the last 1 day.');
  p.api.routes['GET /api/cleanup'] = { windows: [WINDOWS.windows[0]] };
  pick('7 days').click();
  await app.flush();
  assert.equal(box.querySelectorAll('.tnote')[1].textContent, '1 of 1 windows.');
  p.api.routes['GET /api/cleanup'] = new Error('offline');
  pick('3 days').click();
  await app.flush();
  assert.match(box.textContent, /^Could not list the windows: /);
});

test('Park types /clear and lists again; the second button press ends a window; failures say why', async () => {
  const p = await app.start({ routes: { 'GET /api/cleanup': WINDOWS, 'POST /api/sessions/w1/park': { typed: true }, 'DELETE /api/sessions/w1': { ok: true } } });
  app.fire(p.doc.body, 'keydown', { key: 'k', metaKey: true, bubbles: true });
  p.$('#palette input').value = 'clean up';
  app.fire(p.$('#palette input'), 'input');
  app.fire(p.$('#palette input'), 'keydown', { key: 'Enter' });
  await app.flush();
  const box = p.$('#cleanpanel .jbody');
  const btn = (t) => [...box.querySelectorAll('.tresult')[0].querySelectorAll('button')].find((b) => b.textContent === t);
  btn('Park (/clear)').click();
  await app.flush();
  assert.equal(p.api.called('POST', '/api/sessions/w1/park').length, 1);
  assert.equal(p.toast(), 'Typed /clear in old talk.');
  assert.equal(p.api.called('GET', '/api/cleanup').length, 2);
  btn('Close…').click();
  assert.equal(p.api.called('DELETE', '/api/sessions/w1').length, 0);
  assert.equal(btn('Close it: sure?').className, 'danger');
  btn('Close it: sure?').click();
  await app.flush();
  assert.equal(p.api.called('DELETE', '/api/sessions/w1').length, 1);
  assert.equal(p.toast(), 'Closed old talk.');
  p.api.routes['POST /api/sessions/w1/park'] = p.api.reply(409, { error: 'Claude is not idle in that window' });
  p.api.routes['DELETE /api/sessions/w1'] = p.api.reply(404, { error: 'no such session' });
  btn('Park (/clear)').click();
  await app.flush();
  assert.equal(p.toast(), 'Could not park it: Claude is not idle in that window');
  assert.equal(btn('Park (/clear)').disabled, false);
  btn('Close…').click();
  btn('Close it: sure?').click();
  await app.flush();
  assert.equal(p.toast(), 'Could not close it: no such session');
  assert.equal(btn('Close it: sure?').disabled, false);
});

test('the phone\'s Clean up asks for the window list again after a change', async () => {
  const p = await m.phone([], { routes: { 'GET /api/cleanup': WINDOWS, 'DELETE /api/sessions/w1': { ok: true } } });
  p.$('#toolsbtn').click();
  p.button('Clean up windows').click();
  await m.settle();
  assert.equal(p.sheetTitle(), 'Clean up windows');
  const before = p.api.called('GET', '/api/overview').length;
  const btn = p.$$('#gen .tresult button').find((b) => b.textContent === 'Close…');
  btn.click();
  btn.click();
  await m.settle();
  assert.ok(p.api.called('GET', '/api/overview').length > before);
});
