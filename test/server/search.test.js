// The routes over the conversation index: GET /api/search, POST /api/search/resume, and GET /api/totals.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setup } = require('../helpers/claude');
const { listen } = require('../helpers/server');
const { snapshotJson, fakeHerdr } = require('../helpers/platform');

const ID1 = '11111111-2222-4333-8444-555555555555';
const ID2 = '66666666-7777-4888-9999-000000000000';
const ID3 = '33333333-7777-4888-9999-000000000000';

async function withServer(fn) {
  const herdr = { calls: [], snap: {} };
  const c = setup({ exec: { herdr: fakeHerdr(herdr) } });
  const spaced = path.join(c.home, 'repos', 'spaced');
  const loose = path.join(c.home, 'repos', 'loose');
  fs.mkdirSync(spaced, { recursive: true });
  fs.mkdirSync(loose, { recursive: true });
  herdr.snap = { workspaces: [{ workspace_id: 'sp1', number: 1, label: 'Spaced' }], panes: [{ workspace_id: 'sp1', cwd: spaced }] };
  const now = new Date().toISOString();
  const line = (cwd, text, id) => [
    { type: 'user', cwd, timestamp: now, message: { role: 'user', content: text } },
    { type: 'assistant', timestamp: now, message: { id, model: 'claude-opus-5-5', content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 1000, output_tokens: 10 } } },
  ];
  c.transcript(ID1, line(spaced, 'find the walrus', 'm1'), spaced.replace(/[^A-Za-z0-9]/g, '-'));
  c.transcript(ID2, line(loose, 'another walrus', 'm2'), 'loose');
  c.transcript(ID3, line(path.join(c.home, 'gone'), 'lost walrus', 'm3'), 'gone');
  const h = await listen(c.srv);
  try { await fn({ c, req: h.request, herdr, spaced, loose }); } finally { await h.close(); }
}

test('GET /api/search names each result\'s space and whether a window holds it', () => withServer(async ({ c, req }) => {
  const r = await req('GET', '/api/search?q=walrus');
  assert.equal(r.status, 200);
  assert.equal(r.json.total, 3);
  const by = Object.fromEntries(r.json.results.map((x) => [x.id, x]));
  assert.deepEqual(by[ID1].space, { id: 'sp1', label: 'Spaced' });
  assert.equal(by[ID1].open, false);
  assert.equal(by[ID2].space, null);
  assert.equal(by[ID2].running, false);
  // A window open in the space, running the loose conversation.
  const s = c.srv.createSession(c.home, 'w', 'sp1');
  c.claude(s, { sessionId: ID2 });
  const again = Object.fromEntries((await req('GET', '/api/search?q=walrus')).json.results.map((x) => [x.id, x]));
  assert.equal(again[ID1].open, true);
  assert.equal(again[ID2].running, true);
  assert.equal((await req('GET', '/api/search')).json.total, 0);
}));

test('POST /api/search/resume resumes in the space, or in a window of its own, and refuses a lost folder', () => withServer(async ({ c, req, spaced, loose }) => {
  const a = await req('POST', '/api/search/resume', { body: { id: ID1 } });
  assert.equal(a.status, 201);
  assert.equal(a.json.space, 'sp1');
  assert.equal(a.json.cwd, spaced);
  assert.match(JSON.stringify(c.tmux.sessions.get(`wt-${a.json.id}`)), new RegExp(`claude --resume ${ID1}`));
  assert.equal((await req('POST', '/api/search/resume', { body: { id: ID1 } })).status, 409);
  const b = await req('POST', '/api/search/resume', { body: { id: ID2 } });
  assert.equal(b.status, 201);
  assert.deepEqual([b.json.space, b.json.cwd, b.json.label], [null, loose, 'loose']);
  assert.equal((await req('POST', '/api/search/resume', { body: { id: ID3 } })).status, 404);
  assert.equal((await req('POST', '/api/search/resume', { body: { id: 'nope' } })).status, 404);
  assert.equal((await req('POST', '/api/search/resume', { raw: 'not json' })).status, 404);
}));

test('GET /api/totals adds up today\'s replies', () => withServer(async ({ req }) => {
  const r = await req('GET', '/api/totals');
  assert.equal(r.status, 200);
  assert.equal(r.json.days.length, 14);
  assert.equal(r.json.today.input, 3000);
  assert.ok(r.json.today.cost > 0);
}));
