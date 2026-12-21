// Questions that Corral's hook holds (lib/hookask.js) in the server: the hook's two routes, the question the
// pages get, answers kept as data, and the log line of each answer.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setup } = require('../helpers/claude');
const { listen, PORT } = require('../helpers/server');
const { quiet } = require('../helpers/platform');

const Q = { question: 'Which fruit?', header: 'Fruit', options: [{ label: 'Apple' }, { label: 'Banana' }] };
const event = (sessionId, questions = [Q]) => ({ tool_name: 'AskUserQuestion', session_id: sessionId, tool_input: { questions } });

function asking() {
  const c = setup();
  const s = c.open('asker');
  const sessionId = c.claude(s, { status: 'waiting', waitingFor: 'input needed', statusUpdatedAt: 77 });
  c.screen(s, 'a screen Corral cannot read');
  return { c, s, sessionId, target: `wt-${s.id}` };
}

test('claudeStatusOf reads a conversation\'s status from the session files', () => {
  const c = setup();
  assert.equal(c.srv.claudeStatusOf('nobody'), null); // no sessions folder yet
  const s = c.open('a');
  const waiting = c.claude(s, { status: 'waiting', waitingFor: 'input needed' });
  assert.deepEqual(c.srv.claudeStatusOf(waiting), { status: 'waiting', waitingFor: 'input needed' });
  const t = c.open('b');
  const idle = c.claude(t, { status: 'idle', waitingFor: 'input needed' });
  assert.deepEqual(c.srv.claudeStatusOf(idle), { status: 'idle', waitingFor: null });
  fs.writeFileSync(path.join(c.home, '.claude', 'sessions', '999999.json'), JSON.stringify({ sessionId: 'bare' }));
  assert.deepEqual(c.srv.claudeStatusOf('bare'), { status: null, waitingFor: null });
  const v = c.open('d');
  const noWait = c.claude(v, { status: 'waiting' });
  assert.deepEqual(c.srv.claudeStatusOf(noWait), { status: 'waiting', waitingFor: null });
  assert.equal(c.srv.claudeStatusOf('nobody'), null);
});

test('the hook registers a question and asks for its answers, from this Mac only', async (t) => {
  const { c, sessionId } = asking();
  const http = await listen(c.srv);
  t.after(() => http.close());
  const bad = await http.request('POST', '/api/hook/ask', { body: { tool_name: 'Bash' } });
  assert.deepEqual([bad.status, bad.json], [400, { error: 'not a question' }]);
  const reg = await http.request('POST', '/api/hook/ask', { body: event(sessionId) });
  assert.equal(reg.status, 200);
  const poll = await http.request('GET', `/api/hook/ask/${reg.json.id}`);
  assert.deepEqual([poll.status, poll.json], [200, { wait: true }]);
  const gone = await http.request('GET', '/api/hook/ask/0123456789abcdef');
  assert.deepEqual([gone.status, gone.json], [404, { error: 'no such question' }]);
  c.srv.state.tailnet = { host: 'mac.tail1234.ts.net:8443', origin: 'https://mac.tail1234.ts.net:8443', logins: new Set(['me@example.com']) };
  const remote = { host: 'mac.tail1234.ts.net:8443', origin: 'https://mac.tail1234.ts.net:8443', 'tailscale-user-login': 'me@example.com' };
  assert.equal((await http.request('POST', '/api/hook/ask', { body: event(sessionId), headers: remote })).status, 403);
  assert.equal((await http.request('GET', `/api/hook/ask/${reg.json.id}`, { headers: remote })).status, 403);
});

