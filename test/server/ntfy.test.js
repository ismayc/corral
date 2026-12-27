// ntfy (lib/ntfy.js): the setting, the message it sends, the watcher's use of it, and the routes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { mock } = require('node:test');
const ntfyLib = require('../../lib/ntfy');
const { setup, makeSub } = require('../helpers/claude');
const { listen, tick } = require('../helpers/server');

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'corral-ntfy-')), 'sub', 'ntfy.json');

test.afterEach(() => mock.restoreAll());

test('ntfy starts off, makes a long random topic when turned on, keeps it, and can replace it', () => {
  const file = tmpFile();
  const n = ntfyLib.createNtfy(file);
  assert.deepEqual(n.view(), { on: false, topic: null, replies: ['go', '/wrap-up'], server: 'https://ntfy.sh', url: null });
  assert.equal(n.on, false);
  assert.equal(n.set({}).status, 400);
  assert.equal(n.set(null).status, 400);
  const on = n.set({ on: true });
  assert.equal(on.status, 200);
  assert.match(on.topic, /^corral-[\w-]{24}$/);
  assert.equal(on.url, `https://ntfy.sh/${on.topic}`);
  assert.equal(n.on, true);
  assert.equal((fs.statSync(file).mode & 0o777).toString(8), '600');
  const again = ntfyLib.createNtfy(file);
  assert.deepEqual(again.view(), n.view());
  assert.equal(again.set({ on: false }).topic, on.topic, 'off keeps the topic');
  assert.equal(again.set({ on: true }).topic, on.topic);
  assert.notEqual(again.set({ newTopic: true }).topic, on.topic);
  assert.notEqual(ntfyLib.newTopic(), ntfyLib.newTopic());
});

test('ntfy ignores a settings file with a bad topic or bad JSON, and a failed save says so', () => {
  const file = tmpFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ on: true, topic: 'short' }));
  assert.equal(ntfyLib.createNtfy(file).view().topic, null);
  fs.writeFileSync(file, '{');
  assert.equal(ntfyLib.createNtfy(file).view().topic, null);
  fs.writeFileSync(file, JSON.stringify({ on: 'yes', topic: `corral-${'a'.repeat(24)}` }));
  assert.equal(ntfyLib.createNtfy(file).view().on, false);
  const errors = mock.method(console, 'error', () => {});
  const blocked = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'corral-ntfy-')), 'file');
  fs.writeFileSync(blocked, '');
  assert.deepEqual(ntfyLib.createNtfy(path.join(blocked, 'ntfy.json')).set({ on: true }), { status: 500, error: 'could not save the setting' });
  assert.match(errors.mock.calls[0].arguments[0], /ntfy save failed/);
});

test('replies: up to 3 one-line words, saved even before a topic exists, and checked when read back', () => {
  const file = tmpFile();
  const n = ntfyLib.createNtfy(file);
  const bad = 'replies: at most 3, each one line of 1 to 40 characters';
  for (const replies of ['go', ['a', 'b', 'c', 'd'], [''], ['  '], ['x'.repeat(41)], ['two\nlines'], [5]]) assert.deepEqual(n.set({ replies }), { status: 400, error: bad }, JSON.stringify(replies));
  const set = n.set({ replies: [' commit ', 'go'] });
  assert.equal(set.status, 200);
  assert.deepEqual(set.replies, ['commit', 'go']);
  assert.equal(set.topic, null, 'setting replies makes no topic');
  assert.deepEqual(ntfyLib.createNtfy(file).view().replies, ['commit', 'go']);
  assert.deepEqual(n.set({ replies: [] }).replies, [], 'no replies at all');
  assert.deepEqual(ntfyLib.createNtfy(file).view().replies, []);
  fs.writeFileSync(file, JSON.stringify({ replies: ['a', 'b', 'c', 'd'] }));
  assert.deepEqual(ntfyLib.createNtfy(file).view().replies, ntfyLib.DEFAULT_REPLIES, 'a bad list in the file gives the default');
});

test('send posts the title and reason to ntfy.sh as JSON, and says off, ok, or failed', async () => {
  const n = ntfyLib.createNtfy(tmpFile());
  const fetch = mock.method(globalThis, 'fetch', async () => ({ ok: true, status: 200 }));
  assert.equal(await n.send({ title: 't', brief: 'b', tag: 'turn' }), 'off');
  assert.equal(fetch.mock.calls.length, 0);
  const { topic } = n.set({ on: true });
  assert.equal(await n.send({ title: 'api needs permission', brief: 'Claude is asking for permission.', tag: 'permission' }), 'ok');
  const [url, opts] = fetch.mock.calls[0].arguments;
  assert.equal(url, 'https://ntfy.sh');
  assert.equal(opts.method, 'POST');
  assert.deepEqual(JSON.parse(opts.body), { topic, title: 'api needs permission', message: 'Claude is asking for permission.', tags: ['warning'], priority: 4 });
  await n.send({ title: 'x', brief: 'y', tag: 'turn' });
  assert.deepEqual(JSON.parse(fetch.mock.calls[1].arguments[1].body).tags, ['white_check_mark']);
  const errors = mock.method(console, 'error', () => {});
  fetch.mock.mockImplementation(async () => ({ ok: false, status: 429 }));
  assert.equal(await n.send({ title: 'x', brief: 'y', tag: 'turn' }), 'failed');
  fetch.mock.mockImplementation(async () => { throw new Error('offline'); });
  assert.equal(await n.send({ title: 'x', brief: 'y', tag: 'turn' }), 'failed');
  assert.deepEqual(errors.mock.calls.map((c) => c.arguments.join(' ')), ['ntfy answered 429', 'ntfy send failed: offline']);
});

