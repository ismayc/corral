// Closing a wrapped-up window's herdr space by itself: the watcher starts the close when a window enters the
// wrapped-up state, closeWrapped checks everything again, and one notice says what happened (Web Push, with a
// quiet ntfy copy when ntfy is on; ntfy alone with no Web Push device), standing in for that turn's "your turn" notice.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { mock } = require('node:test');
const { setup, makeSub, decryptPush } = require('../helpers/claude');
const { tick } = require('../helpers/server');
const { fakeHerdr } = require('../helpers/platform');

const WRAP = { type: 'user', message: { role: 'user', content: '<command-name>/wrap-up</command-name>\n<command-args></command-args>' } };
const META = { type: 'user', isMeta: true, message: { role: 'user', content: 'Base directory for this skill: ...' } };
const TYPED = { type: 'user', message: { role: 'user', content: 'one more thing' } };
const CLEAR = { type: 'user', message: { role: 'user', content: '<command-name>/clear</command-name>\n<command-args></command-args>' } };
const CLOSED_BODY = 'Its /wrap-up finished with the work pushed, so Corral closed its herdr space. The folder stays.';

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
const commitLocally = (dir) => {
  fs.writeFileSync(path.join(dir, 'a.txt'), 'changed\n');
  sh(dir, 'commit', '-q', '-am', 'second');
};

test.afterEach(() => mock.restoreAll());

// A server with fake herdr (one space, w1), a git repo, a window in the space whose Claude is busy, a subscribed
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
      ntfy: calls.filter((x) => x.arguments[0] === 'https://ntfy.sh').map((x) => ({ ...JSON.parse(x.arguments[1].body), quiet: x.arguments[1].headers['X-Firebase'] === 'no' })),
    };
  };
  c.step = async () => { c.srv.watchWindows(); await tick(10); return c.sent(); };
  c.closes = () => c.herdr.calls.filter((a) => a[1] === 'close').length;
  // Passes until git has answered and the window counts as wrapped up and its close has ended (or 2 seconds);
  // returns all that was sent.
  c.wrapUp = async (lines = [WRAP, META]) => {
    c.state('idle', lines);
    const all = { push: [], ntfy: [] };
    const add = (r) => { all.push.push(...r.push); all.ntfy.push(...r.ntfy); };
    for (let i = 0; i < 100; i++) {
      add(await c.step());
      if (c.srv.state.wrapSeen.has(c.s.id) && c.logs.some((l) => l.startsWith('wrapped close'))) break;
      await tick(10);
    }
    await tick(20);
    add(c.sent());
    return all;
  };
  return c;
}
const titles = (list) => list.map((m) => m.title);

test('a window that becomes wrapped up has its space closed, and one notice stands in for every other, with a quiet ntfy copy', async () => {
  const c = world();
  await c.step(); // the first look: busy is old news
  const sent = await c.wrapUp();
  assert.equal(c.closes(), 1);
  assert.equal(c.srv.sessions.has(c.s.id), false, 'its window ended with the space');
  assert.ok(c.logs.includes(`wrapped close: repo (${c.s.id})`));
  assert.deepEqual(sent.push, [{ title: 'repo closed', body: CLOSED_BODY, tag: `${c.s.id}-wrapped`, url: `/m?w=${c.s.id}` }], 'the one notification; no "your turn"');
  assert.deepEqual(sent.ntfy.map((n) => [n.title, n.message, n.tags, 'actions' in n, n.quiet]), [['repo closed', CLOSED_BODY, ['white_check_mark'], false, true]], 'the ntfy copy pushes nothing');
  for (let i = 0; i < 3; i++) assert.deepEqual(await c.step(), { push: [], ntfy: [] });
  assert.equal(c.srv.state.turnHeld.size, 0);
});

test('with ntfy off the notice comes by Web Push', async () => {
  const c = world({ ntfyOn: false });
  await c.step();
  const sent = await c.wrapUp();
  assert.equal(c.closes(), 1);
  assert.deepEqual(sent.push, [{ title: 'repo closed', body: CLOSED_BODY, tag: `${c.s.id}-wrapped`, url: `/m?w=${c.s.id}` }]);
  assert.deepEqual(sent.ntfy, []);
});

