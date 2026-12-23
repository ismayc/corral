// Background subagents: read from the list Claude Code draws under its status lines, and stopped by selecting
// a row and pressing x (server.js screenAgents and stopAgent), as seen on Claude Code 2.1.337.
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup } = require('../helpers/claude');
const { listen } = require('../helpers/server');

async function withServer(opts, fn) {
  const c = setup(opts);
  const h = await listen(c.srv);
  try { await fn(c, h.request); } finally { await h.close(); }
}

const R = '─'.repeat(60);
const A = 'general-purpose · corral · haiku · 5% · Task A';
const B = 'Explore · corral · sonnet · 12% · Task B';

// A window whose screen follows the keys sent to it, as Claude Code's footer list does: ↓ from the input box
// selects the next row (main first), Esc goes back, and x stops the selected agent if it runs.
function sim(c, s, { rows = ['main', A, B], draft = '', selects = true } = {}) {
  const t = c.tmux.sessions.get(`wt-${s.id}`);
  const stopped = new Set();
  const sent = () => c.tmux.keys.filter((k) => k.target === `wt-${s.id}`).map((k) => k.keys[0]);
  Object.defineProperty(t, 'screen', { configurable: true, get() {
    let pos = -1;
    for (const k of sent()) {
      if (k === 'Down' && selects) pos = Math.min(pos + 1, rows.length - 1);
      else if (k === 'Escape') pos = -1;
      else if (k === 'x' && pos > 0) stopped.add(rows[pos]);
    }
    const hint = pos < 0 ? '  ⏵⏵ auto mode on · ← 2 agents · ↓ to manage' : `  enter to view · x to ${stopped.has(rows[pos]) || pos === 0 ? 'clear' : 'stop'}`;
    return ['⏺ Done.', R, `❯ ${draft}`, R, '  📁 corral · Opus 5.5', hint, ...rows.map((r, i) => `${i === pos ? '❯ ' : '  '}${i === 0 ? '⏺' : '◯'} ${r}`)].join('\n');
  } });
  return { sent, stopped: () => { void t.screen; return [...stopped]; } };
}

test('the agent rows are read from under the last rule, the selected one too', () => {
  const c = setup();
  const lines = [R, '❯ ', R, '  status', '  ⏺ main', `❯ ◯ ${A}`, '  ● other'];
  assert.deepEqual(c.srv.screenAgents(lines), [{ text: 'main', selected: false }, { text: A, selected: true }, { text: 'other', selected: false }]);
  assert.deepEqual(c.srv.screenAgents(['  ⏺ main']), []);
  assert.deepEqual(c.srv.screenStatus(lines), ['  status']); // the rows stay out of the status lines
});

test('stopping an agent selects its row, presses x, and goes back to the input box', async () => {
  const c = setup();
  const s = c.open('w');
  c.claude(s, { status: 'idle' });
  const { sent, stopped } = sim(c, s);
  assert.deepEqual(await c.srv.stopAgent(s, B, { pause: 0 }), { status: 200, ok: true, stopped: true });
  assert.deepEqual(sent(), ['Down', 'Down', 'Down', 'x', 'Escape']);
  assert.deepEqual(stopped(), [B]);
  // Stopped already: selected, and left as it is.
  assert.deepEqual(await c.srv.stopAgent(s, B, { pause: 0 }), { status: 200, ok: true, stopped: false });
  assert.deepEqual(sent().slice(5), ['Down', 'Down', 'Down', 'Escape']);
});

test('a row that never gets selected is given up after 12 keys, with Esc', async () => {
  const c = setup();
  const s = c.open('w');
  c.claude(s, { status: 'idle' });
  const { sent } = sim(c, s, { selects: false });
  assert.deepEqual(await c.srv.stopAgent(s, A, { pause: 0 }), { status: 409, error: 'could not select that agent' });
  assert.deepEqual(sent(), [...Array(12).fill('Down'), 'Escape']);
});

test('nothing is pressed with a draft typed, a prompt open, no Claude, no tmux, or no such agent', async () => {
  const c = setup();
  const stop = (s, text = A) => c.srv.stopAgent(s, text, { pause: 0 });
  const s = c.open('w');
  assert.deepEqual(await stop(s), { status: 409, error: 'Claude Code is not running in this window' });
  c.claude(s, { status: 'waiting', waitingFor: 'permission prompt' });
  assert.deepEqual(await stop(s), { status: 409, error: 'answer the open prompt first' });
  const t = c.open('typed');
  c.claude(t, { status: 'idle' });
  sim(c, t, { draft: 'half a message' });
  assert.deepEqual(await stop(t), { status: 409, error: 'something is typed in its input box' });
  const u = c.open('u');
  c.claude(u, { status: 'idle' });
  const { sent } = sim(c, u);
  assert.deepEqual(await stop(u, 'gone'), { status: 404, error: 'no such agent on the screen' });
  assert.deepEqual(await stop(u, 'main'), { status: 404, error: 'no such agent on the screen' });
  assert.deepEqual(sent(), []);
  const v = c.open('v');
  c.claude(v, { status: 'idle' });
  c.tmux.sessions.get(`wt-${v.id}`).screen = null; // a screen that cannot be read has no input box: refused
  assert.deepEqual(await stop(v), { status: 409, error: 'something is typed in its input box' });
  assert.deepEqual(await stop({ ...s, tmux: false }), { status: 409, error: 'Claude Code is not running in this window' });
});

test('the conversation lists the agents but not main, and POST agents stops one by its text', () => withServer({}, async (c, req) => {
  const s = c.open('w');
  c.claude(s, { status: 'idle' });
  sim(c, s);
  const conv = await req('GET', `/api/sessions/${s.id}/conversation`);
  assert.deepEqual(conv.json.agents, [A, B]);
  assert.equal(conv.json.suggestion, ''); // nothing dim in this screen's input box
  const r = await req('POST', `/api/sessions/${s.id}/agents`, { body: { text: 'gone' } });
  assert.deepEqual([r.status, r.json], [404, { error: 'no such agent on the screen' }]);
  const bad = await req('POST', `/api/sessions/${s.id}/agents`, { body: { text: 5 } });
  assert.equal(bad.status, 404);
  const ok = await req('POST', `/api/sessions/${s.id}/agents`, { body: { text: A } });
  assert.deepEqual(ok.json, { ok: true, stopped: true });
}));

test('a screen that cannot be read partway through gives up with Esc', async () => {
  const c = setup();
  const s = c.open('w');
  c.claude(s, { status: 'idle' });
  sim(c, s);
  const t = c.tmux.sessions.get(`wt-${s.id}`);
  const real = Object.getOwnPropertyDescriptor(t, 'screen').get;
  let reads, failFrom; // the screen reads as null from read number failFrom on
  Object.defineProperty(t, 'screen', { configurable: true, get() { return ++reads > failFrom ? null : real.call(t); } });
  reads = 0; failFrom = 1; // the draft check reads it; the agent check gets null
  assert.deepEqual(await c.srv.stopAgent(s, A, { pause: 0 }), { status: 404, error: 'no such agent on the screen' });
  reads = 0; failFrom = 2; // gone after the first ↓
  assert.deepEqual(await c.srv.stopAgent(s, A, { pause: 0 }), { status: 409, error: 'could not select that agent' });
});
