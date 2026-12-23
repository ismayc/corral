// The Conversation view: the default for a window running Claude, polled from its transcript over the terminal.
const test = require('node:test');
const assert = require('node:assert/strict');
const { mock } = test;
const { phone, win, claude, overview, settle, unloadPage, deferred, goBack, popstate, fire } = require('../helpers/m');

test.afterEach(async () => { await settle(); unloadPage(); mock.timers.reset(); });

const day1 = new Date(2026, 9, 5, 9, 30).getTime();
const day1b = new Date(2026, 9, 5, 10, 15).getTime();
const day2 = new Date(2026, 9, 6, 14, 5).getTime();
const time = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const date = (ms) => new Date(ms).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });

const CONVO = {
  cut: true, claude: 'busy',
  statusLines: ['    ✻ Thinking… (12s)', '      esc to interrupt'],
  items: [
    { who: 'you', text: 'Fix the tests', at: day1 },
    { who: 'claude', text: 'Fixed.', at: day1 + 1000 },
    { who: 'you', text: 'Now commit', at: day1b },
    { who: 'claude', text: 'Committed.' },
    { who: 'you', text: 'Next day', at: day2 },
    { who: 'you', text: 'No time' },
  ],
};
const bubbles = (p) => p.$$('#chat > div').map((d) => [d.className, d.textContent]);
const convoCalls = (p, id = 'a') => p.api.called('GET', `/api/sessions/${id}/conversation`).length;
const visible = (p) => p.window.document.dispatchEvent(new p.window.Event('visibilitychange'));
const A = () => win('a', { claude: claude('idle') });

test('a Claude window opens on the conversation, with a time over each of your prompts and the status lines below', async () => {
  const d = deferred();
  const p = await phone([A()], { routes: { 'GET /api/sessions/a/conversation': () => d.promise } });
  const { ws } = await p.openWin('a');
  assert.equal(p.$('#convo').hidden, false);
  assert.equal(p.$('#viewbtn').hidden, false);
  assert.equal(p.text('#viewbtn'), 'Terminal');
  assert.deepEqual(bubbles(p), [['note', 'Loading…']]);
  assert.equal(p.$('#statusline').hidden, true);
  // The terminal stays connected underneath.
  assert.equal(ws.readyState, 1);
  d.resolve(CONVO);
  await settle();
  assert.deepEqual(bubbles(p), [
    ['note', 'Older messages are not shown.'],
    ['when', `${date(day1)}, ${time(day1)}`],
    ['msg you', 'Fix the tests'],
    ['msg claude md', 'Fixed.'],
    ['when', time(day1b)],
    ['msg you', 'Now commit'],
    ['msg claude md', 'Committed.'],
    ['when', `${date(day2)}, ${time(day2)}`],
    ['msg you', 'Next day'],
    ['msg you', 'No time'],
    ['working', 'Claude is working…'],
  ]);
  assert.equal(p.$('#statusline').hidden, false);
  assert.equal(p.text('#statusline'), '✻ Thinking… (12s)\n  esc to interrupt');
});

test('while Claude works, Chat shows its step and timer from the screen in place of "Claude is working…"', async () => {
  const p = await phone([A()], { routes: { 'GET /api/sessions/a/conversation': { items: [], claude: 'busy', statusLines: [],
    step: { text: 'Compacting conversation…', detail: '6s · ↓ 932 tokens' } } } });
  await p.openWin('a');
  await settle();
  assert.deepEqual(bubbles(p).at(-1), ['working', 'Compacting conversation… 6s · ↓ 932 tokens']);
});

test('a step with no timer shows only its words', async () => {
  const p = await phone([A()], { routes: { 'GET /api/sessions/a/conversation': { items: [], claude: 'busy', statusLines: [],
    step: { text: 'Thinking…', detail: '' } } } });
  await p.openWin('a');
  await settle();
  assert.deepEqual(bubbles(p).at(-1), ['working', 'Thinking…']);
});

test('an empty conversation says nothing has been typed yet and shows no status lines', async () => {
  const p = await phone([A()], { routes: { 'GET /api/sessions/a/conversation': { items: [], claude: 'idle', statusLines: [] } } });
  await p.openWin('a');
  await settle();
  assert.deepEqual(bubbles(p), [['note', 'Nothing typed in this conversation yet.']]);
  assert.equal(p.$('#statusline').hidden, true);
  assert.equal(p.text('#statusline'), '');
});

test('a reply without status lines leaves the status line hidden', async () => {
  const p = await phone([A()], { routes: { 'GET /api/sessions/a/conversation': { items: [{ who: 'you', text: 'hi' }] } } });
  await p.openWin('a');
  await settle();
  assert.deepEqual(bubbles(p), [['msg you', 'hi']]);
  assert.equal(p.$('#statusline').hidden, true);
});

test('a conversation that cannot be read points to the terminal', async () => {
  const p = await phone([A()], { routes: { 'GET /api/sessions/a/conversation': { __reply: true, status: 500, body: { error: 'x' } } } });
  await p.openWin('a');
  await settle();
  assert.deepEqual(bubbles(p), [['note', 'Could not read the conversation. Tap Terminal to see the window.']]);
});

