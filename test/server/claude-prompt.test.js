const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, promptScreen, RULE } = require('../helpers/claude');
const { listen } = require('../helpers/server');

const lines = (text) => text.split('\n');

test('permissionPrompt reads the question and the numbered answers from a real-shaped screen', () => {
  const { srv } = setup();
  const p = srv.permissionPrompt('x', lines(promptScreen()));
  assert.equal(p.text, 'Bash command\n npm test\n Run the tests\nDo you want to proceed?');
  assert.deepEqual(p.options, [
    { n: '1', label: 'Yes' },
    { n: '2', label: "Yes, and don't ask again for npm test commands in /x" },
    { n: '3', label: 'No, and tell Claude what to do differently (esc)' },
  ]);
});

test('permissionPrompt reads the window screen itself when it is not given one', () => {
  const c = setup();
  const s = c.open('a');
  c.screen(s, promptScreen());
  assert.equal(c.srv.permissionPrompt(s.id).options.length, 3);
  c.tmux.fail.add('capture-pane');
  assert.equal(c.srv.permissionPrompt(s.id), null);
});

test('permissionPrompt is null without an "Esc to cancel" line', () => {
  const { srv } = setup();
  assert.equal(srv.permissionPrompt('x', lines(promptScreen({ tail: false }))), null);
  assert.equal(srv.permissionPrompt('x', []), null);
});

test('permissionPrompt is null when no answer 1 sits within 40 lines above the footer', () => {
  const { srv } = setup();
  const noOne = ['Do you want to proceed?', '  2. Maybe', 'Esc to cancel'];
  assert.equal(srv.permissionPrompt('x', noOne), null);
  const far = [' ❯ 1. Yes', ...Array(40).fill('filler'), 'Esc to cancel'];
  assert.equal(srv.permissionPrompt('x', far), null);
  const near = [' ❯ 1. Yes', ...Array(38).fill('filler'), 'Esc to cancel'];
  assert.equal(srv.permissionPrompt('x', near).options.length, 1);
});

test('permissionPrompt joins a wrapped answer with a space', () => {
  const { srv } = setup();
  const screen = promptScreen({ options: ['Yes', 'Yes, and do not ask again for npm run build commands in this folder', 'No'] }).split('\n');
  const at = screen.findIndex((l) => l.includes('2. Yes, and'));
  screen.splice(at + 1, 0, '      or any subfolder of it');
  const p = srv.permissionPrompt('x', screen);
  assert.equal(p.options[1].label, 'Yes, and do not ask again for npm run build commands in this folder or any subfolder of it');
  assert.equal(p.options.length, 3);
});

test('permissionPrompt glues a long path that the terminal broke mid-word', () => {
  const { srv } = setup();
  const path1 = '/Users/chesterismay/repos/corral/public/';
  const screen = promptScreen({ options: ['Yes', `Allow edits in ${path1}`, 'No'] }).split('\n');
  const at = screen.findIndex((l) => l.includes('2. Allow'));
  screen.splice(at + 1, 0, 'index.html this session');
  const p = srv.permissionPrompt('x', screen);
  assert.equal(p.options[1].label, `Allow edits in ${path1}index.html this session`);
});

test('rejoin adds a space unless the line ended in a 30-character unbroken run', () => {
  const { srv } = setup();
  assert.equal(srv.rejoin('Yes, allow', 'this'), 'Yes, allow this');
  assert.equal(srv.rejoin('a'.repeat(29), 'b'), `${'a'.repeat(29)} b`);
  assert.equal(srv.rejoin('a'.repeat(30), 'b'), `${'a'.repeat(30)}b`);
});

test('permissionPrompt treats an out-of-order number as part of the answer above it', () => {
  const { srv } = setup();
  const p = srv.permissionPrompt('x', ['Ask?', ' ❯ 1. Yes', '  3. surprise', '  2. No', 'Esc to cancel']);
  assert.deepEqual(p.options, [{ n: '1', label: 'Yes 3. surprise' }, { n: '2', label: 'No' }]);
});

test('permissionPrompt skips blank lines between answers', () => {
  const { srv } = setup();
  const p = srv.permissionPrompt('x', ['Ask?', ' ❯ 1. Yes', '', '  2. No', '', 'Esc to cancel']);
  assert.deepEqual(p.options, [{ n: '1', label: 'Yes' }, { n: '2', label: 'No' }]);
});

