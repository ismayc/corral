// Notifications: the Alerts sheet, turning Web Push on and off, its settings, and tapped notifications.
const test = require('node:test');
const assert = require('node:assert/strict');
const { phone, win, settle, unloadPage, goBack } = require('../helpers/m');
const { fakeCaches } = require('../helpers/caches');

test.afterEach(async () => { await settle(); unloadPage(); });

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1';
const ps = (p) => p.$$('#notifybody p').map((x) => x.textContent);
const boxes = (p) => Object.fromEntries(p.$$('#notifybody label.row').map((l) => [l.querySelector('span').firstChild.textContent, l.querySelector('input').checked]));
async function alerts(p) {
  p.$('#bell').click();
  assert.equal(p.$('#notify').hidden, false);
  await settle();
}
function subscribed(p) {
  p.Notification.permission = 'granted';
  p.sw.subscription = { endpoint: 'https://web.push.apple.com/xyz', unsubscribe: async () => { p.sw.subscription = null; return true; } };
}

test('the Alerts sheet says Checking while it asks the Mac', async () => {
  const p = await phone([]);
  p.$('#bell').click();
  assert.equal(p.text('#notifybody'), 'Checking…');
});

test('Alerts says so when the Mac cannot be reached', async () => {
  const p = await phone([], { routes: { 'GET /api/push': new Error('offline') } });
  await alerts(p);
  assert.deepEqual(ps(p), ['Could not reach the Mac.']);
});

test('on an iPhone outside the Home Screen app, Alerts explains how to add it', async () => {
  const p = await phone([], { userAgent: IPHONE, noPush: true });
  await alerts(p);
  assert.equal(ps(p)[0], 'On an iPhone, notifications work only for Corral opened from the Home Screen.');
  assert.deepEqual(p.$$('#notifybody ol li').map((li) => li.textContent), [
    'Tap the Share button in Safari.', 'Choose Add to Home Screen, then Add.', 'Open Corral from its new Home Screen icon and come back here.']);
  // The Mac's keep-awake setting is there either way.
  assert.deepEqual(boxes(p), { 'Keep the Mac awake while Claude works': true });
});

test('a browser without push, or a page that is not secure, cannot get notifications', async () => {
  for (const opts of [{ noPush: true }, { noNotification: true }, { noServiceWorker: true }, { secure: false }, { userAgent: IPHONE, standalone: true, noPush: true }, { userAgent: IPHONE, media: { '(display-mode: standalone)': true }, noPush: true }]) {
    const p = await phone([], opts);
    await alerts(p);
    assert.equal(ps(p)[0], 'This browser cannot get notifications from Corral.', JSON.stringify(opts));
    assert.equal(p.$('#notifybody ol'), null);
    unloadPage();
  }
});

test('blocked notifications point to the phone\'s Settings app', async () => {
  const p = await phone([], { notificationPermission: 'denied' });
  await alerts(p);
  assert.match(ps(p)[0], /^Notifications are blocked for Corral\./);
  assert.equal(p.button('Turn on notifications'), undefined);
});

test('Turn on notifications asks, subscribes with the Mac\'s key, and registers the phone', async () => {
  const p = await phone([], { routes: {
    'GET /api/push': { key: 'B-_A', devices: 0, prefs: { turn: true, permission: false, away: true, awake: false } },
    'POST /api/push/subscribe': { ok: true, devices: 1 },
  } });
  await alerts(p);
  assert.equal(ps(p)[0], 'Get a notification on this phone when a window needs you, even when Corral is closed.');
  p.button('Turn on notifications').click();
  await settle();
  assert.deepEqual([...p.sw.subscription.options.applicationServerKey], [7, 239, 192]);
  assert.equal(p.sw.subscription.options.userVisibleOnly, true);
  assert.deepEqual(p.api.called('POST', '/api/push/subscribe')[0].body, { subscription: { endpoint: 'https://web.push.apple.com/abc', keys: { p256dh: 'p', auth: 'a' } } });
  assert.equal(p.toast(), 'Notifications are on.');
  assert.equal(ps(p)[0], 'Notifications are on for this device.');
  assert.deepEqual(boxes(p), {
    'A permission prompt opens': false, 'Claude finishes its turn': true, 'Claude asks a question': false, 'Continue after a plan limit resets': false, 'Close a space after /wrap-up': false, 'Claude sends a notification': false, 'A conversation nears auto-compact': false, 'A plan limit is nearly used': false, 'The Mac runs low on battery': false, 'A scheduled Claude job fails': false,
    'Only when I am away from the Mac': true, 'Keep the Mac awake while Claude works': false,
  });
});

