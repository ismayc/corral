// Claude's PushNotification tool: Claude Code sends its message as a desktop notification, and to the phone
// only through Remote Control. Corral reads the call from the window's transcript and sends the message
// through its own Web Push and ntfy paths instead.
//
// Each look reads only what was added to the transcript since the last look. The first look at a transcript
// only records where it ends, so a restart or a new window does not repeat old messages. A line still being
// written waits for the next look. The input is { message, status: "proactive" } (the tool's schema, Claude
// Code 2.1.337, December 7, 2026).
const fs = require('fs');

const MAX_MESSAGE = 300;
const MAX_READ = 8 * 1024 * 1024; // more than this added between two looks: only the last part is read

function createAsks() {
  const pos = new Map(); // transcript file -> bytes read

  // The PushNotification messages added to `file` since the last look, oldest first.
  function since(file) {
    let size;
    try { size = fs.statSync(file).size; } catch { pos.delete(file); return []; }
    const was = pos.get(file);
    if (was === undefined || size < was) { pos.set(file, size); return []; }
    if (size === was) return [];
    const start = Math.max(was, size - MAX_READ);
    const buf = Buffer.alloc(size - start);
    const fd = fs.openSync(file, 'r');
    try { fs.readSync(fd, buf, 0, buf.length, start); } finally { fs.closeSync(fd); }
    const end = buf.lastIndexOf(0x0a) + 1;
    pos.set(file, start + end);
    const out = [];
    for (const line of buf.subarray(0, end).toString('utf8').split('\n')) {
      if (!line.includes('"PushNotification"')) continue;
      let d;
      try { d = JSON.parse(line); } catch { continue; }
      if (d.type !== 'assistant' || d.isSidechain || !Array.isArray(d.message?.content)) continue;
      for (const x of d.message.content) {
        const m = x?.type === 'tool_use' && x.name === 'PushNotification' && typeof x.input?.message === 'string' ? x.input.message.trim() : '';
        if (m) out.push(m.length > MAX_MESSAGE ? `${m.slice(0, MAX_MESSAGE - 1)}…` : m);
      }
    }
    return out;
  }

  // Forget the files not in `keep` (the transcripts of the live windows).
  function keepOnly(keep) {
    for (const f of pos.keys()) if (!keep.has(f)) pos.delete(f);
  }

  return { since, keepOnly };
}

module.exports = { MAX_MESSAGE, MAX_READ, createAsks };
