// POST /api/projects/rename: a project folder moved on disk, and Corral follows it. The space, its window,
// the ledger entry, the category, the TO-DO and Later lists, and a "closed until" item all go to the new folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { loadServer, listen } = require('../helpers/server');
const { quiet, fakeHerdr } = require('../helpers/platform');

const realTmp = () => fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'rename-'));

// A server with a ledger entry for <base>/old-name. Both folders exist until a test calls move(), which
// removes the old one, as a real move does. A window is made in the old folder before that.
async function world(t, opts = {}) {
  quiet(t);
  const herdr = { calls: [], snap: { workspaces: [], panes: [] } };
  const h = loadServer({ ...opts, exec: { herdr: fakeHerdr(herdr) } });
  const http = await listen(h.srv);
  t.after(() => http.close());
  const base = realTmp();
  const from = path.join(base, 'old-name');
  const to = path.join(base, 'new-name');
  fs.mkdirSync(from);
  fs.mkdirSync(to);
  h.srv.ledger.set(from, { root: from, label: 'old-name', firstSeen: 5, lastSeen: 6 });
  const rename = (body) => http.request('POST', '/api/projects/rename', { body });
  const move = () => fs.rmdirSync(from);
  // A herdr that makes, renames, and closes spaces in the fake snapshot, as the real one does.
  herdr.other = (args) => {
    const ws = herdr.snap.workspaces;
    if (args[1] === 'create') {
      ws.push({ workspace_id: 'w2', label: args[args.indexOf('--label') + 1] });
      herdr.snap.panes.push({ workspace_id: 'w2', cwd: args[args.indexOf('--cwd') + 1] });
    }
    if (args[1] === 'rename') ws.find((w) => w.workspace_id === args[2]).label = args[3];
    if (args[1] === 'close') herdr.snap.workspaces = ws.filter((w) => w.workspace_id !== args[2]);
    return '';
  };
  const space = (root, label = 'old-name') => { herdr.snap = { workspaces: [{ workspace_id: 'w1', label }], panes: [{ workspace_id: 'w1', cwd: root }] }; };
  const did = (verb) => herdr.calls.filter((a) => a[0] === 'workspace' && a[1] === verb);
  return { ...h, herdr, from, to, base, rename, move, space, did, req: http.request };
}

test('a rename is refused for bad input, an unknown project, an old folder still there, and a new folder that is not', async (t) => {
  const { req, rename, srv, from, to, base, herdr, move } = await world(t);
  assert.equal((await req('POST', '/api/projects/rename', { raw: '{nope' })).status, 400);
  for (const body of [{}, { from, to: 5 }, { from: 'relative', to }, { from, to: 'relative' }, { from, to: from }, { from, to: `/${'x'.repeat(1024)}` }]) {
    assert.equal((await rename(body)).status, 400, JSON.stringify(body).slice(0, 60));
  }
  const unknown = await rename({ from: path.join(base, 'nope'), to });
  assert.deepEqual([unknown.status, unknown.json], [404, { error: 'unknown project' }]);
  const early = await rename({ from, to });
  assert.deepEqual([early.status, early.json], [409, { error: 'the old folder still exists; move the folder first' }]);
  move();

  const gone = await rename({ from, to: path.join(base, 'missing') });
  assert.deepEqual([gone.status, gone.json], [410, { error: 'the new folder does not exist; move the folder first' }]);
  fs.writeFileSync(path.join(base, 'a-file'), '');
  assert.equal((await rename({ from, to: path.join(base, 'a-file') })).status, 410);

  herdr.fail = true;
  const down = await rename({ from, to });
  assert.deepEqual([down.status, down.json], [502, { error: 'herdr not reachable' }]);
  assert.equal(srv.ledger.has(from), true, 'nothing moved');
});

test('herdr followed the folder: the space gets the new name, and its window, the ledger, and the lists follow', async (t) => {
  const { rename, srv, from, to, space, move, did, home, tmux } = await world(t);
  srv.state.categories.categories = [{ name: 'Home', collapsed: false }];
  srv.state.categories.assign[from] = 'Home';
  srv.state.categories.todo = [from, '/keep'];
  srv.state.categories.later = ['/other'];
  const item = srv.state.until.add({ at: Date.now() + 60000, sessionId: 'x', root: from, label: 'old-name', space: true });
  const kept = srv.state.until.add({ at: Date.now() + 60000, sessionId: 'y', root: '/keep', label: 'keep', space: true });
  const win = srv.createSession(from, 'old-name', 'w1');
  const loose = srv.createSession(from, 'Run for me', null); // no space, its own name
  const other = srv.createSession(os.tmpdir(), 'old-name', 'w7'); // another space's window
  const ended = srv.createSession(from, 'old-name', 'w1');
  ended.exited = true;
  move();
  space(to); // the same space, w1, now reports the new folder under its old name

  const r = await rename({ from, to });
  assert.deepEqual([r.status, r.json], [200, { ok: true, label: 'new-name', space: 'w1', windows: 2 }]);
  assert.deepEqual(did('rename'), [['workspace', 'rename', 'w1', 'new-name']]);
  assert.deepEqual([did('create').length, did('close').length], [0, 0]);
  assert.deepEqual([win.space, win.cwd, win.label], ['w1', to, 'new-name']);
  assert.deepEqual([loose.space, loose.cwd, loose.label], [null, to, 'Run for me']);
  assert.deepEqual([other.space, other.label], ['w7', 'old-name']);
  assert.deepEqual([ended.cwd, ended.label], [from, 'old-name'], 'a window that has ended is left alone');
  const opts = tmux.sessions.get(`wt-${win.id}`).options;
  assert.deepEqual([opts['@corral_label'], opts['@corral_space']], ['new-name', 'w1']);
  assert.equal(tmux.sessions.get(`wt-${loose.id}`).options['@corral_space'], undefined);

  assert.equal(srv.ledger.has(from), false);
  const e = srv.ledger.get(to);
  assert.deepEqual([e.root, e.label, e.firstSeen], [to, 'new-name', 5]);
  assert.deepEqual([srv.state.categories.assign[to], Object.hasOwn(srv.state.categories.assign, from)], ['Home', false]);
  assert.deepEqual([srv.state.categories.todo, srv.state.categories.later], [[to, '/keep'], ['/other']]);
  assert.deepEqual([srv.state.until.get(item.id).root, srv.state.until.get(item.id).label, srv.state.until.get(kept.id).root], [to, 'new-name', '/keep']);
  const saved = JSON.parse(fs.readFileSync(path.join(home, '.local/share/corral/projects.json'), 'utf8'));
  assert.deepEqual(saved.projects.map((p) => p.root), [to]);
});

