// A window whose /wrap-up finished with its work pushed is "wrapped up": the pages then offer to close it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { mock } = require('node:test');
const { setup } = require('../helpers/claude');

// Runs the real git in a folder (spawnSync is not one of the calls the harness fakes).
function sh(dir, ...args) {
  const r = spawnSync('git', ['-C', dir, '-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}
// A repo with one commit; with `pushed`, also a bare remote it tracks and has pushed to.
function makeRepo(home, { pushed = true } = {}) {
  const dir = path.join(home, 'repo');
  fs.mkdirSync(dir);
  sh(dir, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'alpha\n');
  sh(dir, 'add', '.');
  sh(dir, 'commit', '-q', '-m', 'first');
  if (pushed) {
    const bare = path.join(home, 'remote.git');
    spawnSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
    sh(dir, 'remote', 'add', 'origin', bare);
    sh(dir, 'push', '-q', '-u', 'origin', 'main');
  }
  return dir;
}
// Waits for the background git check to land.
async function until(fn) {
  for (let i = 0; i < 200 && !fn(); i++) await new Promise((r) => setTimeout(r, 10));
}
const WRAP = { type: 'user', message: { role: 'user', content: '<command-name>/wrap-up</command-name>\n<command-args></command-args>' } };
const META = { type: 'user', isMeta: true, message: { role: 'user', content: 'Base directory for this skill: ...' } };

test('isWrapUp matches /wrap-up with or without arguments, and nothing else', () => {
  const { srv } = setup();
  assert.equal(srv.isWrapUp('/wrap-up'), true);
  assert.equal(srv.isWrapUp('/wrap-up --since 2w'), true);
  for (const t of ['/wrap-upx', 'please /wrap-up', '/clear', '', null, undefined]) assert.equal(srv.isWrapUp(t), false, String(t));
});

test('wrapCheck: a pushed repo is wrapped up, with its uncommitted files counted', async () => {
  const c = setup();
  const dir = makeRepo(c.home);
  assert.deepEqual(await c.srv.wrapCheck(dir), { repo: true, dirty: 0 });
  fs.writeFileSync(path.join(dir, 'a.txt'), 'changed\n');
  fs.writeFileSync(path.join(dir, 'new.txt'), 'new\n');
  assert.deepEqual(await c.srv.wrapCheck(dir), { repo: true, dirty: 2 });
});

test('wrapCheck: a commit not pushed, or no upstream branch, is not wrapped up', async () => {
  const c = setup();
  const dir = makeRepo(c.home);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'changed\n');
  sh(dir, 'commit', '-q', '-am', 'second');
  assert.equal(await c.srv.wrapCheck(dir), null);
  const c2 = setup();
  assert.equal(await c2.srv.wrapCheck(makeRepo(c2.home, { pushed: false })), null);
});

test('wrapCheck: a folder outside git is wrapped up; a missing folder or a broken repo is not', async () => {
  const c = setup();
  const plain = path.join(c.home, 'plain');
  fs.mkdirSync(plain);
  assert.deepEqual(await c.srv.wrapCheck(plain), { repo: false, dirty: 0 });
  assert.equal(await c.srv.wrapCheck(path.join(c.home, 'gone')), null);
  const broken = path.join(c.home, 'broken');
  fs.mkdirSync(path.join(broken, '.git'), { recursive: true });
  assert.equal(await c.srv.wrapCheck(broken), null);
});

test('wrapState answers from its cache and runs git again only after 10 seconds', async () => {
  const c = setup();
  const dir = makeRepo(c.home);
  assert.equal(c.srv.wrapState(null), null);
  assert.equal(c.srv.wrapState(dir), null, 'the first ask starts the check');
  await until(() => c.srv.wrapState(dir));
  assert.deepEqual(c.srv.wrapState(dir), { repo: true, dirty: 0 });
  fs.writeFileSync(path.join(dir, 'b.txt'), 'b\n');
  assert.deepEqual(c.srv.wrapState(dir), { repo: true, dirty: 0 }, 'still the cached answer');
  const now = Date.now();
  mock.method(Date, 'now', () => now + 11000);
  try {
    assert.deepEqual(c.srv.wrapState(dir), { repo: true, dirty: 0 }, 'the stale answer while git runs again');
    await until(() => c.srv.wrapState(dir)?.dirty === 1);
    assert.deepEqual(c.srv.wrapState(dir), { repo: true, dirty: 1 });
  } finally { mock.restoreAll(); }
});

test('overview marks a window wrapped up once /wrap-up is the last prompt, Claude is idle, and the work is pushed', async () => {
  const c = setup();
  const dir = makeRepo(c.home);
  const s = c.open('a', dir);
  const id = c.claude(s, { status: 'idle', cwd: dir });
  c.transcript(id, [WRAP, META]);
  assert.equal(c.srv.overview()[0].claude.wrapped, null, 'git has not answered yet');
  await until(() => c.srv.overview()[0].claude.wrapped);
  assert.deepEqual(c.srv.overview()[0].claude.wrapped, { repo: true, dirty: 0 });
  assert.equal(c.srv.overview({ screens: false })[0].claude.wrapped, null);
  c.transcript(id, [WRAP, META, { type: 'user', message: { role: 'user', content: 'one more thing' } }]);
  assert.equal(c.srv.overview()[0].claude.wrapped, null, 'typed after the wrap-up');
});

test('overview does not mark a wrap-up that is still working, or one cleared after', () => {
  const c = setup();
  const dir = makeRepo(c.home);
  const s = c.open('a', dir);
  const id = c.claude(s, { status: 'busy', cwd: dir });
  c.transcript(id, [WRAP, META]);
  assert.equal(c.srv.overview()[0].claude.wrapped, null);
  const c2 = setup();
  const s2 = c2.open('b', c2.home);
  const id2 = c2.claude(s2, { status: 'idle', cwd: c2.home });
  c2.transcript(id2, [WRAP, META, { type: 'user', message: { role: 'user', content: '<command-name>/clear</command-name>\n<command-args></command-args>' } }]);
  assert.equal(c2.srv.overview()[0].claude.wrapped, null);
});
