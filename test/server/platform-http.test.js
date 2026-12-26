const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { loadServer, listen, PORT, ROOT } = require('../helpers/server');
const { quiet, fakeHerdr, writeFile } = require('../helpers/platform');

const realTmp = () => fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'http-'));
const APPS = { def: '/Applications/Typora.app', apps: [{ name: 'Typora', path: '/Applications/Typora.app' }] };
const TAILNET = { host: 'mac.tail1234.ts.net:8443', origin: 'https://mac.tail1234.ts.net:8443', url: 'https://mac.tail1234.ts.net:8443/', logins: new Set(['me@example.com']), machine: 'mac', served: true };

// Loads the server with fake herdr, osascript, and open, and starts its HTTP handler.
async function world(t, opts = {}) {
  const herdr = { calls: [], snap: { workspaces: [], panes: [] } };
  const opened = [];
  const h = loadServer({ ...opts, exec: { herdr: fakeHerdr(herdr), osascript: () => JSON.stringify(APPS), open: (args) => { opened.push(args); return ''; }, ...opts.exec } });
  const http = await listen(h.srv);
  t.after(() => http.close());
  return { ...h, http, herdr, opened, req: http.request };
}

const remote = (extra = {}) => ({ host: TAILNET.host, origin: TAILNET.origin, 'tailscale-user-login': 'me@example.com', ...extra });

test('a request through the tailnet is accepted only for an allowed login, with the tailnet origin', async (t) => {
  const { srv, req } = await world(t);
  srv.state.tailnet = TAILNET;
  assert.equal((await req('GET', '/api/sessions', { headers: remote() })).status, 200);
  assert.equal((await req('GET', '/api/sessions', { headers: remote({ 'tailscale-user-login': 'other@example.com' }) })).status, 403);
  assert.equal((await req('GET', '/api/sessions', { headers: remote({ 'tailscale-user-login': null }) })).status, 403);
  assert.equal((await req('POST', '/api/restore/dismiss', { body: {}, headers: remote() })).status, 200);
  const wrongOrigin = await req('POST', '/api/restore/dismiss', { body: {}, headers: remote({ origin: `http://127.0.0.1:${PORT}` }) });
  assert.deepEqual([wrongOrigin.status, wrongOrigin.json], [403, { error: 'bad origin' }]);
  assert.equal((await req('GET', '/api/sessions', { headers: { host: null } })).status, 403);
});

test('the bare tailnet name (port 443, for the iPhone widget) lets in only GET /api/overview and the widget button codes, for an allowed login', async (t) => {
  const { srv, req } = await world(t);
  srv.state.tailnet = TAILNET;
  const bare = (extra = {}) => ({ host: 'mac.tail1234.ts.net', 'tailscale-user-login': 'me@example.com', ...extra });
  const ok = await req('GET', '/api/overview?x=1', { headers: bare() });
  assert.equal(ok.status, 200);
  assert.ok(Array.isArray(ok.json.sessions));
  assert.equal((await req('GET', '/api/overview', { headers: bare({ 'tailscale-user-login': 'other@example.com' }) })).status, 403);
  assert.equal((await req('GET', '/api/sessions', { headers: bare() })).status, 403);
  assert.equal((await req('POST', '/api/restore/dismiss', { body: {}, headers: bare() })).status, 403);
  // The widget's buttons: a POST of a one-time code, and nothing else under /api/act.
  const code = 'a'.repeat(32);
  const button = await req('POST', `/api/act/${code}`, { body: {}, headers: bare() });
  assert.deepEqual([button.status, button.json], [409, { error: 'This button is unknown or was already used.' }]);
  assert.equal((await req('POST', '/api/act/zz', { body: {}, headers: bare() })).status, 403);
  assert.equal((await req('GET', `/api/act/${code}`, { headers: bare() })).status, 403);
  assert.equal((await req('POST', `/api/act/${code}`, { body: {}, headers: bare({ 'tailscale-user-login': 'other@example.com' }) })).status, 403);
  srv.state.tailnet = null;
  assert.equal((await req('GET', '/api/overview', { headers: bare() })).status, 403);
});

test('a refused tailnet request says why: a page for the browser, a readable error for the API', async (t) => {
  const { srv, req } = await world(t);
  srv.state.tailnet = TAILNET;
  srv.state.tailnetTrouble = 'logged-out';
  const page = await req('GET', '/m', { headers: remote({ 'tailscale-user-login': 'other@example.com', accept: 'text/html,application/xhtml+xml' }) });
  assert.deepEqual([page.status, page.headers['content-type']], [403, 'text/html; charset=utf-8']);
  assert.match(page.text, /<h1>Tailscale on mac is logged out<\/h1>/);
  const api = await req('GET', '/api/sessions', { headers: remote({ 'tailscale-user-login': 'other@example.com' }) });
  assert.equal(api.status, 403);
  assert.match(api.json.error, /^Tailscale on mac is logged out\. Click the Tailscale icon/);
  const other = await req('GET', '/m', { headers: { host: 'evil.example', accept: 'text/html' } });
  assert.deepEqual([other.status, other.json], [403, { error: 'bad host' }]);
});

test('a mutating request with no content type is refused', async (t) => {
  const { req } = await world(t);
  const r = await req('POST', '/api/sessions', { body: {}, headers: { 'content-type': null } });
  assert.deepEqual([r.status, r.json], [415, { error: 'json only' }]);
});

test('GET /api/herdr returns the snapshot, or says herdr is unavailable', async (t) => {
  const { req, herdr } = await world(t);
  herdr.snap = { workspaces: [{ workspace_id: 'w1', label: 'One' }], panes: [{ workspace_id: 'w1', cwd: '/w' }] };
  const ok = await req('GET', '/api/herdr');
  assert.equal(ok.json.available, true);
  assert.equal(ok.json.spaces[0].label, 'One');
  herdr.fail = true;
  assert.equal((await req('GET', '/api/herdr')).json.available, false);
});

test('categories can be read and replaced, and a bad document is refused', async (t) => {
  const { req, home } = await world(t);
  const first = await req('GET', '/api/categories');
  assert.deepEqual(first.json, { version: 1, categories: [], uncatCollapsed: false, assign: {}, todo: [], later: [] });
  const doc = { categories: [{ name: 'Work', collapsed: true }], uncatCollapsed: true, assign: { '/a': 'Work', '/b': 'Nope' } };
  const saved = await req('POST', '/api/categories', { body: doc });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.json.assign, { '/a': 'Work' });
  assert.deepEqual((await req('GET', '/api/categories')).json, saved.json);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, '.local/share/corral/categories.json'), 'utf8')), saved.json);
  const bad = await req('POST', '/api/categories', { body: { categories: 'x' } });
  assert.deepEqual([bad.status, bad.json], [400, { error: 'bad categories' }]);
  assert.equal((await req('POST', '/api/categories', { raw: '{nope' })).status, 400);
});