test('a held question reaches the pages as data even when the screen cannot be read, and answers go to the hook', () => {
  const { c, s, sessionId, target } = asking();
  assert.equal(c.srv.overview().find((r) => r.id === s.id).question, null); // the screen alone: nothing
  const id = c.srv.hookAsks.register(event(sessionId));
  const q = c.srv.overview().find((r) => r.id === s.id).question;
  assert.equal(q.hook, true);
  assert.equal(q.text, 'Which fruit?');
  assert.equal(q.cut, false);
  assert.deepEqual(q.options.map((o) => o.label), ['Apple', 'Banana', 'Type something else']);
  assert.equal(c.srv.windowQuestion(s, c.srv.windowClaude(s)).key, q.key);
  assert.deepEqual(c.srv.answerQuestion(s, '2', q.key), { status: 200, ok: true, submitted: true });
  assert.deepEqual(c.srv.hookAsks.poll(id).answers, { 'Which fruit?': 'Banana' });
  assert.deepEqual(c.tmux.keys, []); // no keys for an answer the hook gives
  assert.equal(c.srv.windowQuestion(s, c.srv.windowClaude(s)), null); // the screen again, which shows nothing
  // Cancel presses Esc in the window, which closes the dialog in Claude Code too.
  const id2 = c.srv.hookAsks.register(event(sessionId));
  const k = c.srv.overview().find((r) => r.id === s.id).question.key;
  assert.deepEqual(c.srv.answerQuestion(s, 'deny', k), { status: 200, ok: true, cancel: true });
  assert.deepEqual(c.tmux.keys, [{ target, keys: ['Escape'] }]);
  assert.deepEqual(c.srv.hookAsks.poll(id2), { closed: true });
});

// On December 21, 2026 the words of an answered question came back: the dialog stays on the screen until the
// hook has printed the answer, and Corral read it there as a question of its own.
test('an answered question does not come back off the screen while its dialog closes', () => {
  const { c, s, sessionId } = asking();
  c.screen(s, fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'question-339-single.txt'), 'utf8'));
  const row = () => c.srv.overview().find((r) => r.id === s.id);
  c.srv.hookAsks.register(event(sessionId));
  assert.equal(row().question.hook, true);
  c.srv.answerQuestion(s, '1', row().question.key);
  assert.equal(row().question, null);
  assert.deepEqual([row().claude.status, row().claude.waitingFor], ['busy', null]);
  // A dialog that opened after the answer is another one, and shows.
  c.claude(s, { status: 'waiting', waitingFor: 'input needed', statusUpdatedAt: Date.now() + 1000, sessionId });
  assert.equal(row().question.hook, undefined);
  assert.equal(row().claude.status, 'waiting');
});

test('each answer is logged with where it came from, its choice, and the result', async (t) => {
  const out = quiet(t);
  const { c, s, sessionId } = asking();
  const http = await listen(c.srv);
  t.after(() => http.close());
  c.srv.hookAsks.register(event(sessionId));
  const key = c.srv.overview().find((r) => r.id === s.id).question.key;
  const wrong = await http.request('POST', `/api/sessions/${s.id}/answer`, { body: { question: true, choice: '1', key: 'nope' } });
  assert.equal(wrong.status, 409);
  const ok = await http.request('POST', `/api/sessions/${s.id}/answer`, { body: { question: true, choice: '1', key } });
  assert.equal(ok.status, 200);
  c.srv.state.tailnet = { host: 'mac.tail1234.ts.net:8443', origin: 'https://mac.tail1234.ts.net:8443', logins: new Set(['me@example.com']) };
  const remote = { host: 'mac.tail1234.ts.net:8443', origin: 'https://mac.tail1234.ts.net:8443', 'tailscale-user-login': 'me@example.com' };
  await http.request('POST', `/api/sessions/${s.id}/answer`, { body: { choice: '1' }, headers: remote });
  const lines = out.logs.filter((l) => l.startsWith('answer '));
  assert.deepEqual(lines, [
    'answer asker: question 1 from this Mac: 409 Claude is asking something else now. Look again before answering.',
    'answer asker: question 1 from this Mac: 200 (sent by the hook)',
    'answer asker: prompt 1 from another device: 409 no permission prompt is open in this window',
  ]);
});

