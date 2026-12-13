// The model and effort under the phone's message box, and the sheet that picks another for one window.
const test = require('node:test');
const assert = require('node:assert/strict');
const { phone, win, claude, overview, settle, unloadPage } = require('../helpers/m');

test.afterEach(async () => { await settle(); unloadPage(); });
const visible = (p) => p.window.document.dispatchEvent(new p.window.Event('visibilitychange'));
const withModel = (model, status = 'idle') => win('a', { claude: claude(status, { model }) });

test('the bar under the message box shows the model and effort, and only for a Claude window', async () => {
  const p = await phone([withModel({ name: 'Opus 5.5', effort: 'high' }), win('b')]);
  await p.openWin('a');
  assert.equal(p.$('#modelbar').hidden, false);
  assert.equal(p.text('#modelbar'), 'Opus 5.5 · high');
  assert.equal(p.$('#modelbar button').getAttribute('aria-label'), 'Model and effort: Opus 5.5 · high');
  // A refresh with the same model keeps the same button; a new one redraws it.
  const before = p.$('#modelbar button');
  visible(p);
  await settle();
  assert.equal(p.$('#modelbar button'), before);
  p.api.routes['GET /api/overview'] = overview(withModel({ name: 'Haiku 5.5', effort: null }), win('b'));
  visible(p);
  await settle();
  assert.equal(p.text('#modelbar'), 'Haiku 5.5');
  p.$('#back').click();
  await p.openWin('b');
  assert.equal(p.$('#modelbar').hidden, true);
});

test('the sheet marks the current model and effort, and a pick goes to the Mac for this window', async () => {
  const p = await phone([withModel({ name: 'Opus 5.5', effort: 'medium' })], { routes: { 'POST /api/sessions/a/model': { ok: true } } });
  await p.openWin('a');
  p.$('#modelbar button').click();
  assert.equal(p.sheetTitle(), 'Model and effort');
  const on = p.$$('#genbody .picks button.on').map((b) => b.textContent);
  assert.deepEqual(on, ['Opus', 'medium']);
  assert.deepEqual(p.$$('#genbody .picks button').map((b) => b.textContent), ['Fable', 'Opus', 'Sonnet', 'Haiku', 'low', 'medium', 'high', 'xhigh', 'max']);
  assert.match(p.text('#genbody'), /Only this window changes/);
  p.button('Sonnet').click();
  await settle();
  assert.equal(p.sheetTitle(), null);
  assert.deepEqual(p.api.called('POST', '/api/sessions/a/model')[0].body, { model: 'sonnet' });
  assert.equal(p.toast(), 'a now uses Sonnet.');
  p.$('#modelbar button').click();
  p.button('max').click();
  await settle();
  assert.deepEqual(p.api.called('POST', '/api/sessions/a/model')[1].body, { effort: 'max' });
  assert.equal(p.toast(), 'a now uses max effort.');
});

test('a model with no effort gets no effort row, and a busy window cannot pick', async () => {
  const p = await phone([withModel({ name: 'Haiku 5.5', effort: null }, 'busy')]);
  await p.openWin('a');
  p.$('#modelbar button').click();
  assert.deepEqual(p.$$('#genbody .picks button').map((b) => b.textContent), ['Fable', 'Opus', 'Sonnet', 'Haiku']);
  assert.ok(p.$$('#genbody .picks button').every((b) => b.disabled));
  assert.match(p.text('#genbody'), /Claude is busy/);
});

test('a pick the Mac refuses says so', async () => {
  const p = await phone([withModel({ name: 'Opus 5.5', effort: 'low' })], { routes: { 'POST /api/sessions/a/model': { __reply: true, status: 409, body: { error: 'wait until Claude is idle' } } } });
  await p.openWin('a');
  p.$('#modelbar button').click();
  p.button('Fable').click();
  await settle();
  assert.equal(p.toast(), 'Could not change that: wait until Claude is idle.');
});

test('a refusal with no reason, or no answer from the Mac, says so', async () => {
  const p = await phone([withModel({ name: 'Opus 5.5', effort: 'low' })], { routes: { 'POST /api/sessions/a/model': { __reply: true, status: 500, body: 'oops' } } });
  await p.openWin('a');
  p.$('#modelbar button').click();
  p.button('Fable').click();
  await settle();
  assert.equal(p.toast(), 'Could not change that.');
  p.api.routes['POST /api/sessions/a/model'] = () => { throw new TypeError('Load failed'); };
  p.$('#modelbar button').click();
  p.button('Haiku').click();
  await settle();
  assert.equal(p.toast(), 'Could not reach the Mac.');
});

test('the sheet does nothing once the window is gone or has no model', async () => {
  const p = await phone([withModel({ name: 'Opus 5.5', effort: 'low' })]);
  await p.openWin('a');
  const btn = p.$('#modelbar button');
  p.api.routes['GET /api/overview'] = overview(win('a', { claude: claude('idle') }));
  visible(p);
  await settle();
  btn.click();
  assert.equal(p.sheetTitle(), null);
  p.api.routes['GET /api/overview'] = overview();
  visible(p);
  await settle();
  btn.click();
  assert.equal(p.sheetTitle(), null);
});
