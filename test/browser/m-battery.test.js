// The Mac's battery on the phone: the home line, a window's header when it is low, and the 5% mark on a card.
const test = require('node:test');
const assert = require('node:assert/strict');
const { phone, win, claude, overview, settle, unloadPage } = require('../helpers/m');

test.afterEach(async () => { await settle(); unloadPage(); });
const visible = (p) => p.window.document.dispatchEvent(new p.window.Event('visibilitychange'));
const withBattery = (battery, ...sessions) => ({ ...overview(...sessions), battery });

test('the home line says when the Mac is on battery, and turns amber at 25% or less', async () => {
  const p = await phone([win('a')], { routes: { 'GET /api/overview': withBattery({ pct: 60, onBattery: true }, win('a')) } });
  assert.equal(p.text('#machine'), 'on Test Mac · on battery, 60%');
  assert.equal(p.$('#machine').classList.contains('low'), false);
  p.api.routes['GET /api/overview'] = withBattery({ pct: 25, onBattery: true }, win('a'));
  visible(p);
  await settle();
  assert.equal(p.text('#machine'), 'on Test Mac · on battery, 25%');
  assert.equal(p.$('#machine').classList.contains('low'), true);
  // On power, or a Mac with no battery: nothing about it.
  p.api.routes['GET /api/overview'] = withBattery({ pct: 25, onBattery: false }, win('a'));
  visible(p);
  await settle();
  assert.equal(p.text('#machine'), 'on Test Mac');
  assert.equal(p.$('#machine').classList.contains('low'), false);
  p.api.routes['GET /api/overview'] = withBattery(null, win('a'));
  visible(p);
  await settle();
  assert.equal(p.text('#machine'), 'on Test Mac');
});

test('a window header shows the battery only when it is low', async () => {
  const a = win('a', { claude: claude('busy') });
  const p = await phone([a], { routes: { 'GET /api/overview': withBattery({ pct: 40, onBattery: true }, a) } });
  await p.openWin('a');
  assert.equal(p.text('#tsub'), 'Working · ~/repos/a');
  p.api.routes['GET /api/overview'] = withBattery({ pct: 12, onBattery: true }, a);
  visible(p);
  await settle();
  assert.equal(p.text('#tsub'), 'Mac battery 12% · Working · ~/repos/a');
});

test('a window marked at 5% says so on its card', async () => {
  const at = Date.now() - 2 * 3600000;
  const p = await phone([win('a', { claude: claude('idle'), lowBattery: { at, pct: 5 } }), win('b', { claude: claude('idle') })]);
  const tag = p.card('a').querySelector('.tag.low');
  assert.equal(tag.textContent, 'Was working at 5% battery, 2h ago');
  assert.equal(p.card('b').querySelector('.tag.low'), null);
});
