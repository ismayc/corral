#!/usr/bin/env node
// The Claude Code hook in Corral's windows (lib/hooks.js says which events and why). It records the event and
// prints nothing. CORRAL_DATA_DIR changes where the events go, as for scripts/corral-health.js.
const os = require('os');
const path = require('path');
const hooks = require('../lib/hooks');

const data = process.env.CORRAL_DATA_DIR || path.join(os.homedir(), '.local', 'share', 'corral');
hooks.main({ dir: path.join(data, 'hooks') }).then(() => process.exit(0));
