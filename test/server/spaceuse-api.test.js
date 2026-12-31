// The /spaces page's API: GET /api/space-use and POST .../keep, .../close, and .../reopen, and the page route.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { loadServer, listen } = require('../helpers/server');
const { fakeHerdr, writeFile } = require('../helpers/platform');

const realTmp = () => fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'spaceuse-'));

async function world(t) {
  const herdr = { calls: [], snap: { workspaces: [], panes: [] } };
  const h = loadServer({ exec: { herdr: fakeHerdr(herdr), 'herdr-sort-spaces': () => '' } });
  const http = await listen(h.srv);
  t.after(() => http.close());
  return { ...h, http, herdr, req: http.request };
}

test('GET /api/space-use lists each open space by its last prompt and keeps today\'s counts', async (t) => {
  const { req, herdr, home, srv } = await world(t);
  herdr.fail = true;
  const down = await req('GET', '/api/space-use');
  assert.deepEqual([down.status, down.json], [502, { error: 'herdr not reachable' }]);
  herdr.fail = false;
  const used = realTmp();
  const idle = realTmp();
  herdr.snap = {
    workspaces: [{ workspace_id: 'w1', label: 'Used' }, { workspace_id: 'w2', label: 'Idle' }],
    panes: [{ workspace_id: 'w1', cwd: used }, { workspace_id: 'w2', cwd: idle }],
  };
  const now = Date.now();
  writeFile(path.join(home, '.claude/history.jsonl'), `${JSON.stringify({ timestamp: now - 3600000, project: used })}\n${JSON.stringify({ timestamp: now - 100 * 86400000, project: path.join(used, 'sub') })}\n`);
  srv.createSession(os.tmpdir(), 'win', 'w1');
  const ended = srv.createSession(os.tmpdir(), 'done', 'w1');
  ended.exited = true; // an ended window is not counted
  srv.createSession(os.tmpdir(), 'loose'); // a window in no space
  const r = await req('GET', '/api/space-use');
  assert.equal(r.status, 200);
  assert.equal(r.json.since, now - 100 * 86400000);
  assert.deepEqual(r.json.rows.map((x) => [x.label, x.bucket, x.prompts, x.windows]), [['Used', 'active', 2, 1], ['Idle', 'never', 0, 0]]);
  assert.deepEqual(r.json.counts, { open: 2, never: 1, idle90: 0, idle30: 0, active: 1, kept: 0 });
  assert.deepEqual(r.json.trend.map((x) => x.open), [2]);
  assert.deepEqual(r.json.closed, []);
  const saved = JSON.parse(fs.readFileSync(path.join(home, '.local/share/corral/space-use.json'), 'utf8'));
  assert.equal(saved.trend[0].never, 1);
  assert.equal((await srv.spaceUse()).status, 200); // what the hourly timer runs
});

test('POST /api/space-use/keep marks a space, for a time or for good, and takes the mark off', async (t) => {
  const { req, srv } = await world(t);
  assert.deepEqual((await req('POST', '/api/space-use/keep', { raw: '{nope' })).json, { error: 'bad json' });
  const bad = await req('POST', '/api/space-use/keep', { body: { root: '/r/a', days: -3 } });
  assert.equal(bad.status, 400);
  assert.match(bad.json.error, /days must be/);
  const ever = await req('POST', '/api/space-use/keep', { body: { root: '/r/a' } }); // no days: for good
  assert.deepEqual([ever.status, ever.json.ok, ever.json.keep.until], [200, true, null]);
  const some = await req('POST', '/api/space-use/keep', { body: { root: '/r/b', days: 90 } });
  assert.ok(some.json.keep.until > Date.now() + 89 * 86400000);
  const off = await req('POST', '/api/space-use/keep', { body: { root: '/r/a', days: 0 } });
  assert.deepEqual(off.json, { ok: true, keep: null });
  assert.deepEqual(Object.keys(srv.spaceStore.data.keep), ['/r/b']);
});

