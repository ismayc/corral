// Close space on the notification for a window just wrapped up: the offer the watcher makes, the buttons it
// sends through Web Push and ntfy, and POST /api/wrapped/close/<code>, which checks everything again.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { mock } = require('node:test');
const { setup, makeSub, decryptPush } = require('../helpers/claude');
const { listen, tick } = require('../helpers/server');
const { fakeHerdr } = require('../helpers/platform');

const TAILNET = { host: 'mac.tail1234.ts.net:8443', origin: 'https://mac.tail1234.ts.net:8443', url: 'https://mac.tail1234.ts.net:8443/', logins: new Set(['me@example.com']), machine: 'mac', served: true };
const WRAP = { type: 'user', message: { role: 'user', content: '<command-name>/wrap-up</command-name>\n<command-args></command-args>' } };
const META = { type: 'user', isMeta: true, message: { role: 'user', content: 'Base directory for this skill: ...' } };
const TYPED = { type: 'user', message: { role: 'user', content: 'one more thing' } };
const CLEAR = { type: 'user', message: { role: 'user', content: '<command-name>/clear</command-name>\n<command-args></command-args>' } };
const HEX = /^[0-9a-f]{32}$/;

function sh(dir, ...args) {
  const r = spawnSync('git', ['-C', dir, '-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}
// A repo with one commit, pushed to a bare remote it tracks.
function makeRepo(home) {
  const dir = path.join(home, 'repo');
  fs.mkdirSync(dir);
  sh(dir, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'alpha\n');
  sh(dir, 'add', '.');
  sh(dir, 'commit', '-q', '-m', 'first');
  const bare = path.join(home, 'remote.git');
  spawnSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
  sh(dir, 'remote', 'add', 'origin', bare);
  sh(dir, 'push', '-q', '-u', 'origin', 'main');
  return dir;
}

test.afterEach(() => mock.restoreAll());

// A server with fake herdr (one space, w1), a git repo, a window in the space whose Claude is idle, a subscribed
// phone, and ntfy on. `step` runs one watcher pass and returns the Web Push payloads and ntfy bodies it sent.
function world({ space = 'w1', subscribe = true, ntfyOn = true } = {}) {
  const herdr = { calls: [] };
  const io = { out: 'HIDIdleTime unknown' };
  const c = setup({ exec: { ioreg: () => io.out, herdr: fakeHerdr(herdr) } });
  c.idleFor = (seconds) => { io.out = `"HIDIdleTime" = ${seconds * 1e9}`; };
  c.logs = [];
  mock.method(console, 'log', (...a) => { c.logs.push(a.join(' ')); });
  mock.method(console, 'error', () => {});
  c.herdr = herdr;
  c.dir = makeRepo(c.home);
  herdr.snap = { workspaces: [{ workspace_id: 'w1', label: 'Repo' }], panes: [{ workspace_id: 'w1', cwd: c.dir }] };
  herdr.other = (args) => {
    if (args[1] === 'close') herdr.snap.workspaces = herdr.snap.workspaces.filter((w) => w.workspace_id !== args[2]);
    return '';
  };
  c.ua = makeSub();
  if (subscribe) c.srv.state.push.subs = [c.ua.sub];
  if (ntfyOn) c.srv.state.ntfy.set({ on: true });
  c.fetch = mock.method(globalThis, 'fetch', async () => ({ status: 201, ok: true, text: async () => '' }));
  c.s = c.srv.createSession(c.dir, 'repo', space);
  c.sid = c.claude(c.s, { status: 'busy', cwd: c.dir });
  c.transcript(c.sid, [TYPED]);
  c.state = (status, lines) => { c.claude(c.s, { sessionId: c.sid, status, cwd: c.dir }); if (lines) c.transcript(c.sid, lines); };
  let seen = 0;
  c.sent = () => {
    const calls = c.fetch.mock.calls.slice(seen);
    seen = c.fetch.mock.calls.length;
    return {
      push: calls.filter((x) => x.arguments[0] === c.ua.sub.endpoint).map((x) => JSON.parse(decryptPush(c.ua, x.arguments[1].body).text)),
      ntfy: calls.filter((x) => x.arguments[0] === 'https://ntfy.sh').map((x) => JSON.parse(x.arguments[1].body)),
    };
  };
  c.step = async () => { c.srv.watchWindows(); await tick(10); return c.sent(); };
  // Passes until git has answered and the window counts as wrapped up (or 2 seconds); returns all that was sent.
  c.wrapUp = async () => {
    c.state('idle', [WRAP, META]);
    const all = { push: [], ntfy: [] };
    for (let i = 0; i < 100; i++) {
      const r = await c.step();
      all.push.push(...r.push);
      all.ntfy.push(...r.ntfy);
      if (c.srv.state.wrapSeen.has(c.s.id)) break;
      await tick(10);
    }
    return all;
  };
  return c;
}
const offers = (c) => [...c.srv.state.wrapOffers.entries()];
const wrappedOnly = (list) => list.filter((m) => /is wrapped up$/.test(m.title));

test('entering the wrapped-up state makes one offer, sent by Web Push with a Close space button and by ntfy with an http button', async () => {
  const c = world();
  c.srv.state.tailnet = TAILNET;
  await c.step(); // the first look: busy is old news
  const sent = await c.wrapUp();
  const [[code, offer]] = offers(c);
  assert.match(code, HEX);
  assert.deepEqual({ ...offer, created: typeof offer.created }, { windowId: c.s.id, spaceId: 'w1', label: 'repo', created: 'number' });
  const [push] = wrappedOnly(sent.push);
  assert.deepEqual(push, {
    title: 'repo is wrapped up', body: 'Its work is pushed. Close space closes the herdr space and its windows; the folder stays.',
    tag: `${c.s.id}-wrapped`, url: `/m?w=${c.s.id}`, actions: [{ action: 'close', title: 'Close space' }], close: { code },
  });
  const [n] = wrappedOnly(sent.ntfy);
  assert.equal(n.message, 'Its work is pushed. Close space closes its herdr space.');
  assert.deepEqual(n.tags, ['white_check_mark']);
  assert.deepEqual(n.actions, [{ action: 'http', label: 'Close space', url: `https://mac.tail1234.ts.net:8443/api/wrapped/close/${code}`, method: 'POST', clear: true }]);
  assert.ok(c.logs.some((l) => l === `wrapped up: repo (${c.s.id}), Close space offered`));
  // Still wrapped up: nothing more.
  for (let i = 0; i < 3; i++) assert.deepEqual(wrappedOnly((await c.step()).push), []);
  assert.equal(offers(c).length, 1);
});

test('a later /wrap-up offers again only after the window left the state, and the new offer replaces the old', async () => {
  const c = world();
  await c.step();
  await c.wrapUp();
  const [[first]] = offers(c);
  c.state('idle', [WRAP, META, TYPED]);
  await c.step();
  assert.equal(c.srv.state.wrapSeen.has(c.s.id), false, 'typed after: left the state');
  const again = await c.wrapUp();
  assert.equal(wrappedOnly(again.push).length, 1);
  const [[second]] = offers(c);
  assert.notEqual(second, first);
  assert.equal(c.srv.state.wrapOffers.has(first), false);
});

test('the ntfy notice has no button unless tailscale serve carries the tailnet address', async () => {
  for (const tailnet of [null, { ...TAILNET, served: false }]) {
    const c = world();
    c.srv.state.tailnet = tailnet;
    await c.step();
    const sent = await c.wrapUp();
    const [n] = wrappedOnly(sent.ntfy);
    assert.equal(n.title, 'repo is wrapped up');
    assert.equal('actions' in n, false);
    const [p] = wrappedOnly(sent.push);
    assert.equal('ntfyActions' in p, false, 'Web Push never gets the ntfy fields');
  }
});

test('no offer for a muted window, with the setting off, for a window outside a herdr space, or on the first look', async () => {
  const muted = world();
  await muted.step();
  muted.srv.state.push.muted[muted.s.id] = true;
  assert.deepEqual(wrappedOnly((await muted.wrapUp()).push), []);
  assert.deepEqual(offers(muted), []);

  const off = world();
  await off.step();
  off.srv.state.push.prefs.wrapped = false;
  assert.deepEqual(wrappedOnly((await off.wrapUp()).ntfy), []);
  assert.deepEqual(offers(off), []);

  const loose = world({ space: null });
  await loose.step();
  assert.deepEqual(wrappedOnly((await loose.wrapUp()).push), []);
  assert.deepEqual(offers(loose), []);

  // Wrapped up before the watcher's first look: no offer, also after git answers.
  const first = world();
  const early = await first.wrapUp();
  for (let i = 0; i < 10; i++) { early.push.push(...(await first.step()).push); await tick(20); }
  assert.deepEqual(wrappedOnly(early.push), []);
  assert.deepEqual(offers(first), []);
});

test('a /wrap-up that left a commit to push is offered once the commit reaches the remote', async () => {
  const c = world();
  await c.step();
  fs.writeFileSync(path.join(c.dir, 'a.txt'), 'changed\n');
  sh(c.dir, 'commit', '-q', '-am', 'second');
  c.state('idle', [WRAP, META]);
  const before = [];
  for (let i = 0; i < 10; i++) { before.push(...(await c.step()).push); await tick(20); }
  assert.deepEqual(wrappedOnly(before), []);
  assert.equal(c.srv.state.wrapSeen.has(c.s.id), false);
  sh(c.dir, 'push', '-q');
  const now = Date.now();
  mock.method(Date, 'now', () => now + 11000); // past wrapState's 10-second cache
  const sent = await c.wrapUp();
  assert.equal(wrappedOnly(sent.push).length, 1);
});

test('the away rule holds the offer back like any other notice', async () => {
  const c = world();
  await c.step();
  c.idleFor(5); // the Mac was used 5 seconds ago
  const sent = await c.wrapUp();
  assert.equal(c.srv.state.wrapSeen.has(c.s.id), true);
  assert.deepEqual(wrappedOnly(sent.push), []);
  assert.deepEqual(wrappedOnly(sent.ntfy), []);
});

test('no offer while Claude works, before git answers for a cleared conversation, or for a window with no transcript', async () => {
  const c = world();
  await c.step();
  c.state('busy', [WRAP, META]);
  await c.step();
  c.state('idle', [WRAP, META, CLEAR]);
  for (let i = 0; i < 5; i++) { await c.step(); await tick(20); }
  assert.equal(c.srv.state.wrapSeen.has(c.s.id), false, 'cleared after /wrap-up');
  const other = c.srv.createSession(c.dir, 'nofile', 'w1');
  c.claude(other, { status: 'idle', cwd: c.dir }); // a conversation with no transcript yet
  const shell = c.srv.createSession(c.dir, 'shell', 'w1'); // no Claude at all
  await c.step();
  assert.equal(c.srv.state.wrapSeen.has(other.id) || c.srv.state.wrapSeen.has(shell.id), false);
  assert.deepEqual(offers(c), []);
});

test('an offer for a window that is closed is forgotten by the watcher; an expired offer is dropped at the next offer', async () => {
  const c = world();
  await c.step();
  c.srv.state.wrapOffers.set('f'.repeat(32), { windowId: 'gone', spaceId: 'w9', label: 'old', created: Date.now() - 25 * 3600 * 1000 });
  c.srv.state.wrapOffers.set('e'.repeat(32), { windowId: 'other', spaceId: 'w9', label: 'fresh', created: Date.now() });
  await c.wrapUp();
  assert.equal(c.srv.state.wrapOffers.has('f'.repeat(32)), false);
  assert.equal(c.srv.state.wrapOffers.has('e'.repeat(32)), true);
  c.srv.state.wrapSeen.add('ghost');
  await c.step();
  assert.equal(c.srv.state.wrapSeen.has('ghost'), false);
});

test('turning off every channel forgets which windows were wrapped up', async () => {
  const c = world();
  await c.step();
  await c.wrapUp();
  c.srv.state.push.subs = [];
  c.srv.state.ntfy.set({ on: false });
  c.srv.watchWindows();
  assert.equal(c.srv.state.wrapSeen.size, 0);
});

// --- POST /api/wrapped/close/<code> ---

async function served(c) {
  const h = await listen(c.srv);
  c.h = h;
  c.close = (code, headers = {}) => h.request('POST', `/api/wrapped/close/${code}`, { headers: { origin: null, 'content-type': null, ...headers } });
  return h;
}
// An offer as the watcher makes it, without waiting for it.
function offer(c, extra = {}) {
  const code = require('crypto').randomBytes(16).toString('hex');
  c.srv.state.wrapOffers.set(code, { windowId: c.s.id, spaceId: 'w1', label: 'repo', created: Date.now(), ...extra });
  return code;
}

test('Close space closes the space once; a second tap of the same button is refused', async () => {
  const c = world();
  c.state('idle', [WRAP, META]);
  const h = await served(c);
  try {
    const code = offer(c);
    const ok = await c.close(code);
    assert.deepEqual([ok.status, ok.json], [200, { ok: true, label: 'Repo', windows: 1 }]);
    assert.equal(c.herdr.calls.filter((a) => a[1] === 'close').length, 1);
    assert.equal(c.srv.sessions.has(c.s.id), false);
    assert.equal(c.srv.state.wrapOffers.has(code), false);
    assert.ok(c.logs.includes(`wrapped close: repo (${c.s.id})`));
    c.sent();
    const again = await c.close(code);
    assert.deepEqual([again.status, again.json], [409, { error: 'This Close space button is unknown or was already used.' }]);
    assert.equal(c.herdr.calls.filter((a) => a[1] === 'close').length, 1);
    await tick(10);
    assert.deepEqual(c.sent(), { push: [], ntfy: [] }, 'an unknown code sends no notice');
  } finally { await h.close(); }
});

test('a malformed code is refused without a notice, and a GET does not close anything', async () => {
  const c = world();
  c.state('idle', [WRAP, META]);
  const h = await served(c);
  try {
    const good = offer(c);
    for (const bad of ['', 'abc', good.toUpperCase(), `${good}0`, good.slice(1), 'g'.repeat(32)]) {
      const r = await c.close(bad);
      assert.deepEqual([r.status, r.json], [400, { error: 'bad code' }], bad);
    }
    assert.equal((await h.request('GET', `/api/wrapped/close/${good}`)).status, 404);
    await tick(10);
    assert.deepEqual(c.sent(), { push: [], ntfy: [] });
    assert.equal(c.srv.state.wrapOffers.has(good), true);
    assert.equal(c.herdr.calls.some((a) => a[1] === 'close'), false);
    assert.deepEqual(await c.srv.closeWrapped(5), { status: 400, error: 'bad code' });
  } finally { await h.close(); }
});

// Taps a known offer under `arrange` and checks the refusal: 409, the reason, the code used up, the notice sent.
async function refused(arrange, reason, extra) {
  const c = world();
  c.state('idle', [WRAP, META]);
  const h = await served(c);
  try {
    const code = offer(c, extra);
    await arrange(c);
    c.sent();
    const r = await c.close(code);
    assert.deepEqual([r.status, r.json], [409, { error: `Not closed: ${reason}.` }], reason);
    assert.equal(c.srv.state.wrapOffers.has(code), false, 'a refused code is used up');
    if (reason !== 'herdr could not close the space') assert.equal(c.herdr.calls.some((a) => a[1] === 'close'), false, 'not closed');
    await tick(10);
    const sent = c.sent();
    const body = `${reason[0].toUpperCase()}${reason.slice(1)}.`;
    assert.deepEqual(sent.push, [{ title: 'repo not closed', body, tag: `${c.s.id}-wrapped`, url: `/m?w=${c.s.id}` }]);
    assert.deepEqual(sent.ntfy.map((n) => [n.title, n.message, 'actions' in n]), [['repo not closed', body, false]]);
    assert.ok(c.logs.includes(`wrapped close refused for repo (${c.s.id}): ${reason}`));
    const again = await c.close(code);
    assert.equal(again.status, 409);
  } finally { await h.close(); }
}

test('a button more than 24 hours old is refused', () => refused(() => {}, 'the button is more than 24 hours old', { created: Date.now() - 24 * 3600 * 1000 - 1000 }));
test('a closed window is refused', () => refused((c) => c.srv.sessions.delete(c.s.id), 'its window is closed'));
test('a window whose Claude quit is refused', () => refused((c) => fs.rmSync(path.join(c.home, '.claude', 'sessions'), { recursive: true }), 'Claude is no longer running in its window'));
test('a window whose Claude is working again is refused', () => refused((c) => c.state('busy'), 'Claude is working again'));
test('a window whose Claude waits on a prompt is refused', () => refused((c) => c.claude(c.s, { sessionId: c.sid, status: 'waiting', waitingFor: 'permission', cwd: c.dir }), 'Claude is waiting for you'));
test('a window with something typed after /wrap-up is refused', () => refused((c) => c.state('idle', [WRAP, META, TYPED]), 'something was typed after /wrap-up'));
test('a window cleared after /wrap-up is refused', () => refused((c) => c.state('idle', [WRAP, META, CLEAR]), 'something was typed after /wrap-up'));
test('a window with a commit not pushed is refused', () => refused((c) => {
  fs.writeFileSync(path.join(c.dir, 'a.txt'), 'changed\n');
  sh(c.dir, 'commit', '-q', '-am', 'second');
}, 'git shows work not pushed'));
test('a space already closed is refused', () => refused((c) => { c.herdr.snap.workspaces = []; }, 'its herdr space is already closed'));
test('herdr not answering is refused', () => refused((c) => { c.herdr.fail = true; }, 'herdr is not reachable'));
test('herdr failing to close the space is refused with its reason', () => refused((c) => { c.herdr.other = () => { throw new Error('no'); }; }, 'herdr could not close the space'));

test('the route needs no Origin or JSON body, but still needs an allowed tailnet login', async () => {
  const c = world();
  c.srv.state.tailnet = TAILNET;
  c.state('idle', [WRAP, META]);
  const h = await served(c);
  try {
    const remote = (login) => ({ host: TAILNET.host, ...(login ? { 'tailscale-user-login': login } : {}) });
    const code = offer(c);
    assert.equal((await c.close(code, remote('stranger@example.com'))).status, 403);
    assert.equal((await c.close(code, remote(null))).status, 403);
    assert.equal((await c.close(code, { host: 'evil.example' })).status, 403);
    assert.equal(c.srv.state.wrapOffers.has(code), true, 'a refused request does not use up the code');
    const ok = await c.close(code, remote('me@example.com'));
    assert.deepEqual([ok.status, ok.json.ok], [200, true]);
    // The other POST routes still check the Origin.
    const other = await h.request('POST', '/api/restore/dismiss', { body: {}, headers: { ...remote('me@example.com'), origin: null } });
    assert.deepEqual([other.status, other.json], [403, { error: 'bad origin' }]);
    // The service worker's request, with its Origin and JSON body, works too.
    c.s = c.srv.createSession(c.dir, 'repo', 'w1');
    c.sid = c.claude(c.s, { status: 'idle', cwd: c.dir });
    c.transcript(c.sid, [WRAP, META]);
    c.herdr.snap.workspaces = [{ workspace_id: 'w1', label: 'Repo' }];
    const code2 = offer(c);
    const sw = await h.request('POST', `/api/wrapped/close/${code2}`, { body: {}, headers: { host: TAILNET.host, origin: TAILNET.origin, 'tailscale-user-login': 'me@example.com' } });
    assert.equal(sw.status, 200);
  } finally { await h.close(); }
});