test('declining the permission leaves notifications off without a notice', async () => {
  const p = await phone([]);
  p.Notification.answer = 'denied';
  await alerts(p);
  p.button('Turn on notifications').click();
  await settle();
  assert.equal(p.sw.subscription, null);
  assert.equal(p.toast(), null);
  assert.match(ps(p)[0], /blocked/);
});

test('a subscription that fails says why', async () => {
  const p = await phone([]);
  p.sw.subscribeError = new Error('push service unavailable');
  await alerts(p);
  p.button('Turn on notifications').click();
  await settle();
  assert.equal(p.toast(), 'Could not turn on notifications (push service unavailable).');
  assert.equal(p.button('Turn on notifications').textContent, 'Turn on notifications');
});

test('on an iPhone with notifications on, the sheet names the iPhone', async () => {
  const p = await phone([], { userAgent: IPHONE, standalone: true });
  subscribed(p);
  await alerts(p);
  assert.equal(ps(p)[0], 'Notifications are on for this iPhone.');
});

test('a setting change is saved on the Mac, and a failed save says so', async () => {
  const p = await phone([], { routes: { 'POST /api/push/prefs': { prefs: {} } } });
  subscribed(p);
  await alerts(p);
  const box = (label) => p.$$('#notifybody label.row').find((l) => l.textContent.startsWith(label)).querySelector('input');
  box('A permission prompt opens').checked = false;
  box('A permission prompt opens').dispatchEvent(new p.window.Event('change'));
  await settle();
  assert.deepEqual(p.api.called('POST', '/api/push/prefs')[0].body, { permission: false });
  p.api.routes['POST /api/push/prefs'] = { __reply: true, status: 400, body: { error: 'bad json' } };
  box('Keep the Mac awake').dispatchEvent(new p.window.Event('change'));
  await settle();
  assert.deepEqual(p.api.called('POST', '/api/push/prefs')[1].body, { awake: true });
  assert.equal(p.toast(), 'Could not save that.');
});

test('Send a test asks the Mac to notify this phone and reports the result', async () => {
  const p = await phone([], { routes: { 'POST /api/push/test': { ok: true } } });
  subscribed(p);
  await alerts(p);
  p.button('Send a test').click();
  await settle();
  assert.deepEqual(p.api.called('POST', '/api/push/test')[0].body, { endpoint: 'https://web.push.apple.com/xyz' });
  assert.equal(p.toast(), 'Sent. It should arrive in a few seconds.');
  p.api.routes['POST /api/push/test'] = { __reply: true, status: 404, body: { error: 'this device is not subscribed' } };
  p.button('Send a test').click();
  await settle();
  assert.equal(p.toast(), 'The test did not go through.');
});

test('Turn off unsubscribes on the Mac and on the phone', async () => {
  const p = await phone([], { routes: { 'POST /api/push/unsubscribe': { ok: true, devices: 0 } } });
  subscribed(p);
  await alerts(p);
  p.button('Turn off on this device').click();
  await settle();
  assert.deepEqual(p.api.called('POST', '/api/push/unsubscribe')[0].body, { endpoint: 'https://web.push.apple.com/xyz' });
  assert.equal(p.sw.subscription, null);
  assert.equal(p.toast(), 'Notifications are off on this device.');
  assert.equal(p.button('Turn on notifications').textContent, 'Turn on notifications');
});

test('Turn off still finishes when the Mac or the phone fails to unsubscribe', async () => {
  const p = await phone([], { routes: { 'POST /api/push/unsubscribe': new Error('offline') } });
  subscribed(p);
  p.sw.subscription.unsubscribe = async () => { throw new Error('no'); };
  await alerts(p);
  p.button('Turn off on this device').click();
  await settle();
  assert.equal(p.toast(), 'Notifications are off on this device.');
});

test('Turn off with no subscription left just says notifications are off', async () => {
  const p = await phone([]);
  subscribed(p);
  await alerts(p);
  p.sw.subscription = null;
  p.button('Turn off on this device').click();
  await settle();
  assert.equal(p.api.called('POST', '/api/push/unsubscribe').length, 0);
  assert.equal(p.toast(), 'Notifications are off on this device.');
});

test('permission granted without a subscription still offers to turn notifications on', async () => {
  const p = await phone([], { notificationPermission: 'granted' });
  await alerts(p);
  assert.ok(p.button('Turn on notifications'));
});

