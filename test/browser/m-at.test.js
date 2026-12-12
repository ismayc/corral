// Files: typing "@" in the message box lists the files and folders Claude can name from the window's folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const { phone, settle, win, deferred, goBack, unloadPage, fire } = require('../helpers/m');

test.afterEach(async () => { await settle(); unloadPage(); });

// The Mac's answer for each text after "@".
const PATHS = {
  '': ['docs/', 'src/', 'README.md'],
  r: ['README.md', 'src/router.js'],
  'src/': ['src/app.js', 'src/lib/'],
  'src/lib/': ['src/lib/util.js'],
  my: ['my notes.md'],
};
const route = { 'GET /api/sessions/a/paths': (req) => ({ paths: PATHS[req.query.q] || [] }) };

async function type(p, text, caret = text.length) {
  const box = p.$('#msg');
  box.value = text;
  box.selectionStart = box.selectionEnd = caret;
  fire(box, 'input');
  await settle();
}
const shown = (p) => (p.$('#slash').hidden ? null : p.$$('#slash b').map((b) => b.textContent));
const asked = (p) => p.api.called('GET', '/api/sessions/a/paths').map((c) => c.query.q);

test('an "@" at the start of a word lists paths, narrowed by what follows it', async () => {
  const p = await phone([win('a')], { routes: route });
  await p.openWin('a');
  await type(p, '@');
  assert.deepEqual(shown(p), ['@docs/', '@src/', '@README.md']);
  await type(p, 'look at @r');
  assert.deepEqual(shown(p), ['@README.md', '@src/router.js']);
  await type(p, 'look at @zzz');
  assert.equal(shown(p), null);
  await type(p, 'mail me@r'); // not the start of a word
  assert.equal(shown(p), null);
  await type(p, '@r and more'); // the caret has left the word
  assert.equal(shown(p), null);
  await type(p, '@r and more', 2); // the caret is back in it
  assert.deepEqual(shown(p), ['@README.md', '@src/router.js']);
  assert.deepEqual(asked(p), ['', 'r', 'zzz', 'r']);
});

test('a tap on a file puts its path and a space in place of the word, and sends nothing', async () => {
  const p = await phone([win('a')], { routes: route });
  const { term } = await p.openWin('a');
  await type(p, 'read @r then go', 7);
  const row = p.$('#slash button');
  assert.equal(fire(row, 'pointerdown').defaultPrevented, true);
  row.click();
  assert.equal(p.$('#msg').value, 'read @README.md then go'); // the space already there is kept, not doubled
  assert.equal(p.$('#msg').selectionEnd, 'read @README.md '.length);
  assert.equal(p.doc.activeElement, p.$('#msg'));
  assert.equal(shown(p), null);
  assert.deepEqual(term.pasted, []);
});

test('a tap on a folder puts it in and lists what is in it', async () => {
  const p = await phone([win('a')], { routes: route });
  await p.openWin('a');
  await type(p, '@');
  p.$$('#slash button')[1].click();
  await settle();
  assert.equal(p.$('#msg').value, '@src/');
  assert.deepEqual(shown(p), ['@src/app.js', '@src/lib/']);
  p.$$('#slash button')[1].click();
  await settle();
  assert.deepEqual(shown(p), ['@src/lib/util.js']);
  p.$('#slash button').click();
  assert.equal(p.$('#msg').value, '@src/lib/util.js ');
  assert.equal(p.$('#msg').selectionEnd, '@src/lib/util.js '.length);
  assert.equal(shown(p), null);
});

test('a path with a space goes in quotes', async () => {
  const p = await phone([win('a')], { routes: route });
  await p.openWin('a');
  await type(p, '@my');
  p.$('#slash button').click();
  assert.equal(p.$('#msg').value, '@"my notes.md" ');
});

test('a slash command still gets the command list, and a failed load shows nothing', async () => {
  const p = await phone([win('a')], { routes: { 'GET /api/sessions/a/commands': { commands: [{ name: 'prime', description: '' }] }, 'GET /api/sessions/a/paths': () => p.api.reply(500, { error: 'x' }) } });
  await p.openWin('a');
  await type(p, '/pr');
  assert.deepEqual(shown(p), ['/prime']);
  await type(p, '@');
  assert.equal(shown(p), null);
});

test('a list that arrives after the word, a newer ask, or the window changed is not shown', async () => {
  const slow = deferred();
  const p = await phone([win('a')], { routes: { 'GET /api/sessions/a/paths': (req) => (req.query.q === 'slow' ? slow.promise : { paths: ['x.md'] }) } });
  await p.openWin('a');
  const pending = type(p, '@slow');
  p.$('#msg').value = 'hello';
  slow.resolve({ paths: ['late.md'] });
  await pending;
  assert.equal(shown(p), null);

  const slow2 = deferred();
  p.api.routes['GET /api/sessions/a/paths'] = (req) => (req.query.q === 'x' ? slow2.promise : { paths: ['x.md'] });
  const first = type(p, '@x');
  await type(p, '@y'); // a newer ask answers first
  assert.deepEqual(shown(p), ['@x.md']);
  slow2.resolve({ paths: ['old.md'] });
  await first;
  assert.deepEqual(shown(p), ['@x.md']);

  const slow3 = deferred();
  p.api.routes['GET /api/sessions/a/paths'] = () => slow3.promise;
  const third = type(p, '@z');
  await goBack(p);
  slow3.resolve({ paths: ['gone.md'] });
  await third;
  assert.equal(p.$$('#slash b').some((b) => b.textContent === '@gone.md'), false);
});

test('with no window open, an "@" asks nothing', async () => {
  const p = await phone([]);
  await type(p, '@');
  assert.equal(shown(p), null);
  assert.equal(p.api.called('GET', '/api/sessions/a/paths').length, 0);
});
