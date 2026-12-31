// Slow failures: things that work in every short test but pile up while the server runs for days, until a
// limit of the Mac or of memory is reached. The pty leak of December 30, 2026 was one: each window and phone
// attach left two ptys open, and after 2 days 18 hours the Mac had none left. These tests repeat the
// everyday actions many times and check that what they hold goes back to where it started, and they make
// every long-lived Map and Set in the server either have a size limit or a named rule that empties it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const WebSocket = require('ws');
const { loadServer, listen, PORT, ROOT } = require('../helpers/server');
const { until } = require('../helpers/platform');
const { BoundedMap } = require('../../lib/bounded-map');

const LOCAL = { host: `127.0.0.1:${PORT}`, origin: `http://127.0.0.1:${PORT}` };

// The file descriptors this process holds open (sockets, files, ptys), on Linux or macOS.
const openFds = () => fs.readdirSync(fs.existsSync('/proc/self/fd') ? '/proc/self/fd' : '/dev/fd').length;

async function world(t) {
  const h = loadServer();
  const http = await listen(h.srv);
  t.after(async () => { for (const ws of h.srv.wss.clients) ws.terminate(); await http.close(); });
  const connect = (query) => new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${http.port}/ws?${query}`, { headers: LOCAL });
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
  });
  const closed = (ws) => new Promise((r) => { if (ws.readyState === WebSocket.CLOSED) r(); else ws.on('close', r); ws.close(); });
  return { ...h, http, connect, closed };
}

test('BoundedMap keeps the newest entries up to its limit, and a set moves a key to the newest', () => {
  const m = new BoundedMap(3);
  for (const k of ['a', 'b', 'c']) m.set(k, k);
  m.set('a', 'A'); // now the newest
  m.set('d', 'd'); // drops b, the oldest
  assert.deepEqual([...m], [['c', 'c'], ['a', 'A'], ['d', 'd']]);
  for (let i = 0; i < 1000; i++) m.set(`k${i}`, i);
  assert.equal(m.size, 3);
  assert.ok(m instanceof Map);
  for (const bad of [0, -1, 1.5, '3', undefined]) assert.throws(() => new BoundedMap(bad), /needs a whole number above 0/);
});

// Each Map or Set made at the top level of server.js and lib/*.js lives as long as the server. Each must be a
// BoundedMap, or be listed here with the rule that keeps it small. A new one fails this test until it has one.
const KEPT_SMALL = {
  'server.js': {
    allowedHosts: 'fixed at start', allowedOrigins: 'fixed at start', SHOT_TYPES: 'constant', NTFY_KINDS: 'constant',
    SHELL_NAMES: 'constant', TREE_SKIP: 'constant', VIEW_KINDS: 'constant',
    sessions: 'endSession deletes a window when it closes',
    ledger: 'one per project folder; Forget and rename delete',
    openRoots: 'replaced by each herdr snapshot',
    watchers: 'a socket is deleted when it closes',
    convCache: 'CONV_CACHE_MAX (20), oldest out',
    shotCache: 'SHOT_CACHE_BYTES (64 MB), oldest out',
    lastSeen: 'watch loop drops windows that are gone', questionSeen: 'watch loop drops windows that are gone',
    turnHeld: 'watch loop drops windows that are gone', wrapSeen: 'watch loop drops windows that are gone',
    askFiles: 'watch loop drops conversations that are gone', actCodes: 'ACT_TTL, and replaced per window',
    openWith: 'one per file type Chester chose',
  },
  'lib/history.js': { rowCache: 'one per transcript on disk: History reads every one, so a limit would only reread them' },
  'lib/usage.js': { cache: 'one per transcript on disk: Totals reads every one, so a limit would only reread them' },
  'lib/ntfy.js': { WARN: 'constant', METHODS: 'constant' },
};

test('every long-lived Map and Set in the server has a size limit or a rule that keeps it small', () => {
  const files = ['server.js', ...fs.readdirSync(path.join(ROOT, 'lib')).filter((f) => f.endsWith('.js')).map((f) => `lib/${f}`)];
  const unruled = [];
  const seen = {};
  for (const file of files) {
    const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
    for (const [, name, kind] of src.matchAll(/^(?:const|let|var) (\w+) = new (Map|Set|BoundedMap)\(/gm)) {
      (seen[file] ||= []).push(name);
      if (kind !== 'BoundedMap' && !KEPT_SMALL[file]?.[name]) unruled.push(`${file}: ${name}`);
    }
  }
  assert.deepEqual(unruled, [], 'give each a BoundedMap, or add it to KEPT_SMALL with the rule that empties it');
  // And no rule is left for one that is gone, so the list stays true.
  const stale = Object.entries(KEPT_SMALL).flatMap(([file, names]) => Object.keys(names).filter((n) => !seen[file]?.includes(n)).map((n) => `${file}: ${n}`));
  assert.deepEqual(stale, []);
});

test('the transcript and folder caches stay at their limits however many files they see', async () => {
  const { srv } = loadServer();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corral-paths-'));
  fs.writeFileSync(path.join(dir, 'a.txt'), '');
  for (let i = 0; i < 120; i++) await srv.pathList(path.join(dir, `missing-${i}`)); // a folder each
  assert.ok(srv.pathCache instanceof BoundedMap);
  assert.equal(srv.pathCache.size, srv.pathCache.max);
  for (let i = 0; i < 10; i++) srv.keepShot(`shot-${i}`, { data: Buffer.alloc(16 * 1024 * 1024) });
  const bytes = [...srv.shotCache.values()].reduce((n, v) => n + v.data.length, 0);
  assert.ok(bytes <= 64 * 1024 * 1024, `shot cache holds ${bytes} bytes`);
});

test('300 Mac-page sockets opened and closed on one window leave no clients, watchers, or file descriptors', async (t) => {
  const { srv, connect, closed } = await world(t);
  const s = srv.createSession(os.tmpdir(), 'x');
  await closed(await connect(`id=${s.id}&ev=1`)); // warm up, so lazy setup is not counted
  await until(() => s.clients.size === 0, 'the warm-up socket gone');
  const before = openFds();
  for (let i = 0; i < 300; i++) await closed(await connect(`id=${s.id}&ev=1`));
  await until(() => s.clients.size === 0 && srv.wss.clients.size === 0 && srv.state.watchers.size === 0, 'every socket gone');
  await until(() => openFds() <= before + 2, `file descriptors back near ${before} (now ${openFds()})`);
});

test('300 phone attaches opened and closed end every tmux client they started', async (t) => {
  const { srv, ptys, connect, closed } = await world(t);
  const s = srv.createSession(os.tmpdir(), 'x');
  const first = ptys.length;
  for (let i = 0; i < 300; i++) await closed(await connect(`id=${s.id}&own=1`));
  await until(() => srv.wss.clients.size === 0, 'every socket gone');
  const own = ptys.slice(first);
  assert.equal(own.length, 300);
  await until(() => own.every((p) => p.killed), `${own.filter((p) => !p.killed).length} tmux clients still running`);
  assert.equal(s.pty.killed, false, 'the window itself keeps running');
});

test('100 windows opened and closed leave no window, no running process, and nothing in the watch maps', async (t) => {
  const { srv, ptys, http } = await world(t);
  const startPtys = ptys.length;
  for (let i = 0; i < 100; i++) {
    const s = srv.createSession(os.tmpdir(), `w${i}`);
    assert.equal((await http.request('DELETE', `/api/sessions/${s.id}`)).status, 200);
  }
  assert.equal(srv.sessions.size, 0);
  const started = ptys.slice(startPtys);
  assert.ok(started.length >= 100);
  assert.deepEqual(started.filter((p) => !p.killed).map((p) => p.args.join(' ')), [], 'processes left running');
  // The watch loop forgets closed windows. With notifications on (one phone subscribed), it prunes them one by
  // one rather than clearing everything, so give each map an entry for a closed window first.
  srv.loadPush();
  srv.state.push.subs.push({ endpoint: 'https://push.example/x', keys: {} });
  const gone = 'closed-window';
  srv.lastSeen.set(gone, 'idle');
  srv.state.questionSeen.set(gone, 'q');
  srv.state.turnHeld.set(gone, { turn: {}, at: Date.now() });
  srv.state.wrapSeen.add(gone);
  srv.watchWindows();
  assert.equal(srv.lastSeen.size, 0, 'lastSeen still holds a closed window');
  for (const name of ['questionSeen', 'turnHeld', 'wrapSeen']) assert.equal(srv.state[name].size, 0, `${name} still holds a closed window`);
});
