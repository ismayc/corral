const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { mock } = require('node:test');
const { setup, promptScreen, makeSub, decryptPush } = require('../helpers/claude');
const { listen } = require('../helpers/server');

// Runs fn with a server listening on a free port; closes it afterwards.
async function withServer(opts, fn) {
  const c = setup(opts);
  const h = await listen(c.srv);
  try { await fn(c, h.request); } finally { await h.close(); }
}
const pushFile = (c) => path.join(c.home, '.local/share/corral/push.json');
const png = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64');

test('GET /api/overview lists the windows with their Claude status, under this Mac\'s name', () => withServer({}, async (c, req) => {
  const s = c.open('proj');
  c.claude(s, { status: 'busy' });
  const r = await req('GET', '/api/overview');
  assert.equal(r.status, 200);
  assert.equal(r.json.machine, os.hostname().replace(/\.local$/, ''));
  assert.equal(r.json.sessions.length, 1);
  assert.equal(r.json.sessions[0].id, s.id);
  assert.equal(r.json.sessions[0].claude.status, 'busy');
}));

test('GET /api/overview names the Mac as Tailscale does when it knows', () => withServer({}, async (c, req) => {
  c.srv.state.tailnet = { host: 'studio.tail1.ts.net:8443', origin: 'https://studio.tail1.ts.net:8443', url: 'https://studio.tail1.ts.net:8443/', logins: new Set(['me@example.com']), machine: 'Studio', served: true };
  assert.equal((await req('GET', '/api/overview')).json.machine, 'Studio');
}));

test('GET /api/remote offers the tailnet link only when tailscale serve forwards here', () => withServer({}, async (c, req) => {
  assert.deepEqual((await req('GET', '/api/remote')).json, { url: null, machine: null, remote: false });
  const tailnet = { host: 'studio.tail1.ts.net:8443', origin: 'https://studio.tail1.ts.net:8443', url: 'https://studio.tail1.ts.net:8443/', logins: new Set(['me@example.com']), machine: 'Studio', served: false };
  c.srv.state.tailnet = tailnet;
  assert.deepEqual((await req('GET', '/api/remote')).json, { url: null, machine: 'Studio', remote: false });
  tailnet.served = true;
  assert.deepEqual((await req('GET', '/api/remote')).json, { url: 'https://studio.tail1.ts.net:8443/', machine: 'Studio', remote: false });
  const viaTailnet = await req('GET', '/api/remote', { headers: { host: tailnet.host, 'tailscale-user-login': 'me@example.com' } });
  assert.deepEqual(viaTailnet.json, { url: 'https://studio.tail1.ts.net:8443/', machine: 'Studio', remote: true });
}));

test('GET /api/sessions/:id/history returns the scrollback as plain text', () => withServer({}, async (c, req) => {
  const s = c.open('a');
  c.tmux.sessions.get(`wt-${s.id}`).history = 'line one\nline two\n\n\n';
  const r = await req('GET', `/api/sessions/${s.id}/history`);
  assert.equal(r.status, 200);
  assert.match(r.headers['content-type'], /^text\/plain/);
  assert.equal(r.text, 'line one\nline two\n');
}));

test('GET /api/sessions/:id/history is 404 for an unknown, plain, or exited window', async () => {
  await withServer({}, async (c, req) => {
    const gone = c.open('gone');
    gone.exited = true;
    for (const id of ['nope', gone.id]) assert.deepEqual((await req('GET', `/api/sessions/${id}/history`)).json, { error: 'no such window' });
  });
  await withServer({ tmux: false }, async (c, req) => {
    const plain = c.open('plain');
    assert.equal((await req('GET', `/api/sessions/${plain.id}/history`)).status, 404);
  });
});

test('GET /api/sessions/:id/history is 500 when tmux cannot read the window', () => withServer({}, async (c, req) => {
  const s = c.open('a');
  c.tmux.fail.add('capture-pane');
  assert.deepEqual((await req('GET', `/api/sessions/${s.id}/history`)).json, { error: 'could not read the window' });
}));

test('window actions are 404 for an unknown or exited window', () => withServer({}, async (c, req) => {
  const gone = c.open('gone');
  gone.exited = true;
  const cases = [['GET', 'prompt'], ['POST', 'answer'], ['POST', 'key'], ['POST', 'rename'], ['POST', 'mute'], ['GET', 'last'], ['GET', 'conversation'], ['GET', 'prompts'], ['GET', 'changes'], ['POST', 'upload']];
  for (const id of ['nope', gone.id]) {
    for (const [method, action] of cases) {
      const r = await req(method, `/api/sessions/${id}/${action}`, method === 'POST' ? { body: {} } : {});
      assert.deepEqual([r.status, r.json], [404, { error: 'no such window' }], `${method} ${action}`);
    }
  }
}));

