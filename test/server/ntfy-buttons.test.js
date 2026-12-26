// Buttons on ntfy notices: Allow and Deny on a permission prompt, Recommended on a question, and quick replies
// on "your turn". Each posts a one-time code to POST /api/act/<code> (useAct), which answers or types as the
// phone page would, and sends a notice saying why when it cannot.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { mock } = require('node:test');
const { setup, promptScreen } = require('../helpers/claude');
const { listen, tick } = require('../helpers/server');

const TAILNET = { host: 'mac.tail1234.ts.net:8443', origin: 'https://mac.tail1234.ts.net:8443', url: 'https://mac.tail1234.ts.net:8443/', logins: new Set(['me@example.com']), machine: 'mac', served: true };
const fixture = (name) => fs.readFileSync(path.join(__dirname, '..', 'fixtures', `question-${name}.txt`), 'utf8');
const RULE = '─'.repeat(40);
const box = (inside) => ['earlier output', RULE, inside, RULE, '  status line'].join('\n');
const EMPTY = box('\x1b[38;5;246m❯\xa0\x1b[39m');
const CODE = /^https:\/\/mac\.tail1234\.ts\.net:8443\/api\/act\/([0-9a-f]{32})$/;

test.afterEach(() => mock.restoreAll());

// A window with Claude busy, ntfy on, Corral served on the tailnet. `step` runs one watcher pass and returns
// the ntfy messages it sent.
function world() {
  const c = setup({ exec: { ioreg: () => 'HIDIdleTime unknown' } });
  c.logs = [];
  mock.method(console, 'log', (...a) => { c.logs.push(a.join(' ')); });
  mock.method(console, 'error', () => {});
  c.srv.state.tailnet = TAILNET;
  c.srv.state.push.prefs.awake = false; // no caffeinate left running after a test that ends on a prompt
  c.srv.state.ntfy.set({ on: true });
  c.fetch = mock.method(globalThis, 'fetch', async () => ({ status: 201, ok: true, text: async () => '' }));
  c.s = c.open('api');
  c.since = 1;
  c.sid = c.claude(c.s, { status: 'busy', statusUpdatedAt: c.since });
  c.set = (fields) => { c.claude(c.s, { sessionId: c.sid, statusUpdatedAt: c.since, ...fields }); };
  let seen = 0;
  c.sent = () => {
    const calls = c.fetch.mock.calls.slice(seen);
    seen = c.fetch.mock.calls.length;
    return calls.filter((x) => x.arguments[0] === 'https://ntfy.sh').map((x) => JSON.parse(x.arguments[1].body));
  };
  c.step = async () => { c.srv.watchWindows(); await tick(10); return c.sent(); };
  c.code = (button) => button.url.match(CODE)[1];
  return c;
}
const labels = (n) => (n.actions || []).map((a) => a.label);

test('a permission prompt\'s ntfy notice has Allow and Deny; Allow types 1 and uses up both codes', async () => {
  const c = world();
  await c.step();
  c.screen(c.s, promptScreen());
  c.set({ status: 'waiting', waitingFor: 'permission prompt' });
  const [n] = await c.step();
  assert.equal(n.title, 'api needs permission');
  assert.deepEqual(labels(n), ['Allow', 'Deny']);
  for (const a of n.actions) assert.deepEqual([a.action, a.method, a.clear], ['http', 'POST', true]);
  const [allow, deny] = n.actions.map(c.code);
  assert.deepEqual(await c.srv.useAct(allow), { status: 200, ok: true });
  assert.deepEqual(c.tmux.keys, [{ target: `wt-${c.s.id}`, keys: ['-l', '1'] }]);
  assert.ok(c.logs.includes('ntfy button api: permission 1: 200'));
  assert.deepEqual(await c.srv.useAct(deny), { status: 409, error: 'This button is unknown or was already used.' });
  assert.deepEqual(await c.srv.useAct(allow), { status: 409, error: 'This button is unknown or was already used.' });
  assert.ok(c.logs.includes('button refused: unknown or used code'));
  await tick(10);
  assert.deepEqual(c.sent(), [], 'an unknown code sends no notice');
});

test('Deny sends Esc; a prompt that changed is refused with a notice saying why', async () => {
  const c = world();
  await c.step();
  c.screen(c.s, promptScreen());
  c.set({ status: 'waiting', waitingFor: 'permission prompt' });
  const [first] = await c.step();
  assert.deepEqual(await c.srv.useAct(c.code(first.actions[1])), { status: 200, ok: true });
  assert.deepEqual(c.tmux.keys, [{ target: `wt-${c.s.id}`, keys: ['Escape'] }]);
  // A new prompt: its buttons replace the old notice's; a key from an older prompt is refused.
  c.set({ status: 'busy' });
  await c.step();
  c.set({ status: 'waiting', waitingFor: 'permission prompt' });
  const [second] = await c.step();
  c.since = 2;
  c.set({ status: 'waiting', waitingFor: 'permission prompt' }); // Claude Code's state moved on: a new key
  const r = await c.srv.useAct(c.code(second.actions[0]));
  assert.deepEqual(r, { status: 409, error: 'Not sent: Claude is asking something else now. Look again before answering.' });
  await tick(10);
  assert.deepEqual(c.sent().map((m) => [m.title, m.message]), [['api: not sent', 'Claude is asking something else now. Look again before answering.']]);
});

