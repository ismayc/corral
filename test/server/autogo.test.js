// "go" after /pause and /clear (lib/autogo.js) and the watcher that types it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { mock } = require('node:test');
const ag = require('../../lib/autogo');
const { setup } = require('../helpers/claude');

const RULE = '─'.repeat(40);
const box = (...inside) => ['earlier output', RULE, ...inside, RULE, '  status line'];
const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'corral-ag-')), 'injected.json');
const write = (file, m, mtime) => {
  fs.writeFileSync(file, typeof m === 'string' ? m : JSON.stringify(m));
  if (mtime) fs.utimesSync(file, mtime, mtime);
};

test('due gives "go" once for the idle conversation the marker names, while the marker is fresh', () => {
  const file = tmpFile();
  let now = 1e12;
  const a = ag.createAutoGo(file, () => now);
  const idle = { sessionId: 's1', status: 'idle', waitingFor: null };
  assert.equal(a.due(idle), null, 'no marker file');
  write(file, { session_id: 's1', cwd: '/r', at: now }, 1000);
  assert.equal(a.due(null), null, 'no Claude in the window');
  assert.equal(a.due({ ...idle, sessionId: 's2' }), null, 'another conversation');
  assert.equal(a.due({ ...idle, status: 'busy' }), null, 'Claude is working');
  assert.equal(a.due({ ...idle, waitingFor: 'input needed' }), null, 'Claude waits on a dialog');
  assert.equal(a.due(idle), ag.PROMPT);
  now += ag.MAX_AGE_MS + 1;
  assert.equal(a.due(idle), null, 'too old');
  now -= ag.MAX_AGE_MS;
  a.sent('s1');
  assert.equal(a.due(idle), null, 'typed already');
});

test('due ignores a marker it cannot read or that lacks a session or a time, and rereads a changed file', () => {
  const file = tmpFile();
  const now = 1e12;
  const a = ag.createAutoGo(file, () => now);
  const idle = { sessionId: 's1', status: 'idle' };
  write(file, 'not json', 1000);
  assert.equal(a.due(idle), null);
  write(file, { cwd: '/r', at: now }, 2000);
  assert.equal(a.due(idle), null);
  write(file, { session_id: 's1', at: 'soon' }, 3000);
  assert.equal(a.due(idle), null);
  write(file, { session_id: 's1', at: now }, 4000);
  assert.equal(a.due(idle), 'go');
  assert.equal(ag.createAutoGo(file).due(idle), null, 'the default clock: a marker from 1e12 ms is old');
});

// ---- The server

const markerFile = (c) => path.join(c.home, '.claude', 'state', 'pause-resume-injected.json');
const mark = (c, sessionId, at = Date.now()) => {
  fs.mkdirSync(path.dirname(markerFile(c)), { recursive: true });
  fs.writeFileSync(markerFile(c), JSON.stringify({ session_id: sessionId, cwd: c.home, at }));
};

test('the watcher types go into the window whose conversation got the pause note, once', () => {
  const c = setup();
  const logs = [];
  mock.method(console, 'log', (m) => logs.push(m));
  const s = c.open('chat');
  const other = c.open('other');
  const id = c.claude(s, { status: 'idle', statusUpdatedAt: Date.now() });
  c.claude(other, { status: 'idle', statusUpdatedAt: Date.now() });
  c.screen(s, box('\x1b[39m❯\xa0\x1b[2msuggestion\x1b[0m').join('\n'));
  c.screen(other, box('❯ ').join('\n'));
  c.srv.watchWindows();
  assert.deepEqual(c.tmux.keys, [], 'no marker yet');
  mark(c, id);
  c.srv.watchWindows();
  assert.deepEqual(c.tmux.keys.map((k) => [k.target, k.keys]), [[`wt-${s.id}`, ['-l', 'go']], [`wt-${s.id}`, ['Enter']]]);
  assert.ok(logs.some((m) => /typed "go" in chat after \/clear/.test(m)));
  c.srv.watchWindows();
  assert.equal(c.tmux.keys.length, 2, 'only once');
});

test('the watcher waits while something is typed or no input box shows, and skips a window without tmux', () => {
  const c = setup();
  mock.method(console, 'log', () => {});
  const s = c.open('chat');
  const id = c.claude(s, { status: 'idle', statusUpdatedAt: Date.now() });
  mark(c, id);
  c.screen(s, box('❯ half a thought').join('\n'));
  c.srv.watchWindows();
  c.screen(s, 'no input box drawn');
  c.srv.watchWindows();
  assert.deepEqual(c.tmux.keys, []);
  c.screen(s, box('❯ ').join('\n'));
  c.srv.watchWindows();
  assert.equal(c.tmux.keys.length, 2, 'types once the box is empty');

  const d = setup({ tmux: false });
  mock.method(console, 'log', () => {});
  const t = d.open('chat');
  mark(d, d.claude(t, { status: 'idle', statusUpdatedAt: Date.now() }));
  d.srv.watchWindows();
  assert.deepEqual(d.tmux.keys, []);
});

test('the watcher does not count a go that typePrompt refused', () => {
  const c = setup();
  mock.method(console, 'log', () => {});
  const s = c.open('chat');
  c.screen(s, box('❯ ').join('\n'));
  const id = c.claude(s, { status: 'waiting', waitingFor: 'input needed', statusUpdatedAt: 1 });
  mark(c, id);
  // The row says idle, but Claude opened a dialog by the time the watcher types.
  c.srv.runAutoGo([{ id: s.id, label: 'chat', claude: { sessionId: id, status: 'idle', waitingFor: null } }]);
  assert.deepEqual(c.tmux.keys, []);
  c.claude(s, { sessionId: id, status: 'idle', statusUpdatedAt: Date.now() });
  c.srv.watchWindows();
  assert.equal(c.tmux.keys.length, 2, 'still due, so it types when it can');
});
