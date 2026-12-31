// The oldest Node that Corral runs on. node-pty 1.2.0-beta.19, the first version that does not leak two ptys
// per process on macOS (the leak that ran the Mac out of ptys on December 30, 2026), needs Node 24. On an older
// Node the server must stop at once with a message that says why, not fail later in node-pty. package.json's
// "engines" field and .npmrc's engine-strict make `npm ci` refuse an older Node the same way.
const NODE_MIN = 24;

// Throws when `version` (such as process.versions.node, "24.11.1") is older than NODE_MIN.
function assertNode(version) {
  const major = Number(String(version).split('.')[0]);
  if (!(major >= NODE_MIN)) {
    throw new Error(`Corral needs Node ${NODE_MIN} or later, and this is Node ${version}. Install Node ${NODE_MIN} (for example, nvm install ${NODE_MIN}) and start Corral again.`);
  }
}

module.exports = { NODE_MIN, assertNode };
