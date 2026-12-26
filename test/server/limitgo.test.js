// "continue" after a plan limit resets: reading the stop from a transcript, working out the reset time from
// its words, and the watcher typing the word once (lib/limitgo.js and server.js runLimitGo).
const test = require('node:test');
const assert = require('node:assert/strict');
const { mock } = require('node:test');
const lg = require('../../lib/limitgo');
const { setup } = require('../helpers/claude');

const PHX = 'America/Phoenix';
const T = (iso) => Date.parse(iso);
const stopLine = (text, timestamp = '2026-11-28T20:30:19.355Z', extra = {}) => JSON.stringify({
  type: 'assistant', timestamp, isApiErrorMessage: true, error: 'rate_limit',
  message: { role: 'assistant', content: [{ type: 'text', text }] }, ...extra,
});
const SEEN = "You've hit your monthly spend limit · your 5-hour limit resets 2pm (America/Phoenix)";
const userLine = JSON.stringify({ type: 'user', message: { role: 'user', content: 'continue' } });

test.afterEach(() => mock.restoreAll());

test('limitStop finds a rate_limit error as the last entry, passing over other kinds of line', () => {
  const at = T('2026-11-28T20:30:19.355Z');
  assert.deepEqual(lg.limitStop([userLine, stopLine(SEEN)]), { at, text: SEEN });
  const after = [JSON.stringify({ type: 'system', subtype: 'turn_duration' }), '{not json', '', JSON.stringify({ type: 'ai-title', title: 'x' })];
  assert.deepEqual(lg.limitStop([stopLine(SEEN), ...after]), { at, text: SEEN });
  assert.equal(lg.limitStop([stopLine(SEEN), userLine]), null, 'something was sent after it');
  assert.equal(lg.limitStop([stopLine(SEEN, undefined, { error: 'server_error' })]), null, 'another error');
  assert.equal(lg.limitStop([stopLine(SEEN, undefined, { isApiErrorMessage: false })]), null, 'a plain reply');
  assert.equal(lg.limitStop([stopLine(SEEN, 'not a time')]), null);
  assert.equal(lg.limitStop([]), null);
  const odd = JSON.stringify({ type: 'assistant', timestamp: '2026-11-28T20:30:19Z', isApiErrorMessage: true, error: 'rate_limit', message: { content: [null, { type: 'image' }, { text: 'resets 3pm' }] } });
  assert.deepEqual(lg.limitStop([odd]), { at: T('2026-11-28T20:30:19Z'), text: '  resets 3pm' });
  const bare = JSON.stringify({ type: 'assistant', timestamp: '2026-11-28T20:30:19Z', isApiErrorMessage: true, error: 'rate_limit' });
  assert.deepEqual(lg.limitStop([bare]), { at: T('2026-11-28T20:30:19Z'), text: '' });
});

test('resetTime reads the words seen on November 26 and 28, 2026', () => {
  assert.equal(lg.resetTime(SEEN, T('2026-11-28T20:30:19Z'), 'UTC'), T('2026-11-28T21:00:00Z'));
  assert.equal(lg.resetTime('your 5-hour limit resets 10:20am (America/Phoenix)', T('2026-11-26T17:18:35Z'), 'UTC'), T('2026-11-26T17:20:00Z'));
});

test('resetTime takes the next such time: later today, else tomorrow; 12am and 12pm; the given zone, else tz', () => {
  const at = T('2026-11-28T21:00:00Z'); // 2pm in Phoenix
  assert.equal(lg.resetTime('resets 2pm', at, PHX), T('2026-11-29T21:00:00Z'), 'the same minute is the next day');
  assert.equal(lg.resetTime('resets 3pm', at, PHX), T('2026-11-28T22:00:00Z'));
  assert.equal(lg.resetTime('resets 1pm', at, PHX), T('2026-11-29T20:00:00Z'));
  assert.equal(lg.resetTime('resets 12am', at, PHX), T('2026-11-29T07:00:00Z'));
  assert.equal(lg.resetTime('resets 12pm', at, PHX), T('2026-11-29T19:00:00Z'));
  assert.equal(lg.resetTime('resets 4PM (UTC)', at, PHX), T('2026-11-29T16:00:00Z'));
  assert.equal(lg.resetTime('resets 2pm (Not/AZone)', at, PHX), null);
  assert.equal(lg.resetTime('limit reached', at, PHX), null);
  assert.equal(lg.resetTime(undefined, at, PHX), null);
});

