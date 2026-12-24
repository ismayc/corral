const test = require('node:test');
const assert = require('node:assert/strict');
const { start, stop, space, fire, flush } = require('../helpers/app');

test.afterEach(stop);

const MIN = 60000;
const proj = (label, extra = {}) => ({ root: `/Users/me/old/${label}`, label, open: false, exists: true, lastSeen: Date.now() - 5 * MIN, ...extra });
const rows = (p) => p.$$('#inactive .proj').map((r) => `${r.querySelector('.name').textContent} | ${r.querySelector('.ago').textContent}`);

test('inactive projects are listed with how long ago they were seen', async () => {
  const now = Date.now();
  const p = await start({ routes: { 'GET /api/projects': { projects: [
    proj('fresh', { lastSeen: now - 10000 }),
    proj('mins', { lastSeen: now - 5 * MIN }),
    proj('hours', { lastSeen: now - 3 * 60 * MIN }),
    proj('days', { lastSeen: now - 72 * 60 * MIN }),
    proj('live', { open: true }),
  ] } } });
  assert.equal(p.$('#inactive .sec').textContent, '▾ Inactive projects (4)');
  assert.deepEqual(rows(p), ['fresh | just now', 'mins | 5 min ago', 'hours | 3 hr ago', 'days | 3 days ago']);
  const r = p.$('#inactive .proj');
  assert.equal(r.title, '/Users/me/old/fresh');
  assert.equal(r.querySelector('button').disabled, false);
});

test('a project whose folder is gone is marked and cannot be reopened', async () => {
  const p = await start({ routes: { 'GET /api/projects': { projects: [proj('gone', { exists: false })] } } });
  const r = p.$('#inactive .proj');
  assert.equal(r.className, 'proj gone');
  assert.equal(r.title, '/Users/me/old/gone (folder no longer exists)');
  assert.equal(r.querySelector('button').disabled, true);
});

test('no inactive projects, or a ledger that fails to load, shows nothing', async () => {
  let p = await start({ routes: { 'GET /api/projects': { projects: [proj('live', { open: true })] } } });
  assert.equal(p.$('#inactive').textContent, '');
  p = await start({ routes: { 'GET /api/projects': new Error('offline') } });
  assert.equal(p.$('#inactive').textContent, '');
});

test('the heading folds the list and remembers it', async () => {
  const p = await start({ routes: { 'GET /api/projects': { projects: [proj('one')] } } });
  p.$('#inactive .sec').click();
  assert.equal(p.$('#inactive .sec').textContent, '▸ Inactive projects (1)');
  assert.equal(p.$$('#inactive .proj').length, 0);
  assert.equal(p.store('corral.inactiveOpen'), false);
  p.$('#inactive .sec').click();
  assert.equal(p.$$('#inactive .proj').length, 1);
});

test('a folded list stays folded on the next load', async () => {
  const p = await start({ storage: { 'corral.inactiveOpen': false }, routes: { 'GET /api/projects': { projects: [proj('one')] } } });
  assert.equal(p.$('#inactive .sec').textContent, '▸ Inactive projects (1)');
});

test('the search box filters inactive projects by name or folder', async () => {
  const p = await start({ routes: { 'GET /api/projects': { projects: [proj('Alpha'), proj('beta', { root: '/srv/ALPHA-two' })] } } });
  p.$('#filter').value = 'alpha';
  fire(p.$('#filter'), 'input');
  assert.equal(p.$$('#inactive .proj').length, 2);
  p.$('#filter').value = 'srv';
  fire(p.$('#filter'), 'input');
  assert.deepEqual(rows(p).map((r) => r.split(' ')[0]), ['beta']);
  p.$('#filter').value = 'zzz';
  fire(p.$('#filter'), 'input');
  assert.equal(p.$('#inactive .note').textContent, 'No match.');
  assert.equal(p.$('#inactive .sec').textContent, '▾ Inactive projects (2)');
});

