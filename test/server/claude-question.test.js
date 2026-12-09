// Claude Code's question dialog (AskUserQuestion), read from the screen and answered with keys. The
// fixtures are screens captured from Claude Code 2.1.302 on October 17, 2026.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setup, RULE } = require('../helpers/claude');
const { listen } = require('../helpers/server');

const fixture = (name) => fs.readFileSync(path.join(__dirname, '..', 'fixtures', `question-${name}.txt`), 'utf8');
const lines = (name) => fixture(name).split('\n');

test('questionPrompt reads a single-select question, its answers, and their wrapped descriptions', () => {
  const { srv } = setup();
  const q = srv.questionPrompt('x', lines('single'));
  assert.equal(q.text, 'Pick a fruit');
  assert.equal(q.review, false);
  assert.equal(q.multi, false);
  assert.deepEqual(q.options.map((o) => [o.n, o.label]), [['1', 'Apple'], ['2', 'Pear'], ['3', 'Type something.'], ['4', 'Chat about this']]);
  assert.equal(q.options[0].detail, 'A crisp, round fruit with white flesh and thin skin. Apples keep well and are eaten fresh, '
    + 'baked, or pressed into juice. They come in many varieties, from tart green ones to sweet red ones.');
  assert.equal(q.options[2].free, true);
  assert.equal(q.options[3].detail, '');
  assert.equal('checked' in q.options[0], false);
});

test('questionPrompt reads the checkboxes of a multi-select question and leaves out its Submit line', () => {
  const { srv } = setup();
  const q = srv.questionPrompt('x', lines('multi'));
  assert.equal(q.text, 'Pick colors');
  assert.equal(q.multi, true);
  assert.deepEqual(q.options.map((o) => [o.label, o.checked, o.detail]),
    [['Red', false, 'Red'], ['Green', true, 'Green'], ['Blue', false, 'Blue'], ['Type something', false, ''], ['Chat about this', undefined, '']]);
  assert.equal(q.options[3].free, true);
});

test('questionPrompt reads the review screen, which has no footer, keeping its lines apart', () => {
  const { srv } = setup();
  const q = srv.questionPrompt('x', lines('review'));
  assert.equal(q.review, true);
  assert.equal(q.text, 'Review your answers\n\n● Pick a fruit\n→ Apple\n● Pick colors\n→ Green\n\nReady to submit your answers?');
  assert.deepEqual(q.options.map((o) => o.label), ['Submit answers', 'Cancel']);
});

// Captured from Claude Code 2.1.332 on November 26, 2026: the review step has no "Ready to submit your
// answers?" line, and a named rule sits under it. Before the fix the phone's Chat showed nothing.
test('questionPrompt reads a review screen with no "Ready to submit" line and a named rule under it', () => {
  const { srv } = setup();
  const q = srv.questionPrompt('x', lines('review-titled'));
  assert.equal(q.review, true);
  assert.equal(q.text, 'Review your answers\n\n● At the market, what did you try when you could not leave?\n→ Tapped the street, Pressed a button');
  assert.deepEqual(q.options.map((o) => o.label), ['Submit answers', 'Cancel']);
  assert.equal(srv.questionPrompt('x', ['Some text', '❯ 1. Submit answers', '  2. Cancel']), null);
});

// Laid out as Claude Code 2.1.334 draws a question whose answers have previews (December 5, 2026): the
// preview box sits right of the answers, and a notes line under it.
test('questionPrompt cuts the preview box off the answers of a question with previews', () => {
  const { srv } = setup();
  const pad = ' '.repeat(34);
  const q = srv.questionPrompt('x', [RULE, ' ☐ Fit', '', '│ How should it fit?', '',
    '❯ 1. a. Scroll (Recommended)      ┌────────────────────┐',
    '  2. b. Shrink to fit             │ +----------+       │',
    `${pad}│ | Row along|       │`,
    `${pad}└────────────────────┘`, '', `${pad}Notes: press n to add notes`, '', RULE, '  Chat about this', '',
    'Enter to select · ↑/↓ to navigate · n to add notes · Esc to cancel']);
  assert.equal(q.text, 'How should it fit?');
  assert.deepEqual(q.options.map((o) => [o.n, o.label, o.detail]),
    [['1', 'a. Scroll (Recommended)', ''], ['2', 'b. Shrink to fit', '']]);
});