test('quick replies are kept on the Mac, cleaned, and a bad list is refused', async (t) => {
  const { req, home } = await world(t);
  assert.deepEqual((await req('GET', '/api/quick')).json, { replies: null });
  const saved = await req('POST', '/api/quick', { body: { replies: ['  Continue ', '', 'Ship it'] } });
  assert.deepEqual([saved.status, saved.json], [200, { replies: ['Continue', 'Ship it'] }]);
  assert.deepEqual((await req('GET', '/api/quick')).json, { replies: ['Continue', 'Ship it'] });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, '.local/share/corral/quick-replies.json'), 'utf8')), { version: 1, replies: ['Continue', 'Ship it'] });
  for (const body of [{}, { replies: 'x' }, { replies: [1] }, { replies: Array(21).fill('a') }, { replies: ['x'.repeat(501)] }]) {
    const bad = await req('POST', '/api/quick', { body });
    assert.deepEqual([bad.status, bad.json], [400, { error: 'bad quick replies' }]);
  }
  assert.equal((await req('POST', '/api/quick', { raw: '{nope' })).status, 400);
  assert.deepEqual((await req('GET', '/api/quick')).json, { replies: ['Continue', 'Ship it'] });
});

test('the client log appends cleaned events, moves a full file aside, and refuses a bad batch', async (t) => {
  const { req, home } = await world(t);
  const file = path.join(home, '.local/share/corral/client-log.jsonl');
  const events = [
    { kind: 'copy', at: 'not the time', ok: false, err: 'NotAllowedError', n: 2, nested: { no: 1 }, none: null, long: 'x'.repeat(2000) },
    { kind: '' }, { kind: 'k'.repeat(41) }, { kind: 3 }, null,
  ];
  const r = await req('POST', '/api/clientlog', { body: { page: '/m', events }, headers: { 'user-agent': 'iPhone' } });
  assert.deepEqual([r.status, r.json], [200, { kept: 1 }]);
  const line = JSON.parse(fs.readFileSync(file, 'utf8').trim());
  assert.equal(line.long.length, 1000);
  assert.ok(!('nested' in line) && !('none' in line));
  assert.deepEqual([line.page, line.kind, line.ok, line.err, line.n], ['/m', 'copy', false, 'NotAllowedError', 2]);
  assert.ok(Date.parse(line.at) > 0);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  await req('POST', '/api/clientlog', { body: { page: '/m', events: [{ kind: 'second' }] } });
  assert.equal(fs.readFileSync(file, 'utf8').trim().split('\n').length, 2);
  fs.writeFileSync(file, 'x'.repeat(5 * 1024 * 1024 + 1));
  await req('POST', '/api/clientlog', { body: { events: [{ kind: 'third' }] } });
  assert.equal(fs.statSync(`${file}.1`).size, 5 * 1024 * 1024 + 1);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).kind, 'third');
  for (const body of [{}, { events: 'x' }, { events: Array(51).fill({ kind: 'a' }) }]) {
    assert.deepEqual((await req('POST', '/api/clientlog', { body })).json, { error: 'bad client log' });
  }
  assert.equal((await req('POST', '/api/clientlog', { raw: '{nope' })).status, 400);
});

test('the client log reports a disk failure', async (t) => {
  quiet(t);
  const { req } = await world(t);
  t.mock.method(fs, 'appendFileSync', () => { throw new Error('full'); });
  const r = await req('POST', '/api/clientlog', { body: { events: [{ kind: 'a' }] } });
  assert.deepEqual([r.status, r.json], [500, { error: 'could not save' }]);
});

test('saving quick replies reports a disk failure', async (t) => {
  quiet(t);
  const { req } = await world(t);
  t.mock.method(fs, 'renameSync', () => { throw new Error('full'); });
  const r = await req('POST', '/api/quick', { body: { replies: ['a'] } });
  assert.deepEqual([r.status, r.json], [500, { error: 'could not save' }]);
});

test('saving categories reports a disk failure', async (t) => {
  quiet(t);
  const { req } = await world(t);
  t.mock.method(fs, 'renameSync', () => { throw new Error('full'); });
  const r = await req('POST', '/api/categories', { body: { categories: [], assign: {} } });
  assert.deepEqual([r.status, r.json], [500, { error: 'could not save' }]);
});

test('GET /api/projects lists the ledger after refreshing it from herdr', async (t) => {
  const { req, herdr, srv } = await world(t);
  srv.ledger.set('/old', { root: '/old', label: 'Old', firstSeen: 1, lastSeen: 1 });
  herdr.snap = { workspaces: [{ workspace_id: 'w1', label: 'New' }], panes: [{ workspace_id: 'w1', cwd: '/new' }] };
  const r = await req('GET', '/api/projects');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.projects.map((p) => [p.root, p.open]).sort(), [['/new', true], ['/old', false]]);
});

test('POST /api/projects/reopen validates the body and reports the result', async (t) => {
  const { req, herdr, srv } = await world(t);
  assert.deepEqual((await req('POST', '/api/projects/reopen', { raw: '{nope' })).json, { error: 'bad json' });
  assert.equal((await req('POST', '/api/projects/reopen', { body: { root: 5 } })).status, 400);
  const unknown = await req('POST', '/api/projects/reopen', { body: { root: '/unknown' } });
  assert.deepEqual([unknown.status, unknown.json], [404, { status: 404, error: 'unknown project' }]);
  const dir = realTmp();
  srv.ledger.set(dir, { root: dir, label: 'P', firstSeen: 1, lastSeen: 1 });
  herdr.other = () => '';
  const ok = await req('POST', '/api/projects/reopen', { body: { root: dir } });
  assert.deepEqual([ok.status, ok.json.ok, ok.json.label], [200, true, 'P']);
});

