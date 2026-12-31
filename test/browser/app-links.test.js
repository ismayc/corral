// public/app.js with public/spacelinks.js: a space's Artifacts, Tailnet pages, and files in a menu on the Mac
// page, from a window's name and from the space's ⋯ menu.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, stop, space, session, flush } = require('../helpers/app');

test.afterEach(stop);

const herdr = (...ids) => ({ 'GET /api/herdr': { available: true, spaces: ids.map((id) => space(id)) } });
const LINKS = { root: '/Users/me/repos/alpha', items: [
  { kind: 'tailnet', href: 'https://mac.tail1.ts.net:8443/', label: 'Corral', at: 0 },
  { kind: 'artifact', href: 'https://claude.ai/artifact/AbC', label: null, at: 0 },
  { kind: 'artifact', href: 'https://claude.ai/artifact/XyZ', label: 'Rower day', at: 0 },
  { kind: 'file', href: 'out/report.html', label: 'out/report.html', at: 0 },
] };

async function withWindow(routes = {}, win = session('n1', { label: 'alpha', space: 'alpha' })) {
  const p = await start({ routes: { ...herdr('alpha'), 'POST /api/sessions': win, 'GET /api/space-use/links': LINKS, ...routes } });
  p.row('alpha').click();
  await flush();
  return p;
}

test('a click on a window\'s name lists its space\'s Artifacts, Tailnet pages, and files under the name', async () => {
  const opened = [];
  const p = await withWindow({
    'POST /api/open': (r) => { opened.push(r.body); return opened.length === 1 ? { ok: true } : { error: 'macOS could not open it' }; },
  });
  const name = p.$('.win .title .tn');
  assert.ok(name.classList.contains('haslinks'));
  assert.match(name.title, /Artifacts/);
  name.click();
  await flush();
  const m = p.$('.catmenu.linksmenu');
  assert.ok(m, 'the menu stays open after the click that opened it');
  assert.equal(m.querySelector('.mhead').textContent, 'Artifacts, pages, and files in alpha');
  assert.deepEqual(p.api.called('GET', '/api/space-use/links').map((c) => c.query), [{ space: 'alpha' }]);
  assert.deepEqual([...m.querySelectorAll('h3')].map((h) => h.textContent), ['Artifacts', 'Tailnet pages', 'Files Claude made']);
  assert.deepEqual([...m.querySelectorAll('a')].map((a) => [a.textContent, a.target]), [['Artifact AbC', '_blank'], ['Rower day', '_blank'], ['Corral', '_blank']]);
  const open = [...m.querySelectorAll('button')].find((b) => b.textContent === 'Open on Mac');
  open.click();
  await flush();
  assert.deepEqual(opened, [{ space: 'alpha', path: 'out/report.html', app: 'system' }]);
  assert.equal(p.toast(), 'Opened out/report.html on the Mac.');
  assert.ok(p.$('.catmenu.linksmenu'), 'a click inside the menu leaves it open');
  open.click();
  await flush();
  assert.equal(p.toast(), 'out/report.html did not open: macOS could not open it');
  p.api.routes['POST /api/open'] = new Error('offline');
  open.click();
  await flush();
  assert.equal(p.toast(), 'out/report.html did not open: Could not reach Corral.');
  p.doc.body.click(); // a click elsewhere closes it
  assert.equal(p.$('.catmenu'), null);
});

test('the menu says when a space\'s conversations name nothing', async () => {
  const p = await withWindow({ 'GET /api/space-use/links': { root: '/x', items: [] } });
  p.$('.win .title .tn').click();
  await flush();
  assert.equal(p.$('.catmenu .links').textContent, 'No Tailnet pages, Artifacts, or files in this project\'s conversations.');
});

test('a window with no space has a plain name', async () => {
  const p = await withWindow({}, session('n1', { label: 'alpha', space: null }));
  const name = p.$('.win .title .tn');
  assert.equal(name.textContent, 'alpha');
  assert.ok(!name.classList.contains('haslinks'));
  name.click();
  await flush();
  assert.equal(p.$('.catmenu'), null);
});

test('the ⋯ menu turns into the list in place', async () => {
  const p = await start({ routes: { ...herdr('alpha'), 'GET /api/space-use/links': { __reply: true, status: 502, body: { error: 'herdr not reachable' } } } });
  p.row('alpha').querySelector('.more').click();
  p.$$('.catmenu button').find((b) => b.textContent === 'Artifacts, pages, and files…').click();
  await flush();
  const m = p.$('.catmenu.linksmenu');
  assert.ok(m);
  assert.equal(m.querySelector('.mhead').textContent, 'Artifacts, pages, and files in alpha');
  assert.equal(m.querySelector('.links').textContent, 'The links could not be read (herdr not reachable).');
});
