// Chrome on the Mac keeps the click that brings it back from another app, so public/app.js selects the window
// the pointer moved onto just before the page got focus.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, stop, space, session } = require('../helpers/app');

test.afterEach(stop);

test('the page getting focus just after the pointer moved onto another window selects that window', async () => {
  const p = await start({ routes: {
    'GET /api/herdr': { available: true, spaces: [space('a'), space('b')] },
    'GET /api/sessions': { sessions: [session('a'), session('b')] },
  } });
  const logs = [];
  globalThis.clientLog = (kind, fields) => logs.push({ kind, ...fields }); // the page's scripts run with Node's globals
  const winEl = (label) => p.slotOf(label).querySelector('.win') || p.slotOf(label);
  const move = (el) => el.dispatchEvent(new p.window.MouseEvent('pointermove', { bubbles: true }));
  const focus = () => p.window.dispatchEvent(new p.window.Event('focus'));
  const selected = () => p.$$('#grid .win.focus .t').map((n) => n.textContent);
  winEl('a').dispatchEvent(new p.window.MouseEvent('mousedown', { bubbles: true }));
  assert.deepEqual(selected(), ['a']);
  move(winEl('b').querySelector('.term'));
  focus();
  assert.deepEqual(selected(), ['b']);
  assert.deepEqual(logs.map((l) => [l.kind, l.was, l.now]), [['focusmove', 'a', 'b']]);
  // The pointer on the selected window, or off every window, changes nothing.
  focus();
  move(p.$('#filter'));
  focus();
  assert.deepEqual(selected(), ['b']);
  // A pointer that stopped over window a more than a second ago (Cmd-Tab back) changes nothing.
  move(winEl('a'));
  const now = Date.now;
  globalThis.Date.now = () => now() + 1500;
  try { focus(); } finally { globalThis.Date.now = now; }
  assert.deepEqual(selected(), ['b']);
  assert.equal(logs.length, 1);
});
