const $ = (s) => document.querySelector(s);
// The plan's usage limits strip (limits.js), looked up once: a poll that ends after the page is gone still paints.
const limitsStrip = window.CorralLimits;
const limitsEl = $('#limits');
const api = (url, opts = {}) => fetch(url, {
  ...opts, headers: { 'Content-Type': 'application/json' },
  body: opts.body ? JSON.stringify(opts.body) : undefined,
}).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))));
function load(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } }
function store(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
// h builds an element (strings become text nodes, never HTML); markdown draws Claude's replies. Both are in markdown.js.
const { h, markdown } = corralMd;

// A notice at the top. With `open`, a tap on it runs open (a notice about another window opens that
// window); without, a tap only hides it.
let toastTimer, toastOpen = null;
function toast(msg, open) {
  const t = $('#toast');
  t.textContent = open ? `${msg}. Tap to open it.` : msg; t.hidden = false;
  t.classList.toggle('tap', Boolean(open));
  toastOpen = open || null;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, open ? 6000 : 4000);
}
$('#toast').onclick = () => {
  $('#toast').hidden = true;
  const open = toastOpen;
  toastOpen = null;
  if (open) open();
};

// iOS shrinks the visual viewport, not the layout one, when the keyboard opens; follow it.
// iOS can skip the resize when the keyboard closes (the page went to the background, or dictation
// ended), which left the page at the keyboard-open height with a black band below it. So measure
// again when the page comes back, an input loses focus, or the window resizes, and once more after
// iOS settles. A height that changed without a resize is logged, to show how often it happens.
const vv = window.visualViewport;
const VH_SETTLE_MS = 300;
let vhSet = 0;
function setVh() {
  if (!vv) return;
  vhSet = vv.height;
  document.documentElement.style.setProperty('--vh', `${vhSet}px`);
  window.scrollTo(0, 0);
  if (current) requestAnimationFrame(() => current.fit.fit());
}
function recheckVh(why) {
  const look = () => {
    if (vv.height === vhSet) return;
    clientLog('vh', { why, was: vhSet, now: vv.height, inner: window.innerHeight });
    setVh();
  };
  look();
  setTimeout(look, VH_SETTLE_MS);
}
// A text field with focus is when the keyboard can be open; only then do the view and sheets follow --vh (m.html).
const typingIn = (el) => Boolean(el?.matches?.('input:not([type=checkbox]):not([type=radio]):not([type=button]), textarea, [contenteditable="true"]'));
document.addEventListener('focusin', (e) => document.documentElement.classList.toggle('kb', typingIn(e.target)));
document.addEventListener('focusout', () => document.documentElement.classList.remove('kb'));
if (vv) {
  vv.addEventListener('resize', setVh);
  for (const [target, type] of [[document, 'visibilitychange'], [window, 'pageshow'], [window, 'focusout'], [window, 'resize']]) {
    target.addEventListener(type, () => recheckVh(type));
  }
}

const home = (p) => p?.replace(/^\/Users\/[^/]+/, '~') || '';
function ago(ms) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}
// Claude Code's own status: busy while it works, idle when it is waiting for you.
// "Waiting" is a prompt Claude cannot get past without you: a permission prompt, or another dialog.
function statusOf(w) {
  if (!w.claude) return { cls: '', text: 'Shell', rank: 2 };
  if (w.claude.status === 'waiting') {
    const text = { 'permission prompt': 'Needs permission', 'sandbox request': 'Needs permission', 'input needed': 'Has a question' }[w.claude.waitingFor] || 'Waiting on a prompt';
    return { cls: 'need', text, rank: 0 };
  }
  // Compacting: Claude Code is summarizing the conversation (the server reads it off the screen).
  if (w.claude.status === 'busy' && w.claude.compacting) return { cls: 'busy', text: 'Compacting', rank: 1 };
  if (w.claude.status === 'busy') return { cls: 'busy', text: 'Working', rank: 1 };
  // Auto-compacted: idle after Claude Code compacted the conversation on its own, with nothing typed since.
  // Parked: idle after /clear, with nothing typed since. Both get their own groups, last.
  if (w.claude.status === 'idle' && w.claude.compacted) return { cls: 'idle', text: 'Auto-compacted', rank: 3 };
  if (w.claude.status === 'idle' && w.claude.cleared) return { cls: 'idle', text: 'Parked', rank: 4 };
  // Wrapped up: /wrap-up finished and its work is pushed (the Mac checks git). Its card has a Close button.
  if (w.claude.status === 'idle' && w.claude.wrapped) return { cls: 'idle', text: 'Wrapped up', rank: 7 };
  if (w.claude.status === 'idle') return { cls: 'idle', text: 'Your turn', rank: 0 };
  return { cls: '', text: 'Claude', rank: 1 };
}
const needsYou = (w) => statusOf(w).rank === 0;

// TO-DO: project folders to work on next. Later: folders to look at another time. Both are kept on the Mac
// in categories.json and shared with the Mac page, and a folder is in one at most. A window in a TO-DO
// folder is listed first, and one in a Later folder last, each in its own group, until it is cleared with /clear.
let marks = { todo: [], later: [] };
const MARKS = { todo: 'TO-DO', later: 'Later' };
const TODO_RANK = 5, LATER_RANK = 6;
// Groups folded with a tap on their header (December 9, 2026: TO-DO was in the way on every scroll).
// Kept on this phone only. A folded group still counts its windows, and says how many need you.
let folded = load('corral.m.folded', []);
function toggleFold(rank) {
  folded = folded.includes(rank) ? folded.filter((r) => r !== rank) : [...folded, rank];
  store('corral.m.folded', folded);
  renderList();
}
const isCleared = (w) => w.claude?.status === 'idle' && w.claude.cleared;
const markOf = (w) => (!w.cwd || isCleared(w) ? null : Object.keys(MARKS).find((k) => marks[k].includes(w.cwd)) || null);
const isTodoWin = (w) => markOf(w) === 'todo';
const rankOf = (w) => ({ todo: TODO_RANK, later: LATER_RANK }[markOf(w)] ?? statusOf(w).rank);
async function saveMarks(doc, next) {
  marks = next;
  await api('/api/categories', { method: 'POST', body: { ...doc, ...next } });
}
async function loadTodo() {
  try {
    const doc = await api('/api/categories');
    marks = { todo: doc.todo || [], later: doc.later || [] };
    // A cleared window finishes its TO-DO or Later item.
    const done = windows.filter((w) => w.cwd && isCleared(w)).map((w) => w.cwd);
    if (done.some((r) => marks.todo.includes(r) || marks.later.includes(r))) {
      await saveMarks(doc, { todo: marks.todo.filter((r) => !done.includes(r)), later: marks.later.filter((r) => !done.includes(r)) });
    }
  } catch {}
}
async function toggleMark(w, key) {
  closeSheet();
  try {
    const doc = await api('/api/categories');
    const now = { todo: doc.todo || [], later: doc.later || [] };
    const on = !now[key].includes(w.cwd);
    const next = { todo: now.todo.filter((r) => r !== w.cwd), later: now.later.filter((r) => r !== w.cwd) };
    if (on) next[key].push(w.cwd);
    await saveMarks(doc, next);
    toast(on ? `${w.label} is in ${MARKS[key]}.` : `${w.label} is out of ${MARKS[key]}.`);
  } catch { toast('Could not change that.'); }
  refresh();
}
// The color for a status, as on the Mac's page: yellow working, green your turn (asking included), none for a shell.
const colorOf = (st) => (st.cls === 'need' ? 'idle' : st.cls === 'busy' ? 'working' : st.cls);

// The dot by the open terminal's name: its status color, or red while its connection is down. Called only
// while a terminal is open.
function paintTerm() {
  const w = windows.find((x) => x.id === current.info.id);
  $('#tdot').className = `dot ${current.down ? 'blocked' : w ? colorOf(statusOf(w)) : ''}`;
}

// After an answer given in an open window (its answer bar), once that window no longer waits on a prompt or
// question, the next window that does opens (Chester, December 25, 2026: "after an answer on the phone, open
// the next waiting window"), the one waiting longest first. A dialog of several questions stays until its last.
let advanceFrom = null;
const sinceOf = (w) => w.claude.since || 0;
function advanceTo(w) {
  if (!advanceFrom || advanceFrom !== current.info.id) { advanceFrom = null; return false; }
  if (w?.claude?.status === 'waiting') return false; // the next question of the same dialog, or not settled yet
  advanceFrom = null;
  const next = windows.filter((x) => x.id !== current.info.id && x.claude?.status === 'waiting')
    .sort((a, b) => sinceOf(a) - sinceOf(b))[0];
  if (!next) return false;
  openTerm(next, true);
  toast(`Next: ${next.label} needs you`);
  return true;
}

// What a permission prompt asks, with a button per answer. Esc denies; Claude Code's own "No" answer is
// left out because Deny does the same and is always there. A plan from plan mode (p.plan, read from its
// file) can be read in full, and its Deny is "Tell Claude what to change": Esc leaves Claude in plan mode,
// and the changes go in the message box.
// A permission prompt the Mac could not read off the screen, from the hook's record of it: the tool and what it
// runs. Its answers are not known here, so the button opens the window to answer there.
function hookAskBlock(w) {
  const { tool, what } = w.claude.notes.ask;
  return h('div', { class: 'ask', onclick: (e) => e.stopPropagation() },
    h('pre', {}, what ? `${tool}\n${what}` : tool),
    h('div', { class: 'answers' }, h('button', { class: 'primary', onclick: () => openTerm(w) }, 'Open to answer')));
}

function askBlock(w, showText = true, advance = false) {
  const p = w.prompt;
  const plan = 'plan' in p;
  const answer = async (choice, btn) => {
    let wait = 600; // for a key to reach the dialog; an answer the hook takes is settled on the server already
    for (const b of btn.parentNode.children) b.disabled = true;
    try {
      const r = await fetch(`/api/sessions/${encodeURIComponent(w.id)}/answer`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ choice, key: p.key }),
      });
      const j = await r.json().catch(() => ({}));
      if (p.hook && !j.cancel) wait = 0;
      const denied = plan ? `Plan not approved. Type what to change in ${w.label}'s message box.` : `Denied. ${w.label} will ask what to do instead.`;
      toast(r.ok ? (choice === 'deny' ? denied : `Answered: ${btn.textContent}`) : j.error || 'Could not answer.');
      if (r.ok && advance) advanceFrom = w.id;
    } catch { toast('Could not reach the Mac.'); }
    setTimeout(refresh, wait);
  };
  const readPlan = () => sheet(`${w.label}: the plan`,
    p.plan ? h('div', { class: 'plan md' }, markdown(p.plan)) : h('p', {}, 'Could not read the plan file. The terminal shows it.'));
  const stop = (e) => e.stopPropagation();
  return h('div', { class: 'ask', onclick: stop },
    showText ? h('pre', {}, p.text) : null,
    plan ? h('div', { class: 'answers' }, h('button', { onclick: readPlan }, 'Read the plan')) : null,
    h('div', { class: 'answers' },
      ...p.options.filter((o) => !/^No\b/.test(o.label) || o.n === '1').map((o, i) => h('button', {
        class: i === 0 ? 'primary' : '', onclick: (e) => answer(o.n, e.currentTarget),
      }, o.label)),
      h('button', { class: 'deny', onclick: (e) => answer('deny', e.currentTarget) }, plan ? 'Tell Claude what to change' : 'Deny')));
}

// A question Claude asks (its AskUserQuestion dialog): the question, a button per answer with its
// description, a box for an answer of your own, Next on a question that takes several answers, and Cancel
// (Esc). The list redraws its cards every few seconds, which would wipe a half-typed answer, so a card's
// "Type something" opens the window instead (typing: false).
function questionBlock(w, { text = true, typing = true, advance = false } = {}) {
  const q = w.question;
  const block = h('div', { class: 'ask', onclick: (e) => e.stopPropagation() });
  const answer = async (choice, said, typed) => {
    let wait = 400;
    for (const el of block.querySelectorAll('button, input')) el.disabled = true;
    try {
      const r = await fetch(`/api/sessions/${encodeURIComponent(w.id)}/answer`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: true, choice, key: q.key, ...(typed ? { text: typed } : {}) }),
      });
      const j = await r.json().catch(() => ({}));
      if (q.hook && !j.cancel) wait = 0;
      if (!r.ok) toast(j.error || 'Could not answer.');
      else if (said) toast(said);
      if (r.ok && advance) advanceFrom = w.id;
    } catch { toast('Could not reach the Mac.'); }
    setTimeout(refresh, wait);
  };
  const mine = (o) => {
    if (!typing) return h('button', { onclick: () => openTerm(w) }, 'Type your own answer…');
    const input = h('input', { type: 'text', placeholder: 'Type your own answer', enterkeyhint: 'send' });
    const go = () => { if (input.value.trim()) answer(o.n, `Answered: ${input.value.trim()}`, input.value); };
    input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } };
    return h('div', { class: 'mine' }, input, h('button', { class: 'primary', onclick: go }, 'Send'));
  };
  // An answer with a checkbox toggles it, which needs no notice: the box redraws ticked.
  const button = (o, i) => {
    const box = 'checked' in o;
    return h('button', {
      class: i === 0 && !q.multi ? 'primary' : '', 'aria-pressed': box ? String(o.checked) : null,
      onclick: () => answer(o.n, box ? '' : `Answered: ${o.label}`),
    }, h('span', { class: 'label' }, box ? `${o.checked ? '☑' : '☐'} ${o.label}` : o.label),
    o.detail ? h('span', { class: 'detail' }, o.detail) : null,
    // A preview (a mockup or code from Claude's question, by way of Corral's hook) keeps its spacing.
    o.preview ? h('pre', { class: 'preview' }, o.preview) : null);
  };
  // Corral's hook takes words of your own on a multi-select question too (q.hook); the screen's keys do not.
  const answers = q.options.filter((o) => !(o.free && q.multi && !q.hook)).map((o, i) => (o.free ? mine(o) : button(o, i)));
  block.append(...[
    // A question the hook holds says which of the dialog's questions it is.
    q.step && q.step[1] > 1 && !q.review ? h('div', { class: 'hint' }, `Question ${q.step[0]} of ${q.step[1]}${q.header ? `: ${q.header}` : ''}`) : null,
    text ? h('pre', {}, q.text) : null,
    // Going back to a question shows the answer it had; a new answer takes its place.
    'was' in q ? h('div', { class: 'hint' }, `Your answer was: ${q.was}`) : null,
    h('div', { class: 'answers' }, ...answers,
      q.multi ? h('button', { class: 'primary', onclick: () => answer('next', '') }, 'Next') : null,
      // Skip and Back, as on the Claude app's question card, for a dialog of several questions the hook holds.
      q.skip ? h('button', { onclick: () => answer('skip', '') }, 'Skip') : null,
      q.back ? h('button', { onclick: () => answer('back', '') }, 'Back') : null,
      q.review ? null : h('button', { class: 'deny', onclick: () => answer('deny', 'Cancelled the question.') }, 'Cancel')),
    q.multi && !q.hook && q.options.some((o) => o.free) ? h('div', { class: 'hint' }, 'To add an answer of your own here, type it in the terminal.') : null,
  ].filter(Boolean));
  return block;
}

