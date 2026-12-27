// Spaces made in herdr after the page loaded: picked up every 10 seconds or on ↻, and announced when they
// land in Uncategorized while there are groups to file them in.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, stop, space, dt, fire, flush } = require('../helpers/app');

test.afterEach(stop);

const R = (id) => `/Users/me/repos/${id}`;
const answer = (...list) => ({ available: true, spaces: list.map((s) => (typeof s === 'string' ? space(s) : s)) });
const WORK = (assign = {}) => ({ 'GET /api/categories': { version: 1, categories: [{ name: 'Work', collapsed: false }], uncatCollapsed: false, assign }, 'POST /api/categories': (req) => req.body });
const header = (p, name) => p.$$('#spaces .sec.cat').find((h) => h.querySelector('.cn').textContent === name);
const fresh = (p) => p.$$('#spaces .space.fresh').map((d) => d.dataset.id);
const poll = async (p) => { p.tick(10000); await flush(); };

// The group prompt for a new space: its question, or null when it is not showing.
const ask = (p) => (p.$('#catask').hidden ? null : p.$('#catask .q').textContent);
const askPick = (p, name) => { const sel = p.$('#catask select'); sel.value = name; fire(sel, 'change'); };
const askOptions = (p) => [...p.$('#catask select').options].map((o) => o.textContent);
const GROUPS = (assign) => ({
  'GET /api/categories': { version: 1, categories: ['Sports', 'Teaching', 'Home'].map((name) => ({ name, collapsed: false })), uncatCollapsed: false, assign },
  'POST /api/categories': (req) => req.body,
});

test('a space made in herdr shows up on the next check, marked new, and Corral asks for its group', async () => {
  const p = await start({ routes: { 'GET /api/herdr': answer('a', 'b'), ...WORK({ [R('a')]: 'Work' }) } });
  assert.deepEqual(fresh(p), [], 'the spaces already there at load are not new');
  assert.equal(ask(p), null, 'nor asked about');
  p.api.routes['GET /api/herdr'] = answer('a', 'b', 'c');
  await poll(p);
  assert.deepEqual(p.secs(), ['▾ Work 1', '▾ Uncategorized 2']);
  assert.deepEqual(fresh(p), ['c']);
  assert.equal(ask(p), 'New space c: which group should it go in?');
  assert.equal(p.$('#catask .yes'), null, 'no guess, so no Yes button');
  assert.deepEqual(askOptions(p), ['Choose a group...', 'Work']);
  // Filed in a group by drag, it is no longer new, and the prompt goes.
  fire(header(p, 'Work'), 'drop', { dataTransfer: dt({ 'text/x-corral-space': 'c' }) });
  assert.deepEqual(fresh(p), []);
  assert.equal(ask(p), null);
});

test('the guess is the group of the nearest parent folder, and Yes files it there', async () => {
  const p = await start({ routes: { 'GET /api/herdr': answer('a'), ...GROUPS({ [R('hoops')]: 'Sports', '/Users/me/repos': 'Home' }) } });
  const study = space('rebound-study', { root: R('hoops/rebound-study'), cwd: R('hoops/rebound-study') });
  p.api.routes['GET /api/herdr'] = answer('a', study);
  await poll(p);
  assert.equal(ask(p), 'New space rebound-study: put it in Sports? Its parent folder hoops is there.');
  assert.equal(p.$('#catask .yes').textContent, 'Yes, Sports');
  assert.deepEqual(askOptions(p), ['Another group...', 'Teaching', 'Home'], 'the guess is not offered twice');
  p.$('#catask .yes').click();
  assert.equal(ask(p), null);
  assert.equal(p.toast(), 'Moved rebound-study to Sports');
  p.tick(250);
  await flush();
  assert.equal(p.api.called('POST', '/api/categories').at(-1).body.assign[R('hoops/rebound-study')], 'Sports');
});

test('the repos folder itself is no parent to guess from; then shared words decide, rarer words counting more', async () => {
  const assign = { '/Users/me/repos': 'Home', [R('nba-trivia')]: 'Sports', [R('nba-starters')]: 'Sports', [R('course-tools')]: 'Teaching', [R('home-tools')]: 'Home' };
  const p = await start({ routes: { 'GET /api/herdr': answer('a'), ...GROUPS(assign) } });
  p.api.routes['GET /api/herdr'] = answer('a', 'nba-course-picks');
  await poll(p);
  // "nba" is only in Sports (1 point); "course" only in Teaching (1 point); a tie is no guess.
  assert.equal(ask(p), 'New space nba-course-picks: which group should it go in?');
  p.$$('#catask button').find((b) => b.textContent === 'Not now').click();
  p.api.routes['GET /api/herdr'] = answer('a', 'nba-course-picks', 'nba-tools');
  await poll(p);
  // "nba" (Sports, 1) beats "tools" (Teaching and Home, half each); the shorter or common words do not count.
  assert.equal(ask(p), 'New space nba-tools: put it in Sports? Its name shares "nba" with nba-trivia.');
});

