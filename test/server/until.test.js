// Close until a date (lib/until.js and its routes): a Claude window, with its space, closed now and opened
// again at a set time with the same conversation, and a notice quoting Claude's last reply.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { mock } = test;
const untilLib = require('../../lib/until');
const { setup, makeSub, decryptPush } = require('../helpers/claude');
const { listen, tick } = require('../helpers/server');
const { fakeHerdr } = require('../helpers/platform');

const ID = '11111111-2222-4333-8444-555555555555';
const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'corral-until-')), 'until.json');

test('the store keeps items soonest first across a restart, and drops one that keeps failing from due', () => {
  const file = tmpFile();
  const u = untilLib.createUntil(file);
  assert.deepEqual(u.list(), []);
  const late = u.add({ at: 300, label: 'late', note: 'x'.repeat(500) });
  const soon = u.add({ at: 100, label: 'soon' });
  assert.equal(late.note.length, 400);
  assert.deepEqual([soon.note, soon.tries, soon.error], ['', 0, null]);
  const again = untilLib.createUntil(file);
  assert.deepEqual(again.list().map((e) => e.label), ['soon', 'late']);
  assert.equal(again.get(late.id).at, 300);
  assert.equal(again.get('nope'), null);
  assert.deepEqual(again.due(200).map((e) => e.label), ['soon']);
  assert.deepEqual(again.due(300).map((e) => e.label), ['soon', 'late']);
  for (let i = 0; i < untilLib.MAX_TRIES; i++) again.failed(soon.id, 'herdr is down');
  again.failed('nope', 'ignored');
  assert.deepEqual([again.get(soon.id).tries, again.get(soon.id).error], [untilLib.MAX_TRIES, 'herdr is down']);
  assert.deepEqual(again.due(300).map((e) => e.label), ['late']);
  assert.equal(again.remove(late.id), true);
  assert.equal(again.remove(late.id), false);
  assert.deepEqual(untilLib.createUntil(file).list().map((e) => e.label), ['soon']);
});

test('items follow a project folder that moved, and nothing is saved when none did', () => {
  const file = tmpFile();
  const u = untilLib.createUntil(file);
  const a = u.add({ at: 100, root: '/old', label: 'old' });
  const b = u.add({ at: 200, root: '/other', label: 'other' });
  const before = fs.readFileSync(file, 'utf8');
  assert.equal(u.moved('/nope', '/new', 'new'), 0);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.equal(u.moved('/old', '/new', 'new'), 1);
  const again = untilLib.createUntil(file);
  assert.deepEqual([again.get(a.id).root, again.get(a.id).label, again.get(b.id).root], ['/new', 'new', '/other']);
});

test('the store starts empty from a bad file, skips bad items, and logs a failed save', () => {
  const file = tmpFile();
  fs.writeFileSync(file, '{nope');
  assert.deepEqual(untilLib.createUntil(file).list(), []);
  fs.writeFileSync(file, JSON.stringify({ not: 'a list' }));
  assert.deepEqual(untilLib.createUntil(file).list(), []);
  fs.writeFileSync(file, JSON.stringify([null, { id: 'a' }, { id: 'b', at: 5 }, { id: 7, at: 5 }]));
  assert.deepEqual(untilLib.createUntil(file).list().map((e) => e.id), ['b']);
  const log = mock.method(console, 'log', () => {});
  const u = untilLib.createUntil(path.join(file, 'no', 'such', 'dir.json'));
  u.add({ at: 1 });
  assert.match(log.mock.calls[0].arguments[0], /^could not save /);
  log.mock.restore();
});

// A server with a herdr space "Spaced" for repos/spaced, a conversation started there, and a subscribed phone.
async function withServer(fn) {
  const herdr = { calls: [], snap: {} };
  const c = setup({ exec: { herdr: fakeHerdr(herdr) } });
  mock.method(console, 'log', () => {});
  const spaced = path.join(c.home, 'repos', 'spaced');
  fs.mkdirSync(spaced, { recursive: true });
  const space = { workspace_id: 'sp1', number: 1, label: 'Spaced' };
  herdr.snap = { workspaces: [space], panes: [{ workspace_id: 'sp1', cwd: spaced }] };
  herdr.other = (args) => {
    if (args[1] === 'close') herdr.snap = { workspaces: [], panes: [] };
    if (args[1] === 'create') herdr.snap = { workspaces: [{ ...space, workspace_id: 'sp2' }], panes: [{ workspace_id: 'sp2', cwd: args[3] }] };
    return '';
  };
  const now = new Date().toISOString();
  c.transcript(ID, [
    { type: 'user', cwd: spaced, timestamp: now, message: { role: 'user', content: 'wait for Riya' } },
    { type: 'assistant', timestamp: now, message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'text', text: 'OK, we will wait for Riya until December 2.\n\nMore later.' }], usage: { input_tokens: 10, output_tokens: 10 } } },
  ], spaced.replace(/[^A-Za-z0-9]/g, '-'));
  const ua = makeSub();
  c.srv.state.push.subs = [ua.sub];
  const fetch = mock.method(globalThis, 'fetch', async () => ({ status: 201, ok: true, text: async () => '' }));
  c.pushes = () => fetch.mock.calls.map((x) => JSON.parse(decryptPush(ua, x.arguments[1].body).text));
  c.ntfy = mock.method(c.srv.state.ntfy, 'send', () => {});
  await c.srv.herdrSnapshot();
  // The ledger skips temporary folders, where the test home is; a real project folder is in it.
  c.srv.ledger.set(spaced, { root: spaced, label: 'Spaced', firstSeen: 1, lastSeen: 1 });
  const h = await listen(c.srv);
  try { await fn({ c, req: h.request, herdr, spaced }); } finally { await h.close(); }
}