// The same prompt or question, under the terminal of the window that asks. The terminal shows what Claude
// asks, so there the bar has only the answers; Chat covers the terminal, so there it has the words too.
let askShown = '';
let askWindow = null;
function renderAskbar(w) {
  askWindow = w;
  const bar = $('#askbar');
  const chat = Boolean(current?.chat);
  // Claude waits on a prompt or question whose answers the Mac could not read on the screen (on November 30,
  // 2026 Chat showed nothing at all for one). Say so, and that the window grows to read a question.
  // Claude Code has more waits than these two ("dialog open" for /model or a paused session, "goal proposal",
  // "worker request"); Chat gives each a notice, so it never shows nothing while Claude waits.
  const unread = !w?.prompt && !w?.question && w?.claude?.status === 'waiting' ? w.claude.waitingFor || 'other' : '';
  const trust = !w?.prompt && !w?.question && !unread && current?.trust;
  // A Questions block that closes Claude's last reply (public/choices.js): the Mac sends one only while Claude
  // is idle, so never with a prompt, a question, or an unread wait.
  const choices = trust ? null : w?.claude?.choices;
  const key = w?.prompt || w?.question ? JSON.stringify([w.prompt || w.question, chat]) : unread ? `unread:${unread}` : trust ? 'trust' : choices ? `choices:${choices.key}` : '';
  if (key === askShown) return;
  askShown = key;
  bar.hidden = !key;
  if (w?.prompt) bar.replaceChildren(h('div', { class: 'head' }, 'Claude is asking for permission. Answer:'), askBlock(w, chat, true));
  else if (w?.question) bar.replaceChildren(h('div', { class: 'head' }, w.question.review ? 'Check your answers, then submit:' : 'Claude has a question. Answer:'), questionBlock(w, { text: chat, advance: true }));
  else if (unread) {
    bar.replaceChildren(h('div', { class: 'head' }, {
      'input needed': 'Claude has a question, but its answers are not on the screen yet. Corral makes the window taller to read them. If this stays, answer in the terminal.',
      'permission prompt': 'Claude is asking for permission, but its answers are not on the screen yet. Corral makes the window taller to read them. If this stays, answer in the terminal.',
      'sandbox request': 'Claude asks to reach the network outside its sandbox, but Corral cannot read the answers. Answer in the terminal.',
    }[unread] || 'Claude is waiting on a dialog that Chat cannot show. Answer in the terminal.'));
  } else if (trust) {
    bar.replaceChildren(h('div', { class: 'head' }, 'Claude Code asks whether to trust this folder.'),
      h('div', { class: 'ask' }, h('div', { class: 'answers' },
        h('button', { class: 'primary', onclick: (e) => answerTrust(e.currentTarget) }, 'Yes, I trust this folder'))));
  } else if (choices) {
    bar.replaceChildren(h('div', { class: 'head' }, 'Claude asks. Tap your answers:'), choicesBlock(w));
  }
  requestAnimationFrame(() => current?.fit.fit());
}

// Claude Code's folder trust dialog ("❯ No, exit / Yes, I trust this folder"), read from the terminal's
// screen. Claude Code writes no session file until the folder is trusted, so the Mac cannot report the
// dialog; the screen is the only sign. Returns null, or whether ❯ is on Yes.
function trustDialog(term) {
  const b = term.buffer.active;
  const lines = [];
  for (let i = b.baseY; i < b.baseY + term.rows; i++) lines.push(b.getLine(i)?.translateToString(true) ?? '');
  const tail = lines.filter((l) => l.trim()).slice(-8);
  // The dialog must be the last thing drawn: once Claude Code exits, a shell prompt follows it.
  if (!/Esc to cancel\s*$/.test(tail.at(-1) || '')) return null;
  const yes = tail.find((l) => l.includes('Yes, I trust this folder'));
  return yes ? { onYes: yes.includes('❯') } : null;
}
// Looks again at most every 200 ms while output arrives.
function checkTrust(c) {
  if (c.trustTimer) return;
  c.trustTimer = setTimeout(() => {
    c.trustTimer = null;
    if (current !== c) return;
    const t = Boolean(trustDialog(c.term));
    if (t !== c.trust) { c.trust = t; renderAskbar(askWindow); }
  }, 200);
}
// ↓ wraps between the two answers and number keys do nothing in this dialog (Claude Code 2.1.296), so
// Enter is sent only once the screen shows ❯ on Yes.
async function answerTrust(btn) {
  const c = current;
  btn.disabled = true;
  if (!trustDialog(c.term)?.onYes) sendRaw('\x1b[B');
  for (let i = 0; i < 15 && !trustDialog(c.term)?.onYes; i++) await new Promise((r) => setTimeout(r, 100));
  if (current === c && trustDialog(c.term)?.onYes) return sendRaw('\r');
  btn.disabled = false;
  toast('Could not move to Yes. Use ↓, then ⏎.');
}

// How long Claude has been working, from the session file's statusUpdatedAt.
function took(since) {
  const m = Math.max(0, Math.round((Date.now() - since) / 60000));
  return m < 1 ? 'just started' : m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
}
// The end time Claude last gave for a window's work (the Mac reads it from the transcript: lib/eta.js), as a tag
// on its card: "Ends ~1:18 PM · in 25m" ahead of time, "Due 1:18 PM · 12m late" after (up to 2 hours, then the Mac
// drops it).
function etaTag(w) {
  const at = w.claude?.eta?.at;
  if (!at) return null;
  const m = Math.round(Math.abs(at - Date.now()) / 60000);
  const span = m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
  return at >= Date.now() ? h('span', { class: 'tag eta' }, `Ends ~${sentAt(at)} · in ${span}`)
    : h('span', { class: 'tag low eta' }, `Due ${sentAt(at)} · ${span} late`);
}
// The terminal's subtitle: status, mode, and folder.
// The Mac's battery while it runs on battery, from /api/overview (lib/battery.js on the Mac), or null. The home
// screen always shows it; a window's header shows it only when it is low, as there is little room there.
let battery = null;
const LOW_BATTERY = 25;
const lowBattery = () => (battery && battery.pct <= LOW_BATTERY ? `Mac battery ${battery.pct}%` : null);
const termSub = (w) => [lowBattery(), statusOf(w).text, w.claude?.mode ? modeName(w.claude.mode) : null, home(w.cwd)].filter(Boolean).join(' · ');
const modeName = (m) => (/mode$|edits$/.test(m) ? m : `${m} mode`).replace(/^./, (c) => c.toUpperCase());

// Stop (Esc) and next mode (Shift-Tab), sent without opening the window.
async function cardKey(w, key) {
  try {
    const r = await fetch(`/api/sessions/${encodeURIComponent(w.id)}/key`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }),
    });
    const j = await r.json().catch(() => ({}));
    toast(r.ok ? (key === 'stop' ? `Stopped ${w.label}. It will ask what to do instead.` : `Switched ${w.label} to the next mode.`) : j.error || 'Could not do that.');
  } catch { toast('Could not reach the Mac.'); }
  setTimeout(refresh, 700);
}

