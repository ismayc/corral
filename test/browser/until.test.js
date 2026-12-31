// Close until a date (public/tools.js): the form in the Mac page's space menu and the phone's window menu,
// and the list of closed windows in the Mac palette and the phone's More menu.
const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../helpers/app');
const m = require('../helpers/m');

test.afterEach(async () => { await m.settle(); app.stop(); });

const NOW = Date.now();
const pad = (n) => String(n).padStart(2, '0');
const dayOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const TOMORROW = dayOf(new Date(NOW + 86400000));
const AT = new Date(`${TOMORROW}T08:00`).getTime();
const ITEM = (o) => ({ id: 'u1', at: AT, label: 'prng', root: '/Users/me/repos/prng', note: 'Wait for Riya.', tries: 0, error: null, space: true, ...o });

async function mac(routes = {}) {
  return app.start({ routes: {
    'GET /api/herdr': { available: true, spaces: [app.space('a')] },
    'GET /api/categories': { version: 1, categories: [], uncatCollapsed: false, assign: {} },
    ...routes,
  } });
}
const menuButtons = (p) => p.$$('.catmenu button').map((b) => b.textContent);
const pick = (p, text) => p.$$('.catmenu button').find((b) => b.textContent === text).click();

test('the space menu closes a space until a day and time, 08:00 tomorrow unless changed', async () => {
  const p = await mac({ 'POST /api/until': (req) => ({ ...ITEM({ label: 'a' }), at: req.body.at }) });
  p.row('a').querySelector('.more').click();
  assert.deepEqual(menuButtons(p).slice(-4), ['Artifacts, pages, and files…', 'Rename space…', 'Close until a date…', 'Close space…']);
  pick(p, 'Close until a date…');
  assert.equal(p.$('.catmenu .mhead').textContent, 'Close a until…');
  const [day, time] = p.$$('.catmenu .tuntil input');
  assert.deepEqual([day.type, day.value, day.min, time.type, time.value], ['date', TOMORROW, TOMORROW, 'time', '08:00']);
  assert.match(p.$('.catmenu .tnote').textContent, /^Closes a now, with its space\. At that time Corral opens it again/);
  assert.deepEqual(menuButtons(p), ['Close until then', 'Cancel']);
  pick(p, 'Close until then');
  await app.flush();
  assert.deepEqual(p.api.called('POST', '/api/until').map((c) => c.body), [{ space: 'a', at: AT }]);
  assert.match(p.toast(), /^Closed a until \w{3}, \w{3} \d+, 8:00/);
  assert.equal(p.$('.catmenu'), null);
});

test('the form says why a close failed, asks for a day, keeps 08:00 for an empty time, and Cancel closes it', async () => {
  const p = await mac();
  p.api.routes['POST /api/until'] = p.api.reply(409, { error: 'no Claude conversation runs in that window' });
  p.row('a').querySelector('.more').click();
  pick(p, 'Close until a date…');
  const [day, time] = p.$$('.catmenu .tuntil input');
  const go = p.$$('.catmenu button').find((b) => b.textContent === 'Close until then');
  go.click();
  await app.flush();
  assert.equal(p.$('.catmenu .tnote').textContent, 'Could not close it: no Claude conversation runs in that window.');
  assert.equal(go.disabled, false);
  day.value = '';
  go.click();
  assert.equal(p.$('.catmenu .tnote').textContent, 'Pick a day.');
  day.value = TOMORROW;
  time.value = '';
  p.api.routes['POST /api/until'] = (req) => ITEM({ label: 'a', at: req.body.at });
  go.click();
  await app.flush();
  assert.equal(p.api.called('POST', '/api/until').at(-1).body.at, AT);
  p.row('a').querySelector('.more').click();
  pick(p, 'Close until a date…');
  pick(p, 'Cancel');
  assert.equal(p.$('.catmenu'), null);
});

const openPalette = async (p, q) => {
  app.fire(p.doc.body, 'keydown', { key: 'k', metaKey: true, bubbles: true });
  p.$('#palette input').value = q;
  app.fire(p.$('#palette input'), 'input');
  app.fire(p.$('#palette input'), 'keydown', { key: 'Enter' });
  await app.flush();
};
const rows = (box) => [...box.querySelectorAll('.tresult')].map((r) => [...r.children].filter((x) => !x.classList.contains('tbtns')).map((x) => x.textContent));

