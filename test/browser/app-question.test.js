// The Mac page's question panel (public/app.js questionPanel): a question the window's view cuts, drawn whole
// over the terminal. jasmin-etsy on December 6, 2026: 4 long answers did not fit a 91x25 view.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, stop, session, status, flush } = require('../helpers/app');

test.afterEach(stop);

const Q = {
  key: 'q1', cut: true, header: 'Keep signed in', text: 'Which ways to keep the Chrome signed in do you want?', multi: true,
  options: [
    { n: '1', label: 'Fix the cause (Recommended)', detail: 'Fix the launcher.', checked: false },
    { n: '2', label: 'Early sign-in check', detail: 'A job checks the sign-ins.', checked: true, preview: 'a  b\nc  d' },
    { n: '3', label: 'Saved passwords', checked: false },
    { n: '4', label: 'Type something.', free: true },
  ],
};
const SINGLE = {
  key: 'q2', cut: true, text: 'Pick one', options: [{ n: '1', label: 'Apple' }, { n: '2', label: 'Banana', detail: 'Yellow.' }, { n: '3', label: 'Type something.', free: true }],
};

async function one(question, extra = {}) {
  const now = { sessions: [status('a', { claude: { status: 'waiting', waitingFor: 'input needed' }, question, ...extra })] };
  const p = await start({
    routes: {
      'GET /api/sessions': { sessions: [session('a')] },
      'GET /api/overview': () => now,
      'POST /api/sessions/a/answer': { ok: true },
    },
  });
  p.set = (fields) => { now.sessions[0] = { ...now.sessions[0], ...fields }; };
  p.poll = async () => { p.tick(3000); await flush(); };
  p.panel = () => p.$('.win .qpanel');
  p.labels = () => [...p.panel().querySelectorAll('.answers > button')].map((b) => b.querySelector('.label')?.textContent ?? b.textContent);
  p.answered = () => p.api.called('POST', '/api/sessions/a/answer').map((c) => c.body);
  await p.poll();
  return p;
}

test('a question the view cuts is drawn whole over the terminal, with ticks, details, and previews', async () => {
  const p = await one(Q);
  const panel = p.panel();
  assert.ok(panel);
  assert.equal(panel.querySelector('.qhead b').textContent, 'Keep signed in');
  assert.equal(panel.querySelector('.qtext').textContent, Q.text);
  assert.deepEqual(p.labels(), ['☐ Fix the cause (Recommended)', '☑ Early sign-in check', '☐ Saved passwords']);
  assert.deepEqual([...panel.querySelectorAll('.detail')].map((d) => d.textContent), ['Fix the launcher.', 'A job checks the sign-ins.']);
  assert.equal(panel.querySelector('.preview').textContent, 'a  b\nc  d');
  assert.deepEqual([...panel.querySelectorAll('.qbuttons button')].map((b) => b.textContent), ['Next', 'Cancel']);
  assert.match(panel.querySelector('.hint').textContent, /type it there/);
  assert.equal(panel.querySelector('.mine'), null, 'a typed answer to a multi-select goes in the terminal');
  // A tick sends its number, and Next moves on, with no notice.
  panel.querySelectorAll('.answers > button')[0].click();
  await flush();
  assert.deepEqual(p.answered()[0], { question: true, choice: '1', key: 'q1' });
  p.set({ question: { ...Q, key: 'q1b' } });
  await p.poll();
  p.panel().querySelector('.qbuttons .allow').click();
  await flush();
  assert.deepEqual(p.answered()[1], { question: true, choice: 'next', key: 'q1b' });
  assert.equal(p.toast(), null);
});

test('a poll with the same question keeps the panel, a new tick redraws it, and a closed question removes it', async () => {
  const p = await one(Q);
  const first = p.panel();
  await p.poll();
  assert.equal(p.panel(), first, 'same question: same panel');
  p.set({ question: { ...Q, options: Q.options.map((o) => (o.n === '1' ? { ...o, checked: true } : o)) } });
  await p.poll();
  assert.notEqual(p.panel(), first);
  assert.equal(p.labels()[0], '☑ Fix the cause (Recommended)');
  p.set({ question: null, claude: { status: 'busy' } });
  await p.poll();
  assert.equal(p.panel(), null);
});

