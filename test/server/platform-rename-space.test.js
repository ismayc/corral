// GET and POST /api/spaces/rename: the Mac page's Rename space…. The look ahead says what stops a rename and
// what is worth knowing; the rename closes the space, moves the folder, Claude Code's project folders and
// ~/.claude.json entries, and the ledger, and opens the space again with its conversation resumed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const cp = require('child_process');
const { loadServer, listen, claudeSession } = require('../helpers/server');
const { quiet, fakeHerdr, writeFile, UUID1, UUID2 } = require('../helpers/platform');

const realTmp = () => fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'rename-space-'));
const slug = (p) => p.replace(/[^A-Za-z0-9]/g, '-');

// A server with one space, w1 "app", for <base>/app, a herdr that makes, renames, and closes spaces, and fake
// gh, git, and lsof programs that tests change through `fake`.
async function world(t, opts = {}) {
  quiet(t);
  const herdr = { calls: [], snap: { workspaces: [], panes: [] } };
  const fake = { gh: {}, ghCalls: [], url: '', setUrl: null, lsof: '' };
  const h = loadServer({
    env: { CORRAL_RENAME_SETTLE_MS: '0', ...opts.env },
    ...opts,
    exec: {
      herdr: fakeHerdr(herdr),
      gh: (args) => {
        fake.ghCalls.push(args);
        const r = fake.gh[args.slice(0, 3).join(' ')];
        if (r instanceof Error) throw r;
        if (r === undefined) throw new Error('not found');
        return r;
      },
      git: (args) => {
        if (args.includes('get-url')) { if (!fake.url) throw new Error('no origin'); return fake.url; }
        if (args.includes('set-url')) { if (fake.setUrl instanceof Error) throw fake.setUrl; fake.setUrl = args[args.length - 1]; return ''; }
        return '';
      },
      lsof: () => fake.lsof,
      ...opts.exec,
    },
  });
  const http = await listen(h.srv);
  t.after(() => http.close());
  const base = realTmp();
  const root = path.join(base, 'app');
  fs.mkdirSync(root);
  h.srv.ledger.set(root, { root, label: 'app', firstSeen: 5, lastSeen: 6 }); // a temporary folder has none by itself
  const ws = (id, label, cwd) => ({ ws: { workspace_id: id, label }, pane: { workspace_id: id, cwd } });
  const setSpaces = (...list) => { herdr.snap = { workspaces: list.map((x) => x.ws), panes: list.map((x) => x.pane) }; };
  setSpaces(ws('w1', 'app', root));
  let n = 1;
  herdr.other = (args) => {
    const w = herdr.snap.workspaces;
    if (args[1] === 'create') {
      const id = `w${++n}`;
      w.push({ workspace_id: id, label: args[args.indexOf('--label') + 1] });
      herdr.snap.panes.push({ workspace_id: id, cwd: args[args.indexOf('--cwd') + 1] });
    }
    if (args[1] === 'rename') w.find((x) => x.workspace_id === args[2]).label = args[3];
    if (args[1] === 'close') {
      herdr.snap.workspaces = w.filter((x) => x.workspace_id !== args[2]);
      herdr.snap.panes = herdr.snap.panes.filter((x) => x.workspace_id !== args[2]);
    }
    return '';
  };
  const plan = (space, name) => http.request('GET', `/api/spaces/rename?space=${space}&name=${encodeURIComponent(name)}`);
  const rename = (body) => http.request('POST', '/api/spaces/rename', { body });
  const did = (verb) => herdr.calls.filter((a) => a[0] === 'workspace' && a[1] === verb);
  // A Corral window in the space with a Claude conversation, and that conversation's transcript.
  const claudeWindow = (fields = {}) => {
    const w = h.srv.createSession(root, 'app', 'w1');
    claudeSession(h.home, h.tmux.sessions.get(`wt-${w.id}`).panePid, { sessionId: UUID1, cwd: root, ...fields });
    writeFile(path.join(h.home, '.claude/projects', slug(root), `${UUID1}.jsonl`), `{"type":"user","cwd":"${root}"}\n`);
    return w;
  };
  return { ...h, herdr, fake, base, root, ws, setSpaces, plan, rename, did, claudeWindow, req: http.request };
}