test('the space is closed even with nothing to send to, and then no notice goes', async () => {
  const c = world({ subscribe: false, ntfyOn: false });
  await c.step();
  const sent = await c.wrapUp();
  assert.equal(c.closes(), 1);
  assert.deepEqual(sent, { push: [], ntfy: [] });
});

test('a muted window is closed without a notice, and the away rule holds the notice back', async () => {
  const muted = world();
  await muted.step();
  muted.srv.state.push.muted[muted.s.id] = true;
  assert.deepEqual(await muted.wrapUp(), { push: [], ntfy: [] });
  assert.equal(muted.closes(), 1);

  const here = world();
  await here.step();
  here.idleFor(5); // the Mac was used 5 seconds ago
  assert.deepEqual(await here.wrapUp(), { push: [], ntfy: [] });
  assert.equal(here.closes(), 1);
});

test('with the setting off, or outside a herdr space, nothing is closed and the turn notice goes at once', async () => {
  const off = world();
  await off.step();
  off.srv.state.push.prefs.wrapped = false;
  const sentOff = await off.wrapUp();
  assert.equal(off.closes(), 0);
  assert.deepEqual(titles(sentOff.push), ['repo: your turn'], '"your turn" goes by Web Push');
  assert.deepEqual(sentOff.ntfy, [], 'one channel');

  const loose = world({ space: null });
  await loose.step();
  const sentLoose = await loose.wrapUp();
  assert.equal(loose.closes(), 0);
  assert.deepEqual(titles(sentLoose.push), ['repo: your turn']);
});

test('a /wrap-up finished before the watcher\'s first look is left open', async () => {
  const c = world();
  const early = await c.wrapUp();
  for (let i = 0; i < 10; i++) { await c.step(); await tick(20); }
  assert.equal(c.closes(), 0);
  assert.deepEqual(early, { push: [], ntfy: [] });
  assert.equal(c.srv.state.wrapPrimed, true);
});

test('a /wrap-up that left a commit to push is not closed; its turn notice goes after 30 seconds, and the close follows the push', async () => {
  const c = world();
  await c.step();
  commitLocally(c.dir);
  c.state('idle', [WRAP, META]);
  const before = { push: [], ntfy: [] };
  for (let i = 0; i < 10; i++) { const r = await c.step(); before.push.push(...r.push); before.ntfy.push(...r.ntfy); await tick(20); }
  assert.deepEqual(before, { push: [], ntfy: [] }, 'the turn notice waits');
  assert.equal(c.srv.state.turnHeld.has(c.s.id), true);
  assert.equal(c.closes(), 0);
  const now = Date.now();
  mock.method(Date, 'now', () => now + 31000); // past TURN_HOLD
  const late = await c.step();
  assert.deepEqual(titles(late.push), ['repo: your turn']);
  assert.deepEqual(late.ntfy, [], 'one channel');
  assert.equal(c.srv.state.turnHeld.size, 0);
  await tick(300); // the git check that pass started ends at +31 seconds
  sh(c.dir, 'push', '-q');
  mock.method(Date, 'now', () => now + 42000); // past wrapState's 10-second cache
  const sent = await c.wrapUp();
  assert.equal(c.closes(), 1);
  assert.deepEqual(titles(sent.ntfy), ['repo closed']);
});

test('a held turn notice is dropped when something is typed, or when the window is gone', async () => {
  const c = world();
  await c.step();
  commitLocally(c.dir);
  c.state('idle', [WRAP, META]);
  await c.step();
  assert.equal(c.srv.state.turnHeld.has(c.s.id), true);
  c.state('idle', [WRAP, META, TYPED]);
  await c.step();
  assert.equal(c.srv.state.turnHeld.size, 0);

  c.srv.state.turnHeld.set('ghost', { turn: { kind: 'turn', title: 'x', brief: 'b' }, at: 0 });
  assert.deepEqual(await c.step(), { push: [], ntfy: [] });
  assert.equal(c.srv.state.turnHeld.size, 0);
  // Turning off every channel forgets them too.
  c.srv.state.turnHeld.set('ghost', { turn: {}, at: 0 });
  c.srv.state.push.subs = [];
  c.srv.state.ntfy.set({ on: false });
  c.srv.watchWindows();
  assert.equal(c.srv.state.turnHeld.size, 0);
});