test('Show the terminal folds the panel, a tick keeps it folded, and the next question opens unfolded', async () => {
  const p = await one(Q);
  const fold = () => p.panel().querySelector('.fold');
  assert.equal(fold().textContent, 'Show the terminal');
  fold().click();
  assert.ok(p.panel().classList.contains('folded'));
  assert.equal(fold().textContent, 'Show the question');
  p.set({ question: { ...Q, options: Q.options.map((o) => (o.n === '3' ? { ...o, checked: true } : o)) } });
  await p.poll();
  assert.ok(p.panel().classList.contains('folded'));
  assert.equal(fold().textContent, 'Show the question');
  fold().click();
  assert.equal(p.panel().classList.contains('folded'), false);
  fold().click();
  p.set({ question: { ...SINGLE } });
  await p.poll();
  assert.equal(p.panel().classList.contains('folded'), false);
});

test('a single-answer question answers with a click or a typed answer, and Cancel sends Esc', async () => {
  const p = await one(SINGLE);
  const panel = p.panel();
  assert.equal(panel.querySelector('.qhead b').textContent, 'Claude is asking');
  assert.equal(panel.querySelector('.answers > button').className, 'allow');
  assert.deepEqual([...panel.querySelectorAll('.qbuttons button')].map((b) => b.textContent), ['Cancel']);
  assert.equal(panel.querySelector('.hint'), null);
  panel.querySelectorAll('.answers > button')[1].click();
  await flush();
  assert.deepEqual(p.answered()[0], { question: true, choice: '2', key: 'q2' });
  assert.equal(p.toast(), 'Answered: Banana');
  // The next question gets a fresh panel. Enter with nothing typed sends nothing; Enter or Send sends the words.
  const next = async (key) => { p.set({ question: { ...SINGLE, key } }); await p.poll(); return p.panel(); };
  let q = await next('q3');
  const input = q.querySelector('.mine input');
  input.dispatchEvent(new p.window.KeyboardEvent('keydown', { key: 'Enter' }));
  input.dispatchEvent(new p.window.KeyboardEvent('keydown', { key: 'a' }));
  assert.equal(p.answered().length, 1);
  input.value = ' Cherry ';
  input.dispatchEvent(new p.window.KeyboardEvent('keydown', { key: 'Enter' }));
  await flush();
  assert.deepEqual(p.answered()[1], { question: true, choice: '3', key: 'q3', text: ' Cherry ' });
  assert.equal(p.toast(), 'Answered: Cherry');
  q = await next('q4');
  q.querySelector('.mine input').value = 'Date';
  q.querySelector('.mine button').click();
  await flush();
  q = await next('q5');
  q.querySelector('.qbuttons .deny').click();
  await flush();
  assert.deepEqual(p.answered().map((a) => a.choice), ['2', '3', '3', 'deny']);
  assert.equal(p.toast(), 'Cancelled the question.');
});

test('an answer that fails says so', async () => {
  const p = await one(SINGLE);
  p.api.routes['POST /api/sessions/a/answer'] = p.api.reply(409, { error: 'The question changed. Look again.' });
  p.panel().querySelector('.answers > button').click();
  await flush();
  assert.equal(p.toast(), 'The question changed. Look again.');
  assert.ok([...p.panel().querySelectorAll('.answers button')].every((b) => !b.disabled), 'the answers work again');
  p.api.routes['POST /api/sessions/a/answer'] = p.api.reply(500, 'not json', 'text/plain');
  p.panel().querySelector('.answers > button').click();
  await flush();
  assert.equal(p.toast(), 'Could not reach Corral.');
  p.api.routes['POST /api/sessions/a/answer'] = new Error('offline');
  p.panel().querySelector('.answers > button').click();
  await flush();
  assert.equal(p.toast(), 'Could not reach Corral.');
});

test('a question that fits gets the panel too, and no panel shows while a permission prompt is open', async () => {
  const p = await one({ ...SINGLE, cut: false });
  assert.notEqual(p.panel(), null);
  p.set({ question: SINGLE, prompt: { key: 'k', text: 'Run ls?', options: [{ n: 1, label: 'Yes' }] } });
  await p.poll();
  assert.equal(p.panel(), null);
});

