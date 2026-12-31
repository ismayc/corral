// lib/node-version.js: the server stops at once, with a clear message, on a Node older than 24.
const test = require('node:test');
const assert = require('node:assert/strict');
const { NODE_MIN, assertNode } = require('../../lib/node-version');

test('assertNode accepts Node 24 and later', () => {
  assert.equal(NODE_MIN, 24);
  for (const v of ['24.0.0', '24.11.1', '25.1.0', process.versions.node]) assert.doesNotThrow(() => assertNode(v));
});

test('assertNode refuses an older or unreadable version, and says what to do', () => {
  assert.throws(() => assertNode('22.23.1'), /^Error: Corral needs Node 24 or later, and this is Node 22\.23\.1\. Install Node 24 \(for example, nvm install 24\)/);
  assert.throws(() => assertNode('23.9.0'), /Node 23\.9\.0/);
  assert.throws(() => assertNode('odd'), /this is Node odd/);
});