test('a space with a name of its own keeps it, and a space that has the new name already is not renamed again', async (t) => {
  const { rename, srv, from, to, space, move, did } = await world(t);
  srv.ledger.get(from).label = 'Client work';
  const win = srv.createSession(from, 'Client work', 'w1');
  move();
  space(to, 'Client work');
  const r = await rename({ from, to });
  assert.deepEqual([r.status, r.json], [200, { ok: true, label: 'Client work', space: 'w1', windows: 1 }]);
  assert.equal(did('rename').length, 0);
  assert.deepEqual([win.label, win.cwd, srv.ledger.get(to).label], ['Client work', to, 'Client work']);
});

test('a rename warns when herdr cannot rename the space, and still finishes when tmux cannot store the name', async (t) => {
  const { rename, srv, from, to, space, move, herdr, tmux } = await world(t);
  const win = srv.createSession(from, 'old-name', 'w1');
  move();
  space(to);
  tmux.fail.add('set-option');
  herdr.other = () => { throw new Error('no'); };
  const r = await rename({ from, to });
  assert.deepEqual([r.status, r.json], [200, { ok: true, label: 'new-name', space: 'w1', windows: 1, warning: 'herdr could not rename the space' }]);
  assert.deepEqual([win.label, win.cwd], ['new-name', to]);
});

test('a project with no open space moves in the ledger, and no space is made', async (t) => {
  const { rename, srv, from, to, herdr, move, did } = await world(t);
  herdr.snap = { workspaces: [{ workspace_id: 'w9', label: 'Other' }], panes: [{ workspace_id: 'w9', cwd: '/elsewhere' }] };
  move();
  const r = await rename({ from, to });
  assert.deepEqual([r.status, r.json], [200, { ok: true, label: 'new-name', space: null, windows: 0 }]);
  assert.deepEqual([did('create').length, did('rename').length, did('close').length], [0, 0, 0]);
  assert.deepEqual([srv.ledger.has(from), srv.ledger.get(to).firstSeen], [false, 5]);
});

test('a space that still reports the old folder is replaced: a new space, the window moved to it, the old one closed', async (t) => {
  const { rename, srv, from, to, space, move, did, tmux } = await world(t);
  const win = srv.createSession(from, 'old-name', 'w1');
  move();
  space(from);
  const r = await rename({ from, to });
  assert.deepEqual([r.status, r.json], [200, { ok: true, label: 'new-name', space: 'w2', windows: 1 }]);
  assert.deepEqual(did('create'), [['workspace', 'create', '--cwd', to, '--label', 'new-name', '--no-focus']]);
  assert.deepEqual(did('close'), [['workspace', 'close', 'w1']]);
  assert.deepEqual([win.space, win.cwd, win.label], ['w2', to, 'new-name']);
  assert.equal(tmux.sessions.get(`wt-${win.id}`).options['@corral_space'], 'w2');
  assert.deepEqual([srv.ledger.has(from), srv.ledger.get(to).label], [false, 'new-name']);
});

test('a replaced space: the rename stops when herdr cannot make the new space or does not list it, and warns when the old one stays', async (t) => {
  const { rename, srv, from, to, space, move, herdr } = await world(t);
  const win = srv.createSession(from, 'old-name', 'w1');
  move();
  space(from);
  const make = herdr.other;
  herdr.other = () => { throw new Error('no'); };
  const bad = await rename({ from, to });
  assert.deepEqual([bad.status, bad.json], [502, { error: 'herdr could not create the space' }]);
  herdr.other = () => '';
  const unseen = await rename({ from, to });
  assert.deepEqual([unseen.status, unseen.json], [502, { error: 'herdr did not list the new space' }]);
  assert.deepEqual([win.space, srv.ledger.has(from)], ['w1', true]);

  herdr.other = (args) => { if (args[1] === 'close') throw new Error('no'); return make(args); };
  const r = await rename({ from, to });
  assert.deepEqual([r.status, r.json], [200, { ok: true, label: 'new-name', space: 'w2', windows: 1, warning: 'herdr could not close the old space' }]);
});

test('a rename moves a window that does not run in tmux', async (t) => {
  const { rename, srv, from, to, move } = await world(t, { tmux: false });
  const win = srv.createSession(from, 'old-name', null);
  move();
  const r = await rename({ from, to });
  assert.deepEqual([r.status, r.json.windows, win.cwd, win.label], [200, 1, to, 'new-name']);
});
