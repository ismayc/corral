// scripts/corral-health.js: one check of the Corral server, and one notice per outage.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { mock } = require('node:test');
const health = require('../../scripts/corral-health');
const { makeSub, decryptPush } = require('../helpers/claude');

const T0 = new Date(2026, 10, 29, 15, 40).getTime();

test('config reads the environment, with defaults', () => {
  const c = health.config({});
  assert.equal(c.url, 'http://127.0.0.1:8777/api/health');
  assert.equal(c.data, path.join(os.homedir(), '.local', 'share', 'corral'));
  assert.equal(c.state, path.join(c.data, 'health.json'));
  assert.equal(c.dev, '/dev');
  assert.deepEqual(health.config({ CORRAL_HEALTH_URL: 'http://x', CORRAL_DATA_DIR: '/d', CORRAL_DEV_DIR: '/v' }), { url: 'http://x', data: '/d', state: '/d/health.json', dev: '/v' });
});

test('decide waits for two failures, tells once, and tells again when Corral is back', () => {
  const boot = T0 - 3600000;
  let r = health.decide(null, true, T0 - 60000, boot);
  assert.deepEqual(r, { notice: null, state: { fails: 0, since: null, alerted: false, lastOk: T0 - 60000 } });
  r = health.decide(r.state, false, T0, boot);
  assert.deepEqual(r, { notice: null, state: { fails: 1, since: T0, alerted: false, lastOk: T0 - 60000 } });
  r = health.decide(r.state, false, T0 + 300000, boot);
  assert.equal(r.notice.title, 'Corral is not running');
  assert.match(r.notice.body, /has not answered since 3:40\sPM\. Click Corral in the Dock/);
  assert.deepEqual(r.state, { fails: 2, since: T0, alerted: true, lastOk: T0 - 60000 });
  r = health.decide(r.state, false, T0 + 600000, boot);
  assert.equal(r.notice, null);
  assert.equal(r.state.fails, 3);
  r = health.decide(r.state, true, T0 + 900000);
  assert.equal(r.notice.title, 'Corral is running again');
  assert.match(r.notice.body, /stopped answering at 3:40\sPM/);
  assert.deepEqual(r.state, { fails: 0, since: null, alerted: false, lastOk: T0 + 900000 });
});

test('decide stays quiet when Corral has not answered since the Mac started', () => {
  const boot = T0;
  let r = health.decide({ lastOk: T0 - 60000 }, false, T0 + 300000, boot); // answered before the restart only
  assert.deepEqual(r, { notice: null, state: { fails: 0, since: null, alerted: false, lastOk: T0 - 60000 } });
  r = health.decide(r.state, false, T0 + 600000, boot);
  assert.equal(r.notice, null);
  assert.equal(health.decide(null, false, T0).notice, null); // never answered at all
});

test('bootTime reads sysctl, and gives 0 when it cannot', () => {
  assert.equal(health.bootTime(() => '{ sec = 1795711983, usec = 704736 } Thu Nov 26 09:53:03 2026\n'), 1795711983000);
  assert.equal(health.bootTime(() => 'odd'), 0);
  assert.equal(health.bootTime(() => { throw new Error('no sysctl'); }), 0);
  assert.ok(health.bootTime() > 0); // the real one, read only
});