// The window's model and effort under the message box, as on the Claude app ("Opus 5.5 · high"), from the
// file the Mac's status line writes for each session. A tap picks another model or effort for this window
// only: the Mac sends /model or /effort, then puts back the defaults for new sessions that Claude Code saves.
const MODEL_PICKS = [['fable', 'Fable'], ['opus', 'Opus'], ['sonnet', 'Sonnet'], ['haiku', 'Haiku']];
const EFFORT_PICKS = ['low', 'medium', 'high', 'xhigh', 'max'];
// Beside it, the lines not yet committed in the window's project ("+103 −2"), as on Remote Control's Changes
// card; a tap opens Changes. Read again when the window's Claude changes state (a turn that ends may have
// edited files) or after COUNTS_EVERY, one read at a time per window. A folder outside git, or with nothing
// changed, shows no chip.
const COUNTS_EVERY = 15000;
const changeCounts = new Map(); // window id -> {at, status, r, pending}
function wantCounts(w) {
  const c = changeCounts.get(w.id);
  const status = w.claude?.status;
  if (c && (c.pending || (Date.now() - c.at < COUNTS_EVERY && c.status === status))) return;
  changeCounts.set(w.id, { ...c, pending: true });
  api(`/api/sessions/${encodeURIComponent(w.id)}/changes?counts=1`).catch(() => c?.r ?? null).then((r) => {
    changeCounts.set(w.id, { at: Date.now(), status, r });
    const now = current && windows.find((x) => x.id === current.info.id);
    if (now?.id === w.id) renderModel(now);
  });
}
function renderModel(w) {
  const bar = $('#modelbar');
  if (w?.id) wantCounts(w);
  const m = w?.claude?.model;
  const c = w?.id && changeCounts.get(w.id)?.r;
  const counted = c?.repo && c.files ? c : null;
  bar.hidden = !m && !counted;
  const text = m ? (m.effort ? `${m.name} · ${m.effort}` : m.name) : '';
  const key = `${w?.id}|${text}|${counted ? `${counted.added}-${counted.deleted}-${counted.files}` : ''}`;
  if (bar.dataset.key === key) return;
  bar.dataset.key = key;
  bar.replaceChildren(...[
    m ? h('button', { class: 'model', 'aria-label': `Model and effort: ${text}`, onclick: () => modelSheet(w.id) }, text) : null,
    counted ? h('button', {
      class: 'changes',
      'aria-label': `Not yet committed: ${counted.added} lines added and ${counted.deleted} deleted in ${counted.files} file${counted.files === 1 ? '' : 's'}`,
      onclick: showChanges,
    }, h('span', { class: 'add' }, `+${counted.added}`), ' ', h('span', { class: 'del' }, `−${counted.deleted}`)) : null,
  ].filter(Boolean));
}
function modelSheet(id) {
  const w = windows.find((x) => x.id === id);
  const m = w?.claude?.model;
  if (!m) return;
  const idle = w.claude.status === 'idle';
  const pick = async (body, done) => {
    closeSheet();
    // The Mac's reason goes in the message ("something is typed in its input box"), as a refusal is not
    // always what it seems: on December 13, 2026 a named conversation's rule made every pick fail.
    try {
      const r = await fetch(`/api/sessions/${w.id}/model`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      toast(r.ok ? done : j.error ? `Could not change that: ${j.error}.` : 'Could not change that.');
    } catch { toast('Could not reach the Mac.'); }
  };
  const row = (items) => h('div', { class: 'picks' }, ...items.map(([label, on, fn]) => h('button', { class: on ? 'on' : '', disabled: idle ? null : '', onclick: fn }, label)));
  sheet('Model and effort',
    idle ? h('p', { class: 'hint' }, 'Only this window changes. New sessions keep your default.') : h('p', { class: 'hint' }, 'Claude is busy. Pick again when it waits for you.'),
    h('div', { class: 'pickhead' }, 'Model'),
    row(MODEL_PICKS.map(([k, label]) => [label, m.name.startsWith(label), () => pick({ model: k }, `${w.label} now uses ${label}.`)])),
    h('p', { class: 'hint' }, 'A new model reads the whole conversation again on its first reply, which uses more of your limit.'),
    m.effort ? [h('div', { class: 'pickhead' }, 'Effort'),
      row(EFFORT_PICKS.map((e) => [e, m.effort === e, () => pick({ effort: e }, `${w.label} now uses ${e} effort.`)]))] : null);
}

// A general sheet for the window menu, the last reply, renaming, and the quick reply editor.
// A search sheet passes tall, so its box stays near the top of the screen with the keyboard open.
function sheet(title, ...body) {
  const tall = body[0] === 'tall';
  if (tall) body.shift();
  $('#gen').classList.toggle('tall', tall);
  $('#gentitle').textContent = title;
  $('#genbody').replaceChildren(...body.flat().filter((x) => x != null));
  $('#gen').hidden = false;
}
const closeSheet = () => { $('#gen').hidden = true; };

// A tapped link, in the terminal (one Claude Code marks as a link, or plain http(s) text) or in Chat. It opens
// in this phone's browser once confirmed, so a stray tap while scrolling goes nowhere.
function linkSheet(uri) {
  sheet('Open this link?', h('p', { class: 'url' }, uri), h('div', { class: 'btns' },
    h('button', { class: 'primary', onclick: () => { closeSheet(); window.open(uri, '_blank', 'noopener'); } }, 'Open in browser'),
    h('button', { onclick: closeSheet }, 'Cancel')));
}
const tapLink = (e) => { e.preventDefault(); linkSheet(e.currentTarget.href); };
corralMd.onLink = tapLink;
$('#genx').onclick = closeSheet;
$('#gen').onclick = (e) => { if (e.target.id === 'gen') closeSheet(); };

// The ⋯ menu on a card.
function windowMenu(w) {
  const item = (label, fn, cls) => h('button', { class: cls || '', onclick: fn }, label);
  const claude = Boolean(w.claude);
  sheet(w.label, h('div', { class: 'menu' },
    item('Open the window', () => { closeSheet(); openTerm(w); }),
    claude ? item('Last reply', () => showLastReply(w)) : null,
    claude || w.queued ? item(w.queued ? `Queued prompts (${w.queued})` : 'Queue a prompt', () => queueSheet(w)) : null,
    w.cwd ? item('Past conversations', () => pastSheet(w)) : null,
    // The space's Tailnet pages, Artifacts, and files, in its menu on the /spaces page (which links back here).
    w.space ? h('a', { href: `/spaces?space=${encodeURIComponent(w.space)}&from=m` }, 'Pages, Artifacts, and files') : null,
    claude && w.claude.status !== 'waiting' ? item(`Next mode${w.claude.mode ? ` (now ${modeName(w.claude.mode)})` : ''}`, () => { closeSheet(); cardKey(w, 'mode'); }) : null,
    w.cwd ? item(isTodoWin(w) ? 'Remove from TO-DO' : 'Add to TO-DO', () => toggleMark(w, 'todo')) : null,
    w.cwd ? item(markOf(w) === 'later' ? 'Remove from Later' : 'Add to Later', () => toggleMark(w, 'later')) : null,
    claude ? item('Close until a date…', () => untilSheet(w)) : null,
    item(w.muted ? 'Notify me about this window again' : 'Mute notifications for this window', () => setMuted(w, !w.muted)),
    item('Rename', () => renameSheet(w)),
    item('Close the window', () => closeSheetFor(w), 'danger')));
}

// The past Claude Code conversations in a window's project folder, newest first, each with links that save it
// as Markdown or as an HTML page. Resuming one is on the Mac page, since this folder's window is open.
async function pastSheet(w) {
  const title = `${w.label}: past conversations`;
  sheet(title, h('p', {}, 'Loading…'));
  const q = `window=${encodeURIComponent(w.id)}`;
  let r;
  try { r = await api(`/api/history?${q}`); } catch { return sheet(title, h('p', {}, 'Could not list them.')); }
  if (!r.conversations.length) return sheet(title, h('p', {}, 'No Claude Code conversations were started in this folder.'));
  const save = (c, f) => h('a', { class: 'save', href: `/api/history/export?${q}&id=${encodeURIComponent(c.id)}&format=${f}`, download: '' }, f === 'md' ? 'Markdown' : 'HTML');
  sheet(title, h('div', { class: 'past' }, ...r.conversations.map((c) => h('div', { class: 'prow' },
    h('div', { class: 'ptitle' }, c.title),
    h('div', { class: 'pmeta' }, `${ago(c.updated)}`, ' · ', save(c, 'md'), ' · ', save(c, 'html'))))));
}

// Prompts waiting their turn in a window: the Mac types the next one in when Claude has finished and nothing is
// typed in its prompt box. Add one, take one out, or clear them all.
async function queueSheet(w) {
  const title = `${w.label}: queued prompts`;
  const base = `/api/sessions/${encodeURIComponent(w.id)}/queue`;
  const draw = (items) => {
    const input = h('textarea', { rows: '2', placeholder: 'A prompt to send when Claude finishes', maxlength: '4000' });
    const send = async (body, fail) => {
      let r;
      try { r = await api(base, { method: 'POST', body }); } catch (e) { return toast(`${fail}: ${e.message}.`); }
      draw(r.items);
      refresh();
    };
    sheet(title,
      ...(items.length ? items.map((it, i) => h('div', { class: 'qrow' }, h('span', { class: 'qn' }, `${i + 1}.`), h('span', { class: 'qtext' }, it.text),
        h('button', { 'aria-label': `Remove prompt ${i + 1}`, onclick: () => send({ remove: it.id }, 'Could not take it out') }, 'Remove'))) : [h('p', {}, 'Nothing is waiting.')]),
      input,
      h('div', { class: 'btns' },
        h('button', { class: 'primary', onclick: () => { if (input.value.trim()) send({ text: input.value }, 'Could not queue it'); } }, 'Add to the queue'),
        ...(items.length ? [h('button', { onclick: () => send({ clear: true }, 'Could not clear it') }, 'Clear')] : [])),
      h('p', { class: 'hint' }, 'The Mac types the next one in when Claude has finished and nothing is typed in its prompt box.'));
  };
  sheet(title, h('p', {}, 'Loading…'));
  try { draw((await api(base)).items); } catch { sheet(title, h('p', {}, 'Could not read the queue.')); }
}

async function setMuted(w, muted) {
  closeSheet();
  try {
    await api(`/api/sessions/${encodeURIComponent(w.id)}/mute`, { method: 'POST', body: { muted } });
    toast(muted ? `No notifications for ${w.label} until you turn them back on.` : `Notifications for ${w.label} are back on.`);
  } catch { toast('Could not change that.'); }
  refresh();
}

function renameSheet(w) {
  const input = h('input', { value: w.label, maxlength: '60', autocapitalize: 'off', enterkeyhint: 'done' });
  const save = async () => {
    try {
      const r = await api(`/api/sessions/${encodeURIComponent(w.id)}/rename`, { method: 'POST', body: { label: input.value } });
      closeSheet();
      toast(`Renamed to ${r.label}.`);
      if (current?.info.id === w.id) { current.info.label = r.label; $('#ttitle').textContent = r.label; }
    } catch { toast('Use a name of 1 to 60 characters.'); }
    refresh();
  };
  input.onkeydown = (e) => { if (e.key === 'Enter') save(); };
  sheet('Rename the window', input, h('div', { class: 'btns' }, h('button', { class: 'primary', onclick: save }, 'Save')));
  input.focus();
  input.select();
}

// The Close button on a wrapped-up card ends the whole herdr space, as the Mac's Close space… does, or only
// the window when it was not opened from a space.
function wrappedCloseSheet(w) {
  if (!w.space) return closeSheetFor(w);
  const { dirty } = w.claude.wrapped;
  sheet(`Close ${w.label}?`,
    h('p', {}, 'This ends the space and everything running in it on the Mac, Claude Code included. The folder stays, under Inactive projects.'),
    dirty ? h('p', {}, `/wrap-up left ${dirty} file${dirty === 1 ? '' : 's'} uncommitted. They stay in the folder.`) : null,
    h('div', { class: 'btns' },
      h('button', { class: 'primary', style: 'background:var(--blocked);border-color:var(--blocked)', onclick: async () => {
        closeSheet();
        const r = await api('/api/spaces/close', { method: 'POST', body: { space: w.space } }).catch((e) => ({ error: e.message }));
        toast(r.ok ? `Closed ${w.label}.` : `Could not close ${w.label}: ${r.error}`);
        refresh();
      } }, 'Close it'),
      h('button', { onclick: closeSheet }, 'Keep it')));
}

function closeSheetFor(w) {
  sheet(`Close ${w.label}?`,
    h('p', {}, w.claude ? 'This ends the window and the Claude Code session running in it, on the Mac too. The conversation stays on disk.' : 'This ends the window and its shell, on the Mac too.'),
    h('div', { class: 'btns' },
      h('button', { class: 'primary', style: 'background:var(--blocked);border-color:var(--blocked)', onclick: async () => {
        closeSheet();
        try { await api(`/api/sessions/${encodeURIComponent(w.id)}`, { method: 'DELETE' }); toast(`Closed ${w.label}.`); } catch { toast('Could not close it.'); }
        if (current?.info.id === w.id) history.back();
        refresh();
      } }, 'Close it'),
      h('button', { onclick: closeSheet }, 'Keep it')));
}

// A window's token use, context use, and estimated cost (public/usage.js), from a tap on its card's tag. Its
// button hides or shows the dollar amount on every card, on this phone.
let costOn = load('corral.m.cost', true);
function usageSheet(w) {
  sheet(`${w.label}: token use`, ...window.CorralUsage.lines(w.claude.usage, { cost: costOn }).map((t) => h('p', {}, t)),
    h('div', { class: 'btns' }, h('button', { onclick: () => {
      costOn = !costOn;
      store('corral.m.cost', costOn);
      renderList();
      usageSheet(w);
    } }, costOn ? 'Hide dollar amounts' : 'Show dollar amounts')));
}

// Claude's last reply, read from its transcript on the Mac.
async function showLastReply(w) {
  sheet(`${w.label}: last reply`, h('p', {}, 'Loading…'));
  let r;
  try { r = await api(`/api/sessions/${encodeURIComponent(w.id)}/last`); } catch { return sheet(`${w.label}: last reply`, h('p', {}, 'Could not read it.')); }
  sheet(`${w.label}: last reply`,
    r.text ? h('div', { class: 'reply' }, r.text) : h('p', {}, 'Claude has not replied since your last message.'),
    h('div', { class: 'btns' }, h('button', { class: 'primary', onclick: () => { closeSheet(); openTerm(w); } }, 'Open the window')));
}

// The last message you sent in the window and when, on its card; the ··· menu's "Hide my last prompt"
// hides it here too.
function sentLine(w) {
  const text = promptsOn && w.claude?.lastPrompt;
  if (!text) return null;
  const at = w.claude.lastPromptAt;
  return h('div', { class: 'sent' }, h('span', { class: 'when' }, at ? `Last sent ${sentAt(at)} · ${ago(at)}` : 'Last sent'),
    h('span', { class: 'pt' }, text));
}

// When Claude has finished, its card says what was done and what comes next, as the Mac sends it (the first
// paragraph of the last reply, and the list under its next steps or questions for you: lib/summary.js).
// A tap on it opens the whole reply; a link in it opens as any link does.
function summaryBlock(w) {
  const s = w.claude?.summary;
  // The questions of a closing Questions block come as buttons (choicesBlock), so the summary leaves them out.
  const next = w.claude?.choices ? null : s?.next;
  if (!s?.done && !next) return null;
  const text = [s.done, next ? `**${next.label}:**\n${next.items.map((i) => `- ${i}`).join('\n')}` : null].filter(Boolean).join('\n\n');
  return h('div', { class: 'summary md', 'aria-label': `Summary of the last reply in ${w.label}`,
    onclick: (e) => { e.stopPropagation(); if (!e.target.closest('a')) showLastReply(w); } }, markdown(text));
}

// The Questions block that closes Claude's last reply, as buttons to tap (public/choices.js). The Mac sends it
// only while Claude is idle, so never with a prompt or question open.
function choicesBlock(w) {
  const c = w.claude?.choices;
  return c ? window.CorralChoices.block(w.id, c, { toast, done: () => setTimeout(refresh, 400) }) : null;
}

// Press and hold a Claude card to hide its "Last sent" line and summary, and again to show them. The choice is
// kept on this phone for each window. The last reply is still in the ⋯ menu.
let briefIds = new Set([].concat(load('corral.m.brief', [])));
const isBrief = (w) => briefIds.has(w.id);
function toggleBrief(w) {
  if (briefIds.has(w.id)) briefIds.delete(w.id); else briefIds.add(w.id);
  store('corral.m.brief', [...briefIds]);
  renderList();
  toast(isBrief(w) ? `Last sent and summary hidden on ${w.label}. Hold the card again to show them.` : `Last sent and summary shown on ${w.label}.`);
}
let pressTimer = null, pressStart = null, pressedAt = 0;
const longPressed = () => Date.now() - pressedAt < 700;
$('#list').addEventListener('pointerdown', (e) => {
  const card = e.target.closest('.card');
  if (!card || e.target.closest('button')) return;
  pressStart = { x: e.clientX, y: e.clientY };
  clearTimeout(pressTimer);
  pressTimer = setTimeout(() => {
    const w = windows.find((x) => x.id === card.dataset.id);
    if (!w?.claude) return;
    pressedAt = Date.now();
    toggleBrief(w);
  }, 550);
});
for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) $('#list').addEventListener(ev, () => clearTimeout(pressTimer));
$('#list').addEventListener('pointermove', (e) => {
  if (pressStart && Math.hypot(e.clientX - pressStart.x, e.clientY - pressStart.y) > 10) clearTimeout(pressTimer);
});
$('#list').addEventListener('contextmenu', (e) => { if (e.target.closest('.card')) e.preventDefault(); });

// ---- Home: the list of windows ----
let windows = [];
let restore = null;
let lastStatus = new Map();

async function refresh() {
  let o;
  try { o = await api('/api/overview'); } catch {
    $('#home').classList.add('offline');
    $('#machine').textContent = 'Cannot reach the Mac. Retrying…';
    return;
  }
  $('#home').classList.remove('offline');
  battery = o.battery?.onBattery ? o.battery : null;
  $('#machine').textContent = `on ${o.machine}${battery ? ` · on battery, ${battery.pct}%` : ''}`;
  $('#machine').classList.toggle('low', Boolean(battery && battery.pct <= LOW_BATTERY));
  limitsStrip.paint(limitsEl, o.limits);
  windows = o.sessions.filter((s) => !s.exited);
  await loadTodo();
  // A window whose Claude finishes while you look elsewhere gets a notice.
  for (const w of windows) {
    const now = w.claude?.status;
    const was = lastStatus.get(w.id);
    if (was && was !== now && current?.info.id !== w.id) {
      const open = () => { closeSheet(); openTerm(w); };
      if (now === 'waiting') toast(`${w.label} needs you to answer a prompt`, open);
      else if (was === 'busy' && now === 'idle') toast(`${w.label} is waiting for you`, open);
    }
    lastStatus.set(w.id, now);
  }
  const waiting = windows.filter(needsYou).length;
  document.title = waiting ? `(${waiting}) Corral` : 'Corral';
  if (current && advanceTo(windows.find((x) => x.id === current.info.id))) return;
  if (current) {
    const w = windows.find((x) => x.id === current.info.id);
    if (w) $('#tsub').textContent = termSub(w);
    paintTerm();
    renderAskbar(w);
    renderView();
    renderLastPrompt(w);
    renderModel(w);
  }
  if (!$('#home').hidden) renderList();
}

function renderList() {
  const list = $('#list');
  const kids = [];
  if (restore?.windows?.length) {
    kids.push(h('div', { class: 'banner' },
      h('div', { class: 'grow' }, `${restore.windows.length} window${restore.windows.length === 1 ? '' : 's'} from before the restart can be reopened.`),
      h('button', { class: 'primary', onclick: doRestore }, 'Restore')));
  }
  if (!windows.length) kids.push(h('div', { class: 'empty' }, 'Nothing is running on the Mac. Start something below.'));
  const sorted = listOrder();
  const count = GROUPS.map(() => 0);
  for (const w of sorted) count[rankOf(w)]++;
  let lastRank = -1;
  for (const w of sorted) {
    const st = statusOf(w);
    const rank = rankOf(w);
    const shut = folded.includes(rank);
    if (rank !== lastRank) {
      const need = shut ? sorted.filter((x) => rankOf(x) === rank && statusOf(x).cls === 'need').length : 0;
      kids.push(h('div', { class: `section fold${shut ? ' shut' : ''}`, id: `group-${rank}`, role: 'button', tabindex: '0', 'aria-expanded': String(!shut),
        onclick: () => toggleFold(rank), onkeydown: (e) => { if (e.key === 'Enter') toggleFold(rank); } },
        GROUPS[rank].title, h('span', { class: 'n' }, String(count[rank])), need ? h('span', { class: 'needs' }, `${need} need${need === 1 ? 's' : ''} you`) : null));
      lastRank = rank;
    }
    if (shut) continue;
    const stop = (e) => e.stopPropagation();
    const busy = w.claude?.status === 'busy';
    const tags = [
      busy ? h('button', { class: 'stop', onclick: (e) => { stop(e); cardKey(w, 'stop'); } }, 'Stop') : null,
      etaTag(w),
      w.claude?.mode ? h('span', { class: 'tag' }, modeName(w.claude.mode)) : null,
      w.muted ? h('span', { class: 'tag' }, 'Muted') : null,
      // Working or waiting when the Mac's battery reached 5%: look at it after the Mac wakes. Cleared when Claude starts a new turn.
      // Why the last turn ended, from Corral's hooks: an API error, or who stopped it. Gone once you send something.
      w.claude?.notes?.failed ? h('span', { class: 'tag low' }, `${w.claude.notes.failed.text} · ${ago(w.claude.notes.failed.at)}`) : null,
      w.claude?.notes?.stopped ? h('span', { class: 'tag' }, `${w.claude.notes.stopped.text} · ${ago(w.claude.notes.stopped.at)}`) : null,
      w.lowBattery ? h('span', { class: 'tag low' }, `Was working at ${w.lowBattery.pct}% battery, ${ago(w.lowBattery.at)}`) : null,
      rank === 7 ? h('button', { class: 'tag wclose', 'aria-label': `Close ${w.label}`, onclick: (e) => { stop(e); wrappedCloseSheet(w); } }, 'Close') : null,
      w.queued ? h('button', { class: 'tag use', 'aria-label': `Queued prompts for ${w.label}`, onclick: (e) => { stop(e); queueSheet(w); } }, `${w.queued} queued`) : null,
      w.claude?.usage ? h('button', { class: 'tag use', 'aria-label': `Token use for ${w.label}`, onclick: (e) => { stop(e); usageSheet(w); } }, window.CorralUsage.text(w.claude.usage, { cost: costOn })) : null,
    ].filter(Boolean);
    kids.push(h('div', { class: `card ${st.cls === 'need' ? 'need' : ''}`, role: 'button', tabindex: '0', 'data-id': w.id, 'data-state': colorOf(st),
      onclick: (e) => { if (!longPressed(e)) openTerm(w); },
      onkeydown: (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) openTerm(w); } },
      h('div', { class: 'top' }, h('span', { class: 'name' }, w.label),
        h('span', { class: `pill ${st.cls}` }, busy && w.claude.since && !w.claude.compacting ? `${st.text} · ${took(w.claude.since)}` : st.text),
        h('button', { class: 'more', 'aria-label': `More for ${w.label}`, onclick: (e) => { stop(e); windowMenu(w); } }, '⋯')),
      h('div', { class: 'where' }, `${home(w.cwd)}${w.activity ? ` · ${ago(w.activity)}` : ''}`),
      isBrief(w) ? null : sentLine(w),
      tags.length ? h('div', { class: 'tags' }, ...tags) : null,
      w.prompt ? askBlock(w) : w.question ? questionBlock(w, { typing: false }) : w.claude?.notes?.ask ? hookAskBlock(w) : isBrief(w) ? null : summaryBlock(w),
      choicesBlock(w)));
  }
  const spacer = h('div', { 'aria-hidden': 'true' });
  const keep = list.scrollTop; // the list redraws every few seconds; stay where the reader is
  list.replaceChildren(...kids, spacer);
  // Room after the last group, so jumping to any group can bring its header to the top.
  const lastHead = [...list.querySelectorAll('.section[id^="group-"]')].pop();
  if (lastHead?.nextElementSibling?.classList.contains('card')) {
    const tail = list.scrollHeight - (groupTop(lastHead.nextElementSibling) - lastHead.offsetHeight - 8);
    spacer.style.height = `${Math.max(0, list.clientHeight - tail)}px`;
  }
  list.scrollTop = keep;
  const jump = $('#jump');
  const asking = windows.some((w) => statusOf(w).cls === 'need');
  jump.replaceChildren(...GROUP_ORDER.map((rank) => [GROUPS[rank], rank]).map(([g, rank]) => (count[rank] ? h('button', {
    class: rank === 0 && asking ? 'need' : g.cls, 'data-rank': rank, onclick: () => jumpTo(rank),
  }, g.chip, ' ', h('b', {}, String(count[rank]))) : null)).filter(Boolean));
  jump.hidden = !windows.length;
  markGroup();
}