test('POST /api/until refuses bad bodies, past times, missing windows, shells, and a busy Claude', () => withServer(async ({ c, req, spaced }) => {
  const at = Date.now() + 86400000;
  assert.equal((await req('POST', '/api/until', { raw: '{nope' })).status, 400);
  assert.deepEqual((await req('POST', '/api/until', { body: { window: 'x', at: Date.now() - 1 } })).json, { error: 'pick a time in the future' });
  assert.deepEqual((await req('POST', '/api/until', { body: { window: 'x', at: 'soon' } })).json, { error: 'pick a time in the future' });
  assert.deepEqual((await req('POST', '/api/until', { body: { window: 'x', at } })).json, { error: 'no window is open there' });
  assert.equal((await req('POST', '/api/until', { body: { space: 'sp1', at } })).status, 404);
  const s = c.srv.createSession(spaced, 'w', 'sp1');
  assert.deepEqual((await req('POST', '/api/until', { body: { space: 'sp1', at } })).json, { error: 'no Claude conversation runs in that window' });
  c.claude(s, { sessionId: ID, status: 'busy' });
  assert.deepEqual((await req('POST', '/api/until', { body: { window: s.id, at } })).json, { error: 'Claude is working there; wait until it finishes' });
  assert.deepEqual((await req('GET', '/api/until')).json, { items: [] });
}));

test('a window in a space closes with its space, waits, then opens again in a new space with a notice', () => withServer(async ({ c, req, herdr, spaced }) => {
  const s = c.srv.createSession(spaced, 'w', 'sp1');
  c.claude(s, { sessionId: ID, status: 'idle' });
  const at = Date.now() + 3600000;
  const r = await req('POST', '/api/until', { body: { space: 'sp1', at } });
  assert.equal(r.status, 200);
  assert.deepEqual([r.json.label, r.json.root, r.json.space, r.json.sessionId, r.json.at], ['Spaced', spaced, true, ID, at]);
  assert.equal(r.json.note, 'OK, we will wait for Riya until December 2.');
  assert.equal(c.srv.sessions.has(s.id), false);
  assert.ok(herdr.calls.some((a) => a[0] === 'workspace' && a[1] === 'close' && a[2] === 'sp1'));
  assert.deepEqual((await req('GET', '/api/until')).json.items.map((x) => x.label), ['Spaced']);
  // The Mac page's Inactive projects shows when it comes back.
  const item = c.srv.state.until.list()[0];
  const listed = (await req('GET', '/api/projects')).json.projects.find((x) => x.root === spaced);
  assert.deepEqual([listed.open, listed.until], [false, { id: item.id, at }]);
  // Forgetting the project (the x in Inactive projects) does not stop it from coming back.
  c.srv.ledger.delete(spaced);
  // Not yet: nothing opens.
  await c.srv.reopenDue(at - 1);
  assert.equal(c.srv.state.until.list().length, 1);
  // Its time: the space comes back, the conversation resumes in it, and the phone hears.
  await c.srv.reopenDue(at);
  assert.deepEqual(c.srv.state.until.list(), []);
  assert.ok(herdr.calls.some((a) => a[1] === 'create' && a[3] === spaced));
  const back = [...c.srv.sessions.values()].find((x) => x.space === 'sp2');
  assert.ok(back);
  await tick(10);
  assert.deepEqual(c.pushes().map((p) => [p.title, p.body, p.url]), [['Spaced is back', 'OK, we will wait for Riya until December 2.', `/m?w=${back.id}`]]);
  assert.deepEqual(c.ntfy.mock.calls[0].arguments[0], { title: 'Spaced is back', brief: 'A window you closed until now is open again.', tag: 'until' });
}));