test('a shell opens on the terminal with no Chat button and no conversation', async () => {
  const p = await phone([win('sh')]);
  await p.openWin('sh');
  assert.equal(p.$('#viewbtn').hidden, true);
  assert.equal(p.$('#convo').hidden, true);
  assert.equal(convoCalls(p, 'sh'), 0);
});

test('the conversation is read again every three seconds while the page is visible', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const p = await phone([A()], { routes: { 'GET /api/sessions/a/conversation': { items: [{ who: 'you', text: 'one' }] } } });
  await p.openWin('a');
  await settle();
  assert.equal(convoCalls(p), 1);
  p.api.routes['GET /api/sessions/a/conversation'] = { items: [{ who: 'you', text: 'one' }, { who: 'claude', text: 'two' }] };
  mock.timers.tick(3000);
  await settle();
  assert.equal(convoCalls(p), 2);
  assert.deepEqual(bubbles(p), [['msg you', 'one'], ['msg claude md', 'two']]);
  Object.defineProperty(p.window.document, 'visibilityState', { value: 'hidden', configurable: true });
  mock.timers.tick(3000);
  await settle();
  assert.equal(convoCalls(p), 2);
});

test('a reply that has not changed leaves the conversation as it is', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const p = await phone([A()], { routes: { 'GET /api/sessions/a/conversation': { items: [{ who: 'you', text: 'same' }] } } });
  await p.openWin('a');
  await settle();
  const first = p.$('#chat .msg');
  mock.timers.tick(3000);
  await settle();
  assert.equal(convoCalls(p), 2);
  assert.equal(p.$('#chat .msg'), first);
});

test('new messages scroll into view for a reader at the bottom, but not for one who scrolled up', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let n = 0;
  const p = await phone([A()], { routes: { 'GET /api/sessions/a/conversation': () => ({ items: [{ who: 'you', text: `m${++n}` }] }) } });
  const chat = p.$('#chat');
  let height = 1000;
  Object.defineProperty(chat, 'scrollHeight', { configurable: true, get: () => height });
  Object.defineProperty(chat, 'clientHeight', { configurable: true, get: () => 400 });
  await p.openWin('a');
  await settle();
  assert.equal(chat.scrollTop, 1000);
  chat.scrollTop = 100;
  height = 1100;
  mock.timers.tick(3000);
  await settle();
  assert.equal(p.text('#chat .msg'), 'm2');
  assert.equal(chat.scrollTop, 100);
  chat.scrollTop = 660; // 1100 - 660 - 400 = 40 px from the end
  mock.timers.tick(3000);
  await settle();
  assert.equal(p.text('#chat .msg'), 'm3');
  assert.equal(chat.scrollTop, 1100);
});

test('a file Claude sent shows as its image, which opens at full size, or by name, with the caption', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const shot = { path: '/tmp/s p/shot.png', name: 'shot.png', image: true };
  const sent = (at, caption) => ({ who: 'file', text: 'x', caption, at, files: [shot, { path: '/tmp/n.txt', name: 'n.txt', image: false }] });
  let items = [{ who: 'you', text: 'show me' }, sent('t1', 'The layout'), sent(undefined, '')];
  const p = await phone([A()], { routes: { 'GET /api/sessions/a/conversation': () => ({ items }) } });
  const chat = p.$('#chat');
  let height = 1000;
  Object.defineProperty(chat, 'scrollHeight', { configurable: true, get: () => height });
  Object.defineProperty(chat, 'clientHeight', { configurable: true, get: () => 400 });
  await p.openWin('a');
  await settle();
  assert.deepEqual(bubbles(p), [['msg you', 'show me'], ['msg claude sent', '📎 n.txtThe layout'], ['msg claude sent', '📎 n.txt']]);
  const src = '/api/sessions/a/sent-file?path=%2Ftmp%2Fs%20p%2Fshot.png&v=t1';
  const img = p.$('#chat .sent img');
  assert.deepEqual([img.getAttribute('src'), img.alt, img.parentElement.getAttribute('href'), img.parentElement.target], [src, 'shot.png', src, '']);
  assert.equal(p.$$('#chat .sent img')[1].getAttribute('src'), '/api/sessions/a/sent-file?path=%2Ftmp%2Fs%20p%2Fshot.png&v=');
  // An image that loads grows the conversation; a reader at the bottom stays there.
  height = 1300;
  img.onload();
  assert.equal(chat.scrollTop, 1300);
  // A new message keeps the image already drawn rather than loading it again.
  items = [...items, { who: 'claude', text: 'Done.' }];
  mock.timers.tick(3000);
  await settle();
  assert.equal(p.$('#chat .sent img'), img);
  assert.equal(p.$$('#chat > div').length, 4);
});

test('an image Claude read shows between its messages, loads when near the view, and says so if it cannot be drawn', async () => {
  const items = [{ who: 'claude', text: 'Taking a screenshot.' }, { who: 'shot', text: '', id: 'toolu_1' }, { who: 'claude', text: 'It looks right.' }];
  const p = await phone([A()], { routes: { 'GET /api/sessions/a/conversation': { items } } });
  await p.openWin('a');
  await settle();
  assert.deepEqual(bubbles(p).map((b) => b[0]), ['msg claude md', 'msg claude sent shot', 'msg claude md']);
  const img = p.$('#chat .shot img');
  const src = '/api/sessions/a/sent-file?shot=toolu_1';
  assert.deepEqual([img.getAttribute('src'), img.getAttribute('loading'), img.alt, img.parentElement.getAttribute('href')], [src, 'lazy', 'An image Claude read', src]);
  img.onerror();
  assert.equal(p.text('#chat .shot'), 'This image could not be shown.');
});