test('questionPrompt joins a question the terminal wrapped, and drops the box border before it', () => {
  const { srv } = setup();
  const q = srv.questionPrompt('x', [RULE, ' ☐ Plan', '', '│ On a joint return, how should the plan treat', '│ it?', '', '❯ 1. One', '  2. Two',
    'Enter to select · ↑/↓ to navigate · Esc to cancel']);
  assert.equal(q.text, 'On a joint return, how should the plan treat it?');
  const top = srv.questionPrompt('x', ['Asked at the top?', '❯ 1. Yes', 'Enter to select · Esc to cancel']);
  assert.equal(top.text, 'Asked at the top?');
});

// Captured from Claude Code 2.1.332 on November 26, 2026 in a named session held at 65x27: the session's
// name sits on a rule under the footer, and "↑ 5 more lines" under the last answer. The phone's Chat got
// no question at all before the fix.
test('questionPrompt reads a question with a named rule under its footer and a more-lines marker', () => {
  const { srv } = setup();
  const q = srv.questionPrompt('x', lines('titled'));
  assert.match(q.text, /^For the connected town \(step 4\), which experience do you want\? Today/);
  assert.deepEqual(q.options.map((o) => o.label), ['Walk straight in (Recommended)', 'Smooth doorways', 'Town from above', 'Type something.', 'Chat about this']);
  assert.equal(q.options[4].detail, '');
  assert.equal(srv.questionPrompt('x', ['Pick?', '❯ 1. Yes', 'Enter to select · Esc to cancel', '─'.repeat(30), '']).options.length, 1);
});

// A 39-column window (a phone) wraps the footer onto two or three lines. Before the fix the question
// came back null, so the phone showed its answers for a moment and then lost them (October 31, 2026).
test('questionPrompt reads a question whose footer a narrow window wrapped', () => {
  const { srv } = setup();
  const q = srv.questionPrompt('x', lines('narrow'));
  assert.equal(q.text, 'Which YouTube TV game should be the first live lookahead test? (The TV would run about 2 minutes behind live.)');
  assert.deepEqual(q.options.map((o) => o.label),
    ['Thunder at Rockets, today 17:30', '76ers at Hornets, today 15:00', 'Mavericks at Spurs, Nov 4 19:30', 'Type something.', 'Chat about this']);
  const three = srv.questionPrompt('x', ['Pick', '❯ 1. A', '  2. B', '', 'Enter to select · Tab/Arrow keys to',
    'navigate · ctrl+g to edit in VS Code ·', 'Esc to cancel']);
  assert.deepEqual(three.options.map((o) => o.label), ['A', 'B']);
  assert.equal(srv.questionPrompt('x', ['Pick', '❯ 1. A', 'Enter to select', '', 'Esc to cancel']), null);
});

test('questionPrompt is null with no dialog, no answer 1, or a review line under its answers', () => {
  const { srv } = setup();
  assert.equal(srv.questionPrompt('x', ['❯ ', 'Esc to cancel']), null);
  assert.equal(srv.questionPrompt('x', ['Pick', '  2. B', 'Enter to select · Esc to cancel']), null);
  assert.equal(srv.questionPrompt('x', ['❯ 1. Old', 'Ready to submit your answers?']), null);
  assert.equal(srv.questionPrompt('x', ['❯ 1. Submit answers']), null);
});

test('questionPrompt reads the window screen itself, and is null when it cannot', () => {
  const c = setup();
  const s = c.open('a');
  c.screen(s, fixture('single'));
  assert.equal(c.srv.questionPrompt(s.id).options.length, 4);
  c.tmux.fail.add('capture-pane');
  assert.equal(c.srv.questionPrompt(s.id), null);
});