test('resetTime counts a named weekday, and holds the zone\'s clock across a change to daylight saving time', () => {
  const thu = T('2026-12-24T19:00:00Z'); // Thursday noon in Phoenix
  assert.equal(lg.resetTime('weekly limit resets Tue 3am', thu, PHX), T('2026-12-29T10:00:00Z'));
  const tue = (h) => T(`2026-12-29T${String(h + 7).padStart(2, '0')}:00:00Z`); // Tuesday h o'clock in Phoenix
  assert.equal(lg.resetTime('resets Tuesday 3am', tue(1), PHX), tue(3), 'later the same day');
  assert.equal(lg.resetTime('resets tue 3am', tue(5), PHX), T('2027-01-05T10:00:00Z'), 'gone by: next week');
  assert.equal(lg.resetTime('resets Sat 1am', thu, PHX), T('2026-12-26T08:00:00Z'));
  // New York moves its clocks at 2am on March 8, 2026: 3am that day is 07:00 UTC, not 08:00.
  assert.equal(lg.resetTime('resets 3am (America/New_York)', T('2026-03-08T04:00:00Z'), 'UTC'), T('2026-03-08T07:00:00Z'));
  // And back at 2am on November 1, 2026: 3am that day is 08:00 UTC.
  assert.equal(lg.resetTime('resets 3am (America/New_York)', T('2026-11-01T03:30:00Z'), 'UTC'), T('2026-11-01T08:00:00Z'));
});

test('dueAt adds the margin to the words\' time, else to the limits strip\'s reset for the limit named', () => {
  const at = T('2026-11-28T20:30:00Z');
  assert.equal(lg.dueAt({ at, text: SEEN }, 'UTC', null), T('2026-11-28T21:00:00Z') + lg.MARGIN);
  const limits = { items: [{ key: 'five', resetsAt: at + 3600000 }, { key: 'week', resetsAt: at + 7200000 }] };
  assert.equal(lg.dueAt({ at, text: 'your 5-hour limit is used' }, 'UTC', limits), at + 3600000 + lg.MARGIN);
  assert.equal(lg.dueAt({ at, text: 'your weekly limit is used' }, 'UTC', limits), at + 7200000 + lg.MARGIN);
  assert.equal(lg.dueAt({ at, text: 'used' }, 'UTC', { items: [{ key: 'five', resetsAt: at - 1 }] }), null, 'a reset before the stop is an old one');
  assert.equal(lg.dueAt({ at, text: 'used' }, 'UTC', { items: [{ key: 'week', resetsAt: at + 1 }] }), null);
  assert.equal(lg.dueAt({ at, text: 'used' }, 'UTC', null), null);
  assert.equal(lg.limitKind('Weekly limit'), 'week');
  assert.equal(lg.limitKind('5-hour limit'), 'five');
});

test('createLimitGo is due once per stop, not before its time, and gives up on a stop older than a day', () => {
  const g = lg.createLimitGo();
  const stop = { at: T('2026-11-28T20:30:00Z'), text: SEEN };
  const due = T('2026-11-28T21:00:00Z') + lg.MARGIN;
  assert.equal(g.due('s1', null, due, 'UTC', null), false);
  assert.equal(g.due('s1', stop, due - 1, 'UTC', null), false);
  assert.equal(g.due('s1', stop, due, 'UTC', null), true);
  g.sent('s1', stop);
  assert.equal(g.due('s1', stop, due, 'UTC', null), false);
  assert.equal(g.due('s2', stop, due, 'UTC', null), true, 'another conversation');
  assert.equal(g.due('s3', { at: stop.at, text: 'no time' }, due, 'UTC', null), false);
  assert.equal(g.due('s4', stop, stop.at + lg.MAX_AGE + 1, 'UTC', null), false);
  assert.equal(g.due('s4', stop, due, 'UTC', null), false, 'given up for good');
});

