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
// The script prints nothing and always exits 0. Only its --ask run (questions, lib/hookask.js) prints an answer. Other Claude sessions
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
// a bare PATH), with a short time limit. With a port, a question (AskUserQuestion), and from the evening of
// December 8, 2026 every permission prompt and plan too, also runs
// `node <script> --ask <port>`, which waits for the answers from the pages (lib/hookask.js), for up to ASK_HOURS:
// a question can wait overnight (one waited 10 hours on December 8, 2026). Out of time, the dialog stays open.
// Decided December 8, 2026 (Chester chose "hook answers"), in place of the December 3 rule that the hook
// never answers.
const ASK_HOURS = 24;
function settings(node, script, port) {
  const quote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
  const command = [node, script].map(quote).join(' ');
  const out = { hooks: Object.fromEntries(EVENTS.map((e) => [e, [{ hooks: [{ type: 'command', command, timeout: 5 }] }]])) };
  if (port) {
    // Every tool: questions, permission prompts, and plans (lib/hookask.js).
    out.hooks.PermissionRequest.push({
      hooks: [{ type: 'command', command: `${command} --ask ${Number(port)}`, timeout: ASK_HOURS * 3600 }] });
  }
  return out;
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

// The newest event of each kind for a conversation, from its file, read only from where the last read stopped.
function createHookLog(dir) {
  const seen = new Map(); // session id -> { pos, last: { [event]: the event } }
  function latest(sessionId) {
    if (typeof sessionId !== 'string' || !/^[\w-]{1,100}$/.test(sessionId)) return {};
    const file = path.join(dir, `${sessionId}.jsonl`);
    let size;
    try { size = fs.statSync(file).size; } catch { return {}; }
    let e = seen.get(sessionId);
    if (!e || size < e.pos) e = { pos: 0, last: {} };
    seen.set(sessionId, e);
    if (size === e.pos) return e.last;
    const buf = Buffer.alloc(size - e.pos);
    const fd = fs.openSync(file, 'r');
    try { fs.readSync(fd, buf, 0, buf.length, e.pos); } finally { fs.closeSync(fd); }
    const end = buf.lastIndexOf(0x0a) + 1; // a line still being written waits for the next read
    for (const line of buf.subarray(0, end).toString('utf8').split('\n')) {
      let d;
      try { d = JSON.parse(line); } catch { continue; }
      if (EVENTS.includes(d?.hook_event_name)) e.last[d.hook_event_name] = d;
    }
    e.pos += end;
    return e.last;
  }
  return { latest };
}

// The text of a failed turn. StopFailure's fields were not seen yet (December 3, 2026), so this takes the first
// text it finds among the likely ones, and says only "API error" without one.
function failureText(f) {
  const t = [f.error, f.error?.message, f.message, f.reason].find((x) => typeof x === 'string' && x.trim());
  return t ? `API error: ${t.trim().slice(0, 140)}` : 'API error';
}

// Why a turn stopped, from an Interrupt event.
function stopText(i) {
  if (i.reason === 'permission_denied') return 'You said no to a permission prompt';
  return i.source === 'user' ? 'You stopped it' : `Stopped by ${i.source || 'Claude Code'}`;
}

// What a card says from the window's events (`last` from latest()), given its Claude's state: why the last turn
// ended (stopped or failed) while Claude is idle and nothing was sent since, and what a permission prompt
// asks while one is open. Each is null when it does not apply.
function view(last, { status, waitingFor, lastPromptAt } = {}) {
  const out = { stopped: null, failed: null, ask: null };
  const fresh = (ev) => Boolean(ev) && (!lastPromptAt || ev.at >= lastPromptAt);
  const i = last.Interrupt;
  const f = last.StopFailure;
  if (status === 'idle') {
    if (fresh(f) && (!i || f.at >= i.at)) out.failed = { at: f.at, text: failureText(f) };
    else if (fresh(i)) out.stopped = { at: i.at, text: stopText(i) };
  }
  const p = last.PermissionRequest;
  if (status === 'waiting' && waitingFor === 'permission prompt' && p && (!i || p.at > i.at)) {
    const input = p.tool_input || {};
    out.ask = { at: p.at, tool: String(p.tool_name || 'A tool'), what: String(input.command || input.file_path || input.url || input.description || '').slice(0, 400) };
  }
  return out;
}

// A question read off the screen (server.js questionPrompt), filled in from the AskUserQuestion event of the
// PermissionRequest hook. That event holds the dialog as data, as the Claude app gets it under remote control:
// each question's words, its header, and each answer's label, description, and preview. The screen cuts and
// wraps them (on December 5, 2026 a preview box ran into the answers in the phone's Chat). The screen still
// says which question of the dialog is open, the answers' numbers, and the checkboxes, and answers still go as
// keys, so the question keeps the screen's words for its key. The event fills in the question only when its
// words match the screen's and each of its answers starts as the screen's answer of the same number does;
// otherwise the screen's question is answered as it is. Answers the event has not ("Type something", "Chat
// about this") keep the screen's text.
const squash = (s) => String(s ?? '').replace(/\s+/g, '');
function fillQuestion(q, ev) {
  if (!q || q.review || ev?.tool_name !== 'AskUserQuestion' || !Array.isArray(ev.tool_input?.questions)) return q;
  const asked = ev.tool_input.questions.find((x) => x && squash(x.question) && squash(x.question) === squash(q.text));
  const opts = Array.isArray(asked?.options) ? asked.options : [];
  if (!opts.length || opts.length > q.options.length) return q;
  const same = (a, b) => { const n = Math.min(a.length, b.length, 12); return n > 0 && a.slice(0, n) === b.slice(0, n); };
  if (!opts.every((o, i) => same(squash(o?.label), squash(q.options[i].label)))) return q;
  return {
    ...q,
    text: String(asked.question),
    ...(typeof asked.header === 'string' && asked.header ? { header: asked.header } : {}),
    options: q.options.map((o, i) => {
      const e = opts[i];
      if (!e) return o;
      return { ...o, label: String(e.label).slice(0, 160), detail: String(e.description ?? '').slice(0, 400),
        ...(typeof e.preview === 'string' && e.preview.trim() ? { preview: e.preview.slice(0, MAX_TEXT) } : {}) };
    }),
  };
}

module.exports = { EVENTS, ASK_HOURS, MAX_TEXT, KEEP_DAYS, trim, record, main, settings, prune, createHookLog, failureText, stopText, view, fillQuestion };
