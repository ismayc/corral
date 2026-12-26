// A window's projected end time from what Claude said (lib/eta.js) and the overview's eta field (windowEta).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { mock } = require('node:test');
const eta = require('../../lib/eta');
const { setup } = require('../helpers/claude');

const PHX = 'America/Phoenix';
const T = (iso) => Date.parse(iso);
const at = T('2026-12-16T02:02:00Z'); // 7:02 PM in Phoenix
const reply = (text, timestamp = '2026-12-16T02:02:00Z') => JSON.stringify({ type: 'assistant', timestamp, message: { role: 'assistant', content: [{ type: 'text', text }] } });

test.afterEach(() => mock.restoreAll());

test('statedEnd reads the forms Claude used on December 12 to 16, 2026', () => {
  const cases = [
    ['It covers 445 players at about 2 s per request, so it should take about 16 minutes and end at about 19:18.', '2026-12-16T02:18:00Z'],
    ['The run should end at about 7:30 PM.', '2026-12-16T02:30:00Z'],
    ['The check takes about 2 minutes, so it ends near 7:06', '2026-12-16T02:06:00Z'],
    ['both should finish by about 19:34', '2026-12-16T02:34:00Z'],
    ['Transcription takes about 65 seconds, so it ends at about 7:03 PM Phoenix.', '2026-12-16T02:03:00Z'],
    ['**New end time:** about 19:40', '2026-12-16T02:40:00Z'],
    ['- **Expected end:** about 8:15 PM', '2026-12-16T03:15:00Z'],
    ['Estimated end: 8:30 PM', '2026-12-16T03:30:00Z'],
    ['so the run should end about 3 minutes from now, near 19:05.', '2026-12-16T02:05:00Z'],
    ['It will be done by 9:00 pm.', '2026-12-16T04:00:00Z'],
  ];
  for (const [text, want] of cases) assert.equal(eta.statedEnd(text, at, PHX), T(want), text);
});

test('statedEnd takes the last statement, the first moment after the message, and the nearer reading of a 12-hour time', () => {
  assert.equal(eta.statedEnd('It should end at about 19:10. New end time: about 19:25', at, PHX), T('2026-12-16T02:25:00Z'));
  assert.equal(eta.statedEnd('New end time: 19:25. It should end at about 19:10.', at, PHX), T('2026-12-16T02:10:00Z'));
  assert.equal(eta.statedEnd('should end at about 6:50 PM', at, PHX), T('2026-12-17T01:50:00Z'), 'gone by today: tomorrow');
  assert.equal(eta.statedEnd('should end at about 7:40', at, PHX), T('2026-12-16T02:40:00Z'), '7:40 with no pm: 19:40 comes first');
  assert.equal(eta.statedEnd('should end at about 7:00', at, PHX), T('2026-12-16T14:00:00Z'), '19:00 is gone, so 7:00 the next morning');
  assert.equal(eta.statedEnd('should end at about 00:30', at, PHX), T('2026-12-16T07:30:00Z'));
  assert.equal(eta.statedEnd('should end at about 12:10 am', at, PHX), T('2026-12-16T07:10:00Z'));
  assert.equal(eta.statedEnd('should end at about 12:10 pm', at, PHX), T('2026-12-16T19:10:00Z'));
});

test('statedEnd finds nothing in other words, or in a time that is not one', () => {
  for (const text of [
    'My wrong end-time guess (15:30, not 12:25) does not need a memory.',
    'The 12:20 PM test is still armed.',
    'It started at 8:06.',
    'should end at about 25:10', 'should end at about 7:75', 'should end at about 13:10 pm', 'should end at about 0:10 am',
    '', undefined,
  ]) assert.equal(eta.statedEnd(text, at, PHX), null, String(text));
});

test('latestEnd takes the newest reply that gives an end, passing over other lines', () => {
  const lines = [
    reply('It should end at about 19:10.', '2026-12-16T01:56:00Z'),
    JSON.stringify({ type: 'user', message: { role: 'user', content: 'how is it going?' } }),
    reply('Working on it.'),
    '{"type":"assistant", broken',
    JSON.stringify({ type: 'assistant', timestamp: 'never', message: { content: [{ type: 'text', text: 'should end at about 23:00' }] } }),
    JSON.stringify({ type: 'assistant', timestamp: '2026-12-16T02:03:00Z', message: { content: 'plain' } }),
    JSON.stringify({ type: 'assistant', timestamp: '2026-12-16T02:03:00Z', message: { content: [{ type: 'tool_use', name: 'Bash' }, null] } }),
    JSON.stringify({ type: 'system', note: 'assistant' }),
  ];
  assert.deepEqual(eta.latestEnd(lines, PHX), { at: T('2026-12-16T02:10:00Z'), said: T('2026-12-16T01:56:00Z') });
  assert.equal(eta.latestEnd([reply('Nothing timed.')], PHX), null);
  const many = [reply('should end at about 19:10'), ...Array.from({ length: eta.MAX_ENTRIES }, () => reply('more'))];
  assert.equal(eta.latestEnd(many, PHX), null, 'only the last entries are looked through');
});

test('windowEta gives the end while it is at most 2 hours past and said within 12 hours, and reads the file again only when it grows', () => {
  const c = setup();
  const s = c.open('job');
  const sid = c.claude(s, { status: 'busy' });
  const file = c.transcript(sid, [reply('It should end at about 19:18.')]);
  const ref = { sessionId: sid };
  const tz = mock.method(Intl.DateTimeFormat.prototype, 'resolvedOptions', function () { return { timeZone: PHX }; });
  const end = { at: T('2026-12-16T02:18:00Z'), said: at };
  assert.deepEqual(c.srv.windowEta(ref, at + 60000), end);
  assert.deepEqual(c.srv.windowEta(ref, end.at + 2 * 3600000), end, 'up to 2 hours late');
  assert.equal(c.srv.windowEta(ref, end.at + 2 * 3600000 + 1), null);
  assert.equal(c.srv.windowEta({ sessionId: 'nobody' }, at), null, 'no transcript');
  fs.appendFileSync(file, reply('New end time: about 7:20 AM', '2026-12-16T03:00:00Z') + '\n');
  const later = c.srv.windowEta(ref, T('2026-12-16T04:00:00Z'));
  assert.deepEqual(later, { at: T('2026-12-16T14:20:00Z'), said: T('2026-12-16T03:00:00Z') });
  assert.equal(c.srv.windowEta(ref, T('2026-12-16T03:00:00Z') + 12 * 3600000 + 1), null, 'said too long ago');
  assert.ok(tz.mock.callCount() >= 2);
  const stat = mock.method(fs, 'statSync', () => { throw new Error('EIO'); });
  assert.equal(c.srv.windowEta(ref, at), null, 'a file that cannot be read');
  stat.mock.restore();
  fs.rmSync(file);
  assert.equal(c.srv.windowEta(ref, at), null, 'a file that is gone');
});

test('the overview carries the eta for each Claude window', () => {
  const c = setup();
  const s = c.open('job');
  const sid = c.claude(s, { status: 'busy' });
  c.transcript(sid, [reply('It should end at about 23:59.', new Date().toISOString())]);
  const row = c.srv.overview().find((r) => r.id === s.id);
  assert.equal(typeof row.claude.eta.at, 'number');
  assert.equal(c.srv.overview({ screens: false }).find((r) => r.id === s.id).claude.eta, null);
});