test('a window action used with the wrong method falls through to not found', () => withServer({}, async (c, req) => {
  const s = c.open('a');
  for (const action of ['answer', 'key', 'rename', 'mute', 'upload']) {
    assert.equal((await req('GET', `/api/sessions/${s.id}/${action}`)).status, 404, `GET ${action}`);
  }
  for (const action of ['prompt', 'last', 'conversation', 'prompts', 'changes']) {
    assert.deepEqual((await req('POST', `/api/sessions/${s.id}/${action}`, { body: {} })).json, { error: 'not found' }, `POST ${action}`);
  }
}));

test('GET /api/sessions/:id/prompt returns the open permission prompt with its key', () => withServer({}, async (c, req) => {
  const s = c.open('a');
  assert.deepEqual((await req('GET', `/api/sessions/${s.id}/prompt`)).json, { prompt: null, question: null });
  const id = c.claude(s, { status: 'waiting', waitingFor: 'input' });
  c.screen(s, promptScreen());
  assert.deepEqual((await req('GET', `/api/sessions/${s.id}/prompt`)).json, { prompt: null, question: null });
  c.claude(s, { sessionId: id, status: 'waiting', waitingFor: 'permission prompt', statusUpdatedAt: 55 });
  const r = (await req('GET', `/api/sessions/${s.id}/prompt`)).json.prompt;
  assert.equal(r.key, c.srv.promptKey({ sessionId: id, since: 55 }));
  assert.deepEqual(r.options.map((o) => o.n), ['1', '2', '3']);
  c.screen(s, 'cleared');
  assert.deepEqual((await req('GET', `/api/sessions/${s.id}/prompt`)).json, { prompt: null, question: null });
}));

function asking(c) {
  const s = c.open('asker');
  const id = c.claude(s, { status: 'waiting', waitingFor: 'permission prompt', statusUpdatedAt: 31 });
  c.screen(s, promptScreen());
  return { s, key: c.srv.promptKey({ sessionId: id, since: 31 }) };
}

test('POST /api/sessions/:id/answer sends the chosen answer to the window', () => withServer({}, async (c, req) => {
  const { s, key } = asking(c);
  const r = await req('POST', `/api/sessions/${s.id}/answer`, { body: { choice: '2', key } });
  assert.deepEqual([r.status, r.json], [200, { ok: true }]);
  assert.deepEqual(c.tmux.keys, [{ target: `wt-${s.id}`, keys: ['-l', '2'] }]);
  const deny = await req('POST', `/api/sessions/${s.id}/answer`, { body: { choice: 'deny', key } });
  assert.equal(deny.status, 200);
  assert.deepEqual(c.tmux.keys[1].keys, ['Escape']);
}));

test('POST /api/sessions/:id/answer refuses a stale key, a bad choice, and bad input', () => withServer({}, async (c, req) => {
  const { s, key } = asking(c);
  const url = `/api/sessions/${s.id}/answer`;
  assert.equal((await req('POST', url, { body: { choice: '1', key: 'old' } })).status, 409);
  assert.equal((await req('POST', url, { body: { choice: '1' } })).status, 409);
  assert.equal((await req('POST', url, { body: { choice: '1', key: 5 } })).status, 409);
  assert.deepEqual((await req('POST', url, { body: { choice: '9', key } })).json, { error: 'that is not one of the answers' });
  assert.equal((await req('POST', url, { raw: 'not json' })).status, 400);
  assert.deepEqual((await req('POST', url, { body: { choice: 2, key } })).json, { error: 'bad json' });
  assert.deepEqual(c.tmux.keys, []);
}));

test('POST /api/sessions/:id/answer and /key are 409 for a window without tmux', () => withServer({ tmux: false }, async (c, req) => {
  const s = c.open('plain');
  for (const [action, body] of [['answer', { choice: '1' }], ['key', { key: 'stop' }]]) {
    const r = await req('POST', `/api/sessions/${s.id}/${action}`, { body });
    assert.deepEqual([r.status, r.json], [409, { error: 'this window has no tmux session' }]);
  }
}));

test('POST /api/sessions/:id/key sends Stop and Shift-Tab to a window that is working', () => withServer({}, async (c, req) => {
  const s = c.open('a');
  const url = `/api/sessions/${s.id}/key`;
  c.claude(s, { status: 'busy' });
  assert.deepEqual((await req('POST', url, { body: { key: 'stop' } })).json, { ok: true });
  assert.deepEqual((await req('POST', url, { body: { key: 'mode' } })).json, { ok: true });
  assert.deepEqual(c.tmux.keys.map((k) => k.keys), [['Escape'], ['BTab']]);
}));

test('POST /api/sessions/:id/key refuses unknown keys, bad bodies, and the wrong state', () => withServer({}, async (c, req) => {
  const s = c.open('a');
  const url = `/api/sessions/${s.id}/key`;
  c.claude(s, { status: 'idle' });
  assert.deepEqual((await req('POST', url, { body: { key: 'stop' } })).json, { error: 'Claude is not working in this window' });
  assert.equal((await req('POST', url, { body: { key: 'enter' } })).status, 400);
  assert.equal((await req('POST', url, { raw: 'not json' })).status, 400);
  assert.deepEqual(c.tmux.keys, []);
}));

