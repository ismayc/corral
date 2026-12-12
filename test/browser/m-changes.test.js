// Changes: the git status and diff of the window's project, and asking Claude to commit.
const test = require('node:test');
const assert = require('node:assert/strict');
const { mock } = test;
const { phone, win, claude, settle, unloadPage, goBack, popstate, overview, deferred } = require('../helpers/m');

test.afterEach(async () => { await settle(); unloadPage(); mock.timers.reset(); });

const DIFF = [
  'diff --git a/src/app.js b/src/app.js',
  'index 1111..2222 100644',
  '--- a/src/app.js',
  '+++ b/src/app.js',
  '@@ -1,3 +1,3 @@',
  ' const a = 1;',
  '-const b = 2;',
  '+const b = 3;',
  '',
  'diff --git a/new.txt b/new.txt',
  'new file mode 100644',
  'Binary files differ',
].join('\n');

const CHANGES = {
  repo: 'corral', branch: 'main', cwd: '/Users/chester/repos/corral', diff: DIFF, truncated: true,
  files: [
    { code: ' M', path: 'src/app.js', add: 1, del: 1 }, { code: '??', path: 'new.txt', add: null, del: null }, { code: 'A ', path: 'added.js', add: 40, del: 0 },
    { code: 'R ', path: 'old.js -> moved.js', add: 0, del: 0 }, { code: 'MM', path: 'both.js', add: 62, del: 1 }, { code: ' X', path: 'odd.js', add: 0, del: 0 },
  ],
  added: 103, deleted: 2,
};

// Opens Changes from the terminal's ⋯ menu.
function openChanges(p) {
  p.$('#morebtn').click();
  p.button('Changes not yet committed').click();
}

test('Changes lists each changed file with its kind, then the diff colored by line', async () => {
  const p = await phone([win('a')], { routes: { 'GET /api/sessions/a/changes': CHANGES } });
  await p.openWin('a');
  openChanges(p);
  assert.equal(p.$('#diffview').hidden, false);
  assert.equal(p.$('#termview').hidden, true);
  assert.equal(p.text('#dtitle'), 'a');
  assert.equal(p.text('#difflist .note'), 'Reading git…');
  await settle();
  assert.equal(p.text('#dsub'), 'corral · main · 6 files changed · +103 −2');
  assert.deepEqual(p.$$('#difflist .files button').map((b) => [b.querySelector('b').textContent, b.querySelector('span').textContent, b.querySelector('i')?.textContent ?? null]), [
    ['M', 'src/app.js', '+1 −1'], ['new', 'new.txt', null], ['A', 'added.js', '+40 −0'], ['R', 'moved.js', '+0 −0'], ['M', 'both.js', '+62 −1'], ['X', 'odd.js', '+0 −0'],
  ]);
  assert.deepEqual(p.$$('#difflist > .d').map((d) => [d.className, d.textContent]), [
    ['d file', 'src/app.js'],
    ['d meta', 'index 1111..2222 100644'],
    ['d meta', '--- a/src/app.js'],
    ['d meta', '+++ b/src/app.js'],
    ['d hunk', '@@ -1,3 +1,3 @@'],
    ['d', ' const a = 1;'],
    ['d del', '-const b = 2;'],
    ['d add', '+const b = 3;'],
    ['d', ' '],
    ['d file', 'new.txt'],
    ['d meta', 'new file mode 100644'],
    ['d meta', 'Binary files differ'],
  ]);
  assert.equal(p.$('#difflist').lastElementChild.textContent, 'The diff is long, so the rest is cut off here.');
  // A shell gets no commit button.
  assert.equal(p.$('#difflist .commit'), null);
});

test('tapping a file scrolls to its part of the diff', async () => {
  const p = await phone([win('a')], { routes: { 'GET /api/sessions/a/changes': CHANGES } });
  await p.openWin('a');
  openChanges(p);
  await settle();
  const header = p.$$('#difflist .d.file')[1];
  p.$$('#difflist .files button')[1].click();
  assert.equal(header.scrolledIntoView, true);
  // A file with no diff lines, such as an added one, has nowhere to scroll.
  p.$$('#difflist .files button')[2].click();
  assert.equal(p.$$('#difflist .d.file')[0].scrolledIntoView, undefined);
});