// The order of the list, which swiping in a terminal also follows.
// Within a group, the window whose Claude changed status last comes first: for Waiting for you, the one that
// started waiting on you most recently. tmux's activity time is no use for that, since an idle Claude still
// redraws its screen; it orders only the shells, which have no Claude status.
const lastChange = (w) => w.claude?.since || w.activity || 0;
const GROUP_ORDER = [TODO_RANK, 0, 1, 7, 2, 3, 4, LATER_RANK];
const listOrder = () => [...windows].sort((a, b) => GROUP_ORDER.indexOf(rankOf(a)) - GROUP_ORDER.indexOf(rankOf(b)) || lastChange(b) - lastChange(a));

// The groups, in list order.
const GROUPS = [
  { title: 'Waiting for you', chip: 'Your turn', cls: 'idle' },
  { title: 'Working', chip: 'Working', cls: 'busy' },
  { title: 'Shells', chip: 'Shells', cls: '' },
  { title: 'Auto-compacted windows', chip: 'Compacted', cls: '' },
  { title: 'Parked windows', chip: 'Parked', cls: '' },
  { title: 'TO-DO', chip: 'TO-DO', cls: '' },
  { title: 'Later', chip: 'Later', cls: '' },
  { title: 'Wrapped up', chip: 'Wrapped', cls: '' },
];
// Where an element sits in the list's own scroll position. A stuck header reports where it is stuck,
// so jumping measures the first window under the header, which never sticks.
function groupTop(el) {
  const list = $('#list');
  return list.scrollTop + el.getBoundingClientRect().top - list.getBoundingClientRect().top;
}
function jumpTo(rank) {
  // A chip opens its group when the group is folded.
  if (folded.includes(rank)) toggleFold(rank);
  const el = document.getElementById(`group-${rank}`);
  const first = el?.nextElementSibling;
  if (first) $('#list').scrollTo({ top: Math.max(0, groupTop(first) - el.offsetHeight - 8), behavior: 'smooth' });
}
// Lights the chip of the group at the top of the list.
function markGroup() {
  const list = $('#list');
  let current = null;
  for (const el of list.querySelectorAll('.section[id^="group-"]')) if (groupTop(el) <= list.scrollTop + 4) current = el.id.slice(6);
  if (current === null) current = list.querySelector('.section[id^="group-"]')?.id.slice(6) ?? null;
  for (const b of $('#jump').children) b.classList.toggle('on', b.dataset.rank === current);
}
$('#list').addEventListener('scroll', markGroup, { passive: true });

async function checkRestore() {
  restore = await api('/api/restore').catch(() => null);
  renderList();
}
async function doRestore() {
  try {
    const r = await api('/api/restore', { method: 'POST' });
    restore = null;
    toast(`Reopened ${r.sessions.length} window${r.sessions.length === 1 ? '' : 's'}.`);
    refresh();
  } catch { toast('Could not restore the windows.'); }
}

$('#todesk').onclick = () => { location.href = '/?desktop'; };

// The Corral watch page on another Mac, kept where sw.js finds it when this Mac cannot be reached.
async function rememberWatch(u) {
  try {
    const c = await caches.open('corral-watch');
    if (/^https?:\/\//i.test(u || '')) await c.put('/watch', new Response(u)); else await c.delete('/watch');
  } catch {}
}

// A link to the page that lists every page on the tailnet, when the server knows its address.
api('/api/hub').then((r) => {
  rememberWatch(r.watch);
  if (!/^https?:\/\//i.test(r.url || '')) return;
  $('#hub').href = r.url;
  $('#hub').hidden = false;
}).catch(() => {});

// ---- Start something: pick a project and what to run there ----
// The choice is for one start: the sheet opens on Claude Code every time. A saved choice of Shell made
// later spaces open as plain shells, with nothing on the sheet's first view to say so (November 26, 2026).
let agent = 'claude';
let projects = [];
function setAgent(a) {
  agent = a;
  for (const b of $('#agentseg').children) b.classList.toggle('on', b.dataset.a === a);
}
for (const b of $('#agentseg').children) b.onclick = () => setAgent(b.dataset.a);
setAgent(agent);

async function openSheet() {
  setAgent('claude');
  $('#sheet').hidden = false;
  $('#q').value = '';
  $('#projects').replaceChildren(h('div', { class: 'empty' }, 'Loading projects…'));
  const [hd, pj, ss] = await Promise.all([api('/api/herdr').catch(() => ({ spaces: [] })),
    api('/api/projects').catch(() => ({ projects: [] })), api('/api/sessions').catch(() => ({ sessions: [] }))]);
  liveSessions = ss.sessions || [];
  const seen = new Set();
  projects = [];
  for (const s of hd.spaces || []) {
    const root = s.root || s.cwd;
    if (!root || seen.has(root)) continue;
    seen.add(root);
    projects.push({ label: s.label, root, cwd: s.cwd, space: s.id, status: s.status, open: true });
  }
  for (const p of pj.projects || []) {
    if (seen.has(p.root) || !p.exists) continue;
    seen.add(p.root);
    projects.push({ label: p.label, root: p.root, space: null, status: null, open: false });
  }
  projects.push({ label: 'Home folder', root: null, space: null, status: null, open: false, home: true });
  reposDir = pj.reposDir || '~/repos';
  renderProjects();
}
// A project that already has a window on the Mac (made from its space, or in its folder). The home
// folder is exempt, since several plain shells there are normal.
let liveSessions = [];
function windowFor(p, list) {
  if (p.home) return null;
  return list.find((s) => !s.exited && ((p.space && s.space === p.space) || (s.cwd && (s.cwd === p.root || s.cwd === p.cwd)))) || null;
}

// A name typed in the search box that is not a project yet can become one: a new folder in the repos folder.
let reposDir = '~/repos';
const NEW_NAME = /^[A-Za-z0-9][\w.-]{0,99}$/;
function newRow(typed) {
  const name = typed.replace(/\s+/g, '-');
  if (projects.some((p) => p.label.toLowerCase() === name.toLowerCase())) return [];
  if (!NEW_NAME.test(name)) return [h('div', { class: 'empty' }, 'A new folder name can use letters, digits, dots, dashes, and underscores.')];
  return [h('div', { class: 'section' }, 'New project'),
    h('button', { class: 'proj', onclick: () => startNew(name) },
      h('span', { class: 'dot plus' }, '+'),
      h('span', { class: 'n' }, h('div', {}, `New folder ${name}`), h('div', { class: 'p' }, `${reposDir}/${name}`)))];
}

function renderProjects() {
  const typed = $('#q').value.trim();
  const q = typed.toLowerCase();
  const match = projects.filter((p) => !q || p.label.toLowerCase().includes(q) || (p.root || '').toLowerCase().includes(q));
  // The dot is the open window's color, as on the Mac's sidebar; herdr reports "unknown" for Corral's windows.
  const dotOf = (p) => { const w = windowFor(p, windows); return (w && colorOf(statusOf(w))) || p.status || ''; };
  const row = (p) => h('button', { class: 'proj', onclick: () => start(p) },
    h('span', { class: `dot ${dotOf(p)}` }),
    h('span', { class: 'n' }, h('div', {}, p.label), h('div', { class: 'p' }, p.home ? '~' : home(p.root))),
    windowFor(p, liveSessions) ? h('span', { class: 'tag' }, 'Open') : null);
  // Spaces whose window changed status last come first, as in the list; spaces with no window keep herdr's order after them.
  const changeOf = (p) => { const w = windowFor(p, windows); return w ? lastChange(w) : 0; };
  const open = match.filter((p) => p.open).sort((a, b) => changeOf(b) - changeOf(a)), other = match.filter((p) => !p.open);
  $('#projects').replaceChildren(
    ...(open.length ? [h('div', { class: 'section' }, 'herdr spaces'), ...open.map(row)] : []),
    ...(other.length ? [h('div', { class: 'section' }, 'Other projects'), ...other.map(row)] : []),
    ...(!match.length ? [h('div', { class: 'empty' }, 'No project matches.')] : []),
    ...(typed ? newRow(typed) : []));
}
$('#q').oninput = renderProjects;
$('#fab').onclick = openSheet;
$('#sheetx').onclick = () => { $('#sheet').hidden = true; };
$('#sheet').onclick = (e) => { if (e.target.id === 'sheet') $('#sheet').hidden = true; };

async function start(p) {
  $('#sheet').hidden = true;
  // Never a second window for the same space: check what is running now, not what the sheet saw.
  const now = await api('/api/sessions').catch(() => null);
  const existing = windowFor(p, now?.sessions || liveSessions);
  if (existing) {
    toast(`${p.label} is already open on the Mac. Tap it in the list to continue there.`);
    refresh();
    return;
  }
  try {
    const r = await fetch('/api/sessions', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cwd: p.root, label: p.home ? 'shell' : p.label, space: p.space, agent: p.home ? '' : agent }) });
    const j = await r.json().catch(() => ({}));
    // The Mac allows one window per space; if one opened meanwhile, go to it.
    if (r.status === 409 && j.existing) { toast(`${p.label} is already open. Here it is.`); openTerm(j.existing); refresh(); return; }
    if (!r.ok) throw new Error(j.error);
    if (!p.home && !agent) toast('Opened a plain shell: Shell was picked.');
    openTerm(j);
    refresh();
  } catch { toast('Could not start it on the Mac.'); }
}