test('the watcher sends ntfy only the window name and the reason, even with no phone subscribed to Web Push', async () => {
  const c = setup({ exec: { ioreg: () => 'HIDIdleTime unknown' } });
  mock.method(console, 'log', () => {});
  const fetch = mock.method(globalThis, 'fetch', async () => ({ ok: true, status: 200, text: async () => '' }));
  const s = c.open('api');
  const ids = { id: undefined };
  const set = (fields) => { ids.id = c.claude(s, { sessionId: ids.id, ...fields }); };
  set({ status: 'busy' });
  c.srv.watchWindows(); // off and no subscriptions: nothing is watched
  c.srv.state.ntfy.set({ on: true });
  c.srv.watchWindows();
  set({ status: 'idle' });
  c.srv.watchWindows();
  await tick(10);
  const sent = fetch.mock.calls.map((x) => JSON.parse(x.arguments[1].body));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].title, 'api: your turn');
  assert.equal(sent[0].message, 'Claude finished and is waiting for you.');
  assert.deepEqual(Object.keys(sent[0]).sort(), ['message', 'priority', 'tags', 'title', 'topic']);
  // With a phone on Web Push too, "your turn" goes to Web Push alone: nothing comes twice.
  const ua = makeSub();
  c.srv.state.push.subs = [ua.sub];
  set({ status: 'busy' });
  c.srv.watchWindows();
  set({ status: 'idle' });
  c.srv.watchWindows();
  await tick(10);
  assert.deepEqual(fetch.mock.calls.map((x) => x.arguments[0]), ['https://ntfy.sh', ua.sub.endpoint]);
});

test('deliver gives one notification: Web Push when a device has it, with a quiet ntfy copy for the kinds with buttons', async () => {
  const c = setup();
  mock.method(console, 'log', () => {});
  const fetch = mock.method(globalThis, 'fetch', async () => ({ ok: true, status: 201, text: async () => '' }));
  const ua = makeSub();
  // Each call's URL, with "(quiet)" when it asked ntfy.sh for no push.
  const to = async (e) => {
    const n = fetch.mock.calls.length;
    await c.srv.deliver(e);
    await tick(5);
    return fetch.mock.calls.slice(n).map((x) => `${x.arguments[0]}${x.arguments[1].headers?.['X-Firebase'] === 'no' ? ' (quiet)' : ''}`);
  };
  const e = (kind) => ({ kind, brief: 'b', title: 't', body: 'x', tag: 'w', url: '/m' });
  assert.deepEqual(await to(e('turn')), [], 'nothing to send to');
  c.srv.state.push.subs = [ua.sub];
  assert.deepEqual(await to(e('turn')), [ua.sub.endpoint], 'ntfy off: Web Push');
  assert.deepEqual(await to(e('permission')), [ua.sub.endpoint], 'ntfy off: no ntfy copy');
  c.srv.state.ntfy.set({ on: true });
  for (const kind of ['permission', 'question', 'wrapped']) assert.deepEqual((await to(e(kind))).sort(), ['https://ntfy.sh (quiet)', ua.sub.endpoint].sort(), kind);
  for (const kind of ['turn', 'asked', 'context', 'limit', 'battery', 'job', 'until']) assert.deepEqual(await to(e(kind)), [ua.sub.endpoint], kind);
  c.srv.state.push.subs = [];
  assert.deepEqual(await to(e('battery')), ['https://ntfy.sh'], 'no Web Push device: ntfy is the notification, with a push');
  const body = JSON.parse(fetch.mock.calls.at(-1).arguments[1].body);
  assert.deepEqual([body.title, body.message, 'actions' in body], ['t', 'b', false]);
  assert.deepEqual(await to(e('question')), ['https://ntfy.sh'], 'a kind with buttons too');
});

test('the ntfy routes read, change, and test the setting', async () => {
  const c = setup();
  mock.method(console, 'error', () => {});
  const h = await listen(c.srv);
  const fetch = mock.method(globalThis, 'fetch', async () => ({ ok: true, status: 200 }));
  try {
    assert.deepEqual((await h.request('GET', '/api/ntfy')).json, { on: false, topic: null, replies: ['go', '/wrap-up'], server: 'https://ntfy.sh', url: null });
    assert.equal((await h.request('POST', '/api/ntfy/test')).status, 409);
    assert.equal((await h.request('POST', '/api/ntfy', { body: { on: 'yes' } })).status, 400);
    const on = await h.request('POST', '/api/ntfy', { body: { on: true } });
    assert.equal(on.json.on, true);
    assert.deepEqual((await h.request('POST', '/api/ntfy/test')).json, { ok: true });
    assert.equal(JSON.parse(fetch.mock.calls.at(-1).arguments[1].body).tags[0], 'white_check_mark');
    fetch.mock.mockImplementation(async () => ({ ok: false, status: 500 }));
    const bad = await h.request('POST', '/api/ntfy/test');
    assert.deepEqual([bad.status, bad.json.error], [502, 'ntfy.sh did not take the message']);
  } finally { await h.close(); }
});