test('questionKey changes with the question but not with how its words wrap', () => {
  const { srv } = setup();
  const claude = { sessionId: 'abc', since: 5 };
  const k = srv.questionKey(claude, { text: 'Pick a\nfruit' });
  assert.equal(k, srv.questionKey(claude, { text: 'Pick a fruit' }));
  assert.notEqual(k, srv.questionKey(claude, { text: 'Pick colors' }));
  assert.notEqual(k, srv.questionKey({ sessionId: 'abc', since: 6 }, { text: 'Pick a fruit' }));
});

function asking(screen = 'single') {
  const c = setup();
  const s = c.open('asker');
  const sessionId = c.claude(s, { status: 'waiting', waitingFor: 'input needed', statusUpdatedAt: 77 });
  c.screen(s, fixture(screen));
  const key = () => c.srv.questionKey({ sessionId, since: 77 }, c.srv.questionPrompt(s.id));
  return { c, s, key, target: `wt-${s.id}` };
}

test('answerQuestion types the chosen number, and Esc for Cancel', () => {
  const { c, s, key, target } = asking();
  assert.deepEqual(c.srv.answerQuestion(s, '2', key()), { status: 200, ok: true });
  assert.deepEqual(c.srv.answerQuestion(s, 'deny', key()), { status: 200, ok: true });
  assert.deepEqual(c.tmux.keys, [{ target, keys: ['-l', '2'] }, { target, keys: ['Escape'] }]);
});

test('answerQuestion types the number of "Type something", then the words on one line, then Enter', () => {
  const { c, s, key, target } = asking();
  assert.deepEqual(c.srv.answerQuestion(s, '3', key(), '  a quick\nfox '), { status: 200, ok: true });
  assert.deepEqual(c.tmux.keys, [{ target, keys: ['-l', '3'] }, { target, keys: ['-l', 'a quick fox'] }, { target, keys: ['Enter'] }]);
});

test('answerQuestion refuses "Type something" with no words', () => {
  const { c, s, key } = asking();
  for (const text of [undefined, '   ', 5]) assert.deepEqual(c.srv.answerQuestion(s, '3', key(), text), { status: 400, error: 'type your answer first' });
  assert.deepEqual(c.tmux.keys, []);
});

test('answerQuestion toggles and moves on from a multi-select question, but leaves its own answer to the terminal', () => {
  const { c, s, key, target } = asking('multi');
  assert.deepEqual(c.srv.answerQuestion(s, '1', key()), { status: 200, ok: true });
  assert.deepEqual(c.srv.answerQuestion(s, 'next', key()), { status: 200, ok: true });
  assert.deepEqual(c.srv.answerQuestion(s, '4', key(), 'teal'), { status: 400, error: 'type your own answer in the terminal' });
  assert.deepEqual(c.tmux.keys, [{ target, keys: ['-l', '1'] }, { target, keys: ['Right'] }]);
});

test('answerQuestion refuses Next on a single-select question and a number it does not offer', () => {
  const { c, s, key } = asking();
  for (const choice of ['next', '9']) assert.deepEqual(c.srv.answerQuestion(s, choice, key()), { status: 400, error: 'that is not one of the answers' });
  assert.deepEqual(c.tmux.keys, []);
});

test('answerQuestion refuses a key for another question, a closed dialog, and an unreadable screen', () => {
  const { c, s, key } = asking();
  const k = key();
  c.screen(s, fixture('multi'));
  assert.deepEqual(c.srv.answerQuestion(s, '1', k), { status: 409, error: 'Claude is asking something else now. Look again before answering.' });
  c.screen(s, 'Claude is working...');
  assert.deepEqual(c.srv.answerQuestion(s, '1', k), { status: 409, error: 'could not read the question on the screen' });
  c.claude(s, { status: 'busy' });
  assert.deepEqual(c.srv.answerQuestion(s, '1', k), { status: 409, error: 'no question is open in this window' });
  assert.deepEqual(c.tmux.keys, []);
});

test('overview gives a window with an open question the question and its key, and no permission prompt', () => {
  const { c, s, key } = asking();
  const row = c.srv.overview().find((r) => r.id === s.id);
  assert.equal(row.prompt, null);
  assert.equal(row.askKey, null);
  assert.equal(row.question.key, key());
  assert.equal(row.question.text, 'Pick a fruit');
  c.screen(s, 'nothing asked');
  assert.equal(c.srv.overview().find((r) => r.id === s.id).question, null);
});