test('POST /api/sessions/:id/rename renames the window', () => withServer({}, async (c, req) => {
  const s = c.open('old');
  const r = await req('POST', `/api/sessions/${s.id}/rename`, { body: { label: ' Fresh  name ' } });
  assert.deepEqual([r.status, r.json], [200, { ok: true, label: 'Fresh name' }]);
  assert.equal(s.label, 'Fresh name');
  assert.equal((await req('POST', `/api/sessions/${s.id}/rename`, { body: { label: '' } })).status, 400);
  assert.equal((await req('POST', `/api/sessions/${s.id}/rename`, { raw: 'not json' })).status, 400);
  assert.equal(s.label, 'Fresh name');
}));

test('POST /api/sessions/:id/mute turns pushes for a window off and on, and saves it', () => withServer({}, async (c, req) => {
  const s = c.open('a');
  const url = `/api/sessions/${s.id}/mute`;
  assert.deepEqual((await req('POST', url, { body: { muted: true } })).json, { muted: true });
  assert.deepEqual(JSON.parse(fs.readFileSync(pushFile(c), 'utf8')).muted, { [s.id]: true });
  assert.equal(c.srv.overview()[0].muted, true);
  assert.deepEqual((await req('POST', url, { body: { muted: false } })).json, { muted: false });
  assert.deepEqual(JSON.parse(fs.readFileSync(pushFile(c), 'utf8')).muted, {});
  assert.equal((await req('POST', url, { body: { muted: 'yes' } })).status, 400);
  assert.equal((await req('POST', url, { raw: 'not json' })).status, 400);
}));

test('GET /api/sessions/:id/last returns the last reply, or why there is none', () => withServer({}, async (c, req) => {
  const s = c.open('a');
  const url = `/api/sessions/${s.id}/last`;
  assert.deepEqual((await req('GET', url)).json, { error: 'Claude Code is not running in this window' });
  const id = c.claude(s, { status: 'idle' });
  const missing = await req('GET', url);
  assert.deepEqual([missing.status, missing.json], [404, { error: 'no transcript yet' }]);
  const file = c.transcript(id, [{ type: 'user', message: { content: 'hi' } }, { type: 'assistant', message: { content: [{ type: 'text', text: 'hello back' }] } }]);
  const r = await req('GET', url);
  assert.deepEqual([r.status, r.json], [200, { text: 'hello back', at: fs.statSync(file).mtimeMs }]);
}));

test('GET /api/sessions/:id/conversation returns the conversation, or why there is none', () => withServer({}, async (c, req) => {
  const s = c.open('a');
  const url = `/api/sessions/${s.id}/conversation`;
  assert.equal((await req('GET', url)).status, 409);
  const id = c.claude(s, { status: 'idle' });
  const empty = await req('GET', url); // no transcript before the first prompt
  assert.deepEqual([empty.status, empty.json.items], [200, []]);
  c.transcript(id, [{ type: 'user', timestamp: 't', message: { content: 'hi' } }]);
  const r = await req('GET', url);
  assert.deepEqual([r.status, r.json], [200, { items: [{ who: 'you', text: 'hi', at: 't' }], cut: false, claude: 'idle', statusLines: [], step: null, agents: [], suggestion: '' }]);
  // Claude Code's dim suggested next prompt in an empty input box goes along, for Chat to offer.
  const R = '─'.repeat(40);
  c.screen(s, ['⏺ Done.', R, '\x1b[39m❯\xa0\x1b[2mopen the page\x1b[0m', R, '  status'].join('\n'));
  assert.equal((await req('GET', url)).json.suggestion, 'open the page');
  c.screen(s, null); // a screen that cannot be read has no suggestion
  assert.equal((await req('GET', url)).json.suggestion, '');
}));

// An assistant line with a SendUserFile call, as Claude Code writes it.
const sendFile = (input, text) => ({
  type: 'assistant', timestamp: 'ts',
  message: { content: [...(text ? [{ type: 'text', text }] : []), { type: 'tool_use', id: 'tu', name: 'SendUserFile', input }] },
});

