// The MacBook's battery (lib/battery.js): reading pmset, the warnings at 25% and 10%, and the 5% marks.
const test = require('node:test');
const assert = require('node:assert/strict');
const { mock } = require('node:test');
const batteryLib = require('../../lib/battery');
const { setup, makeSub, decryptPush } = require('../helpers/claude');
const { tick } = require('../helpers/server');

const batt = (pct, source = 'Battery Power', state = 'discharging') =>
  `Now drawing from '${source}'\n -InternalBattery-0 (id=25100387)\t${pct}%; ${state}; 3:12 remaining present: true\n`;

test('parse reads the percent and whether the Mac runs on battery', () => {
  assert.deepEqual(batteryLib.parse(batt(79)), { pct: 79, onBattery: true });
  assert.deepEqual(batteryLib.parse(batt(100, 'AC Power', 'charged')), { pct: 100, onBattery: false });
  assert.equal(batteryLib.parse("Now drawing from 'AC Power'\n"), null); // a desktop Mac
  assert.equal(batteryLib.parse(undefined), null);
});

test('each warning fires once per stretch on battery, and power starts over', () => {
  const w = batteryLib.createBatteryWatch();
  const titles = (r) => w.step(r).events.map((e) => e.title);
  assert.deepEqual(titles({ pct: 80, onBattery: true }), []);
  assert.deepEqual(titles({ pct: 25, onBattery: true }), ['Mac battery at 25%']);
  assert.deepEqual(titles({ pct: 20, onBattery: true }), []);
  assert.deepEqual(titles({ pct: 9, onBattery: true }), ['Mac battery at 9%']);
  assert.deepEqual(titles({ pct: 8, onBattery: true }), []);
  assert.deepEqual(titles({ pct: 8, onBattery: false }), []);
  assert.deepEqual(titles(null), []);
  // A jump past both lines (the first reading after a start) sends one warning.
  const [e] = w.step({ pct: 7, onBattery: true }).events;
  assert.deepEqual(e, {
    kind: 'battery', brief: "The Mac's battery is at 7%.", title: 'Mac battery at 7%',
    body: 'The Mac is on battery. Connect it to power. Corral no longer keeps it awake. It sleeps at about 1%, and Corral and Claude Code stop until it wakes.',
    tag: 'battery', url: '/m',
  });
});

test('Corral lets the Mac sleep on battery at 10% or less', () => {
  assert.equal(batteryLib.letSleep({ pct: 11, onBattery: true }), false);
  assert.equal(batteryLib.letSleep({ pct: 10, onBattery: true }), true);
  assert.equal(batteryLib.letSleep({ pct: 3, onBattery: false }), false);
  assert.equal(batteryLib.letSleep(null), false);
  const w = batteryLib.createBatteryWatch();
  assert.doesNotMatch(w.step({ pct: 25, onBattery: true }).events[0].body, /no longer keeps/);
});

test('the server stops keeping the Mac awake on a low battery', () => {
  const c = mac();
  c.claude(c.open('busy one'), { status: 'busy' });
  c.srv.state.push.prefs.awake = true;
  const spawn = mock.method(require('child_process'), 'spawn', () => ({ on() {}, kill() {} }));
  c.set(10, 'Battery Power');
  c.srv.checkBattery();
  c.srv.watchWindows();
  assert.equal(spawn.mock.callCount(), 0);
  c.set(11, 'Battery Power');
  c.srv.checkBattery();
  c.srv.watchWindows();
  assert.equal(spawn.mock.callCount(), 1);
  c.set(10, 'Battery Power');
  c.srv.checkBattery();
  c.srv.watchWindows();
  assert.equal(c.srv.state.caffeinate, null);
});

test('the mark comes once at 5%, and again only after power', () => {
  const w = batteryLib.createBatteryWatch();
  assert.equal(w.step({ pct: 6, onBattery: true }).mark, false);
  assert.equal(w.step({ pct: 5, onBattery: true }).mark, true);
  assert.equal(w.step({ pct: 3, onBattery: true }).mark, false);
  w.step({ pct: 3, onBattery: false });
  assert.equal(w.step({ pct: 4, onBattery: true }).mark, true);
});