// Real screens from October 31, 2026, in a 39x29 window: a long question lost its first answers off the
// top of the screen, and its footer wrapped between "Esc" and "to cancel".
test('questionPrompt reads a footer wrapped at any word, and is null when answer 1 is cut off', () => {
  const { srv } = setup();
  const q = srv.questionPrompt('x', ['Pick', '❯ 1. A', '  2. B', '', 'Enter to select · ↑/↓ to navigate · Esc', 'to cancel']);
  assert.deepEqual(q.options.map((o) => o.label), ['A', 'B']);
  assert.equal(srv.questionPrompt('x', lines('cut')), null);
});

// Color codes as Claude Code drew them on October 31, 2026: the selected label in 153, descriptions in 246.
test('questionPrompt with the styled screen keeps a wrapped label whole and drops link codes', () => {
  const { srv } = setup();
  const styled = lines('styled');
  const q = srv.questionPrompt('x', null, styled);
  assert.deepEqual(q.options.slice(0, 2).map((o) => [o.label, o.detail]), [
    ['Thunder at Rockets, today 17:30 (Recommended)', 'NBA TV, Saturday.'],
    ['76ers at Hornets, today 15:00 at the Spectrum Center', 'NBA TV, later. See nba.com for more.']]);
  assert.equal(q.options[2].free, true);
  // A plain screen (no color codes) reads as before: the wrapped part goes into the description.
  const plain = srv.questionPrompt('x', styled.map((l) => l.replace(/\x1b\[[0-9;]*m|\x1b\][^\x1b]*\x1b\\/g, '')));
  assert.equal(plain.options[0].detail, '(Recommended) NBA TV, Saturday.');
  // A number with its own color codes before the dot gives no label color; an uncolored next line then
  // still joins the label.
  const odd = srv.questionPrompt('x', null, ['Pick', '\x1b[1m1\x1b[22m. A', '  rest of A', '  \x1b[2mabout A\x1b[22m',
    'Enter to select · Esc to cancel']);
  assert.deepEqual([odd.options[0].label, odd.options[0].detail], ['A rest of A', 'about A']);
});

test('overview reads the question from the styled screen', async () => {
  const { c, s } = asking('single');
  c.tmux.sessions.get(`wt-${s.id}`).screen = fixture('styled');
  assert.equal(c.srv.overview().find((r) => r.id === s.id).question.options[0].label, 'Thunder at Rockets, today 17:30 (Recommended)');
  assert.ok(c.tmux.calls.some((a) => a.includes('capture-pane') && a.includes('-e')));
});

test('overview holds a small window at 100x50 while a question is open, then gives it back to its clients', () => {
  const { c, s, target } = asking('cut');
  const win = () => c.tmux.sessions.get(target);
  c.srv.overview();
  assert.deepEqual([win().width, win().height, win().options['window-size']], [100, 50, 'manual']);
  // Every poll while the question is open leaves the held size alone: a phone that types or resizes does not
  // win it back, so the answers stay put.
  const resizes = () => c.tmux.calls.filter((a) => a[0] === 'resize-window').length;
  c.srv.overview();
  assert.equal(resizes(), 1);
  c.claude(s, { status: 'idle', statusUpdatedAt: 78 });
  c.srv.overview();
  assert.equal('window-size' in win().options, false);
  assert.equal(s.grown, false);
});

test('overview grows only the short side, leaves a big window alone, and survives tmux failing', () => {
  const short = asking('single');
  short.c.tmux.sessions.get(short.target).width = 160;
  short.c.tmux.sessions.get(short.target).height = 9; // as the phone left tv-game-starter: one answer showed
  short.c.srv.overview();
  assert.deepEqual([short.c.tmux.sessions.get(short.target).width, short.c.tmux.sessions.get(short.target).height], [160, 50]);
  const big = asking('single');
  Object.assign(big.c.tmux.sessions.get(big.target), { width: 120, height: 60 });
  big.c.srv.overview();
  assert.equal(big.c.tmux.calls.some((a) => a[0] === 'resize-window'), false);
  const fails = asking('single');
  fails.c.tmux.fail.add('resize-window');
  fails.c.tmux.fail.add('set-option');
  fails.c.tmux.fail.add('list-clients');
  fails.c.srv.overview();
  assert.equal(fails.s.grown, 'phone');
  fails.c.claude(fails.s, { status: 'idle', statusUpdatedAt: 78 });
  fails.c.srv.overview();
  assert.equal(fails.s.grown, false);
});