test('a SendUserFile call shows in the conversation as the files sent, with the caption', () => {
  const c = setup();
  const items = c.srv.conversationItems([
    JSON.stringify(sendFile({ files: ['/tmp/x/shot.png', '/tmp/x/notes.txt', 'relative.png', 7], caption: '  The new layout  ' }, 'Here it is.')),
    JSON.stringify(sendFile({ files: ['/tmp/y.JPG'] })),
    JSON.stringify(sendFile({ files: [] })), // nothing to show
    JSON.stringify(sendFile(undefined)),
    JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'SendUserFile' } }] } }),
  ]).filter((it) => it.who !== 'tools'); // a Bash call that names SendUserFile is a tool row, not a sent file
  assert.deepEqual(items, [
    { who: 'claude', text: 'Here it is.', at: 'ts' },
    {
      who: 'file', text: 'shot.png\nnotes.txt\nThe new layout', caption: 'The new layout', at: 'ts',
      files: [{ path: '/tmp/x/shot.png', name: 'shot.png', image: true }, { path: '/tmp/x/notes.txt', name: 'notes.txt', image: false }],
    },
    { who: 'file', text: 'y.JPG', caption: '', at: 'ts', files: [{ path: '/tmp/y.JPG', name: 'y.JPG', image: true }] },
  ]);
  // An export names a sent file as Claude sending it.
  assert.match(require('../../lib/history').markdown({ title: 't', id: 'i', dir: 'd' }, items), /## Claude sent\n\nshot\.png\nnotes\.txt\nThe new layout/);
});

test('GET /api/sessions/:id/sent-file sends only an image the conversation says Claude sent', () => withServer({}, async (c, req) => {
  const s = c.open('a');
  const shot = path.join(c.home, 'shot.png');
  const notes = path.join(c.home, 'notes.txt');
  const other = path.join(c.home, 'other.png');
  for (const f of [shot, other]) fs.writeFileSync(f, Buffer.from(png, 'base64'));
  fs.writeFileSync(notes, 'text');
  const url = (f) => `/api/sessions/${s.id}/sent-file?path=${encodeURIComponent(f)}`;
  // No Claude in the window: no conversation, so nothing was sent.
  assert.deepEqual((await req('GET', url(shot))).json, { error: 'Claude did not send this file in this window' });
  const id = c.claude(s, { status: 'idle' });
  c.transcript(id, [sendFile({ files: [shot, notes, path.join(c.home, 'gone.png')], caption: 'c' })]);
  delete s.sentFiles; // as after a restart: the first request reads the conversation itself
  const r = await req('GET', url(shot));
  assert.equal(r.status, 200);
  assert.equal(r.headers['content-type'], 'image/png');
  assert.match(r.headers['content-security-policy'], /sandbox/);
  assert.equal((await req('GET', url(other))).status, 404);
  assert.equal((await req('GET', `/api/sessions/${s.id}/sent-file`)).status, 404);
  assert.deepEqual([(await req('GET', url(notes))).status, (await req('GET', url(notes))).json], [415, { error: 'not an image Corral shows' }]);
  assert.equal((await req('GET', url(path.join(c.home, 'gone.png')))).status, 404);
  // A transcript that cannot be read leaves nothing to send.
  delete s.sentFiles;
  const file = c.transcript(id, []);
  fs.rmSync(file);
  fs.mkdirSync(file);
  assert.equal((await req('GET', url(shot))).status, 404);
}));

// A tool result line carrying an image, as Claude Code writes it after a Read of a picture.
const readImage = (toolId, { type = 'image/png', data = png, ts = 'ti', sidechain = false, extra = {} } = {}) => ({
  parentUuid: 'p', isSidechain: sidechain, type: 'user', timestamp: ts,
  message: { role: 'user', content: [{ tool_use_id: toolId, type: 'tool_result', content: [{ type: 'image', source: { type: 'base64', media_type: type, data } }] }] },
  ...extra,
});

test('each image Claude read shows in the conversation where it read it, between its messages', () => {
  const c = setup();
  const line = (o) => JSON.stringify(o);
  const say = (text) => line({ type: 'assistant', timestamp: 'ta', message: { content: [{ type: 'text', text }] } });
  const items = c.srv.conversationItems([
    line({ type: 'user', timestamp: 't0', message: { content: 'look' } }),
    say('First I take a screenshot.'),
    line(readImage('toolu_1')),
    say('It looks right.'),
    say('Now the second one.'),
    line(readImage('toolu_2', { ts: null })), // no time
    line(readImage('toolu_3', { sidechain: true })), // a subagent's read: not in the conversation
    '{"tool_use_id": "spaced", "type":"image"}', // not compact JSON: no id to load it by
  ]);
  assert.deepEqual(items, [
    { who: 'you', text: 'look', at: 't0' },
    { who: 'claude', text: 'First I take a screenshot.', at: 'ta' },
    { who: 'shot', text: '', id: 'toolu_1', at: 'ti' },
    { who: 'claude', text: 'It looks right.\n\nNow the second one.', at: 'ta' },
    { who: 'shot', text: '', id: 'toolu_2', at: undefined },
  ]);
});