test('a window with no space closes alone; a failed reopen is kept with its error; Open now and Forget work', () => withServer(async ({ c, req, herdr, spaced }) => {
  const s = c.srv.createSession(spaced, 'loose');
  c.claude(s, { sessionId: ID, status: 'idle' });
  const r = await req('POST', '/api/until', { body: { window: s.id, at: Date.now() + 1000 } });
  assert.deepEqual([r.status, r.json.space, r.json.label], [200, false, 'loose']);
  assert.equal(c.srv.sessions.has(s.id), false);
  assert.equal(herdr.calls.some((a) => a[1] === 'close'), false);
  // The space is open for the folder already, so it is not made again; but a window holds it: refused, kept.
  const holder = c.srv.createSession(spaced, 'holder', 'sp1');
  await c.srv.reopenDue(Date.now() + 2000);
  const kept = c.srv.state.until.list()[0];
  assert.deepEqual([kept.tries, kept.error], [1, 'this space already has a window; close it first']);
  assert.equal((await req('POST', '/api/until/open', { body: { id: kept.id } })).status, 409);
  // Open now, once the space is free, opens it and drops it from the list.
  c.srv.sessions.delete(holder.id);
  const opened = await req('POST', '/api/until/open', { body: { id: kept.id } });
  assert.equal(opened.status, 201);
  assert.equal(opened.json.space, 'sp1');
  assert.deepEqual(c.srv.state.until.list(), []);
  await tick(10);
  assert.equal(c.pushes()[0].body, 'OK, we will wait for Riya until December 2.');
  // Forget drops one without opening it; an unknown id is refused.
  const s2 = [...c.srv.sessions.values()].find((x) => x.space === 'sp1');
  c.claude(s2, { sessionId: ID, status: 'idle' });
  herdr.other = () => { throw new Error('no'); };
  assert.deepEqual((await req('POST', '/api/until', { body: { window: s2.id, at: Date.now() + 1000 } })).json, { error: 'herdr could not close the space' });
  assert.deepEqual(c.srv.state.until.list(), []);
  c.srv.state.until.add({ at: 5, label: 'x', sessionId: ID, root: spaced, space: false });
  const id = c.srv.state.until.list()[0].id;
  assert.deepEqual((await req('POST', '/api/until/forget', { body: { id } })).json, { ok: true });
  assert.deepEqual(c.srv.state.until.list(), []);
  assert.deepEqual((await req('POST', '/api/until/open', { body: { id } })).json, { error: 'no such closed window' });
  assert.equal((await req('POST', '/api/until/forget', { raw: '{nope' })).status, 404);
}));

test('a space still open at its time is used as it is; a window with no reply yet keeps an empty note', () => withServer(async ({ c, herdr, spaced }) => {
  // Closed before Claude wrote anything: no note.
  const s = c.srv.createSession(spaced, 'fresh');
  c.claude(s, { sessionId: '99999999-2222-4333-8444-555555555555', status: 'idle' });
  const r = await c.srv.closeUntil({ window: s.id, at: Date.now() + 1000 });
  assert.equal(r.note, '');
  c.srv.state.until.remove(r.id);
  // A space opened again by hand before its time: no new space, the conversation resumes in that one.
  c.srv.state.until.add({ at: 5, label: 'Spaced', sessionId: ID, root: spaced, space: true });
  await c.srv.reopenDue(10);
  assert.equal(herdr.calls.some((a) => a[1] === 'create'), false);
  assert.ok([...c.srv.sessions.values()].some((x) => x.space === 'sp1'));
  assert.deepEqual(c.srv.state.until.list(), []);
}));

test('a space that cannot be made again is kept; a note-less one gets a plain notice; one check runs at a time', () => withServer(async ({ c, herdr, spaced }) => {
  c.srv.state.until.add({ at: 5, label: 'Spaced', sessionId: ID, root: spaced, space: true });
  herdr.snap = { workspaces: [], panes: [] };
  herdr.other = () => { throw new Error('no'); };
  const first = c.srv.reopenDue(10);
  await c.srv.reopenDue(10); // a second check while the first runs does nothing
  await first;
  assert.deepEqual([c.srv.state.until.list()[0].tries, c.srv.state.until.list()[0].error], [1, 'herdr could not create the space']);
  herdr.other = (args) => {
    if (args[1] === 'create') herdr.snap = { workspaces: [{ workspace_id: 'sp3', number: 1, label: 'Spaced' }], panes: [{ workspace_id: 'sp3', cwd: spaced }] };
    return '';
  };
  await c.srv.reopenDue(10);
  assert.deepEqual(c.srv.state.until.list(), []);
  await tick(10);
  assert.equal(c.pushes()[0].body, 'Its window is open again, with the conversation where you left it.');
}));