test('a project with one changed file on no branch says 1 file', async () => {
  const p = await phone([win('a')], { routes: { 'GET /api/sessions/a/changes': { repo: 'r', branch: null, files: [{ code: ' M', path: 'x', add: 2, del: 0 }], added: 2, deleted: 0, diff: '', truncated: false } } });
  await p.openWin('a');
  openChanges(p);
  await settle();
  assert.equal(p.text('#dsub'), 'r · 1 file changed · +2 −0');
  assert.equal(p.$$('#difflist .note').length, 0);
});

test('a clean project says nothing has changed since the last commit', async () => {
  const p = await phone([win('a')], { routes: { 'GET /api/sessions/a/changes': { repo: 'r', branch: 'main', files: [], added: 0, deleted: 0, diff: '' } } });
  await p.openWin('a');
  openChanges(p);
  await settle();
  assert.equal(p.text('#dsub'), 'r · main · 0 files changed');
  assert.equal(p.text('#difflist'), 'Nothing has changed since the last commit.');
});

test('a folder outside git says so and shows the folder', async () => {
  const p = await phone([win('a')], { routes: { 'GET /api/sessions/a/changes': { repo: null, cwd: '/Users/chester/scratch' } } });
  await p.openWin('a');
  openChanges(p);
  await settle();
  assert.equal(p.text('#dsub'), '~/scratch');
  assert.equal(p.text('#difflist'), 'This folder is not in a git repository.');
});

test('changes that cannot be read say so', async () => {
  const p = await phone([win('a')], { routes: { 'GET /api/sessions/a/changes': new Error('offline') } });
  await p.openWin('a');
  openChanges(p);
  await settle();
  assert.equal(p.text('#difflist'), 'Could not read the changes.');
});

test('Refresh reads git again without adding a step to Back', async () => {
  const p = await phone([win('a')], { routes: { 'GET /api/sessions/a/changes': CHANGES } });
  await p.openWin('a');
  openChanges(p);
  await settle();
  const length = p.window.history.length;
  p.$('#diffreload').click();
  await settle();
  assert.equal(p.window.history.length, length);
  assert.equal(p.api.called('GET', '/api/sessions/a/changes').filter((c) => !c.query.counts).length, 2);
  await goBack(p);
  assert.equal(p.$('#diffview').hidden, true);
  assert.equal(p.$('#termview').hidden, false);
});

test('the back button in Changes returns to the terminal', async () => {
  const p = await phone([win('a')], { routes: { 'GET /api/sessions/a/changes': CHANGES } });
  await p.openWin('a');
  openChanges(p);
  await settle();
  const popped = popstate(p);
  p.$('#diffback').click();
  await popped;
  assert.equal(p.$('#termview').hidden, false);
});

test('in a Claude window, Ask Claude to commit types the request, presses Enter, and goes back', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const p = await phone([win('a', { claude: claude('idle') })], { routes: { 'GET /api/sessions/a/changes': CHANGES } });
  const { ws, term } = await p.openWin('a');
  openChanges(p);
  await settle();
  const commit = p.$('#difflist .commit');
  assert.equal(commit.textContent, 'Ask Claude to commit these');
  const popped = popstate(p, () => mock.timers.tick(1));
  commit.click();
  assert.deepEqual(term.pasted, ['Commit these changes.']);
  assert.equal(p.toast(), 'Asked a to commit.');
  await popped;
  mock.timers.tick(100);
  assert.deepEqual(p.typed(ws), ['\r']);
  assert.equal(p.$('#termview').hidden, false);
});

test('the commit button left in the hidden view does nothing once its window is closed', async () => {
  const p = await phone([win('a', { claude: claude('idle') })], { routes: { 'GET /api/sessions/a/changes': CHANGES } });
  const { term } = await p.openWin('a');
  openChanges(p);
  await settle();
  await goBack(p);
  await goBack(p);
  assert.equal(p.$('#home').hidden, false);
  p.$('#difflist .commit').click();
  assert.deepEqual(term.pasted, []);
  assert.equal(p.toast(), null);
});

test('a notification tapped while Changes is open shows that window\'s terminal', async () => {
  const p = await phone([win('a'), win('b')], { routes: { 'GET /api/sessions/a/changes': CHANGES } });
  await p.openWin('a');
  openChanges(p);
  await settle();
  assert.equal(p.$('#diffview').hidden, false);
  p.sw.emit('message', { open: 'b' });
  await settle();
  assert.equal(p.$('#diffview').hidden, true);
  assert.equal(p.$('#termview').hidden, false);
  assert.equal(p.text('#ttitle'), 'b');
});

