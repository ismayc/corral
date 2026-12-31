// node-pty itself (the real one, not the FakePty of the other server tests): starting and ending processes must
// not leave ptys open in this process. node-pty 1.1.0 on macOS kept two per process (the child's end and a
// reserved master). Corral starts one for each window and each phone attach, so the server ran the Mac out of
// ptys (kern.tty.ptmx_max, 511) after 2 days 18 hours on December 30, 2026: tmux and Terminal failed with
// "fork failed: Device not configured". This test fails on that version, and on any upgrade that brings it back.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const pty = require('node-pty');

// The ptys this process holds open. Linux names them in /proc/self/fd; macOS has no links there, so it reads
// each fd's device number: major 15 is a pty master (/dev/ptmx), major 16 a child's end (/dev/ttys<N>).
function openPtys() {
  if (fs.existsSync('/proc/self/fd')) {
    return fs.readdirSync('/proc/self/fd').filter((fd) => {
      try { return /^\/dev\/(ptmx|pts\/)/.test(fs.readlinkSync(`/proc/self/fd/${fd}`)); } catch { return false; }
    }).length;
  }
  let n = 0;
  for (const fd of fs.readdirSync('/dev/fd')) {
    try {
      const st = fs.fstatSync(Number(fd));
      if (st.isCharacterDevice() && [15, 16].includes(st.rdev >>> 24)) n++;
    } catch { /* closed while listing, such as the fd readdirSync used */ }
  }
  return n;
}

const exited = (p) => new Promise((resolve) => p.onExit(resolve));
const settle = () => new Promise((r) => setTimeout(r, 200));

test('processes that exit by themselves leave no ptys open', async () => {
  const before = openPtys();
  for (let i = 0; i < 20; i++) {
    const p = pty.spawn('/bin/sh', ['-c', 'exit 0'], { name: 'xterm-256color', cols: 100, rows: 30, cwd: '/', env: { PATH: '/usr/bin:/bin' } });
    p.onData(() => {});
    await exited(p);
  }
  await settle();
  assert.equal(openPtys() - before, 0, 'ptys left open after 20 processes');
});

test('processes ended with kill(), as Corral does when a window or a phone attach closes, leave no ptys open', async () => {
  const before = openPtys();
  for (let i = 0; i < 20; i++) {
    const p = pty.spawn('/bin/sleep', ['30'], { name: 'xterm-256color', cols: 100, rows: 30, cwd: '/', env: { PATH: '/usr/bin:/bin' } });
    const done = exited(p);
    assert.ok(openPtys() > before, 'a running process holds a pty, so the count can see one');
    p.kill();
    await done;
  }
  await settle();
  assert.equal(openPtys() - before, 0, 'ptys left open after 20 killed processes');
});
