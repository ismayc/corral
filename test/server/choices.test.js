// The Questions block that closes a reply, as answers to tap (lib/choices.js), the overview's choices, and
// POST /api/sessions/<id>/choose, which types the code ("1b 2a").
const test = require('node:test');
const assert = require('node:assert/strict');
const { parse, answerCode } = require('../../lib/choices');
const { setup, RULE } = require('../helpers/claude');
const { listen } = require('../helpers/server');

const BLOCK = [
  'I looked at both options.',
  '',
  '**Questions**',
  '',
  '1. How do you want to choose answers?',
  '   a. Keep the **text block**. (recommended)',
  '   b. Go back to the box.',
  '2) Commit now?',
  '   - a) Yes [Recommended: it is done]',
  '   (b) No - recommended',
  '',
  'Answer with a code such as 1a 2b.',
].join('\n');

test('a closing Questions block gives each question with its options and the recommended ones marked', () => {
  const r = parse(BLOCK);
  assert.match(r.key, /^[\w-]{16}$/);
  assert.deepEqual(r.questions, [
    { n: '1', text: 'How do you want to choose answers?', options: [
      { key: 'a', text: 'Keep the text block.', recommended: true }, { key: 'b', text: 'Go back to the box.', recommended: false }] },
    { n: '2', text: 'Commit now?', options: [
      { key: 'a', text: 'Yes', recommended: true }, { key: 'b', text: 'No', recommended: true }] },
  ]);
  // A heading names the block too, and the key follows the block's words.
  const h = parse('## Questions\n1. Go?\na. Yes\nb. No\n**Reply** with 1a.');
  assert.equal(h.questions[0].options.length, 2);
  assert.notEqual(h.key, r.key);
  assert.equal(parse('## Questions\n1. Go?\na. Yes\nb. No\n**Reply** with 1a.').key, h.key);
});

test('only the last Questions block counts, and long words are cut', () => {
  const long = 'x'.repeat(500);
  const r = parse(`**Questions**\n1. Old?\na. Yes\n\n**Questions**\n1. ${long}\na. Yes`);
  assert.equal(r.questions.length, 1);
  assert.equal(r.questions[0].text.length, 400);
  assert.ok(r.questions[0].text.endsWith('…'));
});

test('a note after the heading, lettered questions, and a list under a question are read too', () => {
  // family-tree, January 1, 2027: a note in brackets after the heading.
  const noted = parse('**Questions** (still open from round 47)\n\n1. May I remove them?\n   a. Yes (recommended)\n   b. No');
  assert.deepEqual(noted.questions.map((q) => q.options.map((o) => o.key)), [['a', 'b']]);
  assert.equal(parse('**Questions** line. Each question is numbered.\n1. Go?\na. Yes'), null, 'prose after the heading');
  // critical-thinking, December 31, 2026: questions A, B with options 1, 2, answered "A1 B2".
  const lettered = parse([
    '**Questions**', '', 'A. Which changes do I make now?', '   1. Changes 2 to 5 (recommended)', '   2. None',
    '', 'B. Add the C4 question?', '   1. Yes', '   2. No (recommended)', '', 'Answer with a code such as A1 B1.',
  ].join('\n'));
  assert.deepEqual(lettered.questions, [
    { n: 'A', text: 'Which changes do I make now?', options: [
      { key: '1', text: 'Changes 2 to 5', recommended: true }, { key: '2', text: 'None', recommended: false }] },
    { n: 'B', text: 'Add the C4 question?', options: [
      { key: '1', text: 'Yes', recommended: false }, { key: '2', text: 'No', recommended: true }] },
  ]);
  assert.equal(answerCode(lettered, { A: '1', B: '2' }), 'A1 B2');
  assert.equal(parse('**Questions**\nA. Go?\n1. Yes\na. No'), null, 'an option of the other form');
  // family-tree, December 31, 2026: an indented list under the question, before its options.
  const listed = parse([
    '**Questions**', '', '1. What tier do you want for these pairs?', '   - Jacob Rieth and **Rebecca** Hess',
    '   * Barbara Petermann', '', '   a. Probable (recommended)', '   b. Lead',
  ].join('\n'));
  assert.equal(listed.questions[0].text, 'What tier do you want for these pairs?\n- Jacob Rieth and Rebecca Hess\n- Barbara Petermann');
  assert.equal(listed.questions[0].options.length, 2);
  assert.equal(parse('**Questions**\n1. Go?\n   a. Yes\n   - a note after the options\n   b. No'), null, 'a list after the options');
  assert.equal(parse('**Questions**\n1. Go?\n- not indented\na. Yes'), null, 'a list that is not indented');
});

test('text that is not such a block offers nothing', () => {
  assert.equal(parse(null), null);
  assert.equal(parse('no block here'), null);
  assert.equal(parse('**Questions**\n'), null, 'no question');
  assert.equal(parse('**Questions**\n1. Go?\na. Yes\nSome prose after it.'), null, 'a line the block cannot hold');
  assert.equal(parse('**Questions**\na. Yes\n1. Go?\nb. No'), null, 'an option before any question');
  assert.equal(parse('**Questions**\n1. Go?\na. Yes\na. Again'), null, 'the same letter twice');
  assert.equal(parse('**Questions**\n1. Go?\na. Yes\n2. And?'), null, 'a question with no options');
  assert.equal(parse('**Questions**\n1. Go?\na. Yes\n1. Go?\na. Yes'), null, 'the same number twice');
});

