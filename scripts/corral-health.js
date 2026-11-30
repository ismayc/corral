#!/usr/bin/env node
// Corral health: says so when the Corral server on this Mac stops answering. A LaunchAgent runs it every 5
// minutes (scripts/install-health.sh). Each run asks http://127.0.0.1:8777/api/health. After two failed runs
// in a row (about 10 minutes), it sends one notice: a macOS notification, Web Push to the phones subscribed in
// Corral's push.json, and ntfy when it is turned on in ntfy.json. When Corral answers again, one more notice
// says so. It runs on this Mac on purpose, not on the Raspberry Pi or the mini: launchd does not run it while
// this Mac sleeps, so a closed lid is never reported as Corral being down. Corral is started by hand (from the
// Dock) after the Mac starts, so it warns only when Corral answered at some point since the Mac started and
// then stopped: a Mac that just started, with Corral not opened yet, is not an outage.
//   node scripts/corral-health.js            one check (what the LaunchAgent runs)
// CORRAL_HEALTH_URL and CORRAL_DATA_DIR change what it asks and where it reads and keeps its files.
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const webpush = require('../lib/webpush');
const ntfyLib = require('../lib/ntfy');

const FAILS_TO_ALERT = 2;

function config(env = process.env) {
  const data = env.CORRAL_DATA_DIR || path.join(os.homedir(), '.local', 'share', 'corral');
  return { url: env.CORRAL_HEALTH_URL || 'http://127.0.0.1:8777/api/health', data, state: path.join(data, 'health.json') };
}

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

// True when Corral answers within 5 seconds with { ok: true }.
async function check(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(5000) });
    return r.ok && (await r.json()).ok === true;
  } catch { return false; }
}

// When this Mac started, in ms, from `sysctl -n kern.boottime` ("{ sec = 1795711983, usec = 704736 } ..."),
// or 0 when it cannot be read (then every failure after an answer counts).
function bootTime(run = cp.execFileSync) {
  try { return Number(String(run('/usr/sbin/sysctl', ['-n', 'kern.boottime'], { encoding: 'utf8', timeout: 5000 })).match(/sec = (\d+)/)[1]) * 1000; } catch { return 0; }
}

const clock = (ms) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

// The notice to send now, or null, and the state to keep: { fails, since, alerted, lastOk }. `boot` is when
// the Mac started; a failure counts only when Corral answered after that.
function decide(state, ok, now = Date.now(), boot = 0) {
  const s = { fails: 0, since: null, alerted: false, lastOk: 0, ...state };
  if (ok) {
    const notice = s.alerted ? { title: 'Corral is running again', body: `Corral answers again. It stopped answering at ${clock(s.since)}.` } : null;
    return { notice, state: { fails: 0, since: null, alerted: false, lastOk: now } };
  }
  if (s.lastOk <= boot) return { notice: null, state: { fails: 0, since: null, alerted: false, lastOk: s.lastOk } };
  const next = { fails: s.fails + 1, since: s.since || now, alerted: s.alerted, lastOk: s.lastOk };
  if (next.fails < FAILS_TO_ALERT || s.alerted) return { notice: null, state: next };
  next.alerted = true;
  return {
    notice: { title: 'Corral is not running', body: `Corral on this Mac has not answered since ${clock(next.since)}. Click Corral in the Dock to start it; it reopens your windows.` },
    state: next,
  };
}

// Sends a notice every way that is set up. Answers what each way did.
async function tell(conf, notice, run = cp.execFileSync) {
  const done = {};
  try {
    run('/usr/bin/osascript', ['-e', `display notification ${JSON.stringify(notice.body)} with title ${JSON.stringify(notice.title)}`], { timeout: 10000 });
    done.mac = 'ok';
  } catch { done.mac = 'failed'; }
  const push = readJson(path.join(conf.data, 'push.json'));
  if (push?.privateKey && Array.isArray(push.subs)) {
    done.push = await Promise.all(push.subs.map((sub) => webpush.sendPush(push, sub, { title: notice.title, body: notice.body, tag: 'corral-health', url: '/m' })));
  }
  done.ntfy = await ntfyLib.createNtfy(path.join(conf.data, 'ntfy.json')).send({ title: notice.title, brief: notice.body, tag: 'health' });
  return done;
}

async function main(env = process.env, now = Date.now()) {
  const conf = config(env);
  const ok = await check(conf.url);
  const { notice, state } = decide(readJson(conf.state), ok, now, ok ? 0 : bootTime());
  fs.mkdirSync(conf.data, { recursive: true });
  fs.writeFileSync(conf.state, JSON.stringify(state));
  if (!notice) return { ok, sent: null };
  const sent = await tell(conf, notice);
  console.log(`${new Date(now).toISOString()} ${notice.title}: ${JSON.stringify(sent)}`);
  return { ok, sent };
}

module.exports = { FAILS_TO_ALERT, config, check, bootTime, decide, tell, main };
if (require.main === module) main();