test('a refused close sends why; a later /wrap-up tries again only after the window left the state', async () => {
  const c = world();
  await c.step();
  const space = c.herdr.snap.workspaces;
  c.herdr.snap.workspaces = []; // herdr no longer lists the space
  const first = await c.wrapUp();
  assert.deepEqual(first.ntfy.map((n) => [n.title, n.message, n.quiet]), [['repo not closed', 'Its herdr space is already closed.', true]]);
  assert.deepEqual(titles(first.push), ['repo not closed']);
  assert.ok(c.logs.includes(`wrapped close refused for repo (${c.s.id}): its herdr space is already closed`));
  for (let i = 0; i < 3; i++) await c.step();
  assert.equal(c.logs.filter((l) => l.startsWith('wrapped close')).length, 1, 'no second try while still wrapped up');
  c.herdr.snap.workspaces = space;
  c.state('idle', [WRAP, META, TYPED]);
  await c.step();
  assert.equal(c.srv.state.wrapSeen.has(c.s.id), false, 'typed after: left the state');
  c.logs.length = 0;
  const again = await c.wrapUp([WRAP, META, TYPED, WRAP, META]);
  assert.deepEqual(titles(again.ntfy), ['repo closed']);
  assert.equal(c.srv.sessions.has(c.s.id), false);
});

test('nothing is closed while Claude works, for a cleared conversation, or for a window with no transcript', async () => {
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
  assert.equal(c.closes(), 0);
  c.srv.state.wrapSeen.add('ghost');
  await c.step();
  assert.equal(c.srv.state.wrapSeen.has('ghost'), false, 'a window that is gone is forgotten');
});

// --- closeWrapped's checks, each made just before the close ---

// Runs closeWrapped under `arrange` and checks the refusal: 409, the reason, nothing closed, the notice sent.
async function refused(arrange, reason) {
  const c = world();
  c.state('idle', [WRAP, META]);
  await arrange(c);
  c.sent();
  const r = await c.srv.closeWrapped({ windowId: c.s.id, spaceId: 'w1', label: 'repo', muted: false });
  assert.deepEqual(r, { status: 409, error: `Not closed: ${reason}.` }, reason);
  if (reason !== 'herdr could not close the space') assert.equal(c.closes(), 0, 'not closed');
  await tick(10);
  const body = `${reason[0].toUpperCase()}${reason.slice(1)}.`;
  assert.deepEqual(c.sent().ntfy.map((n) => [n.title, n.message]), [['repo not closed', body]]);
  assert.ok(c.logs.includes(`wrapped close refused for repo (${c.s.id}): ${reason}`));
}

test('a closed window is refused', () => refused((c) => c.srv.sessions.delete(c.s.id), 'its window is closed'));
test('a window whose Claude quit is refused', () => refused((c) => fs.rmSync(path.join(c.home, '.claude', 'sessions'), { recursive: true }), 'Claude is no longer running in its window'));
test('a window whose Claude is working again is refused', () => refused((c) => c.state('busy'), 'Claude is working again'));
test('a window whose Claude waits on a prompt is refused', () => refused((c) => c.claude(c.s, { sessionId: c.sid, status: 'waiting', waitingFor: 'permission', cwd: c.dir }), 'Claude is waiting for you'));
test('a window with something typed after /wrap-up is refused', () => refused((c) => c.state('idle', [WRAP, META, TYPED]), 'something was typed after /wrap-up'));
test('a window cleared after /wrap-up is refused', () => refused((c) => c.state('idle', [WRAP, META, CLEAR]), 'something was typed after /wrap-up'));
test('a window with a commit not pushed is refused', () => refused((c) => commitLocally(c.dir), 'git shows work not pushed'));
test('a space already closed is refused', () => refused((c) => { c.herdr.snap.workspaces = []; }, 'its herdr space is already closed'));
test('herdr not answering is refused', () => refused((c) => { c.herdr.fail = true; }, 'herdr is not reachable'));
test('herdr failing to close the space is refused with its reason', () => refused((c) => { c.herdr.other = () => { throw new Error('no'); }; }, 'herdr could not close the space'));

test('a successful closeWrapped answers with closeSpace\'s answer', async () => {
  const c = world();
  c.state('idle', [WRAP, META]);
  const r = await c.srv.closeWrapped({ windowId: c.s.id, spaceId: 'w1', label: 'repo', muted: false });
  assert.deepEqual(r, { status: 200, ok: true, label: 'Repo', windows: 1 });
});