test('permissionPrompt takes the last "Esc to cancel" and the last run of answers', () => {
  const { srv } = setup();
  const old = ['old?', ' ❯ 1. Old yes', '  2. Old no', 'Esc to cancel', ''];
  const p = srv.permissionPrompt('x', [...old, RULE, 'new?', ' ❯ 1. New yes', '  2. New no', 'Esc to cancel']);
  assert.equal(p.text, 'new?');
  assert.deepEqual(p.options.map((o) => o.label), ['New yes', 'New no']);
});

test('permissionPrompt reads up to the screen top when there is no rule above the prompt', () => {
  const { srv } = setup();
  const p = srv.permissionPrompt('x', ['', 'Edit file', '  src/a.js', 'Make this edit?', ' ❯ 1. Yes', 'Esc to cancel']);
  assert.equal(p.text, 'Edit file\n src/a.js\nMake this edit?');
});

test('permissionPrompt drops rules, dashed rules, and tips, and removes box borders', () => {
  const { srv } = setup();
  const dash = '╌'.repeat(30);
  const p = srv.permissionPrompt('x', [
    RULE, '│ Write file', dash, '│   a.txt', ' Tip: use shift+tab', dash, 'Create it?', ' ❯ 1. Yes', 'Esc to cancel',
  ]);
  assert.equal(p.text, 'Write file\n a.txt\nCreate it?');
});

test('permissionPrompt keeps only the last 30 lines of a long prompt', () => {
  const { srv } = setup();
  const body = Array.from({ length: 50 }, (_, i) => `row ${i}`);
  const p = srv.permissionPrompt('x', [...body, 'Go on?', ' ❯ 1. Yes', 'Esc to cancel']);
  const text = p.text.split('\n');
  assert.equal(text.length, 30);
  assert.equal(text[0], 'row 21');
  assert.equal(text[29], 'Go on?');
});

test('permissionPrompt shortens an answer longer than 160 characters', () => {
  const { srv } = setup();
  const p = srv.permissionPrompt('x', ['Ask?', ` ❯ 1. ${'word '.repeat(60)}`, 'Esc to cancel']);
  assert.equal(p.options[0].label.length, 160);
});

function asking(extra = {}) {
  const c = setup();
  const s = c.open('asker');
  const id = c.claude(s, { status: 'waiting', waitingFor: 'permission prompt', statusUpdatedAt: 900, ...extra });
  c.screen(s, promptScreen());
  const key = c.srv.promptKey({ sessionId: id, since: 900 });
  return { c, s, key };
}

test('answerPrompt types the chosen number into the window', () => {
  const { c, s, key } = asking();
  assert.deepEqual(c.srv.answerPrompt(s, '2', key), { status: 200, ok: true });
  assert.deepEqual(c.tmux.keys, [{ target: `wt-${s.id}`, keys: ['-l', '2'] }]);
});

test('answerPrompt deny presses Escape', () => {
  const { c, s, key } = asking();
  assert.deepEqual(c.srv.answerPrompt(s, 'deny', key), { status: 200, ok: true });
  assert.deepEqual(c.tmux.keys, [{ target: `wt-${s.id}`, keys: ['Escape'] }]);
});

test('answerPrompt refuses a number the prompt does not offer', () => {
  const { c, s, key } = asking();
  assert.deepEqual(c.srv.answerPrompt(s, '4', key), { status: 400, error: 'that is not one of the answers' });
  assert.deepEqual(c.srv.answerPrompt(s, 'yes', key), { status: 400, error: 'that is not one of the answers' });
  assert.deepEqual(c.tmux.keys, []);
});

test('answerPrompt refuses a stale or missing key', () => {
  const { c, s } = asking();
  const stale = { status: 409, error: 'Claude is asking something else now. Look again before answering.' };
  assert.deepEqual(c.srv.answerPrompt(s, '1', 'deadbeefdeadbeef'), stale);
  assert.deepEqual(c.srv.answerPrompt(s, '1', null), stale);
  assert.deepEqual(c.tmux.keys, []);
});

