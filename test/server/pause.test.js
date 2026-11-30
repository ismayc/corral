// Pause notes (lib/pause.js) and the routes that list them for the herdr spaces.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const pause = require('../../lib/pause');
const { setup } = require('../helpers/claude');
const { listen } = require('../helpers/server');
const { fakeHerdr } = require('../helpers/platform');

test('slug and fileFor follow pause-path.sh', () => {
  assert.equal(pause.slug('/Users/me/repos/my_app.v2'), '-Users-me-repos-my-app-v2');
  assert.equal(pause.fileFor('/d', '/r/x'), '/d/-r-x.md');
});

test('taskLine takes the paragraph under ## Task, else the title, else says there is none', () => {
  assert.equal(pause.taskLine('# Pause: x\n\n## Task\n\nFix the\nlogin bug.\n\nMore later.\n## Status'), 'Fix the login bug.');
  assert.equal(pause.taskLine('## Task\n## Status\nx'), 'A pause note, with no task line.');
  assert.equal(pause.taskLine('# Pause state: catch, refactor\n\n## Task\n'), 'catch, refactor');
  assert.equal(pause.taskLine('# Pause: big job'), 'big job');
  assert.equal(pause.taskLine('# Plain title'), 'Plain title');
  assert.equal(pause.taskLine('no headings'), 'A pause note, with no task line.');
  assert.equal(pause.taskLine(`## Task\n${'w'.repeat(300)}`).length, 241);
});

test('note and read find a project\'s note, and give null without one', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corral-pause-'));
  fs.writeFileSync(pause.fileFor(dir, '/r/a'), '# Pause: a\n\n## Task\nShip it.\n');
  fs.writeFileSync(pause.fileFor(dir, '/r/big'), `## Task\nBig.\n${'x'.repeat(pause.NOTE_MAX + 10)}`);
  const n = pause.note(dir, '/r/a');
  assert.equal(n.task, 'Ship it.');
  assert.ok(n.at > 0);
  assert.equal(pause.note(dir, '/r/none'), null);
  assert.equal(pause.note(dir, null), null);
  assert.match(pause.read(dir, '/r/a').text, /Ship it/);
  assert.match(pause.read(dir, '/r/big').text, /\[cut at 200 KB\]$/);
  assert.equal(pause.read(dir, '/r/none'), null);
  assert.equal(pause.read(dir, ''), null);
});

test('GET /api/paused lists the spaces with a note, and /api/paused/note sends one', async () => {
  const herdr = { calls: [], snap: {} };
  const c = setup({ exec: { herdr: fakeHerdr(herdr) } });
  const a = path.join(c.home, 'repos', 'a');
  const b = path.join(c.home, 'repos', 'b');
  herdr.snap = { workspaces: [{ workspace_id: 'sa', label: 'a' }, { workspace_id: 'sb', label: 'b' }, { workspace_id: 'sc', label: 'c' }],
    panes: [{ workspace_id: 'sa', cwd: a }, { workspace_id: 'sb', cwd: b }] };
  const dir = path.join(c.home, '.claude', 'pause-state');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(pause.fileFor(dir, a), '# Pause: a\n\n## Task\nFinish the report.\n');
  const h = await listen(c.srv);
  try {
    const r = await h.request('GET', '/api/paused');
    assert.deepEqual(Object.keys(r.json.notes), ['sa']);
    assert.equal(r.json.notes.sa.task, 'Finish the report.');
    const n = await h.request('GET', '/api/paused/note?space=sa');
    assert.equal(n.status, 200);
    assert.match(n.json.text, /Finish the report/);
    assert.equal((await h.request('GET', '/api/paused/note?space=sb')).status, 404);
  } finally { await h.close(); }
});
