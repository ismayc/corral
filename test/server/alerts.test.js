// Early warnings (lib/alerts.js): context near auto-compact and plan limits nearly used, and how the push
// watcher sends them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { mock } = require('node:test');
const alertsLib = require('../../lib/alerts');
const { setup, makeSub, decryptPush } = require('../helpers/claude');
const { tick } = require('../helpers/server');

const row = (id, used, sessionId = `s-${id}`) => ({ id, label: `win ${id}`, sessionId, used });

test('context warns once when a conversation passes the line, after the first look', () => {
  const a = alertsLib.createAlerts();
  assert.deepEqual(a.context([row('a', 170000), row('b', 1000)]), []); // first look records only
  a.prime();
  assert.equal(a.primed, true);
  assert.deepEqual(a.context([row('a', 175000), row('b', 1000)]), []); // a was already over
  const [e] = a.context([row('a', 175000), row('b', 161400)]);
  assert.deepEqual(e, {
    kind: 'context', brief: 'Context is at 161k tokens.', title: 'win b: context at 161k tokens',
    body: 'Claude Code auto-compacts at about 200k tokens. This conversation is at 161k.', tag: 'b-context', url: '/m?w=b',
  });
  assert.deepEqual(a.context([row('a', 175000), row('b', 190000)]), []);
});

test('context warns again after a compact brings it under the line, or for a new conversation', () => {
  const a = alertsLib.createAlerts();
  a.prime();
  assert.equal(a.context([row('a', 165000)]).length, 1);
  assert.deepEqual(a.context([row('a', 40000)]), []);
  assert.equal(a.context([row('a', 165000)]).length, 1);
  assert.equal(a.context([row('a', 170000, 'other conversation')]).length, 1);
});

test('context skips rows with no conversation or no usage, and forgets closed windows', () => {
  const a = alertsLib.createAlerts();
  a.prime();
  assert.deepEqual(a.context([row('a', null), { id: 'b', used: 200000 }]), []);
  assert.equal(a.context([row('c', 170000)]).length, 1);
  assert.deepEqual(a.context([]), []);
  assert.equal(a.context([row('c', 170000)]).length, 1); // a closed and reopened window counts as new
});

test('a lower limit threshold can be given, and a context line passed in', () => {
  const a = alertsLib.createAlerts({ steps: [10] });
  a.prime();
  assert.equal(a.context([row('a', 100)], { tokens: 100, lowest: null }).length, 1);
  assert.equal(a.limits({ items: [{ key: 'five', pct: 10, resetsAt: 1 }] }).length, 1);
});

test('the context line is learned from the newest 4 auto-compacts, once 4 are seen', () => {
  assert.deepEqual(alertsLib.contextLine(), { tokens: 160000, lowest: null });
  assert.deepEqual(alertsLib.contextLine([367385, 365477, 368720]), { tokens: 160000, lowest: null });
  // Newest first: the fifth (210k, older) does not count.
  assert.deepEqual(alertsLib.contextLine([319120, 368720, 365477, 367385, 210061]), { tokens: 255296, lowest: 319120 });
});

test('with a learned line, the warning waits for it and names the compact point', () => {
  const a = alertsLib.createAlerts();
  a.prime();
  const line = alertsLib.contextLine([319120, 368720, 365477, 367385]);
  assert.deepEqual(a.context([row('a', 200000)], line), []);
  const [e] = a.context([row('a', 260000)], line);
  assert.equal(e.title, 'win a: context at 260k tokens');
  assert.equal(e.body, 'The last 4 auto-compacts on this Mac came at 319k tokens or more. This conversation is at 260k.');
});

