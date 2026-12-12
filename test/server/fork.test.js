// Fork: a copy of a window's conversation in a window of its own, whole or from before one of your prompts.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setup, uuid } = require('../helpers/claude');
const { listen } = require('../helpers/server');

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
// A conversation of two prompts, with bookkeeping lines and a line that is not JSON.
function lines(sid) {
  return [
    { type: 'session-owner', sessionId: sid },
    { type: 'user', uuid: P1, sessionId: sid, timestamp: '2026-12-12T10:00:00Z', message: { role: 'user', content: 'Remember APPLE.' } },
    { type: 'assistant', uuid: '33333333-3333-4333-8333-333333333333', sessionId: sid, timestamp: '2026-12-12T10:00:05Z', message: { content: [{ type: 'text', text: 'OK' }] } },
    { type: 'last-prompt', sessionId: 'someone-else' },
    'not json',
    { type: 'user', uuid: P2, sessionId: sid, timestamp: '2026-12-12T10:01:00Z', message: { role: 'user', content: 'Remember BANANA.' } },
    { type: 'assistant', uuid: '44444444-4444-4444-8444-444444444444', sessionId: sid, timestamp: '2026-12-12T10:01:05Z', message: { content: [{ type: 'text', text: 'OK' }] } },
  ];
}
const command = (c, w) => c.tmux.sessions.get(`wt-${w.id}`).command.at(-1);

test('Chat items carry the uuid of each of your prompts, and only a well-formed one', () => {
  const { srv } = setup();
  const items = srv.conversationItems([...lines('x'), { type: 'user', uuid: 'bad', message: { content: 'no id' } }].map((l) => (typeof l === 'string' ? l : JSON.stringify(l))));
  assert.deepEqual(items.filter((i) => i.who === 'you').map((i) => [i.text, i.uuid]), [['Remember APPLE.', P1], ['Remember BANANA.', P2], ['no id', undefined]]);
});

test('a whole fork opens a window of its own in the folder Claude runs in, with --fork-session', () => {
  const c = setup();
  const proj = path.join(c.home, 'proj');
  fs.mkdirSync(proj);
  const s = c.srv.createSession(c.home, 'work', 'w1');
  const sid = c.claude(s, { cwd: proj });
  c.transcript(sid, lines(sid));
  const r = c.srv.forkWindow(s, undefined);
  assert.equal(r.status, 201);
  assert.equal(r.label, 'work fork');
  const w = c.srv.sessions.get(r.id);
  assert.deepEqual([w.space, w.cwd], [null, proj]); // outside the space, which keeps its one window
  assert.match(command(c, w), new RegExp(`claude --resume ${sid} --fork-session; exec`));
  assert.equal(c.srv.forkWindow(s, null).status, 201); // null is a whole fork too
});

test('a fork from a prompt copies the lines before it into a new conversation and resumes that', () => {
  const c = setup();
  const s = c.open('work');
  const sid = c.claude(s);
  const file = c.transcript(sid, lines(sid));
  const r = c.srv.forkWindow(s, P2);
  assert.equal(r.status, 201);
  const id = command(c, c.srv.sessions.get(r.id)).match(/--resume ([0-9a-f-]{36});/)[1];
  assert.notEqual(id, sid);
  const copy = fs.readFileSync(path.join(path.dirname(file), `${id}.jsonl`), 'utf8').trim().split('\n');
  assert.equal(copy.length, 5); // everything before the second prompt
  assert.deepEqual(copy.slice(0, 3).map((l) => JSON.parse(l).sessionId), [id, id, id]);
  assert.equal(JSON.parse(copy[3]).sessionId, 'someone-else'); // only the conversation's own id changes
  assert.equal(copy[4], 'not json');
  assert.equal((fs.statSync(path.join(path.dirname(file), `${id}.jsonl`)).mode & 0o777), 0o600);
  assert.match(fs.readFileSync(file, 'utf8'), /BANANA/); // the original is untouched
});

test('a fork is refused with no Claude, while Claude works, before a first message, or from a message not there', () => {
  const c = setup();
  const s = c.open('work');
  assert.equal(c.srv.forkWindow(s).status, 409);
  const sid = c.claude(s, { status: 'busy' });
  assert.deepEqual(c.srv.forkWindow(s), { status: 409, error: 'Claude is working. Fork when it waits for you.' });
  const s2 = c.open('two');
  const sid2 = c.claude(s2);
  assert.deepEqual(c.srv.forkWindow(s2), { status: 409, error: 'There is nothing to fork yet. Send a first message.' });
  c.transcript(sid2, lines(sid2));
  assert.equal(c.srv.forkWindow(s2, 'nope').status, 400);
  assert.equal(c.srv.forkWindow(s2, 5).status, 400);
  assert.deepEqual(c.srv.forkWindow(s2, uuid(99)), { status: 404, error: 'That message is not in this conversation.' });
  assert.equal(c.srv.forkWindow(s2, '33333333-3333-4333-8333-333333333333').status, 404); // Claude's reply, not a prompt
  assert.ok(sid);
});

test('a fork from a message is refused for a transcript over 256 MB', () => {
  const c = setup();
  const file = path.join(c.home, 'big.jsonl');
  fs.writeFileSync(file, '');
  fs.truncateSync(file, 256 * 1024 * 1024 + 1);
  assert.deepEqual(c.srv.forkCopy(file, 'a', P1, P2), { status: 413, error: 'This conversation is too long to fork from a message.' });
});

test('POST /api/sessions/:id/fork forks, and refuses bad JSON', async () => {
  const c = setup();
  const s = c.open('work');
  const sid = c.claude(s);
  c.transcript(sid, lines(sid));
  const h = await listen(c.srv);
  try {
    assert.equal((await h.request('POST', `/api/sessions/${s.id}/fork`, { raw: '{nope' })).status, 400);
    const r = await h.request('POST', `/api/sessions/${s.id}/fork`, { body: { at: P2 } });
    assert.deepEqual([r.status, r.json.label], [201, 'work fork']);
  } finally { await h.close(); }
});
