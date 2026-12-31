// The phone page reloads itself after Corral's page files change (public/m.js checkVersion), but only on the
// list with no sheet open and nothing typed. jsdom does not navigate, so a reload shows as the note the page
// leaves for its next load.
const test = require('node:test');
const assert = require('node:assert/strict');
const { phone, win, settle, unloadPage } = require('../helpers/m');

test.afterEach(async () => { await settle(); unloadPage(); });

async function page(opts = {}) {
  const p = await phone([win('a')], { ...opts, routes: { 'GET /api/version': { version: 'v1' }, ...opts.routes } });
  p.reloaded = () => JSON.parse(p.window.sessionStorage.getItem('corral.m.reloaded'));
  // Corral changes its page files, and the phone comes back into view.
  p.update = async (v = 'v2') => {
    p.api.routes['GET /api/version'] = { version: v };
    p.doc.dispatchEvent(new p.window.Event('visibilitychange'));
    await settle();
  };
  return p;
}

test('the list reloads when the page files changed, and not before', async () => {
  const p = await page();
  p.doc.dispatchEvent(new p.window.Event('visibilitychange'));
  await settle();
  assert.equal(p.reloaded(), null);
  await p.update();
  assert.deepEqual(p.reloaded(), { from: 'v1', to: 'v2' });
});

test('a reload waits while a window, a sheet, or typed text is open, and comes on the way back to the list', async () => {
  const p = await page();
  p.card('a').click();
  await settle();
  p.$('#msg').value = 'half a thought';
  await p.update();
  assert.equal(p.reloaded(), null);
  p.$('#msg').value = '';
  p.window.history.back();
  await new Promise((r) => setTimeout(r, 20));
  await settle();
  assert.deepEqual(p.reloaded(), { from: 'v1', to: 'v2' });

  const q = await page();
  q.$('#gen').hidden = false;
  await q.update();
  q.$('#gen').hidden = true;
  q.$('#q').value = 'corr';
  await q.update('v3');
  assert.equal(q.reloaded(), null);
  q.$('#q').value = '';
  q.$('#msg').focus();
  await q.update('v4');
  assert.equal(q.reloaded(), null);
});

test('in a window a bar says new code is waiting, and a tap reloads unless a message is typed', async () => {
  const p = await page();
  p.card('a').click();
  await settle();
  assert.equal(p.$('#newver').hidden, true);
  await p.update();
  assert.equal(p.$('#newver').hidden, false);
  assert.equal(p.reloaded(), null, 'no reload by itself in a window');
  p.$('#msg').value = 'half a thought';
  p.$('#newver').click();
  assert.equal(p.toast(), 'Send or clear your message first, then tap to reload.');
  assert.equal(p.reloaded(), null);
  p.$('#msg').value = '';
  p.$('#newver').click();
  assert.deepEqual(p.reloaded(), { from: 'v1', to: 'v2' });
});

test('a failed version check changes nothing, and the next load logs the reload', async () => {
  const sent = [];
  const p = await page({
    routes: { 'GET /api/version': { error: 'down' }, 'POST /api/clientlog': (req) => { sent.push(...req.body.events); return {}; } },
    setup: (w) => w.sessionStorage.setItem('corral.m.reloaded', JSON.stringify({ from: 'v1', to: 'v2' })),
  });
  assert.equal(p.window.sessionStorage.getItem('corral.m.reloaded'), null);
  await p.update();
  assert.equal(p.reloaded(), null); // the first good answer is only recorded
  p.api.routes['GET /api/version'] = () => { throw new Error('offline'); };
  p.doc.dispatchEvent(new p.window.Event('visibilitychange'));
  await new Promise((r) => setTimeout(r, 2100));
  assert.ok(sent.some((e) => e.kind === 'reloaded' && e.from === 'v1' && e.to === 'v2'));
});
