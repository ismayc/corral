// The MacBook's battery, so a forgotten charger does not end with Corral and Claude Code stopped.
//
// Context: on December 2, 2026 at 20:06 the MacBook went to sleep at 1% ("Entering Sleep state due to
// 'Low Power Sleep' ... Using Batt (Charge:1%)" in `pmset -g log`). It did not shut down: the Corral server,
// herdr, and the Claude sessions all ran on after it woke. But while it slept, nothing answered the phone and
// no Claude worked.
//
// So, while the Mac runs on battery: one warning at each of WARN_AT, and at MARK_AT a mark on each window whose
// Claude was working or waiting, so the phone shows which ones to look at after the Mac wakes. Each fires once
// per stretch on battery; connecting power starts over. The first reading after a start counts too: a Mac
// already at 20% on battery gets the 25% warning at once.
const WARN_AT = [25, 10];
const MARK_AT = 5;
// At SLEEP_AT or less on battery, Corral stops holding the Mac awake (caffeinate) while Claude works: the Mac
// can then idle-sleep before the battery runs out, and keep the charge it has left.
const SLEEP_AT = 10;

// Whether Corral lets the Mac sleep now: on battery at SLEEP_AT or less.
const letSleep = (reading) => Boolean(reading?.onBattery && reading.pct <= SLEEP_AT);

// `pmset -g batt` output to { pct, onBattery }, or null when there is no battery (a desktop Mac). It reads:
//   Now drawing from 'Battery Power'
//    -InternalBattery-0 (id=25100387)	79%; discharging; 3:12 remaining present: true
function parse(text) {
  const m = String(text).match(/(\d+)%;/);
  if (!m) return null;
  return { pct: Number(m[1]), onBattery: /'Battery Power'/.test(text) };
}

const SLEEPS = 'It sleeps at about 1%, and Corral and Claude Code stop until it wakes.';

function createBatteryWatch({ warnAt = WARN_AT, markAt = MARK_AT } = {}) {
  const told = new Set();
  let marked = false;
  // reading: what parse() gave. Returns { events, mark }: the warnings to send, and whether to mark windows now.
  function step(reading) {
    if (!reading?.onBattery) { told.clear(); marked = false; return { events: [], mark: false }; }
    const crossed = warnAt.filter((t) => reading.pct <= t && !told.has(t));
    for (const t of crossed) told.add(t);
    const events = crossed.length ? [{
      kind: 'battery', brief: `The Mac's battery is at ${reading.pct}%.`,
      title: `Mac battery at ${reading.pct}%`,
      body: `The Mac is on battery. Connect it to power. ${letSleep(reading) ? 'Corral no longer keeps it awake. ' : ''}${SLEEPS}`,
      tag: 'battery', url: '/m',
    }] : [];
    const mark = reading.pct <= markAt && !marked;
    if (mark) marked = true;
    return { events, mark };
  }
  return { step };
}

// The warning sent with the marks: which windows were working when the battery reached MARK_AT.
function markEvent(pct, labels) {
  const what = labels.length ? `Working or waiting: ${labels.join(', ')}. Look at them after the Mac wakes.` : 'No Claude window was working.';
  return { kind: 'battery', brief: `The Mac's battery is at ${pct}%.`, title: `Mac battery at ${pct}%`, body: `${what} ${SLEEPS}`, tag: 'battery', url: '/m' };
}

module.exports = { WARN_AT, MARK_AT, SLEEP_AT, letSleep, parse, createBatteryWatch, markEvent };