// A question Corral's hook holds (q.hook, December 8, 2026) takes words of your own on a multi-select question,
// and its head says which of the dialog's questions it is.
test('a held question shows its place in the dialog and takes a typed answer on a multi-select question', async () => {
  const p = await one({ ...Q, hook: true, step: [2, 3] });
  const panel = p.panel();
  assert.equal(panel.querySelector('.qhead b').textContent, 'Keep signed in (2 of 3)');
  assert.equal(panel.querySelector('.hint'), null);
  panel.querySelector('.mine input').value = 'Passkeys';
  panel.querySelector('.mine button').click();
  await flush();
  assert.deepEqual(p.answered(), [{ question: true, choice: '4', key: 'q1', text: 'Passkeys' }]);
});

test('a held question that is the only one, or a review step, has no place in its head', async () => {
  const p = await one({ ...SINGLE, hook: true, step: [1, 1] });
  assert.equal(p.panel().querySelector('.qhead b').textContent, 'Claude is asking');
  stop();
  const q = await one({ ...SINGLE, hook: true, review: true, step: [2, 2] });
  assert.equal(q.panel().querySelector('.qhead b').textContent, 'Claude is asking');
});

test('a held question of several has Skip and Back, and shows the answer it had', async () => {
  const p = await one({ ...SINGLE, hook: true, step: [2, 3], skip: true, back: true, was: 'Yes' });
  const panel = p.panel();
  assert.equal(panel.querySelector('.hint').textContent, 'Your answer was: Yes');
  const byText = (t) => [...panel.querySelectorAll('.qbuttons button')].find((x) => x.textContent === t);
  assert.deepEqual([...panel.querySelectorAll('.qbuttons button')].map((x) => x.textContent), ['Skip', 'Back', 'Cancel']);
  byText('Skip').click();
  await flush();
  assert.deepEqual(p.answered().map((x) => x.choice), ['skip']);
  stop();
  const q = await one({ ...SINGLE, hook: true, step: [2, 3], back: true });
  [...q.panel().querySelectorAll('.qbuttons button')].find((x) => x.textContent === 'Back').click();
  await flush();
  assert.deepEqual(q.answered().map((x) => x.choice), ['back']);
});

const pause = () => new Promise((r) => setTimeout(r, 40));
test('the panel opens when the server says a question opened, with one check for all windows', async () => {
  const p = await one(null);
  p.sockets[0].open();
  const before = p.api.called('GET', '/api/overview').length;
  p.set({ question: { ...SINGLE, hook: true } });
  p.sockets[0].message(new Uint8Array([1]));
  p.sockets[0].message(new Uint8Array([1]));
  await pause();
  await flush();
  assert.ok(p.panel(), 'no 3 second check ran');
  assert.equal(p.api.called('GET', '/api/overview').length, before + 1);
  assert.equal(p.terms[0].written?.length ?? 0, 0, 'the message is not terminal output');
});

test('an answer the hook takes is followed by a check at once, a cancelled one by the usual wait', async () => {
  const p = await one({ ...SINGLE, hook: true });
  p.api.routes['POST /api/sessions/a/answer'] = () => { p.set({ question: null, claude: { status: 'busy' } }); return { ok: true, submitted: true }; };
  p.panel().querySelector('.answers > button').click();
  await flush();
  await pause();
  await flush();
  assert.equal(p.panel(), null);
  p.set({ question: { ...SINGLE, key: 'q9', hook: true } });
  await p.poll();
  p.api.routes['POST /api/sessions/a/answer'] = () => { p.set({ question: null }); return { ok: true, cancel: true }; };
  p.panel().querySelector('.qbuttons .deny').click();
  await flush();
  await pause();
  assert.ok(p.panel(), 'Esc needs a moment to close the dialog');
});

test('a permission prompt the hook holds is checked at once after its answer', async () => {
  const prompt = { key: 'k', text: 'Run ls?', hook: true, options: [{ n: '1', label: 'Yes' }] };
  const p = await one(null, { prompt });
  p.api.routes['POST /api/sessions/a/answer'] = () => { p.set({ prompt: null }); return { ok: true, submitted: true }; };
  p.$('.win .ask .allow').click();
  await flush();
  await pause();
  await flush();
  assert.equal(p.$('.win .ask'), null);
  p.set({ prompt: { ...prompt, key: 'k2' } });
  await p.poll();
  p.api.routes['POST /api/sessions/a/answer'] = () => { p.set({ prompt: null }); return { ok: true, cancel: true }; };
  p.$('.win .ask .deny').click();
  await flush();
  await pause();
  assert.ok(p.$('.win .ask'));
  assert.equal(p.tick(600), 1);
  await flush();
});