test('a tapped image opens at full size over the page, and × or the phone\'s back returns to the conversation', async () => {
  const items = [{ who: 'shot', text: '', id: 'toolu_1' }];
  const p = await phone([A()], { routes: { 'GET /api/sessions/a/conversation': { items } } });
  await p.openWin('a');
  await settle();
  const tap = new p.window.MouseEvent('click', { bubbles: true, cancelable: true });
  p.$('#chat .shot a').dispatchEvent(tap);
  assert.equal(tap.defaultPrevented, true); // the page stays: a Home Screen page has no way back from another
  const view = p.$('#imgview');
  assert.deepEqual([view.querySelector('img').getAttribute('src'), view.querySelector('img').alt], ['/api/sessions/a/sent-file?shot=toolu_1', 'An image Claude read']);
  await goBack(p);
  assert.equal(p.$('#imgview'), null);
  assert.equal(p.$('#convo').hidden, false); // still in the window
  p.$('#chat .shot a').click();
  const popped = popstate(p);
  p.$('#imgview .imgclose').click();
  await popped;
  assert.equal(p.$('#imgview'), null);
  assert.equal(p.$('#convo').hidden, false);
});

test('the full-size image zooms with a pinch about the fingers, moves with one finger, and zooms in or out with a double tap', async () => {
  const p = await phone([A()], { routes: { 'GET /api/sessions/a/conversation': { items: [{ who: 'shot', text: '', id: 'toolu_1' }] } } });
  await p.openWin('a');
  await settle();
  p.$('#chat .shot a').click();
  const area = p.$('#imgview .imgscroll');
  const img = area.querySelector('img');
  // A 400 x 800 screen with a 400 x 300 image fitted in its middle (center 200, 400).
  area.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 800 });
  for (const [el, w, hgt] of [[area, 400, 800], [img, 400, 300]]) {
    Object.defineProperty(el, el === area ? 'clientWidth' : 'offsetWidth', { value: w });
    Object.defineProperty(el, el === area ? 'clientHeight' : 'offsetHeight', { value: hgt });
  }
  const at = (type, id, x, y) => fire(area, `pointer${type}`, { pointerId: id, clientX: x, clientY: y });
  const zoom = () => img.style.transform;
  assert.equal(fire(area, 'gesturestart').defaultPrevented, true); // Safari's page zoom stays out
  // Two fingers 100 px apart spread to 200 px: 2x, with the point under their middle kept under it.
  at('down', 1, 150, 400); at('down', 2, 250, 400);
  at('move', 2, 350, 400);
  assert.equal(zoom(), 'translate(50px, 0px) scale(2)');
  // One finger lifts and the other moves the image, but never past its edge (200 px each way at 2x).
  at('up', 2, 350, 400);
  at('move', 1, 250, 400);
  assert.equal(zoom(), 'translate(150px, 0px) scale(2)');
  at('move', 1, 450, 400);
  assert.equal(zoom(), 'translate(200px, 0px) scale(2)');
  at('move', 9, 0, 0); at('up', 9, 0, 0); // a pointer that never came down changes nothing
  at('up', 1, 450, 400); // not a tap: it moved
  // Pinching in stops at 1x, back in the middle; a cancelled finger ends its part.
  at('down', 1, 100, 400); at('down', 2, 300, 400);
  at('move', 2, 110, 400);
  assert.equal(zoom(), 'translate(0px, 0px) scale(1)');
  at('cancel', 2, 110, 400); at('up', 1, 100, 400);
  // Two fingers on one spot cannot scale; a finger at 1x does not move the image.
  at('down', 1, 10, 10); at('down', 2, 10, 10); at('move', 2, 60, 10); at('up', 1, 10, 10); at('up', 2, 60, 10);
  assert.equal(zoom(), 'translate(0px, 0px) scale(1)');
  // A double tap zooms in 2.5x at the tapped point, and another zooms back out.
  mock.timers.enable({ apis: ['Date'], now: 10000 });
  const tapAt = (x, y, ms = 100) => { mock.timers.tick(ms); at('down', 1, x, y); at('up', 1, x, y); };
  at('down', 1, 300, 500); at('move', 1, 302, 500); at('up', 1, 302, 500); // a tap may wobble a little
  tapAt(302, 500);
  assert.equal(zoom(), 'translate(-153px, 0px) scale(2.5)');
  assert.match(img.style.transition, /transform/);
  tapAt(302, 500); tapAt(302, 500);
  assert.equal(zoom(), 'translate(0px, 0px) scale(1)');
  // Taps too far apart in time or place, a cancelled touch, and a drag are not double taps.
  tapAt(100, 100); tapAt(100, 100, 400); // too slow
  tapAt(300, 300); // too far from the last
  at('down', 1, 300, 300); at('cancel', 1, 300, 300); // would be a double tap, but the touch was cancelled
  tapAt(500, 500, 400);
  at('down', 1, 500, 500); at('move', 1, 540, 500); at('up', 1, 540, 500); // a drag
  assert.equal(zoom(), 'translate(0px, 0px) scale(1)');
  assert.equal(img.style.transition, ''); // a new touch stops the zoom animation
});

