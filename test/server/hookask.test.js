// Questions held by Corral's hook (lib/hookask.js): the store the server keeps, and the hook's waiting loop.
const test = require('node:test');
const assert = require('node:assert/strict');
const lib = require('../../lib/hookask');

const Q1 = { question: 'Which fruit?', header: 'Fruit', options: [{ label: 'Apple', description: 'Red' }, { label: 'Banana' }], multiSelect: false };
const Q2 = { question: 'Which drinks?', options: [{ label: 'Tea', preview: 'cup\n  hot' }, { label: 'Coffee', preview: '  ' }, { label: 'Water' }], multiSelect: true };
const ev = (questions, sid = 'sess-1') => ({ tool_name: 'AskUserQuestion', session_id: sid, tool_input: { questions } });

function store({ status = { status: 'waiting', waitingFor: 'input needed' } } = {}) {
  let t = 1000;
  const st = { value: status };
  const s = lib.createAskStore({ statusOf: () => st.value, now: () => t });
  return { s, st, tick: (ms) => { t += ms; } };
}

test('cleanQuestions keeps only well formed dialogs', () => {
  assert.equal(lib.cleanQuestions(null), null);
  assert.equal(lib.cleanQuestions({ questions: [] }), null);
  assert.equal(lib.cleanQuestions({ questions: [{ question: ' ', options: [{ label: 'a' }] }] }), null);
  assert.equal(lib.cleanQuestions({ questions: [{ question: 'q', options: [] }] }), null);
  assert.equal(lib.cleanQuestions({ questions: [{ question: 'q', options: [{ label: 1 }] }] }), null);
  assert.equal(lib.cleanQuestions({ questions: [null] }), null);
  assert.equal(lib.cleanQuestions({ questions: 'x' }), null);
  assert.deepEqual(lib.cleanQuestions({ questions: [Q1] }), [Q1]);
});

test('register takes events with a tool and a session, and questions only when well formed', () => {
  const { s } = store();
  assert.equal(s.register(null), null);
  assert.equal(s.register({ tool_name: '', session_id: 'a', tool_input: {} }), null);
  assert.equal(s.register({ tool_name: 'AskUserQuestion', session_id: '', tool_input: { questions: [Q1] } }), null);
  assert.equal(s.register({ tool_name: 'AskUserQuestion', session_id: 'a', tool_input: {} }), null);
  assert.match(s.register(ev([Q1])), /^[0-9a-f]{16}$/);
  assert.equal(s.size(), 1);
});

test('a single question is answered by its label and submitted at once', () => {
  const { s } = store();
  const id = s.register(ev([Q1]));
  const a = s.pending('sess-1');
  const v = s.view(a);
  assert.equal(v.text, 'Which fruit?');
  assert.equal(v.header, 'Fruit');
  assert.deepEqual(v.step, [1, 1]);
  assert.equal(v.hook, true);
  assert.deepEqual(v.options.map((o) => o.label), ['Apple', 'Banana', lib.FREE]);
  assert.equal(v.options[0].detail, 'Red');
  assert.equal(v.options[1].detail, '');
  assert.equal(v.options[2].free, true);
  assert.deepEqual(s.poll(id), { wait: true });
  assert.equal(s.answer(a, '1', 'wrong').status, 409);
  assert.equal(s.answer(a, '9', v.key).status, 400);
  assert.deepEqual(s.answer(a, '2', v.key), { status: 200, ok: true, submitted: true });
  const p = s.poll(id);
  assert.deepEqual(p.answers, { 'Which fruit?': 'Banana' });
  assert.deepEqual(p.input, { questions: [Q1], answers: { 'Which fruit?': 'Banana' } });
  assert.equal(s.pending('sess-1'), null);
  assert.equal(s.poll('nope'), null);
});

test('words of your own answer a question, and an empty one is refused', () => {
  const { s } = store();
  const id = s.register(ev([Q1]));
  const a = s.pending('sess-1');
  const key = s.view(a).key;
  assert.equal(s.answer(a, '3', key, '   ').error, 'type your answer first');
  assert.equal(s.answer(a, '3', key).error, 'type your answer first');
  assert.equal(s.answer(a, '3', key, '  Mango,\n ripe ').submitted, true);
  assert.deepEqual(s.poll(id).answers, { 'Which fruit?': 'Mango, ripe' });
});