// Makes the folder (a git repo with a herdr space) on the Mac, then starts the chosen agent in it.
async function startNew(name) {
  $('#sheet').hidden = true;
  let r, j;
  try {
    r = await fetch('/api/projects/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
    j = await r.json().catch(() => ({}));
  } catch { return toast('Could not reach the Mac.'); }
  if (!r.ok) return toast(j.error || 'Could not make the folder.');
  if (!j.space) toast(`Made ${home(j.root)}, but herdr has no space for it: ${j.warning}`);
  return start({ label: j.label, root: j.root, space: j.space });
}

// ---- Terminal view ----
let current = null; // {info, term, fit, ws}
let fontSize = load('corral.m.font', 12);
let ctrlArmed = false;

function sendRaw(d) { if (current?.ws?.readyState === 1) current.ws.send(JSON.stringify({ t: 'in', d })); }

function openTerm(info, swiped) {
  closeTerm();
  $('#home').hidden = true; $('#histview').hidden = true; $('#diffview').hidden = true; closeMd(); $('#termview').hidden = false;
  $('#ttitle').textContent = info.label;
  const w = windows.find((x) => x.id === info.id) || info;
  $('#tsub').textContent = termSub(w);
  askShown = null;
  renderAskbar(w);
  renderLastPrompt(w);
  renderModel(w);
  const term = new Terminal({ fontFamily: 'Menlo, Monaco, ui-monospace, monospace', fontSize, cursorBlink: false,
    scrollback: 1000, linkHandler: { activate: (e, uri) => linkSheet(uri) },
    theme: { background: '#100e15', cursor: '#c9c1ff', selectionBackground: '#4d4366' } });
  const fit = new FitAddon.FitAddon();
  term.loadAddon(fit);
  term.loadAddon(new WebLinksAddon.WebLinksAddon((e, uri) => linkSheet(uri)));
  term.open($('#term'));
  // Tapping the terminal should not pop up the keyboard; typing goes through the box below, or the Type key.
  term.textarea.setAttribute('inputmode', 'none');
  current = { info, term, fit, ws: null, alive: true, trust: false, down: false };
  paintTerm();
  if (swiped) history.replaceState({ term: info.id }, ''); else history.pushState({ term: info.id }, '');
  fit.fit();
  term.onData((d) => {
    if (ctrlArmed && d.length === 1) { d = String.fromCharCode(d.toUpperCase().charCodeAt(0) & 31); setCtrl(false); }
    sendRaw(d);
  });
  term.onResize(() => sendSize(current));
  renderView();
  connect();
}

// The size the Mac's terminal gets. In Chat the terminal is hidden, so it gets at least CHAT_COLS columns:
// Claude Code cuts its status lines at the terminal's width, and a phone-wide terminal left only their start.
const CHAT_COLS = 100;
function ptySize(c) {
  const { cols, rows } = c.term;
  return { cols: c.chat ? Math.max(cols, CHAT_COLS) : cols, rows };
}
function sendSize(c) {
  if (c?.ws?.readyState === 1) c.ws.send(JSON.stringify({ t: 'resize', ...ptySize(c) }));
}

function connect() {
  const c = current;
  const { term } = c;
  const { cols, rows } = ptySize(c);
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?id=${encodeURIComponent(c.info.id)}&own=1&ev=1&cols=${cols}&rows=${rows}`);
  c.ws = ws;
  ws.onopen = () => {
    $('#conn').hidden = true;
    c.down = false; paintTerm();
    term.reset();
    c.fit.fit();
    sendSize(c);
  };
  ws.onmessage = (e) => {
    if (typeof e.data !== 'string') { refresh(); return; } // a question or prompt has opened: look now
    term.write(e.data);
    checkTrust(c);
  };
  ws.onclose = () => {
    if (current !== c || !c.alive) return;
    $('#conn').hidden = false;
    c.down = true; paintTerm();
    setTimeout(() => { if (current === c && c.ws === ws) connect(); }, 1500);
  };
}

function closeTerm() {
  if (!current) return;
  current.alive = false;
  current.ws?.close();
  current.term.dispose();
  $('#term').replaceChildren();
  current = null;
  stopConvo();
  $('#convo').hidden = true;
  setCtrl(false);
  $('#askbar').hidden = true; askShown = '';
}

function backHome() {
  closeTerm();
  $('#termview').hidden = true; $('#histview').hidden = true; $('#diffview').hidden = true; closeMd(); $('#home').hidden = false;
  refresh();
  reloadIfStale();
}

// A page added to the Home Screen keeps the scripts it loaded until it is closed, so after a change to
// Corral's page files the phone ran the old code (December 3, 2026). The page records GET /api/version when
// it loads and asks again each time it comes into view. When the answer changed, it reloads, but only on the
// list with no sheet open and nothing typed, so a reload loses nothing; else it waits for that moment
// (backHome). Each reload goes to the client log on the next load. While a window is open, a bar in it says new
// code is waiting, and a tap on it reloads into the same window (Chester's choice, December 31, 2026: he tested
// a new phone feature inside a window and the page there still ran the old code).
let pageVersion = null;
let pageStale = false;
async function checkVersion() {
  let v;
  try { v = (await (await fetch('/api/version')).json()).version; } catch { return; }
  if (!v) return;
  if (pageVersion === null) pageVersion = v;
  else if (v !== pageVersion) { pageStale = v; $('#newver').hidden = false; reloadIfStale(); }
}
function reloadIfStale() {
  if (!pageStale || current || $('#home').hidden || [...document.querySelectorAll('.sheet')].some((s) => !s.hidden)) return;
  if ($('#msg').value || $('#q').value || document.activeElement.matches('input, textarea')) return;
  reloadNow('/m');
}
function reloadNow(to) {
  sessionStorage.setItem('corral.m.reloaded', JSON.stringify({ from: pageVersion, to: pageStale }));
  pageStale = false;
  location.replace(to);
}
$('#newver').onclick = () => {
  if ($('#msg').value.trim()) return toast('Send or clear your message first, then tap to reload.');
  reloadNow(`/m?w=${encodeURIComponent(current.info.id)}`); // the bar is in the window view, so a window is open
};
const reloaded = JSON.parse(sessionStorage.getItem('corral.m.reloaded')); // only this page writes it
sessionStorage.removeItem('corral.m.reloaded');
if (reloaded) clientLog('reloaded', reloaded);
checkVersion();
$('#back').onclick = () => history.back();
window.addEventListener('popstate', () => {
  if (closeImage()) return;
  if ((!$('#histview').hidden || !$('#diffview').hidden || !$('#mdview').hidden) && current) {
    $('#histview').hidden = true; $('#diffview').hidden = true; closeMd(); $('#termview').hidden = false; return;
  }
  if (current) backHome();
});

// iOS drops the socket while the page is in the background; reconnect when it comes back. A tapped
// notification can wake the page before sw.js has left the tap (iOS may take seconds to start it), so
// look again over the next few seconds.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  refresh();
  loadQuick();
  if (current && current.ws?.readyState !== 1) connect();
  lookForTap();
  checkVersion();
});

function setFont(n) {
  fontSize = Math.min(20, Math.max(8, n)); store('corral.m.font', fontSize);
  if (current) { current.term.options.fontSize = fontSize; current.fit.fit(); }
}
new ResizeObserver(() => current?.fit.fit()).observe($('#termwrap'));

// The keys a phone keyboard lacks. Claude Code uses Esc to interrupt, Shift-Tab to change mode,
// and numbers to answer its menus.
// "Use suggestion" takes Claude Code's dimmed suggested prompt (Tab, in an empty input box) and sends it (Enter).
const KEYS = [
  ['Use suggestion', 'suggest'], ['Type', 'kbd'], ['Esc', '\x1b'], ['⇧Tab', '\x1b[Z'], ['Tab', '\t'], ['Ctrl', 'ctrl'], ['^C', '\x03'],
  ['↑', '\x1b[A'], ['↓', '\x1b[B'], ['←', '\x1b[D'], ['→', '\x1b[C'], ['⏎', '\r'],
  ['1', '1'], ['2', '2'], ['3', '3'], ['y', 'y'], ['n', 'n'], ['/', '/'], ['PgUp', '\x1b[5~'], ['PgDn', '\x1b[6~'],
  ['A−', 'smaller'], ['A+', 'bigger'],
];
const LOCAL_KEYS = new Set(['kbd', 'ctrl', 'suggest', 'smaller', 'bigger']);
function setCtrl(on) { ctrlArmed = on; $('#keys [data-k="ctrl"]')?.classList.toggle('on', on); }
$('#keys').replaceChildren(...KEYS.map(([label, k]) => h('button', {
  'data-k': LOCAL_KEYS.has(k) ? k : null,
  'aria-label': { Type: 'Type straight into the terminal', '⏎': 'Enter', '⇧Tab': 'Shift Tab', 'A−': 'Smaller text', 'A+': 'Larger text' }[label] || null,
  // Keep focus where it is, so the keyboard does not close on every key.
  onpointerdown: (e) => e.preventDefault(),
  onclick: () => {
    if (k === 'kbd') {
      const ta = current?.term.textarea;
      if (!ta) return;
      const typing = ta.getAttribute('inputmode') !== 'none' && document.activeElement === ta;
      ta.setAttribute('inputmode', typing ? 'none' : 'text');
      if (typing) ta.blur(); else { ta.blur(); ta.focus(); }
      $('#keys [data-k="kbd"]').classList.toggle('on', !typing);
      return;
    }
    if (k === 'ctrl') return setCtrl(!ctrlArmed);
    if (k === 'smaller' || k === 'bigger') return setFont(fontSize + (k === 'bigger' ? 1 : -1));
    if (k === 'suggest') { sendRaw('\t'); setTimeout(() => sendRaw('\r'), 150); return; }
    sendRaw(k);
  },
}, label)));

// The message box: text goes in as a paste (so a multi-line message stays one message), then Enter.
const msg = $('#msg');
function grow() { msg.style.height = 'auto'; msg.style.height = `${Math.min(msg.scrollHeight, innerHeight * 0.3)}px`; }
msg.addEventListener('input', grow);
function sendMsg() {
  if (!current) return;
  const text = msg.value;
  // Words typed into an open question become its "Type something else" answer, and Enter sends them: on
  // December 8, 2026 a test's "/exit" went to Claude as the answer. So a message waits while Claude asks.
  if (text.trim() && askWindow?.id === current.info.id && askWindow.claude?.waitingFor === 'input needed') {
    toast('Claude has a question open. Answer it above or Cancel it, then send your message.');
    return;
  }
  if (text) current.term.paste(text);
  setTimeout(() => sendRaw('\r'), text ? 80 : 0);
  msg.value = ''; grow();
  $('#slash').hidden = true;
  const cmd = convo && text.trim().match(SCREEN_CMDS)?.[1];
  if (cmd) showOutput(current.info.id, cmd);
}

// Commands whose output Claude Code draws only on its screen, never in the transcript (December 7, 2026: /context
// prints under its own line, /usage opens a panel that scrolls with ↓ and closes with Esc). Sent from Chat, one
// opens a sheet that shows what the window draws, read again each second while the sheet is open, with the keys
// such a panel takes. Close also sends Esc when a panel is open, so the next message reaches Claude, not the panel.
const SCREEN_CMDS = /^\/(context|usage|cost|status|stats|mcp|doctor|help|hooks|agents|memory|permissions|release-notes|todos)(?:\s|$)/;
function showOutput(id, cmd) {
  const out = h('pre', { class: 'cmdout' }, 'Waiting for Claude Code…');
  let panel = false;
  const key = (label, d) => h('button', { onclick: () => sendRaw(d) }, label);
  const stop = () => { clearInterval(timer); if (panel) sendRaw('\x1b'); closeSheet(); };
  sheet(`/${cmd}`, 'tall', out, h('div', { class: 'btns' }, key('↑', '\x1b[A'), key('↓', '\x1b[B'), key('Esc', '\x1b'), h('button', { class: 'primary', onclick: stop }, 'Close')));
  const read = async () => {
    if ($('#gen').hidden || !out.isConnected || current?.info.id !== id) return clearInterval(timer);
    try {
      const r = await api(`/api/sessions/${encodeURIComponent(id)}/screen?cmd=${encodeURIComponent(cmd)}`);
      out.textContent = r.lines.join('\n') || 'Nothing drawn yet.';
      panel = r.panel;
    } catch { out.textContent = 'Could not read the window. Tap Terminal to see it.'; }
  };
  const timer = setInterval(read, 1000);
}
$('#send').onpointerdown = (e) => e.preventDefault();
$('#send').onclick = sendMsg;
msg.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendMsg(); }
  if (e.key === 'Escape') $('#slash').hidden = true;
});

// Slash commands: a "/" at the start of the box lists the window's skills and commands, narrowed as you
// type, names starting with what you typed first. A tap fills in the name and a space, ready for
// arguments. The list comes from the Mac once per window while the page is open; a failed load is
// tried again on the next keystroke.
const slashCache = new Map();
function slashList(id) {
  if (!slashCache.has(id)) {
    slashCache.set(id, api(`/api/sessions/${encodeURIComponent(id)}/commands`).then((r) => r.commands, () => { slashCache.delete(id); return []; }));
  }
  return slashCache.get(id);
}
async function showSlash() {
  const box = $('#slash');
  const typed = () => msg.value.match(/^\/(\S*)$/)?.[1];
  if (typed() === undefined || !current) { box.hidden = true; return; }
  const id = current.info.id;
  const all = await slashList(id);
  const q = typed()?.toLowerCase();
  if (q === undefined || current?.info.id !== id) return; // the box or the window changed while the list loaded
  const starts = (c) => c.name.toLowerCase().startsWith(q);
  const hits = all.filter((c) => c.name.toLowerCase().includes(q)).sort((a, b) => starts(b) - starts(a)).slice(0, 40);
  box.replaceChildren(...hits.map((c) => h('button', {
    type: 'button',
    onpointerdown: (e) => e.preventDefault(), // keeps the keyboard up
    onclick: () => { msg.value = `/${c.name} `; box.hidden = true; grow(); msg.focus(); },
  }, h('b', {}, `/${c.name}`), c.description ? h('span', {}, c.description) : null)));
  box.hidden = !hits.length;
  box.scrollTop = 0;
}

// Files: an "@" at the start of a word lists the files and folders Claude can name from the window's folder, the
// best matches for what follows it, chosen on the Mac. A tap on a file puts its path in place of the word, with a
// space; a tap on a folder puts in the folder and lists what is in it. A path with a space goes in quotes, as
// Claude Code writes it. A list that comes back after the word or the window changed is dropped.
const atWord = () => msg.value.slice(0, msg.selectionEnd).match(/(?:^|\s)@([^\s@"]*)$/)?.[1];
let atAsked = 0;
async function showAt() {
  const box = $('#slash');
  const q = atWord();
  if (q === undefined || !current) { box.hidden = true; return; }
  const id = current.info.id;
  const ask = ++atAsked;
  let paths;
  try { paths = (await api(`/api/sessions/${encodeURIComponent(id)}/paths?q=${encodeURIComponent(q)}`)).paths; } catch { paths = []; }
  if (ask !== atAsked || atWord() !== q || current?.info.id !== id) return;
  box.replaceChildren(...paths.map((p) => h('button', {
    type: 'button',
    onpointerdown: (e) => e.preventDefault(),
    onclick: () => {
      const end = msg.selectionEnd;
      const start = end - q.length - 1;
      const dir = p.endsWith('/');
      const after = msg.value.slice(end);
      const name = `@${/\s/.test(p) ? `"${p}"` : p}`;
      msg.value = msg.value.slice(0, start) + name + (dir || /^\s/.test(after) ? '' : ' ') + after;
      msg.selectionStart = msg.selectionEnd = start + name.length + (dir ? 0 : 1); // after the space
      grow(); msg.focus();
      if (dir) showAt(); else box.hidden = true;
    },
  }, h('b', {}, `@${p}`))));
  box.hidden = !paths.length;
  box.scrollTop = 0;
}
msg.addEventListener('input', () => (/^\/\S*$/.test(msg.value) ? showSlash() : showAt()));

// ---- Conversation: the view a window running Claude opens in ----
// Your prompts and Claude's replies, read from Claude Code's transcript every few seconds, with its status lines
// under them. The terminal stays connected beneath it, so the keys and the message box work in both views.
// Terminal and Chat switch between them; the choice is kept on this device.
let viewPref = load('corral.m.view', 'chat');
let convo = null; // {id, timer, sig, drawn}
function renderView() {
  if (!current) return;
  const claude = Boolean(windows.find((x) => x.id === current.info.id)?.claude);
  const chat = claude && viewPref === 'chat';
  $('#viewbtn').hidden = !claude;
  $('#viewbtn').textContent = chat ? 'Terminal' : 'Chat';
  $('#convo').hidden = !chat;
  if (current.chat !== chat) { current.chat = chat; sendSize(current); renderAskbar(askWindow); }
  if (chat && !convo) {
    convo = { id: current.info.id, timer: setInterval(loadConvo, 3000), sig: '', drawn: false };
    $('#chat').replaceChildren(h('div', { class: 'note' }, 'Loading…'));
    $('#statusline').hidden = true;
    $('#suggestbtn').hidden = true;
    loadConvo();
  } else if (!chat) stopConvo();
}
function stopConvo() {
  if (convo) clearInterval(convo.timer);
  convo = null;
}
$('#viewbtn').onclick = () => { viewPref = viewPref === 'chat' ? 'term' : 'chat'; store('corral.m.view', viewPref); renderView(); };

async function loadConvo() {
  const c = convo;
  if (document.visibilityState !== 'visible') return;
  let r;
  try { r = await api(`/api/sessions/${encodeURIComponent(c.id)}/conversation`); } catch { r = { failed: true }; }
  if (convo !== c) return;
  const sig = JSON.stringify(r);
  if (sig === c.sig) return; // nothing new: leave the reader where they are
  c.sig = sig;
  const chat = $('#chat');
  // Follow new messages only for a reader at the bottom; someone scrolled up stays put.
  const atEnd = !c.drawn || chat.scrollHeight - chat.scrollTop - chat.clientHeight < 60;
  // The status lines go in first, since they change how much of the conversation fits.
  const lines = r.statusLines || [];
  const indent = Math.min(...lines.map((l) => l.match(/^ */)[0].length));
  $('#statusline').textContent = lines.map((l) => l.slice(indent)).join('\n');
  $('#statusline').hidden = !lines.length;
  // Claude Code's suggested next prompt, drawn dim in its input box. A tap puts it in the message box to edit or
  // send; the Use suggestion key still sends it at once.
  c.suggestion = r.suggestion || '';
  $('#suggestbtn').replaceChildren(h('b', {}, 'Suggested: '), c.suggestion);
  $('#suggestbtn').hidden = !c.suggestion;
  c.agents = r.agents || [];
  $('#agentsbtn').textContent = `${c.agents.length} agent${c.agents.length === 1 ? '' : 's'} in the background ›`;
  $('#agentsbtn').hidden = !c.agents.length;
  // A sent image already drawn is moved into the new conversation, not loaded again (its address says no-store).
  const drawn = new Map([...chat.querySelectorAll('.sent img')].map((img) => [img.getAttribute('src'), img]));
  const els = chatItems(r, c.id);
  for (const el of els) for (const img of el.querySelectorAll('.sent img')) { const old = drawn.get(img.getAttribute('src')); if (old) img.replaceWith(old); }
  chat.replaceChildren(...els);
  if (atEnd) {
    chat.scrollTop = chat.scrollHeight;
    // An image gets its height only when it loads, so a reader at the bottom is kept there.
    for (const img of chat.querySelectorAll('.sent img')) img.onload = () => { chat.scrollTop = chat.scrollHeight; };
  }
  c.drawn = true;
}

// Subagents Claude Code lists under its status lines, each with Stop, which the Mac does by selecting the row
// and pressing x, as a person would (server.js stopAgent). A stopped agent stays listed until cleared there.
$('#agentsbtn').onclick = () => showAgents();
$('#suggestbtn').onclick = () => { if (convo?.suggestion) { msg.value = convo.suggestion; grow(); msg.focus(); } };
function showAgents() {
  const c = convo;
  if (!c) return;
  const row = (text) => {
    const b = h('button', { onclick: async () => {
      b.disabled = true; b.textContent = 'Stopping…';
      try {
        const r = await api(`/api/sessions/${encodeURIComponent(c.id)}/agents`, { method: 'POST', body: { text } });
        b.textContent = r.stopped ? 'Stopped' : 'Not running';
      } catch { b.disabled = false; b.textContent = 'Stop'; toast('Could not stop it. Clear the input box, or answer the open prompt, then try again.'); }
    } }, 'Stop');
    return h('div', { class: 'agentrow' }, h('span', {}, text), b);
  };
  sheet('Background agents', 'tall', h('div', {}, ...c.agents.map(row)),
    h('p', { class: 'note' }, 'Stop ends the agent on the Mac. A stopped agent stays listed until you clear it in the terminal.'));
}

// The ⋯ menu: the project's uncommitted changes, its markdown files, and the window's scrollback as text.
$('#morebtn').onclick = () => {
  if (!current) return;
  const item = (label, fn) => h('button', { onclick: () => { closeSheet(); fn(); } }, label);
  const w = windows.find((x) => x.id === current.info.id);
  sheet(current.info.label, h('div', { class: 'menu' }, item('Changes not yet committed', showChanges), item('Markdown files', showMdList), item('Scrollback as text', showHistory),
    w?.claude ? item('Fork this conversation', () => forkSheet(w.id)) : null,
    item(promptsOn ? 'Hide my last prompt' : 'Show my last prompt', () => setPrompts(!promptsOn))));
};

// Fork, as on Remote Control: a copy of the conversation in a new window, in the same folder, while this one
// keeps going. From the ⋯ menu, the whole conversation; from a tap on one of your messages in Chat, the
// conversation up to just before it, and that message goes in the new window's box to change and send. Both
// windows work on the same files. The Mac refuses while Claude works.
function forkSheet(id, msgItem) {
  const w = windows.find((x) => x.id === id);
  if (!w) return;
  const what = msgItem
    ? 'The new window has the conversation up to just before this message, which goes in its message box to change and send.'
    : 'The new window has the whole conversation so far.';
  sheet(msgItem ? 'Your message' : 'Fork this conversation',
    msgItem ? h('p', { class: 'quote' }, msgItem.text) : null,
    h('p', { class: 'hint' }, `${what} ${w.label} keeps going as it is, and both work on the same files.`),
    h('div', { class: 'btns' },
      h('button', { class: 'primary', onclick: () => fork(w, msgItem) }, msgItem ? 'Fork from before this message' : 'Fork'),
      h('button', { onclick: closeSheet }, 'Cancel')));
}
async function fork(w, msgItem) {
  closeSheet();
  try {
    const r = await fetch(`/api/sessions/${encodeURIComponent(w.id)}/fork`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(msgItem ? { at: msgItem.uuid } : {}) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { toast(j.error || 'Could not fork it.'); return; }
    toast(`Forked ${w.label}.`);
    openTerm(j);
    if (msgItem) { msg.value = msgItem.text; grow(); }
    refresh();
  } catch { toast('Could not reach the Mac.'); }
}

// The last prompt you typed in the window, in a line under the header that stays in place while the window
// scrolls, in Chat and Terminal alike. A tap lists every prompt in the conversation. Its × or the More menu
// hides it, on this phone.
let promptsOn = load('corral.m.prompts', true);
function setPrompts(on) {
  promptsOn = on;
  store('corral.m.prompts', on);
  renderLastPrompt(windows.find((x) => x.id === current?.info.id));
  if (!on) toast('Your last prompt is hidden. The ··· menu shows it again.');
}
function renderLastPrompt(w) {
  const text = (promptsOn && w?.claude?.lastPrompt) || '';
  const bar = $('#lastprompt');
  if (bar.querySelector('.pt').textContent !== text) bar.querySelector('.pt').textContent = text;
  bar.hidden = !text;
}
// When a prompt was sent: the time today, else the date and time.
function sentAt(at) {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return '';
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${time}`;
}
// Every prompt you typed in the window's conversation, oldest first, in a sheet that opens on the newest.
$('#lastprompt').onclick = async () => {
  const c = current; // the line shows only in a window's view
  let r;
  try { r = await api(`/api/sessions/${encodeURIComponent(c.info.id)}/prompts`); } catch { return toast('Could not list the prompts.'); }
  if (current !== c) return; // moved to another window while the list loaded
  const n = r.prompts.length;
  sheet(`${n} prompt${n === 1 ? '' : 's'}${r.cut ? ' (the most recent)' : ''}`, h('div', { class: 'plist' },
    ...r.prompts.map((p) => h('div', { class: 'prow' }, h('span', { class: 'pwhen' }, sentAt(p.at)), h('span', { class: 'ptext' }, p.text)))));
  $('#genbody').scrollTop = $('#genbody').scrollHeight;
};
$('#lastprompt button').onclick = (e) => { e.stopPropagation(); setPrompts(false); };

// A file Claude sent with SendUserFile, as Remote Control shows it: an image drawn (a tap opens it at full
// size), any other file by its name, then the caption. The time in the address loads an image sent again
// under the same name.
function sentCard(it, id) {
  const src = (f) => `/api/sessions/${encodeURIComponent(id)}/sent-file?path=${encodeURIComponent(f.path)}&v=${encodeURIComponent(it.at || '')}`;
  return h('div', { class: 'msg claude sent' },
    ...it.files.map((f) => (f.image
      ? imageLink(src(f), f.name)
      : h('div', { class: 'fname' }, `📎 ${f.name}`))),
    it.caption ? h('div', {}, it.caption) : null);
}
// An image Claude read (a screenshot it checked, say), where it read it, as Remote Control shows it. The
// image is in the transcript, found by its tool_use_id.
function shotCard(it, id) {
  return h('div', { class: 'msg claude sent shot' },
    imageLink(`/api/sessions/${encodeURIComponent(id)}/sent-file?shot=${encodeURIComponent(it.id)}`, 'An image Claude read'));
}
// An image that opens at full size on a tap, over the page: a Home Screen page has no Back button, so an
// image opened as its own page left no way back to the window. It loads only when it scrolls near the view,
// and one that cannot be drawn says so.
function imageLink(src, alt) {
  const a = h('a', { href: src, onclick: (e) => { e.preventDefault(); showImage(src, alt); } });
  a.append(h('img', { src, alt, loading: 'lazy', onerror: () => a.replaceWith(h('div', { class: 'fname' }, 'This image could not be shown.')) }));
  return a;
}
// The full-size view: × (or the phone's back) closes it and leaves the conversation where it was. The image
// fits the screen and zooms as in Photos (zoomable, below).
function showImage(src, alt) {
  const img = h('img', { src, alt, draggable: 'false' });
  const area = h('div', { class: 'imgscroll' }, img);
  document.body.append(h('div', { id: 'imgview' }, area, h('button', { class: 'imgclose', 'aria-label': 'Close', onclick: () => history.back() }, '×')));
  zoomable(img, area);
  history.pushState({ img: true }, '');
}

// A run of tool calls between Claude's messages, folded as Remote Control shows it: "Ran 3 commands, read 2
// files ›". A tap opens the list of calls (kept open across redraws, by the run's first call), and a tap on a
// call opens its input and result, read from the Mac only then.
const openTools = new Set();
const TOOL_KINDS = [
  [/^Bash$/, 'ran', 'command', 'commands'], [/^Read$/, 'read', 'file', 'files'],
  [/^(Edit|Write|NotebookEdit|MultiEdit)$/, 'edited', 'file', 'files'], [/^(Grep|Glob)$/, 'ran', 'search', 'searches'],
  [/^(WebFetch|WebSearch)$/, 'looked up', 'page', 'pages'], [/^(Agent|Task)$/, 'ran', 'agent', 'agents'],
  [/^Skill$/, 'used', 'skill', 'skills'], [/^PushNotification$/, 'sent', 'notification', 'notifications'], [/^AskUserQuestion$/, 'asked', 'question', 'questions'],
  [/./, 'used', 'other tool', 'other tools'],
];
function toolsLabel(calls) {
  const counts = new Map();
  for (const c of calls) {
    const k = TOOL_KINDS.find(([re]) => re.test(c.name));
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const text = [...counts].map(([[, verb, one, many], n]) => `${verb} ${n} ${n === 1 ? one : many}`).join(', ');
  return text[0].toUpperCase() + text.slice(1);
}
// A tool's name as people read it: an MCP tool by its server and tool ("Gmail search_threads").
const toolName = (name) => (name.startsWith('mcp__') ? name.split('__').slice(1).join(' ').replace(/^claude_ai_/, '') : name);
function toolsCard(it, id) {
  const key = it.calls[0].id;
  const el = h('div', { class: `tools${openTools.has(key) ? ' open' : ''}` });
  el.append(
    h('button', { class: 'thead', onclick: () => { if (!openTools.delete(key)) openTools.add(key); el.classList.toggle('open'); } }, toolsLabel(it.calls)),
    h('div', { class: 'tlist' }, ...it.calls.map((c) => h('button', { class: 'tcall', onclick: () => showTool(id, c) }, h('b', {}, toolName(c.name)), c.what ? ` ${c.what}` : ''))));
  return el;
}
async function showTool(id, c) {
  const body = h('div', { class: 'tooldetail' }, h('p', { class: 'note' }, 'Reading…'));
  sheet(toolName(c.name), 'tall', body);
  let r;
  try { r = await api(`/api/sessions/${encodeURIComponent(id)}/tool?id=${encodeURIComponent(c.id)}`); } catch { return body.replaceChildren(h('p', { class: 'note' }, 'Could not read this tool call.')); }
  body.replaceChildren(h('h4', {}, 'Input'), h('pre', {}, r.input),
    h('h4', {}, r.error ? 'Error' : 'Result'), r.result === null ? h('p', { class: 'note' }, 'Still running.') : h('pre', {}, r.result || '(no output)'),
    ...(r.cut ? [h('p', { class: 'note' }, 'Cut short. The terminal has the rest.')] : []));
}

// Pinch to zoom and drag to move, as Photos and Remote Control do: two fingers scale the image (1x to 8x)
// about the point between them, one finger moves it once zoomed, and a double tap zooms in at that point or
// back out. Drawn as a transform, so the browser's own page zoom stays out of it (touch-action: none).
const ZOOM_MAX = 8, ZOOM_TAP = 2.5, TAP_MS = 300, TAP_SLOP = 10;
function zoomable(img, area) {
  let s = 1, x = 0, y = 0; // scale, and the image's center offset from the area's, in px
  const pts = new Map(); // the fingers down: pointerId -> {x, y}
  let g = null; // this gesture's start: scale, offset, and the fingers' middle and spread
  let tapOk = false, tap = null; // whether the touch can still be a tap; the last tap
  const center = () => { const r = area.getBoundingClientRect(); return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; };
  // Keeps a zoomed image over the area (no dragging it off screen), then draws it.
  const draw = () => {
    const mx = Math.max(0, (img.offsetWidth * s - area.clientWidth) / 2);
    const my = Math.max(0, (img.offsetHeight * s - area.clientHeight) / 2);
    x = Math.min(mx, Math.max(-mx, x));
    y = Math.min(my, Math.max(-my, y));
    img.style.transform = `translate(${x}px, ${y}px) scale(${s})`;
  };
  const begin = () => {
    const [a, b = a] = pts.values();
    g = { s, x, y, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
  };
  area.addEventListener('gesturestart', (e) => e.preventDefault()); // Safari's own pinch zoom
  area.addEventListener('pointerdown', (e) => {
    tapOk = !pts.size;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size > 1) tapOk = false;
    img.style.transition = '';
    begin();
  });
  area.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const [a, b = a] = pts.values();
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    if (Math.hypot(mx - g.mx, my - g.my) > TAP_SLOP) tapOk = false;
    const { cx, cy } = center();
    if (pts.size > 1 && g.d) {
      // The point of the image that was under the fingers' middle stays under it.
      const ns = Math.min(ZOOM_MAX, Math.max(1, (g.s * Math.hypot(a.x - b.x, a.y - b.y)) / g.d));
      x = mx - cx - (ns * (g.mx - cx - g.x)) / g.s;
      y = my - cy - (ns * (g.my - cy - g.y)) / g.s;
      s = ns;
    } else if (s > 1) {
      x = g.x + mx - g.mx;
      y = g.y + my - g.my;
    }
    draw();
  });
  const up = (e) => {
    if (!pts.delete(e.pointerId)) return;
    if (pts.size) return begin(); // one finger left: it goes on moving the image
    if (!tapOk || e.type === 'pointercancel') return;
    const now = Date.now();
    if (!tap || now - tap.t > TAP_MS || Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 3 * TAP_SLOP) { tap = { t: now, x: e.clientX, y: e.clientY }; return; }
    tap = null;
    const { cx, cy } = center();
    if (s > 1) { s = 1; x = 0; y = 0; } else { s = ZOOM_TAP; x = (e.clientX - cx) * (1 - ZOOM_TAP); y = (e.clientY - cy) * (1 - ZOOM_TAP); }
    img.style.transition = 'transform .2s ease-out';
    draw();
  };
  area.addEventListener('pointerup', up);
  area.addEventListener('pointercancel', up);
}
function closeImage() {
  const box = $('#imgview');
  box?.remove();
  return Boolean(box);
}