test('POST /api/projects/forget removes an inactive project and keeps an open one', async (t) => {
  const { req, herdr, srv, home } = await world(t);
  assert.equal((await req('POST', '/api/projects/forget', { raw: '{nope' })).status, 400);
  assert.equal((await req('POST', '/api/projects/forget', { body: {} })).status, 400);
  assert.equal((await req('POST', '/api/projects/forget', { body: { root: '/x' } })).status, 404);
  srv.ledger.set('/old', { root: '/old', label: 'Old', firstSeen: 1, lastSeen: 1 });
  srv.ledger.set('/live', { root: '/live', label: 'Live', firstSeen: 1, lastSeen: 1 });
  herdr.snap = { workspaces: [{ workspace_id: 'w1', label: 'Live' }], panes: [{ workspace_id: 'w1', cwd: '/live' }] };
  const open = await req('POST', '/api/projects/forget', { body: { root: '/live' } });
  assert.deepEqual([open.status, open.json], [409, { error: 'a space is open for this project' }]);
  const done = await req('POST', '/api/projects/forget', { body: { root: '/old' } });
  assert.deepEqual([done.status, done.json], [200, { ok: true }]);
  assert.equal(srv.ledger.has('/old'), false);
  const saved = JSON.parse(fs.readFileSync(path.join(home, '.local/share/corral/projects.json'), 'utf8'));
  assert.deepEqual(saved.projects.map((p) => p.root), ['/live']);
});

test('POST /api/spaces/close ends the space\'s windows, then closes the space in herdr', async (t) => {
  const { req, herdr, srv } = await world(t);
  assert.equal((await req('POST', '/api/spaces/close', { raw: '{nope' })).status, 400);
  assert.equal((await req('POST', '/api/spaces/close', { body: { space: 5 } })).status, 400);
  herdr.fail = true;
  assert.deepEqual((await req('POST', '/api/spaces/close', { body: { space: 'w1' } })).json, { error: 'herdr not reachable' });
  herdr.fail = false;
  herdr.snap = { workspaces: [{ workspace_id: 'w1', label: 'One' }, { workspace_id: 'w2', label: 'Two' }], panes: [{ workspace_id: 'w1', cwd: '/one' }, { workspace_id: 'w2', cwd: '/two' }] };
  const none = await req('POST', '/api/spaces/close', { body: { space: 'w9' } });
  assert.deepEqual([none.status, none.json], [404, { error: 'no such space' }]);

  const mine = srv.createSession(os.tmpdir(), 'mine', 'w1');
  const other = srv.createSession(os.tmpdir(), 'other', 'w2');
  herdr.other = (args) => {
    if (args[1] === 'close') herdr.snap.workspaces = herdr.snap.workspaces.filter((w) => w.workspace_id !== args[2]);
    return '';
  };
  const ok = await req('POST', '/api/spaces/close', { body: { space: 'w1' } });
  assert.deepEqual([ok.status, ok.json], [200, { ok: true, label: 'One', windows: 1 }]);
  assert.deepEqual(herdr.calls.find((a) => a[1] === 'close'), ['workspace', 'close', 'w1']);
  assert.deepEqual([srv.sessions.has(mine.id), srv.sessions.has(other.id)], [false, true]);

  herdr.other = () => { throw new Error('no'); };
  const bad = await req('POST', '/api/spaces/close', { body: { space: 'w2' } });
  assert.deepEqual([bad.status, bad.json], [502, { error: 'herdr could not close the space' }]);
});

test('GET /api/files lists a space folder and refuses what is outside it', async (t) => {
  const root = realTmp();
  fs.mkdirSync(path.join(root, 'sub'));
  fs.writeFileSync(path.join(root, 'sub/a.txt'), '');
  fs.writeFileSync(path.join(root, '.env'), '');
  const { req, herdr } = await world(t);
  herdr.snap = { workspaces: [{ workspace_id: 'w1', label: 'W' }], panes: [{ workspace_id: 'w1', cwd: root }] };
  const top = await req('GET', '/api/files?space=w1');
  assert.deepEqual(top.json.entries.map((e) => e.name), ['sub']);
  assert.deepEqual((await req('GET', '/api/files?space=w1&path=sub')).json.entries.map((e) => e.name), ['a.txt']);
  assert.equal((await req('GET', '/api/files?space=w1&hidden=1')).json.entries.some((e) => e.name === '.env'), true);
  assert.equal((await req('GET', '/api/files?space=nope')).status, 404);
  assert.equal((await req('GET', '/api/files')).status, 404);
  assert.equal((await req('GET', '/api/files?space=w1&path=..%2F')).status, 403);
  assert.equal((await req('GET', '/api/files?space=w1&path=%2Fetc')).status, 400);
});

test('GET /api/open-with names the file, its type, the saved choice, and the apps', async (t) => {
  const root = realTmp();
  fs.writeFileSync(path.join(root, 'notes.MD'), '');
  const { req, herdr, srv } = await world(t);
  herdr.snap = { workspaces: [{ workspace_id: 'w1', label: 'W' }], panes: [{ workspace_id: 'w1', cwd: root }] };
  const r = await req('GET', '/api/open-with?space=w1&path=notes.MD');
  assert.deepEqual(r.json, { name: 'notes.MD', kind: '.md', saved: null, ...APPS, asText: false, viewable: true });
  fs.writeFileSync(path.join(root, 'app.js'), '');
  assert.equal((await req('GET', '/api/open-with?space=w1&path=app.js')).json.viewable, false);
  srv.openWith.set('.md', 'finder');
  assert.equal((await req('GET', '/api/open-with?space=w1&path=notes.MD')).json.saved, 'finder');
  assert.equal((await req('GET', '/api/open-with?space=w1&path=missing')).status, 404);
  assert.equal((await req('GET', '/api/open-with')).status, 404);
});