test('a folder filed under a group that no longer exists gives no guess', async () => {
  const p = await start({ routes: { 'GET /api/herdr': answer('a'), ...GROUPS({ [R('nba-trivia')]: 'Gone', [R('hoops')]: 'Gone' }) } });
  const study = space('nba-study', { root: R('hoops/nba-study'), cwd: R('hoops/nba-study') });
  p.api.routes['GET /api/herdr'] = answer('a', study);
  await poll(p);
  assert.equal(ask(p), 'New space nba-study: which group should it go in?');
});

test('Not now leaves the space marked new and moves to the next; a pick from the list files it', async () => {
  const p = await start({ routes: { 'GET /api/herdr': answer('a'), ...GROUPS({}) } });
  p.api.routes['GET /api/herdr'] = answer('a', 'b', 'c');
  p.$('#refresh').click();
  await flush();
  assert.equal(ask(p), 'New space b (1 of 2): which group should it go in?');
  p.$$('#catask button').find((b) => b.textContent === 'Not now').click();
  assert.deepEqual(fresh(p), ['b', 'c']);
  assert.equal(ask(p), 'New space c: which group should it go in?');
  askPick(p, 'Teaching');
  assert.equal(ask(p), null);
  assert.deepEqual(fresh(p), ['b']);
  assert.equal(p.toast(), 'Moved c to Teaching');
  // A choice of nothing does nothing.
  p.api.routes['GET /api/herdr'] = answer('a', 'b', 'c', 'd');
  await poll(p);
  askPick(p, '');
  assert.equal(ask(p), 'New space d: which group should it go in?');
});

test('a later check keeps the prompt as it is, and a space that left or was filed elsewhere is skipped', async () => {
  const p = await start({ routes: { 'GET /api/herdr': answer('a'), ...GROUPS({}) } });
  p.api.routes['GET /api/herdr'] = answer('a', 'b', 'c');
  await poll(p);
  const sel = p.$('#catask select');
  p.api.routes['GET /api/herdr'] = answer('a', 'b', 'c', 'e');
  await poll(p);
  assert.equal(p.$('#catask select'), sel, 'the prompt was not redrawn');
  assert.equal(ask(p), 'New space b (1 of 2): which group should it go in?', 'the count is as first drawn');
  // b closes in herdr, and c is filed from its menu: the prompt goes on to e.
  p.api.routes['GET /api/herdr'] = answer('a', 'c', 'e');
  p.api.routes['GET /api/categories'].assign = {};
  await poll(p);
  assert.equal(ask(p), 'New space c (1 of 2): which group should it go in?');
  fire(header(p, 'Home'), 'drop', { dataTransfer: dt({ 'text/x-corral-space': 'c' }) });
  assert.equal(ask(p), 'New space e: which group should it go in?');
});

test('with no groups, a new space just appears; nothing is asked', async () => {
  const p = await start({ routes: { 'GET /api/herdr': answer('a') } });
  p.api.routes['GET /api/herdr'] = answer('a', 'b');
  await poll(p);
  assert.deepEqual(p.rowNames(), ['a', 'b']);
  assert.deepEqual(fresh(p), []);
  assert.equal(ask(p), null);
});

test('when herdr did not answer at load, its first answer sets what counts as new', async () => {
  const p = await start({ routes: { 'GET /api/herdr': { available: false, spaces: [], error: 'refused' }, ...WORK() } });
  p.api.routes['GET /api/herdr'] = answer('a', 'b');
  p.$('#refresh').click();
  await flush();
  assert.deepEqual(p.rowNames(), ['a', 'b']);
  assert.deepEqual(fresh(p), []);
  assert.equal(ask(p), null);
});

test('a check with nothing new only updates the status dots, and a failed check changes nothing', async () => {
  const p = await start({ routes: { 'GET /api/herdr': answer('a', 'b') } });
  const row = p.row('a');
  p.api.routes['GET /api/herdr'] = answer(space('a', { status: 'working' }), 'b');
  await poll(p);
  assert.equal(p.row('a'), row, 'the row was kept, not rebuilt');
  assert.ok(row.querySelector('.dot').classList.contains('working'));
  p.api.routes['GET /api/herdr'] = { available: false, spaces: [], error: 'timed out' };
  await poll(p);
  assert.deepEqual(p.rowNames(), ['a', 'b']);
  p.api.routes['GET /api/herdr'] = new Error('offline');
  await poll(p);
  assert.deepEqual(p.rowNames(), ['a', 'b']);
});

test('a renamed or closed space redraws the list', async () => {
  const p = await start({ routes: { 'GET /api/herdr': answer('a', 'b') } });
  p.api.routes['GET /api/herdr'] = answer(space('a', { label: 'alpha' }));
  await poll(p);
  assert.deepEqual(p.rowNames(), ['alpha']);
});

test('the check waits while the page is hidden', async () => {
  const p = await start({ routes: { 'GET /api/herdr': answer('a') } });
  Object.defineProperty(p.doc, 'hidden', { configurable: true, value: true });
  await poll(p);
  assert.equal(p.api.called('GET', '/api/herdr').length, 1);
});