function chatItems(r, id) {
  const note = (t) => h('div', { class: 'note' }, t);
  if (r.failed) return [note('Could not read the conversation. Tap Terminal to see the window.')];
  const els = r.cut ? [note('Older messages are not shown.')] : [];
  if (!r.items.length) els.push(note('Nothing typed in this conversation yet.'));
  let lastDay = '';
  for (const it of r.items) {
    if (it.at && it.who === 'you') {
      const at = new Date(it.at);
      const day = at.toDateString();
      const time = at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      els.push(h('div', { class: 'when' }, day === lastDay ? time : `${at.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}, ${time}`));
      lastDay = day;
    }
    if (it.who === 'file') { els.push(sentCard(it, id)); continue; }
    if (it.who === 'shot') { els.push(shotCard(it, id)); continue; }
    if (it.who === 'tools') { els.push(toolsCard(it, id)); continue; }
    const forkable = it.who === 'you' && it.uuid;
    els.push(h('div', { class: `msg ${it.who}${it.who === 'claude' ? ' md' : ''}`, onclick: forkable ? () => forkSheet(id, it) : null }, it.who === 'claude' ? markdown(it.text) : it.text));
  }
  // Claude Code's own step and timer, as its screen shows them ("Compacting conversation… 6s · ↓ 932 tokens").
  if (r.claude === 'busy') els.push(h('div', { class: 'working' }, r.step ? [r.step.text, r.step.detail].filter(Boolean).join(' ') : 'Claude is working…'));
  return els;
}

