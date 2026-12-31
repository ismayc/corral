// The Mac page's choices panel (public/app.js paintChoices): the Questions block that closes Claude's last
// reply, as buttons over the foot of the terminal.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, stop, session, status, flush } = require('../helpers/app');

test.afterEach(stop);

const TWO = { key: 'k2', questions: [
  { n: '1', text: 'Which way?', options: [{ key: 'a', text: 'Left', recommended: true }, { key: 'b', text: 'Right', recommended: false }] },
  { n: '2', text: 'Commit?', options: [{ key: 'a', text: 'Yes', recommended: true }, { key: 'b', text: 'No', recommended: false }] },
] };

async function one(claude) {
  const now = { sessions: [status('a', { claude })] };
  const p = await start({
    routes: {
      'GET /api/sessions': { sessions: [session('a')] },
      'GET /api/overview': () => now,
      'POST /api/sessions/a/choose': { typed: true, text: '1a 2b' },
    },
  });
  p.set = (fields) => { now.sessions[0] = { ...now.sessions[0], ...fields }; };
  p.poll = async () => { p.tick(3000); await flush(); };
  p.panel = () => p.$('.win .cpanel');
  await p.poll();
  return p;
}

test('an idle window with a Questions block gets the panel; Send types the picks, and the panel folds', async () => {
  const p = await one({ status: 'idle', choices: TWO });
  const panel = p.panel();
  assert.equal(panel.querySelector('.qhead b').textContent, 'Claude asks. Choose your answers:');
  assert.equal(panel.querySelector('.csend').textContent, 'Send 1a 2a');
  panel.querySelectorAll('.copt')[3].click();
  assert.equal(panel.querySelector('.csend').textContent, 'Send 1a 2b');
  // A poll with the same block keeps the panel and its pick.
  await p.poll();
  assert.equal(p.panel(), panel);
  const fold = panel.querySelector('.fold');
  fold.click();
  assert.ok(panel.classList.contains('folded'));
  assert.equal(fold.textContent, 'Show the choices');
  fold.click();
  assert.equal(fold.textContent, 'Show the terminal');
  panel.querySelector('.csend').click();
  await flush();
  assert.deepEqual(p.api.called('POST', '/api/sessions/a/choose').map((c) => c.body), [{ key: 'k2', picks: { 1: 'a', 2: 'b' } }]);
  assert.equal(p.toast(), 'Sent 1a 2b.');
  // Claude takes the answer and works; the look 600 ms later takes the panel away.
  p.set({ claude: { status: 'busy' } });
  assert.equal(p.tick(600), 1);
  await flush();
  assert.equal(p.panel(), null);
});

test('a window without choices, or without Claude, has no panel', async () => {
  const p = await one(null);
  assert.equal(p.panel(), null);
  p.set({ claude: { status: 'idle' } });
  await p.poll();
  assert.equal(p.panel(), null);
});
