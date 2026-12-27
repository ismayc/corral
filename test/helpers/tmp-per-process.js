// Gives each test process its own temp folder and deletes it when the process exits. The test scripts in
// package.json load this with --require, which node --test passes on to every test file's process. The tests
// call fs.mkdtempSync(os.tmpdir() ...) in about 40 places and never removed what they made: by December 27,
// 2026 the user temp folder held 245,000 corral-test-, corral-tx-, and http- folders (26.7 GiB). os.tmpdir()
// reads TMPDIR on each call, so pointing TMPDIR here moves all of them, and any new ones, into this folder.
// A killed process still leaves its one folder behind.
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corral-run-'));
const rmSync = fs.rmSync; // kept before any test can mock fs
process.env.TMPDIR = dir;
process.on('exit', () => {
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* nothing more to do at exit */ }
});
