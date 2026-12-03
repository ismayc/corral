// One index of every Claude Code conversation on this Mac, for a search across all of them and for token and
// cost totals by day. It reads ~/.claude/projects/<folder>/<id>.jsonl (the conversations) and
// <folder>/<id>/subagents/*.jsonl (their subagents, which count toward tokens and cost only).
//
// The transcripts are large (3 GB on November 29, 2026), but almost all of it is tool output. What a search
// needs, the prompts you typed and the text Claude wrote back, was 11 MB in 20,000 messages, so it is kept in
// memory. The first read takes a few seconds; after that, each file is read only from where the last read
// stopped, as lib/usage.js does for one window. A line still being written waits for the next read.
const fs = require('fs');
const path = require('path');
const usage = require('./usage');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CHUNK = 16 * 1024 * 1024;
const DAY = 86400000;
const yieldNow = () => new Promise((r) => setImmediate(r));
const parse = (line) => { try { return JSON.parse(line); } catch { return null; } };

// A date on the Mac's clock as 2026-11-29.
function dayKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// The text around the first place `term` appears in `text`, on one line, with … where it was cut.
function snippet(text, term, before = 70, after = 150) {
  const flat = text.replace(/\s+/g, ' ').trim();
  const i = Math.max(0, flat.toLowerCase().indexOf(term));
  const from = Math.max(0, i - before);
  const to = Math.min(flat.length, i + term.length + after);
  return `${from > 0 ? '…' : ''}${flat.slice(from, to)}${to < flat.length ? '…' : ''}`;
}

