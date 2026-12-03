// What a card shows from Corral's Claude Code hooks: why the last turn ended, and a prompt read from the hook.
const test = require('node:test');
const assert = require('node:assert/strict');
const { phone, win, claude, settle, unloadPage } = require('../helpers/m');

test.afterEach(async () => { await settle(); unloadPage(); });
const notes = (o) => ({ stopped: null, failed: null, ask: null, ...o });
const ago = Date.now() - 5 * 60000;

test('a card says why the last turn ended: an API error in amber, or who stopped it', async () => {
  const p = await phone([
    win('a', { claude: claude('idle', { notes: notes({ failed: { at: ago, text: 'API error: overloaded' } }) }) }),
    win('b', { claude: claude('idle', { notes: notes({ stopped: { at: ago, text: 'You stopped it' } }) }) }),
    win('c', { claude: claude('idle', { notes: notes() }) }),
  ]);
  assert.equal(p.card('a').querySelector('.tag.low').textContent, 'API error: overloaded · 5m ago');
  assert.ok([...p.card('b').querySelectorAll('.tag')].some((t) => t.textContent === 'You stopped it · 5m ago'));
  assert.equal(p.card('c').querySelector('.tags'), null);
});

test('a prompt the screen could not show comes from the hook, and opens the window to answer', async () => {
  const ask = { at: ago, tool: 'Bash', what: 'npm test' };
  const p = await phone([
    win('a', { claude: claude('waiting', { waitingFor: 'permission prompt', notes: notes({ ask }) }) }),
    win('b', { claude: claude('waiting', { waitingFor: 'permission prompt', notes: notes({ ask: { ...ask, what: '' } }) }) }),
  ]);
  assert.equal(p.card('a').querySelector('.ask pre').textContent, 'Bash\nnpm test');
  assert.equal(p.card('b').querySelector('.ask pre').textContent, 'Bash');
  p.button('Open to answer', p.card('a')).click();
  await settle();
  assert.equal(p.text('#ttitle'), 'a');
});
