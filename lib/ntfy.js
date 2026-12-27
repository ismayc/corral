// ntfy (https://ntfy.sh) as a second way to hear from Corral, for a phone where Web Push does not arrive.
// Anyone who knows a topic's name on the public ntfy.sh server can read its messages, so the topic is a long
// random name made here, and a message says only which window and why (no prompt, no reply, no command).
// A button (cleanActions) carries a link, which anyone reading the topic sees too: Corral's buttons link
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

// Quick replies: the words a "your turn" notice offers as buttons, each typed into the window when pressed
// (server.js useAct). At most 3 (ntfy's limit), each one line of 1 to 40 characters. Anyone who knows the
// topic sees them, as button labels.
const DEFAULT_REPLIES = ['go', '/wrap-up'];
function cleanReplies(list) {
  if (!Array.isArray(list) || list.length > 3) return null;
  const out = list.map((t) => (typeof t === 'string' ? t.trim() : ''));
  return out.every((t) => t && t.length <= 40 && !/[\r\n]/.test(t)) ? out : null;
}

function createNtfy(file) {
  let conf = { on: false, topic: null, replies: DEFAULT_REPLIES };
  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    const replies = cleanReplies(d?.replies);
    if (replies) conf.replies = replies;
    if (typeof d?.topic === 'string' && /^corral-[\w-]{20,}$/.test(d.topic)) conf = { ...conf, on: d.on === true, topic: d.topic };
  } catch {}
  const save = () => {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(conf, null, 2), { mode: 0o600 });
      return true;
    } catch (e) { console.error('ntfy save failed:', e.message); return false; }
  };
  const view = () => ({ on: conf.on, topic: conf.topic, replies: conf.replies, server: SERVER, url: conf.topic ? `${SERVER}/${conf.topic}` : null });
  return {
    view,
    get on() { return conf.on && Boolean(conf.topic); },
    // {on} turns it on or off (a topic is made the first time); {newTopic: true} replaces the topic, so a
    // phone subscribed to the old one stops hearing; {replies: [...]} sets the quick replies (cleanReplies).
    set(body) {
      const replies = body && 'replies' in body ? cleanReplies(body.replies) : undefined;
      if (replies === null) return { status: 400, error: 'replies: at most 3, each one line of 1 to 40 characters' };
      if (typeof body?.on !== 'boolean' && body?.newTopic !== true && !replies) return { status: 400, error: 'send on (true or false), newTopic, or replies' };
      if (body.newTopic === true || (body.on && !conf.topic)) conf.topic = newTopic();
      if (typeof body.on === 'boolean') conf.on = body.on;
      if (replies) conf.replies = replies;
      return save() ? { status: 200, ...view() } : { status: 500, error: 'could not save the setting' };
    },
    // Sends one message: { title, brief, tag, actions, click }, where actions (optional) are its buttons
    // (cleanActions) and click (optional) is the https link a tap on the message opens (ntfy's "click action").
    // A click that is not an https link is left off. quiet: true sends it with "X-Firebase: no", so ntfy.sh
    // pushes nothing to an iPhone (its iOS pushes go only through Firebase); the message waits in the ntfy
    // app's list, buttons and all, until the app is opened. Answers 'ok', 'off', or 'failed'.
    async send({ title, brief, tag, actions, click, quiet }) {
      if (!conf.on || !conf.topic) return 'off';
      const buttons = actions === undefined ? null : cleanActions(actions);
      if (actions !== undefined && !buttons) console.error('ntfy: buttons left off (not valid)');
      const link = typeof click === 'string' && click.length <= 2000 && /^https:\/\/[^\s]+$/.test(click) ? click : null;
      try {
        const r = await fetch(SERVER, {
          method: 'POST', headers: { 'Content-Type': 'application/json', ...(quiet ? { 'X-Firebase': 'no' } : {}) },
          body: JSON.stringify({ topic: conf.topic, title, message: brief, tags: [WARN.has(tag) ? 'warning' : 'white_check_mark'], priority: tag === 'permission' ? 4 : 3, ...(buttons ? { actions: buttons } : {}), ...(link ? { click: link } : {}) }),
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

module.exports = { SERVER, DEFAULT_REPLIES, createNtfy, newTopic, cleanActions, cleanReplies };