test('a search shows matching inactive projects even when the list is folded', async () => {
  const p = await start({ storage: { 'corral.inactiveOpen': false }, routes: { 'GET /api/projects': { projects: [proj('Alpha'), proj('beta')] } } });
  assert.equal(p.$$('#inactive .proj').length, 0);
  p.$('#filter').value = 'alp';
  fire(p.$('#filter'), 'input');
  assert.deepEqual(rows(p).map((r) => r.split(' ')[0]), ['Alpha']);
  assert.equal(p.$('#inactive .sec').textContent, '▸ Inactive projects (2)');
  p.$('#filter').value = '';
  fire(p.$('#filter'), 'input');
  assert.equal(p.$$('#inactive .proj').length, 0);
});

test('Reopen asks herdr for a space, reloads the sidebar, and opens the space\'s window at once', async () => {
  const p = await start({ routes: { 'GET /api/projects': { projects: [proj('one')] }, 'POST /api/projects/reopen': { ok: true }, 'POST /api/sessions': (req) => ({ id: 'w1', label: req.body.label, space: req.body.space, cwd: req.body.cwd }) } });
  p.api.routes['GET /api/herdr'] = { available: true, spaces: [space('one', { root: '/Users/me/old/one' })] };
  p.api.routes['GET /api/projects'] = { projects: [proj('one', { open: true })] };
  const re = p.$('#inactive .proj button');
  assert.equal(re.title, 'Create a herdr space for this folder');
  re.click();
  assert.equal(re.disabled, true);
  assert.equal(re.textContent, '...');
  await flush();
  assert.deepEqual(p.api.called('POST', '/api/projects/reopen')[0].body, { root: '/Users/me/old/one' });
  assert.deepEqual(p.rowNames(), ['one']);
  assert.equal(p.$('#inactive').textContent, '');
  assert.deepEqual(p.api.called('POST', '/api/sessions').map((c) => c.body), [{ cwd: '/Users/me/repos/one', label: 'one', space: 'one', agent: 'claude' }]);
});

test('Reopen from a search empties the search, and a space that does not show up opens nothing', async () => {
  const p = await start({ routes: { 'GET /api/projects': { projects: [proj('one'), proj('two')] }, 'POST /api/projects/reopen': { ok: true }, 'POST /api/sessions': (req) => ({ id: 'w1', label: req.body.label, space: req.body.space, cwd: req.body.cwd }) } });
  p.$('#filter').value = 'one';
  fire(p.$('#filter'), 'input');
  p.api.routes['GET /api/herdr'] = { available: true, spaces: [space('one', { root: '/Users/me/old/one' })] };
  p.$('#inactive .proj button').click();
  await flush();
  assert.equal(p.$('#filter').value, '');
  assert.equal(p.api.called('POST', '/api/sessions').length, 1);
  p.api.routes['GET /api/projects'] = { projects: [proj('one', { open: true }), proj('two')] };
  await flush();
  p.api.routes['GET /api/herdr'] = { available: true, spaces: [space('one', { root: '/Users/me/old/one' })] };
  [...p.$$('#inactive .proj')].find((r) => r.querySelector('.name').textContent === 'two').querySelector('button').click();
  await flush();
  assert.equal(p.api.called('POST', '/api/sessions').length, 1, 'herdr did not list the space yet');
});

test('a failed Reopen says Failed and gives the reason on hover', async () => {
  const p = await start({ routes: { 'GET /api/projects': { projects: [proj('one')] }, 'POST /api/projects/reopen': { __reply: true, status: 500, body: { error: 'herdr said no' } } } });
  const re = p.$('#inactive .proj button');
  re.click();
  await flush();
  assert.equal(re.textContent, 'Failed');
  assert.equal(re.title, 'herdr said no');
  assert.equal(p.$('#inactive .proj .name').title, 'herdr said no');
  assert.equal(p.api.called('GET', '/api/herdr').length, 1);
});