test('overview holds the window at the biggest roomy client, so the Mac page sees the whole question', () => {
  // As tally on October 31, 2026: the Mac page's 96x29 view of a window held at 100x50 showed no answers.
  const mac = asking('single');
  Object.assign(mac.c.tmux.sessions.get(mac.target), { width: 39, height: 60, clients: [[39, 60], [96, 29], [90, 30], [200, 20]] });
  mac.c.srv.overview();
  const w = mac.c.tmux.sessions.get(mac.target);
  assert.deepEqual([w.width, w.height, w.options['window-size']], [96, 29, 'manual']);
  // The Mac page's own client counts at any size while the page shows the window, as nfl-survivor's 63x27
  // view on November 1, 2026; with no page open, the same client counts only when roomy.
  const small = asking('single');
  const sw = small.c.tmux.sessions.get(small.target);
  Object.assign(sw, { width: 39, height: 60, clients: [[39, 60], [63, 27, small.s.pty.pid]] });
  small.s.clients.add({ readyState: 1, send() {} });
  small.c.srv.overview();
  assert.deepEqual([sw.width, sw.height, sw.options['window-size']], [63, 27, 'manual']);
  // Polls with the same Mac view leave the hold alone; a bigger Mac view moves it.
  const resizes = () => small.c.tmux.calls.filter((a) => a[0] === 'resize-window').length;
  small.c.srv.overview();
  assert.equal(resizes(), 1);
  sw.clients = [[39, 60], [90, 40, small.s.pty.pid]];
  small.c.srv.overview();
  assert.deepEqual([sw.width, sw.height, resizes()], [90, 40, 2]);
  const closed = asking('single');
  closed.c.tmux.sessions.get(closed.target).clients = [[63, 27, closed.s.pty.pid]];
  closed.c.srv.overview();
  assert.deepEqual([closed.c.tmux.sessions.get(closed.target).width, closed.c.tmux.sessions.get(closed.target).height], [100, 50]);
  // The page connects after the question opened (as after a server restart): the hold moves to its view.
  closed.s.clients.add({ readyState: 1, send() {} });
  closed.c.srv.overview();
  assert.deepEqual([closed.c.tmux.sessions.get(closed.target).width, closed.c.tmux.sessions.get(closed.target).height], [63, 27]);
  // Phones alone still get QUESTION_SIZE.
  const phones = asking('single');
  phones.c.tmux.sessions.get(phones.target).clients = [[39, 60], [160, 9]];
  phones.c.srv.overview();
  assert.deepEqual([phones.c.tmux.sessions.get(phones.target).width, phones.c.tmux.sessions.get(phones.target).height], [100, 50]);
});

// attendance-study on November 30, 2026: the window was held at its Mac view's 35x17, answer 1 was off the
// top ("↑ 20 more lines"), and Chat showed no answers. At 100x50 the whole dialog was read.
test('questionPrompt reads the tabs dialog drawn at 100x50, and is null for its 35x17 screen', () => {
  const { srv } = setup();
  assert.equal(srv.questionPrompt('x', lines('mac-cut')), null);
  const q = srv.questionPrompt('x', lines('tabs-grown'));
  assert.equal(q.text, 'Part A: which fruit should go in the bowl first, so the colors and the taste build up from the bottom of the bowl?');
  assert.deepEqual(q.options.map((o) => o.label), ['Apple (Recommended)', 'Banana', 'Both', 'Type something.', 'Chat about this']);
  assert.equal(q.options[0].detail, 'A red fruit with a crisp bite. Easy to cut into slices, and it stays fresh for a long time in the bowl.');
  assert.equal(q.options[3].free, true);
});

