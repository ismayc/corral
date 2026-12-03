// Corral's Claude Code hooks (lib/hooks.js): recording events, the settings file, pruning, and the server's use.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PassThrough } = require('stream');
const { mock } = require('node:test');
const H = require('../../lib/hooks');
const { loadServer } = require('../helpers/server');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'corral-hooks-'));
const lines = (file) => fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));

test('trim cuts long strings at any depth and keeps the rest', () => {
  const long = 'x'.repeat(H.MAX_TEXT + 5);
  const t = H.trim({ a: long, b: [long, 3], c: { d: null, e: true } });
  assert.equal(t.a.length, H.MAX_TEXT + 1);
  assert.ok(t.a.endsWith('…'));
  assert.equal(t.b[0], t.a);
  assert.deepEqual(t.c, { d: null, e: true });
  assert.equal(t.b[1], 3);
});

test('record appends each event to its session file, without the transcript path', () => {
  const dir = path.join(tmp(), 'hooks');
  const ev = { session_id: 'abc-1', transcript_path: '/x.jsonl', compact_summary: 'the whole talk', hook_event_name: 'Interrupt', cwd: '/r' };
  const file = H.record(JSON.stringify(ev), { dir, now: 5 });
  H.record(JSON.stringify({ ...ev, hook_event_name: 'PostCompact' }), { dir, now: 6 });
  assert.equal(file, path.join(dir, 'abc-1.jsonl'));
  assert.deepEqual(lines(file), [
    { at: 5, session_id: 'abc-1', hook_event_name: 'Interrupt', cwd: '/r' },
    { at: 6, session_id: 'abc-1', hook_event_name: 'PostCompact', cwd: '/r' },
  ]);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test('record skips what is not an event Corral keeps', () => {
  const dir = path.join(tmp(), 'hooks');
  assert.equal(H.record('not json', { dir }), null);
  assert.equal(H.record('null', { dir }), null);
  assert.equal(H.record(JSON.stringify({ hook_event_name: 'Interrupt' }), { dir }), null);
  assert.equal(H.record(JSON.stringify({ session_id: '../escape' }), { dir }), null);
  assert.equal(fs.existsSync(dir), false);
});

test('main reads stdin to its end, and never fails', async () => {
  const dir = path.join(tmp(), 'hooks');
  const send = async (parts, fail) => {
    const stdin = new PassThrough();
    const done = H.main({ stdin, dir });
    for (const p of parts) stdin.write(p);
    if (fail) stdin.emit('error', new Error('closed')); else stdin.end();
    return done;
  };
  assert.equal(await send(['{"session_id":', '"s1","hook_event_name":"StopFailure"}']), path.join(dir, 's1.jsonl'));
  assert.equal(await send(['{"session_id":"s2"'], true), null);
  // A directory where the file should go: the write fails, and main still answers.
  fs.mkdirSync(path.join(dir, 's3.jsonl'), { recursive: true });
  assert.equal(await send(['{"session_id":"s3"}']), null);
});

test('settings run the hook script by full paths for each event', () => {
  const s = H.settings('/n/node', "/r/it's/corral-hook.js");
  assert.deepEqual(Object.keys(s.hooks), H.EVENTS);
  assert.deepEqual(s.hooks.Interrupt, [{ hooks: [{ type: 'command', command: "'/n/node' '/r/it'\\''s/corral-hook.js'", timeout: 5 }] }]);
});

test('prune deletes event files older than 14 days', () => {
  const dir = tmp();
  const now = Date.now();
  const old = (now - (H.KEEP_DAYS + 1) * 86400000) / 1000;
  for (const n of ['old.jsonl', 'new.jsonl', 'old.txt']) fs.writeFileSync(path.join(dir, n), '');
  fs.mkdirSync(path.join(dir, 'stuck.jsonl'));
  for (const n of ['old.jsonl', 'old.txt', 'stuck.jsonl']) fs.utimesSync(path.join(dir, n), old, old);
  assert.equal(H.prune(dir, now), 1);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['new.jsonl', 'old.txt', 'stuck.jsonl']);
  assert.equal(H.prune(path.join(dir, 'missing')), 0);
});

test('the server writes the hook settings, and then every claude it starts gets them', () => {
  const { srv, home } = loadServer();
  assert.equal(srv.programFor('claude'), 'claude');
  assert.equal(srv.installHooks(), true);
  const file = path.join(home, '.local/share/corral/hooks-settings.json');
  const s = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.match(s.hooks.PermissionRequest[0].hooks[0].command, /scripts\/corral-hook\.js'$/);
  assert.equal(srv.programFor('claude'), `claude --settings '${file}'`);
  assert.equal(srv.programFor('claude-continue'), `claude --settings '${file}' --continue`);
  assert.equal(srv.programFor(null, 'abc', 'go'), `claude --settings '${file}' --resume abc 'go'`);
  assert.equal(srv.programFor('shell'), null);
  srv.state.hooksOn = false;
});

test('when the settings cannot be written, claude starts without them', () => {
  const { srv } = loadServer();
  mock.method(console, 'error', () => {});
  mock.method(fs, 'writeFileSync', () => { throw new Error('disk full'); });
  assert.equal(srv.installHooks(), false);
  assert.equal(srv.programFor('claude'), 'claude');
});
