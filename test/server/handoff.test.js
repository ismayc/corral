// Hand-off from Safari to the Home Screen app: an ntfy tap opens Corral in Safari, which leaves the window
// with the Mac (POST /api/handoff); the Home Screen app takes it when it comes to the front.
const test = require('node:test');
const assert = require('node:assert/strict');
const { mock } = require('node:test');
const { setup } = require('../helpers/claude');
const { listen } = require('../helpers/server');

test.afterEach(() => mock.restoreAll());

async function world() {
  const c = setup();
  c.logs = [];
  mock.method(console, 'log', (...a) => { c.logs.push(a.join(' ')); });
  c.s = c.open('api');
  c.h = await listen(c.srv);
  c.leave = (window) => c.h.request('POST', '/api/handoff', { body: { window } });
  c.take = async () => (await c.h.request('POST', '/api/handoff/take')).json;
  return c;
}

test('a window left by Safari is taken once by the Home Screen app', async () => {
  const c = await world();
  try {
    assert.deepEqual(await c.take(), { window: null }, 'nothing left yet');
    assert.deepEqual((await c.leave(c.s.id)).json, { ok: true });
    assert.ok(c.logs.includes('handoff api: left for the Home Screen app'));
    assert.deepEqual(await c.take(), { window: c.s.id });
    assert.deepEqual(await c.take(), { window: null }, 'taken once');
  } finally { await c.h.close(); }
});

test('a newer hand-off replaces the older one', async () => {
  const c = await world();
  try {
    const other = c.open('web');
    await c.leave(c.s.id);
    await c.leave(other.id);
    assert.deepEqual(await c.take(), { window: other.id });
  } finally { await c.h.close(); }
});

test('a hand-off older than two minutes is dropped', async () => {
  const c = await world();
  try {
    await c.leave(c.s.id);
    const now = Date.now();
    mock.method(Date, 'now', () => now + 120000);
    assert.deepEqual(await c.take(), { window: null });
  } finally { await c.h.close(); }
});

test('an unknown, closed, or missing window is refused', async () => {
  const c = await world();
  try {
    for (const w of ['nope', 42, undefined]) {
      const r = await c.leave(w);
      assert.deepEqual([r.status, r.json], [404, { error: 'no such window' }], String(w));
    }
    c.srv.sessions.get(c.s.id).exited = true;
    assert.equal((await c.leave(c.s.id)).status, 404);
    const r = await c.h.request('POST', '/api/handoff', { raw: '' });
    assert.equal(r.status, 404);
    assert.deepEqual(await c.take(), { window: null });
  } finally { await c.h.close(); }
});