test('answerCode joins one pick per question, or gives null', () => {
  const c = parse(BLOCK);
  assert.equal(answerCode(c, { 1: 'b', 2: 'a' }), '1b 2a');
  assert.equal(answerCode(c, { 1: 'b' }), null);
  assert.equal(answerCode(c, { 1: 'z', 2: 'a' }), null);
  assert.equal(answerCode(c, { 1: 2, 2: 'a' }), null);
  assert.equal(answerCode(c, null), null);
  assert.equal(answerCode(c, 'x'), null);
  assert.equal(answerCode(null, {}), null);
});

const user = (content) => ({ type: 'user', message: { role: 'user', content } });
const reply = (t) => ({ type: 'assistant', message: { id: 'm1', role: 'assistant', content: [{ type: 'text', text: t }] } });
const BOX = ['out', RULE, '❯ ', RULE].join('\n');

function idle() {
  const c = setup();
  const s = c.open('w');
  const id = c.claude(s, { status: 'idle' });
  c.transcript(id, [user('go'), reply(BLOCK)]);
  c.screen(s, BOX);
  return { c, s, id };
}

test('the overview carries the choices while Claude is idle, and not while it works', () => {
  const { c, s, id } = idle();
  assert.deepEqual(c.srv.overview()[0].claude.choices, parse(BLOCK));
  assert.equal(c.srv.replyChoices({ sessionId: 'none' }), null);
  c.claude(s, { sessionId: id, status: 'busy' });
  assert.equal(c.srv.overview()[0].claude.choices, null);
});

test('a turn that ended with a background shell still running counts as idle, so its choices show', () => {
  const { c, s, id } = idle();
  c.claude(s, { sessionId: id, status: 'shell' });
  const row = c.srv.overview()[0].claude;
  assert.equal(row.status, 'idle');
  assert.deepEqual(row.choices, parse(BLOCK));
});

test('an auto-compaction after the reply keeps its choices, and /clear drops them', () => {
  const { c, id } = idle();
  const boundary = { type: 'system', subtype: 'compact_boundary', compactMetadata: { trigger: 'auto' } };
  const summary = { ...user('This session is being continued from a previous conversation.'), isCompactSummary: true };
  c.transcript(id, [user('go'), reply(BLOCK), boundary, summary]);
  const row = c.srv.overview()[0].claude;
  assert.equal(row.compacted, true);
  assert.deepEqual(row.choices, parse(BLOCK));
  c.transcript(id, [user('go'), reply(BLOCK), user('/clear')]);
  assert.equal(c.srv.overview()[0].claude.choices, null);
});

test('chooseAnswers types the code into an idle Claude that still asks the same block', () => {
  const { c, s, id } = idle();
  const key = parse(BLOCK).key;
  assert.deepEqual(c.srv.chooseAnswers(s, null), { status: 400, error: 'bad json' });
  assert.deepEqual(c.srv.chooseAnswers(s, { key }), { status: 400, error: 'bad json' });
  assert.deepEqual(c.srv.chooseAnswers(s, { key: 1, picks: {} }), { status: 400, error: 'bad json' });
  assert.equal(c.srv.chooseAnswers(s, { key: 'old', picks: {} }).status, 409);
  assert.deepEqual(c.srv.chooseAnswers(s, { key, picks: { 1: 'a' } }), { status: 400, error: 'Pick one answer for each question.' });
  c.screen(s, ['out', RULE, '❯ half typed', RULE].join('\n'));
  assert.equal(c.srv.chooseAnswers(s, { key, picks: { 1: 'a', 2: 'b' } }).status, 409);
  c.screen(s, BOX);
  assert.deepEqual(c.srv.chooseAnswers(s, { key, picks: { 1: 'a', 2: 'b' } }), { status: 200, typed: true, text: '1a 2b' });
  assert.deepEqual(c.tmux.keys.slice(-2).map((k) => k.keys.at(-1)), ['1a 2b', 'Enter']);
  c.claude(s, { sessionId: id, status: 'busy' });
  assert.deepEqual(c.srv.chooseAnswers(s, { key, picks: { 1: 'a', 2: 'b' } }), { status: 409, error: 'Claude is not waiting for your reply in this window' });
});

test('a window with no tmux session is refused by typePrompt', () => {
  const c = setup({ tmux: false });
  const s = c.open('plain');
  const id = c.claude(s, { status: 'idle' });
  c.transcript(id, [user('go'), reply(BLOCK)]);
  const r = c.srv.chooseAnswers(s, { key: parse(BLOCK).key, picks: { 1: 'a', 2: 'a' } });
  assert.equal(r.status, 409);
  assert.equal(r.text, '1a 2a');
});

test('the choose route answers, and says why it refuses', async () => {
  const { c, s } = idle();
  const h = await listen(c.srv);
  try {
    const ok = await h.request('POST', `/api/sessions/${s.id}/choose`, { body: { key: parse(BLOCK).key, picks: { 1: 'b', 2: 'a' } } });
    assert.deepEqual([ok.status, ok.json], [200, { typed: true, text: '1b 2a' }]);
    const bad = await h.request('POST', `/api/sessions/${s.id}/choose`, { body: { key: 'x', picks: {} } });
    assert.equal(bad.status, 409);
    assert.match(bad.json.error, /asked something else/);
  } finally { await h.close(); }
});
