#!/usr/bin/env node
// Corral health: says so when the Corral server on this Mac stops answering. A LaunchAgent runs it every 5
// minutes (scripts/install-health.sh). Each run asks http://127.0.0.1:8777/api/health. After two failed runs
// in a row (about 10 minutes), it sends one notice: a macOS notification, Web Push to the phones subscribed in
// Corral's push.json, and ntfy when it is turned on in ntfy.json. When Corral answers again, one more notice
// says so. It runs on this Mac on purpose, not on the Raspberry Pi or the mini: launchd does not run it while
// this Mac sleeps, so a closed lid is never reported as Corral being down. Corral is started by hand (from the
// Dock) after the Mac starts, so it warns only when Corral answered at some point since the Mac started and
// then stopped: a Mac that just started, with Corral not opened yet, is not an outage.
//
// Each run also counts the pseudo-terminals (ptys) in use on the whole Mac, against kern.tty.ptmx_max. macOS
// has a fixed number (511), and when they run out, tmux, Terminal, and every new Corral window fail with
// "fork failed: Device not configured". A node-pty leak did that on December 30, 2026, after 2 days 18 hours,
// with no warning. It warns once at 75% and once at 90%, names the programs that hold the most, and warns
// again only after use drops below 65%. Corral need not be running for this check.
//   node scripts/corral-health.js            one check (what the LaunchAgent runs)
// CORRAL_HEALTH_URL and CORRAL_DATA_DIR change what it asks and where it reads and keeps its files;
// CORRAL_DEV_DIR changes the folder where it counts ttys<N> devices (default /dev).
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const webpush = require('../lib/webpush');
const ntfyLib = require('../lib/ntfy');

const FAILS_TO_ALERT = 2;

function config(env = process.env) {
  const data = env.CORRAL_DATA_DIR || path.join(os.homedir(), '.local', 'share', 'corral');
  return { url: env.CORRAL_HEALTH_URL || 'http://127.0.0.1:8777/api/health', data, state: path.join(data, 'health.json'), dev: env.CORRAL_DEV_DIR || '/dev' };
}

const PTY_WARN = [0.75, 0.9];
const PTY_RESET = 0.65;

// How many ptys are in use on the Mac: each open pty has a /dev/ttys<N> device, which goes away when it closes.
function ptyUse(dev = '/dev') {
  try { return fs.readdirSync(dev).filter((f) => /^ttys\d+$/.test(f)).length; } catch { return 0; }
}

// The Mac's pty limit, kern.tty.ptmx_max, or 511 (the macOS default) when it cannot be read.
function ptyMax(run = cp.execFileSync) {
  try { return Number(String(run('/usr/sbin/sysctl', ['-n', 'kern.tty.ptmx_max'], { encoding: 'utf8', timeout: 5000 })).trim()) || 511; } catch { return 511; }
}

// The programs that hold the most ptys, as "herdr 171, tmux 10, node 10", from lsof's fields for /dev/ptmx
// (a p line per process, its c line, then an f line per open pty). Empty when lsof fails.
function ptyHolders(run = cp.execFileSync) {
  let out;
  try { out = String(run('/usr/sbin/lsof', ['-nP', '-Fcf', '/dev/ptmx'], { encoding: 'utf8', timeout: 15000 })); } catch (e) { out = String(e.stdout || ''); }
  const per = new Map();
  let pid = '';
  for (const line of out.split('\n')) {
    if (line[0] === 'p') pid = line.slice(1);
    else if (line[0] === 'c') per.set(pid, { name: line.slice(1), n: 0 });
    else if (line[0] === 'f' && per.has(pid)) per.get(pid).n++;
  }
  const byName = new Map();
  for (const { name, n } of per.values()) byName.set(name, (byName.get(name) || 0) + n);
  return [...byName].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, n]) => `${name} ${n}`).join(', ');
}

// The pty notice to send now, or null, and the state to keep: { level }, the highest PTY_WARN step already
// told (-1 for none). It tells once per step on the way up, and starts over below PTY_RESET.
function decidePty(state, used, max, holders = () => '') {
  const before = state?.level ?? -1;
  const share = used / max;
  const step = PTY_WARN.reduce((hi, at, i) => (share >= at ? i : hi), -1);
  if (share < PTY_RESET) return { notice: null, state: { level: -1 } };
  if (step <= before) return { notice: null, state: { level: before } };
  const who = holders();
  return {
    notice: {
      title: 'Terminals are running out',
      body: `${used} of ${max} terminals (ptys) on this Mac are in use (${Math.round(share * 100)}%)${who ? `. Most held by: ${who}` : ''}. At ${max}, new windows and Terminal fail with "fork failed: Device not configured". Close spaces you no longer use; if node holds many, restart Corral.`,
    },
    state: { level: step },
  };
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
  const saved = readJson(conf.state);
  const { notice, state } = decide(saved, ok, now, ok ? 0 : bootTime());
  const ptys = decidePty(saved?.pty, ptyUse(conf.dev), ptyMax(), ptyHolders);
  fs.mkdirSync(conf.data, { recursive: true });
  fs.writeFileSync(conf.state, JSON.stringify({ ...state, pty: ptys.state }));
  let sent = null;
  for (const n of [notice, ptys.notice].filter(Boolean)) {
    sent = await tell(conf, n);
    console.log(`${new Date(now).toISOString()} ${n.title}: ${JSON.stringify(sent)}`);
  }
  return { ok, sent };
}

module.exports = { FAILS_TO_ALERT, PTY_WARN, PTY_RESET, config, check, bootTime, ptyUse, ptyMax, ptyHolders, decidePty, decide, tell, main };
if (require.main === module) main();