test('GET /api/sessions/:id/sent-file?shot= sends an image Claude read, from the transcript, and keeps it', () => withServer({}, async (c, req) => {
  const s = c.open('a');
  const url = (id) => `/api/sessions/${s.id}/sent-file?shot=${id}`;
  assert.deepEqual((await req('GET', url('toolu_1'))).json, { error: 'no such image in this window\'s conversation' });
  const id = c.claude(s, { status: 'idle' });
  const gif = Buffer.from('GIF89a').toString('base64');
  const file = c.transcript(id, [
    readImage('toolu_1'),
    readImage('toolu_2', { type: 'image/gif', data: gif }),
    readImage('toolu_svg', { type: 'image/svg+xml' }), // script can hide in an SVG: never drawn
    readImage('toolu_side', { sidechain: true }), // a subagent's: not in the conversation, so never kept
    // A text result first, and the image in another tool's result.
    { type: 'user', message: { content: [{ tool_use_id: 'toolu_str', type: 'tool_result', content: 'words' }, readImage('toolu_y').message.content[0]] } },
    // An image by address, an image with no source, and a text part: nothing to draw.
    { type: 'user', message: { content: [null, { tool_use_id: 'toolu_url', type: 'tool_result', content: [{ type: 'image', source: { type: 'url', url: 'u' } }, { type: 'image' }, null, { type: 'text', text: 't' }] }] } },
  ]);
  fs.appendFileSync(file, '{"tool_use_id":"toolu_bad", "type":"image", not json\n{"tool_use_id": "spaced", "type":"image"}\n');
  delete s.sentFiles; // the first request reads the conversation itself
  const r = await req('GET', url('toolu_2'));
  assert.deepEqual([r.status, r.headers['content-type'], r.text], [200, 'image/gif', 'GIF89a']);
  assert.match(r.headers['content-security-policy'], /sandbox/);
  // That one read kept the conversation's other images too.
  assert.deepEqual([...c.srv.shotCache.keys()], ['toolu_1', 'toolu_2']);
  for (const bad of ['toolu_svg', 'toolu_str', 'toolu_url', 'toolu_bad', 'toolu_none']) {
    s.shotIds.add(bad); // as if the conversation listed it
    assert.equal((await req('GET', url(bad))).status, 404, bad);
  }
  // A kept image comes without reading the file again.
  fs.writeFileSync(file, '');
  assert.equal((await req('GET', url('toolu_1'))).status, 200);
}));

test('an image Claude read is not found once its window has no Claude or no transcript', () => {
  const c = setup();
  const s = c.open('a');
  s.shotIds = new Set(['toolu_1']);
  assert.equal(c.srv.shotImage(s, 'toolu_1'), null);
  c.claude(s, { status: 'idle' }); // Claude, but no transcript yet
  assert.equal(c.srv.shotImage(s, 'toolu_1'), null);
});

test('kept images stay under 64 MB in all, dropping the oldest, never the one just kept', () => {
  const c = setup();
  const big = (mb) => ({ type: 'image/png', data: { length: mb * 1024 * 1024 } });
  c.srv.keepShot('a', big(30));
  c.srv.keepShot('b', big(30));
  assert.deepEqual([...c.srv.shotCache.keys()], ['a', 'b']);
  c.srv.keepShot('c', big(30));
  assert.deepEqual([...c.srv.shotCache.keys()], ['b', 'c']);
  c.srv.keepShot('d', big(70)); // alone over the limit, and still kept
  assert.deepEqual([...c.srv.shotCache.keys()], ['d']);
});

test('GET /api/sessions/:id/prompts lists every prompt typed, or why there are none', () => withServer({}, async (c, req) => {
  const s = c.open('a');
  const url = `/api/sessions/${s.id}/prompts`;
  assert.equal((await req('GET', url)).status, 409);
  const id = c.claude(s, { status: 'idle' });
  assert.equal((await req('GET', url)).status, 404);
  c.transcript(id, [
    { type: 'user', timestamp: 't1', message: { content: 'hi' } },
    { type: 'user', timestamp: 't2', message: { content: '<command-message>wrap-up</command-message>\n<command-name>/wrap-up</command-name>' } },
    { type: 'user', isMeta: true, message: { content: [{ type: 'text', text: 'Base directory for this skill' }] } },
    { type: 'user', timestamp: 't3', message: { content: '<command-name>/model</command-name>\n<command-args>opus</command-args>' } },
    { type: 'user', timestamp: 't3', message: { content: '<local-command-stdout>Set model</local-command-stdout>' } },
  ]);
  const r = await req('GET', url);
  assert.deepEqual([r.status, r.json], [200, { prompts: [{ text: 'hi', at: 't1' }, { text: '/wrap-up', at: 't2' }], cut: false }]);
}));

test('the prompt list keeps the most recent 500', () => {
  const c = setup();
  const s = c.open('a');
  const id = c.claude(s, { status: 'idle' });
  c.transcript(id, Array.from({ length: 501 }, (_, i) => ({ type: 'user', timestamp: `t${i}`, message: { content: `p${i}` } })));
  const r = c.srv.promptList(s);
  assert.equal(r.prompts.length, 500);
  assert.deepEqual([r.prompts[0].text, r.cut], ['p1', true]);
});

