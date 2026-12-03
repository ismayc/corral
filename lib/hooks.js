// Claude Code hooks for Corral's windows only: Corral starts `claude --settings <data>/hooks-settings.json`,
// and that file runs scripts/corral-hook.js on four events (decided December 3, 2026):
//   PermissionRequest  the tool and its exact input, so the phone need not read the prompt off the screen
//   Interrupt          who stopped a turn: a person, another session, or the system (new in 2.1.335)
//   StopFailure        a turn that ended on an API error, for example after the Mac woke
//   PostCompact        each compact as it happens
// The script appends each event, as Claude Code sent it, to <data>/hooks/<session_id>.jsonl. Long strings are
// cut, and the transcript path and a compact's summary (a copy of the conversation) are left out.
//
// Seen from Claude Code 2.1.335 on December 3, 2026 (a scratch Haiku session):
//   PermissionRequest  tool_name, tool_input ({ command, description } for Bash), permission_mode,
//                      permission_suggestions, prompt_id
//   Interrupt          source "user", via "terminal", reason "permission_denied" (Esc on a prompt) or "stop"
//                      (Esc while working)
//   PostCompact        trigger "manual" or "auto", compact_summary; no token count, so lib/alerts.js still
//                      learns compact sizes from the transcripts
//   StopFailure        not seen yet (it needs an API error)
// The script prints nothing and always exits 0: a hook's output can steer Claude Code (a PermissionRequest hook's can allow or deny), and Corral only listens. Other Claude sessions
// on the Mac are not changed. Open windows get the hooks the next time they start or resume.
const fs = require('fs');
const path = require('path');

const EVENTS = ['PermissionRequest', 'Interrupt', 'StopFailure', 'PostCompact'];
const MAX_TEXT = 2000;
const KEEP_DAYS = 14;
const DAY = 86400000;

// Strings over MAX_TEXT are cut, at any depth.
function trim(v) {
  if (typeof v === 'string') return v.length > MAX_TEXT ? `${v.slice(0, MAX_TEXT)}…` : v;
  if (Array.isArray(v)) return v.map(trim);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, trim(x)]));
  return v;
}

// One event, as the hook got it on stdin, into its session's file. Answers the file, or null when the input
// is not an event Corral keeps.
function record(text, { dir, now = Date.now() }) {
  let d;
  try { d = JSON.parse(text); } catch { return null; }
  if (!d || typeof d.session_id !== 'string' || !/^[\w-]{1,100}$/.test(d.session_id)) return null;
  const { transcript_path: _t, compact_summary: _c, ...rest } = d;
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `${d.session_id}.jsonl`);
  fs.appendFileSync(file, `${JSON.stringify({ at: now, ...trim(rest) })}\n`, { mode: 0o600 });
  return file;
}

// What scripts/corral-hook.js runs: read stdin to its end, record it, never fail.
function main({ stdin = process.stdin, dir } = {}) {
  return new Promise((resolve) => {
    const chunks = [];
    stdin.on('data', (c) => chunks.push(c));
    stdin.on('error', () => resolve(null));
    stdin.on('end', () => {
      try { resolve(record(Buffer.concat(chunks).toString('utf8'), { dir })); } catch { resolve(null); }
    });
  });
}

// The settings file's content: each event runs `node <script>` (node by its full path, as a Dock start has
// a bare PATH), with a short time limit.
function settings(node, script) {
  const command = [node, script].map((s) => `'${String(s).replace(/'/g, `'\\''`)}'`).join(' ');
  return { hooks: Object.fromEntries(EVENTS.map((e) => [e, [{ hooks: [{ type: 'command', command, timeout: 5 }] }]])) };
}

// Event files not written to in KEEP_DAYS are deleted. Answers how many.
function prune(dir, now = Date.now()) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return 0; }
  let n = 0;
  for (const name of names) {
    const file = path.join(dir, name);
    try { if (name.endsWith('.jsonl') && now - fs.statSync(file).mtimeMs > KEEP_DAYS * DAY) { fs.unlinkSync(file); n++; } } catch {}
  }
  return n;
}

module.exports = { EVENTS, MAX_TEXT, KEEP_DAYS, trim, record, main, settings, prune };