test('the Alerts sheet closes with its × or a tap outside it', async () => {
  const p = await phone([]);
  await alerts(p);
  p.$('#notifybody').click();
  assert.equal(p.$('#notify').hidden, false);
  p.$('#notify').click();
  assert.equal(p.$('#notify').hidden, true);
  await alerts(p);
  p.$('#notifyx').click();
  assert.equal(p.$('#notify').hidden, true);
});

test('the page registers its service worker only in a secure context', async () => {
  let p = await phone([]);
  assert.deepEqual(p.sw.registrations.map((r) => r.url), ['/sw.js']);
  unloadPage();
  p = await phone([], { secure: false });
  assert.equal(p.sw.registrations.length, 0);
  p.sw.emit('message', { open: 'a' });
  await settle();
  assert.equal(p.$('#termview').hidden, true);
});

test('a service worker that fails to register leaves the page working', async () => {
  const p = await phone([win('a')], { setup: (w) => { w.navigator.serviceWorker.register = async () => { throw new Error('blocked'); }; } });
  await settle();
  assert.ok(p.card('a'));
});

test('a tapped notification opens its window, and other worker messages are ignored', async () => {
  const p = await phone([win('a')]);
  p.sw.emit('message', {});
  p.sw.emit('message', null);
  p.sw.emit('message', { open: '' });
  await settle();
  assert.equal(p.$('#termview').hidden, true);
  p.sw.emit('message', { open: 'a' });
  await settle();
  assert.equal(p.$('#termview').hidden, false);
  assert.equal(p.text('#ttitle'), 'a');
});

test('a tapped notification before the list has loaded waits for it', async () => {
  const p = await phone([], { routes: { 'GET /api/overview': { machine: 'M', sessions: [] } } });
  p.api.routes['GET /api/overview'] = { machine: 'M', sessions: [win('late')] };
  p.sw.emit('message', { open: 'late' });
  await settle();
  assert.equal(p.text('#ttitle'), 'late');
});

test('a tapped notification for a window newer than the page list looks again before giving up', async () => {
  const p = await phone([win('a')]);
  p.api.routes['GET /api/overview'] = { machine: 'M', sessions: [win('a'), win('new')] };
  p.sw.emit('message', { open: 'new' });
  await settle();
  assert.equal(p.text('#ttitle'), 'new');
});

// What sw.js leaves in Cache Storage when a notification is tapped, for when its message never arrives.
const tapped = (id, ago = 0) => fakeCaches(new Map([['/tap', JSON.stringify({ id, t: Date.now() - ago })]]));
const withCaches = (caches) => ({ setup: (w) => { w.caches = caches; } });
const visible = async (p) => { p.doc.dispatchEvent(new p.window.Event('visibilitychange')); await settle(); };

test('a tap whose message was lost opens its window when the page comes back, once', async () => {
  const caches = fakeCaches();
  const p = await phone([win('a'), win('b')], withCaches(caches));
  await p.openWin('a');
  caches.entries.set('/tap', JSON.stringify({ id: 'b', t: Date.now() }));
  await visible(p);
  assert.equal(p.text('#ttitle'), 'b');
  assert.equal(caches.entries.has('/tap'), false);
  await goBack(p);
  await visible(p);
  assert.equal(p.$('#termview').hidden, true);
});

test('a tap older than two minutes is thrown away without opening anything', async () => {
  const caches = tapped('a', 121000);
  const p = await phone([win('a')], withCaches(caches));
  await settle();
  assert.equal(p.$('#termview').hidden, true);
  assert.equal(caches.entries.has('/tap'), false);
});

test('a page started fresh by a tap opens the stored window', async () => {
  const p = await phone([win('a')], withCaches(tapped('a')));
  await settle();
  assert.equal(p.text('#ttitle'), 'a');
});

test('a page opened at ?w= uses the link and clears the stored tap', async () => {
  const caches = tapped('a');
  const p = await phone([win('a')], { url: '/m?w=a', ...withCaches(caches) });
  await settle();
  assert.equal(p.text('#ttitle'), 'a');
  assert.equal(p.terms.length, 1);
  assert.equal(caches.entries.has('/tap'), false);
});