test('last, conversation, and prompts answer 500 when the transcript cannot be read', () => withServer({}, async (c, req) => {
  const s = c.open('a');
  const id = c.claude(s, { status: 'idle' });
  fs.mkdirSync(path.join(c.home, '.claude/projects/p', `${id}.jsonl`), { recursive: true });
  for (const action of ['last', 'conversation', 'prompts']) {
    const r = await req('GET', `/api/sessions/${s.id}/${action}`);
    assert.deepEqual([r.status, r.json], [500, { error: 'could not read the transcript' }]);
  }
}));

test('GET /api/sessions/:id/changes reports the project\'s repository', () => withServer({
  exec: { git: (args) => ({ 'rev-parse': '/work/myrepo\n', branch: 'feature\n', status: ' M a.js\n', diff: 'DIFF' }[args[2]]) },
}, async (c, req) => {
  const s = c.open('a');
  const r = await req('GET', `/api/sessions/${s.id}/changes`);
  assert.deepEqual([r.status, r.json], [200, { repo: 'myrepo', root: '/work/myrepo', branch: 'feature', files: [{ code: ' M', path: 'a.js', add: null, del: null }], added: 0, deleted: 0, diff: 'DIFF', truncated: false }]);
}));

test('GET /api/sessions/:id/changes says when the folder is not in a repository', () => withServer({}, async (c, req) => {
  const plain = path.join(c.home, 'plain');
  fs.mkdirSync(plain);
  const s = c.open('a', plain);
  assert.deepEqual((await req('GET', `/api/sessions/${s.id}/changes`)).json, { repo: null, cwd: plain });
}));

test('POST /api/sessions/:id/upload saves a photo and returns its path', () => withServer({}, async (c, req) => {
  const s = c.open('a');
  const r = await req('POST', `/api/sessions/${s.id}/upload`, { body: { type: 'image/png', data: png } });
  assert.equal(r.status, 201);
  assert.equal(path.dirname(r.json.path), c.srv.constants.UPLOAD_DIR);
  assert.equal(fs.readFileSync(r.json.path).toString('base64'), png);
}));

test('POST /api/sessions/:id/upload refuses bad JSON, unsupported or empty photos', () => withServer({}, async (c, req) => {
  const s = c.open('a');
  const url = `/api/sessions/${s.id}/upload`;
  assert.deepEqual((await req('POST', url, { raw: 'not json' })).json, { error: 'bad json, or the file is too large' });
  assert.equal((await req('POST', url, { body: { type: 'text/plain', data: png } })).status, 400);
  assert.equal((await req('POST', url, { body: { type: 'image/png', data: '' } })).status, 413);
}));

test('POST /api/sessions/:id/upload answers 500 when the photo cannot be written', () => withServer({}, async (c, req) => {
  const s = c.open('a');
  fs.mkdirSync(c.srv.constants.DATA_DIR, { recursive: true });
  fs.writeFileSync(c.srv.constants.UPLOAD_DIR, 'a file where the folder should be');
  const r = await req('POST', `/api/sessions/${s.id}/upload`, { body: { type: 'image/png', data: png } });
  assert.equal(r.status, 500);
  assert.match(r.json.error, /^could not save: /);
}));

test('GET /api/push returns the public key, device count, and settings', () => withServer({}, async (c, req) => {
  const r = await req('GET', '/api/push');
  assert.deepEqual(r.json, { key: c.srv.state.push.publicKey, devices: 0, prefs: { turn: true, permission: true, question: true, asked: true, away: true, awake: true, context: true, limits: true, battery: true, jobs: true, wrapped: true, resume: true } });
}));

test('POST /api/push/subscribe stores a valid subscription once, with its user agent', () => withServer({}, async (c, req) => {
  const ua = makeSub('https://web.push.apple.com/one');
  const body = { subscription: ua.sub };
  const r = await req('POST', '/api/push/subscribe', { body, headers: { 'user-agent': 'iPhone Safari' } });
  assert.deepEqual([r.status, r.json], [200, { ok: true, devices: 1 }]);
  const again = await req('POST', '/api/push/subscribe', { body, headers: { 'user-agent': 'x'.repeat(300) } });
  assert.deepEqual(again.json, { ok: true, devices: 1 });
  const [sub] = c.srv.state.push.subs;
  assert.deepEqual(sub.keys, ua.sub.keys);
  assert.equal(sub.ua, 'x'.repeat(200));
  assert.equal(typeof sub.added, 'number');
  assert.equal((await req('GET', '/api/push')).json.devices, 1);
  assert.equal(JSON.parse(fs.readFileSync(pushFile(c), 'utf8')).subs.length, 1);
}));

test('POST /api/push/subscribe records an empty user agent when none is sent', () => withServer({}, async (c, req) => {
  await req('POST', '/api/push/subscribe', { body: { subscription: makeSub().sub } });
  assert.equal(c.srv.state.push.subs[0].ua, '');
}));

