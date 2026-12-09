// Questions answered through Corral's hook, as the Claude app answers them under Remote Control.
//
// Up to December 8, 2026 Corral read each question (Claude's AskUserQuestion dialog) off the window's screen and
// answered it with keys. Each redraw of the dialog in a new Claude Code broke that (seven times from October 31),
// and the question then showed in neither the phone's Chat nor the Mac page, so Chester answered in the Claude
// app. Checked that day on Claude Code 2.1.340 (a scratch session, a test hook):
//   - A PermissionRequest hook gets the whole dialog as data, and it can answer it by printing
//     {"hookSpecificOutput": {"hookEventName": "PermissionRequest", "decision": {"behavior": "allow",
//      "updatedInput": {"questions": [...], "answers": {"<question>": "<label>"}}}}}
//     (Claude Code's hooks reference, "Allow with updatedInput"). Words of your own go in as the answer, and
//     a question with several answers takes their labels joined with ", ".
//   - The dialog is drawn, and can be answered in the terminal or the Claude app, while the hook waits. The first
//     answer counts: an answer the hook prints after that is ignored. A hook that runs out of time leaves the
//     dialog open.
// So scripts/corral-hook.js --ask hands the event to the server (register) and asks every second whether the
// question has its answers (poll). The pages answer it one question at a time, as before, and the server keeps
// the answers so far: the phone's list redraws every few seconds and loses anything kept in the page. When the
// question closes another way (the terminal, the Claude app, Esc), Claude Code's session file stops saying
// "input needed", and the next poll tells the hook to stop.
const crypto = require('crypto');

const FREE = 'Type something else';
// A question that has not shown as open this long after it reached the server is taken as closed (Claude Code
// writes "input needed" about when the hook starts).
const OPEN_WAIT = 30000;
// How long the session file may say something else, after the question showed open, before it counts as closed:
// the file is written as the dialog opens and closes, and Corral reads it between.
const CLOSE_GRACE = 3000;
const KEEP = 10 * 60000; // a closed or answered question is forgotten after this
const MAX_ASKS = 200;

const hash = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);

// The dialog's questions as the hook got them, kept only when each is well formed.
function cleanQuestions(input) {
  const qs = Array.isArray(input?.questions) ? input.questions : [];
  const ok = qs.length > 0 && qs.every((q) => q && typeof q.question === 'string' && q.question.trim()
    && Array.isArray(q.options) && q.options.length > 0 && q.options.every((o) => o && typeof o.label === 'string'));
  return ok ? qs : null;
}