test('POST /api/space-use/close closes the space and lists it; reopen brings it back and takes it off', async (t) => {
  const { req, herdr, srv } = await world(t);
  assert.equal((await req('POST', '/api/space-use/close', { raw: '{nope' })).status, 400);
  assert.equal((await req('POST', '/api/space-use/close', { body: { space: 5 } })).status, 400);
  const dir = realTmp();
  herdr.snap = { workspaces: [{ workspace_id: 'w1', label: 'One' }], panes: [{ workspace_id: 'w1', cwd: dir }] };
  herdr.other = (args) => {
    if (args[1] === 'close') { herdr.snap = { workspaces: [], panes: [] }; }
    if (args[1] === 'create') herdr.snap = { workspaces: [{ workspace_id: 'w5', label: 'One' }], panes: [{ workspace_id: 'w5', cwd: dir }] };
    return '';
  };
  const none = await req('POST', '/api/space-use/close', { body: { space: 'w9' } });
  assert.equal(none.status, 404);
  assert.deepEqual(srv.spaceStore.data.closed, []);
  const ok = await req('POST', '/api/space-use/close', { body: { space: 'w1' } });
  assert.deepEqual([ok.status, ok.json.label], [200, 'One']);
  assert.deepEqual(srv.spaceStore.data.closed.map((c) => [c.root, c.label]), [[dir, 'One']]);

  assert.equal((await req('POST', '/api/space-use/reopen', { raw: '{nope' })).status, 400);
  assert.equal((await req('POST', '/api/space-use/reopen', { body: { root: 5 } })).status, 400);
  const unknown = await req('POST', '/api/space-use/reopen', { body: { root: '/unknown' } });
  assert.equal(unknown.status, 404);
  srv.ledger.set(dir, { root: dir, label: 'One', firstSeen: 1, lastSeen: 1 }); // temp folders are not recorded by themselves
  const back = await req('POST', '/api/space-use/reopen', { body: { root: dir } });
  assert.deepEqual([back.status, back.json.label], [200, 'One']);
  assert.deepEqual(srv.spaceStore.data.closed, []);
  // Already open again (reopened elsewhere): it still comes off the list.
  srv.spaceStore.closed(dir, 'One');
  const again = await req('POST', '/api/space-use/reopen', { body: { root: dir } });
  assert.equal(again.status, 409);
  assert.deepEqual(srv.spaceStore.data.closed, []);
});

test('a space with no folder is closed but not listed, since it could not be reopened', async (t) => {
  const { req, herdr, srv } = await world(t);
  herdr.snap = { workspaces: [{ workspace_id: 'w1', label: 'Bare' }], panes: [] };
  herdr.other = () => '';
  const ok = await req('POST', '/api/space-use/close', { body: { space: 'w1' } });
  assert.equal(ok.status, 200);
  assert.deepEqual(srv.spaceStore.data.closed, []);
});

test('GET /spaces serves the page', async (t) => {
  const { req } = await world(t);
  const r = await req('GET', '/spaces');
  assert.equal(r.status, 200);
  assert.match(r.text, /<title>Unused spaces · Corral<\/title>/);
  assert.match(r.text, /<script src="\/spaces.js"><\/script>/);
});

test('GET /api/space-use/links lists what a space\'s conversations produced, and keeps it after the transcript goes', async (t) => {
  const { req, herdr, home, srv } = await world(t);
  herdr.fail = true;
  assert.equal((await req('GET', '/api/space-use/links?space=w1')).status, 502);
  herdr.fail = false;
  const root = realTmp();
  herdr.snap = { workspaces: [{ workspace_id: 'w1', label: 'One' }, { workspace_id: 'w2', label: 'Bare' }], panes: [{ workspace_id: 'w1', cwd: root }] };
  assert.equal((await req('GET', '/api/space-use/links?space=w9')).status, 404);
  assert.equal((await req('GET', '/api/space-use/links')).status, 404);
  const dir = path.join(home, '.claude/projects', root.replace(/[^A-Za-z0-9]/g, '-'));
  writeFile(path.join(dir, 'c.jsonl'), `${JSON.stringify({ cwd: root, timestamp: '2026-12-20T10:00:00Z', message: { content: 'Open [Spaces](https://mac.t.ts.net:8443/spaces)' } })}\n`);
  const r = await req('GET', '/api/space-use/links?space=w1');
  assert.equal(r.status, 200);
  assert.equal(r.json.root, root);
  assert.deepEqual(r.json.items.map((x) => [x.kind, x.href, x.label]), [['tailnet', 'https://mac.t.ts.net:8443/spaces', 'Spaces']]);
  fs.rmSync(dir, { recursive: true });
  const again = await req('GET', '/api/space-use/links?space=w1');
  assert.deepEqual(again.json.items.map((x) => x.href), ['https://mac.t.ts.net:8443/spaces']);
  assert.equal(srv.spaceStore.data.links[root].items.length, 1);
});