test('the x forgets a project and reloads the list', async () => {
  const p = await start({ routes: { 'GET /api/projects': { projects: [proj('one'), proj('two')] }, 'POST /api/projects/forget': { ok: true } } });
  p.api.routes['GET /api/projects'] = { projects: [proj('two')] };
  const fg = p.$$('#inactive .proj button')[1];
  assert.equal(fg.textContent, '×');
  fg.click();
  await flush();
  assert.deepEqual(p.api.called('POST', '/api/projects/forget')[0].body, { root: '/Users/me/old/one' });
  assert.deepEqual(rows(p).map((r) => r.split(' ')[0]), ['two']);
});

// ---- New repos: made in the repos folder lately, with no herdr space yet ----
const repo = (label, extra = {}) => ({ root: `/Users/me/repos/${label}`, label, born: Date.now() - 3 * MIN, ...extra });
const repoRows = (p) => p.$$('#inactive .newrepo').map((r) => `${r.querySelector('.name').textContent} | ${r.querySelector('.ago').textContent}`);

test('new repos are listed above the inactive projects, with when they were made', async () => {
  const p = await start({ routes: { 'GET /api/projects': { projects: [proj('one')], newRepos: [repo('dance'), repo('quiz', { born: Date.now() - 3 * 60 * MIN })], reposDir: '~/repos' } } });
  assert.deepEqual(p.$$('#inactive .sec').map((h) => h.textContent), ['New in ~/repos (2)', '▾ Inactive projects (1)']);
  assert.deepEqual(repoRows(p), ['dance | 3 min ago', 'quiz | 3 hr ago']);
  const row = p.$('#inactive .newrepo');
  assert.equal(row.title, '/Users/me/repos/dance');
  assert.deepEqual([...row.querySelectorAll('button')].map((b) => [b.textContent, b.title]), [
    ['Add to herdr', 'Create a herdr space for this folder'], ['×', 'Do not list this folder here again']]);
});

test('with no new repos the section is left out', async () => {
  const p = await start({ routes: { 'GET /api/projects': { projects: [], newRepos: [], reposDir: '~/repos' } } });
  assert.equal(p.$('#inactive').textContent, '');
});

test('Add to herdr makes the space, which then arrives in the sidebar', async () => {
  const p = await start({ routes: { 'GET /api/projects': { projects: [], newRepos: [repo('dance')], reposDir: '~/repos' }, 'POST /api/projects/reopen': { ok: true } } });
  p.api.routes['GET /api/herdr'] = { available: true, spaces: [space('dance')] };
  p.api.routes['GET /api/projects'] = { projects: [proj('dance', { open: true })], newRepos: [], reposDir: '~/repos' };
  const add = p.$('#inactive .newrepo button');
  add.click();
  assert.deepEqual([add.disabled, add.textContent], [true, '...']);
  await flush();
  assert.deepEqual(p.api.called('POST', '/api/projects/reopen')[0].body, { root: '/Users/me/repos/dance' });
  assert.deepEqual(p.rowNames(), ['dance']);
  assert.equal(p.$('#inactive').textContent, '');
});

test('a failed Add says Failed and gives the reason on hover', async () => {
  const p = await start({ routes: { 'GET /api/projects': { projects: [], newRepos: [repo('dance')], reposDir: '~/repos' }, 'POST /api/projects/reopen': { __reply: true, status: 502, body: { error: 'herdr not reachable' } } } });
  const add = p.$('#inactive .newrepo button');
  add.click();
  await flush();
  assert.deepEqual([add.textContent, add.title], ['Failed', 'herdr not reachable']);
});