test('cleanActions keeps up to 3 view or http buttons with an https link, and drops a list with anything else', () => {
  const view = { action: 'view', label: 'Open', url: 'https://example.com/a' };
  const http = { action: 'http', label: 'Close space', url: 'https://mac.ts.net:8443/api/wrapped/close/abc', method: 'POST', clear: true };
  assert.deepEqual(ntfyLib.cleanActions([view, http]), [view, http]);
  assert.deepEqual(ntfyLib.cleanActions([{ ...view, method: 'PATCH', extra: 1 }]), [view], 'a view button has no method; other fields are dropped');
  assert.deepEqual(ntfyLib.cleanActions([{ action: 'http', label: 'Go', url: 'https://x.example' }]), [{ action: 'http', label: 'Go', url: 'https://x.example' }]);
  assert.deepEqual(ntfyLib.cleanActions([{ ...view, clear: false }]), [{ ...view, clear: false }]);
  const bad = [
    undefined, null, 'x', {}, [], [view, view, view, view],
    [null], [{ ...view, action: 'broadcast' }], [{ ...view, action: undefined }],
    [{ ...view, label: '' }], [{ ...view, label: '  ' }], [{ ...view, label: 5 }], [{ ...view, label: 'x'.repeat(41) }],
    [{ ...view, url: 'http://example.com' }], [{ ...view, url: 'https://exa mple.com' }], [{ ...view, url: 5 }], [{ ...view, url: `https://e.com/${'a'.repeat(2000)}` }], [{ ...view, url: 'javascript:alert(1)' }],
    [{ ...http, method: 'PATCH' }], [{ ...http, method: 'post' }], [{ ...http, clear: 'yes' }], [view, { ...http, url: 'ftp://x' }],
  ];
  for (const b of bad) assert.equal(ntfyLib.cleanActions(b), null, JSON.stringify(b)?.slice(0, 80));
  assert.equal(ntfyLib.cleanActions([view, view, view]).length, 3);
});

test('send passes valid buttons through as ntfy actions and leaves invalid ones off, still sending the message', async () => {
  const n = ntfyLib.createNtfy(tmpFile());
  n.set({ on: true });
  const fetch = mock.method(globalThis, 'fetch', async () => ({ ok: true, status: 200 }));
  const errors = mock.method(console, 'error', () => {});
  const http = { action: 'http', label: 'Close space', url: 'https://mac.ts.net:8443/api/wrapped/close/abc', method: 'POST', clear: true };
  assert.equal(await n.send({ title: 'repo is wrapped up', brief: 'b', tag: 'wrapped', actions: [http] }), 'ok');
  assert.deepEqual(JSON.parse(fetch.mock.calls[0].arguments[1].body).actions, [http]);
  assert.equal(await n.send({ title: 't', brief: 'b', tag: 'wrapped', actions: [{ ...http, url: 'http://x' }] }), 'ok');
  assert.equal('actions' in JSON.parse(fetch.mock.calls[1].arguments[1].body), false);
  assert.deepEqual(errors.mock.calls.map((c) => c.arguments.join(' ')), ['ntfy: buttons left off (not valid)']);
  await n.send({ title: 't', brief: 'b', tag: 'turn' });
  assert.equal('actions' in JSON.parse(fetch.mock.calls[2].arguments[1].body), false);
  assert.equal(errors.mock.calls.length, 1, 'no buttons asked for: nothing logged');
});

test('send passes an https click link through and leaves any other off', async () => {
  const n = ntfyLib.createNtfy(tmpFile());
  n.set({ on: true });
  const fetch = mock.method(globalThis, 'fetch', async () => ({ ok: true, status: 200 }));
  const body = (i) => JSON.parse(fetch.mock.calls[i].arguments[1].body);
  await n.send({ title: 't', brief: 'b', tag: 'turn', click: 'https://mac.ts.net:8443/m?w=abc' });
  assert.equal(body(0).click, 'https://mac.ts.net:8443/m?w=abc');
  for (const click of ['http://mac.ts.net/m?w=abc', 'javascript:alert(1)', 'https://a b', `https://x/${'a'.repeat(2000)}`, 42]) await n.send({ title: 't', brief: 'b', tag: 'turn', click });
  for (let i = 1; i <= 5; i++) assert.equal('click' in body(i), false, `call ${i}`);
  await n.send({ title: 't', brief: 'b', tag: 'turn' });
  assert.equal('click' in body(6), false);
});
