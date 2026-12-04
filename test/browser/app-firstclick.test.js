// The first-click diagnostic in public/app.js: client-log lines for the page getting focus, the click events
// soon after it or while the page has no focus, and which window holds the keyboard after the click.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, stop, space, session, flush } = require('../helpers/app');

test.afterEach(stop);

async function page() {
  const p = await start({ routes: {
    'GET /api/herdr': { available: true, spaces: [space('a'), space('b')] },
    'GET /api/sessions': { sessions: [session('a'), session('b')] },
  } });
  p.logs = [];
  globalThis.clientLog = (kind, fields) => p.logs.push({ kind, ...fields }); // the page's scripts run with Node's globals
  p.focusNow = true;
  p.window.document.hasFocus = () => p.focusNow;
  p.press = (el) => { for (const type of ['pointerdown', 'mousedown', 'click']) el.dispatchEvent(new p.window.MouseEvent(type, { bubbles: true })); };
  return p;
}
const winEl = (p, label) => p.slotOf(label).querySelector('.win') || p.slotOf(label);

test('a click soon after the page gets focus is logged, with the window that holds the keyboard after it', async () => {
  const p = await page();
  winEl(p, 'a').querySelector('.min').focus(); // jsdom's stand-in terminal never takes focus; a button in window a does
  p.window.dispatchEvent(new p.window.Event('focus'));
  assert.deepEqual([p.logs[0].kind, p.logs[0].keys], ['pagefocus', 'a']);
  p.press(winEl(p, 'b').querySelector('.term'));
  const clicks = p.logs.filter((l) => l.kind === 'firstclick');
  assert.deepEqual(clicks.map((l) => [l.type, l.win, l.row, l.hasFocus]),
    [['pointerdown', 'b', null, true], ['mousedown', 'b', null, true], ['click', 'b', null, true]]);
  p.tick(250);
  const after = p.logs.find((l) => l.kind === 'afterclick');
  assert.equal(after.selected, 'b');
  assert.ok('keys' in after);
});

test('the page getting focus just after the pointer moved onto another window selects that window', async () => {
  const p = await page();
  const move = (el) => el.dispatchEvent(new p.window.MouseEvent('pointermove', { bubbles: true }));
  const focus = () => p.window.dispatchEvent(new p.window.Event('focus'));
  const selected = () => p.$$('#grid .win.focus .t').map((n) => n.textContent);
  winEl(p, 'a').dispatchEvent(new p.window.MouseEvent('mousedown', { bubbles: true }));
  assert.deepEqual(selected(), ['a']);
  move(winEl(p, 'b').querySelector('.term'));
  focus();
  assert.deepEqual(selected(), ['b']);
  assert.deepEqual(['was', 'selected', 'under'].map((k) => p.logs.at(-1)[k]), ['a', 'b', 'b']);
  // The pointer on the selected window, or off every window, changes nothing.
  focus();
  assert.deepEqual(selected(), ['b']);
  move(p.$('#filter'));
  focus();
  assert.deepEqual(selected(), ['b']);
  // A pointer that stopped over window a more than a second ago (Cmd-Tab back) changes nothing.
  move(winEl(p, 'a'));
  const now = Date.now;
  p.window.Date.now = globalThis.Date.now = () => now() + 1500;
  try { focus(); } finally { globalThis.Date.now = now; }
  assert.deepEqual(selected(), ['b']);
});

test('a click on a space row while the page has no focus is logged; a later click with focus is not', async () => {
  const p = await page();
  p.focusNow = false;
  p.$('#filter').dispatchEvent(new p.window.MouseEvent('mousedown', { bubbles: true }));
  p.row('a').querySelector('.name').dispatchEvent(new p.window.MouseEvent('pointerdown', { bubbles: true }));
  assert.deepEqual(p.logs.map((l) => [l.win, l.row, l.hasFocus]), [[null, null, false], [null, 'a', false]]);
  p.focusNow = true;
  p.logs.length = 0;
  p.row('b').querySelector('.name').dispatchEvent(new p.window.MouseEvent('pointerdown', { bubbles: true }));
  p.doc.dispatchEvent(new p.window.MouseEvent('mousedown'));
  await flush();
  assert.deepEqual(p.logs, []);
});
