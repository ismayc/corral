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

test('register takes only AskUserQuestion events with a session and good questions', () => {
  const { s } = store();
  assert.equal(s.register(null), null);
  assert.equal(s.register({ tool_name: 'Bash', session_id: 'a', tool_input: { questions: [Q1] } }), null);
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
  assert.deepEqual(sleeps, [1000]);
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
