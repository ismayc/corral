// The phone's model and effort picker: the model and effort the status line script writes for each session
// (server.js modelOf), and /model and /effort sent to a window with settings.json put back after (setModel).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setup } = require('../helpers/claude');
const { listen } = require('../helpers/server');

const R = '─'.repeat(60);
const idleScreen = (draft = '') => ['⏺ Done.', R, `❯ ${draft}`, R, '  Opus 5.5'].join('\n');
const fast = { pause: 0, steps: 5 };

const settingsFile = (c) => path.join(c.home, '.claude', 'settings.json');
const readSettings = (c) => JSON.parse(fs.readFileSync(settingsFile(c), 'utf8'));
let tick = 1_800_000_000;
function writeSettings(c, d) {
  fs.mkdirSync(path.dirname(settingsFile(c)), { recursive: true });
  fs.writeFileSync(settingsFile(c), JSON.stringify(d));
  tick += 10; // whole seconds apart, so every write changes the file's time
  fs.utimesSync(settingsFile(c), tick, tick);
}

// A window whose Claude Code acts on /model and /effort as 2.1.340 does: it saves the pick in settings.json.
// With `confirm`, /model first draws "Switch model?" and saves only after 1. With `writes: false` it saves nothing.
function sim(c, s, { confirm = false, writes = true } = {}) {
  const t = c.tmux.sessions.get(`wt-${s.id}`);
  const sent = () => c.tmux.keys.filter((k) => k.target === `wt-${s.id}`).map((k) => k.keys.at(-1));
  let done = 0;
  Object.defineProperty(t, 'screen', { configurable: true, get() {
    const keys = sent();
    const commands = keys.filter((k) => k.startsWith('/'));
    if (done < commands.length) {
      const [name, arg] = commands[done].slice(1).split(' ');
      if (name === 'model' && confirm && !keys.includes('1')) return [' Switch model?', ' ❯ 1. Yes, switch', '   2. No, go back'].join('\n');
      if (writes) {
        const d = readSettings(c);
        if (name === 'model') d.model = arg;
        else d.modelSettings = { ...d.modelSettings, 'claude-x': { effortLevel: arg } };
        writeSettings(c, d);
      }
      done++;
    }
    return idleScreen();
  } });
  return sent;
}

function windowWith(c, fields = { status: 'idle' }) {
  const s = c.open('w');
  const sessionId = c.claude(s, fields);
  c.screen(s, idleScreen());
  return { s, sessionId };
}

test('modelOf reads the model and effort the status line wrote for a session', () => {
  const c = setup();
  const dir = path.join(c.home, '.claude', 'cache', 'statusline-usage', 'sessions');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify({ id: 'claude-opus-5-5', name: 'Opus 5.5', effort: 'high' }));
  fs.writeFileSync(path.join(dir, 'b.json'), JSON.stringify({ id: 'claude-haiku-5-5', name: 'Haiku 5.5', effort: null }));
  fs.writeFileSync(path.join(dir, 'c.json'), JSON.stringify({ effort: 'low' }));
  assert.deepEqual(c.srv.modelOf('a'), { name: 'Opus 5.5', effort: 'high' });
  assert.deepEqual(c.srv.modelOf('b'), { name: 'Haiku 5.5', effort: null });
  assert.equal(c.srv.modelOf('c'), null);
  assert.equal(c.srv.modelOf('none'), null);
});