test('limits warn once per step (90, 93, 96, 98, 99) in each reset window, and skip unreliable ones', () => {
  assert.deepEqual(alertsLib.LIMIT_STEPS, [90, 93, 96, 98, 99]);
  const now = Date.parse('2026-11-29T15:00:00');
  const reset = Date.parse('2026-11-29T17:40:00');
  const a = alertsLib.createAlerts();
  const snap = (pct, resetsAt = reset) => ({ items: [{ key: 'five', pct, resetsAt }, { key: 'fable', pct: 99, resetsAt: reset, unreliable: true }, { key: 'week', pct: 10, resetsAt: reset }] });
  assert.deepEqual(a.limits(snap(94), now), []); // first look records 93
  a.prime();
  assert.deepEqual(a.limits(snap(95), now), []);
  assert.deepEqual(a.limits(snap(96), now).map((e) => e.title), ['5-hour limit at 96%']);
  assert.deepEqual(a.limits(snap(97), now), []);
  assert.deepEqual(a.limits(snap(10, reset + 5 * 3600000), now), []); // a new window under the line
  assert.deepEqual(a.limits(snap(89, reset + 5 * 3600000), now), []);
  const [e] = a.limits(snap(91, reset + 5 * 3600000), now);
  assert.deepEqual(e, { kind: 'limit', brief: '5-hour limit is at 91%.', title: '5-hour limit at 91%', body: 'The 5-hour limit resets at 10:40 PM.', tag: 'limit-five', url: '/m' });
  assert.deepEqual(a.limits(snap(92, reset + 5 * 3600000), now), []);
  // a jump past several steps sends one warning, and the steps below it stay quiet
  assert.equal(a.limits(snap(98, reset + 5 * 3600000), now).length, 1);
  assert.deepEqual(a.limits(snap(96, reset + 5 * 3600000), now), []);
  assert.equal(a.limits(snap(99, reset + 5 * 3600000), now).length, 1);
  assert.deepEqual(a.limits(snap(100, reset + 5 * 3600000), now), []);
  const [w] = a.limits({ items: [{ key: 'week', pct: 90, resetsAt: Date.parse('2026-12-01T10:00:00') }, { key: 'odd', pct: 90, resetsAt: null }] }, now);
  assert.equal(w.body, 'The weekly limit resets Tue 10:00 AM.');
  assert.deepEqual(a.limits(null, now), []);
  a.reset();
  assert.equal(a.primed, false);
});

test('a reset time that moves by a fraction of a second, or a percent that dips under a step, does not warn again', () => {
  const now = Date.parse('2026-12-06T16:00:00Z');
  const a = alertsLib.createAlerts();
  a.prime();
  const week = (pct, resetsAt) => ({ items: [{ key: 'week', pct, resetsAt }] });
  assert.deepEqual(a.limits(week(80, Date.parse('2026-12-08T10:00:00.013Z')), now), []); // 80% no longer warns
  assert.equal(a.limits(week(90, Date.parse('2026-12-08T10:00:00.013Z')), now).length, 1);
  assert.deepEqual(a.limits(week(90, Date.parse('2026-12-08T10:00:00.468Z')), now), []);
  assert.deepEqual(a.limits(week(89, Date.parse('2026-12-08T10:00:00.398Z')), now), []);
  assert.deepEqual(a.limits(week(90, Date.parse('2026-12-08T10:00:00.334Z')), now), []);
  // a dip under the line in a new window drops the mark, and the next pass of 90 warns
  assert.deepEqual(a.limits(week(5, Date.parse('2026-12-15T10:00:00Z')), now), []);
  assert.equal(a.limits(week(90, Date.parse('2026-12-15T10:00:00Z')), now).length, 1);
  // no reset time on either side counts as the same window
  const b = alertsLib.createAlerts();
  b.prime();
  assert.equal(b.limits(week(91, null), now).length, 1);
  assert.deepEqual(b.limits(week(70, null), now), []);
  assert.deepEqual(b.limits(week(91, null), now), []);
});

test('a limit with an unknown key or no reset time still reads plainly', () => {
  const a = alertsLib.createAlerts();
  a.prime();
  const [e] = a.limits({ items: [{ key: 'odd', pct: 90, resetsAt: null }] });
  assert.equal(e.title, 'odd at 90%');
  assert.equal(e.body, 'No reset time was given.');
  assert.equal(alertsLib.kTokens(159600), '160k');
});