test('the look ahead refuses bad input, an unknown space, a space with no folder, and the home folder', async (t) => {
  const { req, plan, herdr, setSpaces, ws, base, home } = await world(t);
  assert.equal((await req('GET', '/api/spaces/rename?space=w1')).status, 400);
  for (const name of ['', '.x', 'a/b', 'a b']) {
    assert.deepEqual((await plan('w1', name)).json, { error: 'A name uses letters, digits, dots, dashes, and underscores, and starts with a letter or digit.' }, name);
  }
  assert.equal((await plan('w9', 'new')).status, 404);
  setSpaces(ws('w1', 'gone', path.join(base, 'gone')), ws('w2', 'none', null), ws('w3', 'home', home), ws('w4', 'top', '/'));
  for (const id of ['w1', 'w2']) assert.deepEqual((await plan(id, 'new')).json, { error: 'this space has no project folder' }, id);
  assert.deepEqual((await plan('w2rel', 'new')).status, 404);
  for (const id of ['w3', 'w4']) assert.deepEqual((await plan(id, 'new')).json, { error: 'Corral does not rename your home folder' }, id);
  setSpaces(ws('w5', 'rel', 'relative/path'));
  assert.deepEqual((await plan('w5', 'new')).json, { error: 'this space has no project folder' });
  herdr.fail = true;
  assert.deepEqual((await plan('w1', 'new')).json, { error: 'herdr not reachable' });
});

test('the look ahead lists what stops a rename: a folder of that name, Claude at work, and Claude Code outside the window', async (t) => {
  const { plan, base, root, home, claudeWindow } = await world(t);
  assert.deepEqual((await plan('w1', 'app')).json, { error: 'It is called app already.' });
  const free = await plan('w1', 'new');
  assert.deepEqual(free.json, {
    space: 'w1', root, to: path.join(base, 'new'), name: 'new', label: 'app', folder: true,
    windows: 0, conversations: [], github: null, blockers: [], notes: [],
  });
  assert.deepEqual((await plan('w1', 'App')).json.blockers, [], 'a change of capitals only is the same folder');
  fs.mkdirSync(path.join(base, 'taken'));
  claudeWindow({ status: 'busy' });
  claudeSession(home, 1, { sessionId: UUID2, cwd: path.join(root, 'sub') }); // pid 1 is alive, and not Corral's
  claudeSession(home, 999999, { sessionId: UUID2, cwd: root }); // not running
  claudeSession(home, 0, { cwd: root });
  writeFile(path.join(home, '.claude/sessions/12.json'), '{nope');
  writeFile(path.join(home, '.claude/sessions/notes.txt'), '');
  const r = (await plan('w1', 'taken')).json;
  assert.deepEqual([r.windows, r.conversations], [1, [UUID1]]);
  assert.deepEqual(r.blockers, [
    `A folder ${path.join(base, 'taken')} exists already.`,
    'Claude is working in this space. Rename it when Claude waits for you.',
    'Claude Code also runs in this folder outside the space\'s window (pid 1). Close it first.',
  ]);
});

test('the look ahead offers a private GitHub repo of the same name, and says why another one keeps its name', async (t) => {
  const { plan, fake, root } = await world(t);
  fake.url = 'https://github.com/me/other.git';
  assert.deepEqual((await plan('w1', 'new')).json.github, null, 'a repo named otherwise');
  assert.equal(fake.ghCalls.length, 0);
  fake.url = 'git@github.com:me/app.git';
  assert.deepEqual((await plan('w1', 'new')).json.notes, ['gh could not read me/app, so its name stays.']);
  fake.gh['repo view me/app'] = 'not json';
  assert.deepEqual((await plan('w1', 'new')).json.notes, ['gh could not read me/app, so its name stays.']);
  fake.gh['repo view me/app'] = '{"isPrivate":false}';
  assert.deepEqual((await plan('w1', 'new')).json.notes, ['me/app is public, so its name stays (a new name breaks its links).']);
  fake.gh['repo view me/app'] = '{"isPrivate":true}';
  fake.gh['repo view me/new'] = '{"name":"new"}';
  assert.deepEqual((await plan('w1', 'new')).json.notes, ['me/new exists already on GitHub, so the repo keeps its name.']);
  delete fake.gh['repo view me/new'];
  const r = (await plan('w1', 'new')).json;
  assert.deepEqual([r.github, r.notes], [{ owner: 'me', repo: 'app', url: 'git@github.com:me/app.git' }, []]);
  writeFile(path.join(root, '.venv/pyvenv.cfg'), `command = ${root}/.venv`);
  assert.deepEqual((await plan('w1', 'new')).json.notes, ['.venv names the old path. Make it again after the rename.']);
});