test('GET /prompt gives a held question too', async (t) => {
  const { c, s, sessionId } = asking();
  const http = await listen(c.srv);
  t.after(() => http.close());
  c.srv.hookAsks.register(event(sessionId));
  const r = await http.request('GET', `/api/sessions/${s.id}/prompt`);
  assert.equal(r.json.question.hook, true);
  assert.equal(r.json.question.text, 'Which fruit?');
  c.screen(s, fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'question-339-single.txt'), 'utf8'));
  c.srv.answerQuestion(s, '1', r.json.question.key);
  assert.equal((await http.request('GET', `/api/sessions/${s.id}/prompt`)).json.question, null); // answered: not read off the screen
});

test('the hook script waits for the pages\' answer and prints it for Claude Code', async (t) => {
  const { c, s, sessionId } = asking();
  const http = await listen(c.srv);
  t.after(() => http.close());
  const cp = require('child_process');
  const script = path.join(__dirname, '..', '..', 'scripts', 'corral-hook.js');
  const child = cp.spawn(process.execPath, [script, '--ask', String(http.port)], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, CORRAL_HOOK_NAMED_PORT: String(PORT) } });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stdin.end(JSON.stringify(event(sessionId)));
  let q = null;
  for (let i = 0; i < 200 && !q; i++) {
    await new Promise((r) => setTimeout(r, 20));
    q = c.srv.overview().find((r) => r.id === s.id).question;
  }
  assert.ok(q, 'the hook registered the question');
  c.srv.answerQuestion(s, '1', q.key);
  const code = await new Promise((r) => child.on('exit', r));
  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(out), { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow', updatedInput: { questions: [Q], answers: { 'Which fruit?': 'Apple' } } } } });
  assert.ok(fs.existsSync(script));
});

test('a held permission prompt reaches the pages as data, Yes goes to the hook, and Deny is Esc', async (t) => {
  const c = setup();
  const s = c.open('permit');
  const sessionId = c.claude(s, { status: 'waiting', waitingFor: 'permission prompt', statusUpdatedAt: 88 });
  c.screen(s, 'a screen Corral cannot read');
  const target = `wt-${s.id}`;
  assert.equal(c.srv.overview().find((r) => r.id === s.id).prompt, null); // the screen alone: nothing
  const bash = { tool_name: 'Bash', session_id: sessionId, tool_input: { command: 'ls' }, permission_suggestions: [{ type: 'setMode', mode: 'auto', destination: 'session' }] };
  const id = c.srv.hookAsks.register(bash);
  const p = c.srv.overview().find((r) => r.id === s.id).prompt;
  assert.equal(p.hook, true);
  assert.equal(p.text, 'Bash command\n\nls');
  assert.deepEqual(p.options.map((o) => o.label), ['Yes', 'Yes, and switch to auto mode for this session']);
  const http = await listen(c.srv);
  t.after(() => http.close());
  assert.equal((await http.request('GET', `/api/sessions/${s.id}/prompt`)).json.prompt.key, p.key);
  assert.equal(c.srv.windowPrompt(s, c.srv.windowClaude(s)).key, p.key);
  assert.deepEqual(c.srv.answerPrompt(s, '2', p.key), { status: 200, ok: true, submitted: true });
  assert.deepEqual(c.srv.hookAsks.poll(id), { decision: { behavior: 'allow', updatedPermissions: [bash.permission_suggestions[0]] } });
  assert.deepEqual(c.tmux.keys, []);
  const id2 = c.srv.hookAsks.register({ ...bash, permission_suggestions: undefined });
  const k = c.srv.overview().find((r) => r.id === s.id).prompt.key;
  assert.deepEqual(c.srv.answerPrompt(s, 'deny', k), { status: 200, ok: true, cancel: true });
  assert.deepEqual(c.tmux.keys, [{ target, keys: ['Escape'] }]);
  assert.deepEqual(c.srv.hookAsks.poll(id2), { closed: true });
  // A held question in the same window does not show as a permission prompt.
  c.srv.hookAsks.register(event(sessionId));
  assert.equal(c.srv.overview().find((r) => r.id === s.id).prompt, null);
});