test('no buttons when tailscale serve does not carry the tailnet address', async () => {
  const c = world();
  c.srv.state.tailnet = { ...TAILNET, served: false };
  await c.step();
  c.screen(c.s, promptScreen());
  c.set({ status: 'waiting', waitingFor: 'permission prompt' });
  const [n] = await c.step();
  assert.equal('actions' in n, false);
  assert.equal('click' in n, false, 'no tap link either: the phone could not reach it');
  assert.equal(c.srv.state.actCodes.size, 0);
});

test('a tap on a notice opens the phone page at its window', async () => {
  const c = world();
  await c.step();
  c.screen(c.s, promptScreen());
  c.set({ status: 'waiting', waitingFor: 'permission prompt' });
  const [prompt] = await c.step();
  assert.equal(prompt.click, `https://mac.tail1234.ts.net:8443/m?w=${c.s.id}`);
  c.set({ status: 'busy' });
  await c.step();
  c.screen(c.s, EMPTY);
  c.since = 2;
  c.set({ status: 'idle' });
  const [turn] = await c.step();
  assert.equal(turn.title, 'api: your turn');
  assert.equal(turn.click, `https://mac.tail1234.ts.net:8443/m?w=${c.s.id}`);
});

test('a question gets one notice per question, with a Recommended button only when an answer is marked so', async () => {
  const c = world();
  await c.step();
  c.screen(c.s, fixture('titled'));
  c.set({ status: 'waiting', waitingFor: 'input needed' });
  const [n] = await c.step();
  assert.equal(n.title, 'api asks');
  assert.equal(n.message, 'Claude is asking a question.');
  assert.deepEqual(labels(n), ['Recommended']);
  assert.deepEqual(await c.step(), [], 'the same question: no second notice');
  // The next question of the dialog (another key) gets its own; this one marks no answer, so no button.
  c.screen(c.s, fixture('single'));
  const [next] = await c.step();
  assert.equal(next.title, 'api asks');
  assert.equal('actions' in next, false);
  assert.equal(c.srv.state.actCodes.size, 0, 'the new notice dropped the old button');
  // The dialog closes: a later question with the same words notifies again.
  c.set({ status: 'busy' });
  await c.step();
  assert.equal(c.srv.state.questionSeen.has(c.s.id), false);
  c.set({ status: 'waiting', waitingFor: 'input needed' });
  assert.equal((await c.step()).length, 1);
});

test('Recommended types the number of the recommended answer', async () => {
  const c = world();
  await c.step();
  c.screen(c.s, fixture('titled'));
  c.set({ status: 'waiting', waitingFor: 'input needed' });
  const [n] = await c.step();
  assert.deepEqual(await c.srv.useAct(c.code(n.actions[0])), { status: 200, ok: true });
  assert.deepEqual(c.tmux.keys, [{ target: `wt-${c.s.id}`, keys: ['-l', '1'] }]);
  assert.ok(c.logs.includes('ntfy button api: question 1: 200'));
});

test('no question notice on the first look, for a muted window, with the setting off, a multi-select question, or an unreadable one', async () => {
  const c = world();
  c.screen(c.s, fixture('titled'));
  c.set({ status: 'waiting', waitingFor: 'input needed' });
  assert.deepEqual(await c.step(), [], 'first look');
  c.set({ status: 'busy' });
  await c.step();
  c.srv.state.push.muted[c.s.id] = true;
  c.set({ status: 'waiting', waitingFor: 'input needed' });
  assert.deepEqual(await c.step(), [], 'muted');
  delete c.srv.state.push.muted[c.s.id];
  c.set({ status: 'busy' });
  await c.step();
  c.srv.state.push.prefs.question = false;
  c.set({ status: 'waiting', waitingFor: 'input needed' });
  assert.deepEqual(await c.step(), [], 'setting off');
  c.srv.state.push.prefs.question = true;
  c.screen(c.s, fixture('multi'));
  const [multi] = await c.step();
  assert.equal('actions' in multi, false, 'a multi-select question has no one answer to press');
  c.screen(c.s, 'nothing to read');
  assert.deepEqual(await c.step(), []);
  assert.equal(c.srv.questionNotice({ id: 'nowhere', label: 'x', claude: { waitingFor: 'input needed' } }), null, 'a row with no window');
});

