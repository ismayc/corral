// The files and folders a window's Claude can name with "@", for the phone's autocomplete.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { setup } = require('../helpers/claude');
const { listen } = require('../helpers/server');

function put(root, ...files) {
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), f);
  }
}
const sh = (dir, ...args) => assert.equal(spawnSync('git', ['-C', dir, ...args]).status, 0);

test('pathList in a git repo lists tracked and untracked files git does not ignore, with their folders', async () => {
  const c = setup();
  const repo = path.join(c.home, 'repo');
  put(repo, 'README.md', 'src/app.js', 'src/lib/util.js', 'notes.txt', 'build/out.js', '.gitignore');
  fs.writeFileSync(path.join(repo, '.gitignore'), 'build/\n');
  sh(repo, 'init', '-q');
  sh(repo, 'add', 'README.md', 'src');
  const list = await c.srv.pathList(repo, 1000);
  assert.deepEqual(list.sort(), ['.gitignore', 'README.md', 'notes.txt', 'src/', 'src/app.js', 'src/lib/', 'src/lib/util.js']);
  // From a folder inside the repo, the paths are relative to that folder, as Claude Code reads them.
  assert.deepEqual((await c.srv.pathList(path.join(repo, 'src'), 1000)).sort(), ['app.js', 'lib/', 'lib/util.js']);
});

test('pathList keeps a folder\'s list for 30 seconds', async () => {
  const c = setup();
  const dir = path.join(c.home, 'plain');
  put(dir, 'a.txt');
  assert.deepEqual(await c.srv.pathList(dir, 1000), ['a.txt']);
  put(dir, 'b.txt');
  assert.deepEqual(await c.srv.pathList(dir, 1000 + 29999), ['a.txt']);
  assert.deepEqual((await c.srv.pathList(dir, 1000 + 30000)).sort(), ['a.txt', 'b.txt']);
  c.srv.pathCache.clear();
  assert.deepEqual((await c.srv.pathList(dir)).sort(), ['a.txt', 'b.txt']);
});

test('walkFiles, outside git, skips hidden and skipped folders and links, and stops at its limit', () => {
  const c = setup();
  const dir = path.join(c.home, 'plain');
  put(dir, 'a.txt', 'docs/b.md', 'docs/deep/c.md', '.hidden/x', 'node_modules/p/i.js');
  fs.symlinkSync(path.join(dir, 'a.txt'), path.join(dir, 'link.txt'));
  fs.mkdirSync(path.join(dir, 'locked'));
  fs.chmodSync(path.join(dir, 'locked'), 0);
  try {
    assert.deepEqual(c.srv.walkFiles(dir).sort(), ['a.txt', 'docs/b.md', 'docs/deep/c.md']);
    assert.deepEqual(c.srv.walkFiles(dir, 1), ['a.txt']);
    assert.deepEqual(c.srv.walkFiles(path.join(c.home, 'missing')), []);
  } finally { fs.chmodSync(path.join(dir, 'locked'), 0o755); }
});

test('matchPaths ranks a name that starts with the text, then one that holds it, then the path, then letters in order', () => {
  const list = ['src/', 'src/app.js', 'src/mapper.js', 'apps/', 'apps/x.txt', 'docs/', 'docs/zap/readme.md', 'lib/a-p-p.js', 'README.md'];
  const { srv } = setup();
  const m = (q) => srv.matchPaths(list, q);
  assert.deepEqual(m('app'), ['apps/', 'src/app.js', 'src/mapper.js', 'apps/x.txt', 'lib/a-p-p.js']);
  assert.deepEqual(m('APP'), m('app'));
  assert.deepEqual(m('src/a'), ['src/app.js', 'src/mapper.js']); // with a slash, the whole path
  assert.deepEqual(m('zzz'), []);
  assert.deepEqual(m(''), ['apps/', 'docs/', 'src/', 'README.md']); // the top level, folders first
  assert.equal(srv.matchPaths(list, 'a', 2).length, 2);
  assert.deepEqual(srv.matchPaths(['b.md', 'a.md', 'long.md'], 'md'), ['a.md', 'b.md', 'long.md']); // same length: by name
});

test('GET /api/sessions/:id/paths matches in the folder Claude runs in, or the window\'s own', async () => {
  const c = setup();
  const h = await listen(c.srv);
  try {
    const proj = path.join(c.home, 'proj');
    put(proj, 'only-here.md');
    const s = c.open('a', path.join(c.home));
    let r = await h.request('GET', `/api/sessions/${s.id}/paths?q=only`);
    assert.deepEqual([r.status, r.json], [200, { paths: ['proj/only-here.md'] }]);
    c.claude(s, { cwd: proj });
    r = await h.request('GET', `/api/sessions/${s.id}/paths?q=only`);
    assert.deepEqual(r.json, { paths: ['only-here.md'] });
    r = await h.request('GET', `/api/sessions/${s.id}/paths`);
    assert.deepEqual(r.json, { paths: ['only-here.md'] });
  } finally { await h.close(); }
});
