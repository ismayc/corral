const test = require('node:test');
const assert = require('node:assert/strict');
const { start, stop, space, flush, fire } = require('../helpers/app');

test.afterEach(stop);

// The Mac page's space menu: Rename space… checks a new name (GET /api/spaces/rename), then renames the space and
// its folder (POST), with the GitHub repo too when its box is ticked.
const PLAN = (q, extra = {}) => ({ space: q.space, root: `/Users/me/repos/${q.space}`, to: `/Users/me/repos/${q.name}`, name: q.name, label: q.space, folder: true, windows: 1, conversations: [], github: null, blockers: [], notes: [], ...extra });
async function page(routes = {}, spaces = [space('a'), space('loose', { root: null })]) {
  return start({ routes: {
    'GET /api/herdr': { available: true, spaces },
    'GET /api/categories': { version: 1, categories: [], uncatCollapsed: false, assign: {} },
    'GET /api/spaces/rename': (req) => PLAN(req.query),
    'POST /api/spaces/rename': (req) => ({ ok: true, root: `/Users/me/repos/${req.body.name}`, label: req.body.name, space: 'a2', github: null, warnings: [] }),
    ...routes,
  } });
}
const items = (p) => p.$$('.catmenu button').map((b) => b.textContent);
const pick = (p, text) => p.$$('.catmenu button').find((b) => b.textContent === text).click();
const open = (p, name = 'a') => { p.row(name).querySelector('.more').click(); pick(p, 'Rename space…'); return p.$('.catmenu input'); };
const type = (inp, text) => { inp.value = text; fire(inp, 'input'); };
const notes = (p) => p.$$('.catmenu p.tnote').map((n) => n.textContent);
const key = (inp, k) => inp.dispatchEvent(new inp.ownerDocument.defaultView.KeyboardEvent('keydown', { key: k, bubbles: true }));

test('Rename space is offered for a space with a folder, and opens a name box with the current name', async () => {
  const p = await page();
  p.row('loose').querySelector('.more').click();
  assert.equal(items(p).includes('Rename space…'), false);
  const inp = open(p);
  assert.equal(p.$('.catmenu .mhead').textContent, 'Rename a');
  assert.deepEqual([inp.value, p.doc.activeElement, inp.selectionStart, inp.selectionEnd], ['a', inp, 0, 1]);
  assert.match(notes(p)[0], /^The folder becomes ~\/repos\/a\. The space closes and opens again/);
  type(inp, '  ');
  assert.match(notes(p)[0], /^The folder becomes ~\/repos\/…\./);
  assert.deepEqual(items(p), ['Check', 'Cancel']);
  pick(p, 'Cancel');
  assert.equal(p.$('.catmenu'), null);
});

test('Check shows what the rename does, then Rename renames and reports it', async () => {
  const p = await page({
    'GET /api/spaces/rename': (req) => PLAN(req.query, { notes: ['.venv names the old path.'], github: { owner: 'me', repo: 'a', url: 'x' } }),
    'POST /api/spaces/rename': (req) => ({ ok: true, label: req.body.name, github: 'me/new', warnings: ['Set origin by hand.'] }),
  });
  const inp = open(p);
  type(inp, 'new');
  pick(p, 'Check');
  assert.equal(notes(p).at(-1), 'Checking…');
  await flush();
  assert.deepEqual(p.api.called('GET', '/api/spaces/rename').map((c) => c.query), [{ space: 'a', name: 'new' }]);
  assert.equal(notes(p).at(-1), '.venv names the old path.');
  assert.equal(p.$('.catmenu label').textContent, ' Also rename the GitHub repo me/a to me/new (private)');
  assert.deepEqual([items(p)[0], p.doc.activeElement.textContent], ['Rename', 'Rename']);
  p.$('.catmenu label input').checked = true;
  pick(p, 'Rename');
  assert.equal(notes(p).at(-1), 'Renaming…');
  assert.equal(inp.disabled, true);
  await flush();
  assert.deepEqual(p.api.called('POST', '/api/spaces/rename').map((c) => c.body), [{ space: 'a', name: 'new', github: true }]);
  assert.equal(p.$('.catmenu'), null);
  assert.equal(p.toast(), 'Renamed a to new (GitHub: me/new). Set origin by hand.');
});

test('Enter checks and then renames; typing again goes back to Check; Esc closes', async () => {
  const p = await page();
  let inp = open(p);
  type(inp, 'b');
  key(inp, 'Enter');
  key(inp, 'Enter'); // the button is off while it checks
  await flush();
  assert.equal(p.api.called('GET', '/api/spaces/rename').length, 1);
  assert.equal(items(p)[0], 'Rename');
  type(inp, 'c');
  assert.deepEqual([items(p)[0], p.$('.catmenu label')], ['Check', null]);
  key(inp, 'x');
  key(inp, 'Enter');
  await flush();
  key(inp, 'Enter');
  await flush();
  assert.deepEqual(p.api.called('POST', '/api/spaces/rename').map((c) => c.body), [{ space: 'a', name: 'c', github: false }]);
  assert.equal(p.toast(), 'Renamed a to c.');
  inp = open(p);
  key(inp, 'Escape');
  assert.equal(p.$('.catmenu'), null);
});

test('a name the server refuses, what blocks it, and a folder with the name already are shown; Rename stays off', async () => {
  let reply = { error: 'A name uses letters.' };
  const p = await page({ 'GET /api/spaces/rename': () => reply });
  const inp = open(p);
  type(inp, 'x y');
  pick(p, 'Check');
  await flush();
  assert.deepEqual(p.$$('.catmenu p.terr').map((n) => n.textContent), ['A name uses letters.']);
  assert.equal(items(p)[0], 'Check');
  reply = PLAN({ space: 'a', name: 'b' }, { blockers: ['Claude is working.'] });
  pick(p, 'Check');
  await flush();
  assert.deepEqual(p.$$('.catmenu p.terr').map((n) => n.textContent), ['Claude is working.']);
  assert.equal(p.$$('.catmenu button')[0].disabled, true);
  reply = PLAN({ space: 'a', name: 'A' }, { folder: false });
  type(inp, 'A');
  pick(p, 'Check');
  await flush();
  assert.equal(notes(p).at(-1), 'The folder has this name already, so only the space\'s name changes.');
  reply = new Error('offline');
  type(inp, 'q');
  pick(p, 'Check');
  await flush();
  assert.deepEqual(p.$$('.catmenu p.terr').map((n) => n.textContent), ['Could not reach Corral.']);
});

test('an answer to a name typed over while it checked is dropped', async () => {
  let inp;
  const p = await page({ 'GET /api/spaces/rename': (req) => { inp.value = 'other'; return PLAN(req.query); } });
  inp = open(p);
  type(inp, 'b');
  pick(p, 'Check');
  await flush();
  assert.deepEqual([notes(p).at(-1), items(p)[0]], ['Checking…', 'Check']);
});

test('a rename that fails, or never reaches Corral, says why', async () => {
  let p = await page({ 'POST /api/spaces/rename': { error: 'herdr could not close the space' } });
  let inp = open(p);
  type(inp, 'b');
  pick(p, 'Check');
  await flush();
  pick(p, 'Rename');
  await flush();
  assert.equal(p.toast(), 'Could not rename a: herdr could not close the space');
  stop();
  p = await page({ 'POST /api/spaces/rename': new Error('offline') });
  inp = open(p);
  type(inp, 'b');
  pick(p, 'Check');
  await flush();
  pick(p, 'Rename');
  await flush();
  assert.equal(p.toast(), 'Could not rename a: Could not reach Corral.');
});