// An ntfy tap opens Corral in Safari; on an iPhone outside the Home Screen app the page hands the window off.
const handoffRoutes = (taken = { window: null }) => ({ 'POST /api/handoff': { ok: true }, 'POST /api/handoff/take': taken });
test('on an iPhone in Safari, ?w= hands the window off to the Home Screen app and says to switch', async () => {
  const p = await phone([win('a', { label: 'api' })], { url: '/m?w=a', userAgent: IPHONE, noPush: true, routes: handoffRoutes() });
  await settle();
  assert.deepEqual(p.api.called('POST', '/api/handoff').map((c) => c.body), [{ window: 'a' }]);
  assert.equal(p.$('#handoff').hidden, false);
  assert.equal(p.text('#handoffname'), 'api');
  assert.equal(p.$('#termview').hidden, true, 'nothing opens in Safari');
  assert.equal(p.window.location.search, '');
  // Open here instead: takes the hand-off back and opens the window in Safari.
  p.$('#handoffhere').click();
  await settle();
  assert.equal(p.$('#handoff').hidden, true);
  assert.equal(p.api.called('POST', '/api/handoff/take').length, 1);
  assert.equal(p.text('#ttitle'), 'api');
});

test('a hand-off for a window not in the list names it plainly; a refused one opens here', async () => {
  let p = await phone([], { url: '/m?w=zz', userAgent: IPHONE, noPush: true, routes: handoffRoutes() });
  await settle();
  assert.equal(p.text('#handoffname'), 'the window');
  unloadPage();
  p = await phone([win('a')], { url: '/m?w=a', userAgent: IPHONE, noPush: true, routes: { 'POST /api/handoff': new Error('offline') } });
  await settle();
  assert.equal(p.$('#handoff').hidden, true);
  assert.equal(p.text('#ttitle'), 'a');
});

test('Open here still opens the window when the take fails', async () => {
  const p = await phone([win('a')], { url: '/m?w=a', userAgent: IPHONE, noPush: true, routes: { 'POST /api/handoff': { ok: true }, 'POST /api/handoff/take': new Error('offline') } });
  await settle();
  p.$('#handoffhere').click();
  await settle();
  assert.equal(p.text('#ttitle'), 'a');
});

test('the Home Screen app opens a handed-off window when it comes to the front, and only there', async () => {
  const p = await phone([win('a'), win('b')], { userAgent: IPHONE, standalone: true, routes: handoffRoutes({ window: 'b' }) });
  await settle();
  assert.equal(p.text('#ttitle'), 'b', 'taken at start');
  await goBack(p);
  p.api.routes['POST /api/handoff/take'] = { window: null };
  await visible(p);
  assert.equal(p.$('#termview').hidden, true, 'nothing left: nothing opens');
  // Safari never takes a hand-off, and an iPhone Home Screen app opened at ?w= opens the window itself.
  unloadPage();
  const safari = await phone([win('a')], { userAgent: IPHONE, noPush: true, routes: handoffRoutes({ window: 'a' }) });
  await settle();
  assert.equal(safari.api.called('POST', '/api/handoff/take').length, 0);
  unloadPage();
  const app = await phone([win('a')], { url: '/m?w=a', userAgent: IPHONE, standalone: true, routes: handoffRoutes() });
  await settle();
  assert.equal(app.api.called('POST', '/api/handoff').length, 0);
  assert.equal(app.text('#ttitle'), 'a');
});

test('when the message and the stored tap both arrive the window opens once', async () => {
  const caches = fakeCaches();
  const p = await phone([win('a')], withCaches(caches));
  caches.entries.set('/tap', JSON.stringify({ id: 'a', t: Date.now() }));
  p.sw.emit('message', { open: 'a' });
  await settle();
  await visible(p);
  assert.equal(p.terms.length, 1);
  assert.equal(caches.entries.has('/tap'), false);
});

test('a tap for the window already on screen leaves it as it is', async () => {
  const p = await phone([win('a')]);
  await p.openWin('a');
  p.sw.emit('message', { open: 'a' });
  await settle();
  assert.equal(p.terms.length, 1);
});

test('the phone keeps the watch page address where sw.js can find it, and forgets one that is gone', async () => {
  const caches = fakeCaches(new Map([['/watch', 'https://old.example/']]));
  let p = await phone([], { routes: { 'GET /api/hub': { url: null, watch: 'https://mini.example.ts.net:8444/' } }, ...withCaches(caches) });
  await settle();
  assert.equal(caches.entries.get('/watch'), 'https://mini.example.ts.net:8444/');
  unloadPage();
  p = await phone([], { routes: { 'GET /api/hub': { url: null, watch: 'javascript:alert(1)' } }, ...withCaches(caches) });
  await settle();
  assert.equal(caches.entries.has('/watch'), false);
  unloadPage();
  // Without Cache Storage nothing is kept, and the page carries on.
  p = await phone([], { routes: { 'GET /api/hub': { url: 'https://hub.example/', watch: null } } });
  await settle();
  assert.equal(p.$('#hub').hidden, false);
});