test('Terminal hides the conversation, stops reading it, and is remembered; Chat brings it back', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const p = await phone([A()], { routes: { 'GET /api/sessions/a/conversation': { items: [] } } });
  await p.openWin('a');
  await settle();
  p.$('#viewbtn').click();
  assert.equal(p.$('#convo').hidden, true);
  assert.equal(p.text('#viewbtn'), 'Chat');
  assert.equal(p.window.localStorage.getItem('corral.m.view'), '"term"');
  mock.timers.tick(9000);
  await settle();
  assert.equal(convoCalls(p), 1);
  p.$('#viewbtn').click();
  assert.equal(p.$('#convo').hidden, false);
  assert.equal(p.text('#viewbtn'), 'Terminal');
  assert.equal(p.window.localStorage.getItem('corral.m.view'), '"chat"');
  await settle();
  assert.equal(convoCalls(p), 2);
});

test('in Chat the Mac terminal is kept at least 100 columns wide, so Claude Code does not cut its status lines', async () => {
  const p = await phone([A()], { routes: { 'GET /api/sessions/a/conversation': { items: [] } } });
  const { ws, term } = await p.openWin('a');
  assert.equal(ws.url, 'ws://127.0.0.1:18777/ws?id=a&own=1&ev=1&cols=100&rows=24');
  assert.deepEqual(p.sent(ws), [{ t: 'resize', cols: 100, rows: 24 }]);
  // The phone's own width counts only when it is wider.
  term.resize(120, 30);
  assert.deepEqual(p.sent(ws).at(-1), { t: 'resize', cols: 120, rows: 30 });
  term.resize(48, 30);
  assert.deepEqual(p.sent(ws).at(-1), { t: 'resize', cols: 100, rows: 30 });
  // Terminal shows the terminal, so it takes the phone's width; Chat widens it again.
  p.$('#viewbtn').click();
  assert.deepEqual(p.sent(ws).at(-1), { t: 'resize', cols: 48, rows: 30 });
  p.$('#viewbtn').click();
  assert.deepEqual(p.sent(ws).at(-1), { t: 'resize', cols: 100, rows: 30 });
});

test('a remembered Terminal choice opens Claude windows on the terminal', async () => {
  const p = await phone([A()], { storage: { 'corral.m.view': '"term"' } });
  await p.openWin('a');
  assert.equal(p.$('#convo').hidden, true);
  assert.equal(p.$('#viewbtn').hidden, false);
  assert.equal(p.text('#viewbtn'), 'Chat');
  assert.equal(convoCalls(p), 0);
});

test('a refresh that finds the conversation already showing does not reload it', async () => {
  const p = await phone([A()], { routes: { 'GET /api/sessions/a/conversation': { items: [] } } });
  await p.openWin('a');
  await settle();
  visible(p);
  await settle();
  assert.equal(convoCalls(p), 1);
});

test('Claude starting or stopping in the open window switches the view', async () => {
  const p = await phone([win('a')], { routes: { 'GET /api/sessions/a/conversation': { items: [{ who: 'you', text: 'hi' }] } } });
  await p.openWin('a');
  assert.equal(p.$('#convo').hidden, true);
  p.api.routes['GET /api/overview'] = overview(A());
  visible(p);
  await settle();
  assert.equal(p.$('#convo').hidden, false);
  assert.equal(p.$('#viewbtn').hidden, false);
  assert.deepEqual(bubbles(p), [['msg you', 'hi']]);
  p.api.routes['GET /api/overview'] = overview(win('a'));
  visible(p);
  await settle();
  assert.equal(p.$('#convo').hidden, true);
  assert.equal(p.$('#viewbtn').hidden, true);
});

test('a reply that arrives after another window opened is dropped', async () => {
  const d = deferred();
  const p = await phone([A(), win('b')], { routes: { 'GET /api/sessions/a/conversation': () => d.promise } });
  await p.openWin('a');
  p.sw.emit('message', { open: 'b' });
  await settle();
  d.resolve(CONVO);
  await settle();
  assert.equal(p.$('#convo').hidden, true);
  assert.deepEqual(bubbles(p), [['note', 'Loading…']]);
  assert.equal(p.$('#statusline').hidden, true);
});

test('going back to the list stops reading the conversation', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const p = await phone([A()], { routes: { 'GET /api/sessions/a/conversation': { items: [] } } });
  await p.openWin('a');
  await settle();
  await goBack(p, () => mock.timers.tick(1));
  assert.equal(p.$('#home').hidden, false);
  assert.equal(p.$('#convo').hidden, true);
  mock.timers.tick(9000);
  await settle();
  assert.equal(convoCalls(p), 1);
});

test('the view button with no terminal open only changes the remembered choice', async () => {
  const p = await phone([A()], { routes: { 'GET /api/sessions/a/conversation': { items: [] } } });
  p.$('#viewbtn').click();
  assert.equal(p.window.localStorage.getItem('corral.m.view'), '"term"');
  assert.equal(p.$('#convo').hidden, true);
  assert.equal(convoCalls(p), 0);
  await p.openWin('a');
  assert.equal(p.$('#convo').hidden, true);
  assert.equal(p.text('#viewbtn'), 'Chat');
});