test('the x hides a new repo for good and reloads the list', async () => {
  const p = await start({ routes: { 'GET /api/projects': { projects: [], newRepos: [repo('dance'), repo('quiz')], reposDir: '~/repos' }, 'POST /api/projects/hide': { ok: true } } });
  p.api.routes['GET /api/projects'] = { projects: [], newRepos: [repo('quiz')], reposDir: '~/repos' };
  p.$$('#inactive .newrepo button')[1].click();
  await flush();
  assert.deepEqual(p.api.called('POST', '/api/projects/hide')[0].body, { root: '/Users/me/repos/dance' });
  assert.deepEqual(repoRows(p).map((r) => r.split(' ')[0]), ['quiz']);
});

test('the automatic check also picks up a repo made since the page loaded', async () => {
  const p = await start({ routes: { 'GET /api/projects': { projects: [] } } });
  p.api.routes['GET /api/projects'] = { projects: [], newRepos: [repo('dance')], reposDir: '~/repos' };
  p.tick(10000);
  await flush();
  assert.deepEqual(repoRows(p), ['dance | 3 min ago']);
});

// ---- Other repos: git repos with no space that no other list shows; a search finds them ----
const other = (rel) => ({ root: `/Users/me/repos/${rel}`, label: rel.split('/').at(-1), rel });
const otherRows = (p) => p.$$('#inactive .otherrepo .name').map((n) => n.textContent);
const search = async (p, q) => { p.$('#filter').value = q; fire(p.$('#filter'), 'input'); p.tick(250); await flush(); };

test('a search lists the matching other repos below the inactive projects, fetched once per search', async () => {
  const p = await start({ routes: {
    'GET /api/projects': { projects: [proj('one')], newRepos: [], reposDir: '~/repos' },
    'GET /api/projects/other': { repos: [other('tally'), other('sports-trackers/the-nba-schedule'), other('hugo-insights')] },
  } });
  assert.equal(p.api.called('GET', '/api/projects/other').length, 0, 'no search, no fetch');
  await search(p, 'TAL');
  assert.deepEqual(p.$$('#inactive .sec').map((h) => h.textContent), ['▾ Inactive projects (1)', 'Other repos in ~/repos (1)']);
  assert.deepEqual(otherRows(p), ['tally']);
  assert.equal(p.$('#inactive .note'), null, 'a match below means no "No match." note');
  const row = p.$('#inactive .otherrepo');
  assert.equal(row.title, '/Users/me/repos/tally');
  assert.deepEqual([...row.querySelectorAll('button')].map((b) => b.textContent), ['Add to herdr']);
  await search(p, 'sports');
  assert.deepEqual(otherRows(p), ['sports-trackers/the-nba-schedule']);
  assert.equal(p.api.called('GET', '/api/projects/other').length, 1);
  await search(p, '');
  assert.deepEqual(otherRows(p), []);
  await search(p, 'hugo');
  assert.deepEqual(otherRows(p), ['hugo-insights']);
  assert.equal(p.api.called('GET', '/api/projects/other').length, 2, 'an emptied search fetches again next time');
});

test('other repos show even with no inactive projects, and no match shows no section', async () => {
  const p = await start({ routes: { 'GET /api/projects': { projects: [], reposDir: '~/repos' }, 'GET /api/projects/other': { repos: [other('tally')] } } });
  await search(p, 'tally');
  assert.deepEqual(p.$$('#inactive .sec').map((h) => h.textContent), ['Other repos in ~/repos (1)']);
  await search(p, 'zzz');
  assert.equal(p.$('#inactive').textContent, '');
});

test('a long list of other repos stops at 30 and says how many more', async () => {
  const many = Array.from({ length: 33 }, (_, i) => other(`study-${String(i).padStart(2, '0')}`));
  const p = await start({ routes: { 'GET /api/projects': { projects: [], reposDir: '~/repos' }, 'GET /api/projects/other': { repos: many } } });
  await search(p, 'study');
  assert.equal(p.$('#inactive .sec').textContent, 'Other repos in ~/repos (33)');
  assert.equal(otherRows(p).length, 30);
  assert.equal(p.$('#inactive .note').textContent, '3 more. Type more of the name.');
});

