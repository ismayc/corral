// lib/rename.js: the folder name rule, Claude Code's project folders for a path, ~/.claude.json entries, the
// GitHub remote, and a moved .venv.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const r = require('../../lib/rename');

const tmp = () => fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'rename-lib-'));
const put = (file, text = '') => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

test('a folder name uses letters, digits, dots, dashes, and underscores, and a path becomes a Claude Code folder name', () => {
  for (const ok of ['corral', 'a', 'my_app-2.0', '9lives']) assert.equal(r.NAME_OK.test(ok), true, ok);
  for (const bad of ['', '.hidden', '-x', 'a/b', 'a b', '..', 'x'.repeat(101)]) assert.equal(r.NAME_OK.test(bad), false, bad);
  assert.equal(r.slug('/Users/me/repos/my_app.2'), '-Users-me-repos-my-app-2');
});

test('firstCwd reads the first cwd among a folder\'s transcripts, and skips what it cannot read', () => {
  const d = tmp();
  assert.equal(r.firstCwd(path.join(d, 'missing')), null);
  put(path.join(d, 'notes.txt'), '{"cwd":"/nope"}');
  fs.mkdirSync(path.join(d, 'a-dir.jsonl')); // read fails: skipped
  put(path.join(d, 'b.jsonl'), '{"type":"x"}\n');
  assert.equal(r.firstCwd(d), null);
  put(path.join(d, 'c.jsonl'), '{"type":"x"}\n{"cwd":"/Users/me/a \\"q\\""}\n');
  assert.equal(r.firstCwd(d), '/Users/me/a "q"');
  const e = tmp();
  put(path.join(e, 'x.jsonl'), '{"cwd":"/bad\\u"}\n');
  assert.equal(r.firstCwd(e), '/bad\\u', 'a cwd JSON cannot read is kept as written');
});

test('projectDirs finds the project\'s own folder, a hex-suffixed one, and sub-folders, not a sibling with the same start', () => {
  const p = tmp();
  assert.deepEqual(r.projectDirs(path.join(p, 'missing'), '/r/app'), []);
  const root = '/r/app';
  fs.mkdirSync(path.join(p, '-r-app'));
  fs.mkdirSync(path.join(p, '-r-app.0123456789abcdef'));
  put(path.join(p, '-r-app-sub', 'a.jsonl'), '{"cwd":"/r/app/sub"}\n');
  put(path.join(p, '-r-app-2', 'a.jsonl'), '{"cwd":"/r/app-2"}\n');
  fs.mkdirSync(path.join(p, '-r-app-empty'));
  fs.mkdirSync(path.join(p, '-r-appx'));
  fs.mkdirSync(path.join(p, '-other'));
  assert.deepEqual(r.projectDirs(p, root), [
    { name: '-r-app', rest: '' }, { name: '-r-app-sub', rest: '-sub' }, { name: '-r-app.0123456789abcdef', rest: '.0123456789abcdef' },
  ]);
});