test('the overview gives each Claude window its model and effort', () => {
  const c = setup();
  const { sessionId } = windowWith(c);
  const dir = path.join(c.home, '.claude', 'cache', 'statusline-usage', 'sessions');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${sessionId}.json`), JSON.stringify({ name: 'Sonnet 5.5', effort: 'low' }));
  assert.deepEqual(c.srv.overview()[0].claude.model, { name: 'Sonnet 5.5', effort: 'low' });
  assert.equal(c.srv.overview({ screens: false })[0].claude.model, null);
});

test('a pick sends /model and /effort, and puts the saved defaults back as they were', async () => {
  const c = setup();
  const { s } = windowWith(c);
  writeSettings(c, { model: 'opus', theme: 'dark' });
  const sent = sim(c, s);
  assert.deepEqual(await c.srv.setModel(s, { model: 'sonnet', effort: 'high' }, fast), { status: 200, ok: true });
  assert.deepEqual(sent(), ['/model sonnet', 'Enter', '/effort high', 'Enter']);
  assert.deepEqual(readSettings(c), { model: 'opus', theme: 'dark' });
  assert.match(fs.readFileSync(settingsFile(c), 'utf8'), /^{\n {2}"model": "opus",/);
});

test('saved effort settings that were there before come back too', async () => {
  const c = setup();
  const { s } = windowWith(c);
  const before = { model: 'opus', modelSettings: { 'claude-x': { effortLevel: 'medium' } } };
  writeSettings(c, before);
  sim(c, s);
  await c.srv.setModel(s, { effort: 'max' }, fast);
  assert.deepEqual(readSettings(c), before);
});

test('the "Switch model?" question is answered with 1, once', async () => {
  const c = setup();
  const { s } = windowWith(c);
  writeSettings(c, { model: 'opus' });
  const sent = sim(c, s, { confirm: true });
  await c.srv.setModel(s, { model: 'fable' }, fast);
  assert.deepEqual(sent(), ['/model fable', 'Enter', '1']);
  assert.deepEqual(readSettings(c), { model: 'opus' });
});

test('when Claude Code saves nothing, the file is left alone, and a missing file stays missing', async () => {
  const c = setup();
  const { s } = windowWith(c);
  writeSettings(c, { model: 'opus' });
  const at = fs.statSync(settingsFile(c)).mtimeMs;
  const sent = sim(c, s, { writes: false, confirm: true });
  await c.srv.setModel(s, { model: 'haiku' }, fast);
  assert.equal(fs.statSync(settingsFile(c)).mtimeMs, at);
  fs.rmSync(settingsFile(c));
  await c.srv.setModel(s, { effort: 'low' }, fast);
  assert.equal(fs.existsSync(settingsFile(c)), false);
  assert.deepEqual(sent().filter((k) => k.startsWith('/') || k === '1'), ['/model haiku', '1', '/effort low']);
});

test('a screen that cannot be read while waiting is no dialog', async () => {
  const c = setup();
  const { s } = windowWith(c);
  writeSettings(c, { model: 'opus' });
  const sent = sim(c, s, { writes: false });
  const real = c.srv.setModel(s, { model: 'opus' }, { pause: 5, steps: 3 });
  c.tmux.fail.add('capture-pane');
  assert.deepEqual(await real, { status: 200, ok: true });
  assert.deepEqual(sent(), ['/model opus', 'Enter']);
});

test('a pick is refused when it is unknown, empty, or the window cannot take it now', async () => {
  const c = setup();
  const { s } = windowWith(c);
  assert.deepEqual(await c.srv.setModel(s, { model: 'gpt' }), { status: 400, error: 'unknown model' });
  assert.deepEqual(await c.srv.setModel(s, { effort: 'huge' }), { status: 400, error: 'unknown effort' });
  assert.deepEqual(await c.srv.setModel(s, {}), { status: 400, error: 'nothing to change' });
  assert.deepEqual(await c.srv.setModel(s), { status: 400, error: 'nothing to change' });
  c.claude(s, { status: 'busy' });
  assert.deepEqual(await c.srv.setModel(s, { model: 'opus' }), { status: 409, error: 'wait until Claude is idle' });
  c.claude(s, { status: 'idle' });
  c.screen(s, idleScreen('half a message'));
  assert.deepEqual(await c.srv.setModel(s, { model: 'opus' }), { status: 409, error: 'something is typed in its input box' });
  const bare = c.open('shell');
  assert.deepEqual(await c.srv.setModel(bare, { model: 'opus' }), { status: 409, error: 'Claude Code is not running in this window' });
  assert.deepEqual(await c.srv.setModel({ id: 'x', tmux: false }, { model: 'opus' }), { status: 409, error: 'Claude Code is not running in this window' });
});

test('POST /api/sessions/<id>/model passes the pick on, and ignores values that are not text', async () => {
  const c = setup();
  const { s } = windowWith(c);
  const h = await listen(c.srv);
  try {
    let r = await h.request('POST', `/api/sessions/${s.id}/model`, { body: { model: 7, effort: ['x'] } });
    assert.deepEqual([r.status, r.json], [400, { error: 'nothing to change' }]);
    r = await h.request('POST', `/api/sessions/${s.id}/model`, { body: { model: 'gpt' } });
    assert.deepEqual([r.status, r.json], [400, { error: 'unknown model' }]);
    r = await h.request('POST', `/api/sessions/${s.id}/model`, { raw: 'not json' });
    assert.equal(r.status, 400);
  } finally { await h.close(); }
});
