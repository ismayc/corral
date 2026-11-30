// Pause notes in the Mac page's sidebar: the ⏸ mark, its menu, Resume with /restart, and the whole note.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, stop, space, session, flush } = require('../helpers/app');

test.afterEach(stop);

const AT = new Date(2026, 10, 20, 9, 30).getTime();
const routes = (extra = {}) => ({
  'GET /api/herdr': { available: true, spaces: [space('alpha'), space('beta')] },
  'GET /api/paused': { notes: { alpha: { at: AT, task: 'Finish the report.' } } },
  ...extra,
});

test('a space with a pause note gets a ⏸ with the date and task in its tooltip; the others do not', async () => {
  const p = await start({ routes: routes() });
  const mark = p.row('alpha').querySelector('.pmark');
  assert.equal(mark.textContent, '⏸');
  assert.match(mark.title, /^Paused Nov 20, 9:30\s?AM: Finish the report\.\nClick for the note and Resume\.$/);
  assert.equal(mark.nextElementSibling.className, 'more');
  assert.equal(p.row('beta').querySelector('.pmark'), null);
});

test('Refresh drops the mark once the note is gone, and keeps no marks when the list fails', async () => {
  const p = await start({ routes: routes() });
  p.api.routes['GET /api/paused'] = { notes: {} };
  p.$('#refresh').click();
  await flush();
  assert.equal(p.row('alpha').querySelector('.pmark'), null);
  p.api.routes['GET /api/paused'] = { notes: { alpha: { at: AT, task: 'x' } } };
  p.$('#refresh').click();
  await flush();
  assert.ok(p.row('alpha').querySelector('.pmark'));
  p.api.routes['GET /api/paused'] = new Error('offline');
  p.$('#refresh').click();
  await flush();
  assert.equal(p.$$('.pmark').length, 0);
});

test('Resume with /restart opens Claude Code in the space with /restart; a refusal says why', async () => {
  const p = await start({ routes: routes({ 'POST /api/sessions': session('w1', { label: 'alpha', space: 'alpha' }) }) });
  p.row('alpha').querySelector('.pmark').click();
  const menu = p.$('.pausemenu');
  assert.match(menu.querySelector('.mhead').textContent, /^Paused Nov 20, .* in alpha$/);
  assert.equal(menu.querySelector('.ptask').textContent, 'Finish the report.');
  p.button = (t) => [...p.doc.querySelectorAll('.pausemenu button')].find((b) => b.textContent === t);
  p.button('Resume with /restart').click();
  await flush();
  assert.deepEqual(p.api.called('POST', '/api/sessions')[0].body, { cwd: '/Users/me/repos/alpha', label: 'alpha', space: 'alpha', agent: 'claude', prompt: '/restart' });
  assert.equal(p.$('.pausemenu'), null);
  assert.ok(p.wins().includes('alpha'));
  // With the window open, the menu offers to go to it instead.
  p.row('alpha').querySelector('.pmark').click();
  assert.match(p.$('.pausemenu .murl').textContent, /Type \/clear, then \/restart there\./);
  p.button('Go to its window').click();
  assert.equal(p.$('.pausemenu'), null);
});

test('a failed Resume says why', async () => {
  const p = await start({ routes: routes({ 'POST /api/sessions': { error: 'no tmux' } }) });
  p.row('alpha').querySelector('.pmark').click();
  [...p.doc.querySelectorAll('.pausemenu button')].find((b) => b.textContent === 'Resume with /restart').click();
  await flush();
  assert.equal(p.toast(), 'Could not resume it: no tmux');
  p.api.routes['POST /api/sessions'] = new Error('offline');
  p.row('alpha').querySelector('.pmark').click();
  [...p.doc.querySelectorAll('.pausemenu button')].find((b) => b.textContent === 'Resume with /restart').click();
  await flush();
  assert.match(p.toast(), /^Could not resume it: /);
});

test('Read the whole note shows it as plain text in a panel, or says it could not', async () => {
  const p = await start({ routes: routes({ 'GET /api/paused/note': { at: AT, text: '# Pause: alpha\n\n<b>not bold</b>' } }) });
  p.row('alpha').querySelector('.pmark').click();
  [...p.doc.querySelectorAll('.pausemenu button')].find((b) => b.textContent === 'Read the whole note').click();
  await flush();
  assert.equal(p.$('#pausepanel .jhead b').textContent, 'Pause note: alpha');
  assert.equal(p.$('#pausepanel pre.pnote').textContent, '# Pause: alpha\n\n<b>not bold</b>');
  assert.equal(p.$('#pausepanel b + b'), null);
  assert.deepEqual(p.api.called('GET', '/api/paused/note')[0].query, { space: 'alpha' });
  p.$('#pausepanel .jclose').click();
  p.api.routes['GET /api/paused/note'] = p.api.reply(404, { error: 'this space has no pause note' });
  p.row('alpha').querySelector('.pmark').click();
  [...p.doc.querySelectorAll('.pausemenu button')].find((b) => b.textContent === 'Read the whole note').click();
  await flush();
  assert.equal(p.$('#pausepanel pre').textContent, 'Could not read it: this space has no pause note');
  p.$('#pausepanel .jclose').click();
  p.api.routes['GET /api/paused/note'] = new Error('offline');
  p.row('alpha').querySelector('.pmark').click();
  [...p.doc.querySelectorAll('.pausemenu button')].find((b) => b.textContent === 'Read the whole note').click();
  await flush();
  assert.match(p.$('#pausepanel pre').textContent, /^Could not read it: /);
});

test('a page with no pause notes, or one that cannot list them, draws no marks', async () => {
  const p = await start({ routes: routes({ 'GET /api/paused': new Error('offline') }) });
  assert.equal(p.$$('.pmark').length, 0);
  const q = await start({ routes: routes({ 'GET /api/paused': {} }) });
  assert.equal(q.$$('.pmark').length, 0);
});