// Claude's replies are drawn as Markdown; your prompts stay plain text.
const md = (text) => phone([A()], { routes: { 'GET /api/sessions/a/conversation': () => ({ items: [{ who: 'you', text: '**not bold**' }, { who: 'claude', text }] }) } })
  .then(async (p) => { await p.openWin('a'); await settle(); return p; });
const replyHtml = (p) => p.$('#chat .msg.claude').innerHTML;

test('a reply in Markdown is drawn with headings, emphasis, code, links, and rules; your prompt is not', async () => {
  const p = await md([
    '# Done', '### Summary',
    'Fixed **the `m.js` bug**, *really* and _truly_.', 'See [the docs](https://example.com/a) or https://example.com/b.',
    '', '---', '',
    '```js', 'const a = 1 < 2;', '```',
    '> quoted **text**', '> second',
    'snake_case_name, 2 * 3 * 4, and [a local link](file.md) stay as typed.',
    '<b>not markup</b>',
  ].join('\n'));
  assert.equal(p.$('#chat .msg.you').innerHTML, '**not bold**');
  assert.equal(replyHtml(p), [
    '<h1>Done</h1><h3>Summary</h3>',
    '<p>Fixed <strong>the <code>m.js</code> bug</strong>, <em>really</em> and <em>truly</em>.\nSee ',
    '<a href="https://example.com/a" target="_blank" rel="noopener">the docs</a> or ',
    '<a href="https://example.com/b" target="_blank" rel="noopener">https://example.com/b</a>.</p>',
    '<hr>',
    '<pre><code>const a = 1 &lt; 2;</code></pre>',
    '<blockquote><p>quoted <strong>text</strong>\nsecond</p></blockquote>',
    '<p>snake_case_name, 2 * 3 * 4, and [a local link](file.md) stay as typed.\n&lt;b&gt;not markup&lt;/b&gt;</p>',
  ].join(''));
});

test('a link in a reply asks before it opens', async () => {
  const p = await md('See [the docs](https://example.com/a) or https://example.com/b.');
  const opened = [];
  p.window.open = (...a) => { opened.push(a); };
  const [named, bare] = p.$$('#chat .msg.claude a');
  const e = new p.window.MouseEvent('click', { bubbles: true, cancelable: true });
  named.dispatchEvent(e);
  assert.equal(e.defaultPrevented, true);
  assert.equal(p.sheetTitle(), 'Open this link?');
  assert.equal(p.text('#genbody p.url'), 'https://example.com/a');
  p.button('Cancel').click();
  bare.click();
  p.button('Open in browser').click();
  assert.deepEqual(opened, [['https://example.com/b', '_blank', 'noopener']]);
});

test('lists nest by indent, numbered lists keep their first number, and a code fence left open runs to the end', async () => {
  const p = await md([
    'Steps:', '3. First', '   more of first', '4. Second', '   - a', '   - b', '',
    '     still b', '', '- after', '+ plus', '1. new numbered list', '', '~~~', '# not a heading',
  ].join('\n'));
  assert.equal(replyHtml(p), [
    '<p>Steps:</p>',
    '<ol start="3"><li><p>First\nmore of first</p></li>',
    '<li><p>Second</p><ul><li><p>a</p></li><li><p>b</p><p>still b</p></li></ul></li></ol>',
    '<ul><li><p>after</p></li><li><p>plus</p></li></ul>',
    '<ol start="1"><li><p>new numbered list</p></li></ol>',
    '<pre><code># not a heading</code></pre>',
  ].join(''));
});

test('a table scrolls inside the bubble; a line with a bar but no rule under it is text', async () => {
  const p = await md(['| Rule | Check |', '|:--|--:|', '| `a` | yes |', 'b | no', '', 'x | y'].join('\n'));
  assert.equal(replyHtml(p), [
    '<div class="table"><table><thead><tr><th>Rule</th><th>Check</th></tr></thead>',
    '<tbody><tr><td><code>a</code></td><td>yes</td></tr><tr><td>b</td><td>no</td></tr></tbody></table></div>',
    '<p>x | y</p>',
  ].join(''));
});

test('a reply can end in a list and a blank line', async () => {
  const p = await md('- last\n');
  assert.equal(replyHtml(p), '<ul><li><p>last</p></li></ul>');
});

// Press and hold a `! command` in a reply to copy it for Claude Code's prompt.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const BANGS = ['Run `! zsh ~/run.sh` now, not `!important` or `ls`.', '', '```', '! zsh a.sh', 'echo b', '```', '', '```', 'plain', '```'].join('\n');

test('pressing and holding a ! command in a reply marks it, and lifting copies it', async () => {
  const p = await md(BANGS);
  const bangs = p.$$('#chat .bang');
  assert.deepEqual(bangs.map((b) => [b.tagName, b.textContent]), [['CODE', '! zsh ~/run.sh'], ['PRE', '! zsh a.sh\necho b']]);
  const [inline, block] = bangs;
  fire(inline, 'pointerdown', { clientX: 10, clientY: 10 });
  fire(inline, 'pointermove', { clientX: 14, clientY: 13 });
  await wait(600);
  assert.ok(inline.classList.contains('held'));
  assert.equal(p.clipboard.text, null, 'nothing is copied before the finger lifts');
  fire(inline, 'pointerup');
  await settle();
  assert.ok(!inline.classList.contains('held'));
  assert.equal(p.clipboard.text, '! zsh ~/run.sh');
  assert.equal(p.toast(), 'Copied: ! zsh ~/run.sh');
  fire(block.firstChild, 'pointerdown', { clientX: 10, clientY: 10 });
  await wait(600);
  fire(block, 'pointerup');
  await settle();
  assert.equal(p.clipboard.text, '! zsh a.sh\necho b');
  assert.equal(p.toast(), 'Copied the block.');
});