// A Mac view on the window, as the Mac page's own client (s.pty) at the given size.
function macView(t, cols, rows) {
  const w = t.c.tmux.sessions.get(t.target);
  Object.assign(w, { width: cols, height: rows, clients: [[cols, rows, t.s.pty.pid]] });
  t.s.clients.add({ readyState: 1, send() {} });
  return w;
}

test('a question the Mac view cuts grows the window on the second poll, holds it, and gives it back after', () => {
  const t = asking('mac-cut');
  const w = macView(t, 35, 17);
  const resizes = () => t.c.tmux.calls.filter((a) => a[0] === 'resize-window').length;
  const row = () => t.c.srv.overview().find((r) => r.id === t.s.id);
  // The first unreadable poll holds the Mac view's size: a screen Claude Code is still drawing does not grow it.
  assert.equal(row().question, null);
  assert.deepEqual([w.width, w.height, w.options['window-size']], [35, 17, 'manual']);
  // The second grows it: QUESTION_SIZE is more than the 17 rows plus the 20 hidden ones.
  row();
  assert.deepEqual([w.width, w.height, t.s.cut], [100, 50, 50]);
  // Claude Code redraws the whole dialog, and Chat reads it; the Mac view does not take the window back.
  w.screen = fixture('tabs-grown');
  assert.deepEqual(row().question.options.map((o) => o.n), ['1', '2', '3', '4', '5']);
  row();
  assert.deepEqual([w.width, w.height, resizes()], [100, 50, 2]);
  // A bigger Mac view still moves the hold, which keeps the rows the question needs.
  w.clients = [[90, 30, t.s.pty.pid]];
  row();
  assert.deepEqual([w.width, w.height], [100, 50]);
  w.clients = [[160, 60, t.s.pty.pid]];
  row();
  assert.deepEqual([w.width, w.height], [160, 60]);
  // The question closes: the window goes back to its clients, and the next question starts afresh.
  t.c.claude(t.s, { status: 'idle', statusUpdatedAt: 78 });
  row();
  assert.deepEqual([w.options['window-size'], t.s.grown, t.s.cut, t.s.unread], [undefined, false, 0, 0]);
});

test('a dialog still cut at 100x50 grows by its hidden lines, once the window has them, up to 120 rows', () => {
  const t = asking('mac-cut');
  const w = t.c.tmux.sessions.get(t.target);
  Object.assign(w, { width: 100, height: 50 });
  w.screen = fixture('mac-cut').replace('20 more lines', '30 more lines');
  t.c.srv.overview();
  assert.equal(t.s.grown, 'phone');
  t.c.srv.overview();
  assert.deepEqual([w.width, w.height, t.s.cut], [100, 82, 82]);
  // Still cut (this fake screen never redraws): it grows again from its new rows, and stops at 120.
  t.c.srv.overview();
  assert.deepEqual([w.height, t.s.cut], [114, 114]);
  t.c.srv.overview();
  assert.deepEqual([w.height, t.s.cut], [120, 120]);
  t.c.srv.overview();
  assert.equal(t.c.tmux.calls.filter((a) => a[0] === 'resize-window').length, 3);
  // A window not yet at the rows asked for (the resize did not take) is not asked for more.
  Object.assign(w, { height: 90 });
  t.c.srv.overview();
  assert.equal(t.s.cut, 120);
});

