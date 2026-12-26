// Buttons on the iPhone widget: the overview read with ?acts=1 gives each window the codes of its buttons
// (widgetActs), Allow and Deny on a permission prompt, Recommended on a question, and the quick replies on a
// finished turn. The codes stay while the window's state does, apart from the ntfy codes, and useAct answers
// a refusal in its reply, with no ntfy notice.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { mock } = require('node:test');
const { setup, promptScreen } = require('../helpers/claude');
const { tick } = require('../helpers/server');

const TAILNET = { host: 'mac.tail1234.ts.net:8443', origin: 'https://mac.tail1234.ts.net:8443', url: 'https://mac.tail1234.ts.net:8443/', logins: new Set(['me@example.com']), machine: 'mac', served: true };
const fixture = (name) => fs.readFileSync(path.join(__dirname, '..', 'fixtures', `question-${name}.txt`), 'utf8');
const RULE = '─'.repeat(40);
const EMPTY = ['earlier output', RULE, '\x1b[38;5;246m❯\xa0\x1b[39m', RULE, '  status line'].join('\n');

test.afterEach(() => mock.restoreAll());

function world() {
  const c = setup({ exec: { ioreg: () => 'HIDIdleTime unknown' } });
  c.logs = [];
  mock.method(console, 'log', (...a) => { c.logs.push(a.join(' ')); });
  mock.method(console, 'error', () => {});
  c.srv.state.tailnet = TAILNET;
  c.srv.state.push.prefs.awake = false;
  c.fetch = mock.method(globalThis, 'fetch', async () => ({ status: 201, ok: true, text: async () => '' }));
  c.s = c.open('api');
  c.sid = c.claude(c.s, { status: 'busy', statusUpdatedAt: 1 });
  c.set = (fields) => { c.claude(c.s, { sessionId: c.sid, statusUpdatedAt: 1, ...fields }); };
  c.row = () => c.srv.overview().find((r) => r.id === c.s.id);
  c.acts = () => c.srv.widgetActs(c.row());
  return c;
}
const labels = (acts) => acts.map((a) => a.label);

test('a permission prompt gives Allow and Deny, the same codes on each read; Allow types 1 and uses both up', async () => {
  const c = world();
  assert.deepEqual(c.acts(), [], 'busy: no buttons');
  c.screen(c.s, promptScreen());
  c.set({ status: 'waiting', waitingFor: 'permission prompt' });
  const acts = c.acts();
  assert.deepEqual(labels(acts), ['Allow', 'Deny']);
  for (const a of acts) assert.match(a.code, /^[0-9a-f]{32}$/);
  assert.deepEqual(c.acts(), acts, 'the same codes while the prompt is the same');
  assert.deepEqual(await c.srv.useAct(acts[0].code), { status: 200, ok: true });
  assert.deepEqual(c.tmux.keys, [{ target: `wt-${c.s.id}`, keys: ['-l', '1'] }]);
  assert.ok(c.logs.includes('widget button api: permission 1: 200'));
  assert.equal((await c.srv.useAct(acts[1].code)).status, 409, 'Deny went with it');
  // A new state gets new codes: the next prompt, then the finished turn's quick replies.
  c.screen(c.s, promptScreen());
  const next = c.acts();
  assert.notDeepEqual(next.map((a) => a.code), acts.map((a) => a.code));
  c.screen(c.s, EMPTY);
  c.set({ status: 'idle' });
  assert.deepEqual(labels(c.acts()), ['go', '/wrap-up']);
});

test('a refused widget button says why in its reply and sends no ntfy notice', async () => {
  const c = world();
  c.srv.state.ntfy.set({ on: true });
  c.screen(c.s, promptScreen());
  c.set({ status: 'waiting', waitingFor: 'permission prompt' });
  const [allow] = c.acts();
  c.set({ status: 'busy' });
  const r = await c.srv.useAct(allow.code);
  assert.equal(r.status, 409);
  assert.match(r.error, /^Not sent: /);
  await tick(10);
  assert.equal(c.fetch.mock.calls.filter((x) => x.arguments[0] === 'https://ntfy.sh').length, 0);
});