test('POST /api/push/subscribe keeps the 10 newest devices', () => withServer({}, async (c, req) => {
  for (let i = 0; i < 12; i++) await req('POST', '/api/push/subscribe', { body: { subscription: makeSub(`https://web.push.apple.com/d${i}`).sub } });
  const ends = c.srv.state.push.subs.map((s) => s.endpoint);
  assert.equal(ends.length, 10);
  assert.equal(ends[0], 'https://web.push.apple.com/d2');
  assert.equal(ends[9], 'https://web.push.apple.com/d11');
}));

test('POST /api/push/subscribe refuses anything that is not a known push service subscription', () => withServer({}, async (c, req) => {
  const expected = { error: 'not a push subscription from a known push service' };
  for (const body of [{}, { subscription: { endpoint: 'https://evil.example/x', keys: makeSub().sub.keys } }]) {
    const r = await req('POST', '/api/push/subscribe', { body });
    assert.deepEqual([r.status, r.json], [400, expected]);
  }
  assert.equal((await req('POST', '/api/push/subscribe', { raw: 'not json' })).status, 400);
  assert.equal(c.srv.state.push.subs.length, 0);
}));

test('POST /api/push/unsubscribe removes one device', () => withServer({}, async (c, req) => {
  const [a, b] = [makeSub('https://web.push.apple.com/a'), makeSub('https://web.push.apple.com/b')];
  c.srv.state.push.subs = [a.sub, b.sub];
  assert.deepEqual((await req('POST', '/api/push/unsubscribe', { body: { endpoint: 'https://web.push.apple.com/other' } })).json, { ok: true, devices: 2 });
  assert.deepEqual((await req('POST', '/api/push/unsubscribe', { body: { endpoint: a.sub.endpoint } })).json, { ok: true, devices: 1 });
  assert.deepEqual(JSON.parse(fs.readFileSync(pushFile(c), 'utf8')).subs.map((s) => s.endpoint), [b.sub.endpoint]);
  assert.equal((await req('POST', '/api/push/unsubscribe', { body: { endpoint: 5 } })).status, 400);
  assert.equal((await req('POST', '/api/push/unsubscribe', { body: {} })).status, 400);
  assert.equal((await req('POST', '/api/push/unsubscribe', { raw: 'not json' })).status, 400);
}));

test('POST /api/push/prefs changes only the settings sent as true or false, and saves them', () => withServer({}, async (c, req) => {
  const r = await req('POST', '/api/push/prefs', { body: { turn: false, away: false, permission: 'no', awake: 0, unknown: false, limits: false, context: 'x', battery: false, wrapped: false } });
  assert.deepEqual([r.status, r.json], [200, { prefs: { turn: false, permission: true, question: true, asked: true, away: false, awake: true, context: true, limits: false, battery: false, jobs: true, wrapped: false, resume: true } }]);
  assert.deepEqual(JSON.parse(fs.readFileSync(pushFile(c), 'utf8')).prefs, { turn: false, permission: true, question: true, asked: true, away: false, awake: true, context: true, limits: false, battery: false, jobs: true, wrapped: false, resume: true });
  assert.equal((await req('POST', '/api/push/prefs', { body: { awake: false } })).json.prefs.awake, false);
  assert.equal((await req('POST', '/api/push/prefs', { raw: 'not json' })).status, 400);
}));

test('POST /api/push/test sends an encrypted test notification to the asking device', () => withServer({}, async (c, req) => {
  const ua = makeSub();
  c.srv.state.push.subs = [ua.sub];
  const fetch = mock.method(globalThis, 'fetch', async () => ({ status: 201, ok: true, text: async () => '' }));
  const r = await req('POST', '/api/push/test', { body: { endpoint: ua.sub.endpoint } });
  assert.deepEqual([r.status, r.json], [200, { ok: true }]);
  assert.deepEqual(JSON.parse(decryptPush(ua, fetch.mock.calls[0].arguments[1].body).text), {
    title: 'Corral', body: 'Notifications work. You will hear from Corral when a window needs you.', tag: 'test', url: '/m',
  });
}));

test('POST /api/push/test is 404 for a device that is not subscribed', () => withServer({}, async (c, req) => {
  c.srv.state.push.subs = [makeSub().sub];
  const fetch = mock.method(globalThis, 'fetch', async () => { throw new Error('should not be called'); });
  for (const opts of [{ body: { endpoint: 'https://web.push.apple.com/zzz' } }, { body: {} }, { raw: 'not json' }]) {
    const r = await req('POST', '/api/push/test', opts);
    assert.deepEqual([r.status, r.json], [404, { error: 'this device is not subscribed' }]);
  }
  assert.equal(fetch.mock.calls.length, 0);
}));