// statusOf(sessionId) answers Claude Code's status for a conversation ({ status, waitingFor }) or null.
function createAskStore({ statusOf, now = Date.now } = {}) {
  const asks = new Map(); // id -> ask

  function forget() {
    const t = now();
    for (const [id, a] of asks) if ((a.closed || a.done) && t - a.endedAt > KEEP) asks.delete(id);
    while (asks.size > MAX_ASKS) asks.delete(asks.keys().next().value);
  }

  function end(a, how) {
    if (a.closed || a.done) return;
    if (how === 'closed') a.closed = true;
    a.endedAt = now();
  }

  // A PermissionRequest event of the AskUserQuestion tool. Answers its id, or null when it is not one.
  function register(ev) {
    if (ev?.tool_name !== 'AskUserQuestion' || typeof ev.session_id !== 'string' || !ev.session_id) return null;
    const questions = cleanQuestions(ev.tool_input);
    if (!questions) return null;
    // A newer question in the same conversation means the older one is over.
    for (const a of asks.values()) if (a.sessionId === ev.session_id) end(a, 'closed');
    const id = crypto.randomBytes(8).toString('hex');
    asks.set(id, { id, sessionId: ev.session_id, input: ev.tool_input, questions, at: now(), openAt: 0, idx: 0,
      answers: {}, ticks: new Set(), done: null, closed: false, endedAt: 0 });
    forget();
    return id;
  }

  // Whether the question is still open in Claude Code, from its session file; marks it closed when not.
  function check(a) {
    if (a.closed || a.done) return;
    const st = statusOf(a.sessionId);
    const t = now();
    if (st?.status === 'waiting' && st.waitingFor === 'input needed') { a.openAt = t; return; }
    if (a.openAt ? t - a.openAt > CLOSE_GRACE : t - a.at > OPEN_WAIT) end(a, 'closed');
  }

  // What the hook gets when it asks: the answers to print, closed (stop and print nothing), or wait. Null for an
  // id the server does not know (it restarted), so the hook registers again.
  function poll(id) {
    const a = asks.get(id);
    if (!a) return null;
    check(a);
    if (a.done) return { answers: a.done, input: { ...a.input, answers: a.done } };
    if (a.closed) return { closed: true };
    return { wait: true };
  }

  // The open question of a conversation, for the pages: the newest one not answered or closed.
  function pending(sessionId) {
    let found = null;
    for (const a of asks.values()) if (a.sessionId === sessionId && !a.closed && !a.done) found = a;
    if (found) check(found);
    return found && !found.closed ? found : null;
  }

  // The step the pages show, in the shape of server.js questionPrompt: one question at a time with its answers
  // numbered from 1 and "Type something else" last, then, for a dialog of several questions, a review step.
  function view(a) {
    const total = a.questions.length;
    if (a.idx >= total) {
      const text = a.questions.map((q) => `${q.header || q.question}: ${a.answers[q.question]}`).join('\n');
      return { text, review: true, multi: false, hook: true, step: [total, total],
        options: [{ n: '1', label: 'Submit answers', detail: '' }, { n: '2', label: 'Cancel', detail: '' }],
        key: hash(`${a.id}:review`) };
    }
    const q = a.questions[a.idx];
    const multi = Boolean(q.multiSelect);
    const options = q.options.map((o, i) => ({
      n: String(i + 1), label: String(o.label).slice(0, 160), detail: String(o.description ?? '').slice(0, 400),
      ...(typeof o.preview === 'string' && o.preview.trim() ? { preview: o.preview.slice(0, 2000) } : {}),
      ...(multi ? { checked: a.ticks.has(i) } : {}),
    }));
    options.push({ n: String(q.options.length + 1), label: FREE, detail: '', free: true });
    return { text: q.question, ...(typeof q.header === 'string' && q.header ? { header: q.header } : {}),
      review: false, multi, hook: true, step: [a.idx + 1, total], options, key: hash(`${a.id}:${a.idx}`) };
  }

  // Records one answer to the step the key names. choice: an answer's number, "next" (a question with several
  // answers), or "deny". Answers { status, error } or { status: 200, ok, submitted, cancel }: cancel asks the
  // server to press Esc in the window, which closes the dialog in Claude Code too.
  function answer(a, choice, key, text) {
    const v = view(a);
    if (key !== v.key) return { status: 409, error: 'Claude is asking something else now. Look again before answering.' };
    const typed = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
    if (choice === 'deny' || (v.review && choice === '2')) { end(a, 'closed'); return { status: 200, ok: true, cancel: true }; }
    if (v.review) {
      if (choice !== '1') return { status: 400, error: 'that is not one of the answers' };
      return submit(a);
    }
    const q = a.questions[a.idx];
    const o = v.options.find((x) => x.n === choice);
    if (choice === 'next' && v.multi) {
      const labels = [...a.ticks].sort((x, y) => x - y).map((i) => q.options[i].label);
      if (!labels.length) return { status: 400, error: 'tick at least one answer' };
      return record(a, labels.join(', '));
    }
    if (!o) return { status: 400, error: 'that is not one of the answers' };
    if (o.free) {
      if (!typed) return { status: 400, error: 'type your answer first' };
      const ticked = v.multi ? [...a.ticks].sort((x, y) => x - y).map((i) => q.options[i].label) : [];
      return record(a, [...ticked, typed].join(', '));
    }
    if (v.multi) {
      const i = Number(choice) - 1;
      if (a.ticks.has(i)) a.ticks.delete(i); else a.ticks.add(i);
      return { status: 200, ok: true };
    }
    return record(a, o.label);
  }

  function record(a, value) {
    a.answers[a.questions[a.idx].question] = value;
    a.idx += 1;
    a.ticks = new Set();
    // One question goes at once, as in the terminal; several get a review step first.
    if (a.idx >= a.questions.length && a.questions.length === 1) return submit(a);
    return { status: 200, ok: true };
  }

  function submit(a) {
    a.done = { ...a.answers };
    end(a, 'done');
    return { status: 200, ok: true, submitted: true };
  }

  return { register, poll, pending, view, answer, size: () => asks.size };
}

// The hook's side (scripts/corral-hook.js --ask): hand the event to the server, then ask every `every` ms until
// it has the answers or says the question closed. A server that cannot be reached is asked again, and an id it
// has forgotten (a restart) is registered again. Stops when `alive()` says Claude Code is gone. Answers the text
// to print, or '' to print nothing.
async function waitForAnswer(ev, { call, sleep, alive = () => true, every = 1000 }) {
  let id = null;
  for (;;) {
    if (!alive()) return '';
    try {
      if (!id) {
        const r = await call('POST', '/api/hook/ask', ev);
        if (r.status !== 200 || !r.body?.id) return ''; // not a question the server takes: stop
        id = r.body.id;
      }
      const r = await call('GET', `/api/hook/ask/${id}`);
      if (r.status === 404) id = null;
      else if (r.body?.closed) return '';
      else if (r.body?.input) {
        return JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow', updatedInput: r.body.input } } });
      }
    } catch {}
    await sleep(every);
  }
}

module.exports = { FREE, OPEN_WAIT, CLOSE_GRACE, KEEP, MAX_ASKS, cleanQuestions, createAskStore, waitForAnswer };