test('Add to herdr on an other repo makes the space and fetches the list again on the next search', async () => {
  const p = await start({ routes: {
    'GET /api/projects': { projects: [], reposDir: '~/repos' },
    'GET /api/projects/other': { repos: [other('tally')] },
    'POST /api/projects/reopen': { ok: true },
  } });
  await search(p, 'tal');
  p.api.routes['GET /api/herdr'] = { available: true, spaces: [space('tally')] };
  p.api.routes['GET /api/projects/other'] = { repos: [] };
  p.$('#inactive .otherrepo button').click();
  await flush();
  assert.deepEqual(p.api.called('POST', '/api/projects/reopen')[0].body, { root: '/Users/me/repos/tally' });
  assert.deepEqual(otherRows(p), []);
  await search(p, 'tall');
  assert.equal(p.api.called('GET', '/api/projects/other').length, 2);
});

test('other repos that fail to load show nothing', async () => {
  const p = await start({ routes: { 'GET /api/projects': { projects: [proj('one')] }, 'GET /api/projects/other': new Error('offline') } });
  await search(p, 'tally');
  assert.deepEqual(otherRows(p), []);
  assert.equal(p.$('#inactive .note').textContent, 'No match.');
});

test('a project closed until a date says when it comes back, has no x, and Open now brings it back', async () => {
  const at = new Date(2026, 11, 2, 8, 0).getTime();
  const p = await start({ routes: { 'GET /api/projects': { projects: [proj('held', { until: { id: 'u1', at } }), proj('plain')] }, 'POST /api/until/open': { ok: true, id: 'w1' } } });
  assert.deepEqual(rows(p), ['held | Back Dec 2, 08:00', 'plain | 5 min ago']);
  const [held, plain] = p.$$('#inactive .proj');
  assert.equal(held.className, 'proj until');
  assert.deepEqual(held.querySelectorAll('button').length, 1);
  assert.equal(plain.querySelectorAll('button')[1].textContent, '×');
  const open = held.querySelector('button');
  assert.equal(open.textContent, 'Open now');
  p.api.routes['GET /api/projects'] = { projects: [proj('plain')] };
  const before = p.api.called('GET', '/api/herdr').length;
  open.click();
  assert.equal(open.textContent, '...');
  await flush();
  assert.deepEqual(p.api.called('POST', '/api/until/open')[0].body, { id: 'u1' });
  assert.equal(p.api.called('GET', '/api/herdr').length, before + 1);
  assert.deepEqual(rows(p), ['plain | 5 min ago']);
});

test('a failed Open now says Failed and gives the reason on hover', async () => {
  const p = await start({ routes: { 'GET /api/projects': { projects: [proj('held', { until: { id: 'u1', at: Date.now() + 86400000 } })] }, 'POST /api/until/open': { __reply: true, status: 409, body: { error: 'herdr could not create the space' } } } });
  const open = p.$('#inactive .proj button');
  open.click();
  await flush();
  assert.equal(open.textContent, 'Failed');
  assert.equal(open.title, 'herdr could not create the space');
});

test('spaces closed until a date come first, soonest back at the top, then the rest by when they were seen', async () => {
  const day = (d) => new Date(2026, 11, d, 8, 0).getTime();
  const now = Date.now();
  const p = await start({ routes: { 'GET /api/projects': { projects: [
    proj('seen-now', { lastSeen: now }),
    proj('dec-2', { lastSeen: now, until: { id: 'u2', at: day(2) } }),
    proj('seen-earlier', { lastSeen: now - 5 * MIN }),
    proj('dec-1a', { lastSeen: now - 10 * MIN, until: { id: 'u1', at: day(1) } }),
    proj('dec-1b', { lastSeen: now - 20 * MIN, until: { id: 'u3', at: day(1) } }),
  ] } } });
  assert.deepEqual(p.$$('#inactive .proj .name').map((n) => n.textContent), ['dec-1a', 'dec-1b', 'dec-2', 'seen-now', 'seen-earlier']);
});
