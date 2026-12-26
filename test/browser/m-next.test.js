// After an answer given in an open window, the next window waiting on a prompt or question opens, once the
// answered one no longer waits.
const test = require('node:test');
const assert = require('node:assert/strict');
const { phone, win, claude, overview, settle, unloadPage } = require('../helpers/m');

test.afterEach(async () => { await settle(); unloadPage(); });

const PROMPT = { key: 'k', text: 'Edit file', options: [{ n: '1', label: 'Yes' }] };
const QUESTION = { key: 'q', text: 'Pick a fruit', multi: false, options: [{ n: '1', label: 'Apple', detail: '' }] };
const asks = (id, since) => win(id, { claude: claude('waiting', { waitingFor: 'permission prompt', since }), prompt: PROMPT });
const quizzes = (id, since) => win(id, { claude: claude('waiting', { waitingFor: 'input needed', since }), question: QUESTION });
const busy = (id) => win(id, { claude: claude('busy') });
const visible = (p) => p.window.document.dispatchEvent(new p.window.Event('visibilitychange'));
const look = async (p, ...wins) => { p.api.routes['GET /api/overview'] = overview(...wins); visible(p); await settle(); };
const routes = { 'POST /api/sessions/a/answer': { ok: true } };
const press = async (p, label) => { p.$$('#askbar button').find((b) => (b.querySelector('.label')?.textContent ?? b.textContent) === label).click(); await settle(); };

test('answering a prompt opens the window that has waited longest once this one goes on', async () => {
  const p = await phone([asks('a', 5), asks('b', 2), quizzes('c', 1), win('d', { claude: claude('idle') })], { routes });
  await p.openWin('a');
  await press(p, 'Yes');
  await look(p, asks('a', 5), asks('b', 2), quizzes('c', 1)); // not settled yet: still waiting
  assert.equal(p.text('#ttitle'), 'a');
  const depth = p.window.history.length;
  await look(p, busy('a'), asks('b', 2), quizzes('c', 1));
  assert.equal(p.text('#ttitle'), 'c');
  assert.equal(p.$('#toast').textContent, 'Next: c needs you');
  assert.deepEqual(p.window.history.state, { term: 'c' });
  assert.equal(p.window.history.length, depth, 'in place of the answered window, not on top of it');
  await look(p, busy('a'), asks('b', 2), quizzes('c', 1));
  assert.equal(p.text('#ttitle'), 'c', 'once per answer');
});

test('answering a question does the same, and the next question of the same dialog stays put', async () => {
  const p = await phone([quizzes('a', 5), asks('b', 2)], { routes });
  await p.openWin('a');
  await press(p, 'Apple');
  await look(p, win('a', { claude: claude('waiting', { waitingFor: 'input needed', since: 5 }), question: { ...QUESTION, key: 'q2', text: 'Pick a color' } }), asks('b', 2));
  assert.equal(p.text('#ttitle'), 'a');
  await look(p, busy('a'), asks('b', 2));
  assert.equal(p.text('#ttitle'), 'b');
});

test('nothing else waiting: the window stays, and a later wait elsewhere does not pull it away', async () => {
  const p = await phone([asks('a', 5)], { routes });
  await p.openWin('a');
  await press(p, 'Yes');
  await look(p, busy('a'));
  assert.equal(p.text('#ttitle'), 'a');
  await look(p, busy('a'), asks('b', 2));
  assert.equal(p.text('#ttitle'), 'a');
});

test('no jump after a refused answer, an answer on a card, or after moving to another window first', async () => {
  const refused = await phone([asks('a', 5), asks('b', 2)], { routes: { 'POST /api/sessions/a/answer': { __reply: true, status: 409, body: { error: 'no' } } } });
  await refused.openWin('a');
  await press(refused, 'Yes');
  await look(refused, busy('a'), asks('b', 2));
  assert.equal(refused.text('#ttitle'), 'a');
  unloadPage();

  const card = await phone([asks('a', 5), asks('b', 2)], { routes });
  [...card.card('a').querySelectorAll('.answers > button')][0].click();
  await settle();
  await card.openWin('a');
  await look(card, busy('a'), asks('b', 2));
  assert.equal(card.text('#ttitle'), 'a');
  unloadPage();

  const moved = await phone([asks('a', 5), asks('b', 2), asks('c', 1)], { routes });
  await moved.openWin('a');
  await press(moved, 'Yes');
  await moved.openWin('b');
  await look(moved, busy('a'), busy('b'), asks('c', 1)); // b goes on too: still no jump, the answer was a's
  assert.equal(moved.text('#ttitle'), 'b');
});

test('a waiting window with no time of its last change counts as waiting longest', async () => {
  const p = await phone([asks('a', 5), asks('b', 2), asks('c', null)], { routes });
  await p.openWin('a');
  await press(p, 'Yes');
  await look(p, busy('a'), asks('b', 2), asks('c', null));
  assert.equal(p.text('#ttitle'), 'c');
});