test('moveProjectDirs renames each folder, or merges into one that is there, keeping files with the same name', () => {
  const p = tmp();
  put(path.join(p, '-r-app', 'memory', 'MEMORY.md'), 'old');
  put(path.join(p, '-r-app', 'a.jsonl'), '{}');
  put(path.join(p, '-r-app-sub', 'b.jsonl'), '{"cwd":"/r/app/sub"}');
  assert.deepEqual(r.moveProjectDirs(p, '/r/app', '/r/new'), ['-r-new', '-r-new-sub']);
  assert.equal(fs.readFileSync(path.join(p, '-r-new', 'memory', 'MEMORY.md'), 'utf8'), 'old');
  assert.equal(fs.existsSync(path.join(p, '-r-app')), false);

  // A session started in the new folder made its folder already.
  const q = tmp();
  put(path.join(q, '-r-app', 'memory', 'MEMORY.md'), 'old');
  put(path.join(q, '-r-app', 'memory', 'x.md'), 'x');
  put(path.join(q, '-r-app', 'a.jsonl'), 'a');
  put(path.join(q, '-r-app', 'file-vs-dir'), 'f');
  put(path.join(q, '-r-new', 'memory', 'MEMORY.md'), 'new');
  put(path.join(q, '-r-new', 'file-vs-dir', 'inner'), 'd');
  assert.deepEqual(r.moveProjectDirs(q, '/r/app', '/r/new'), ['-r-new (merged; 2 files with the same name stayed in -r-app)']);
  assert.deepEqual([fs.readFileSync(path.join(q, '-r-new', 'memory', 'MEMORY.md'), 'utf8'), fs.readFileSync(path.join(q, '-r-new', 'memory', 'x.md'), 'utf8')], ['new', 'x']);
  assert.equal(fs.readFileSync(path.join(q, '-r-new', 'a.jsonl'), 'utf8'), 'a');

  const s = tmp();
  put(path.join(s, '-r-app', 'memory', 'same.md'), 'old');
  put(path.join(s, '-r-new', 'memory', 'same.md'), 'new');
  assert.deepEqual(r.moveProjectDirs(s, '/r/app', '/r/new'), ['-r-new (merged; 1 file with the same name stayed in -r-app)']);

  const m = tmp();
  put(path.join(m, '-r-app', 'a.jsonl'), 'a');
  fs.mkdirSync(path.join(m, '-r-new'));
  assert.deepEqual(r.moveProjectDirs(m, '/r/app', '/r/new'), ['-r-new (merged)']);
  assert.equal(fs.existsSync(path.join(m, '-r-app')), false);
});

test('moveClaudeJson moves the project\'s entries and those under it, and leaves the file alone when there are none', () => {
  const d = tmp();
  const f = path.join(d, '.claude.json');
  assert.equal(r.moveClaudeJson(f, '/r/app', '/r/new'), 0, 'no file');
  put(f, '{"numStartups":3}');
  assert.equal(r.moveClaudeJson(f, '/r/app', '/r/new'), 0, 'no projects');
  put(f, '{"projects":"odd"}');
  assert.equal(r.moveClaudeJson(f, '/r/app', '/r/new'), 0, 'projects is not an object');
  put(f, JSON.stringify({ projects: { '/r/app-2': { a: 1 } } }));
  const before = fs.statSync(f).mtimeMs;
  assert.equal(r.moveClaudeJson(f, '/r/app', '/r/new'), 0);
  assert.equal(fs.statSync(f).mtimeMs, before, 'not written');
  put(f, JSON.stringify({ x: 1, projects: { '/r/app': { trust: true }, '/r/app/sub': { s: 1 }, '/r/new/sub': { keep: 1 }, '/r/app-2': { a: 1 } } }));
  fs.chmodSync(f, 0o644);
  assert.equal(r.moveClaudeJson(f, '/r/app', '/r/new'), 2);
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { x: 1, projects: { '/r/new/sub': { keep: 1 }, '/r/app-2': { a: 1 }, '/r/new': { trust: true } } });
  assert.equal(fs.statSync(f).mode & 0o777, 0o600);
});

test('githubOf reads a GitHub remote, and renamedUrl gives it the new name', () => {
  assert.deepEqual(r.githubOf('https://github.com/me/app.git\n'), { owner: 'me', repo: 'app' });
  assert.deepEqual(r.githubOf('git@github.com:me/app'), { owner: 'me', repo: 'app' });
  for (const no of ['', null, 'https://gitlab.com/me/app.git']) assert.equal(r.githubOf(no), null);
  assert.equal(r.renamedUrl('git@github.com:me/a.b.git', 'a.b', 'new'), 'git@github.com:me/new.git');
  assert.equal(r.renamedUrl('https://github.com/me/app', 'app', 'new'), 'https://github.com/me/new');
});

test('venvNamesPath says whether a .venv still names the old path', () => {
  const d = tmp();
  assert.equal(r.venvNamesPath(d, '/r/app'), false);
  put(path.join(d, '.venv', 'bin', 'activate'), 'VIRTUAL_ENV=/r/app/.venv');
  assert.equal(r.venvNamesPath(d, '/r/app'), true);
  const e = tmp();
  put(path.join(e, '.venv', 'pyvenv.cfg'), 'home = /usr/bin\ncommand = /r/app/.venv');
  assert.equal(r.venvNamesPath(e, '/r/app'), true);
  assert.equal(r.venvNamesPath(e, '/r/other'), false);
});