test('POST /api/open opens a file, remembers a chosen app, and asks when it has no choice yet', async (t) => {
  const root = realTmp();
  fs.writeFileSync(path.join(root, 'notes.md'), '');
  const { req, herdr, srv, opened, home } = await world(t);
  herdr.snap = { workspaces: [{ workspace_id: 'w1', label: 'W' }], panes: [{ workspace_id: 'w1', cwd: root }] };
  const open = (body) => req('POST', '/api/open', { body: { space: 'w1', path: 'notes.md', ...body } });

  assert.equal((await req('POST', '/api/open', { raw: '{nope' })).status, 400);
  assert.equal((await open({ path: 'missing.md' })).status, 404);
  assert.deepEqual((await open({})).json, { needsChoice: true });

  const typora = APPS.apps[0].path;
  const once = await open({ app: typora });
  assert.deepEqual(once.json, { ok: true, kind: '.md', app: 'Typora', remembered: false });
  assert.equal(srv.openWith.has('.md'), false);

  const kept = await open({ app: typora, remember: true });
  assert.equal(kept.json.remembered, true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, '.local/share/corral/open-with.json'), 'utf8')).defaults['.md'], typora);

  // With no app named, the saved one is used.
  const saved = await open({});
  assert.deepEqual([saved.status, saved.json.app, saved.json.remembered], [200, 'Typora', true]);
  assert.deepEqual(opened.at(-1), ['-a', typora, path.join(root, 'notes.md')]);

  // Finder is never remembered.
  srv.openWith.clear();
  const finder = await open({ app: 'finder', remember: true });
  assert.deepEqual([finder.status, finder.json.app, finder.json.remembered], [200, 'Finder', false]);
  assert.equal(srv.openWith.has('.md'), false);

  // A saved app that is gone asks again; a named app that fails is an error.
  srv.openWith.set('.md', '/Applications/Gone.app');
  const gone = await open({});
  assert.deepEqual([gone.status, gone.json.needsChoice, gone.json.error], [200, true, 'that app does not open this file']);
  const refused = await open({ app: '/Applications/Gone.app' });
  assert.deepEqual([refused.status, refused.json.error], [400, 'that app does not open this file']);
});

test('POST /api/open-folder opens a folder of the project, or the project itself, in Finder and nothing outside it', async (t) => {
  const root = realTmp();
  const outside = realTmp();
  writeFile(path.join(root, 'src/deep/a.js'), '');
  fs.writeFileSync(path.join(root, 'file.txt'), '');
  fs.symlinkSync(outside, path.join(root, 'escape'));
  let fail = false;
  const { req, herdr, opened } = await world(t, { exec: { open: (args) => { if (fail) throw new Error('no'); opened.push(args); return ''; } } });
  herdr.snap = { workspaces: [{ workspace_id: 'w1', label: 'W' }], panes: [{ workspace_id: 'w1', cwd: root }] };
  const open = (body) => req('POST', '/api/open-folder', { body: { space: 'w1', ...body } });

  assert.deepEqual([(await open({ path: 'src/deep' })).status, opened.at(-1)], [200, ['-a', 'Finder', path.join(root, 'src/deep')]]);
  assert.deepEqual((await open({ path: '' })).json, { ok: true });
  assert.deepEqual(opened.at(-1), ['-a', 'Finder', root]);
  for (const p of ['file.txt', 'escape', '..', '/tmp', 'missing', 'a\0b', 7]) {
    assert.deepEqual([(await open({ path: p })).status, (await open({ path: p })).json.error], [404, 'no such folder in this project'], String(p));
  }
  assert.equal((await req('POST', '/api/open-folder', { body: { space: 'nope', path: 'src' } })).status, 404);
  assert.equal((await req('POST', '/api/open-folder', { raw: '{nope' })).status, 400);
  fail = true;
  assert.deepEqual([(await open({ path: 'src' })).status, (await open({ path: 'src' })).json], [502, { error: 'macOS could not open it' }]);
});

test('POST /api/open with Corral as the app opens nothing on the Mac, and only for markdown', async (t) => {
  const root = realTmp();
  fs.writeFileSync(path.join(root, 'notes.md'), '# Hi');
  fs.writeFileSync(path.join(root, 'app.js'), '');
  const { req, herdr, srv, opened } = await world(t);
  herdr.snap = { workspaces: [{ workspace_id: 'w1', label: 'W' }], panes: [{ workspace_id: 'w1', cwd: root }] };
  const view = await req('POST', '/api/open', { body: { space: 'w1', path: 'notes.md', app: 'corral', remember: true } });
  assert.deepEqual([view.status, view.json], [200, { ok: true, view: true, kind: '.md', app: 'Corral', remembered: true }]);
  assert.equal(srv.openWith.get('.md'), 'corral');
  assert.equal((await req('POST', '/api/open', { body: { space: 'w1', path: 'notes.md' } })).json.view, true); // the saved choice
  const not = await req('POST', '/api/open', { body: { space: 'w1', path: 'app.js', app: 'corral' } });
  assert.deepEqual([not.status, not.json.error], [400, 'Corral shows only markdown files']);
  assert.deepEqual(opened, []);
});

test('GET /api/view sends a markdown file of a space, and nothing else', async (t) => {
  const root = realTmp();
  fs.writeFileSync(path.join(root, 'notes.md'), '# Hi\n');
  fs.writeFileSync(path.join(root, 'paper.QMD'), 'text');
  fs.writeFileSync(path.join(root, '.env'), 'SECRET=1');
  fs.writeFileSync(path.join(root, 'big.md'), 'x'.repeat(2 * 1024 * 1024 + 1));
  const { req, herdr, srv } = await world(t);
  herdr.snap = { workspaces: [{ workspace_id: 'w1', label: 'W' }], panes: [{ workspace_id: 'w1', cwd: root }] };
  const r = await req('GET', '/api/view?space=w1&path=notes.md');
  const modified = fs.statSync(path.join(root, 'notes.md')).mtimeMs;
  assert.deepEqual([r.status, r.json], [200, { name: 'notes.md', text: '# Hi\n', modified }]);
  assert.equal((await req('GET', '/api/view?space=w1&path=paper.QMD')).json.text, 'text');

  // A page that has this version gets no text; one with an older version, or a bad value, gets the file.
  assert.deepEqual((await req('GET', `/api/view?space=w1&path=notes.md&since=${modified}`)).json, { unchanged: true });
  assert.equal((await req('GET', `/api/view?space=w1&path=notes.md&since=${modified - 1}`)).json.text, '# Hi\n');
  assert.equal((await req('GET', '/api/view?space=w1&path=notes.md&since=nope')).json.text, '# Hi\n');

  const env = await req('GET', '/api/view?space=w1&path=.env');
  assert.deepEqual([env.status, env.json], [415, { error: 'Corral shows only markdown files' }]);
  const big = await req('GET', '/api/view?space=w1&path=big.md');
  assert.deepEqual([big.status, big.json], [413, { error: 'This file is over 2 MB, too large to show' }]);
  assert.equal((await req('GET', '/api/view?space=w1&path=..%2Fnotes.md')).status, 404);
  assert.equal((await req('GET', '/api/view?space=w1&path=missing.md')).status, 404);
  assert.equal((await req('GET', '/api/view')).status, 404);
  assert.deepEqual(srv.viewFile(path.join(root, 'gone.md')), { status: 404, error: 'could not read the file' }); // removed after it was found
});