test('POST /api/push/test is 502 with the push service answer when the push fails', () => withServer({}, async (c, req) => {
  const ua = makeSub();
  c.srv.state.push.subs = [ua.sub];
  mock.method(console, 'error', () => {});
  mock.method(globalThis, 'fetch', async () => ({ status: 410, ok: false, text: async () => '' }));
  const gone = await req('POST', '/api/push/test', { body: { endpoint: ua.sub.endpoint } });
  assert.deepEqual([gone.status, gone.json], [502, { error: 'the push service answered: gone' }]);
  mock.method(globalThis, 'fetch', async () => ({ status: 500, ok: false, text: async () => 'oops' }));
  const failed = await req('POST', '/api/push/test', { body: { endpoint: ua.sub.endpoint } });
  assert.deepEqual([failed.status, failed.json], [502, { error: 'the push service answered: failed' }]);
}));

// Screens as Claude Code drew them for /context (inline, above the input box) and /usage (a panel), cut short.
const R = '─'.repeat(60);
const CONTEXT_SCREEN = [
  ' ▐▛███▛█   Claude Code v2.1.337', '❯ /context', '  ⎿  Context usage', '     ⛁ ⛁ ⛶   57.7k/400k tokens (14%)', '', 'older',
  '❯ /context', '  ⎿  Context usage', '     ⛁ ⛶ ⛶   58k/400k tokens (15%)', '', R, '❯ ', R, '  📁 corral · main', '  ⏵⏵ auto mode on', '',
].join('\n');
const USAGE_SCREEN = ['', '  Current week (Fable)', '  ███▌   7% used', '  Total duration (wall):  22s     ↓', '', R, '  📁 corral · main', ''].join('\n');

test('GET /api/sessions/:id/screen gives what a command drew: from its line to the input box, or a whole panel', () => withServer({}, async (c, req) => {
  const s = c.open('a');
  const url = (q = '') => `/api/sessions/${s.id}/screen${q}`;
  c.screen(s, CONTEXT_SCREEN);
  assert.deepEqual((await req('GET', url('?cmd=context'))).json, { lines: ['❯ /context', '  ⎿  Context usage', '     ⛁ ⛶ ⛶   58k/400k tokens (15%)'], panel: false });
  // A command not on the screen, or a name that is not one, gives everything above the input box.
  for (const q of ['?cmd=usage', '?cmd=bad%20name', '']) assert.equal((await req('GET', url(q))).json.lines.length, 9, q);
  c.screen(s, USAGE_SCREEN);
  assert.deepEqual((await req('GET', url('?cmd=usage'))).json, { lines: ['  Current week (Fable)', '  ███▌   7% used', '  Total duration (wall):  22s     ↓'], panel: true });
  c.screen(s, `  above\n${R}`); // a rule on the last line
  assert.deepEqual((await req('GET', url())).json, { lines: ['  above'], panel: true });
  c.screen(s, '\n  just text\n\n');
  assert.deepEqual((await req('GET', url())).json, { lines: ['  just text'], panel: true });
  c.screen(s, '\n\n');
  assert.deepEqual((await req('GET', url())).json, { lines: [], panel: true });
}));

test('GET /api/sessions/:id/screen is 409 for a window with no screen to read', () => withServer({ tmux: false }, async (c, req) => {
  const s = c.open('a');
  assert.deepEqual((await req('GET', `/api/sessions/${s.id}/screen`)).json, { error: 'this window has no screen to read' });
}));

test('an unchanged conversation is answered 304 by its ETag; a changed one, or a tool call, in full', () => withServer({}, async (c, req) => {
  const s = c.open('a');
  const id = c.claude(s, { status: 'idle' });
  const file = c.transcript(id, [{ type: 'user', timestamp: 't', message: { content: 'hi' } }]);
  const url = `/api/sessions/${s.id}/conversation`;
  const first = await req('GET', url);
  assert.equal(first.status, 200);
  assert.match(first.headers.etag, /^"[\w-]+"$/);
  assert.equal(first.headers['cache-control'], 'no-cache');
  const same = await req('GET', url, { headers: { 'if-none-match': first.headers.etag } });
  assert.deepEqual([same.status, same.text], [304, '']);
  fs.appendFileSync(file, `${JSON.stringify({ type: 'user', timestamp: 'u', message: { content: 'again' } })}\n`);
  const changed = await req('GET', url, { headers: { 'if-none-match': first.headers.etag } });
  assert.deepEqual([changed.status, changed.json.items.length], [200, 2]);
  // A tool call by its id; a transcript that cannot be read answers 500.
  fs.appendFileSync(file, `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'ls' } }] } })}\n`);
  assert.deepEqual((await req('GET', `/api/sessions/${s.id}/tool?id=b1`)).json, { name: 'Bash', input: 'ls', result: null, error: false, cut: false });
  fs.rmSync(file);
  fs.mkdirSync(file);
  assert.deepEqual((await req('GET', `/api/sessions/${s.id}/tool?id=b1`)).json, { error: 'could not read the transcript' });
}));