// Tap a `! command` in a reply to copy it, ready to paste into Claude Code's prompt. A tap is what iOS accepts:
// a long press gives no user activation (navigator.userActivation stayed false through the whole touch), so a
// hold copies only if a tap came a few seconds before it. A hold still works, and if iOS refuses, a sheet
// offers a Copy button to tap.
let bangTimer = null, bangHeld = null, bangStart = null;
function dropBang() {
  clearTimeout(bangTimer);
  bangHeld?.classList.remove('held');
  bangHeld = null; bangStart = null;
}
$('#chat').addEventListener('pointerdown', (e) => {
  const el = e.target.closest('.bang');
  if (!el) return;
  dropBang();
  bangStart = { x: e.clientX, y: e.clientY };
  bangTimer = setTimeout(() => { bangHeld = el; el.classList.add('held'); }, 500);
});
$('#chat').addEventListener('pointermove', (e) => {
  if (bangStart && Math.hypot(e.clientX - bangStart.x, e.clientY - bangStart.y) > 10) dropBang();
});
$('#chat').addEventListener('pointercancel', dropBang);
$('#chat').addEventListener('pointerup', () => {
  const text = bangHeld?.textContent.trim();
  dropBang();
  if (text) copyBang(text, 'hold');
});
$('#chat').addEventListener('click', (e) => {
  const el = e.target.closest('.bang');
  if (el) copyBang(el.textContent.trim(), 'tap');
});
const copiedMsg = (text) => (text.includes('\n') ? 'Copied the block.' : `Copied: ${text}`);
// Writes to the clipboard and logs how that went: what asked for it (tap, hold, or the sheet's button), the event,
// whether iOS counted a user gesture, and the result.
function clipWrite(text, from) {
  const how = { from, event: window.event?.type, act: navigator.userActivation?.isActive };
  return navigator.clipboard.writeText(text).then(
    () => clientLog('copy', { ...how, ok: true }),
    (e) => { clientLog('copy', { ...how, ok: false, err: e.name }); throw e; });
}
function copyBang(text, from) {
  clipWrite(text, from).then(() => toast(copiedMsg(text))).catch(() => copySheet(text));
}
// A button's click is the one event iOS always lets write to the clipboard. The text stays selectable as a last resort.
function copySheet(text) {
  sheet('Copy this command?', h('p', { class: 'ptext' }, text), h('div', { class: 'btns' },
    h('button', { class: 'primary', onclick: () => {
      clipWrite(text, 'sheet')
        .then(() => { closeSheet(); toast(copiedMsg(text)); })
        .catch(() => toast('Could not copy. Select the text instead.'));
    } }, 'Copy'),
    h('button', { onclick: closeSheet }, 'Cancel')));
}

// The same in Terminal: hold a line with a `! command` on it until a toast names the command, then lift to copy
// it, from the ! to the end of the line.
let termHold = null;
function dropTermHold() {
  clearTimeout(termHold?.timer);
  termHold = null;
}
$('#term').addEventListener('pointerdown', (e) => {
  dropTermHold();
  const hold = { x: e.clientX, y: e.clientY, cmd: '' };
  hold.timer = setTimeout(() => {
    hold.cmd = bangAt(current.term, hold.y);
    if (hold.cmd) toast(`Lift to copy: ${hold.cmd}`);
  }, 500);
  termHold = hold;
});
$('#term').addEventListener('pointermove', (e) => {
  if (termHold && Math.hypot(e.clientX - termHold.x, e.clientY - termHold.y) > 10) dropTermHold();
});
$('#term').addEventListener('pointercancel', dropTermHold);
$('#term').addEventListener('pointerup', () => {
  const cmd = termHold?.cmd;
  dropTermHold();
  if (cmd) copyBang(cmd, 'hold');
});
$('#term').addEventListener('click', (e) => {
  const cmd = bangAt(current.term, e.clientY);
  if (cmd) copyBang(cmd, 'tap');
});
// The `! command` on the terminal row at height y: from a ! that starts a word to the end of the row.
function bangAt(term, y) {
  const r = term.element.querySelector('.xterm-screen').getBoundingClientRect();
  const b = term.buffer.active;
  const line = b.getLine(b.viewportY + Math.floor((y - r.top) / (r.height / term.rows)))?.translateToString(true);
  return line?.match(/(?:^|\s)(! +\S.*)$/)?.[1];
}

// ---- History: the window's scrollback as plain text ----
async function showHistory() {
  if (!current) return;
  const id = current.info.id;
  $('#htitle').textContent = current.info.label;
  $('#termview').hidden = true; $('#histview').hidden = false;
  history.pushState({ hist: true }, '');
  const pre = $('#histtext');
  pre.textContent = 'Loading…';
  try {
    const r = await fetch(`/api/sessions/${encodeURIComponent(id)}/history`);
    pre.textContent = r.ok ? await r.text() : 'This window has no saved scrollback.';
  } catch { pre.textContent = 'Could not load the scrollback.'; }
  pre.scrollTop = pre.scrollHeight;
}
$('#histback').onclick = () => history.back();
$('#histcopy').onclick = () => navigator.clipboard.writeText($('#histtext').textContent)
  .then(() => toast('Copied the scrollback.')).catch(() => toast('Could not copy. Select the text instead.'));

// ---- Photos and files: upload to the Mac, then paste the file's path, which Claude Code attaches as [Image #n]
// for a photo. Any other file (picked with Choose Files) keeps its name and is pasted as an @ reference. ----
const PHOTO_TYPES = /^image\/(jpeg|png|heic|webp|gif)$/;
// A photo is scaled to at most 2048 pixels on its long side and sent as JPEG, so a 12-megapixel shot
// uploads quickly over a phone connection. A file the browser cannot draw is sent as it is.
async function shrink(file) {
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 2048 / Math.max(bmp.width, bmp.height));
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.88));
    if (blob) return blob;
  } catch {}
  return file;
}
const base64 = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(',')[1]);
  r.onerror = reject;
  r.readAsDataURL(blob);
});
$('#photo').onpointerdown = (e) => e.preventDefault();
$('#photo').onclick = () => $('#photofile').click();
$('#photofile').onchange = async () => {
  const files = [...$('#photofile').files];
  $('#photofile').value = '';
  if (!current || !files.length) return;
  const c = current;
  const what = files.every((f) => PHOTO_TYPES.test(f.type)) ? 'photo' : 'file';
  toast(`Sending ${files.length === 1 ? `the ${what}` : `${files.length} ${what}s`} to the Mac…`);
  let sent = 0;
  for (const f of files) {
    const photo = PHOTO_TYPES.test(f.type);
    try {
      const blob = photo ? await shrink(f) : f;
      const r = await fetch(`/api/sessions/${encodeURIComponent(c.info.id)}/upload`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(photo ? { type: blob.type || f.type, data: await base64(blob) } : { name: f.name, type: f.type, data: await base64(f) }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { toast(j.error || `Could not send the ${photo ? 'photo' : 'file'}.`); continue; }
      if (current !== c) return;
      c.term.paste(`${photo ? '' : '@'}${j.path} `);
      sent++;
    } catch { toast(`Could not send the ${photo ? 'photo' : 'file'}.`); }
  }
  if (sent) toast(`${sent === 1 ? `${what[0].toUpperCase()}${what.slice(1)}` : `${sent} ${what}s`} added to Claude's message. Type what you want and Send.`);
};

// ---- Changes: what is not yet committed in the window's project ----
async function showChanges() {
  if (!current) return;
  $('#dtitle').textContent = current.info.label;
  if ($('#diffview').hidden) history.pushState({ diff: true }, '');
  $('#termview').hidden = true; $('#diffview').hidden = false;
  const list = $('#difflist');
  list.replaceChildren(h('div', { class: 'note' }, 'Reading git…'));
  let r;
  try { r = await api(`/api/sessions/${encodeURIComponent(current.info.id)}/changes`); } catch { return list.replaceChildren(h('div', { class: 'note' }, 'Could not read the changes.')); }
  if (!r.repo) { $('#dsub').textContent = home(r.cwd); return list.replaceChildren(h('div', { class: 'note' }, 'This folder is not in a git repository.')); }
  const win0 = windows.find((x) => x.id === current?.info.id);
  if (win0) { // the chip under the message box takes the counts just read
    changeCounts.set(win0.id, { at: Date.now(), status: win0.claude?.status, r: { repo: r.repo, files: r.files.length, added: r.added, deleted: r.deleted } });
    renderModel(win0);
  }
  const sums = r.files.length ? ` · +${r.added} −${r.deleted}` : '';
  $('#dsub').textContent = `${r.repo}${r.branch ? ` · ${r.branch}` : ''} · ${r.files.length} file${r.files.length === 1 ? '' : 's'} changed${sums}`;
  if (!r.files.length) return list.replaceChildren(h('div', { class: 'note' }, 'Nothing has changed since the last commit.'));
  const anchors = new Map();
  const lines = [];
  for (const line of r.diff.split('\n')) {
    let cls = 'd';
    if (line.startsWith('diff --git ')) {
      const name = line.replace(/^diff --git a\/.* b\//, '');
      const el = h('div', { class: 'd file' }, name);
      anchors.set(name, el);
      lines.push(el);
      continue;
    }
    if (/^(index |--- |\+\+\+ |new file|deleted file|similarity|rename |old mode|new mode|Binary )/.test(line)) cls += ' meta';
    else if (line.startsWith('@@')) cls += ' hunk';
    else if (line.startsWith('+')) cls += ' add';
    else if (line.startsWith('-')) cls += ' del';
    lines.push(h('div', { class: cls }, line || ' '));
  }
  const CODES = { M: 'M', A: 'A', D: 'D', R: 'R', '??': 'new', C: 'C', U: 'U' };
  const files = h('div', { class: 'files' }, ...r.files.map((f) => {
    const code = f.code === '??' ? 'new' : CODES[f.code.trim()[0]] || f.code.trim();
    const name = f.path.includes(' -> ') ? f.path.split(' -> ')[1] : f.path;
    const n = f.add == null ? null : h('i', {}, h('span', { class: 'add' }, `+${f.add}`), ' ', h('span', { class: 'del' }, `−${f.del}`));
    return h('button', { onclick: () => anchors.get(name)?.scrollIntoView({ block: 'start' }) }, h('b', {}, code), h('span', {}, name), n);
  }));
  // After reading the diff, hand the commit to Claude in this window.
  const win = windows.find((x) => x.id === current?.info.id);
  if (win?.claude) {
    files.append(h('button', { class: 'primary commit', onclick: () => {
      if (!current) return;
      current.term.paste('Commit these changes.');
      setTimeout(() => sendRaw('\r'), 80);
      history.back();
      toast(`Asked ${current.info.label} to commit.`);
    } }, 'Ask Claude to commit these'));
  }
  list.replaceChildren(files, ...lines, ...(r.truncated ? [h('div', { class: 'note' }, 'The diff is long, so the rest is cut off here.')] : []));
  list.scrollTop = 0;
}
$('#diffback').onclick = () => history.back();
$('#diffreload').onclick = showChanges;

// ---- Markdown files: one of the project's, drawn as a page or shown as its text ----
// The list comes from the ⋯ menu. The file is read again every 2 seconds while it shows, so one that
// Claude Code is writing stays current. A link to another markdown file of the project opens it here.
let mdDoc = null; // the file showing: {win, rel, text, modified}; text is null until it is first read
let mdMode = load('corral.m.mdmode', 'rendered');
function closeMd() { $('#mdview').hidden = true; mdDoc = null; }

async function showMdList() {
  const c = current;
  let r;
  try { r = await api(`/api/sessions/${encodeURIComponent(c.info.id)}/markdown`); } catch { return toast('Could not list the files.'); }
  if (current !== c) return; // left the window while the list loaded
  if (!r.files.length) return toast('This project has no markdown files.');
  const rows = r.files.map((f) => {
    const cut = f.lastIndexOf('/');
    return h('button', { 'data-path': f.toLowerCase(), onclick: () => { closeSheet(); openMd(f); } }, f.slice(cut + 1), cut < 0 ? null : h('small', {}, f.slice(0, cut)));
  });
  const filter = h('input', { class: 'mdfilter', type: 'search', placeholder: 'Find a file', 'aria-label': 'Find a file', autocapitalize: 'none', autocorrect: 'off' });
  filter.oninput = () => { for (const b of rows) b.hidden = !b.dataset.path.includes(filter.value.trim().toLowerCase()); };
  sheet(`${r.files.length} markdown file${r.files.length === 1 ? '' : 's'}${r.truncated ? ' (the first found)' : ''}`,
    ...(r.files.length > 8 ? [filter] : []), h('div', { class: 'mdfiles' }, ...rows)); // sheet() draws a null as text
}

function drawMd() {
  $('#mdrendered').setAttribute('aria-pressed', String(mdMode === 'rendered'));
  $('#mdraw').setAttribute('aria-pressed', String(mdMode === 'raw'));
  if (mdDoc?.text == null) return;
  $('#mdbody').replaceChildren(mdMode === 'raw' ? h('pre', { class: 'raw' }, mdDoc.text)
    : corralMd.fileDoc(mdDoc.text, {
      base: `window=${encodeURIComponent(mdDoc.win)}`, rel: mdDoc.rel, openMd,
      openFile: (to) => toast(`${to.split('/').pop()} is not a markdown file, so it does not open here.`),
    }));
}
function setMdMode(next) { mdMode = next; store('corral.m.mdmode', next); drawMd(); $('#mdbody').scrollTop = 0; }
$('#mdrendered').onclick = () => setMdMode('rendered');
$('#mdraw').onclick = () => setMdMode('raw');
$('#mdback').onclick = () => history.back();

// Reads the file showing. A new version keeps the place on the page; the first goes to `heading` if given.
// A later read that fails leaves the last version up.
async function readMd(heading) {
  const d = mdDoc;
  let r;
  try { r = await (await fetch(`/api/view?window=${encodeURIComponent(d.win)}&path=${encodeURIComponent(d.rel)}${d.modified ? `&since=${d.modified}` : ''}`)).json(); } catch { r = { error: 'Could not reach the Mac.' }; }
  if (mdDoc !== d || r.unchanged) return;
  const body = $('#mdbody');
  if (r.error) { if (d.text === null) body.replaceChildren(h('div', { class: 'note' }, r.error)); return; }
  const first = d.text === null;
  const y = body.scrollTop;
  d.text = r.text; d.modified = r.modified;
  drawMd();
  if (!first) body.scrollTop = y; else if (heading) corralMd.jump(body, heading);
}

function openMd(rel, heading) {
  mdDoc = { win: current.info.id, rel, text: null, modified: 0 };
  $('#mdtitle').textContent = rel.split('/').pop();
  $('#mdsub').textContent = `${current.info.label} · ${rel}`;
  if ($('#mdview').hidden) history.pushState({ md: true }, '');
  $('#termview').hidden = true; $('#mdview').hidden = false;
  $('#mdbody').replaceChildren(h('div', { class: 'note' }, 'Loading…'));
  $('#mdbody').scrollTop = 0;
  drawMd();
  readMd(heading);
}
setInterval(() => { if (mdDoc && document.visibilityState === 'visible') readMd(); }, 2000);

// ---- Notifications: Web Push from the Mac, for a window's turn or a permission prompt ----
// iOS allows them only in Corral opened from the Home Screen (iOS 16.4 or later), and asks only after a tap.
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const iphone = /iPhone|iPad/.test(navigator.userAgent);
const pushable = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
if ('serviceWorker' in navigator && isSecureContext) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
  navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.open) { takeTap(); openById(e.data.open); } });
}