test('widget and ntfy codes do not drop each other: a notice keeps the widget codes, a widget press keeps the notice codes', async () => {
  const c = world();
  c.srv.state.ntfy.set({ on: true });
  c.srv.watchWindows();
  await tick(10);
  c.screen(c.s, promptScreen());
  c.set({ status: 'waiting', waitingFor: 'permission prompt' });
  const acts = c.acts();
  c.srv.watchWindows(); // the notice, with its own Allow and Deny
  await tick(10);
  const notice = [...c.srv.state.actCodes].filter(([, a]) => !a.from).map(([code]) => code);
  assert.equal(notice.length, 2);
  assert.deepEqual(c.acts(), acts, 'the notice kept the widget codes');
  assert.deepEqual(await c.srv.useAct(acts[1].code), { status: 200, ok: true });
  for (const code of notice) assert.ok(c.srv.state.actCodes.has(code), 'the widget press kept the notice codes');
});

test('a question with a recommended answer gives Recommended; one with none, or multi-select, gives nothing', async () => {
  const c = world();
  c.screen(c.s, fixture('titled'));
  c.set({ status: 'waiting', waitingFor: 'input needed' });
  const acts = c.acts();
  assert.deepEqual(labels(acts), ['Recommended']);
  assert.deepEqual(await c.srv.useAct(acts[0].code), { status: 200, ok: true });
  assert.ok(c.logs.includes('widget button api: question 1: 200'));
  c.screen(c.s, fixture('multi'));
  assert.deepEqual(c.acts(), []);
  // A multi-select question has no one answer to press, also when one is marked recommended.
  const row = c.row();
  const options = [{ n: 1, label: 'A (Recommended)' }, { n: 2, label: 'B' }];
  assert.deepEqual(c.srv.widgetActs({ ...row, question: { key: 'm1', multi: true, options } }), []);
  assert.deepEqual(labels(c.srv.widgetActs({ ...row, question: { key: 'm2', multi: false, options } })), ['Recommended']);
});

test('a finished turn gives the quick replies; parked, wrapped-up, or queued windows, or no tailnet, give none', async () => {
  const c = world();
  c.srv.state.ntfy.set({ replies: ['go', 'commit'] });
  c.screen(c.s, EMPTY);
  c.set({ status: 'idle' });
  const acts = c.acts();
  assert.deepEqual(labels(acts), ['go', 'commit']);
  assert.deepEqual(await c.srv.useAct(acts[1].code), { status: 200, ok: true });
  assert.deepEqual(c.tmux.keys, [{ target: `wt-${c.s.id}`, keys: ['-l', 'commit'] }, { target: `wt-${c.s.id}`, keys: ['Enter'] }]);
  const row = c.row();
  for (const claude of [{ cleared: true }, { compacted: true }, { wrapped: { dirty: 0 } }]) assert.deepEqual(c.srv.widgetActs({ ...row, claude: { ...row.claude, ...claude } }), [], JSON.stringify(claude));
  assert.deepEqual(c.srv.widgetActs({ ...row, queued: 1 }), []);
  assert.deepEqual(c.srv.widgetActs({ ...row, claude: null }), []);
  c.srv.state.tailnet = { ...TAILNET, served: false };
  assert.deepEqual(c.srv.widgetActs({ ...row, claude: { ...row.claude, since: 99 } }), [], 'no tailnet address: no buttons');
});

test('codes older than a day are made again; the overview read gives acts only with ?acts=1', async () => {
  const c = world();
  c.srv.state.ntfy.set({ replies: ['go'] });
  c.screen(c.s, EMPTY);
  c.set({ status: 'idle' });
  const [first] = c.acts();
  const now = Date.now();
  mock.method(Date, 'now', () => now + 24 * 3600 * 1000 + 1);
  const [again] = c.acts();
  assert.notEqual(again.code, first.code);
  assert.equal(c.srv.state.actCodes.has(first.code), false);
});

test('the overview read gives each row its acts only with ?acts=1', async () => {
  const { listen } = require('../helpers/server');
  const c = world();
  c.screen(c.s, EMPTY);
  c.set({ status: 'idle' });
  const http = await listen(c.srv);
  try {
    const plain = await http.request('GET', '/api/overview');
    assert.equal('acts' in plain.json.sessions[0], false);
    const withActs = await http.request('GET', '/api/overview?acts=1');
    assert.deepEqual(labels(withActs.json.sessions[0].acts), ['go', '/wrap-up']);
  } finally { http.close(); }
});