test('several questions go one at a time, ticks and words join, then a review step submits', () => {
  const { s } = store();
  const id = s.register(ev([Q1, Q2]));
  const a = s.pending('sess-1');
  assert.deepEqual(s.answer(a, '1', s.view(a).key), { status: 200, ok: true });
  let v = s.view(a);
  assert.equal(v.multi, true);
  assert.deepEqual(v.step, [2, 2]);
  assert.equal(v.header, undefined);
  assert.equal(v.options[0].preview, 'cup\n  hot');
  assert.equal('preview' in v.options[1], false);
  assert.equal(s.answer(a, 'next', v.key).error, 'tick at least one answer');
  s.answer(a, '3', v.key);
  s.answer(a, '1', v.key);
  s.answer(a, '2', v.key);
  s.answer(a, '2', v.key); // untick
  v = s.view(a);
  assert.deepEqual(v.options.map((o) => o.checked), [true, false, true, undefined]);
  assert.deepEqual(s.answer(a, 'next', v.key), { status: 200, ok: true });
  v = s.view(a);
  assert.equal(v.review, true);
  assert.equal(v.text, 'Fruit: Apple\nWhich drinks?: Tea, Water');
  assert.equal(s.answer(a, '3', v.key).status, 400);
  assert.equal(s.answer(a, '1', v.key).submitted, true);
  assert.deepEqual(s.poll(id).answers, { 'Which fruit?': 'Apple', 'Which drinks?': 'Tea, Water' });
});

test('words of your own on a multi-select question join the ticked answers', () => {
  const { s } = store();
  const id = s.register(ev([Q2]));
  const a = s.pending('sess-1');
  const v = s.view(a);
  s.answer(a, '3', v.key);
  s.answer(a, '2', v.key);
  assert.equal(s.answer(a, '4', v.key, 'Milk').submitted, true);
  assert.deepEqual(s.poll(id).answers, { 'Which drinks?': 'Coffee, Water, Milk' });
  const id2 = s.register(ev([Q2], 'sess-2'));
  const b = s.pending('sess-2');
  assert.equal(s.answer(b, '4', s.view(b).key, 'Juice').submitted, true);
  assert.deepEqual(s.poll(id2).answers, { 'Which drinks?': 'Juice' });
});

test('Cancel and the review step Cancel close the question and ask for Esc', () => {
  const { s } = store();
  const id = s.register(ev([Q1]));
  const a = s.pending('sess-1');
  assert.deepEqual(s.answer(a, 'deny', s.view(a).key), { status: 200, ok: true, cancel: true });
  assert.deepEqual(s.poll(id), { closed: true });
  s.register(ev([Q1, Q2], 'sess-3'));
  const b = s.pending('sess-3');
  s.answer(b, '1', s.view(b).key);
  s.answer(b, '4', s.view(b).key, 'x');
  assert.equal(s.answer(b, '2', s.view(b).key).cancel, true);
  assert.equal(s.pending('sess-3'), null);
});

test('a question closes when Claude stops saying input needed, or never says it', () => {
  const { s, st, tick } = store();
  const id = s.register(ev([Q1]));
  assert.deepEqual(s.poll(id), { wait: true }); // seen open
  st.value = { status: 'busy', waitingFor: null };
  tick(lib.CLOSE_GRACE - 1);
  assert.deepEqual(s.poll(id), { wait: true });
  tick(2);
  assert.deepEqual(s.poll(id), { closed: true });
  st.value = null;
  const id2 = s.register(ev([Q1], 'sess-4'));
  tick(lib.OPEN_WAIT);
  assert.deepEqual(s.poll(id2), { wait: true });
  tick(1);
  assert.deepEqual(s.poll(id2), { closed: true });
  assert.equal(s.pending('sess-4'), null);
});

test('pending gives null for a question that closed since, and a newer question replaces an older one', () => {
  const { s, st, tick } = store();
  const old = s.register(ev([Q1]));
  const id = s.register(ev([Q2]));
  assert.deepEqual(s.poll(old), { closed: true });
  assert.equal(s.pending('sess-1').questions[0], Q2);
  assert.equal(s.pending('other'), null);
  st.value = { status: 'idle' };
  tick(lib.OPEN_WAIT + 1);
  assert.equal(s.pending('sess-1'), null);
  assert.deepEqual(s.poll(id), { closed: true });
});