// --- the watcher ---

const RULE = '─'.repeat(40);
const EMPTY = ['earlier output', RULE, '\x1b[38;5;246m❯\xa0\x1b[39m', RULE, '  status line'].join('\n');
function world() {
  const c = setup({ exec: { ioreg: () => 'HIDIdleTime unknown' } });
  c.logs = [];
  mock.method(console, 'log', (...a) => { c.logs.push(a.join(' ')); });
  c.srv.state.push.prefs.awake = false;
  c.s = c.open('api');
  c.sid = c.claude(c.s, { status: 'idle' });
  c.transcript(c.sid, [userLine, stopLine(SEEN)]);
  c.screen(c.s, EMPTY);
  c.at = (iso) => { const t = T(iso); mock.method(Date, 'now', () => t); };
  c.typed = () => c.tmux.keys.filter((k) => k.keys.includes('continue')).length;
  return c;
}

test('the watcher types continue and Enter 3 minutes after the reset, once', () => {
  const c = world();
  c.at('2026-11-28T21:02:59Z');
  c.srv.watchWindows();
  assert.equal(c.typed(), 0, 'not yet');
  c.at('2026-11-28T21:03:00Z');
  c.srv.watchWindows();
  assert.deepEqual(c.tmux.keys, [{ target: `wt-${c.s.id}`, keys: ['-l', 'continue'] }, { target: `wt-${c.s.id}`, keys: ['Enter'] }]);
  assert.ok(c.logs.includes('typed "continue" in api after its plan limit reset'));
  c.srv.watchWindows();
  assert.equal(c.typed(), 1, 'once');
});

test('the watcher types nothing with the setting off, while Claude works or waits, with something typed, or with no input box', () => {
  for (const arrange of [
    (c) => { c.srv.state.push.prefs.resume = false; },
    (c) => c.claude(c.s, { sessionId: c.sid, status: 'busy' }),
    (c) => c.claude(c.s, { sessionId: c.sid, status: 'waiting', waitingFor: 'permission prompt' }),
    (c) => c.screen(c.s, EMPTY.replace('\x1b[38;5;246m❯\xa0\x1b[39m', '❯ half a thought')),
    (c) => c.screen(c.s, 'no box at all'),
    (c) => { c.srv.sessions.get(c.s.id).tmux = false; },
    (c) => c.transcript(c.sid, [stopLine(SEEN), userLine]),
  ]) {
    const c = world();
    arrange(c);
    c.at('2026-11-28T21:10:00Z');
    c.srv.watchWindows();
    assert.equal(c.typed(), 0, arrange.toString());
  }
});

test('the stop is read again only when the transcript grows, and a window with no transcript is passed over', () => {
  const c = world();
  c.at('2026-11-28T20:40:00Z');
  c.srv.watchWindows();
  c.srv.watchWindows(); // the same size: from the cache
  const other = c.open('fresh');
  c.claude(other, { status: 'idle' }); // no transcript yet
  c.at('2026-11-28T21:10:00Z');
  c.srv.watchWindows();
  assert.equal(c.typed(), 1);
  assert.equal(c.tmux.keys.some((k) => k.target === `wt-${other.id}`), false);
});

test('a transcript that disappears between looks is passed over', () => {
  const fs = require('fs');
  const c = world();
  c.at('2026-11-28T20:40:00Z');
  c.srv.watchWindows(); // finds the transcript
  const file = c.srv.transcriptFile({ sessionId: c.sid });
  fs.rmSync(file);
  c.at('2026-11-28T21:10:00Z');
  c.srv.watchWindows();
  assert.equal(c.typed(), 0);
});