test('a tap, a drag, a cancel, or a press on other text copies nothing, and a refused copy says to select', async () => {
  const p = await md(BANGS);
  const inline = p.$('#chat .bang');
  const chat = p.$('#chat');
  fire(chat, 'pointermove', { clientX: 50, clientY: 50 });
  fire(inline, 'pointerdown', { clientX: 10, clientY: 10 });
  fire(inline, 'pointerup');
  fire(inline, 'pointerdown', { clientX: 10, clientY: 10 });
  fire(inline, 'pointermove', { clientX: 10, clientY: 30 });
  await wait(600);
  assert.ok(!inline.classList.contains('held'));
  fire(inline, 'pointerup');
  fire(inline, 'pointerdown', { clientX: 10, clientY: 10 });
  await wait(600);
  fire(inline, 'pointercancel');
  assert.ok(!inline.classList.contains('held'));
  fire(inline, 'pointerup');
  fire(p.$$('#chat pre')[1], 'pointerdown', { clientX: 10, clientY: 10 });
  await wait(600);
  fire(chat, 'pointerup');
  await settle();
  assert.equal(p.clipboard.text, null);
});

test('tapping a ! command copies it, and tapping other text copies nothing', async () => {
  const p = await md(BANGS);
  fire(p.$$('#chat pre')[1], 'click');
  fire(p.$('#chat .msg.claude p'), 'click');
  await settle();
  assert.equal(p.clipboard.text, null);
  const [inline, block] = p.$$('#chat .bang');
  fire(inline, 'click');
  await settle();
  assert.equal(p.clipboard.text, '! zsh ~/run.sh');
  assert.equal(p.toast(), 'Copied: ! zsh ~/run.sh');
  fire(block.firstChild, 'click');
  await settle();
  assert.equal(p.clipboard.text, '! zsh a.sh\necho b');
  assert.equal(p.toast(), 'Copied the block.');
});

test('a refused copy opens a sheet whose Copy button tries again, and a second refusal says to select', async () => {
  const p = await md(BANGS);
  const inline = p.$('#chat .bang');
  const refused = async () => {
    fire(inline, 'pointerdown', { clientX: 10, clientY: 10 });
    await wait(600);
    fire(inline, 'pointerup');
    await settle();
    assert.equal(p.$('#gen').hidden, false);
    assert.equal(p.$('#gentitle').textContent, 'Copy this command?');
    assert.equal(p.$('#genbody .ptext').textContent, '! zsh ~/run.sh');
  };
  const button = (name) => p.$$('#genbody button').find((b) => b.textContent === name);
  p.clipboard.fail = true;
  await refused();
  fire(button('Copy'), 'click');
  await settle();
  assert.equal(p.$('#gen').hidden, false, 'the text stays up to select');
  assert.equal(p.toast(), 'Could not copy. Select the text instead.');
  p.clipboard.fail = false;
  fire(button('Copy'), 'click');
  await settle();
  assert.equal(p.$('#gen').hidden, true);
  assert.equal(p.clipboard.text, '! zsh ~/run.sh');
  assert.equal(p.toast(), 'Copied: ! zsh ~/run.sh');
  p.clipboard.fail = true;
  await refused();
  fire(button('Cancel'), 'click');
  assert.equal(p.$('#gen').hidden, true);
});

test('a command whose output Claude Code only draws opens a sheet that reads the screen each second', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let screen = { lines: ['❯ /usage', '  Current week'], panel: true };
  const p = await phone([A(), win('b', { claude: claude('idle') })], { routes: {
    'GET /api/sessions/a/conversation': { items: [] }, 'GET /api/sessions/b/conversation': { items: [] },
    'GET /api/sessions/a/screen': () => screen,
  } });
  const { ws } = await p.openWin('a');
  await settle();
  p.$('#msg').value = ' /usage ';
  p.$('#send').click();
  assert.equal(p.$('#gen').hidden, false);
  assert.equal(p.text('#gentitle'), '/usage');
  assert.equal(p.text('#genbody pre.cmdout'), 'Waiting for Claude Code…');
  mock.timers.tick(1000);
  await settle();
  assert.deepEqual(p.api.called('GET', '/api/sessions/a/screen').map((c) => c.query), [{ cmd: 'usage' }]);
  assert.equal(p.text('#genbody pre.cmdout'), '❯ /usage\n  Current week');
  screen = { lines: [], panel: true };
  mock.timers.tick(1000);
  await settle();
  assert.equal(p.text('#genbody pre.cmdout'), 'Nothing drawn yet.');
  // The keys go to the window; Close sends Esc too, since a panel is open, and stops reading.
  const sent = p.typed(ws).length;
  const btn = (t) => p.$$('#genbody .btns button').find((b) => b.textContent === t);
  btn('↑').click(); btn('↓').click(); btn('Esc').click();
  btn('Close').click();
  assert.deepEqual(p.typed(ws).slice(sent), ['\x1b[A', '\x1b[B', '\x1b', '\x1b']);
  assert.equal(p.$('#gen').hidden, true);
  const reads = p.api.called('GET', '/api/sessions/a/screen').length;
  mock.timers.tick(3000);
  await settle();
  assert.equal(p.api.called('GET', '/api/sessions/a/screen').length, reads);
});

