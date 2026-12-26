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

// ---- /clear after /pause

test('autoClear gives /clear once the /pause turn has ended and wrote a fresh note', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corral-ac-'));
  const note = path.join(dir, 'note.md');
  let asked = 0;
  let now = 1e12;
  const a = ag.createAutoClear((cwd) => { asked++; return cwd === '/r' ? note : null; }, () => now);
  const sent = { text: '/pause', at: now - 5000 };
  const idle = { sessionId: 's1', status: 'idle', waitingFor: null, since: now - 1000 };
  assert.equal(a.due(idle, sent, '/r'), null, 'no note yet');
  write(note, '# Pause', (now - 3000) / 1000);
  assert.equal(a.due(null, sent, '/r'), null);
  assert.equal(a.due({ ...idle, status: 'busy' }, sent, '/r'), null);
  assert.equal(a.due({ ...idle, waitingFor: 'input needed' }, sent, '/r'), null);
  assert.equal(a.due(idle, null, '/r'), null);
  assert.equal(a.due(idle, { text: '/pausex', at: sent.at }, '/r'), null);
  assert.equal(a.due(idle, { text: 'pause', at: sent.at }, '/r'), null);
  assert.equal(a.due(idle, { text: '/pause', at: null }, '/r'), null);
  assert.equal(a.due({ ...idle, since: sent.at - 1 }, sent, '/r'), null, 'idle from before the /pause');
  assert.equal(a.due(idle, sent, '/r'), '/clear');
  assert.equal(a.due(idle, { text: '/pause keep the test notes', at: sent.at }, '/r'), '/clear', 'with a focus hint');
  assert.equal(a.due(idle, sent, '/other'), null, 'no note path for that folder');
  assert.equal(a.due(idle, { text: '/pause', at: now - 2000 }, '/r'), null, 'note older than the /pause');
  now += ag.NOTE_FRESH_MS;
  assert.equal(a.due({ ...idle, since: now }, sent, '/r'), null, 'note too old');
  now -= ag.NOTE_FRESH_MS;
  a.sent(idle, sent);
  assert.equal(a.due(idle, sent, '/r'), null, 'typed already');
  assert.equal(asked, 2, 'the resolver runs once per folder');
  assert.equal(ag.createAutoClear(() => note).due(idle, sent, '/r'), null, 'the default clock: the note is old');
});

const iso = (ms) => new Date(ms).toISOString();
const pauseTranscript = (c, id, at) => c.transcript(id, [
  { type: 'user', message: { content: '<command-name>/pause</command-name>\n<command-message>pause</command-message>\n<command-args></command-args>' }, timestamp: iso(at) },
  { type: 'user', isMeta: true, message: { content: 'Write a handoff note' }, timestamp: iso(at) },
]);
// A server whose `bash` stands in for ~/.claude/scripts/pause-path.sh: it names `ref.note` (empty prints
// nothing), or fails when that is null. Each call is kept in ref.calls.
const withResolver = () => {
  const ref = { note: null, calls: [] };
  const c = setup({ exec: { bash: (args, opts) => {
    ref.calls.push({ args, cwd: opts.cwd });
    if (ref.note === null) throw new Error('exit 1');
    return `${ref.note}\n`;
  } } });
  return { c, ref };
};

test('the watcher types /clear after a /pause turn writes its note, and then go after the hook loads it', () => {
  const { c, ref } = withResolver();
  const logs = [];
  mock.method(console, 'log', (m) => logs.push(m));
  const note = path.join(c.home, '.claude', 'pause-state', 'n.md');
  ref.note = note;
  const s = c.open('chat');
  const t0 = Date.now() - 60000;
  const id = c.claude(s, { status: 'idle', statusUpdatedAt: Date.now() });
  pauseTranscript(c, id, t0);
  c.screen(s, box('❯ ').join('\n'));
  c.srv.watchWindows();
  assert.deepEqual(c.tmux.keys, [], 'the turn wrote no note');
  fs.mkdirSync(path.dirname(note), { recursive: true });
  fs.writeFileSync(note, '# Pause');
  c.srv.watchWindows();
  assert.deepEqual(c.tmux.keys.map((k) => k.keys), [['-l', '/clear'], ['Enter']]);
  assert.ok(logs.some((m) => /typed "\/clear" in chat after \/pause wrote its note/.test(m)));
  c.srv.watchWindows();
  assert.equal(c.tmux.keys.length, 2, 'only once');
  const next = c.claude(s, { status: 'idle', statusUpdatedAt: Date.now() });
  mark(c, next);
  c.srv.watchWindows();
  assert.deepEqual(c.tmux.keys.slice(2).map((k) => k.keys), [['-l', 'go'], ['Enter']]);
  assert.deepEqual(ref.calls, [{ args: [path.join(c.home, '.claude', 'scripts', 'pause-path.sh')], cwd: c.home }], 'asked once, in the window\'s folder');
});

test('the watcher types no /clear when the resolver fails or a /clear is refused', () => {
  for (const out of [null, '']) { // the resolver fails, or prints nothing
    const { c, ref } = withResolver();
    ref.note = out;
    mock.method(console, 'log', () => {});
    const s = c.open('chat');
    const id = c.claude(s, { status: 'idle', statusUpdatedAt: Date.now() });
    pauseTranscript(c, id, Date.now() - 60000);
    c.screen(s, box('❯ ').join('\n'));
    c.srv.watchWindows();
    assert.deepEqual(c.tmux.keys, []);
    assert.equal(ref.calls.length, 1);
  }

  const { c: d, ref } = withResolver();
  mock.method(console, 'log', () => {});
  const note = path.join(d.home, 'n.md');
  ref.note = note;
  fs.writeFileSync(note, '# Pause');
  const t = d.open('chat');
  d.screen(t, box('❯ ').join('\n'));
  const tid = d.claude(t, { status: 'waiting', waitingFor: 'input needed', statusUpdatedAt: 1 });
  const at = Date.now() - 60000;
  pauseTranscript(d, tid, at);
  fs.utimesSync(note, (at + 1000) / 1000, (at + 1000) / 1000);
  // The row says idle, but Claude opened a dialog by the time the watcher types.
  d.srv.runAutoGo([{ id: t.id, label: 'chat', cwd: d.home, claude: { sessionId: tid, status: 'idle', waitingFor: null, since: Date.now() } }]);
  assert.deepEqual(d.tmux.keys, []);
  d.claude(t, { sessionId: tid, status: 'idle', statusUpdatedAt: Date.now() });
  d.srv.watchWindows();
  assert.deepEqual(d.tmux.keys.map((k) => k.keys), [['-l', '/clear'], ['Enter']], 'still due, so it types when it can');
});
