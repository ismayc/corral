// The summary of Claude's last reply on a finished window's card (lib/summary.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { summarize, cut, blocks } = require('../../lib/summary');

test('a reply that is not text has no summary', () => {
  assert.equal(summarize(null), null);
  assert.equal(summarize(''), null);
  assert.equal(summarize(42), null);
  assert.equal(summarize('```\ncode only\n```'), null);
});

test('cut keeps short text, stops long text at a sentence end, or else at a word', () => {
  assert.equal(cut('short', 10), 'short');
  assert.equal(cut('One sentence here. Two sentences there and more.', 30), 'One sentence here.');
  assert.equal(cut('words words words words words', 14), 'words words…');
  assert.equal(cut('a, bbbbbbbbbbbbbbbbbbbb', 10), 'a…');
  assert.equal(cut('abcdefghijklmnop', 5), 'abcde…');
});

test('blocks leave out code, tables, and rules', () => {
  assert.deepEqual(blocks('one\ntwo\n\n```\ncode\n```\n| a | b |\n---\nthree'), [['one', 'two'], ['three']]);
});

test('a wrap-up with no next steps gives only what was done', () => {
  const r = summarize('The wrap-up is done: one memory file was updated.\n\n**1. Memory sweep**\n\n| a | b |\n|---|---|\n\n**4. Not committed**\n- a file\n- another');
  assert.deepEqual(r, { done: 'The wrap-up is done: one memory file was updated.', next: null });
});

test('the list under the last line about questions for you is what comes next', () => {
  const r = summarize([
    'I saved the state to `note.md`.', '',
    'The note contains:',
    '- **The next steps:** run the gate.',
    '  - a sub-item', '',
    '`pending-decisions.md` now holds two questions for you:',
    '1. Which power supply to buy.',
    '   more about it',
    '2. Whether to narrow the permissions.',
    'a line after the list',
  ].join('\n'));
  assert.deepEqual(r, { done: 'I saved the state to `note.md`.', next: { label: '`pending-decisions.md` now holds two questions for you', items: ['Which power supply to buy.', 'Whether to narrow the permissions.'] } });
});

test('a bold label with text after it gives that text', () => {
  const r = summarize('Done with the fix.\n\n- **Next steps:** run the gate and commit.');
  assert.deepEqual(r.next, { label: 'Next steps', items: ['run the gate and commit.'] });
});

test('a bold label with its list after a blank line, and a heading with a list', () => {
  assert.deepEqual(summarize('Built it.\n\n**Open item, for you:**\n\n1. Listen to the clip.').next,
    { label: 'Open item, for you', items: ['Listen to the clip.'] });
  assert.deepEqual(summarize('Built it.\n\n## Next steps\n- one\n- two').next, { label: 'Next steps', items: ['one', 'two'] });
});

test('labels that do not name next steps, or have nothing under them, are passed over', () => {
  const r = summarize('Built it.\n\n**Files:** a, b\n\n## Next steps\n\nplain text\n\nResults:\n- x\n\n**Next**\n\n## Changes\n- y');
  assert.deepEqual(r, { done: 'Built it.', next: null });
});

test('at most five items, each cut short', () => {
  const long = 'word '.repeat(60).trim();
  const r = summarize(`Did it.\n\nOptions:\n${['a', 'b', 'c', 'd', 'e', 'f'].map((x) => `- ${x}`).join('\n')}\n\nNext:\n- ${long}`);
  assert.equal(r.next.items.length, 1);
  assert.ok(r.next.items[0].length <= 141 && r.next.items[0].endsWith('…'));
  assert.equal(summarize(`Did it.\n\nOptions:\n${['a', 'b', 'c', 'd', 'e', 'f'].map((x) => `- ${x}`).join('\n')}`).next.items.length, 5);
});

test('a closing list after a line that asks is what comes next', () => {
  assert.deepEqual(summarize('I checked both.\n\nWhich one should I keep?\nA. the first\nB. the second').next, null);
  assert.deepEqual(summarize('I checked both.\n\nWhich **one** should I keep?\n\na) the first\nb) the second'),
    { done: 'I checked both.', next: { label: 'Which one should I keep?', items: ['the first', 'the second'] } });
  assert.deepEqual(summarize('I checked both.\n\nHere is what I found\n\n- the first').next, null);
});

test('a last paragraph that asks something is the question', () => {
  assert.deepEqual(summarize('I checked both.\n\nShould I commit it?'), { done: 'I checked both.', next: { label: 'Question', items: ['Should I commit it?'] } });
  assert.deepEqual(summarize('Should I commit it?'), { done: 'Should I commit it?', next: null });
});

test('a reply that is only a list has no "done", and drops a "done" that repeats the label', () => {
  assert.deepEqual(summarize('- one\n- two'), null);
  assert.deepEqual(summarize('# Title\n\nNext steps:\n- run it'), { done: null, next: { label: 'Next steps', items: ['run it'] } });
  assert.deepEqual(summarize('Next steps: run it.\n\nNext steps:\n- run it'), { done: null, next: { label: 'Next steps', items: ['run it'] } });
});