test('the look ahead names programs still running in the folder, not shells, Claude Code, or what Claude Code or herdr runs', async (t) => {
  const { plan, fake, root, home, ps } = await world(t);
  claudeSession(home, process.pid, { sessionId: UUID2, cwd: root });
  const mcp = process.pid + 1;
  ps.out = [
    `${mcp} ${process.pid} node`, // an MCP server under that Claude Code
    '700 701 vite', '701 1 /Users/me/.local/bin/herdr', // a program in a herdr pane
    '800 801 loop', '801 800 loop', // a loop in the tree is followed only so far
    '',
  ].join('\n');
  const lines = [`p${mcp}`, 'cnode', `n${root}`, 'p500', 'czsh', `n${root}`, 'p501', 'cvite', `n${root}/web`, 'p502', 'cother', 'n/elsewhere', 'p503', 'cvite', `n${root}`, 'p700', 'cvite', `n${root}`, 'p800', 'cloop', `n${root}`];
  for (let i = 0; i < 5; i++) lines.push(`p${600 + i}`, `cjob${i}`, `n${root}`);
  fake.lsof = lines.join('\n');
  const r = (await plan('w1', 'new')).json;
  assert.match(r.blockers[0], /outside the space's window/);
  assert.deepEqual(r.notes, ['Still running in the folder: vite (pid 501), vite (pid 503), loop (pid 800), job0 (pid 600), job1 (pid 601), job2 (pid 602), and more. Each keeps its old path.']);
  fake.lsof = ['p501', 'cvite', `n${root}`, `n${root}`].join('\n');
  assert.deepEqual((await plan('w1', 'new')).json.notes, ['Still running in the folder: vite (pid 501). Each keeps its old path.']);
});

test('a rename to the folder\'s own name changes only the space\'s name', async (t) => {
  const { rename, srv, setSpaces, ws, root, did, herdr, tmux } = await world(t, {});
  setSpaces(ws('w1', 'Client work', root));
  const win = srv.createSession(root, 'Client work', 'w1');
  const other = srv.createSession(root, 'Other', 'w7');
  const ended = srv.createSession(root, 'Client work', 'w1');
  ended.exited = true;
  const r = await rename({ space: 'w1', name: 'app' });
  assert.deepEqual([r.status, r.json], [200, { ok: true, root, label: 'app', space: 'w1', warnings: [] }]);
  assert.deepEqual(did('rename'), [['workspace', 'rename', 'w1', 'app']]);
  assert.deepEqual([win.label, other.label, ended.label, srv.ledger.get(root).label], ['app', 'Other', 'Client work', 'app']);
  assert.equal(tmux.sessions.get(`wt-${win.id}`).options['@corral_label'], 'app');
  srv.ledger.delete(root); // a space in a temporary folder has no ledger entry
  herdr.snap.workspaces[0].label = 'Again';
  tmux.fail.add('set-option'); // tmux cannot store the name: the rename still finishes
  assert.equal((await rename({ space: 'w1', name: 'app' })).status, 200);
  tmux.fail.delete('set-option');
  herdr.snap.workspaces[0].label = 'Again';
  herdr.other = () => { throw new Error('no'); };
  const bad = await rename({ space: 'w1', name: 'app' });
  assert.deepEqual([bad.status, bad.json], [502, { error: 'herdr could not rename the space' }]);
});

test('a label-only rename works for a window that does not run in tmux, and gh can be named by CORRAL_GH_BIN', async (t) => {
  const { rename, srv, setSpaces, ws, root, plan, fake } = await world(t, { tmux: false, env: { CORRAL_GH_BIN: '/opt/tools/gh' } });
  fake.url = 'https://github.com/me/app';
  fake.gh['repo view me/app'] = '{"isPrivate":false}';
  assert.deepEqual((await plan('w1', 'new')).json.notes, ['me/app is public, so its name stays (a new name breaks its links).']);
  setSpaces(ws('w1', 'Client work', root));
  const win = srv.createSession(root, 'Client work', 'w1');
  assert.equal((await rename({ space: 'w1', name: 'app' })).status, 200);
  assert.equal(win.label, 'app');
});

test('a rename moves the folder, Claude Code\'s folders and settings, and the lists, and resumes the conversation in the new space', async (t) => {
  const { rename, srv, root, base, home, did, claudeWindow, fake, tmux } = await world(t);
  const to = path.join(base, 'new');
  const old = claudeWindow();
  writeFile(path.join(root, 'README.md'), 'hi');
  writeFile(path.join(home, '.claude/projects', slug(root), 'memory/MEMORY.md'), 'mem');
  writeFile(path.join(home, '.claude.json'), JSON.stringify({ projects: { [root]: { trust: true } } }));
  srv.state.categories.categories = [{ name: 'Home', collapsed: false }];
  srv.state.categories.assign[root] = 'Home';
  srv.state.categories.todo = [root];
  fake.url = 'https://github.com/me/app.git';
  fake.gh['repo view me/app'] = '{"isPrivate":true}';
  fake.gh['repo rename new'] = '';
  // A Claude Code that takes a moment to end after its window closes.
  const child = cp.spawn(process.execPath, ['-e', 'setTimeout(() => {}, 5000)'], { stdio: 'ignore' });
  t.after(() => child.kill());
  claudeSession(home, child.pid, { sessionId: UUID1, cwd: root });
  setTimeout(() => child.kill(), 150);

  const r = await rename({ space: 'w1', name: 'new', github: true });
  assert.deepEqual([r.status, r.json], [200, { ok: true, root: to, label: 'new', space: 'w2', github: 'me/new', warnings: [] }]);
  assert.deepEqual(fake.ghCalls.at(-1), ['repo', 'rename', 'new', '--repo', 'me/app', '--yes']);
  assert.equal(fake.setUrl, 'https://github.com/me/new.git');
  assert.deepEqual([fs.existsSync(root), fs.readFileSync(path.join(to, 'README.md'), 'utf8')], [false, 'hi']);
  assert.equal(fs.readFileSync(path.join(home, '.claude/projects', slug(to), 'memory/MEMORY.md'), 'utf8'), 'mem');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, '.claude.json'), 'utf8')), { projects: { [to]: { trust: true } } });
  assert.deepEqual(did('close'), [['workspace', 'close', 'w1']]);
  assert.deepEqual(did('create').map((a) => a.slice(2, 6)), [['--cwd', to, '--label', 'new']]);
  assert.equal(srv.sessions.has(old.id), false);
  const win = [...srv.sessions.values()].find((s) => s.space === 'w2');
  assert.deepEqual([win.cwd, tmux.sessions.get(`wt-${win.id}`).command.join(' ').includes(`--resume ${UUID1}`)], [to, true]);
  assert.deepEqual([srv.ledger.has(root), srv.ledger.get(to).label], [false, 'new']);
  assert.deepEqual([srv.state.categories.assign[to], srv.state.categories.todo], ['Home', [to]]);
});