test('answerPrompt refuses when no prompt is open', () => {
  const c = setup();
  const s = c.open('a');
  const none = { status: 409, error: 'no permission prompt is open in this window' };
  assert.deepEqual(c.srv.answerPrompt(s, '1', 'k'), none);
  c.claude(s, { status: 'waiting', waitingFor: 'input' });
  assert.deepEqual(c.srv.answerPrompt(s, '1', 'k'), none);
  assert.deepEqual(c.tmux.keys, []);
});

test('answerPrompt refuses when the screen no longer shows the prompt', () => {
  const { c, s, key } = asking();
  c.screen(s, 'Claude is working...');
  assert.deepEqual(c.srv.answerPrompt(s, '1', key), { status: 409, error: 'could not read the prompt on the screen' });
  assert.deepEqual(c.tmux.keys, []);
});

test('windowHistory returns the scrollback with trailing blank lines collapsed to one newline', () => {
  const c = setup();
  const s = c.open('a');
  c.tmux.sessions.get(`wt-${s.id}`).history = 'first\nsecond\n\n\n\n';
  assert.equal(c.srv.windowHistory(s.id), 'first\nsecond\n');
  const call = c.tmux.calls.find((a) => a[0] === 'capture-pane' && a.includes('-S'));
  assert.deepEqual(call, ['capture-pane', '-p', '-J', '-S', '-3000', '-t', `wt-${s.id}`]);
});

