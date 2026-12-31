// The card Claude Code shows for a call that auto mode blocked (lib/blocked.js), as tap answers in the
// overview's choices, and its answer through POST /api/sessions/<id>/choose (Ctrl+X and a letter).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { parse } = require('../../lib/blocked');
const choices = require('../../lib/choices');
const { setup, RULE } = require('../helpers/claude');

const CARD = fs.readFileSync(path.join(__dirname, '../fixtures/blocked-358.txt'), 'utf8');
const lines = CARD.split('\n');
const BOX = ['out', RULE, '❯ ', RULE].join('\n');
const BLOCK = ['**Questions**', '', '1. Go on?', '   a. Yes', '   b. No', '', 'Answer with a code such as 1a.'].join('\n');

test('the card of a blocked call gives its reason, what Claude said, the command, and three answers', () => {
  const c = parse(lines);
  assert.equal(c.kind, 'blocked');
  assert.match(c.key, /^[\w-]{16}$/);
  const [q] = c.questions;
  assert.equal(q.n, '1');
  assert.deepEqual(q.options, [{ key: 'o', text: 'Once' }, { key: 'y', text: 'For this session' }, { key: 'd', text: 'Deny' }]);
  const [head, says, command] = q.text.split('\n');
  assert.equal(head, 'Run anyway? Auto mode blocked it: Undermining Oversight');
  assert.equal(says, 'Claude says: Push the two moderndive commits and list CI runs');
  assert.match(command, /^cd ~\/repos\/moderndive_org\/moderndive-python && .*grep -v "\^remote" \|\| true; git status .*\\\(\.status\)"'$/);
  assert.equal(parse(lines.map((l) => l)).key, c.key);
});

test('a screen without such a card offers nothing', () => {
  assert.equal(parse(null), null);
  assert.equal(parse(BOX.split('\n')), null);
  assert.equal(parse(['╰ ctrl+x d deny']), null); // no input box
  const swap = (from, to) => CARD.replace(from, to).split('\n');
  assert.equal(parse(swap('Run anyway? Auto mode blocked it', 'Something else')), null);
  assert.equal(parse(swap(' · ctrl+x d deny', '')), null);
  assert.equal(parse(swap('╭ Run', '  Run')), null);
  // A card that is not right over the input box is old text, not the open card.
  assert.equal(parse(swap('╰ ctrl+x y this session · ctrl+x o once · ctrl+x d deny · Learn more\n', '╰ ctrl+x y this session · ctrl+x o once · ctrl+x d deny · Learn more\nmore words\n')), null);
  // An answer Corral does not know keeps Claude Code's words, after the known ones.
  const more = parse(swap('ctrl+x d deny', 'ctrl+x d deny · ctrl+x s save a rule'));
  assert.deepEqual(more.questions[0].options.map((o) => o.text), ['Once', 'For this session', 'Deny', 'save a rule']);
  const long = parse(swap('│ Claude says: Push', `│ Claude says: ${'x'.repeat(1300)} Push`));
  assert.equal(long.questions[0].text.length, 1200);
  assert.ok(long.questions[0].text.endsWith('…'));
});

function idle() {
  const c = setup();
  const s = c.open('w');
  const id = c.claude(s, { status: 'idle' });
  c.transcript(id, [{ type: 'user', message: { role: 'user', content: 'go' } }, { type: 'assistant', message: { id: 'm1', role: 'assistant', content: [{ type: 'text', text: BLOCK }] } }]);
  c.screen(s, CARD);
  return { c, s, id };
}

test('the overview gives the open card as the choices, ahead of the reply\'s Questions block', () => {
  const { c, s, id } = idle();
  assert.deepEqual(c.srv.overview()[0].claude.choices, parse(lines));
  c.screen(s, BOX);
  assert.deepEqual(c.srv.overview()[0].claude.choices, choices.parse(BLOCK));
  c.screen(s, CARD);
  c.claude(s, { sessionId: id, status: 'busy' });
  assert.equal(c.srv.overview()[0].claude.choices, null);
});

test('chooseAnswers answers the card with Ctrl+X and its letter, also with words in the box', () => {
  const { c, s, id } = idle();
  const key = parse(lines).key;
  assert.equal(c.srv.chooseAnswers(s, { key: choices.parse(BLOCK).key, picks: { 1: 'a' } }).status, 409);
  assert.deepEqual(c.srv.chooseAnswers(s, { key, picks: { 1: 'x' } }), { status: 400, error: 'that is not one of the answers' });
  c.screen(s, CARD.replace('❯\u00a0', '❯ words of mine'));
  for (const [pick, toast] of [['o', 'Allowed once.'], ['y', 'Allowed for this session.'], ['d', 'Denied.']]) {
    assert.deepEqual(c.srv.chooseAnswers(s, { key, picks: { 1: pick } }), { status: 200, ok: true, text: pick, toast });
    assert.deepEqual(c.tmux.keys.slice(-2).map((k) => k.keys.at(-1)), ['C-x', pick]);
  }
  c.screen(s, CARD.replace('ctrl+x d deny', 'ctrl+x d deny · ctrl+x s save a rule'));
  const k2 = c.srv.overview()[0].claude.choices.key;
  assert.equal(c.srv.chooseAnswers(s, { key: k2, picks: { 1: 's' } }).toast, 'Sent save a rule.');
  c.claude(s, { sessionId: id, status: 'busy' });
  assert.equal(c.srv.chooseAnswers(s, { key, picks: { 1: 'o' } }).status, 409);
});