test('"your turn" carries the quick replies; one types its words and Enter while Claude is idle with nothing typed', async () => {
  const c = world();
  c.srv.state.ntfy.set({ replies: ['go', 'commit'] });
  await c.step();
  c.screen(c.s, EMPTY);
  c.set({ status: 'idle' });
  const [n] = await c.step();
  assert.equal(n.title, 'api: your turn');
  assert.deepEqual(labels(n), ['go', 'commit']);
  assert.deepEqual(await c.srv.useAct(c.code(n.actions[0])), { status: 200, ok: true });
  assert.deepEqual(c.tmux.keys, [{ target: `wt-${c.s.id}`, keys: ['-l', 'go'] }, { target: `wt-${c.s.id}`, keys: ['Enter'] }]);
  assert.ok(c.logs.includes('ntfy button api: reply: 200'));
  // With no replies, no buttons.
  c.srv.state.ntfy.set({ replies: [] });
  c.set({ status: 'busy' });
  await c.step();
  c.set({ status: 'idle' });
  const [bare] = await c.step();
  assert.equal('actions' in bare, false);
});

// Presses a reply under `arrange` and checks the refusal and its notice.
async function replyRefused(arrange, reason) {
  const c = world();
  await c.step();
  c.screen(c.s, EMPTY);
  c.set({ status: 'idle' });
  const [n] = await c.step();
  await arrange(c);
  c.sent();
  assert.deepEqual(await c.srv.useAct(c.code(n.actions[0])), { status: 409, error: `Not sent: ${reason}` }, reason);
  assert.deepEqual(c.tmux.keys.filter((k) => k.keys.includes('go')), [], 'nothing typed');
  await tick(10);
  const why = `${reason[0].toUpperCase()}${reason.slice(1)}`.replace(/([^.])$/, '$1.');
  assert.deepEqual(c.sent().map((m) => [m.title, m.message]), [['api: not sent', why]]);
}

test('a reply is refused while Claude works', () => replyRefused((c) => c.set({ status: 'busy' }), 'Claude is working again'));
test('a reply is refused while Claude waits on a prompt', () => replyRefused((c) => c.set({ status: 'waiting', waitingFor: 'permission prompt' }), 'Claude is waiting for an answer'));
test('a reply is refused with something typed in the input box', () => replyRefused((c) => c.screen(c.s, box('❯ half a thought')), 'something is typed in its input box'));
test('a reply is refused when Claude quit', () => replyRefused((c) => fs.rmSync(path.join(c.home, '.claude', 'sessions'), { recursive: true }), 'Claude is no longer running in its window'));
test('a reply is refused when its window is closed', () => replyRefused((c) => c.srv.sessions.delete(c.s.id), 'its window is closed'));
test('a reply is refused when the window has no tmux session', () => replyRefused((c) => { c.srv.sessions.get(c.s.id).tmux = false; }, 'this window has no tmux session'));
test('a button more than 24 hours old is refused', () => replyRefused(() => {
  const now = Date.now();
  mock.method(Date, 'now', () => now + 24 * 3600 * 1000 + 1000);
}, 'the button is more than 24 hours old'));

test('an older code is dropped when another window\'s notice is made after 24 hours', async () => {
  const c = world();
  c.srv.state.actCodes.set('f'.repeat(32), { windowId: 'gone', label: 'old', act: { type: 'type', text: 'go' }, created: Date.now() - 25 * 3600 * 1000 });
  c.srv.state.actCodes.set('e'.repeat(32), { windowId: 'other', label: 'fresh', act: { type: 'type', text: 'go' }, created: Date.now() });
  await c.step();
  c.set({ status: 'idle' });
  await c.step();
  assert.equal(c.srv.state.actCodes.has('f'.repeat(32)), false);
  assert.equal(c.srv.state.actCodes.has('e'.repeat(32)), true);
});

test('POST /api/act/<code> needs no Origin or body but needs a tailnet login, and refuses a malformed code', async () => {
  const c = world();
  await c.step();
  c.screen(c.s, EMPTY);
  c.set({ status: 'idle' });
  const [n] = await c.step();
  const code = c.code(n.actions[0]);
  const h = await listen(c.srv);
  try {
    const press = (p, headers = {}) => h.request('POST', p, { headers: { origin: null, 'content-type': null, ...headers } });
    const remote = (login) => ({ host: TAILNET.host, ...(login ? { 'tailscale-user-login': login } : {}) });
    assert.equal((await press(`/api/act/${code}`, remote('stranger@example.com'))).status, 403);
    assert.equal((await press(`/api/act/${code}`, remote(null))).status, 403);
    assert.equal(c.srv.state.actCodes.has(code), true, 'a refused request does not use up the code');
    for (const bad of ['', 'abc', code.toUpperCase(), `${code}0`]) assert.deepEqual((await press(`/api/act/${bad}`)).json, { error: 'bad code' }, bad);
    assert.equal((await h.request('GET', `/api/act/${code}`)).status, 404);
    const ok = await press(`/api/act/${code}`, remote('me@example.com'));
    assert.deepEqual([ok.status, ok.json], [200, { ok: true }]);
    assert.deepEqual(await c.srv.useAct(5), { status: 400, error: 'bad code' });
  } finally { await h.close(); }
});
