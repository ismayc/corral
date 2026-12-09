#!/usr/bin/env node
// The Claude Code hook in Corral's windows (lib/hooks.js says which events and why). It records the event and
// prints nothing. CORRAL_DATA_DIR changes where the events go, as for scripts/corral-health.js.
//
// With --ask <port> it runs for Claude's questions (AskUserQuestion), permission prompts, and plans, alongside the
// recording run: it hands the dialog to Corral's server on that port and waits for the answers given on the phone
// or the Mac page, then prints them for Claude Code (lib/hookask.js). The dialog stays open in the terminal and the Claude app
// meanwhile, and whichever answers first counts.
const http = require('http');
const os = require('os');
const path = require('path');
const hooks = require('../lib/hooks');
const { waitForAnswer } = require('../lib/hookask');

const data = process.env.CORRAL_DATA_DIR || path.join(os.homedir(), '.local', 'share', 'corral');
const at = process.argv.indexOf('--ask');

if (at < 0) {
  hooks.main({ dir: path.join(data, 'hooks') }).then(() => process.exit(0));
} else {
  const port = Number(process.argv[at + 1]) || 8777;
  // A local POST needs Corral's own host and origin (server.js refuses others). Tests connect to another port
  // than the one the server names, and set CORRAL_HOOK_NAMED_PORT to it.
  const named = Number(process.env.CORRAL_HOOK_NAMED_PORT) || port;
  const call = (method, p, body) => new Promise((resolve, reject) => {
    const text = body ? JSON.stringify(body) : '';
    const req = http.request({ host: '127.0.0.1', port, path: p, method, timeout: 5000,
      headers: { Host: `127.0.0.1:${named}`, Origin: `http://127.0.0.1:${named}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let parsed = null;
        try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {}
        resolve({ status: res.statusCode, body: parsed });
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end(text);
  });
  // Claude Code gone (the hook's parent changed) means nobody waits for an answer.
  const parent = process.ppid;
  const alive = () => process.ppid === parent;
  const chunks = [];
  process.stdin.on('data', (c) => chunks.push(c));
  process.stdin.on('end', async () => {
    let ev = null;
    try { ev = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {}
    const out = ev ? await waitForAnswer(ev, { call, alive, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) }) : '';
    if (out) process.stdout.write(`${out}\n`);
    process.exit(0);
  });
}