test('a rename is refused while something stops it, and for a GitHub repo it cannot rename; a gh failure changes nothing', async (t) => {
  const { rename, root, claudeWindow, fake, req, plan } = await world(t);
  assert.equal((await req('POST', '/api/spaces/rename', { raw: '{nope' })).status, 400);
  assert.equal((await rename({ space: 'w9', name: 'new' })).status, 404);
  const w = claudeWindow({ status: 'busy' });
  const busy = await rename({ space: 'w1', name: 'new' });
  assert.deepEqual([busy.status, busy.json], [409, { error: 'Claude is working in this space. Rename it when Claude waits for you.' }]);
  w.exited = true;
  const nogh = await rename({ space: 'w1', name: 'new', github: true });
  assert.deepEqual([nogh.status, nogh.json], [409, { error: 'The GitHub repo cannot be renamed from here.' }]);
  fake.url = 'https://github.com/me/app';
  fake.gh['repo view me/app'] = '{"isPrivate":true}';
  fake.gh['repo rename new'] = new Error('HTTP 403');
  const bad = await rename({ space: 'w1', name: 'new', github: true });
  assert.deepEqual([bad.status, bad.json], [502, { error: 'gh could not rename me/app: HTTP 403' }]);
  assert.equal(fs.existsSync(root), true);
  assert.equal((await plan('w1', 'new')).status, 200);
});

test('when the space does not close, the rename stops and says what GitHub already has', async (t) => {
  const { rename, herdr, fake, root } = await world(t);
  const make = herdr.other;
  herdr.other = (args) => { if (args[1] === 'close') throw new Error('no'); return make(args); };
  const plain = await rename({ space: 'w1', name: 'new' });
  assert.deepEqual([plain.status, plain.json], [502, { error: 'herdr could not close the space' }]);
  fake.url = 'https://github.com/me/app';
  fake.gh['repo view me/app'] = '{"isPrivate":true}';
  fake.gh['repo rename new'] = '';
  fake.setUrl = new Error('locked');
  const gh = await rename({ space: 'w1', name: 'new', github: true });
  assert.deepEqual([gh.status, gh.json], [502, { error: 'herdr could not close the space (the GitHub repo is me/new now)' }]);
  assert.equal(fs.existsSync(root), true);
});