test('the palette lists closed spaces with their time, note, and error; Open now attaches the window', async () => {
  const p = await mac({
    'GET /api/until': { items: [ITEM(), ITEM({ id: 'u2', label: 'stuck', note: '', tries: 1, error: 'herdr not reachable' }), ITEM({ id: 'u3', label: 'two', tries: 2, error: 'no' })] },
    'POST /api/until/open': { id: 'w9', label: 'prng', cwd: '/Users/me/repos/prng', space: 'a' },
  });
  await openPalette(p, 'closed until');
  const box = p.$('#closedpanel .jbody');
  assert.equal(p.$('#closedpanel .jhead b').textContent, 'Spaces closed until a date');
  const r = rows(box);
  assert.match(r[0][1], /^opens \w{3}, \w{3} \d+, 8:00 AM · ~\/repos\/prng$/);
  assert.deepEqual([r[0][0], r[0][2]], ['prng', 'Wait for Riya.']);
  assert.deepEqual([r[1].length, r[1][2]], [3, 'Could not open it (1 try): herdr not reachable']);
  assert.equal(r[2][3], 'Could not open it (2 tries): no');
  p.api.routes['GET /api/until'] = { items: [] };
  box.querySelector('.tbtns button').click();
  await app.flush();
  assert.deepEqual(p.api.called('POST', '/api/until/open').map((c) => c.body), [{ id: 'u1' }]);
  assert.equal(p.toast(), 'Opened prng.');
  assert.equal(box.querySelector('.tnote').textContent, 'No window is closed until a date. Use "Close until a date" in a window\'s menu.');
});

test('Forget asks once, then drops the item; failures to list, open, or forget say why', async () => {
  const p = await mac({ 'GET /api/until': { items: [ITEM()] }, 'POST /api/until/forget': { ok: true } });
  await openPalette(p, 'closed until');
  const box = p.$('#closedpanel .jbody');
  const btn = (t) => [...box.querySelectorAll('.tbtns button')].find((b) => b.textContent.startsWith(t));
  btn('Forget').click();
  assert.equal(btn('Forget').textContent, 'Forget: it stays closed. Sure?');
  assert.equal(p.api.called('POST', '/api/until/forget').length, 0);
  p.api.routes['POST /api/until/forget'] = p.api.reply(404, { error: 'no such closed window' });
  btn('Forget').click();
  await app.flush();
  assert.equal(p.toast(), 'Could not forget it: no such closed window');
  p.api.routes['POST /api/until/forget'] = { ok: true };
  p.api.routes['GET /api/until'] = { items: [] };
  btn('Forget').click();
  await app.flush();
  assert.deepEqual(p.api.called('POST', '/api/until/forget').map((c) => c.body), [{ id: 'u1' }, { id: 'u1' }]);
  assert.equal(box.querySelectorAll('.tresult').length, 0);
  p.api.routes['GET /api/until'] = { items: [ITEM()] };
  p.api.routes['POST /api/until/open'] = p.api.reply(409, { error: 'this space already has a window; close it first' });
  await openPalette(p, 'closed until');
  const box2 = p.$('#closedpanel .jbody');
  const open = box2.querySelector('.tbtns button');
  open.click();
  await app.flush();
  assert.equal(p.toast(), 'Could not open it: this space already has a window; close it first');
  assert.equal(open.disabled, false);
  p.api.routes['GET /api/until'] = p.api.reply(500, { error: 'boom' });
  await openPalette(p, 'closed until');
  assert.equal(p.$('#closedpanel .jbody .tnote').textContent, 'Could not list them: boom');
});

test('the phone closes a Claude window until a date from its menu, and lists closed ones under More', async () => {
  const w = m.win('a', { claude: m.claude('idle'), space: 'sp1' });
  const p = await m.phone([w], { routes: {
    'POST /api/until': (req) => ITEM({ label: 'a', at: req.body.at }),
    'GET /api/until': { items: [ITEM()] },
    'POST /api/until/open': { id: 'w9', label: 'prng' },
  } });
  p.card('a').querySelector('.more').click();
  p.button('Close until a date…').click();
  assert.equal(p.sheetTitle(), 'Close a until…');
  assert.match(p.$('#genbody .tnote').textContent, /^Closes a now, with its space\./);
  p.button('Close until then').click();
  await m.settle();
  assert.deepEqual(p.api.called('POST', '/api/until').map((c) => c.body), [{ window: 'a', at: AT }]);
  assert.equal(p.$('#gen').hidden, true);
  assert.ok(p.api.called('GET', '/api/overview').length >= 2); // the list is asked for again
  p.$('#toolsbtn').click();
  assert.ok([...p.$$('#genbody .menu button')].some((b) => b.textContent === 'Closed until a date'));
  p.button('Closed until a date').click();
  await m.settle();
  assert.equal(p.sheetTitle(), 'Closed until a date');
  assert.equal(p.$('#genbody .ttitle').textContent, 'prng');
  p.button('Open now').click();
  await m.settle();
  assert.deepEqual(p.api.called('POST', '/api/until/open').map((c) => c.body), [{ id: 'u1' }]);
});

test('a shell window has no Close until in its menu, and a window with no space closes without one', async () => {
  const p = await m.phone([m.win('sh'), m.win('b', { claude: m.claude('idle'), space: null })]);
  p.card('sh').querySelector('.more').click();
  assert.equal([...p.$$('#genbody .menu button')].some((b) => b.textContent === 'Close until a date…'), false);
  p.card('b').querySelector('.more').click();
  p.button('Close until a date…').click();
  assert.match(p.$('#genbody .tnote').textContent, /^Closes b now\. At that time/);
});