// The push watcher, with a subscribed phone whose pushes are decrypted.
function watcher() {
  const c = setup({ exec: { ioreg: () => 'HIDIdleTime unknown' } });
  mock.method(console, 'log', () => {});
  mock.method(console, 'error', () => {});
  const ua = makeSub();
  c.srv.state.push.subs = [ua.sub];
  const fetch = mock.method(globalThis, 'fetch', async () => ({ status: 201, ok: true, text: async () => '' }));
  let seen = 0;
  c.step = async () => {
    c.srv.state.alertsAt = 0;
    c.srv.watchWindows();
    await tick(10);
    const calls = fetch.mock.calls.slice(seen);
    seen = fetch.mock.calls.length;
    return calls.map((x) => JSON.parse(decryptPush(ua, x.arguments[1].body).text));
  };
  // A window whose conversation's last reply used `tokens` of context.
  c.context = (s, tokens, sessionId) => {
    const id = c.claude(s, { status: 'idle', sessionId });
    const line = { type: 'assistant', message: { id: `m${tokens}`, model: 'claude-opus-5-5', usage: { input_tokens: tokens, output_tokens: 0 } } };
    // Appended, as Claude Code does, so the usage cache reads only the new line.
    if (sessionId) fs.appendFileSync(path.join(c.home, '.claude/projects/proj', `${id}.jsonl`), `${JSON.stringify(line)}\n`);
    else c.transcript(id, [line]);
    return id;
  };
  c.limitsFile = (pct) => {
    const f = path.join(c.home, '.claude/cache/statusline-usage/official.json');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify({ fetched_at: Date.now() / 1000, limits: [{ kind: 'session', percent: pct, resets_at: '2026-11-29T23:00:00Z' }] }));
  };
  return c;
}

test('the watcher sends a context warning and a limit warning, each once', async () => {
  const c = watcher();
  const s = c.open('big job');
  const id = c.context(s, 1000);
  c.limitsFile(10);
  assert.deepEqual(await c.step(), []);
  c.context(s, 165000, id);
  c.limitsFile(92);
  const sent = await c.step();
  assert.deepEqual(sent.map((p) => p.title), ['big job: context at 165k tokens', '5-hour limit at 92%']);
  assert.equal(sent[0].url, `/m?w=${s.id}`);
  assert.deepEqual(await c.step(), []);
});

test('the watcher checks for warnings only every 30 seconds', async () => {
  const c = watcher();
  const s = c.open('a');
  c.context(s, 1000);
  await c.step();
  c.srv.state.alertsAt = Date.now();
  assert.deepEqual(c.srv.earlyWarnings([{ id: s.id, label: 'a', claude: { sessionId: 'x' } }]), []);
  assert.deepEqual(c.srv.earlyWarnings([], c.srv.state.alertsAt + 30000), []);
});

test('turning a warning off stops it, and it is not sent late when turned back on', async () => {
  const c = watcher();
  const s = c.open('a');
  const id = c.context(s, 1000);
  await c.step();
  c.srv.state.push.prefs.context = false;
  c.srv.state.push.prefs.limits = false;
  c.context(s, 170000, id);
  c.limitsFile(90);
  assert.deepEqual(await c.step(), []);
  c.srv.state.push.prefs.context = true;
  c.srv.state.push.prefs.limits = true;
  assert.deepEqual(await c.step(), []);
});

test('with no device to tell, the warnings forget what they saw', async () => {
  const c = watcher();
  const s = c.open('a');
  c.context(s, 170000);
  await c.step();
  assert.equal(c.srv.state.alerts.primed, true);
  c.srv.state.push.subs = [];
  await c.step();
  assert.equal(c.srv.state.alerts.primed, false);
});

test('the watcher learns the context line from the recent auto-compacts in the transcripts', async () => {
  const c = watcher();
  const s = c.open('long job');
  const id = c.context(s, 1000);
  const compact = (n) => ({ type: 'system', subtype: 'compact_boundary', uuid: `c${n}`, timestamp: new Date(Date.now() - n * 1000).toISOString(), compactMetadata: { trigger: 'auto', preTokens: 300000 + n } });
  c.transcript('0000000a-aaaa-4bbb-8ccc-dddddddddddd', [1, 2, 3, 4].map(compact));
  await c.step(); // the first look also starts the read of every transcript
  await tick(50);
  c.context(s, 200000, id);
  assert.deepEqual(await c.step(), [], '200k is under the learned line (240k)');
  c.context(s, 250000, id);
  const [sent] = await c.step();
  assert.equal(sent.body, 'The last 4 auto-compacts on this Mac came at 300k tokens or more. This conversation is at 250k.');
});