test('GET /api/image sends an image of a space, sandboxed, and nothing else', async (t) => {
  const root = realTmp();
  fs.mkdirSync(path.join(root, 'img'));
  fs.writeFileSync(path.join(root, 'img/plot.PNG'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  fs.writeFileSync(path.join(root, 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  fs.writeFileSync(path.join(root, 'notes.md'), '# Hi');
  fs.writeFileSync(path.join(root, 'big.jpg'), Buffer.alloc(20 * 1024 * 1024 + 1));
  const { req, herdr, srv } = await world(t);
  herdr.snap = { workspaces: [{ workspace_id: 'w1', label: 'W' }], panes: [{ workspace_id: 'w1', cwd: root }] };
  const png = await req('GET', '/api/image?space=w1&path=img%2Fplot.PNG');
  assert.deepEqual([png.status, png.headers['content-type'], png.headers['cache-control'], png.headers['x-content-type-options']], [200, 'image/png', 'no-store', 'nosniff']);
  assert.equal(png.headers['content-security-policy'], "sandbox; default-src 'none'; style-src 'unsafe-inline'");
  assert.equal(png.text.slice(1, 4), 'PNG');
  const svg = await req('GET', '/api/image?space=w1&path=logo.svg');
  assert.deepEqual([svg.status, svg.headers['content-type']], [200, 'image/svg+xml']);
  assert.match(svg.headers['content-security-policy'], /^sandbox;/);

  const md = await req('GET', '/api/image?space=w1&path=notes.md');
  assert.deepEqual([md.status, md.json], [415, { error: 'not an image Corral shows' }]);
  const big = await req('GET', '/api/image?space=w1&path=big.jpg');
  assert.deepEqual([big.status, big.json], [413, { error: 'This image is over 20 MB, too large to show' }]);
  assert.equal((await req('GET', '/api/image?space=w1&path=..%2Flogo.svg')).status, 404);
  assert.equal((await req('GET', '/api/image?space=w1&path=missing.png')).status, 404);
  assert.equal((await req('GET', '/api/image')).status, 404);
  assert.deepEqual(srv.imageFile(path.join(root, 'gone.png')), { status: 404, error: 'could not read the file' }); // removed after it was found
});

test('a window names its project for the viewer: its markdown list, a file, and an image', async (t) => {
  const root = realTmp();
  const other = realTmp();
  for (const f of ['README.md', 'zeta.txt', 'docs/b.qmd', 'docs/a.md', 'docs/deep/c.Rmd', '.hidden/x.md', 'node_modules/pkg/README.md']) writeFile(path.join(root, f), `# ${f}`);
  fs.writeFileSync(path.join(root, 'docs/plot.png'), 'PNG');
  fs.symlinkSync(path.join(root, 'docs'), path.join(root, 'link'));
  fs.writeFileSync(path.join(other, 'cwd.md'), '# cwd');
  const { req, herdr, srv } = await world(t);
  herdr.snap = { workspaces: [{ workspace_id: 'w1', label: 'W' }], panes: [{ workspace_id: 'w1', cwd: root }] };
  const inSpace = srv.createSession(other, 'spaced', 'w1'); // its space's folder wins over the folder it opened in
  const bare = srv.createSession(other, 'bare', null);
  const gone = srv.createSession(other, 'gone', 'nope'); // a space herdr no longer has: the window's own folder

  const list = await req('GET', `/api/sessions/${inSpace.id}/markdown`);
  assert.deepEqual([list.status, list.json], [200, { files: ['README.md', 'docs/a.md', 'docs/b.qmd', 'docs/deep/c.Rmd'], truncated: false }]);
  assert.deepEqual((await req('GET', `/api/sessions/${bare.id}/markdown`)).json.files, ['cwd.md']);
  assert.deepEqual((await req('GET', `/api/sessions/${gone.id}/markdown`)).json.files, ['cwd.md']);
  assert.equal((await req('GET', '/api/sessions/nope/markdown')).status, 404);

  assert.equal((await req('GET', `/api/view?window=${inSpace.id}&path=docs%2Fa.md`)).json.text, '# docs/a.md');
  assert.equal((await req('GET', `/api/view?window=${bare.id}&path=cwd.md`)).json.text, '# cwd');
  assert.equal((await req('GET', `/api/view?window=${bare.id}&path=docs%2Fa.md`)).status, 404);
  assert.equal((await req('GET', '/api/view?window=nope&path=cwd.md')).status, 404);
  assert.equal((await req('GET', `/api/image?window=${inSpace.id}&path=docs%2Fplot.png`)).text, 'PNG');

  // The list stops at its limits, and a folder that cannot be read is passed over.
  assert.deepEqual(srv.markdownFiles(root, 2), { files: ['README.md', 'docs/a.md'], truncated: true });
  assert.deepEqual(srv.markdownFiles(root, 500, 3), { files: ['README.md'], truncated: true });
  assert.deepEqual(srv.markdownFiles(path.join(root, 'missing')), { files: [], truncated: false });
});

test('POST /api/open-with/forget drops a saved choice for a type', async (t) => {
  const { req, srv } = await world(t);
  srv.openWith.set('.md', 'finder');
  assert.equal((await req('POST', '/api/open-with/forget', { raw: '{nope' })).status, 400);
  assert.equal((await req('POST', '/api/open-with/forget', { body: { kind: 5 } })).status, 400);
  const ok = await req('POST', '/api/open-with/forget', { body: { kind: '.md' } });
  assert.deepEqual([ok.status, ok.json, srv.openWith.has('.md')], [200, { ok: true }, false]);
  quiet(t);
  t.mock.method(fs, 'renameSync', () => { throw new Error('full'); });
  assert.deepEqual((await req('POST', '/api/open-with/forget', { body: { kind: '.md' } })).json, { error: 'could not save' });
});

test('GET /api/sessions lists the open windows', async (t) => {
  const { req, srv } = await world(t);
  assert.deepEqual((await req('GET', '/api/sessions')).json, { sessions: [] });
  srv.createSession(os.tmpdir(), 'one', 'sp');
  const r = await req('GET', '/api/sessions');
  assert.deepEqual(r.json.sessions.map((s) => [s.label, s.space, s.persistent]), [['one', 'sp', true]]);
});

test('POST /api/sessions starts a window with a label, a folder, a space, and an optional agent', async (t) => {
  const { req, tmux, srv } = await world(t);
  const dir = realTmp();
  const r = await req('POST', '/api/sessions', { body: { cwd: dir, label: 'Mine', space: 'sp-1', agent: 'claude' } });
  assert.equal(r.status, 201);
  assert.deepEqual([r.json.cwd, r.json.label, r.json.space, r.json.remote], [dir, 'Mine', 'sp-1', false]);
  assert.equal(tmux.sessions.get(`wt-${r.json.id}`).options['@corral_space'], 'sp-1');
  assert.match(tmux.sessions.get(`wt-${r.json.id}`).command.at(-1), /claude; exec/);
  assert.equal(srv.sessions.size, 1);

  // A bad space name is dropped, and a non-string agent is ignored.
  const plain = await req('POST', '/api/sessions', { body: { cwd: dir, space: 'bad space!', agent: 7 } });
  assert.deepEqual([plain.status, plain.json.space], [201, null]);
  assert.equal((await req('POST', '/api/sessions', { raw: '{nope' })).status, 400);
});

test('a second window for the same space gets 409 and the window that is already open', async (t) => {
  const { req, srv } = await world(t);
  const dir = realTmp();
  const first = (await req('POST', '/api/sessions', { body: { cwd: dir, space: 'sp-1' } })).json;
  const dup = await req('POST', '/api/sessions', { body: { cwd: dir, space: 'sp-1' } });
  assert.equal(dup.status, 409);
  assert.deepEqual(dup.json, { error: 'this space already has a window', existing: first });

  // A window with no space but the same folder also counts.
  const bare = srv.createSession(dir, 'bare');
  const other = await req('POST', '/api/sessions', { body: { cwd: bare.cwd, space: 'sp-2' } });
  assert.equal(other.status, 409);
  assert.equal(other.json.existing.id, bare.id);

  // An ended window does not count; a different space and folder is fine.
  srv.sessions.get(first.id).exited = true;
  srv.sessions.get(bare.id).exited = true;
  assert.equal((await req('POST', '/api/sessions', { body: { cwd: dir, space: 'sp-1' } })).status, 201);
  const nobody = await req('POST', '/api/sessions', { body: { cwd: realTmp(), space: 'sp-9' } });
  assert.equal(nobody.status, 201);
  const noCwd = await req('POST', '/api/sessions', { body: { space: 'sp-10' } });
  assert.equal(noCwd.status, 201);
});

test('POST /api/sessions answers 500 when the shell cannot start', async (t) => {
  let fail = false;
  const { req } = await world(t, { ptyThrows: () => fail });
  fail = true;
  const r = await req('POST', '/api/sessions', { body: { cwd: os.tmpdir() } });
  assert.deepEqual([r.status, r.json], [500, { error: 'could not start shell: pty spawn failed' }]);
});

test('a window started from another device is marked remote, in memory and in tmux', async (t) => {
  const { req, srv, tmux } = await world(t);
  srv.state.tailnet = TAILNET;
  const r = await req('POST', '/api/sessions', { body: { cwd: os.tmpdir() }, headers: remote() });
  assert.deepEqual([r.status, r.json.remote], [201, true]);
  assert.equal(tmux.sessions.get(`wt-${r.json.id}`).options['@corral_remote'], '1');

  const run = tmux.run.bind(tmux); // the mark is best effort: only that one call fails
  tmux.run = (a) => { if (a.includes('@corral_remote')) throw new Error('set-option failed'); return run(a); };
  const again = await req('POST', '/api/sessions', { body: { cwd: os.tmpdir() }, headers: remote() });
  assert.equal(again.status, 201);
  assert.equal(again.json.remote, true);
});

test('a remote window without tmux is marked remote without calling tmux', async (t) => {
  const { req, srv, tmux } = await world(t, { tmux: false });
  srv.state.tailnet = TAILNET;
  const r = await req('POST', '/api/sessions', { body: { cwd: os.tmpdir() }, headers: remote() });
  assert.deepEqual([r.status, r.json.remote, r.json.persistent], [201, true, false]);
  assert.deepEqual(tmux.calls, []);
});

test('DELETE /api/sessions/:id ends the window, closes its sockets, and tolerates failures', async (t) => {
  const { req, srv, tmux, ptys } = await world(t);
  assert.equal((await req('DELETE', '/api/sessions/nope')).status, 404);
  const s = srv.createSession(os.tmpdir(), 'x');
  const ws = { closed: 0, close() { this.closed++; } };
  s.clients.add(ws);
  const r = await req('DELETE', `/api/sessions/${s.id}`);
  assert.deepEqual([r.status, r.json], [200, { ok: true }]);
  assert.equal(srv.sessions.has(s.id), false);
  assert.equal(tmux.sessions.has(`wt-${s.id}`), false);
  assert.equal(ptys[0].killed, true);
  assert.equal(ws.closed, 1);

  const bad = srv.createSession(os.tmpdir(), 'y');
  tmux.fail.add('kill-session');
  ptys[1].throwOnKill = true;
  assert.equal((await req('DELETE', `/api/sessions/${bad.id}`)).status, 200);
  assert.equal(srv.sessions.has(bad.id), false);
});

test('a plain-shell window is deleted without touching tmux', async (t) => {
  const { req, srv, tmux } = await world(t, { tmux: false });
  const s = srv.createSession(os.tmpdir(), 'x');
  assert.equal((await req('DELETE', `/api/sessions/${s.id}`)).status, 200);
  assert.deepEqual(tmux.calls, []);
});

test('restore: GET lists windows to bring back, POST reopens them, and dismiss throws them away', async (t) => {
  const { req, home, srv } = await world(t);
  const file = path.join(home, '.local/share/corral/restore.json');
  assert.deepEqual((await req('GET', '/api/restore')).json, { savedAt: null, windows: [] });
  writeFile(file, JSON.stringify({ savedAt: 's', windows: [{ label: 'A', claudeSession: 'x' }, { label: 'B' }] }));
  assert.deepEqual((await req('GET', '/api/restore')).json, { savedAt: 's', windows: [{ label: 'A', claude: true }, { label: 'B', claude: false }] });
  const posted = await req('POST', '/api/restore');
  assert.equal(posted.status, 200);
  assert.deepEqual(posted.json.sessions.map((s) => s.label), ['A', 'B']);
  assert.equal(srv.sessions.size, 2);
  assert.equal(fs.existsSync(file), false);

  writeFile(file, JSON.stringify({ windows: [{ label: 'C' }] }));
  const dismissed = await req('POST', '/api/restore/dismiss');
  assert.deepEqual([dismissed.status, dismissed.json], [200, { ok: true }]);
  assert.equal(fs.existsSync(file), false);
  assert.equal((await req('POST', '/api/restore/dismiss')).status, 200); // nothing to remove: still fine
});

test('a window names its project for the pop-out: its tree, any text file, a PDF, and the open routes', async (t) => {
  const root = realTmp();
  writeFile(path.join(root, 'src/app.js'), 'const a = 1;\n');
  fs.writeFileSync(path.join(root, 'data.bin'), Buffer.concat([Buffer.from('head'), Buffer.from([0]), Buffer.from('tail')]));
  fs.writeFileSync(path.join(root, 'big.log'), 'x'.repeat(2 * 1024 * 1024 + 1));
  fs.writeFileSync(path.join(root, 'paper.PDF'), '%PDF-1.4');
  fs.writeFileSync(path.join(root, 'big.pdf'), Buffer.alloc(50 * 1024 * 1024 + 1));
  const { req, herdr, srv, opened } = await world(t);
  herdr.snap = { workspaces: [{ workspace_id: 'w1', label: 'W' }], panes: [{ workspace_id: 'w1', cwd: root }] };
  const s = srv.createSession(root, 'alpha', 'w1');
  const w = `window=${s.id}`;

  assert.deepEqual((await req('GET', `/api/files?${w}&path=src`)).json.entries.map((e) => e.name), ['app.js']);
  assert.equal((await req('GET', '/api/files?window=nope')).status, 404);

  const text = await req('GET', `/api/text?${w}&path=src%2Fapp.js`);
  const modified = fs.statSync(path.join(root, 'src/app.js')).mtimeMs;
  assert.deepEqual([text.status, text.json], [200, { name: 'app.js', text: 'const a = 1;\n', modified }]);
  assert.deepEqual((await req('GET', `/api/text?${w}&path=src%2Fapp.js&since=${modified}`)).json, { unchanged: true });
  const bin = await req('GET', `/api/text?${w}&path=data.bin`);
  assert.deepEqual([bin.status, bin.json], [415, { error: 'This is not a text file' }]);
  const bigText = await req('GET', `/api/text?${w}&path=big.log`);
  assert.deepEqual([bigText.status, bigText.json], [413, { error: 'This file is over 2 MB, too large to show' }]);
  assert.equal((await req('GET', `/api/text?${w}&path=..%2Fx`)).status, 404);
  assert.deepEqual(srv.textFile(path.join(root, 'gone.txt')), { status: 404, error: 'could not read the file' });

  const pdf = await req('GET', `/api/pdf?${w}&path=paper.PDF`);
  assert.deepEqual([pdf.status, pdf.headers['content-type'], pdf.headers['cache-control'], pdf.headers['x-content-type-options'], pdf.text],
    [200, 'application/pdf', 'no-store', 'nosniff', '%PDF-1.4']);
  const notPdf = await req('GET', `/api/pdf?${w}&path=src%2Fapp.js`);
  assert.deepEqual([notPdf.status, notPdf.json], [415, { error: 'not a PDF' }]);
  const bigPdf = await req('GET', `/api/pdf?${w}&path=big.pdf`);
  assert.deepEqual([bigPdf.status, bigPdf.json], [413, { error: 'This PDF is over 50 MB, too large to show' }]);
  assert.equal((await req('GET', `/api/pdf?${w}&path=missing.pdf`)).status, 404);
  assert.deepEqual(srv.pdfFile(path.join(root, 'gone.pdf')), { status: 404, error: 'could not read the file' });

  const choices = await req('GET', `/api/open-with?${w}&path=src%2Fapp.js`);
  assert.deepEqual([choices.status, choices.json.name], [200, 'app.js']);
  const open = await req('POST', '/api/open', { body: { window: s.id, path: 'src/app.js', app: 'finder' } });
  assert.deepEqual([open.status, open.json.app], [200, 'Finder']);
  assert.deepEqual(opened.at(-1), ['-R', path.join(root, 'src/app.js')]);
  assert.equal((await req('POST', '/api/open', { body: { window: s.id, path: 7 } })).status, 404);
});

test('POST /api/save writes a markdown file of the project, and refuses a stale version unless forced', async (t) => {
  const root = realTmp();
  const outside = realTmp();
  writeFile(path.join(root, 'docs/notes.md'), '# Old\n');
  fs.writeFileSync(path.join(root, 'app.js'), '');
  fs.writeFileSync(path.join(outside, 'secret.md'), 'x');
  fs.symlinkSync(path.join(outside, 'secret.md'), path.join(root, 'leak.md'));
  const { req, herdr, srv } = await world(t);
  herdr.snap = { workspaces: [{ workspace_id: 'w1', label: 'W' }], panes: [{ workspace_id: 'w1', cwd: root }] };
  const s = srv.createSession(root, 'alpha', 'w1');
  const file = path.join(root, 'docs/notes.md');
  const save = (body) => req('POST', '/api/save', { body: { window: s.id, path: 'docs/notes.md', ...body } });

  const base = fs.statSync(file).mtimeMs;
  const ok = await save({ text: '# New\n', base });
  assert.deepEqual([ok.status, ok.json], [200, { ok: true, modified: fs.statSync(file).mtimeMs }]);
  assert.equal(fs.readFileSync(file, 'utf8'), '# New\n');

  // The version the edit started from is stale now: refused, with what is on disk.
  const stale = await save({ text: '# Mine\n', base });
  assert.deepEqual([stale.status, stale.json], [409, { error: 'The file changed on disk after you started editing', conflict: true, text: '# New\n', modified: ok.json.modified }]);
  assert.equal(fs.readFileSync(file, 'utf8'), '# New\n');
  assert.equal((await save({ text: '# Mine\n', base, force: true })).status, 200);
  assert.equal(fs.readFileSync(file, 'utf8'), '# Mine\n');
  // The space's form works too.
  const bySpace = await req('POST', '/api/save', { body: { space: 'w1', path: 'docs/notes.md', text: '# Space\n', force: true } });
  assert.equal(bySpace.status, 200);

  const code = await req('POST', '/api/save', { body: { window: s.id, path: 'app.js', text: 'x', force: true } });
  assert.deepEqual([code.status, code.json], [415, { error: 'Corral edits only markdown files' }]);
  assert.deepEqual((await save({ base })).json, { error: 'no text to save' });
  const big = await save({ text: 'x'.repeat(2 * 1024 * 1024 + 1), force: true });
  assert.deepEqual([big.status, big.json], [413, { error: 'This file would be over 2 MB, too large to save' }]);
  assert.equal((await req('POST', '/api/save', { body: { window: s.id, path: 'leak.md', text: 'x', force: true } })).status, 404);
  assert.equal((await req('POST', '/api/save', { body: { window: s.id, path: 'new.md', text: 'x', force: true } })).status, 404); // no new files
  assert.equal((await req('POST', '/api/save', { body: { window: s.id, path: '..%2Fx.md', text: 'x' } })).status, 404);
  assert.equal(fs.readFileSync(path.join(outside, 'secret.md'), 'utf8'), 'x');
  assert.deepEqual((await req('POST', '/api/save', { raw: '{nope' })).json, { error: 'bad json' });
  assert.deepEqual(srv.saveFile(path.join(root, 'gone.md'), { text: 'x', force: true }), { status: 500, error: 'could not save the file' });
});

test('GET /api/version fingerprints the page files and changes when one changes', async (t) => {
  const { req, srv } = await world(t);
  const v = (await req('GET', '/api/version')).json.version;
  assert.match(v, /^[0-9a-f]{16}$/);
  assert.equal((await req('GET', '/api/version')).json.version, v);

  const dir = realTmp();
  fs.writeFileSync(path.join(dir, 'a.js'), 'one');
  fs.mkdirSync(path.join(dir, 'fonts')); // folders are left out
  fs.symlinkSync(path.join(dir, 'gone'), path.join(dir, 'dangling.js')); // so is a link to nothing
  const before = srv.pageVersion(dir);
  fs.writeFileSync(path.join(dir, 'fonts/x.woff2'), 'x');
  assert.equal(srv.pageVersion(dir), before);
  fs.writeFileSync(path.join(dir, 'a.js'), 'one, changed');
  assert.notEqual(srv.pageVersion(dir), before);
});

test('static files are served with their types, vendor files from node_modules, and /, /m, /view, and /pop map to the pages', async (t) => {
  const { req } = await world(t);
  const index = await req('GET', '/');
  assert.equal(index.status, 200);
  assert.equal(index.headers['content-type'], 'text/html; charset=utf-8');
  assert.equal(index.headers['cache-control'], 'no-store');
  assert.equal(index.text, fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8'));
  assert.equal((await req('GET', '/m')).text, fs.readFileSync(path.join(ROOT, 'public/m.html'), 'utf8'));
  assert.equal((await req('GET', '/view?space=w1&path=a.md')).text, fs.readFileSync(path.join(ROOT, 'public/view.html'), 'utf8'));
  assert.equal((await req('GET', '/pop?id=w1')).text, fs.readFileSync(path.join(ROOT, 'public/pop.html'), 'utf8'));
  assert.equal((await req('GET', '/app.js')).headers['content-type'], 'text/javascript; charset=utf-8');
  assert.equal((await req('GET', '/favicon.svg')).headers['content-type'], 'image/svg+xml');
  assert.equal((await req('GET', '/favicon-32.png')).headers['content-type'], 'image/png');
  assert.equal((await req('GET', '/manifest.webmanifest')).headers['content-type'], 'application/manifest+json');
  const css = await req('GET', '/vendor/xterm.css');
  assert.deepEqual([css.status, css.headers['content-type']], [200, 'text/css; charset=utf-8']);
  assert.equal((await req('GET', '/vendor/xterm.js')).status, 200);
  assert.equal((await req('GET', '/vendor/addon-fit.js')).status, 200);
  assert.equal((await req('GET', '/vendor/addon-web-links.js')).status, 200);
  const missing = await req('GET', '/nope.js');
  assert.deepEqual([missing.status, missing.json], [404, { error: 'not found' }]);
});

test('a file type with no known content type is sent as a download', async (t) => {
  const { req } = await world(t);
  const real = fs.readFile;
  t.mock.method(fs, 'readFile', (file, cb) => (String(file).endsWith('blob.bin') ? cb(null, Buffer.from('bytes')) : real(file, cb)));
  const r = await req('GET', '/blob.bin');
  assert.deepEqual([r.status, r.headers['content-type'], r.text], [200, 'application/octet-stream', 'bytes']);
});

test('a path that resolves outside public/ is refused with 403', async (t) => {
  // The URL parser removes ".." from every request path, so no real request reaches this guard; the join is
  // forced to point outside to show the guard itself works.
  const { req } = await world(t);
  const join = path.join;
  t.mock.method(path, 'join', (...a) => (a.at(-1) === 'escape.js' ? path.resolve(ROOT, 'server.js') : join(...a)));
  const r = await req('GET', '/escape.js');
  assert.deepEqual([r.status, r.json], [403, { error: 'forbidden' }]);
});

test('requests that match no route get 404', async (t) => {
  const { req } = await world(t);
  const post = await req('POST', '/nope', { body: {} });
  assert.deepEqual([post.status, post.json], [404, { error: 'not found' }]);
  assert.equal((await req('DELETE', '/api/sessions')).status, 404);
  assert.equal((await req('PUT', '/api/categories', { body: {} })).status, 404);
  assert.equal((await req('HEAD', '/index.html')).status, 404);
});

test('an empty body reads as {}, which is not a valid categories document', async (t) => {
  const { req } = await world(t);
  assert.equal((await req('POST', '/api/categories', { raw: '' })).status, 400);
});

test('a body over 64 KB is cut off and never saved', async (t) => {
  const { req, srv } = await world(t);
  const big = JSON.stringify({ categories: [], assign: {}, pad: 'x'.repeat(70 * 1024) });
  const r = await req('POST', '/api/categories', { raw: big }).catch(() => ({ status: 'closed' }));
  assert.notEqual(r.status, 200);
  assert.deepEqual(srv.state.categories.categories, []);
});

test('readJson resolves the parsed body, {} when empty, and null when the request closes early', async () => {
  const { srv } = loadServer();
  const { EventEmitter } = require('events');
  const feed = (chunks, end = true) => {
    const r = new EventEmitter();
    r.destroy = () => r.emit('close');
    const p = srv.readJson(r, 20);
    for (const c of chunks) r.emit('data', c);
    if (end) r.emit('end');
    return p;
  };
  assert.deepEqual(await feed(['{"a":', '1}']), { a: 1 });
  assert.deepEqual(await feed([]), {});
  assert.equal(await feed(['{nope']), null);
  assert.equal(await feed(['x'.repeat(30)], false), null);
});
