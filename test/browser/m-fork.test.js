// Fork: from the ⋯ menu, the whole conversation; from a tap on one of your messages in Chat, from before it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { phone, win, claude, overview, settle, unloadPage } = require('../helpers/m');

test.afterEach(async () => { await settle(); unloadPage(); });

const U = '22222222-2222-4222-8222-222222222222';
const CONVO = { items: [
  { who: 'you', text: 'Remember APPLE.', at: '2026-12-12T10:00:00Z', uuid: '11111111-1111-4111-8111-111111111111' },
  { who: 'claude', text: 'OK', at: '2026-12-12T10:00:05Z' },
  { who: 'you', text: 'Remember BANANA.', at: '2026-12-12T10:01:00Z', uuid: U },
  { who: 'you', text: 'queued, no id', at: '2026-12-12T10:02:00Z' },
], claude: 'idle', statusLines: [] };
const FORKED = { id: 'f', label: 'a fork', cwd: '/x' };
const A = () => win('a', { claude: claude('idle') });

async function open(p) {
  await p.openWin('a');
  await settle();
}

test('the ⋯ menu forks a Claude window whole, and opens the fork', async () => {
  const p = await phone([A()], { routes: { 'GET /api/sessions/a/conversation': CONVO, 'POST /api/sessions/a/fork': FORKED } });
  await open(p);
  p.$('#morebtn').click();
  p.button('Fork this conversation').click();
  assert.equal(p.sheetTitle(), 'Fork this conversation');
  assert.match(p.text('#genbody'), /whole conversation so far\. a keeps going as it is, and both work on the same files\./);
  p.button('Fork').click();
  await settle();
  assert.deepEqual(p.api.called('POST', '/api/sessions/a/fork')[0].body, {});
  assert.equal(p.toast(), 'Forked a.');
  assert.equal(p.text('#ttitle'), 'a fork');
  assert.equal(p.$('#msg').value, '');
});

test('a shell window has no Fork in its menu, and Cancel closes the sheet', async () => {
  const p = await phone([win('a'), win('b', { claude: claude('idle') })]);
  await p.openWin('a');
  p.$('#morebtn').click();
  assert.equal(p.$$('#genbody button').some((b) => b.textContent === 'Fork this conversation'), false);
  p.$('#back').click();
  await p.openWin('b');
  p.$('#morebtn').click();
  p.button('Fork this conversation').click();
  p.button('Cancel').click();
  assert.equal(p.sheetTitle(), null);
});

test('a tap on one of your messages forks from before it, and puts it in the new window\'s box', async () => {
  const p = await phone([A()], { routes: { 'GET /api/sessions/a/conversation': CONVO, 'POST /api/sessions/a/fork': FORKED } });
  await open(p);
  const mine = p.$$('#chat .msg.you');
  assert.equal(mine.length, 3);
  assert.equal(mine[2].onclick, null); // a queued message has no id to fork from
  p.$$('#chat .msg.claude')[0].click();
  assert.equal(p.sheetTitle(), null); // Claude's replies do nothing
  mine[1].click();
  assert.equal(p.sheetTitle(), 'Your message');
  assert.equal(p.text('#genbody .quote'), 'Remember BANANA.');
  p.button('Fork from before this message').click();
  await settle();
  assert.deepEqual(p.api.called('POST', '/api/sessions/a/fork')[0].body, { at: U });
  assert.equal(p.text('#ttitle'), 'a fork');
  assert.equal(p.$('#msg').value, 'Remember BANANA.');
});

test('a fork the Mac refuses says why, and an unreachable Mac says so', async () => {
  const p = await phone([A()], { routes: { 'GET /api/sessions/a/conversation': CONVO,
    'POST /api/sessions/a/fork': () => p.api.reply(409, { error: 'Claude is working. Fork when it waits for you.' }) } });
  await open(p);
  p.$('#morebtn').click();
  p.button('Fork this conversation').click();
  p.button('Fork').click();
  await settle();
  assert.equal(p.toast(), 'Claude is working. Fork when it waits for you.');
  assert.equal(p.text('#ttitle'), 'a');
  p.api.routes['POST /api/sessions/a/fork'] = () => p.api.reply(500, 'not json', 'text/plain');
  p.$$('#chat .msg.you')[0].click();
  p.button('Fork from before this message').click();
  await settle();
  assert.equal(p.toast(), 'Could not fork it.');
  p.api.routes['POST /api/sessions/a/fork'] = new Error('offline');
  p.$$('#chat .msg.you')[0].click();
  p.button('Fork from before this message').click();
  await settle();
  assert.equal(p.toast(), 'Could not reach the Mac.');
});

test('a window gone from the list gets no sheet', async () => {
  const p = await phone([A()], { routes: { 'GET /api/sessions/a/conversation': CONVO } });
  await open(p);
  p.api.routes['GET /api/overview'] = overview();
  p.window.document.dispatchEvent(new p.window.Event('visibilitychange'));
  await settle();
  p.$$('#chat .msg.you')[0]?.click();
  assert.equal(p.sheetTitle(), null);
});