// ---- The chip under the message box: lines not yet committed ----
const COUNTS = { repo: 'corral', files: 3, added: 103, deleted: 2 };
const chip = (p) => p.$('#modelbar button.changes');
const reads = (p) => p.api.called('GET', '/api/sessions/a/changes').filter((c) => c.query.counts === '1').length;
const refreshNow = async (p) => { p.window.document.dispatchEvent(new p.window.Event('visibilitychange')); await settle(); };

test('a window shows its uncommitted lines as a chip, and a tap opens Changes', async () => {
  const p = await phone([win('a')], { routes: { 'GET /api/sessions/a/changes': (req) => (req.query.counts ? COUNTS : CHANGES) } });
  await p.openWin('a');
  await settle();
  assert.equal(p.$('#modelbar').hidden, false); // a shell has no model, but it has changes
  assert.equal(p.$$('#modelbar button').length, 1);
  assert.equal(chip(p).textContent, '+103 −2');
  assert.equal(chip(p).querySelector('.add').textContent, '+103');
  assert.equal(chip(p).getAttribute('aria-label'), 'Not yet committed: 103 lines added and 2 deleted in 3 files');
  chip(p).click();
  assert.equal(p.$('#diffview').hidden, false);
  await settle();
  assert.equal(p.text('#dsub'), 'corral · main · 6 files changed · +103 −2');
});

test('the chip sits beside the model, says 1 file, and takes the counts Changes just read', async () => {
  const one = { repo: 'r', files: 1, added: 4, deleted: 0 };
  const p = await phone([win('a', { claude: claude('idle', { model: { name: 'Opus 5.5', effort: 'high' } }) })],
    { routes: { 'GET /api/sessions/a/changes': (req) => (req.query.counts ? one : CHANGES) } });
  await p.openWin('a');
  await settle();
  assert.deepEqual(p.$$('#modelbar button').map((b) => b.className), ['model', 'changes']);
  assert.match(chip(p).getAttribute('aria-label'), /in 1 file$/);
  openChanges(p);
  await settle();
  assert.equal(chip(p).textContent, '+103 −2');
});

test('no chip for a folder outside git, a clean project, or counts that cannot be read', async () => {
  for (const r of [{ repo: null, cwd: '/x' }, { repo: 'r', files: 0, added: 0, deleted: 0 }, new Error('offline')]) {
    const p = await phone([win('a')], { routes: { 'GET /api/sessions/a/changes': r } });
    await p.openWin('a');
    await settle();
    assert.equal(p.$('#modelbar').hidden, true);
    unloadPage();
  }
});

test('the counts are read again after 15 seconds or when Claude changes state, one read at a time', async () => {
  let t = 1000;
  let slow = null;
  const p = await phone([win('a', { claude: claude('busy') })], { routes: { 'GET /api/sessions/a/changes': () => slow?.promise ?? COUNTS } });
  p.window.Date.now = () => t;
  await p.openWin('a');
  await settle();
  assert.equal(reads(p), 1);
  await refreshNow(p);
  assert.equal(reads(p), 1); // the same state, within 15 seconds
  t += 15000;
  await refreshNow(p);
  assert.equal(reads(p), 2);
  p.api.routes['GET /api/overview'] = overview(win('a', { claude: claude('idle') }));
  await refreshNow(p);
  assert.equal(reads(p), 3); // the turn ended
  // A read still on its way is not asked again; a failed one keeps the last counts.
  slow = deferred();
  t += 15000;
  await refreshNow(p);
  t += 15000;
  await refreshNow(p);
  assert.equal(reads(p), 4);
  slow.resolve(new Error('offline'));
  await settle();
  assert.equal(chip(p).textContent, '+103 −2');
});

test('counts that arrive after you left the window do not draw the chip', async () => {
  const slow = deferred();
  const p = await phone([win('a'), win('b')], { routes: { 'GET /api/sessions/a/changes': () => slow.promise } });
  await p.openWin('a');
  await goBack(p);
  await p.openWin('b');
  slow.resolve(COUNTS);
  await settle();
  assert.equal(p.$('#modelbar').hidden, true);
});
