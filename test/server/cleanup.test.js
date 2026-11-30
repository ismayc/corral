// Clean up: GET /api/cleanup (windows by when each was last used) and POST /api/sessions/<id>/park.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setup, RULE } = require('../helpers/claude');
const { listen } = require('../helpers/server');

test('windowAges puts the longest unused first, with each Claude window\'s context', () => {
  const c = setup();
  const shell = c.open('shell');
  c.tmux.sessions.get(`wt-${shell.id}`).activity = 1000; // seconds
  const old = c.open('old claude');
  const id = c.claude(old, { status: 'idle', statusUpdatedAt: 5000 });
  const f = c.transcript(id, [{ type: 'assistant', message: { id: 'm', model: 'claude-opus-5-5', usage: { input_tokens: 170000, output_tokens: 0 } } }]);
  fs.utimesSync(f, 4, 4); // 4 seconds after 1970: older than the status change
  const fresh = c.open('fresh claude');
  c.claude(fresh, { status: 'busy', statusUpdatedAt: Date.now() }); // no transcript yet
  const gone = c.open('gone');
  gone.exited = true;
  const ages = c.srv.windowAges();
  assert.deepEqual(ages.map((w) => [w.label, w.claude, w.status, w.used]), [
    ['shell', false, null, null], ['old claude', true, 'idle', 170000], ['fresh claude', true, 'busy', null],
  ]);
  assert.equal(ages[0].last, 1000 * 1000);
  assert.equal(ages[1].last, Math.max(5000, old.created));
});

test('a Claude window with no transcript, no status time, and no start time counts as never used', () => {
  const c = setup();
  const s = c.open('blank');
  c.claude(s, { status: 'idle', statusUpdatedAt: 0 });
  s.created = 0;
  assert.equal(c.srv.windowAges()[0].last, 0);
});

test('a shell with no tmux activity counts from when it was made', () => {
  const c = setup({ tmux: false });
  const s = c.open('plain');
  const [w] = c.srv.windowAges();
  assert.equal(w.last, s.created);
  s.created = 0;
  assert.equal(c.srv.windowAges()[0].last, 0);
});

test('park types /clear only into an idle Claude with an empty input box', () => {
  const c = setup();
  const s = c.open('w');
  assert.equal(c.srv.parkWindow(s).status, 409); // no Claude
  c.claude(s, { status: 'busy' });
  assert.deepEqual(c.srv.parkWindow(s), { status: 409, error: 'Claude is not idle in that window' });
  const id = c.claude(s, { status: 'idle' });
  c.claude(s, { sessionId: id, status: 'waiting', waitingFor: 'permission prompt' });
  assert.equal(c.srv.parkWindow(s).status, 409);
  c.claude(s, { sessionId: id, status: 'idle' });
  c.screen(s, ['out', RULE, '❯ half typed', RULE].join('\n'));
  assert.deepEqual(c.srv.parkWindow(s), { status: 409, error: 'something is typed in its input box' });
  c.screen(s, ['out', RULE, '❯ ', RULE].join('\n'));
  assert.deepEqual(c.srv.parkWindow(s), { status: 200, typed: true });
  assert.deepEqual(c.tmux.keys.slice(-2).map((k) => k.keys.at(-1)), ['/clear', 'Enter']);
});

test('the routes list the windows and park one', async () => {
  const c = setup();
  const s = c.open('w');
  c.claude(s, { status: 'idle' });
  c.screen(s, ['out', RULE, '❯ ', RULE].join('\n'));
  const h = await listen(c.srv);
  try {
    const r = await h.request('GET', '/api/cleanup');
    assert.deepEqual(r.json.windows.map((w) => w.label), ['w']);
    const p = await h.request('POST', `/api/sessions/${s.id}/park`, { body: {} });
    assert.deepEqual([p.status, p.json], [200, { typed: true }]);
    assert.equal((await h.request('POST', '/api/sessions/nope/park', { body: {} })).status, 404);
  } finally { await h.close(); }
});