test('the output sheet closes without Esc when no panel is open, says when the screen cannot be read, and stops on its own', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let screen = { lines: ['❯ /context', '  ⎿  Context usage'], panel: false };
  const p = await phone([A(), win('b', { claude: claude('idle') })], { routes: {
    'GET /api/sessions/a/conversation': { items: [] }, 'GET /api/sessions/b/conversation': { items: [] },
    'GET /api/sessions/a/screen': () => screen,
  } });
  const { ws } = await p.openWin('a');
  await settle();
  const send = (t) => { p.$('#msg').value = t; p.$('#send').click(); };
  send('/context');
  mock.timers.tick(1000);
  await settle();
  const sent = p.typed(ws).length;
  p.$$('#genbody .btns button').find((b) => b.textContent === 'Close').click();
  assert.deepEqual(p.typed(ws).slice(sent), []);
  // A failed read says so.
  send('/context');
  screen = { __reply: true, status: 500, body: { error: 'x' } };
  mock.timers.tick(1000);
  await settle();
  assert.equal(p.text('#genbody pre.cmdout'), 'Could not read the window. Tap Terminal to see it.');
  // Closed another way (×), the sheet stops reading at the next second.
  p.$('#genx').click();
  const reads = () => p.api.called('GET', '/api/sessions/a/screen').length;
  const n = reads();
  mock.timers.tick(2000);
  await settle();
  assert.equal(reads(), n);
  // Another sheet in its place stops it too.
  send('/context');
  const n2 = reads();
  p.$('#morebtn').click(); // the window menu takes the sheet
  mock.timers.tick(2000);
  await settle();
  assert.equal(reads(), n2);
  // Ordinary messages and skills open nothing.
  p.$('#genx').click();
  send('/verify'); send('hello /context');
  assert.equal(p.$('#gen').hidden, true);
});

test('a command sent from Terminal opens no output sheet', async () => {
  const p = await phone([A()], { routes: { 'GET /api/sessions/a/conversation': { items: [] } } });
  await p.openWin('a');
  await settle();
  p.$('#viewbtn').click(); // Terminal
  p.$('#msg').value = '/context';
  p.$('#send').click();
  assert.equal(p.$('#gen').hidden, true);
});

test('tool calls show as one folded line that opens to a row per call, and stays open across redraws', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const calls = [
    ['b1', 'Bash', 'Run the tests'], ['b2', 'Bash', ''], ['r1', 'Read', 'm.js'], ['e1', 'Edit', 'm.js'], ['g1', 'Grep', 'TODO'], ['g2', 'Glob', '*.js'],
    ['w1', 'WebFetch', 'x.org'], ['a1', 'Agent', 'Find'], ['s1', 'Skill', 'verify'], ['q1', 'AskUserQuestion', 'Which?'],
    ['m1', 'mcp__claude_ai_Gmail__search_threads', 'subject:x'], ['m2', 'mcp__easel__chart', ''], ['t1', 'TodoWrite', ''], ['n1', 'PushNotification', 'Done'],
  ].map(([id, name, what]) => ({ id, name, what }));
  let items = [{ who: 'tools', text: '', calls }, { who: 'tools', text: '', calls: [calls[2]] }];
  const p = await phone([A()], { routes: { 'GET /api/sessions/a/conversation': () => ({ items }) } });
  await p.openWin('a');
  await settle();
  const heads = () => p.$$('#chat .tools .thead').map((b) => b.textContent);
  assert.deepEqual(heads(), [
    'Ran 2 commands, read 1 file, edited 1 file, ran 2 searches, looked up 1 page, ran 1 agent, used 1 skill, asked 1 question, used 3 other tools, sent 1 notification',
    'Read 1 file',
  ]);
  const group = p.$('#chat .tools');
  assert.equal(group.classList.contains('open'), false);
  group.querySelector('.thead').click();
  assert.equal(group.classList.contains('open'), true);
  assert.deepEqual([...group.querySelectorAll('.tcall')].slice(0, 2).map((b) => b.textContent), ['Bash Run the tests', 'Bash']);
  assert.deepEqual([...group.querySelectorAll('.tcall b')].slice(10, 12).map((b) => b.textContent), ['Gmail search_threads', 'easel chart']);
  // A new message redraws the conversation; the open run stays open, the other stays shut.
  items = [...items, { who: 'claude', text: 'Done.' }];
  mock.timers.tick(3000);
  await settle();
  assert.deepEqual(p.$$('#chat .tools').map((t) => t.classList.contains('open')), [true, false]);
  p.$('#chat .tools .thead').click();
  assert.equal(p.$('#chat .tools').classList.contains('open'), false);
});

