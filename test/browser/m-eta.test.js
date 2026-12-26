// The projected end time on a card: ahead of time, and late.
const test = require('node:test');
const assert = require('node:assert/strict');
const { phone, win, claude, settle, unloadPage } = require('../helpers/m');

test.afterEach(async () => { await settle(); unloadPage(); });

const job = (id, eta) => win(id, { claude: claude('busy', { since: Date.now() - 60000, eta }) });
const tag = (p, id) => p.card(id).querySelector('.tag.eta');

test('a card shows "Ends ~time · in 25m" ahead of the end, and "Due time · 12m late" after it', async () => {
  const soon = Date.now() + 25 * 60000 + 20000;
  const long = Date.now() + 90 * 60000 + 20000;
  const past = Date.now() - 12 * 60000 - 20000;
  const p = await phone([job('a', { at: soon, said: Date.now() }), job('b', { at: long, said: Date.now() }), job('c', { at: past, said: Date.now() }), job('d', null)]);
  const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  assert.equal(tag(p, 'a').textContent, `Ends ~${clock(soon)} · in 25m`);
  assert.equal(tag(p, 'a').className, 'tag eta');
  assert.equal(tag(p, 'b').textContent, `Ends ~${clock(long)} · in 1h 30m`);
  assert.equal(tag(p, 'c').textContent, `Due ${clock(past)} · 12m late`);
  assert.equal(tag(p, 'c').className, 'tag low eta');
  assert.equal(tag(p, 'd'), null);
});