// typedText(content) turns a user message's content into what you typed (server.js has it).
function createIndex(projects, { typedText, keepDays = 35, every = 15000, now = () => Date.now() }) {
  const files = new Map(); // file -> { at, conv, folder, sub, cwd, title, msgs: [{ who, text, at }], replies: Map }
  let running = null;
  let doneAt = 0;

  // Every transcript file under `projects`, with the conversation it belongs to.
  async function listFiles() {
    const out = [];
    let folders = [];
    try { folders = await fs.promises.readdir(projects, { withFileTypes: true }); } catch { return out; }
    for (const f of folders) {
      if (!f.isDirectory()) continue;
      const dir = path.join(projects, f.name);
      let names = [];
      try { names = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { continue; }
      for (const n of names) {
        if (n.isFile() && n.name.endsWith('.jsonl') && UUID.test(n.name.slice(0, -6))) {
          out.push({ file: path.join(dir, n.name), conv: n.name.slice(0, -6), folder: f.name, sub: false });
        } else if (n.isDirectory() && UUID.test(n.name)) {
          let subs = [];
          try { subs = await fs.promises.readdir(path.join(dir, n.name, 'subagents')); } catch { continue; }
          for (const s of subs) if (s.endsWith('.jsonl')) out.push({ file: path.join(dir, n.name, 'subagents', s), conv: n.name, folder: f.name, sub: true });
        }
      }
    }
    return out;
  }

  // One transcript line into the entry: a reply's usage, a message, the conversation's title, its folder.
  function take(e, line, since) {
    if (!e.cwd && line.includes('"cwd"')) e.cwd = parse(line)?.cwd || null;
    // Where Claude Code auto-compacted the main conversation (lib/alerts.js learns its warning line from these).
    if (line.includes('"compact_boundary"')) {
      const d = parse(line);
      const m = d?.compactMetadata;
      if (m?.trigger === 'auto' && !e.sub && !d.isSidechain && m.preTokens > 0) e.compacts.set(d.uuid, { at: Date.parse(d.timestamp) || 0, tokens: m.preTokens });
      return;
    }
    const user = /"type":\s*"user"/.test(line) && !line.includes('"tool_use_id"');
    const reply = /"type":\s*"assistant"/.test(line);
    const title = line.includes('"ai-title"');
    if (!user && !reply && !title && !line.includes('"queued_command"')) return;
    const d = parse(line);
    if (!d) return;
    if (title) { if (typeof d.aiTitle === 'string') e.title = d.aiTitle; return; }
    const at = Date.parse(d.timestamp) || null;
    const m = d.message;
    if (d.type === 'assistant' && m?.usage && typeof m.model === 'string' && m.model !== '<synthetic>' && at && at >= since) {
      e.replies.set(m.id || d.uuid, { model: m.model, usage: m.usage, at });
    }
    if (e.sub || d.isSidechain) return;
    if (d.type === 'user' && !d.isMeta && !d.isCompactSummary) {
      const t = typedText(m?.content);
      if (t) e.msgs.push({ who: 'you', text: t, at });
    } else if (d.type === 'attachment' && d.attachment?.type === 'queued_command' && d.attachment.origin?.kind === 'human') {
      const t = typedText(d.attachment.prompt);
      if (t) e.msgs.push({ who: 'you', text: t, at });
    } else if (d.type === 'assistant' && Array.isArray(m?.content)) {
      const t = m.content.filter((x) => x?.type === 'text' && x.text.trim()).map((x) => x.text.trim()).join('\n\n');
      if (t) e.msgs.push({ who: 'claude', text: t, at });
    }
  }

  // Reads what was added to one file since the last read.
  async function readFile(f, size, mtimeMs, since) {
    let e = files.get(f.file);
    if (!e || size < e.at) e = { at: 0, conv: f.conv, folder: f.folder, sub: f.sub, cwd: null, title: null, msgs: [], replies: new Map(), compacts: new Map() };
    e.mtimeMs = mtimeMs;
    files.set(f.file, e);
    if (size <= e.at) return;
    const fh = await fs.promises.open(f.file, 'r');
    try {
      let pos = e.at;
      let rest = Buffer.alloc(0);
      while (pos < size) {
        const buf = Buffer.alloc(Math.min(CHUNK, size - pos));
        const { bytesRead } = await fh.read(buf, 0, buf.length, pos);
        if (!bytesRead) break;
        pos += bytesRead;
        const all = Buffer.concat([rest, buf.subarray(0, bytesRead)]);
        const end = all.lastIndexOf(0x0a) + 1;
        for (const line of all.subarray(0, end).toString('utf8').split('\n')) if (line) take(e, line, since);
        rest = all.subarray(end);
        e.at = pos - rest.length;
        await yieldNow();
      }
    } finally { await fh.close(); }
  }

  async function run() {
    const since = now() - keepDays * DAY;
    const seen = new Set();
    for (const f of await listFiles()) {
      seen.add(f.file);
      try {
        const { size, mtimeMs } = await fs.promises.stat(f.file);
        await readFile(f, size, mtimeMs, since);
      } catch {}
    }
    for (const k of files.keys()) if (!seen.has(k)) files.delete(k);
    for (const e of files.values()) for (const [id, r] of e.replies) if (r.at < since) e.replies.delete(id);
    doneAt = now();
  }

  // Reads anything new, at most once every `every` ms; callers at the same time share one read.
  function refresh(force = false) {
    if (running) return running;
    if (!force && doneAt && now() - doneAt < every) return Promise.resolve();
    running = run().finally(() => { running = null; });
    return running;
  }

  // The context size at each of the newest `n` auto-compacts on this Mac, newest first. A resumed conversation
  // copies earlier lines into its new file, so each compact counts once (by its line's uuid).
  function recentCompacts(n) {
    const all = new Map();
    for (const e of files.values()) for (const [id, c] of e.compacts) all.set(id, c);
    return [...all.values()].sort((a, b) => b.at - a.at).slice(0, n).map((c) => c.tokens);
  }

  // The conversation entries (not subagents), by conversation id.
  const conversations = () => [...files.values()].filter((e) => !e.sub);

  // Conversations whose prompts or replies hold every word of `q`, newest match first: for each, its folder,
  // title, how many messages match, and the newest three as snippets.
  function search(q, limit = 40) {
    const terms = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length || terms.join(' ').length < 2) return { query: String(q || ''), results: [], total: 0 };
    const results = [];
    for (const e of conversations()) {
      const hits = e.msgs.filter((m) => { const t = m.text.toLowerCase(); return terms.every((w) => t.includes(w)); });
      if (!hits.length) continue;
      const first = e.msgs.find((m) => m.who === 'you');
      const newest = hits.slice(-3).reverse();
      results.push({
        id: e.conv, cwd: e.cwd, folder: e.folder,
        title: (e.title || first?.text || 'Untitled conversation').replace(/\s+/g, ' ').slice(0, 160),
        updated: e.mtimeMs, count: hits.length, last: newest[0].at || e.mtimeMs,
        hits: newest.map((m) => ({ who: m.who, at: m.at, text: snippet(m.text, terms[0]) })),
      });
    }
    results.sort((a, b) => b.last - a.last);
    return { query: String(q), results: results.slice(0, limit), total: results.length };
  }

  // Tokens and the estimated cost at API prices, by day for the last `days` days (today last), with today's
  // and the last 7 days' sums, and the projects that cost most in those 7 days.
  function totals(days = 14) {
    const t = now();
    const keys = [];
    for (let i = days - 1; i >= 0; i--) keys.push(dayKey(t - i * DAY));
    const blank = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, tokens: 0, cost: 0, unpriced: 0 });
    const byDay = new Map(keys.map((k) => [k, { date: k, ...blank() }]));
    const week = new Set(keys.slice(-7));
    const byProject = new Map();
    const cwdOf = new Map();
    for (const e of files.values()) if (!e.sub && e.cwd) cwdOf.set(e.conv, e.cwd);
    const add = (o, u, c) => {
      o.input += Number(u.input_tokens) || 0;
      o.output += Number(u.output_tokens) || 0;
      o.cacheRead += Number(u.cache_read_input_tokens) || 0;
      o.cacheWrite += Number(u.cache_creation_input_tokens) || 0;
      o.tokens = o.input + o.output + o.cacheRead + o.cacheWrite;
      if (c === null) o.unpriced++; else o.cost += c;
    };
    // A resumed or forked conversation copies earlier replies into its new file (215 of 50,233 replies on
    // November 29, 2026), so each message id counts once.
    const counted = new Set();
    for (const e of files.values()) {
      for (const [id, r] of e.replies) {
        const day = byDay.get(dayKey(r.at));
        if (!day || counted.has(id)) continue;
        counted.add(id);
        const c = usage.replyCost(r.model, r.usage);
        add(day, r.usage, c);
        if (!week.has(day.date)) continue;
        const cwd = e.cwd || cwdOf.get(e.conv) || e.folder;
        if (!byProject.has(cwd)) byProject.set(cwd, { cwd, name: path.basename(cwd), ...blank() });
        add(byProject.get(cwd), r.usage, c);
      }
    }
    const list = [...byDay.values()];
    const sum = (rows) => rows.reduce((o, d) => {
      for (const k of Object.keys(o)) o[k] += d[k];
      return o;
    }, blank());
    return {
      days: list, today: sum(list.slice(-1)), week: sum(list.slice(-7)),
      projects: [...byProject.values()].sort((a, b) => b.cost - a.cost || b.tokens - a.tokens).slice(0, 8),
      at: doneAt || null,
    };
  }

  // The conversation entry for an id, or null.
  const find = (id) => (UUID.test(String(id)) ? conversations().find((e) => e.conv === id) || null : null);

  return { refresh, search, totals, find, recentCompacts, files, get ready() { return Boolean(doneAt); } };
}

module.exports = { UUID, DAY, dayKey, snippet, createIndex };