test('an answer waits for its hook even when another window asks first', () => {
  const { s, tick } = store();
  tick(lib.KEEP * 2); // a real clock is far past KEEP
  const id = s.register(ev([Q1]));
  s.answer(s.pending('sess-1'), '1', s.view(s.pending('sess-1')).key);
  s.register(ev([Q1], 'sess-2'));
  assert.deepEqual(s.poll(id).answers, { 'Which fruit?': 'Apple' });
});

test('answered says a dialog the pages answered is settled, for SETTLE, unless its status is newer or it is another kind', () => {
  const { s, tick } = store();
  const c = { sessionId: 'sess-1', waitingFor: 'input needed', since: 900 };
  assert.equal(s.answered(c), false);
  s.register(ev([Q1]));
  assert.equal(s.answered(c), false);
  s.answer(s.pending('sess-1'), '1', s.view(s.pending('sess-1')).key); // at 1000
  assert.equal(s.answered(c), true);
  assert.equal(s.answered({ ...c, since: null }), true);
  assert.equal(s.answered({ ...c, since: 1000 }), true);
  assert.equal(s.answered({ ...c, since: 1001 }), false);
  assert.equal(s.answered({ ...c, waitingFor: 'permission prompt' }), false);
  assert.equal(s.answered({ ...c, sessionId: 'sess-2' }), false);
  tick(lib.SETTLE - 1);
  assert.equal(s.answered(c), true);
  tick(1);
  assert.equal(s.answered(c), false); // the hook never got it: the dialog shows again
  s.register(ev([Q1]));
  assert.equal(s.answered(c), false);
});

test('old questions are forgotten after KEEP, and the store holds at most MAX_ASKS', () => {
  const { s, tick } = store();
  const id = s.register(ev([Q1]));
  s.answer(s.pending('sess-1'), '1', s.view(s.pending('sess-1')).key);
  tick(lib.KEEP + 1);
  s.register(ev([Q1], 'sess-new'));
  assert.equal(s.poll(id), null);
  for (let i = 0; i < lib.MAX_ASKS + 5; i++) s.register(ev([Q1], `s${i}`));
  assert.equal(s.size(), lib.MAX_ASKS);
});

