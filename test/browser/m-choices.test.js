// The Questions block that closes Claude's last reply, as buttons (public/choices.js): on a phone card and in
// the bar under a window. Chester chose to tap answers instead of typing "1b 2a" (December 31, 2026).
const test = require('node:test');
const assert = require('node:assert/strict');
const { mock } = test;
const { phone, win, claude, overview, settle, unloadPage } = require('../helpers/m');

test.afterEach(async () => { await settle(); unloadPage(); mock.timers.reset(); });

const ONE = { key: 'k1', questions: [{ n: '1', text: 'Keep the block?', options: [
  { key: 'a', text: 'Keep it', recommended: true }, { key: 'b', text: 'Drop it', recommended: false }] }] };
const TWO = { key: 'k2', questions: [
  { n: '1', text: 'Which way?', options: [{ key: 'a', text: 'Left', recommended: false }, { key: 'b', text: 'Right', recommended: true }] },
  { n: '2', text: 'Commit?', options: [{ key: 'a', text: 'Yes', recommended: false }, { key: 'b', text: 'No', recommended: false }] },
] };
const idle = (choices, o = {}) => win('a', { claude: claude('idle', { choices, summary: { done: 'Done.', next: { label: 'Questions', items: ['Keep the block?'] } } }), ...o });
const opts = (root) => [...root.querySelectorAll('.copt')].map((b) => [b.textContent, b.getAttribute('aria-pressed')]);
const chose = (p) => p.api.called('POST', '/api/sessions/a/choose').map((c) => c.body);

test('a card shows one question as buttons, with the summary minus its questions, and a tap sends the code', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const p = await phone([idle(ONE)], { routes: { 'POST /api/sessions/a/choose': { typed: true, text: '1b' } } });
  const card = p.card('a');
  assert.equal(card.querySelector('.summary').textContent, 'Done.');
  const box = card.querySelector('.choices');
  assert.equal(box.querySelector('.cqt').textContent, 'Keep the block?');
  assert.deepEqual(opts(box), [['aKeep itrecommended', 'true'], ['bDrop it', 'false']]);
  assert.equal(box.querySelector('.csend'), null);
  p.button('bDrop it', box).click();
  assert.ok([...box.querySelectorAll('button')].every((b) => b.disabled));
  await settle();
  assert.deepEqual(chose(p), [{ key: 'k1', picks: { 1: 'b' } }]);
  assert.equal(p.toast(), 'Sent 1b.');
  assert.equal(p.$('#termview').hidden, true, 'the tap does not open the window');
  const polls = p.api.called('GET', '/api/overview').length;
  mock.timers.tick(500);
  await settle();
  assert.equal(p.api.called('GET', '/api/overview').length, polls + 1);
});

test('with several questions a tap picks, the picks last through a redraw, and Send types them all', async () => {
  const p = await phone([idle(TWO)], { routes: { 'POST /api/sessions/a/choose': { typed: true, text: '1b 2a' } } });
  let box = p.card('a').querySelector('.choices');
  assert.deepEqual([...box.querySelectorAll('.cqt')].map((q) => q.textContent), ['1. Which way?', '2. Commit?']);
  const send = () => p.card('a').querySelector('.csend');
  assert.equal(send().disabled, true);
  assert.equal(send().textContent, 'Pick an answer for each question');
  p.button('aYes', box).click();
  assert.equal(send().textContent, 'Send 1b 2a');
  // The list redraws its cards every few seconds; the pick stays.
  p.window.document.dispatchEvent(new p.window.Event('visibilitychange'));
  await settle();
  box = p.card('a').querySelector('.choices');
  assert.deepEqual(opts(box).map((o) => o[1]), ['false', 'true', 'true', 'false']);
  send().click();
  await settle();
  assert.deepEqual(chose(p), [{ key: 'k2', picks: { 1: 'b', 2: 'a' } }]);
  assert.equal(p.toast(), 'Sent 1b 2a.');
});

test('a refused or failed send says why and leaves the answers to try again', async () => {
  const p = await phone([idle(ONE)], { routes: { 'POST /api/sessions/a/choose': { __reply: true, status: 409, body: { error: 'Claude has asked something else since.' } } } });
  const box = () => p.card('a').querySelector('.choices');
  p.button('aKeep itrecommended', box()).click();
  await settle();
  assert.equal(p.toast(), 'Claude has asked something else since.');
  assert.ok([...box().querySelectorAll('button')].every((b) => !b.disabled));
  p.api.routes['POST /api/sessions/a/choose'] = { __reply: true, status: 500, body: 'oops', type: 'text/plain' };
  p.button('aKeep itrecommended', box()).click();
  await settle();
  assert.equal(p.toast(), 'Could not send the answers.');
  p.api.routes['POST /api/sessions/a/choose'] = () => { throw new Error('offline'); };
  p.button('aKeep itrecommended', box()).click();
  await settle();
  assert.equal(p.toast(), 'Could not reach Corral.');
});

test('a card with no choices keeps its whole summary', async () => {
  const p = await phone([win('a', { claude: claude('idle', { summary: { done: null, next: { label: 'Questions', items: ['Go?'] } } }) }),
    win('b', { claude: claude('idle', { choices: ONE }) })]);
  assert.equal(p.card('a').querySelector('.summary').textContent, 'Questions:Go?');
  assert.equal(p.card('a').querySelector('.choices'), null);
  assert.equal(p.card('b').querySelector('.summary'), null);
  assert.ok(p.card('b').querySelector('.choices'));
});

test('the bar under a window offers the choices, and they go when Claude moves on', async () => {
  const p = await phone([idle(TWO)]);
  await p.openWin('a');
  assert.equal(p.$('#askbar').hidden, false);
  assert.equal(p.text('#askbar .head'), 'Claude asks. Tap your answers:');
  assert.equal(p.$('#askbar .choices .cqt').textContent, '1. Which way?');
  p.api.routes['GET /api/overview'] = overview(win('a', { claude: claude('busy') }));
  p.window.document.dispatchEvent(new p.window.Event('visibilitychange'));
  await settle();
  assert.equal(p.$('#askbar').hidden, true);
});

test('the card of a blocked call shows its answers by name, and the toast says what was done', async () => {
  const BLOCKED = { key: 'kb', kind: 'blocked', questions: [{ n: '1', text: 'Run anyway? Auto mode blocked it: X\nClaude says: Push\ngit push', options: [
    { key: 'o', text: 'Once' }, { key: 'y', text: 'For this session' }, { key: 'd', text: 'Deny' }] }] };
  const p = await phone([win('a', { claude: claude('idle', { choices: BLOCKED }) })], { routes: { 'POST /api/sessions/a/choose': { ok: true, text: 'y', toast: 'Allowed for this session.' } } });
  const box = p.card('a').querySelector('.choices');
  assert.equal(box.querySelector('.ck'), null);
  assert.deepEqual(opts(box), [['Once', 'false'], ['For this session', 'false'], ['Deny', 'false']]);
  assert.equal(box.querySelector('.copt').title, 'Once');
  assert.match(box.querySelector('.cqt').textContent, /^Run anyway\?.*\nClaude says: Push\ngit push$/);
  p.button('For this session', box).click();
  await settle();
  assert.deepEqual(chose(p), [{ key: 'kb', picks: { 1: 'y' } }]);
  assert.equal(p.toast(), 'Allowed for this session.');
});