test('background agents show as one line under the status lines, and Stop asks the Mac to stop each', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let agents = ['general-purpose · corral · 5% · Task A', 'Explore · corral · Task B'];
  const replies = [{ ok: true, stopped: true }, { __reply: true, status: 409, body: { error: 'x' } }, { ok: true, stopped: false }];
  const p = await phone([A()], { routes: {
    'GET /api/sessions/a/conversation': () => ({ items: [], agents }),
    'POST /api/sessions/a/agents': () => replies.shift(),
  } });
  await p.openWin('a');
  await settle();
  assert.equal(p.$('#agentsbtn').hidden, false);
  assert.equal(p.text('#agentsbtn'), '2 agents in the background ›');
  p.$('#agentsbtn').click();
  assert.equal(p.text('#gentitle'), 'Background agents');
  const rows = () => p.$$('#genbody .agentrow');
  assert.deepEqual(rows().map((r) => r.querySelector('span').textContent), agents);
  const stop = async (i) => { const b = rows()[i].querySelector('button'); b.click(); assert.equal(b.textContent, 'Stopping…'); assert.equal(b.disabled, true); await settle(); return [b.textContent, b.disabled]; };
  assert.deepEqual(await stop(0), ['Stopped', true]);
  assert.deepEqual(p.api.called('POST', '/api/sessions/a/agents')[0].body, { text: agents[0] });
  assert.deepEqual(await stop(1), ['Stop', false]);
  assert.equal(p.toast(), 'Could not stop it. Clear the input box, or answer the open prompt, then try again.');
  assert.deepEqual(await stop(1), ['Not running', true]);
  // One agent, then none.
  agents = ['Plan · x'];
  mock.timers.tick(3000);
  await settle();
  assert.equal(p.text('#agentsbtn'), '1 agent in the background ›');
  agents = undefined;
  mock.timers.tick(3000);
  await settle();
  assert.equal(p.$('#agentsbtn').hidden, true);
});

test('Claude Code\'s suggested prompt shows above the status lines, and a tap puts it in the message box', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let suggestion = 'open the page';
  const p = await phone([A()], { routes: { 'GET /api/sessions/a/conversation': () => ({ items: [], statusLines: ['  mode'], suggestion }) } });
  await p.openWin('a');
  await settle();
  assert.equal(p.$('#suggestbtn').hidden, false);
  assert.equal(p.text('#suggestbtn'), 'Suggested: open the page');
  assert.equal(p.$('#suggestbtn').nextElementSibling.id, 'statusline');
  p.$('#suggestbtn').click();
  assert.equal(p.$('#msg').value, 'open the page');
  assert.equal(p.api.called('POST', '/api/sessions/a/key').length, 0); // nothing sent to Claude yet
  // Gone once Claude Code stops drawing it; a tap then leaves the message box alone.
  suggestion = undefined;
  p.$('#msg').value = 'mine';
  mock.timers.tick(3000);
  await settle();
  assert.equal(p.$('#suggestbtn').hidden, true);
  p.$('#suggestbtn').click();
  assert.equal(p.$('#msg').value, 'mine');
});

test('the suggestion row does nothing outside Chat', async () => {
  const p = await phone([A()], { routes: { 'GET /api/sessions/a/conversation': { items: [] } } });
  p.$('#suggestbtn').click();
  assert.equal(p.$('#msg').value, '');
});

test('the agents button does nothing outside Chat', async () => {
  const p = await phone([A()], { routes: { 'GET /api/sessions/a/conversation': { items: [] } } });
  p.$('#agentsbtn').click();
  assert.equal(p.$('#gen').hidden, true);
});

test('a tapped tool call opens its input and result, says when it still runs or failed, and when it was cut', async () => {
  const replies = {
    b1: { name: 'Bash', input: 'npm test', result: 'ok', error: false, cut: false },
    b2: { name: 'Bash', input: 'false', result: '', error: true, cut: true },
    b3: { name: 'Bash', input: 'sleep 9', result: null, error: false, cut: false },
  };
  const calls = ['b1', 'b2', 'b3', 'b4'].map((id) => ({ id, name: 'Bash', what: id }));
  const p = await phone([A()], { routes: {
    'GET /api/sessions/a/conversation': { items: [{ who: 'tools', text: '', calls }] },
    'GET /api/sessions/a/tool': (r) => replies[r.query.id] || { __reply: true, status: 404, body: { error: 'no' } },
  } });
  await p.openWin('a');
  await settle();
  const open = async (i) => { p.$$('#chat .tcall')[i].click(); await settle(); return p.$$('#genbody .tooldetail > *').map((e) => [e.tagName, e.textContent]); };
  assert.deepEqual(await open(0), [['H4', 'Input'], ['PRE', 'npm test'], ['H4', 'Result'], ['PRE', 'ok']]);
  assert.equal(p.text('#genbody .tooldetail'), 'Inputnpm testResultok'); // no stray text such as "null"
  assert.equal(p.text('#gentitle'), 'Bash');
  assert.deepEqual(await open(1), [['H4', 'Input'], ['PRE', 'false'], ['H4', 'Error'], ['PRE', '(no output)'], ['P', 'Cut short. The terminal has the rest.']]);
  assert.deepEqual(await open(2), [['H4', 'Input'], ['PRE', 'sleep 9'], ['H4', 'Result'], ['P', 'Still running.']]);
  assert.deepEqual(await open(3), [['P', 'Could not read this tool call.']]);
});