test('the mark notice names the windows, or says none was working', () => {
  assert.match(batteryLib.markEvent(5, ['a', 'b']).body, /^Working or waiting: a, b\. Look at them after the Mac wakes\. It sleeps/);
  assert.match(batteryLib.markEvent(4, []).body, /^No Claude window was working\. It sleeps/);
});

// The server, with pmset answering `reading` and a subscribed phone whose pushes are decrypted.
function mac() {
  const reading = { out: batt(100, 'AC Power', 'charged') };
  const c = setup({ exec: { pmset: () => { if (reading.out instanceof Error) throw reading.out; return reading.out; }, ioreg: () => '' } });
  mock.method(console, 'log', () => {});
  const ua = makeSub();
  c.srv.state.push.subs = [ua.sub];
  c.srv.state.push.prefs.awake = false; // a busy window would start a real caffeinate, which keeps the test open
  const fetch = mock.method(globalThis, 'fetch', async () => ({ status: 201, ok: true, text: async () => '' }));
  let seen = 0;
  c.pushes = async () => {
    await tick(10);
    const calls = fetch.mock.calls.slice(seen);
    seen = fetch.mock.calls.length;
    return calls.map((x) => JSON.parse(decryptPush(ua, x.arguments[1].body).text).title);
  };
  c.set = (pct, source) => { reading.out = pct instanceof Error ? pct : batt(pct, source); };
  return c;
}

test('the server warns on battery, marks working windows at 5%, and clears a mark at the next turn', async () => {
  const c = mac();
  const busy = c.open('busy one');
  const asking = c.open('asking');
  const idle = c.open('idle one');
  c.claude(busy, { status: 'busy' });
  c.claude(asking, { status: 'waiting', waitingFor: 'permission prompt' });
  c.claude(idle, { status: 'idle' });
  c.srv.watchWindows();
  c.srv.checkBattery();
  assert.deepEqual(c.srv.state.battery, { pct: 100, onBattery: false });
  assert.deepEqual(await c.pushes(), []);
  c.set(22, 'Battery Power');
  c.srv.checkBattery();
  assert.deepEqual(await c.pushes(), ['Mac battery at 22%']);
  c.set(5, 'Battery Power');
  // A window that closed since the last look is skipped.
  c.srv.state.liveRows = [...c.srv.state.liveRows, { id: 'gone', label: 'gone', claude: { status: 'busy' } }];
  const events = c.srv.checkBattery(1000);
  assert.deepEqual(events.map((e) => e.title), ['Mac battery at 5%', 'Mac battery at 5%']);
  assert.match(events[1].body, /^Working or waiting: busy one, asking\./);
  assert.deepEqual(await c.pushes(), ['Mac battery at 5%', 'Mac battery at 5%']);
  assert.deepEqual(c.srv.publicSession(busy).lowBattery, { at: 1000, pct: 5 });
  assert.deepEqual(c.srv.publicSession(asking).lowBattery, { at: 1000, pct: 5 });
  assert.equal(c.srv.publicSession(idle).lowBattery, null);
  // Still working after the wake: the mark stays. It goes when Claude stops and then starts a new turn.
  c.srv.watchWindows();
  assert.ok(busy.lowBattery);
  c.claude(busy, { status: 'idle' });
  c.srv.watchWindows();
  assert.ok(busy.lowBattery);
  c.claude(busy, { status: 'busy' });
  c.srv.watchWindows();
  assert.equal(busy.lowBattery, undefined);
  // The window that was waiting loses its mark as soon as it works again.
  c.claude(asking, { status: 'busy' });
  c.srv.watchWindows();
  assert.equal(asking.lowBattery, undefined);
});

test('the battery setting stops the pushes, and pmset failing reads as no battery', async () => {
  const c = mac();
  c.srv.state.push.prefs.battery = false;
  c.set(20, 'Battery Power');
  assert.equal(c.srv.checkBattery().length, 1);
  assert.deepEqual(await c.pushes(), []);
  c.set(new Error('no pmset'));
  c.srv.checkBattery();
  assert.equal(c.srv.state.battery, null);
});
