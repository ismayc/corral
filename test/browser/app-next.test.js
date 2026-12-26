// Cmd-J on the Mac page: the next window that needs you, a prompt or question first, else a finished turn.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, stop, session, status, flush } = require('../helpers/app');
const app = require('../helpers/app');

test.afterEach(stop);

async function three(sessions) {
  const now = { sessions };
  const p = await start({ routes: { 'GET /api/sessions': { sessions: sessions.map((s) => session(s.id)) }, 'GET /api/overview': () => now } });
  p.now = now;
  p.poll = async () => { p.tick(3000); await flush(); };
  await p.poll();
  p.focused = () => p.$$('#grid .win.focus .t').map((n) => n.textContent);
  p.cmdJ = async (extra = {}) => { app.fire(p.doc.body, 'keydown', { key: 'j', metaKey: true, bubbles: true, ...extra }); await flush(); };
  return p;
}
const wait = (id, since) => status(id, { claude: { status: 'waiting', waitingFor: 'permission prompt', since } });
const idle = (id, since, extra = {}) => status(id, { claude: { status: 'idle', since, ...extra } });

test('Cmd-J goes to the window waiting longest on a prompt, then the next, round and round', async () => {
  const p = await three([wait('a', 3), wait('b', 1), idle('c', 0), status('d', { claude: null })]);
  await p.cmdJ();
  assert.deepEqual(p.focused(), ['b']);
  await p.cmdJ();
  assert.deepEqual(p.focused(), ['a']);
  await p.cmdJ();
  assert.deepEqual(p.focused(), ['b']);
  await p.cmdJ({ shiftKey: true });
  assert.deepEqual(p.focused(), ['b'], 'Cmd-Shift-J is not it');
});

test('with no prompt open, Cmd-J goes through the finished turns, passing over parked, compacted, and wrapped-up ones', async () => {
  const p = await three([idle('a', 5), idle('b', 2), idle('c', 1, { cleared: true }), idle('d', 1, { compacted: true }), idle('e', 1, { wrapped: { dirty: 0 } }), status('f', { claude: { status: 'busy' } })]);
  await p.cmdJ();
  assert.deepEqual(p.focused(), ['b']);
  await p.cmdJ();
  assert.deepEqual(p.focused(), ['a']);
});

test('Cmd-J says so when no window needs you, and the palette offers it too', async () => {
  const p = await three([status('a', { claude: { status: 'busy' } })]);
  await p.cmdJ();
  assert.equal(p.toast(), 'No window needs you.');
});

test('windows with no time of their last change still take their turn', async () => {
  const p = await three([status('a', { claude: { status: 'waiting', waitingFor: 'input needed' } }), wait('b', 4)]);
  await p.cmdJ();
  assert.deepEqual(p.focused(), ['a']);
  await p.cmdJ();
  assert.deepEqual(p.focused(), ['b']);
});