test('an unreadable screen grows nothing on one poll, or in a roomy Mac view with no more-lines marker', () => {
  // One unreadable poll, then a readable one: the count starts again.
  const once = asking('mac-cut');
  const ow = macView(once, 35, 17);
  once.c.srv.overview();
  ow.screen = fixture('single');
  once.c.srv.overview();
  ow.screen = fixture('mac-cut');
  once.c.srv.overview();
  assert.deepEqual([ow.width, ow.height, once.s.unread, once.s.cut], [35, 17, 1, undefined]);
  // A 120x40 Mac view with a screen Corral cannot read and no sign of a cut: the Mac view keeps the window,
  // since growing it would hide the answers there (as the 96x29 view of 100x50 did on October 31, 2026).
  const roomy = asking('mac-cut');
  const rw = macView(roomy, 120, 40);
  rw.screen = 'Pick\n  2. B\nEnter to select · Esc to cancel';
  roomy.c.srv.overview();
  roomy.c.srv.overview();
  roomy.c.srv.overview();
  assert.deepEqual([rw.width, rw.height, roomy.s.cut], [120, 40, undefined]);
  // A short window with no marker (as tv-game-starter's 160x9, one answer shown) grows to QUESTION_SIZE rows.
  const short = asking('mac-cut');
  const sw = macView(short, 160, 9);
  sw.screen = 'Pick\n❯ 2. B\nEnter to select · Esc to cancel';
  short.c.srv.overview();
  short.c.srv.overview();
  assert.deepEqual([sw.width, sw.height, short.s.cut], [160, 50, 50]);
  // tmux failing while it reads the size changes nothing and throws nothing.
  const fails = asking('mac-cut');
  fails.c.srv.overview();
  fails.c.tmux.fail.add('display-message');
  fails.c.tmux.fail.add('list-clients');
  assert.doesNotThrow(() => fails.c.srv.overview());
});

// jasmin-etsy on December 6, 2026: a question with 4 long answers did not fit the 91x25 Mac view.
test('overview marks a question the Mac view cuts: a more-lines marker, or a window held bigger than the view', () => {
  const row = (t) => t.c.srv.overview().find((r) => r.id === t.s.id).question;
  const fits = asking('single');
  macView(fits, 63, 27);
  assert.equal(row(fits).cut, false);
  const marked = asking('titled');
  macView(marked, 91, 25);
  assert.equal(row(marked).cut, true);
  // fitQuestion held the window taller than the view, for the phone's Chat.
  const held = asking('single');
  const hw = macView(held, 63, 27);
  held.s.cut = 50;
  assert.equal(row(held).cut, true);
  assert.deepEqual([hw.width, hw.height], [100, 50]);
  // No Mac page on the window, the page's client not listed, or tmux failing: not cut.
  const none = asking('single');
  assert.equal(row(none).cut, false);
  const other = asking('single');
  macView(other, 63, 27).clients = [[200, 80]];
  assert.equal(row(other).cut, false);
  const fails = asking('single');
  macView(fails, 63, 27);
  fails.c.srv.overview();
  fails.c.tmux.fail.add('list-clients');
  assert.equal(row(fails).cut, false);
});

test('GET /prompt returns the open question, and POST /answer with question: true answers it', async () => {
  const { c, s, key } = asking();
  const h = await listen(c.srv);
  try {
    const got = (await h.request('GET', `/api/sessions/${s.id}/prompt`)).json;
    assert.equal(got.prompt, null);
    assert.equal(got.question.key, key());
    const r = await h.request('POST', `/api/sessions/${s.id}/answer`, { body: { question: true, choice: '3', key: key(), text: 'kiwi' } });
    assert.deepEqual([r.status, r.json], [200, { ok: true }]);
    assert.deepEqual(c.tmux.keys.map((k) => k.keys), [['-l', '3'], ['-l', 'kiwi'], ['Enter']]);
    // Without question: true the answer is for a permission prompt, and there is none.
    const p = await h.request('POST', `/api/sessions/${s.id}/answer`, { body: { choice: '1', key: key() } });
    assert.deepEqual([p.status, p.json], [409, { error: 'no permission prompt is open in this window' }]);
    assert.equal(c.tmux.keys.length, 3);
  } finally { await h.close(); }
});

test('a description line that starts with a number is no answer, and a scrolled answer keeps its number', () => {
  const { srv } = setup();
  const q = srv.questionPrompt('x', ['Pick a step', '❯ 1. Check', '     1. Run tests first, then lint.', '  2. Ship',
    '↓ 3. Wait', 'Enter to select · Esc to cancel']);
  assert.deepEqual(q.options.map((o) => [o.n, o.label]), [['1', 'Check'], ['2', 'Ship'], ['3', 'Wait']]);
  assert.equal(q.options[0].detail, '1. Run tests first, then lint.');
});