// The window a tapped notification asked for, left in Cache Storage by sw.js in case its message was
// lost. Taken once, and ignored after two minutes so an old tap never pulls the page away later.
async function takeTap() {
  try {
    const c = await caches.open('corral-tap');
    const r = await c.match('/tap');
    if (!r) return null;
    await c.delete('/tap');
    const { id, t } = await r.json();
    return Date.now() - t < 120000 ? id : null;
  } catch { return null; }
}
// The window a Safari page handed off (handOff), taken by the Home Screen app when it comes to the front.
async function takeHandoff() {
  if (!standalone) return null;
  const r = await api('/api/handoff/take', { method: 'POST' }).catch(() => null);
  return r?.window || null;
}
async function checkTap() {
  const id = (await takeTap()) || (await takeHandoff());
  if (id) openById(id);
}
// An ntfy tap opens its link in Safari, and iOS has no way to open the Home Screen app from a link. So on an
// iPhone outside the Home Screen app, the page leaves the window with the Mac for the app to open when it
// comes to the front, and says to switch to it. "Open here" opens the window in Safari instead. If the Mac
// did not take it, the window opens here.
async function handOff(id) {
  const r = await api('/api/handoff', { method: 'POST', body: { window: id } }).catch(() => null);
  if (!r) return openById(id);
  const w = windows.find((x) => x.id === id);
  $('#handoffname').textContent = w ? w.label : 'the window';
  $('#handoffhere').onclick = () => {
    $('#handoff').hidden = true;
    api('/api/handoff/take', { method: 'POST' }).catch(() => {});
    openById(id);
  };
  $('#handoff').hidden = false;
}
// The first look runs at once, not from a 0 ms timer: a timer waits at least 1 ms, and the tests' settle()
// could finish before it fired (13 of 30 runs of m-push.test.js failed that way on November 1, 2026).
function lookForTap() {
  checkTap();
  for (const ms of [1000, 2000, 4000]) setTimeout(checkTap, ms);
}
const keyBytes = (b64) => Uint8Array.from(atob(b64.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function renderNotify() {
  const body = $('#notifybody');
  const p = (text, cls) => h('p', { class: cls || '' }, text);
  const info = await api('/api/push').catch(() => null);
  if (!info) return body.replaceChildren(p('Could not reach the Mac.', 'state'));
  const pref = (key, label, help) => {
    const box = h('input', { type: 'checkbox' });
    box.checked = Boolean(info.prefs[key]);
    box.onchange = () => api('/api/push/prefs', { method: 'POST', body: { [key]: box.checked } }).catch(() => toast('Could not save that.'));
    return h('label', { class: 'row' }, h('span', {}, label, h('small', {}, help)), box);
  };
  // Not a notification setting, but it decides whether the Mac is there to send one.
  const mac = [...await ntfySection(),
    h('div', { class: 'section', style: 'margin:18px -16px 0' }, 'On the Mac'),
    pref('awake', 'Keep the Mac awake while Claude works', 'Stops idle sleep while any window is working or waiting on a prompt. Closing the lid still sleeps.')];
  if (!pushable || !isSecureContext) {
    return body.replaceChildren(
      p(iphone && !standalone ? 'On an iPhone, notifications work only for Corral opened from the Home Screen.' : 'This browser cannot get notifications from Corral.', 'state'),
      ...(iphone && !standalone ? [h('ol', {}, h('li', {}, 'Tap the Share button in Safari.'), h('li', {}, 'Choose Add to Home Screen, then Add.'),
        h('li', {}, 'Open Corral from its new Home Screen icon and come back here.'))] : []), ...mac);
  }
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  const on = Boolean(sub) && Notification.permission === 'granted';
  const kids = [];
  if (Notification.permission === 'denied') {
    kids.push(p('Notifications are blocked for Corral. Allow them for Corral in the phone\'s Settings app, under Notifications, then come back.', 'state'));
  } else if (!on) {
    kids.push(p('Get a notification on this phone when a window needs you, even when Corral is closed.', 'state'),
      h('div', { class: 'btns' }, h('button', { class: 'primary', onclick: enablePush }, 'Turn on notifications')));
  } else {
    kids.push(p(`Notifications are on for this ${/iPhone/.test(navigator.userAgent) ? 'iPhone' : 'device'}.`, 'state'),
      pref('permission', 'A permission prompt opens', 'Claude is asking before it runs something.'),
      pref('turn', 'Claude finishes its turn', 'A window goes from Working to Your turn.'),
      pref('question', 'Claude asks a question', 'Each question it asks, with a Recommended button in the ntfy app when an answer is marked so.'),
      pref('resume', 'Continue after a plan limit resets', 'A window that a usage limit stopped gets "continue" typed 3 minutes after the reset, if nothing is typed there.'),
      pref('wrapped', 'Close a space after /wrap-up', 'When a window\'s /wrap-up finishes with the work pushed, Corral closes its herdr space and windows (the folder stays) and sends one notice: closed, or why not. It goes through ntfy when ntfy is on, else as a notification.'),
      pref('asked', 'Claude sends a notification', 'Claude used its PushNotification tool, as when you asked it to tell you when a long task ends. The phone shows its message; ntfy says only that one came.'),
      pref('context', 'A conversation nears auto-compact', 'Its context passes 80% of the lowest point where the last 4 conversations auto-compacted (160k until 4 are seen).'),
      pref('limits', 'A plan limit is nearly used', 'The 5-hour, weekly, or weekly Fable limit reaches 90%, then 93, 96, 98, and 99%.'),
      pref('battery', 'The Mac runs low on battery', 'At 25%, 10%, and 5% on battery. Sent even when you are at the Mac.'),
      pref('jobs', 'A scheduled Claude job fails', 'Once, until a run of it works again. Sent even when you are at the Mac.'),
      pref('away', 'Only when I am away from the Mac', 'Nothing is sent while the Mac has been used in the last 2 minutes.'),
      h('div', { class: 'btns' },
        h('button', { onclick: () => api('/api/push/test', { method: 'POST', body: { endpoint: sub.endpoint } })
          .then(() => toast('Sent. It should arrive in a few seconds.')).catch(() => toast('The test did not go through.')) }, 'Send a test'),
        h('button', { onclick: disablePush }, 'Turn off on this device')));
  }
  kids.push(p('A notification names the window and what it is waiting for. It travels encrypted, so the push service cannot read it. To silence one window, use its ⋯ menu.'), ...mac);
  body.replaceChildren(...kids);
}
// ntfy: the same notices through the ntfy app, for a phone where these notifications do not arrive. Its topic
// is a long random name made on the Mac; subscribe to it in the ntfy app. A message names only the window and
// the reason, since anyone who knows the topic can read it on the public ntfy.sh server.
async function ntfySection() {
  const n = await api('/api/ntfy').catch(() => null);
  const head = h('div', { class: 'section', style: 'margin:18px -16px 0' }, 'ntfy app');
  if (!n) return [head, h('p', {}, 'Could not read the ntfy setting.')];
  const set = (body, done) => api('/api/ntfy', { method: 'POST', body }).then(() => { toast(done); renderNotify(); }, () => toast('Could not save that.'));
  const box = h('input', { type: 'checkbox' });
  box.checked = n.on;
  box.onchange = () => set({ on: box.checked }, box.checked ? 'ntfy is on. Subscribe to the topic in the ntfy app.' : 'ntfy is off.');
  const kids = [head, h('label', { class: 'row' }, h('span', {}, 'Also send to the ntfy app',
    h('small', {}, 'For a phone where these notifications do not arrive, and for buttons on an iPhone. Sends the window\'s name and why, nothing more.')), box)];
  if (n.on) {
    // Quick replies: up to 3 words, comma separated, offered as buttons on a "your turn" notice.
    const replies = h('input', { type: 'text', class: 'replies', style: 'flex:1;min-width:0;font-size:16px', value: n.replies.join(', '), 'aria-label': 'Quick replies' });
    const saveReplies = () => {
      const list = replies.value.split(',').map((t) => t.trim()).filter(Boolean);
      set({ replies: list }, list.length ? `Quick replies: ${list.join(', ')}.` : 'No quick replies.');
    };
    kids.push(h('p', {}, 'Every notice comes as one notification, which opens the Home Screen app when tapped. Permission prompts, questions, and the wrap-up close also wait in the ntfy app, quietly, with buttons to press there. While no device has notifications on, ntfy itself notifies.'),
      h('label', { class: 'row' }, h('span', {}, 'Quick replies',
        h('small', {}, 'Up to 3, comma separated, each up to 40 characters. Each is a button on "your turn" that types it into the window, when "your turn" comes to ntfy (only while no device has notifications on). Anyone with the topic name sees them.'))),
      h('div', { class: 'btns' }, replies, h('button', { onclick: saveReplies }, 'Save replies')));
    kids.push(h('p', {}, 'In the ntfy app, subscribe to this topic on ntfy.sh. Keep it private: anyone with the name can read the messages.'),
      h('p', { class: 'topic' }, h('a', { href: n.url, target: '_blank', rel: 'noopener' }, n.topic)),
      h('div', { class: 'btns' },
        h('button', { onclick: () => navigator.clipboard.writeText(n.topic).then(() => toast('Copied the topic.'), () => toast('Could not copy. Press and hold the topic instead.')) }, 'Copy the topic'),
        h('button', { onclick: () => api('/api/ntfy/test', { method: 'POST' }).then(() => toast('Sent to ntfy. It should arrive in a few seconds.'), () => toast('ntfy did not take the test.')) }, 'Send a test'),
        h('button', { onclick: () => set({ newTopic: true }, 'New topic made. Subscribe to it in the ntfy app; the old one hears nothing more.') }, 'New topic')));
  }
  return kids;
}
async function enablePush() {
  try {
    if (await Notification.requestPermission() !== 'granted') return renderNotify();
    const { key } = await api('/api/push');
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
    await api('/api/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON() } });
    toast('Notifications are on.');
  } catch (e) { toast(`Could not turn on notifications (${e.message}).`); }
  renderNotify();
}
async function disablePush() {
  const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
  if (sub) { await api('/api/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }).catch(() => {}); await sub.unsubscribe().catch(() => {}); }
  toast('Notifications are off on this device.');
  renderNotify();
}
// More: Search every conversation and Usage totals (public/tools.js), and scheduled Claude jobs on each Mac
// (public/jobs.js), each in a sheet.
function showJobs() {
  const box = h('div', { class: 'jobs' });
  sheet('Scheduled Claude jobs', box);
  window.CorralJobs.show(box, { toast });
}
function showSearch() {
  const box = h('div', {});
  sheet('Search every conversation', 'tall', box);
  window.CorralTools.search(box, { toast, onResumed: (x) => { closeSheet(); openById(x.id); } });
}
function showTotals() {
  const box = h('div', {});
  sheet('Usage totals', box);
  window.CorralTools.totals(box, { cost: costOn });
}
function showCleanup() {
  const box = h('div', {});
  sheet('Clean up windows', box);
  window.CorralTools.cleanup(box, { toast, onChange: refresh });
}
// Close until a date (public/tools.js): from a window's menu, and the list of closed ones under More.
function untilSheet(w) {
  const box = h('div', {});
  sheet(`Close ${w.label} until…`, box);
  window.CorralTools.closeUntil(box, { label: w.label, space: Boolean(w.space), target: { window: w.id }, toast,
    onDone: () => { closeSheet(); refresh(); } });
}
function showClosed() {
  const box = h('div', {});
  sheet('Closed until a date', box);
  window.CorralTools.closedList(box, { toast, onOpened: refresh });
}
$('#toolsbtn').onclick = () => {
  const item = (label, fn) => h('button', { onclick: fn }, label);
  sheet('More', h('div', { class: 'menu' }, item('Search every conversation', showSearch), item('Usage totals by day', showTotals),
    item('Clean up windows', showCleanup), item('Closed until a date', showClosed), item('Scheduled Claude jobs', showJobs),
    // A link, not a button: the /spaces page (its pages, Artifacts, and files by space) has its own link back to /m.
    h('a', { href: '/spaces?from=m' }, 'Spaces: pages, Artifacts, and files')));
};
$('#bell').onclick = () => { $('#notify').hidden = false; $('#notifybody').replaceChildren(h('p', {}, 'Checking…')); renderNotify(); };
$('#notifyx').onclick = () => { $('#notify').hidden = true; };
$('#notify').onclick = (e) => { if (e.target.id === 'notify') $('#notify').hidden = true; };

// A tapped notification opens the page at /m?w=<window>; go straight to that window.
async function openById(id) {
  if (current?.info.id === id) return; // the message and the stored tap can both arrive
  // The list can be from before the page slept, and the window newer than it.
  let w = windows.find((x) => x.id === id);
  if (!w) { await refresh(); w = windows.find((x) => x.id === id); }
  if (w) openTerm(w); else toast('That window is no longer open.');
}

// ---- Quick replies: tap one to put it in the message box, then Send ----
// Kept on the Mac, so every phone and iPad shows the same list; this device keeps a copy to draw at once.
// Tapping fills the box rather than sending, so a slip of the finger sends nothing.
const QUICK_DEFAULT = ['Continue', 'Yes, go ahead', 'Run the tests', 'Commit and push', '/clear'];
let quick = load('corral.m.quick', QUICK_DEFAULT);
function setQuick(list) { quick = list; store('corral.m.quick', list); renderQuick(); }
// The Mac's list replaces this device's copy. A Mac with no list yet takes this device's list, if it was edited.
async function loadQuick() {
  let r;
  try { r = await api('/api/quick'); } catch { return; }
  if (r.replies) setQuick(r.replies);
  else if (load('corral.m.quick', null)) api('/api/quick', { method: 'POST', body: { replies: quick } }).catch(() => {});
}
function renderQuick() {
  $('#quick').replaceChildren(...quick.map((q) => h('button', {
    onpointerdown: (e) => e.preventDefault(),
    onclick: () => { msg.value = msg.value ? `${msg.value} ${q}` : q; grow(); },
  }, q)), h('button', { class: 'edit', onclick: editQuick }, 'Edit'));
}
function editQuick() {
  const ta = h('textarea', { rows: '7' });
  ta.value = quick.join('\n');
  sheet('Quick replies', h('p', {}, 'One per line. Tapping one puts it in the message box; Send sends it. Saved on the Mac for every device.'), ta,
    h('div', { class: 'btns' },
      h('button', { class: 'primary', onclick: async (e) => {
        const btn = e.currentTarget;
        const replies = ta.value.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 20);
        btn.disabled = true;
        try {
          setQuick((await api('/api/quick', { method: 'POST', body: { replies } })).replies);
          closeSheet();
        } catch {
          btn.disabled = false;
          toast('Could not save on the Mac. A reply can be at most 500 characters.');
        }
      } }, 'Save'),
      h('button', { onclick: () => { ta.value = QUICK_DEFAULT.join('\n'); } }, 'Reset')));
}
renderQuick();
loadQuick();

// ---- Swipe left or right in a terminal to go to the next or previous window in the list ----
let swipe = null;
$('#termview').addEventListener('touchstart', (e) => {
  // The key rows and the message box scroll or select sideways themselves.
  if (e.touches.length !== 1 || e.target.closest('#keys, #quick, #slash, #compose, #askbar')) { swipe = null; return; }
  swipe = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
}, { passive: true });
$('#termview').addEventListener('touchend', (e) => {
  if (!swipe || !current) return;
  const dx = e.changedTouches[0].clientX - swipe.x, dy = e.changedTouches[0].clientY - swipe.y;
  const quickEnough = Date.now() - swipe.t < 700;
  swipe = null;
  if (!quickEnough || Math.abs(dx) < 80 || Math.abs(dy) > 50) return;
  const order = listOrder();
  const i = order.findIndex((w) => w.id === current.info.id);
  if (i < 0 || order.length < 2) return;
  const next = order[(i + (dx < 0 ? 1 : -1) + order.length) % order.length];
  openTerm(next, true);
  toast(`${next.label} (${order.indexOf(next) + 1} of ${order.length})`);
}, { passive: true });

// ---- Start ----
setVh();
refresh().then(() => {
  const w = new URLSearchParams(location.search).get('w');
  if (!w) return lookForTap();
  history.replaceState(null, '', '/m');
  if (iphone && !standalone) return handOff(w);
  takeTap();
  openById(w);
});
checkRestore();
setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, 4000);
setInterval(() => { if (!$('#home').hidden) renderList(); }, 30000); // keeps "5m ago" current