test('windowHistory throws when tmux cannot read the window', () => {
  const c = setup();
  assert.throws(() => c.srv.windowHistory('missing'), /can't find session/);
});

// A plan from plan mode, laid out as Claude Code 2.1.302 draws it (captured October 17, 2026).
const planScreen = (file = '~/.claude/plans/steady-hamming.md') => require('fs')
  .readFileSync(require('path').join(__dirname, '..', 'fixtures', 'plan-prompt.txt'), 'utf8')
  .replace('~/.claude/plans/steady-hamming.md', file).split('\n');

test('permissionPrompt reads a plan prompt by its footer, without its hint line or answer 3, and with the plan file', () => {
  const c = setup();
  const plans = require('path').join(c.home, '.claude', 'plans');
  require('fs').mkdirSync(plans, { recursive: true });
  require('fs').writeFileSync(require('path').join(plans, 'steady-hamming.md'), '# Plan: create farewell.txt\n');
  const p = c.srv.permissionPrompt('x', planScreen());
  assert.equal(p.text, 'Claude has written up a plan and is ready to execute. Would you like to proceed?');
  assert.deepEqual(p.options, [{ n: '1', label: 'Yes, and use auto mode' }, { n: '2', label: 'Yes, manually approve edits' }]);
  assert.equal(p.plan, '# Plan: create farewell.txt\n');
});

test('a plan prompt whose file is missing or outside ~/.claude/plans has an empty plan', () => {
  const { srv } = setup();
  assert.equal(srv.permissionPrompt('x', planScreen()).plan, '');
  const away = srv.permissionPrompt('x', planScreen('/tmp/elsewhere/plan.md'));
  assert.equal(away.plan, '');
  assert.equal(away.options.length, 2);
  assert.equal(srv.readPlan(undefined), '');
});

// attendance-study on November 30, 2026 (Claude Code 2.1.332), in a 35x17 window: the footer's file was below
// the screen, and the hint under answer 3 wrapped, so answer 3 read "Tell Claude what to change with this
// feedback", stayed in the answers, and Chat had no plan to show.
const narrowPlan = () => require('fs').readFileSync(require('path').join(__dirname, '..', 'fixtures', 'plan-narrow.txt'), 'utf8').trimEnd().split('\n');
const SID = '6b94c8f9-ef52-401b-9055-e166543a3d1a';

test('a plan prompt cut at its footer finds the plan by the session id, and leaves out answer 3 and its wrapped hint', () => {
  const c = setup();
  const plans = require('path').join(c.home, '.claude', 'plans');
  require('fs').mkdirSync(plans, { recursive: true });
  require('fs').writeFileSync(require('path').join(plans, `majestic-seeking-duckling-of-${SID}.md`), '# Plan: three parts\n');
  require('fs').writeFileSync(require('path').join(plans, 'other-plan-of-ffffffff.md'), '# Not this one\n');
  const p = c.srv.permissionPrompt('x', narrowPlan(), { sessionId: SID });
  assert.equal(p.text, 'Claude has written up a plan\nand is ready to execute.\nWould you like to proceed?');
  assert.deepEqual(p.options, [{ n: '1', label: 'Yes, and use auto mode' }, { n: '2', label: 'Yes, manually approve edits' }]);
  assert.equal(p.plan, '# Plan: three parts\n');
  // Without the session, or with no plan for it, or no plans folder at all, the plan is empty.
  assert.equal(c.srv.permissionPrompt('x', narrowPlan()).plan, '');
  assert.equal(c.srv.permissionPrompt('x', narrowPlan(), { sessionId: 'nope' }).plan, '');
  assert.equal(setup().srv.permissionPrompt('x', narrowPlan(), { sessionId: SID }).plan, '');
});

test('a plan footer that wraps keeps its file, and a named rule under it is no part of the file', () => {
  const c = setup();
  const plans = require('path').join(c.home, '.claude', 'plans');
  require('fs').mkdirSync(plans, { recursive: true });
  require('fs').writeFileSync(require('path').join(plans, 'a-very-long-plan-name-of-the-session.md'), '# Wrapped\n');
  const wrapped = narrowPlan().concat(['~/.claude/plans/a-very-long-plan-n', 'ame-of-the-session.md']);
  assert.equal(c.srv.permissionPrompt('x', wrapped, { sessionId: SID }).plan, '# Wrapped\n');
  const ruled = planScreen('~/.claude/plans/steady-hamming.md').concat([`──── attendance-study ${'─'.repeat(40)}`]);
  require('fs').writeFileSync(require('path').join(plans, 'steady-hamming.md'), '# Steady\n');
  assert.equal(c.srv.permissionPrompt('x', ruled).plan, '# Steady\n');
});

test('GET /prompt reads a plan prompt with the window session, so a cut footer still gives the plan', async () => {
  const c = setup();
  const s = c.open('planner');
  const sessionId = c.claude(s, { status: 'waiting', waitingFor: 'permission prompt', statusUpdatedAt: 5, sessionId: SID });
  c.screen(s, narrowPlan().join('\n'));
  const plans = require('path').join(c.home, '.claude', 'plans');
  require('fs').mkdirSync(plans, { recursive: true });
  require('fs').writeFileSync(require('path').join(plans, `x-of-${sessionId}.md`), '# From the session\n');
  assert.equal(c.srv.overview().find((r) => r.id === s.id).prompt.plan, '# From the session\n');
  const h = await listen(c.srv);
  try {
    assert.equal((await h.request('GET', `/api/sessions/${s.id}/prompt`)).json.prompt.plan, '# From the session\n');
  } finally { await h.close(); }
});

test('permissionPrompt without a plan footer has no plan field and keeps every answer', () => {
  const { srv } = setup();
  const p = srv.permissionPrompt('x', ['Go?', ' ❯ 1. Yes', '  2. Tell Claude what to change', 'Esc to cancel']);
  assert.equal('plan' in p, false);
  assert.equal(p.options.length, 2);
});

// Real screens from Claude Code 2.1.332 (November 30, 2026, captured in a scratch folder): in a short window
// the answers scroll, with an arrow on the first or last one shown and "↑ N more lines" under them.
const promptFixture = (name) => require('fs').readFileSync(require('path').join(__dirname, '..', 'fixtures', `prompt-${name}.txt`), 'utf8').trimEnd().split('\n');

test('permissionPrompt reads scrolled answers by their arrows, marks them cut, and drops the more-lines marker', () => {
  const { srv } = setup();
  const ten = srv.permissionPrompt('x', promptFixture('perm-35x10'));
  assert.deepEqual(ten.options.map((o) => o.label), ['Yes', 'Yes, allow reading from /usr/share/dict from this project']);
  assert.equal(ten.cut, true);
  const eleven = srv.permissionPrompt('x', promptFixture('perm-35x11'));
  assert.deepEqual(eleven.options.map((o) => o.n), ['1', '2', '3']);
  assert.equal(eleven.options[2].label, 'Yes, and switch to auto mode · auto mode handles these prompts for you');
  // Scrolled down to answer 4, answer 1 is off the screen: nothing is offered rather than the wrong numbers.
  assert.equal(srv.permissionPrompt('x', promptFixture('permdown-35x11')), null);
  // Every answer on the screen, with the marker under them: whole, and No keeps its own label.
  const whole = srv.permissionPrompt('x', promptFixture('perm-35x17'));
  assert.deepEqual(whole.options.map((o) => o.label).at(-1), 'No');
  assert.equal('cut' in whole, false);
});

test('a sandbox network request, which has no footer, reads as a prompt only for that wait', () => {
  const { srv } = setup();
  const screen = promptFixture('sandbox');
  assert.equal(srv.permissionPrompt('x', screen), null);
  assert.equal(srv.permissionPrompt('x', screen, { waitingFor: 'permission prompt' }), null);
  const p = srv.permissionPrompt('x', screen, { waitingFor: 'sandbox request' });
  assert.match(p.text, /^Network request outside of sandbox\nHost: example\.com\nDo you want to allow this connection\?$/);
  assert.deepEqual(p.options.map((o) => o.n), ['1', '2', '3']);
});

test('a sandbox request from 2.1.354 leaves its footer and its key hint out, wide or narrow', () => {
  const { srv } = setup();
  for (const name of ['sandbox-354', 'sandbox-354-39']) {
    const p = srv.permissionPrompt('x', promptFixture(name), { waitingFor: 'sandbox request' });
    assert.equal(p.text, 'Network request outside of sandbox\nHost: example.com\nDo you want to allow this connection?', name);
    assert.deepEqual(p.options.map((o) => o.label), ['Yes', "Yes, and don't ask again for example.com", 'No, and tell Claude what to do differently'], name);
  }
  assert.equal(srv.permissionPrompt('x', ['', ''], { waitingFor: 'sandbox request' }), null);
});

test('a sandbox request is offered and answered like a permission prompt', async () => {
  const c = setup();
  const s = c.open('sandboxed');
  c.claude(s, { status: 'waiting', waitingFor: 'sandbox request', statusUpdatedAt: 9 });
  c.screen(s, promptFixture('sandbox').join('\n'));
  const row = c.srv.overview().find((r) => r.id === s.id);
  assert.deepEqual(row.prompt.options.map((o) => o.n), ['1', '2', '3']);
  assert.equal(row.askKey, row.prompt.key);
  assert.deepEqual(c.srv.answerPrompt(s, '1', row.prompt.key), { status: 200, ok: true });
  assert.deepEqual(c.tmux.keys.at(-1).keys, ['-l', '1']);
});

test('a permission prompt with cut answers holds the window taller until it closes; a whole one is left alone', () => {
  const c = setup();
  const s = c.open('short');
  c.claude(s, { status: 'waiting', waitingFor: 'permission prompt', statusUpdatedAt: 3 });
  const w = c.tmux.sessions.get(`wt-${s.id}`);
  Object.assign(w, { width: 35, height: 11, clients: [[35, 11, s.pty.pid]] });
  s.clients.add({ readyState: 1, send() {} });
  w.screen = promptFixture('perm-35x17').join('\n');
  c.srv.overview();
  assert.equal(c.tmux.calls.some((a) => a[0] === 'resize-window'), false);
  w.screen = promptFixture('perm-35x11').join('\n');
  c.srv.overview();
  c.srv.overview();
  assert.deepEqual([w.width, w.height], [100, 50]);
  // Redrawn whole at the new size: the hold stays until the prompt closes.
  w.screen = promptFixture('perm-35x17').join('\n');
  c.srv.overview();
  assert.deepEqual([w.width, w.height, w.options['window-size']], [100, 50, 'manual']);
  c.claude(s, { status: 'busy', statusUpdatedAt: 4 });
  c.srv.overview();
  assert.equal('window-size' in w.options, false);
});

// Captured from Claude Code 2.1.339 on December 7, 2026: the footer starts "Tab to amend", which hid every
// permission prompt from the phone until the fix.
test('permissionPrompt reads the footer of Claude Code 2.1.339, wide and in 39 columns', () => {
  const { srv } = setup();
  for (const name of ['339-perm', '339-perm-39']) {
    const p = srv.permissionPrompt('x', promptFixture(name));
    assert.deepEqual(p.options.map((o) => o.n), ['1', '2', '3', '4']);
    assert.equal(p.options[3].label, 'No');
    assert.match(p.text, /^Bash command\n[\s\S]*\nDo you want to proceed\?$/);
  }
});