// A tiny server that answers like Corral's /api/health, or not.
async function serve(handler) {
  const srv = http.createServer(handler);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${srv.address().port}/api/health`, close: () => new Promise((r) => srv.close(r)) };
}

test('check is true only for a quick answer of { ok: true }', async () => {
  const good = await serve((req, res) => res.end(JSON.stringify({ ok: true })));
  const bad = await serve((req, res) => res.end(JSON.stringify({ ok: false })));
  const broken = await serve((req, res) => { res.statusCode = 500; res.end('{}'); });
  const junk = await serve((req, res) => res.end('not json'));
  try {
    assert.equal(await health.check(good.url), true);
    assert.equal(await health.check(bad.url), false);
    assert.equal(await health.check(broken.url), false);
    assert.equal(await health.check(junk.url), false);
    assert.equal(await health.check('http://127.0.0.1:1/api/health'), false);
  } finally { await Promise.all([good, bad, broken, junk].map((s) => s.close())); }
});

test('tell sends a Mac notification, a push to each phone, and ntfy when it is on', async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'corral-health-'));
  mock.method(console, 'error', () => {});
  const ua = makeSub();
  const crypto = require('crypto');
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  fs.writeFileSync(path.join(data, 'push.json'), JSON.stringify({ publicKey: publicKey.export({ type: 'spki', format: 'der' }).subarray(-65).toString('base64url'), privateKey: privateKey.export({ format: 'jwk' }), subs: [ua.sub] }));
  fs.writeFileSync(path.join(data, 'ntfy.json'), JSON.stringify({ on: true, topic: 'corral-abcdefghijklmnopqrstuvwxyz' }));
  const sent = [];
  const fetch = mock.method(globalThis, 'fetch', async (url, opts) => { sent.push({ url, opts }); return { status: 201, ok: true, text: async () => '' }; });
  const ran = [];
  const done = await health.tell({ data }, { title: 'Corral is not running', body: 'Say "hi"' }, (...a) => ran.push(a));
  assert.deepEqual(done, { mac: 'ok', push: ['ok'], ntfy: 'ok' });
  assert.deepEqual(ran[0].slice(0, 2), ['/usr/bin/osascript', ['-e', 'display notification "Say \\"hi\\"" with title "Corral is not running"']]);
  const push = JSON.parse(decryptPush(ua, sent.find((x) => x.url === ua.sub.endpoint).opts.body).text);
  assert.deepEqual(push, { title: 'Corral is not running', body: 'Say "hi"', tag: 'corral-health', url: '/m' });
  const n = JSON.parse(sent.find((x) => x.url === 'https://ntfy.sh').opts.body);
  assert.deepEqual([n.title, n.tags], ['Corral is not running', ['warning']]);
  fetch.mock.restore();
});

test('tell carries on when the notification fails, and skips push and ntfy that are not set up', async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'corral-health-'));
  fs.writeFileSync(path.join(data, 'push.json'), JSON.stringify({ subs: [] }));
  const done = await health.tell({ data }, { title: 't', body: 'b' }, () => { throw new Error('no osascript'); });
  assert.deepEqual(done, { mac: 'failed', ntfy: 'off' });
  // With no run function given, child_process.execFileSync is used (mocked here, so no real notification shows).
  const cp = require('child_process');
  const exec = mock.method(cp, 'execFileSync', () => '');
  const real = await health.tell({ data: path.join(data, 'none') }, { title: 't', body: 'b' });
  assert.equal(real.mac, 'ok');
  assert.equal(exec.mock.calls[0].arguments[0], '/usr/bin/osascript');
  exec.mock.restore();
});

test('run as a program, it makes one check and keeps its state (one failure sends nothing)', () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'corral-health-'));
  const cp = require('child_process');
  const r = cp.spawnSync(process.execPath, [path.join(__dirname, '../../scripts/corral-health.js')], {
    encoding: 'utf8', env: { ...process.env, CORRAL_HEALTH_URL: 'http://127.0.0.1:1/api/health', CORRAL_DATA_DIR: data, CORRAL_DEV_DIR: data },
  });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  // Corral never answered, so nothing counts as an outage yet.
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(data, 'health.json'), 'utf8')), { fails: 0, since: null, alerted: false, lastOk: 0, pty: { level: -1 } });
});

test('main keeps its state between runs and logs a notice it sent', async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'corral-health-'));
  const up = await serve((req, res) => res.end(JSON.stringify({ ok: true })));
  const log = mock.method(console, 'log', () => {});
  const cp = require('child_process');
  // sysctl answers nothing useful here (boot time 0), and osascript does nothing.
  const exec = mock.method(cp, 'execFileSync', () => '');
  try {
    assert.deepEqual(await health.main({ CORRAL_HEALTH_URL: up.url, CORRAL_DATA_DIR: data, CORRAL_DEV_DIR: data }, T0 - 1000), { ok: true, sent: null });
    const env = { CORRAL_HEALTH_URL: 'http://127.0.0.1:1/api/health', CORRAL_DATA_DIR: data, CORRAL_DEV_DIR: data };
    assert.deepEqual(await health.main(env, T0), { ok: false, sent: null });
    const second = await health.main(env, T0 + 300000);
    assert.equal(second.sent.mac, 'ok');
    assert.equal(exec.mock.calls.filter((c) => c.arguments[0] === '/usr/bin/osascript').length, 1);
    assert.match(log.mock.calls[0].arguments[0], /Corral is not running: /);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(data, 'health.json'), 'utf8')), { fails: 2, since: T0, alerted: true, lastOk: T0 - 1000, pty: { level: -1 } });
  } finally {
    exec.mock.restore();
    log.mock.restore();
    await up.close();
  }
});

// A folder that looks like /dev with `n` open ptys (and other devices that must not count).
function fakeDev(n) {
  const dev = fs.mkdtempSync(path.join(os.tmpdir(), 'corral-dev-'));
  for (let i = 0; i < n; i++) fs.writeFileSync(path.join(dev, `ttys${String(i).padStart(3, '0')}`), '');
  for (const f of ['ttys', 'ttysx1', 'tty', 'ptmx', 'ttyp0']) fs.writeFileSync(path.join(dev, f), '');
  return dev;
}

test('ptyUse counts only ttys<N> devices, and 0 when the folder cannot be read', () => {
  assert.equal(health.ptyUse(fakeDev(7)), 7);
  assert.equal(health.ptyUse('/no/such/dir'), 0);
  assert.ok(health.ptyUse() >= 0); // the real /dev, read only
});

test('ptyMax reads sysctl, and gives 511 when it cannot', () => {
  assert.equal(health.ptyMax(() => '999\n'), 999);
  assert.equal(health.ptyMax(() => 'odd'), 511);
  assert.equal(health.ptyMax(() => { throw new Error('no sysctl'); }), 511);
});

test('ptyHolders adds up open ptys per program from lsof fields, top 3', () => {
  const out = ['p1', 'cherdr', 'f13', 'f16', 'f19', 'p2', 'ctmux', 'f5', 'p3', 'cnode', 'f7', 'f8',
    'p4', 'cnode', 'f9', 'p5', 'czsh', 'f1', 'x?', ''].join('\n');
  const ran = [];
  assert.equal(health.ptyHolders((...a) => { ran.push(a); return out; }), 'herdr 3, node 3, tmux 1');
  assert.deepEqual(ran[0].slice(0, 2), ['/usr/sbin/lsof', ['-nP', '-Fcf', '/dev/ptmx']]);
  // lsof exits 1 when some files cannot be read, but its stdout still holds the rest.
  assert.equal(health.ptyHolders(() => { throw Object.assign(new Error('exit 1'), { stdout: 'p1\nctmux\nf3\n' }); }), 'tmux 1');
  assert.equal(health.ptyHolders(() => { throw new Error('no lsof'); }), '');
  assert.equal(health.ptyHolders(() => 'f3\n'), ''); // an f line with no process before it
});

test('decidePty warns once at 75%, once at 90%, and again only after use drops below 65%', () => {
  const who = () => 'node 336, herdr 171';
  let r = health.decidePty(undefined, 300, 511, who); // 59%
  assert.deepEqual(r, { notice: null, state: { level: -1 } });
  r = health.decidePty(r.state, 360, 511, who); // 70%: above the reset line, below the first step
  assert.deepEqual(r, { notice: null, state: { level: -1 } });
  r = health.decidePty(r.state, 384, 511, who); // 75%
  assert.equal(r.notice.title, 'Terminals are running out');
  assert.match(r.notice.body, /^384 of 511 terminals \(ptys\) on this Mac are in use \(75%\)\. Most held by: node 336, herdr 171\. At 511, new windows and Terminal fail with "fork failed: Device not configured"\./);
  assert.deepEqual(r.state, { level: 0 });
  r = health.decidePty(r.state, 400, 511, who);
  assert.deepEqual(r, { notice: null, state: { level: 0 } });
  r = health.decidePty(r.state, 340, 511, who); // 67%: still above the reset line, so no new warning later
  assert.deepEqual(r.state, { level: 0 });
  r = health.decidePty(r.state, 470, 511, () => ''); // 92%, and lsof named no one
  assert.match(r.notice.body, /^470 of 511 terminals \(ptys\) on this Mac are in use \(92%\)\. At 511,/);
  assert.deepEqual(r.state, { level: 1 });
  assert.equal(health.decidePty(r.state, 511, 511, who).notice, null);
  r = health.decidePty(r.state, 200, 511, who); // a restart freed them
  assert.deepEqual(r, { notice: null, state: { level: -1 } });
  assert.equal(health.decidePty(r.state, 384, 511).notice.title, 'Terminals are running out');
});

test('main warns about ptys even when Corral is down, and keeps the step it told', async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'corral-health-'));
  const dev = fakeDev(400);
  const log = mock.method(console, 'log', () => {});
  const cp = require('child_process');
  const exec = mock.method(cp, 'execFileSync', (file) => (file === '/usr/sbin/sysctl' ? '511\n' : file === '/usr/sbin/lsof' ? 'p1\ncnode\nf3\n' : ''));
  try {
    const env = { CORRAL_HEALTH_URL: 'http://127.0.0.1:1/api/health', CORRAL_DATA_DIR: data, CORRAL_DEV_DIR: dev };
    const first = await health.main(env, T0);
    assert.equal(first.ok, false);
    assert.equal(first.sent.mac, 'ok');
    assert.match(log.mock.calls[0].arguments[0], /Terminals are running out: /);
    const osa = exec.mock.calls.filter((c) => c.arguments[0] === '/usr/bin/osascript');
    assert.equal(osa.length, 1);
    assert.match(osa[0].arguments[1][1], /400 of 511 terminals .*Most held by: node 1/);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(data, 'health.json'), 'utf8')).pty, { level: 0 });
    assert.equal((await health.main(env, T0 + 300000)).sent, null); // told already; Corral never answered
  } finally {
    exec.mock.restore();
    log.mock.restore();
  }
});
