// Claude's PushNotification calls (lib/asks.js), and how the push watcher sends them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { mock } = require('node:test');
const asksLib = require('../../lib/asks');
const { setup, makeSub, decryptPush } = require('../helpers/claude');
const { tick } = require('../helpers/server');

const call = (message, extra = {}) => JSON.stringify({
  type: 'assistant', ...extra, message: { content: [{ type: 'text', text: 'x' }, { type: 'tool_use', id: 'p', name: 'PushNotification', input: { message, status: 'proactive' } }] },
});

test('only PushNotification calls added since the last look are read, after a first look that records the end', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asks-'));
  const f = path.join(dir, 't.jsonl');
  fs.writeFileSync(f, `${call('old news')}\n`);
  const a = asksLib.createAsks();
  assert.deepEqual(a.since(f), []);
  assert.deepEqual(a.since(f), []); // nothing new
  fs.appendFileSync(f, [
    call('  build failed: 2 auth tests '), call('side', { isSidechain: true }), call('   '),
    JSON.stringify({ type: 'user', message: { content: '"PushNotification"' } }),
    JSON.stringify({ type: 'assistant', message: { content: 'PushNotification as text' } }),
    JSON.stringify({ type: 'assistant', message: { content: [null, { type: 'tool_use', name: 'PushNotification', input: {} }] } }),
    '{"PushNotification" broken', JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'no call' }] } }),
    call('m'.repeat(400)),
  ].join('\n') + '\n');
  fs.appendFileSync(f, call('half written').slice(0, 30)); // waits for its newline
  assert.deepEqual(a.since(f), ['build failed: 2 auth tests', `${'m'.repeat(299)}…`]);
  fs.appendFileSync(f, `${call('half written').slice(30)}\n`);
  assert.deepEqual(a.since(f), ['half written']);
  // A shorter file (rewritten) and a missing one start over.
  fs.writeFileSync(f, `${call('again')}\n`);
  assert.deepEqual(a.since(f), []);
  fs.rmSync(f);
  assert.deepEqual(a.since(f), []);
  fs.writeFileSync(f, '');
  assert.deepEqual(a.since(f), []);
  fs.appendFileSync(f, `${call('new file')}\n`);
  assert.deepEqual(a.since(f), ['new file']);
  // A forgotten file is new again.
  a.keepOnly(new Set([f]));
  fs.appendFileSync(f, `${call('kept')}\n`);
  assert.deepEqual(a.since(f), ['kept']);
  a.keepOnly(new Set());
  fs.appendFileSync(f, `${call('forgotten')}\n`);
  assert.deepEqual(a.since(f), []);
});

test('more than MAX_READ bytes added at once: only the last part is read', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asks-'));
  const f = path.join(dir, 't.jsonl');
  fs.writeFileSync(f, '');
  const a = asksLib.createAsks();
  a.since(f);
  fs.appendFileSync(f, `${call('lost')}\n${'x'.repeat(asksLib.MAX_READ)}\n${call('kept')}\n`);
  assert.deepEqual(a.since(f), ['kept']);
});

function watcher() {
  const c = setup({ exec: { ioreg: () => 'HIDIdleTime unknown' } });
  mock.method(console, 'log', () => {});
  mock.method(console, 'error', () => {});
  const ua = makeSub();
  c.srv.state.push.subs = [ua.sub];
  const fetch = mock.method(globalThis, 'fetch', async () => ({ status: 201, ok: true, text: async () => '' }));
  let seen = 0;
  c.step = async () => {
    c.srv.watchWindows();
    await tick(10);
    const calls = fetch.mock.calls.slice(seen);
    seen = fetch.mock.calls.length;
    return calls.map((x) => JSON.parse(decryptPush(ua, x.arguments[1].body).text));
  };
  return c;
}

test('the watcher sends each new PushNotification message once, with the window\'s name, unless muted or turned off', async () => {
  const c = watcher();
  const s = c.open('nightly');
  const id = c.claude(s, { status: 'idle' });
  const file = c.transcript(id, [JSON.parse(call('before Corral looked'))]);
  const other = c.open('no conversation yet');
  c.claude(other, { status: 'idle' }); // no transcript: looked for again each time
  c.open('a shell');
  assert.deepEqual(await c.step(), []);
  fs.appendFileSync(file, `${call('Downloads finished: 116 of 116')}\n`);
  const [p] = await c.step();
  assert.deepEqual({ title: p.title, body: p.body, tag: p.tag, url: p.url }, { title: 'nightly', body: 'Downloads finished: 116 of 116', tag: `${s.id}-asked`, url: `/m?w=${s.id}` });
  assert.deepEqual(await c.step(), []);
  // Muted, or the switch off: nothing, and nothing late when turned back on.
  c.srv.state.push.muted[s.id] = true;
  fs.appendFileSync(file, `${call('muted')}\n`);
  assert.deepEqual(await c.step(), []);
  delete c.srv.state.push.muted[s.id];
  c.srv.state.push.prefs.asked = false;
  fs.appendFileSync(file, `${call('off')}\n`);
  assert.deepEqual(await c.step(), []);
  c.srv.state.push.prefs.asked = true;
  assert.deepEqual(await c.step(), []);
  // With no device, the messages are still read, so none comes late.
  c.srv.state.push.subs = [];
  fs.appendFileSync(file, `${call('nobody to tell')}\n`);
  assert.deepEqual(await c.step(), []);
  // A closed window's conversation is forgotten.
  c.srv.claudeAsks([]);
  assert.deepEqual(c.srv.claudeAsks([{ id: s.id, label: 'nightly', claude: { sessionId: id } }]), []);
});