// Captured from Claude Code 2.1.339 on December 7, 2026, in a scratch folder: the footer starts with the
// arrows, the answers sit 2 columns further in, the row over the question reads "Ask · <header>" or
// "Ask  Fruit   Colors   Submit", and the free answer reads "Type something else". Before the fix every one of
// these read as no question, so a mail-triager question showed in neither the phone's Chat nor the Mac panel.
test('questionPrompt reads the questions of Claude Code 2.1.339', () => {
  const { srv } = setup();
  const single = srv.questionPrompt('x', lines('339-single'));
  assert.equal(single.text, 'Which plan should I follow?');
  assert.deepEqual(single.options.map((o) => [o.n, o.label, o.detail, Boolean(o.free)]),
    [['1', 'Plan A', 'the fast one', false], ['2', 'Plan B', 'the careful one', false], ['3', 'Type something else', '', true]]);
  assert.equal(single.review, false);
  const tabs = srv.questionPrompt('x', lines('339-tabs'));
  assert.equal(tabs.text, 'Which fruit do you like?');
  assert.deepEqual(tabs.options.map((o) => o.label), ['Apple', 'Banana', 'Cherry', 'Type something else']);
  // A multi-select question has "Space to toggle" in place of "Enter to select", and "Next" under its answers.
  const multi = srv.questionPrompt('x', lines('339-multi'));
  assert.equal(multi.text, 'Which colors?');
  assert.equal(multi.multi, true);
  assert.deepEqual(multi.options.map((o) => [o.label, o.checked, o.detail]), [['Red', true, 'warm primary color'],
    ['Green', false, 'cool color of leaves'], ['Blue', true, 'cool primary color'], ['Type something else', false, '']]);
  // The box of "Type something else", open: its footer says "Enter to submit".
  assert.deepEqual(srv.questionPrompt('x', lines('339-free')).options.map((o) => o.n), ['1', '2', '3']);
  // In 39 columns the footer is short, and the wrapped question has a border two columns in.
  const narrow = srv.questionPrompt('x', lines('339-narrow'));
  assert.equal(narrow.text, 'Which fruit do you like best of all the fruit in the store today?');
  assert.deepEqual(narrow.options.map((o) => o.label), ['Apple', 'Banana', 'Type something else']);
});

test('questionPrompt reads the review step of Claude Code 2.1.339, which has a footer, one line per answer', () => {
  const { srv } = setup();
  for (const q of [srv.questionPrompt('x', lines('339-review')), srv.questionPrompt('x', null, lines('339-review-styled'))]) {
    assert.equal(q.review, true);
    assert.equal(q.text, 'Fruit: Banana\nColors: Red, Blue');
    assert.deepEqual(q.options.map((o) => o.label), ['Submit answers', 'Cancel']);
  }
  // Answers that happen to read "Submit answers" and "Cancel", with no tab row over them, are a question.
  const plain = srv.questionPrompt('x', ['Send it?', '❯ 1. Submit answers', '  2. Cancel', '↑/↓ to navigate · Enter to select · Esc to cancel']);
  assert.equal(plain.review, false);
  assert.equal(plain.text, 'Send it?');
});

// Claude Code 2.1.340 (December 8, 2026) footer on a multi-select question with the cursor on Next, or with words
// of your own typed in: "Enter to confirm". The screens are shaped on real ones from a scratch session that day.
test('questionPrompt reads a 2.1.340 multi-select question whose footer says Enter to confirm', () => {
  const { srv } = setup();
  const next = srv.questionPrompt('x', lines('340-confirm-next'));
  assert.equal(next.text, 'Which drinks?');
  assert.equal(next.multi, true);
  assert.deepEqual(next.options.map((o) => [o.label, o.checked]), [['Tea', false], ['Coffee', true], ['Water', false], ['Type something else', false]]);
  const typed = srv.questionPrompt('x', lines('340-confirm-typed'));
  assert.deepEqual(typed.options.map((o) => o.label), ['Tea', 'Coffee', 'Water', 'Milk please']);
});
