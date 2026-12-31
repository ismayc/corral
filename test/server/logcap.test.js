// lib/logcap.js and the server's use of it: server.log stays under its limit while the server runs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { LOG_MAX_BYTES, capLog } = require('../../lib/logcap');
const { loadServer } = require('../helpers/server');

// A log file opened for appending, as the launcher's `>>` opens server.log, with `bytes` in it.
function appendLog(bytes) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corral-log-'));
  const file = path.join(dir, 'server.log');
  const fd = fs.openSync(file, 'a');
  fs.writeSync(fd, 'x'.repeat(bytes));
  return { file, fd };
}

test('a log past its limit is copied to .1 and emptied, and the next line starts the file', () => {
  assert.equal(LOG_MAX_BYTES, 5 * 1024 * 1024);
  const { file, fd } = appendLog(150);
  fs.writeFileSync(`${file}.1`, 'older');
  assert.equal(capLog(file, { fd, max: 100 }), 'capped');
  assert.equal(fs.readFileSync(`${file}.1`, 'utf8'), 'x'.repeat(150)); // replaces the one before
  assert.equal(fs.statSync(file).size, 0);
  fs.writeSync(fd, 'next line\n'); // appending: no gap of zeros where the old lines were
  assert.equal(fs.readFileSync(file, 'utf8'), 'next line\n');
  assert.equal(capLog(file, { fd, max: 100 }), 'small');
  fs.closeSync(fd);
});

test('a log is left alone when it is small, or when this process does not write to it', () => {
  const { file, fd } = appendLog(50);
  assert.equal(capLog(file, { fd, max: 100 }), 'small');
  const other = appendLog(500);
  assert.equal(capLog(file, { fd: other.fd, max: 100 }), 'not ours'); // output goes to another file
  assert.equal(fs.statSync(other.file).size, 500);
  assert.equal(capLog('/no/such/server.log', { fd, max: 100 }), 'not ours');
  assert.equal(capLog(file, { fd: 987654, max: 100 }), 'not ours'); // no such output
  const dir = path.dirname(file);
  const dirFd = fs.openSync(dir, 'r');
  assert.equal(capLog(dir, { fd: dirFd, max: 0 }), 'not ours'); // not a file
  fs.closeSync(dirFd);
  // Same inode on another device is not the same file.
  const fake = { fstatSync: () => ({ isFile: () => true, ino: 1, dev: 1, size: 999 }), statSync: () => ({ ino: 1, dev: 2 }) };
  assert.equal(capLog(file, { fsx: fake, max: 100 }), 'not ours');
  // A copy that fails (a full disk, say) leaves the log as it was.
  const full = { ...fs, copyFileSync: () => { throw new Error('ENOSPC'); } };
  const big = appendLog(500);
  assert.equal(capLog(big.file, { fd: big.fd, max: 100, fsx: full }), 'not ours');
  assert.equal(fs.statSync(big.file).size, 500);
  for (const f of [fd, other.fd, big.fd]) fs.closeSync(f);
  assert.equal(capLog(file), 'not ours'); // this test's own stdout is not that file
});

test('the server caps its own server.log, and says so in the new one', (t) => {
  const h = loadServer();
  const logs = [];
  t.mock.method(console, 'log', (m) => logs.push(m));
  const file = path.join(h.home, '.local/share/corral/server.log');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'x'.repeat(10));
  h.srv.capServerLog(); // stdout here is not that file
  assert.deepEqual(logs, []);
  const real = fs.fstatSync;
  t.mock.method(fs, 'fstatSync', (fd, ...rest) => (fd === 1 ? { ...real(fs.openSync(file, 'r')), isFile: () => true, size: 6 * 1024 * 1024 } : real(fd, ...rest)));
  const realTrunc = fs.ftruncateSync;
  const cut = [];
  t.mock.method(fs, 'ftruncateSync', (fd, n) => { // fd 1 stands for the log; fs.truncateSync itself uses this too
    if (fd !== 1) return realTrunc(fd, n);
    cut.push(n);
    const own = fs.openSync(file, 'r+');
    realTrunc(own, n);
    fs.closeSync(own);
  });
  h.srv.capServerLog();
  assert.equal(fs.readFileSync(`${file}.1`, 'utf8'), 'x'.repeat(10));
  assert.equal(fs.statSync(file).size, 0);
  assert.deepEqual(cut, [0]);
  assert.match(logs[0], /^server\.log passed 5242880 bytes; the earlier lines are in server\.log\.1$/);
});