test('waitForAnswer registers, waits, and prints the decision with the answers', async () => {
  const calls = [];
  const replies = [{ status: 200, body: { id: 'abc' } }, { status: 200, body: { wait: true } }, { status: 200, body: { answers: {}, input: { questions: [Q1], answers: { 'Which fruit?': 'Apple' } } } }];
  const call = async (m, p, b) => { calls.push([m, p, b]); return replies.shift(); };
  const sleeps = [];
  const out = await lib.waitForAnswer(ev([Q1]), { call, sleep: async (ms) => sleeps.push(ms) });
  assert.deepEqual(JSON.parse(out), { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow', updatedInput: { questions: [Q1], answers: { 'Which fruit?': 'Apple' } } } } });
  assert.deepEqual(calls.map((c) => `${c[0]} ${c[1]}`), ['POST /api/hook/ask', 'GET /api/hook/ask/abc', 'GET /api/hook/ask/abc']);
  assert.deepEqual(sleeps, [250]);
});

test('waitForAnswer keeps asking a server it cannot reach, registers again after a restart, and stops when closed', async () => {
  const seen = [];
  const replies = [new Error('refused'), { status: 200, body: { id: 'a1' } }, { status: 404, body: null }, { status: 200, body: { id: 'a2' } }, { status: 200, body: { closed: true } }];
  const call = async (m, p) => { seen.push(`${m} ${p}`); const r = replies.shift(); if (r instanceof Error) throw r; return r; };
  assert.equal(await lib.waitForAnswer({}, { call, sleep: async () => {}, every: 5 }), '');
  assert.deepEqual(seen, ['POST /api/hook/ask', 'POST /api/hook/ask', 'GET /api/hook/ask/a1', 'POST /api/hook/ask', 'GET /api/hook/ask/a2']);
});

test('waitForAnswer stops on a refused question and when Claude Code is gone', async () => {
  assert.equal(await lib.waitForAnswer({}, { call: async () => ({ status: 400, body: { error: 'x' } }), sleep: async () => {} }), '');
  assert.equal(await lib.waitForAnswer({}, { call: async () => ({ status: 200, body: {} }), sleep: async () => {} }), '');
  let n = 0;
  assert.equal(await lib.waitForAnswer({}, { call: async () => ({ status: 200, body: { id: 'z', wait: true } }), sleep: async () => {}, alive: () => n++ < 2 }), '');
});

// Permission prompts and plans (held from December 8, 2026).
const perm = (tool, input, extra = {}, sid = 'sess-p') => ({ tool_name: tool, session_id: sid, tool_input: input, ...extra });
function pstore() {
  return store({ status: { status: 'waiting', waitingFor: 'permission prompt' } });
}

test('a permission prompt shows the tool and what it runs, with Yes and one answer per suggestion it can name', () => {
  const { s } = pstore();
  const sugg = [
    { type: 'addRules', behavior: 'allow', rules: [{ toolName: 'Bash', ruleContent: 'npm test' }, { toolName: 'Read' }], destination: 'localSettings' },
    { type: 'addDirectories', directories: ['/a', '/b'], destination: 'session' },
    { type: 'setMode', mode: 'acceptEdits', destination: 'session' },
    { type: 'setMode', mode: 'odd', destination: 'session' },
    { type: 'addRules', behavior: 'deny', rules: [{ toolName: 'Bash' }] },
    { type: 'addRules', behavior: 'allow', rules: [] },
    { type: 'addDirectories', directories: [] },
    { type: 'removeRules' },
    null,
  ];
  const id = s.register(perm('Bash', { command: 'npm test', description: 'Run the tests' }, { permission_suggestions: sugg }));
  assert.equal(s.pending('sess-p'), null); // not a question
  const a = s.pending('sess-p', 'permission');
  const v = s.view(a);
  assert.equal(v.text, 'Bash command\nRun the tests\n\nnpm test');
  assert.equal(v.tool, 'Bash');
  assert.equal(v.hook, true);
  assert.equal('plan' in v, false);
  assert.deepEqual(v.options.map((o) => [o.n, o.label]), [
    ['1', 'Yes'],
    ['2', "Yes, and don't ask again for Bash(npm test), Read"],
    ['3', 'Yes, and allow access to /a, /b for this session'],
    ['4', 'Yes, and switch to accept edits mode for this session'],
  ]);
  assert.deepEqual(s.poll(id), { wait: true });
  assert.equal(s.answer(a, '1', 'old').status, 409);
  assert.equal(s.answer(a, '9', v.key).status, 400);
  assert.equal(s.answer(a, 'next', v.key).status, 400);
  assert.deepEqual(s.answer(a, '3', v.key), { status: 200, ok: true, submitted: true });
  assert.deepEqual(s.poll(id), { decision: { behavior: 'allow', updatedPermissions: [sugg[1]] } });
  assert.equal(s.pending('sess-p', 'permission'), null);
});

test('a permission prompt without suggestions has Yes only, and Deny closes it and asks for Esc', () => {
  const { s } = pstore();
  const id = s.register(perm('Bash', { command: 'ls' }));
  const a = s.pending('sess-p', 'permission');
  const v = s.view(a);
  assert.equal(v.text, 'Bash command\n\nls');
  assert.deepEqual(v.options, [{ n: '1', label: 'Yes' }]);
  assert.deepEqual(s.answer(a, 'deny', v.key), { status: 200, ok: true, cancel: true });
  assert.deepEqual(s.poll(id), { closed: true });
});

test('each tool gets words of its own, long values cut', () => {
  const { s } = pstore();
  const text = (tool, input) => { s.register(perm(tool, input)); return s.view(s.pending('sess-p', 'permission')).text; };
  assert.equal(text('Write', { file_path: '/f.txt', content: 'hi' }), 'Write /f.txt\n\nhi');
  assert.equal(text('Edit', { file_path: '/f.txt', old_string: 'a', new_string: 'b' }), 'Edit /f.txt\n\n- a\n+ b');
  assert.equal(text('WebFetch', { url: 'https://x.org' }), 'Fetch https://x.org');
  assert.equal(text('WebSearch', { query: 'tea' }), 'Search the web for tea');
  assert.equal(text('mcp__x__y', { a: 1 }), 'mcp__x__y\n{\n  "a": 1\n}');
  assert.equal(text('Odd', null), 'Odd\n{}');
  assert.equal(text('Write', { file_path: '/f', content: 'x'.repeat(2000) }).length, 'Write /f\n\n'.length + 1501);
});

test('a plan offers auto mode or manual edits, with the plan, and approving echoes it as updatedInput', () => {
  const { s } = pstore();
  const input = { plan: '# Plan\n1. Do it', planFilePath: '/p.md' };
  const id = s.register(perm('ExitPlanMode', input));
  const a = s.pending('sess-p', 'permission');
  const v = s.view(a);
  assert.equal(v.text, 'Claude has a plan. Would you like to proceed?');
  assert.equal(v.plan, '# Plan\n1. Do it');
  assert.deepEqual(v.options.map((o) => o.label), ['Yes, and use auto mode', 'Yes, manually approve edits']);
  s.answer(a, '2', v.key);
  assert.deepEqual(s.poll(id), { decision: { behavior: 'allow', updatedInput: input, updatedPermissions: [{ type: 'setMode', mode: 'default', destination: 'session' }] } });
  s.register(perm('ExitPlanMode', null, {}, 'sess-q'));
  const b = s.pending('sess-q', 'permission');
  assert.equal(s.view(b).plan, '');
  s.answer(b, '1', s.view(b).key);
});

test('a permission prompt counts as open only while Claude says permission prompt', () => {
  const { s, tick } = store(); // the status says input needed
  const id = s.register(perm('Bash', { command: 'ls' }));
  tick(lib.OPEN_WAIT + 1);
  assert.deepEqual(s.poll(id), { closed: true });
});

test('Skip leaves a question unanswered, Back returns to one and shows its answer, and the review lists both', () => {
  const Q3 = { question: 'Which day?', options: [{ label: 'Mon' }, { label: 'Tue' }] };
  const { s } = store();
  const id = s.register(ev([Q1, Q2, Q3]));
  const a = s.pending('sess-1');
  let v = s.view(a);
  assert.equal(v.back, false);
  assert.equal(v.skip, true);
  assert.equal('was' in v, false);
  assert.equal(s.answer(a, 'back', v.key).status, 400); // no step before the first
  s.answer(a, '2', v.key); // Banana
  v = s.view(a);
  assert.equal(v.back, true);
  assert.deepEqual(s.answer(a, 'back', v.key), { status: 200, ok: true });
  v = s.view(a);
  assert.deepEqual(v.step, [1, 3]);
  assert.equal(v.was, 'Banana');
  s.answer(a, '1', v.key); // Apple now
  v = s.view(a);
  s.answer(a, '1', v.key); // tick Tea
  assert.deepEqual(s.answer(a, 'skip', v.key), { status: 200, ok: true });
  v = s.view(a);
  assert.deepEqual(v.step, [3, 3]);
  s.answer(a, '2', v.key); // Tue
  v = s.view(a);
  assert.equal(v.review, true);
  assert.equal(v.back, true);
  assert.equal(v.text, 'Fruit: Apple\nWhich drinks?: (skipped)\nWhich day?: Tue');
  assert.equal(s.answer(a, 'skip', v.key).status, 400); // no Skip on the review step
  s.answer(a, 'back', v.key);
  v = s.view(a);
  assert.equal(v.was, 'Tue');
  s.answer(a, '1', v.key); // Mon
  assert.equal(s.answer(a, '1', s.view(a).key).submitted, true);
  assert.deepEqual(s.poll(id).answers, { 'Which fruit?': 'Apple', 'Which day?': 'Mon' });
  // One question has no Skip.
  s.register(ev([Q1], 'sess-one'));
  const b = s.pending('sess-one');
  assert.equal(s.view(b).skip, false);
  assert.equal(s.answer(b, 'skip', s.view(b).key).status, 400);
});

test('waitForAnswer prints a permission decision as it is', async () => {
  const replies = [{ status: 200, body: { id: 'p1' } }, { status: 200, body: { decision: { behavior: 'allow' } } }];
  const out = await lib.waitForAnswer(perm('Bash', { command: 'ls' }), { call: async () => replies.shift(), sleep: async () => {} });
  assert.deepEqual(JSON.parse(out), { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
});
