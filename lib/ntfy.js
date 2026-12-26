// ntfy (https://ntfy.sh) as a second way to hear from Corral, for a phone where Web Push does not arrive.
// Anyone who knows a topic's name on the public ntfy.sh server can read its messages, so the topic is a long
// random name made here, and a message says only which window and why (no prompt, no reply, no command).
// A button (cleanActions) carries a link, which anyone reading the topic sees too: Corral's only button links
// to its own tailnet address, which answers no one outside the tailnet, with a one-time code.
// Settings are kept in ntfy.json in Corral's data folder.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SERVER = 'https://ntfy.sh';
// Kinds of notice that get ntfy's warning sign instead of a check mark.
const WARN = new Set(['permission', 'context', 'limit', 'health', 'job']);
const newTopic = () => `corral-${crypto.randomBytes(18).toString('base64url')}`;

// Buttons on a message (ntfy's "action buttons", at most 3): a `view` button opens its link, an `http` button
// makes the phone send a request to it. Only these two kinds and their plain fields are kept, and an https
// link only. Anything else in the list drops the whole list, so the message goes out without buttons.
const METHODS = new Set(['GET', 'POST', 'PUT', 'DELETE']);
function cleanActions(actions) {
  if (!Array.isArray(actions) || !actions.length || actions.length > 3) return null;
  const out = [];
  for (const a of actions) {
    if (!a || !['view', 'http'].includes(a.action)) return null;
    if (typeof a.label !== 'string' || !a.label.trim() || a.label.length > 40) return null;
    if (typeof a.url !== 'string' || a.url.length > 2000 || !/^https:\/\/[^\s]+$/.test(a.url)) return null;
    if (a.clear !== undefined && typeof a.clear !== 'boolean') return null;
    const b = { action: a.action, label: a.label, url: a.url };
    if (a.action === 'http' && a.method !== undefined) {
      if (!METHODS.has(a.method)) return null;
      b.method = a.method;
    }
    if (a.clear !== undefined) b.clear = a.clear;
    out.push(b);
  }
  return out;
}

function createNtfy(file) {
  // only: 'wrapped' limits ntfy to the notice that a space was closed after /wrap-up, or why not (Chester,
  // December 25, 2026: "limit ntfy to just the wrapped-up notice"); null sends every notice. Kept even before a topic is made.
  let conf = { on: false, topic: null, only: null };
  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (d?.only === 'wrapped') conf.only = 'wrapped';
    if (typeof d?.topic === 'string' && /^corral-[\w-]{20,}$/.test(d.topic)) conf = { ...conf, on: d.on === true, topic: d.topic };
  } catch {}
  const save = () => {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(conf, null, 2), { mode: 0o600 });
      return true;
    } catch (e) { console.error('ntfy save failed:', e.message); return false; }
  };
  const view = () => ({ on: conf.on, topic: conf.topic, only: conf.only, server: SERVER, url: conf.topic ? `${SERVER}/${conf.topic}` : null });
  return {
    view,
    get on() { return conf.on && Boolean(conf.topic); },
    // {on} turns it on or off (a topic is made the first time); {newTopic: true} replaces the topic, so a
    // phone subscribed to the old one stops hearing; {only: 'wrapped' or 'all'} picks which notices go.
    set(body) {
      const only = body?.only === 'wrapped' || body?.only === 'all';
      if (typeof body?.on !== 'boolean' && body?.newTopic !== true && !only) return { status: 400, error: 'send on (true or false), newTopic, or only (wrapped or all)' };
      if (body.newTopic === true || (body.on && !conf.topic)) conf.topic = newTopic();
      if (typeof body.on === 'boolean') conf.on = body.on;
      if (only) conf.only = body.only === 'wrapped' ? 'wrapped' : null;
      return save() ? { status: 200, ...view() } : { status: 500, error: 'could not save the setting' };
    },
    // Sends one message: { title, brief, tag, actions }, where actions (optional) are its buttons (cleanActions).
    // Answers 'ok', 'off', 'skipped' (a notice the `only` setting leaves out), or 'failed'. The test message
    // always goes, so "Send a test" still checks the topic.
    async send({ title, brief, tag, actions }) {
      if (!conf.on || !conf.topic) return 'off';
      if (conf.only === 'wrapped' && tag !== 'wrapped' && tag !== 'test') return 'skipped';
      const buttons = actions === undefined ? null : cleanActions(actions);
      if (actions !== undefined && !buttons) console.error('ntfy: buttons left off (not valid)');
      try {
        const r = await fetch(SERVER, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ topic: conf.topic, title, message: brief, tags: [WARN.has(tag) ? 'warning' : 'white_check_mark'], priority: tag === 'permission' ? 4 : 3, ...(buttons ? { actions: buttons } : {}) }),
          signal: AbortSignal.timeout(10000),
        });
        if (r.ok) return 'ok';
        console.error(`ntfy answered ${r.status}`);
        return 'failed';
      } catch (e) {
        console.error('ntfy send failed:', e.message);
        return 'failed';
      }
    },
  };
}

module.exports = { SERVER, createNtfy, newTopic, cleanActions };
