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

test.afterEach(() => mock.restoreAll());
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
  assert.equal(s.hooks.PermissionRequest.length, 1);
  const p = H.settings('/n/node', '/r/h.js', 8777).hooks.PermissionRequest;
  // No matcher: every tool's prompt, questions and plans included.
  assert.deepEqual(p[1], { hooks: [{ type: 'command', command: "'/n/node' '/r/h.js' --ask 8777", timeout: H.ASK_HOURS * 3600 }] });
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
  // Every prompt also runs the hook's --ask side, which waits for the pages' answers on the server's port.
  assert.equal(s.hooks.PermissionRequest[1].matcher, undefined);
  assert.match(s.hooks.PermissionRequest[1].hooks[0].command, /scripts\/corral-hook\.js' --ask \d+$/);
  assert.equal(s.hooks.PermissionRequest[1].hooks[0].timeout, H.ASK_HOURS * 3600);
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

test('the hook log keeps the newest event of each kind, reading only what was added', () => {
  const dir = tmp();
  const file = path.join(dir, 's1.jsonl');
  const log = H.createHookLog(dir);
  assert.deepEqual(log.latest('s1'), {}); // no file yet
  assert.deepEqual(log.latest('../x'), {});
  assert.deepEqual(log.latest(undefined), {});
  const ev = (name, at, more = {}) => JSON.stringify({ at, hook_event_name: name, ...more });
  fs.writeFileSync(file, `${ev('Interrupt', 1, { reason: 'stop' })}\nnot json\n${JSON.stringify({ hook_event_name: 'Other' })}\nnull\n${ev('Interrupt', 2, { reason: 'later' })}\n{"hook_event_name":"PostCo`);
  assert.deepEqual(log.latest('s1'), { Interrupt: { at: 2, hook_event_name: 'Interrupt', reason: 'later' } });
  assert.equal(log.latest('s1').Interrupt.at, 2); // nothing new
  fs.appendFileSync(file, 'mpact","at":3}\n');
  assert.equal(log.latest('s1').PostCompact.at, 3);
  assert.equal(log.latest('s1').PostCompact.at, 3); // read to the end: nothing new
  // A file that got shorter (deleted and started again) is read from the start.
  fs.writeFileSync(file, `${ev('StopFailure', 9)}\n`);
  assert.deepEqual(Object.keys(log.latest('s1')), ['StopFailure']);
});

test('failureText and stopText', () => {
  assert.equal(H.failureText({}), 'API error');
  assert.equal(H.failureText({ error: 'rate_limit' }), 'API error: rate_limit');
  assert.equal(H.failureText({ error: { message: ' Overloaded ' } }), 'API error: Overloaded');
  assert.equal(H.failureText({ error: '  ', message: 'gone' }), 'API error: gone');
  assert.equal(H.stopText({ source: 'user', reason: 'permission_denied' }), 'You said no to a permission prompt');
  assert.equal(H.stopText({ source: 'user', reason: 'stop' }), 'You stopped it');
  assert.equal(H.stopText({ source: 'system', reason: 'stop' }), 'Stopped by system');
  assert.equal(H.stopText({}), 'Stopped by Claude Code');
});

test('view says why the last turn ended, until something is sent, and what a prompt asks', () => {
  const stop = { at: 20, hook_event_name: 'Interrupt', source: 'user', reason: 'stop' };
  const fail = { at: 30, hook_event_name: 'StopFailure', error: 'overloaded' };
  const ask = { at: 25, tool_name: 'Bash', tool_input: { command: 'npm test', description: 'Run tests' } };
  const none = { stopped: null, failed: null, ask: null };
  assert.deepEqual(H.view({}), none);
  assert.deepEqual(H.view({ Interrupt: stop }, { status: 'idle', lastPromptAt: 10 }).stopped, { at: 20, text: 'You stopped it' });
  assert.deepEqual(H.view({ Interrupt: stop }, { status: 'idle' }).stopped.text, 'You stopped it');
  assert.deepEqual(H.view({ Interrupt: stop }, { status: 'idle', lastPromptAt: 21 }), none, 'sent since');
  assert.deepEqual(H.view({ Interrupt: stop }, { status: 'busy', lastPromptAt: 10 }), none);
  // The newer of a failure and an interrupt wins.
  assert.deepEqual(H.view({ Interrupt: stop, StopFailure: fail }, { status: 'idle' }), { ...none, failed: { at: 30, text: 'API error: overloaded' } });
  assert.deepEqual(H.view({ Interrupt: { ...stop, at: 40 }, StopFailure: fail }, { status: 'idle' }).stopped.at, 40);
  assert.deepEqual(H.view({ StopFailure: fail }, { status: 'idle', lastPromptAt: 31 }), none);
  // A prompt: only while one is open, and not one an interrupt already closed.
  const open = { status: 'waiting', waitingFor: 'permission prompt' };
  assert.deepEqual(H.view({ PermissionRequest: ask }, open).ask, { at: 25, tool: 'Bash', what: 'npm test' });
  assert.equal(H.view({ PermissionRequest: ask, Interrupt: stop }, open).ask.what, 'npm test');
  assert.equal(H.view({ PermissionRequest: ask, Interrupt: { ...stop, at: 26 } }, open).ask, null);
  assert.equal(H.view({ PermissionRequest: ask }, { status: 'waiting', waitingFor: 'input needed' }).ask, null);
  assert.deepEqual(H.view({ PermissionRequest: { at: 1, tool_input: { file_path: '/a.txt' } } }, open).ask, { at: 1, tool: 'A tool', what: '/a.txt' });
  assert.equal(H.view({ PermissionRequest: { at: 1, tool_name: 'WebFetch', tool_input: { url: 'https://x' } } }, open).ask.what, 'https://x');
  assert.equal(H.view({ PermissionRequest: { at: 1, tool_name: 'X', tool_input: { description: 'd' } } }, open).ask.what, 'd');
  assert.equal(H.view({ PermissionRequest: { at: 1, tool_name: 'X' } }, open).ask.what, '');
});

// The AskUserQuestion event holds the dialog as data, as the Claude app gets it under remote control.
const SCREEN_Q = {
  text: 'Fit it how?', review: false, multi: false,
  options: [{ n: '1', label: 'a. Scroll (Recommended)  ┌──', detail: '│ junk' }, { n: '2', label: 'b. Shrink', detail: '' },
    { n: '3', label: 'Type something.', detail: '', free: true }],
};
const askEvent = (questions) => ({ hook_event_name: 'PermissionRequest', tool_name: 'AskUserQuestion', tool_input: { questions } });

test('fillQuestion takes the words, header, descriptions, and previews from the matching question of the event', () => {
  const ev = askEvent([
    { question: 'Other one', options: [{ label: 'x' }] },
    { question: 'Fit  it\nhow?', header: 'Fit', options: [
      { label: 'a. Scroll (Recommended)', description: 'Scroll down to it.', preview: '+--+\n|  |' },
      { label: 'b. Shrink', preview: '  ' }] },
  ]);
  const q = H.fillQuestion(SCREEN_Q, ev);
  assert.equal(q.text, 'Fit  it\nhow?');
  assert.equal(q.header, 'Fit');
  assert.deepEqual(q.options, [
    { n: '1', label: 'a. Scroll (Recommended)', detail: 'Scroll down to it.', preview: '+--+\n|  |' },
    { n: '2', label: 'b. Shrink', detail: '' },
    SCREEN_Q.options[2]]);
  // No header when the event has none.
  assert.equal('header' in H.fillQuestion(SCREEN_Q, askEvent([{ question: 'Fit it how?', header: '', options: [{ label: 'a. Scroll' }] }])), false);
});

test('fillQuestion leaves the screen question alone when the event does not match it', () => {
  const same = (ev, q = SCREEN_Q) => assert.equal(H.fillQuestion(q, ev), q);
  assert.equal(H.fillQuestion(null, askEvent([])), null);
  same(askEvent([{ question: 'Fit it how?', options: [{ label: 'a. Scroll' }] }]), { ...SCREEN_Q, review: true });
  same(undefined);
  same({ tool_name: 'Bash', tool_input: { command: 'ls' } });
  same({ tool_name: 'AskUserQuestion', tool_input: {} });
  same(askEvent([null, { options: [{ label: 'a' }] }, { question: '', options: [{ label: 'a' }] }])); // no words to match
  same(askEvent([{ question: 'Something else?', options: [{ label: 'a. Scroll' }] }]));
  same(askEvent([{ question: 'Fit it how?' }])); // no answers
  same(askEvent([{ question: 'Fit it how?', options: [1, 2, 3, 4].map((n) => ({ label: `o${n}` })) }])); // more than the screen has
  same(askEvent([{ question: 'Fit it how?', options: [{ label: 'b. Shrink' }, { label: 'a. Scroll' }] }])); // another order
  same(askEvent([{ question: 'Fit it how?', options: [{ label: '' }] }])); // an empty label matches nothing
});

test('the overview fills an open question from the window\'s hook event, and keeps the screen\'s key', () => {
  const { setup } = require('../helpers/claude');
  const c = setup();
  const s = c.open('asker');
  const sessionId = c.claude(s, { status: 'waiting', waitingFor: 'input needed', statusUpdatedAt: 77 });
  c.screen(s, fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'question-single.txt'), 'utf8'));
  const before = c.srv.overview().find((r) => r.id === s.id).question;
  const dir = path.join(c.home, '.local/share/corral/hooks');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${sessionId}.jsonl`), `${JSON.stringify({ at: 5, session_id: sessionId,
    ...askEvent([{ question: 'Pick a fruit', header: 'Fruit', options: [{ label: 'Apple', description: 'Red.' }, { label: 'Pear', description: 'Green.' }] }]) })}\n`);
  const after = c.srv.overview().find((r) => r.id === s.id).question;
  assert.equal(after.key, before.key);
  assert.equal(after.header, 'Fruit');
  assert.deepEqual(after.options.map((o) => o.detail), ['Red.', 'Green.', '', '']);
});