test('a folder that cannot be renamed: the space opens again under its old name with the conversation', async (t) => {
  const { rename, srv, base, claudeWindow, did } = await world(t);
  claudeWindow();
  t.mock.method(fs, 'renameSync', () => { throw new Error('EPERM'); });
  const r = await rename({ space: 'w1', name: 'new' });
  assert.deepEqual([r.status, r.json], [500, { error: 'The folder could not be renamed: EPERM. The space is open again under its old name.', warnings: [] }]);
  assert.deepEqual(did('create').map((a) => a[5]), ['app']);
  assert.equal([...srv.sessions.values()].filter((s) => !s.exited && s.cwd === path.join(base, 'app')).length, 1);
});

test('a rename finishes with warnings when a later step fails, and when the space or conversation does not come back', async (t) => {
  const { rename, srv, base, home, claudeWindow, herdr, root, did } = await world(t);
  claudeWindow();
  writeFile(path.join(home, '.claude/projects', slug(root), 'memory/same.md'), 'old');
  writeFile(path.join(home, '.claude/projects', slug(path.join(base, 'new')), 'memory/same.md'), 'new');
  fs.mkdirSync(path.join(home, `.claude.json.corral-rename.${process.pid}.tmp`), { recursive: true });
  writeFile(path.join(home, '.claude.json'), JSON.stringify({ projects: { [root]: {} } }));
  const make = herdr.other;
  herdr.other = (args) => (args[1] === 'create' ? '' : make(args)); // the new space never shows up
  const r = await rename({ space: 'w1', name: 'new' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.warnings, [
    `Claude Code project folder: ${slug(path.join(base, 'new'))} (merged; 1 file with the same name stayed in ${slug(root)})`,
    `~/.claude.json was not changed: EISDIR: illegal operation on a directory, open '${path.join(home, `.claude.json.corral-rename.${process.pid}.tmp`)}'`,
    `Conversation ${UUID1} did not resume (no space). In Terminal: cd '${path.join(base, 'new')}' && claude --resume ${UUID1}`,
  ]);
  assert.equal(r.json.space, null);
  assert.equal(did('create').length, 1);
  assert.equal(srv.ledger.get(path.join(base, 'new')).label, 'new');
});

test('a rename warns when the Claude Code folder could not move and the space did not open again', async (t) => {
  const { rename, base, home, claudeWindow, herdr } = await world(t);
  claudeWindow();
  writeFile(path.join(home, '.claude/projects', slug(path.join(base, 'new'))), 'a file in the way');
  const make = herdr.other;
  let creates = 0;
  herdr.other = (args) => {
    if (args[1] === 'create' && ++creates === 1) throw new Error('no');
    return make(args);
  };
  const r = await rename({ space: 'w1', name: 'new' });
  assert.equal(r.status, 200);
  assert.match(r.json.warnings[0], /^Claude Code's project folder did not move: ENOTDIR/);
  assert.deepEqual(r.json.warnings.slice(1), ['The space did not open again: herdr could not create the space']);
  assert.equal(r.json.space, null);
});

test('a rename that resumes into a space with a window already, and one whose ledger could not follow', async (t) => {
  const { rename, srv, base, claudeWindow, herdr } = await world(t);
  claudeWindow();
  const to = path.join(base, 'new');
  const make = herdr.other;
  herdr.other = (args) => {
    const r = make(args);
    if (args[1] === 'create') srv.createSession(to, 'squatter', herdr.snap.workspaces.at(-1).workspace_id);
    return r;
  };
  const r = await rename({ space: 'w1', name: 'new' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.warnings, [`Conversation ${UUID1} did not resume (this space already has a window; close it first). In Terminal: cd '${to}' && claude --resume ${UUID1}`]);

  // The ledger lost the project while the space was closed.
  const { rename: rename2, srv: srv2, herdr: herdr2 } = await world(t);
  const make2 = herdr2.other;
  herdr2.other = (args) => { if (args[1] === 'close') srv2.ledger.clear(); return make2(args); };
  const r2 = await rename2({ space: 'w1', name: 'new' });
  assert.equal(r2.status, 200);
  assert.deepEqual([r2.json.warnings, r2.json.space], [['Corral\'s lists did not follow the folder: unknown project'], 'w2'], 'the space still opens');
});

test('a space with a name of its own takes the new name too', async (t) => {
  const { rename, srv, setSpaces, ws, root, base } = await world(t);
  setSpaces(ws('w1', 'Client work', root));
  srv.ledger.get(root).label = 'Client work';
  const r = await rename({ space: 'w1', name: 'new' });
  assert.deepEqual([r.status, r.json.label, srv.ledger.get(path.join(base, 'new')).label], [200, 'new', 'new']);
});
