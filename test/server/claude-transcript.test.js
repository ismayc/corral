const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setup } = require('../helpers/claude');

const user = (content, extra = {}) => ({ type: 'user', message: { role: 'user', content }, ...extra });
const assistant = (content, extra = {}) => ({ type: 'assistant', message: { role: 'assistant', content }, ...extra });
const text = (t) => ({ type: 'text', text: t });
const toolUse = { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } };
const toolResult = user([{ type: 'tool_result', tool_use_id: 't1', content: 'a b c' }]);

function withClaude(opts) {
  const c = setup(opts);
  const s = c.open('chat');
  const sessionId = c.claude(s, { status: 'idle' });
  return { c, s, sessionId };
}

test('transcriptFile finds the conversation file in whichever project folder holds it', () => {
  const { srv, home } = setup();
  const sessionId = '11111111-2222-3333-4444-555555555555';
  assert.equal(srv.transcriptFile({ sessionId }), null); // no projects folder yet
  fs.mkdirSync(path.join(home, '.claude/projects/a-proj'), { recursive: true });
  assert.equal(srv.transcriptFile({ sessionId }), null); // folder without the file
  const dir = path.join(home, '.claude/projects/z-proj');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, `${sessionId}.jsonl`), '');
  assert.equal(srv.transcriptFile({ sessionId }), path.join(dir, `${sessionId}.jsonl`));
});

test('tailLines returns every line of a small file', () => {
  const { srv, home } = setup();
  const f = path.join(home, 'small.txt');
  fs.writeFileSync(f, 'one\ntwo\nthree\n');
  assert.deepEqual(srv.tailLines(f, 1000), ['one', 'two', 'three', '']);
});

test('tailLines drops the first line when the read starts mid-file', () => {
  const { srv, home } = setup();
  const f = path.join(home, 'big.txt');
  fs.writeFileSync(f, 'one\ntwo\nthree\n');
  assert.deepEqual(srv.tailLines(f, 8), ['three', '']);
});

test('lastReply says so when Claude is not running in the window', () => {
  const c = setup();
  const s = c.open('a');
  assert.deepEqual(c.srv.lastReply(s), { status: 409, error: 'Claude Code is not running in this window' });
});

test('lastReply says so when the conversation has no transcript yet', () => {
  const { c, s } = withClaude();
  assert.deepEqual(c.srv.lastReply(s), { status: 404, error: 'no transcript yet' });
});

test('lastReply joins every text block Claude wrote since your last message', () => {
  const { c, s, sessionId } = withClaude();
  const file = c.transcript(sessionId, [
    user('first question'),
    assistant([text('old answer')]),
    user('second question'),
    assistant([text('Let me check'), toolUse]),
    toolResult,
    assistant([text('  Done: all good  ')]),
  ]);
  assert.deepEqual(c.srv.lastReply(s), { status: 200, text: 'Let me check\n\nDone: all good', at: fs.statSync(file).mtimeMs });
});

test('lastReply keeps the blocks of one message in order', () => {
  const { c, s, sessionId } = withClaude();
  c.transcript(sessionId, [user('q'), assistant([text('one'), toolUse, text('two')])]);
  assert.equal(c.srv.lastReply(s).text, 'one\n\ntwo');
});

test('lastReply skips side chains, bookkeeping, blank blocks, and lines it cannot parse', () => {
  const { c, s, sessionId } = withClaude();
  c.transcript(sessionId, [
    user('question'),
    assistant([text('real answer')]),
    assistant([text('agent chatter')], { isSidechain: true }),
    user('<system-reminder>', { isMeta: true }),
    assistant([text('   '), toolUse]),
    assistant('not an array'),
    { type: 'attachment', attachment: { type: 'queued_command' } },
    '{this is not json',
    '',
    user([null, 7]),
  ]);
  assert.equal(c.srv.lastReply(s).text, 'real answer');
});

test('lastReply stops at a message you typed as text parts', () => {
  const { c, s, sessionId } = withClaude();
  c.transcript(sessionId, [
    assistant([text('earlier reply')]),
    user([text('typed in parts')]),
    assistant([text('the reply')]),
  ]);
  assert.equal(c.srv.lastReply(s).text, 'the reply');
});

test('lastReply gives null text when Claude has only used tools since your message', () => {
  const { c, s, sessionId } = withClaude();
  c.transcript(sessionId, [user('go'), assistant([toolUse]), toolResult]);
  assert.deepEqual(c.srv.lastReply(s), { status: 200, text: null });
  c.transcript(sessionId, []);
  assert.deepEqual(c.srv.lastReply(s), { status: 200, text: null });
});

test('lastReply keeps the last 6000 characters of a long reply, marked with an ellipsis', () => {
  const { c, s, sessionId } = withClaude();
  const long = `${'a'.repeat(3000)}${'b'.repeat(3000)}${'c'.repeat(3000)}`;
  c.transcript(sessionId, [user('q'), assistant([text(long)])]);
  const r = c.srv.lastReply(s);
  assert.equal(r.text, `…${'b'.repeat(3000)}${'c'.repeat(3000)}`);
  c.transcript(sessionId, [user('q'), assistant([text('a'.repeat(6000))])]);
  assert.equal(c.srv.lastReply(s).text, 'a'.repeat(6000));
});

test('lastReply reads only the last megabyte of a large transcript', () => {
  const { c, s, sessionId } = withClaude();
  const filler = user('x'.repeat(900)); // each line is about 1 KB
  const lines = [user('old question'), assistant([text('buried reply')]), ...Array(1300).fill(filler), user('new question'), assistant([text('fresh reply')])];
  c.transcript(sessionId, lines);
  assert.equal(c.srv.lastReply(s).text, 'fresh reply');
});

test('lastReply throws when the transcript path cannot be read', () => {
  const { c, s, sessionId } = withClaude();
  fs.mkdirSync(path.join(c.home, '.claude/projects/p', `${sessionId}.jsonl`), { recursive: true });
  assert.throws(() => c.srv.lastReply(s));
});

test('typedText returns plain text as typed', () => {
  const { srv } = setup();
  assert.equal(srv.typedText('  hello there  '), 'hello there');
  assert.equal(srv.typedText([{ type: 'text', text: 'one' }, { type: 'text', text: 'two' }]), 'one\n\ntwo');
});

test('typedText shows a slash command as "/name args", with or without arguments', () => {
  const { srv } = setup();
  assert.equal(srv.typedText('<command-name>/model</command-name><command-args>opus</command-args>'), '/model opus');
  assert.equal(srv.typedText('<command-name>/clear</command-name><command-args></command-args>'), '/clear');
  assert.equal(srv.typedText('<command-message>x</command-message>\n<command-name>/help</command-name>'), '/help');
});

test('typedText ignores command output, reminders, image markers, and blank parts', () => {
  const { srv } = setup();
  assert.equal(srv.typedText('<local-command-stdout>done</local-command-stdout>'), '');
  assert.equal(srv.typedText('<system-reminder>be good</system-reminder>'), '');
  assert.equal(srv.typedText('[Image #1]'), '');
  assert.equal(srv.typedText([{ type: 'text', text: '   ' }, { type: 'tool_result', content: 'x' }, null]), '');
});

test('typedText turns images into a photo note after the text', () => {
  const { srv } = setup();
  const img = { type: 'image', source: {} };
  assert.equal(srv.typedText([img, text('look')]), 'look\n\n[a photo]');
  assert.equal(srv.typedText([img, img, img]), '[3 photos]');
});

test('typedText gives an empty string for content that is neither text nor a list', () => {
  const { srv } = setup();
  for (const v of [undefined, null, 5, { type: 'text', text: 'x' }]) assert.equal(srv.typedText(v), '');
});

test('conversation says so when Claude is not running, and is empty before the first prompt', () => {
  const c = setup();
  const s = c.open('a');
  assert.deepEqual(c.srv.conversation(s), { status: 409, error: 'Claude Code is not running in this window' });
  c.claude(s);
  const r = c.srv.conversation(s);
  assert.deepEqual([r.status, r.items, r.cut], [200, [], false]);
});

test('conversation lists what you typed, what Claude wrote, and its tool calls folded between, oldest first', () => {
  const { c, s, sessionId } = withClaude();
  c.transcript(sessionId, [
    user('hello', { timestamp: 't1' }),
    assistant([text('Hi!')], { timestamp: 't2' }),
    assistant([toolUse], { timestamp: 't3' }),
    toolResult,
    assistant([text('Ran it.'), toolUse], { timestamp: 't4' }),
    user('<command-name>/model</command-name><command-args>opus</command-args>', { timestamp: 't5' }),
    assistant([text('Switched.')], { timestamp: 't6' }),
  ]);
  assert.deepEqual(c.srv.conversation(s), {
    status: 200, cut: false, claude: 'idle', statusLines: [], step: null, agents: [], suggestion: '',
    items: [
      { who: 'you', text: 'hello', at: 't1' },
      { who: 'claude', text: 'Hi!', at: 't2' },
      { who: 'tools', text: '', calls: [{ id: 't1', name: 'Bash', what: 'ls' }], at: 't3' },
      { who: 'claude', text: 'Ran it.', at: 't4' },
      { who: 'tools', text: '', calls: [{ id: 't1', name: 'Bash', what: 'ls' }], at: 't4' },
      { who: 'you', text: '/model opus', at: 't5' },
      { who: 'claude', text: 'Switched.', at: 't6' },
    ],
  });
});

test('conversation keeps two messages from you separate', () => {
  const { c, s, sessionId } = withClaude();
  c.transcript(sessionId, [user('one', { timestamp: 'a' }), user('two', { timestamp: 'b' })]);
  assert.deepEqual(c.srv.conversation(s).items.map((i) => i.text), ['one', 'two']);
});

test('conversation notes a summarized history and skips bookkeeping and side chains', () => {
  const { c, s, sessionId } = withClaude();
  c.transcript(sessionId, [
    user('summary text', { isCompactSummary: true, timestamp: 'n' }),
    user('<system-reminder>x</system-reminder>', { isMeta: true }),
    user('<local-command-stdout>out</local-command-stdout>'),
    user('side question', { isSidechain: true }),
    assistant([text('side answer')], { isSidechain: true }),
    '{"type":"user" broken json',
    user('real', { timestamp: 'r' }),
  ]);
  assert.deepEqual(c.srv.conversation(s).items, [
    { who: 'note', text: 'Earlier messages were summarized to save space.', at: 'n' },
    { who: 'you', text: 'real', at: 'r' },
  ]);
});

test('conversation shows a message sent while Claude was working, only when a person typed it', () => {
  const { c, s, sessionId } = withClaude();
  const queued = (prompt, kind) => ({ type: 'attachment', timestamp: 'q', attachment: { type: 'queued_command', prompt, origin: { kind } } });
  c.transcript(sessionId, [
    queued('while you work', 'human'),
    queued('task notification', 'system'),
    { type: 'attachment', attachment: { type: 'queued_command', prompt: 'no origin' } },
    queued('<system-reminder>x</system-reminder>', 'human'),
    { type: 'attachment', attachment: { type: 'other', prompt: 'x' } },
  ]);
  assert.deepEqual(c.srv.conversation(s).items, [{ who: 'you', text: 'while you work', at: 'q' }]);
});

test('conversation counts photos in a message', () => {
  const { c, s, sessionId } = withClaude();
  c.transcript(sessionId, [user([{ type: 'image', source: {} }, text('what is this')], { timestamp: 'p' })]);
  assert.equal(c.srv.conversation(s).items[0].text, 'what is this\n\n[a photo]');
});

test('conversation returns the last 500 items and flags the cut', () => {
  const { c, s, sessionId } = withClaude();
  c.transcript(sessionId, Array.from({ length: 505 }, (_, i) => user(`m${i}`)));
  const r = c.srv.conversation(s);
  assert.equal(r.items.length, 500);
  assert.equal(r.items[0].text, 'm5');
  assert.equal(r.cut, true);
  c.transcript(sessionId, Array.from({ length: 500 }, (_, i) => user(`m${i}`, { timestamp: 'later' })));
  assert.equal(c.srv.conversation(s).cut, false);
});

test('conversation flags the cut when the transcript is bigger than the 64 MB it reads', () => {
  const { c, s, sessionId } = withClaude();
  const file = c.transcript(sessionId, [user('lost')]);
  fs.truncateSync(file, 65 * 1024 * 1024); // a sparse file: the earlier part is never read
  fs.appendFileSync(file, `\n${JSON.stringify(user('kept', { timestamp: 'k' }))}\n`);
  const r = c.srv.conversation(s);
  assert.equal(r.cut, true);
  assert.deepEqual(r.items, [{ who: 'you', text: 'kept', at: 'k' }]);
  fs.rmSync(file);
});

test('conversation throws when the transcript path cannot be read', () => {
  const { c, s, sessionId } = withClaude();
  fs.mkdirSync(path.join(c.home, '.claude/projects/p', `${sessionId}.jsonl`), { recursive: true });
  assert.throws(() => c.srv.conversation(s));
});

test('screenStatus returns the lines under the input box, or none without one', () => {
  const { srv } = setup();
  const rule = '─'.repeat(40);
  const screen = ['● Done.', '', rule, '❯ ', rule, '  📁 notes · main', '', '  ⏵⏵ auto mode on (shift+tab to cycle)', '', ''];
  assert.deepEqual(srv.screenStatus(screen), ['  📁 notes · main', '  ⏵⏵ auto mode on (shift+tab to cycle)']);
  assert.deepEqual(srv.screenStatus(['no rule here', 'at all']), []);
  // The background agents' list under the mode line is left out.
  assert.deepEqual(srv.screenStatus([rule, '  main* · Opus 5.5', '  ⏵⏵ auto mode on · 1 shell · ← 1 agent · ↓ to manage', '  ⏺ main', '  ◯ general-purpose · catch · opus · 18% · Build it']),
    ['  main* · Opus 5.5', '  ⏵⏵ auto mode on · 1 shell · ← 1 agent · ↓ to manage']);
  assert.deepEqual(srv.screenStatus([rule, ...Array.from({ length: 12 }, (_, i) => `line ${i}`)]).length, 8);
});

test('screenSpinner reads the step and timer Claude Code shows while it works', () => {
  const { srv } = setup();
  const rule = '─'.repeat(40);
  const at = (line) => srv.screenSpinner(['● Working on it.', line, rule, '❯ ', rule, '  ⏵⏵ auto mode on']);
  assert.deepEqual(at('✳ Compacting conversation… (6s · ↓ 932 tokens)'), { text: 'Compacting conversation…', detail: '6s · ↓ 932 tokens' });
  assert.deepEqual(at('✢ Julienning… (2m 29s · ↓ 5.5k tokens · thought for 8s)'), { text: 'Julienning…', detail: '2m 29s · ↓ 5.5k tokens · thought for 8s' });
  assert.deepEqual(at('✻ Thinking… (12s · esc to interrupt)'), { text: 'Thinking…', detail: '12s' });
  assert.deepEqual(at('· Compacting conversation…'), { text: 'Compacting conversation…', detail: '' });
  // A finished turn's line, an indented reply line, and no line at all are not steps.
  assert.equal(at('✻ Crunched for 12s · done 3:46 PM'), null);
  assert.equal(at('  ✻ Thinking… (12s)'), null);
  assert.equal(srv.screenSpinner([]), null);
});

test('conversation carries the step only while Claude is busy', () => {
  const { c, s, sessionId } = withClaude();
  c.transcript(sessionId, [user('hi')]);
  const rule = '─'.repeat(40);
  c.screen(s, ['✳ Compacting conversation… (6s)', rule, '❯ ', rule].join('\n'));
  assert.equal(c.srv.conversation(s).step, null);
  c.claude(s, { sessionId, status: 'busy' });
  assert.deepEqual(c.srv.conversation(s).step, { text: 'Compacting conversation…', detail: '6s' });
});

test('conversation carries Claude\'s status and the status lines from the screen', () => {
  const { c, s, sessionId } = withClaude();
  c.transcript(sessionId, [user('hi')]);
  const rule = '─'.repeat(40);
  c.screen(s, ['● Hello.', rule, '❯ ', rule, '  📁 chat · main', '  ⏵⏵ auto mode on'].join('\n'));
  const r = c.srv.conversation(s);
  assert.equal(r.claude, 'idle');
  assert.deepEqual(r.statusLines, ['  📁 chat · main', '  ⏵⏵ auto mode on']);
});

test('conversation has no status lines while a permission prompt or question replaces the input box, or without tmux', () => {
  const { c, s, sessionId } = withClaude();
  c.claude(s, { sessionId, status: 'waiting', waitingFor: 'permission prompt' });
  c.transcript(sessionId, [user('hi')]);
  c.screen(s, ['─'.repeat(40), ' Bash command', '   ls'].join('\n'));
  assert.deepEqual(c.srv.conversation(s).statusLines, []);
  // A question dialog puts "Chat about this" and its footer under the last rule, which are not status lines.
  c.claude(s, { sessionId, status: 'waiting', waitingFor: 'input needed' });
  c.screen(s, ['Pick one', ' ❯ 1. A', '─'.repeat(40), '  2. Chat about this', 'Enter to select · Esc to cancel'].join('\n'));
  assert.deepEqual(c.srv.conversation(s).statusLines, []);
  s.tmux = false;
  c.claude(s, { sessionId, status: 'busy', pid: s.pty.pid });
  assert.deepEqual(c.srv.conversation(s).statusLines, []);
});

test('conversation has no status lines when the screen cannot be read', () => {
  const { c, s, sessionId } = withClaude();
  c.transcript(sessionId, [user('hi')]);
  c.tmux.fail.add('capture-pane');
  assert.deepEqual(c.srv.conversation(s).statusLines, []);
});

const CLEAR = user('<command-name>/clear</command-name>\n            <command-message>clear</command-message>\n            <command-args></command-args>');

test('restState is null for a conversation with no transcript yet', () => {
  const { c, sessionId } = withClaude();
  assert.equal(c.srv.restState({ sessionId }), null);
});

test('restState is cleared when /clear is the last thing typed, past Claude Code bookkeeping and stray lines', () => {
  const { c, sessionId } = withClaude();
  c.transcript(sessionId, [
    { type: 'mode', mode: 'normal' },
    user('<local-command-caveat>The command below was run directly</local-command-caveat>', { isMeta: true }),
    CLEAR,
    { type: 'system', subtype: 'local_command', content: '<local-command-stdout></local-command-stdout>' },
    user('a side task', { isSidechain: true }),
    toolResult,
    '{"type":"user", not json',
    user('<system-reminder>noted</system-reminder>'),
  ]);
  assert.equal(c.srv.restState({ sessionId }), 'cleared');
});

test('restState is null once something is typed after /clear, or when nothing was typed at all', () => {
  const { c, sessionId } = withClaude();
  c.transcript(sessionId, [CLEAR, user('what next?')]);
  assert.equal(c.srv.restState({ sessionId }), null);
  c.transcript(sessionId, [assistant([text('hello')])]);
  assert.equal(c.srv.restState({ sessionId }), null);
});

test('restState reads a transcript again only when its size or time changes', () => {
  const { c, sessionId } = withClaude();
  const file = c.transcript(sessionId, [CLEAR, user('abc')]);
  fs.utimesSync(file, 1791390000, 1791390000); // whole seconds, so setting the time again gives the same time
  assert.equal(c.srv.restState({ sessionId }), null);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"abc"', '"   "'));
  fs.utimesSync(file, 1791390000, 1791390000);
  assert.equal(c.srv.restState({ sessionId }), null, 'same size and time: the cached answer');
  fs.utimesSync(file, 1791390000, 1791390005);
  assert.equal(c.srv.restState({ sessionId }), 'cleared');
});

const boundary = (trigger, o = {}) => ({ type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted', compactMetadata: { trigger }, ...o });
const summary = user('This session is being continued from a previous conversation that ran out of context.', { isCompactSummary: true });

test('restState is compacted after an automatic compaction, past its summary and Claude carrying on', () => {
  const { c, sessionId } = withClaude();
  c.transcript(sessionId, [user('build it'), boundary('auto'), summary, assistant([text('Picking up where I left off.')]), toolResult,
    boundary('auto', { isSidechain: true })]);
  assert.equal(c.srv.restState({ sessionId }), 'compacted');
});

test('restState is null after a manual /compact, or once something is typed after a compaction', () => {
  const { c, sessionId } = withClaude();
  c.transcript(sessionId, [boundary('manual'), summary]);
  assert.equal(c.srv.restState({ sessionId }), null);
  c.transcript(sessionId, [boundary('auto'), summary, user('and now the tests')]);
  assert.equal(c.srv.restState({ sessionId }), null);
  c.transcript(sessionId, [CLEAR, boundary('auto')]);
  assert.equal(c.srv.restState({ sessionId }), 'compacted', 'the later of the two decides');
  c.transcript(sessionId, [{ type: 'system', subtype: 'compact_boundary' }]);
  assert.equal(c.srv.restState({ sessionId }), null, 'no metadata: not known to be automatic');
});

test('restState is null when the transcript cannot be read', () => {
  const { c, sessionId } = withClaude();
  fs.mkdirSync(path.join(c.home, '.claude', 'projects', 'proj', `${sessionId}.jsonl`), { recursive: true });
  assert.equal(c.srv.restState({ sessionId }), null);
});

const queued = (prompt, kind = 'human') => ({ type: 'attachment', attachment: { type: 'queued_command', prompt, origin: { kind } } });

test('lastPrompt is null for a conversation with no transcript yet, or one that cannot be read', () => {
  const { c, sessionId } = withClaude();
  assert.equal(c.srv.lastPrompt({ sessionId }), null);
  fs.mkdirSync(path.join(c.home, '.claude', 'projects', 'proj', `${sessionId}.jsonl`), { recursive: true });
  assert.equal(c.srv.lastPrompt({ sessionId }), null);
});

test('lastPrompt is the last thing you typed, past slash commands, bookkeeping, side tasks, and queued messages from Claude', () => {
  const { c, sessionId } = withClaude();
  c.transcript(sessionId, [
    user('first'),
    user([text('fix the scrolling')]),
    assistant([text('On it.')]),
    toolResult,
    '{"type":"user", not json',
    user('<system-reminder>noted</system-reminder>'),
    user('a side task', { isSidechain: true }),
    user('caveat', { isMeta: true }),
    user('summary', { isCompactSummary: true }),
    CLEAR,
    queued('from a hook', 'system'),
    { type: 'attachment', attachment: { type: 'other' }, note: 'queued_command' },
  ]);
  assert.equal(c.srv.lastPrompt({ sessionId }), 'fix the scrolling');
});

test('lastPrompt counts a message sent while Claude was working, and cuts a long one', () => {
  const { c, sessionId } = withClaude();
  c.transcript(sessionId, [user('build it'), queued('and add tests')]);
  assert.equal(c.srv.lastPrompt({ sessionId }), 'and add tests');
  const { c: c2, sessionId: id2 } = withClaude();
  c2.transcript(id2, [user('x'.repeat(700))]);
  assert.equal(c2.srv.lastPrompt({ sessionId: id2 }), `${'x'.repeat(600)}…`);
});

test('lastPrompt reads only what was added since the last read, waiting for a line still being written', () => {
  const { c, sessionId } = withClaude();
  const file = c.transcript(sessionId, [user('one')]);
  assert.equal(c.srv.lastPrompt({ sessionId }), 'one');
  assert.equal(c.srv.lastPrompt({ sessionId }), 'one', 'nothing added');
  const line = JSON.stringify(user('two'));
  fs.appendFileSync(file, line.slice(0, 10));
  assert.equal(c.srv.lastPrompt({ sessionId }), 'one', 'half a line');
  fs.appendFileSync(file, `${line.slice(10)}\n${JSON.stringify(assistant([text('ok')]))}\n`);
  assert.equal(c.srv.lastPrompt({ sessionId }), 'two');
  // Earlier bytes are not read again: a prompt written over them is not seen.
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"one"', '"uno"'));
  fs.appendFileSync(file, `${JSON.stringify(toolResult)}\n`);
  assert.equal(c.srv.lastPrompt({ sessionId }), 'two');
  // A shorter file is a new one: read from the start.
  fs.writeFileSync(file, `${JSON.stringify(user('three'))}\n`);
  assert.equal(c.srv.lastPrompt({ sessionId }), 'three');
});

test('lastPrompt reads only the last 8 MB of a long transcript, and of a long stretch added at once', () => {
  const { c, sessionId } = withClaude();
  const pad = `${JSON.stringify(toolResult).replace('a b c', 'z'.repeat(1024 * 1024))}\n`;
  const file = c.transcript(sessionId, [user('too early')]);
  fs.appendFileSync(file, pad.repeat(9));
  fs.appendFileSync(file, `${JSON.stringify(user('in reach'))}\n`);
  assert.equal(c.srv.lastPrompt({ sessionId }), 'in reach');
  fs.appendFileSync(file, `${JSON.stringify(user('lost'))}\n${pad.repeat(9)}`);
  assert.equal(c.srv.lastPrompt({ sessionId }), 'in reach', 'kept when nothing newer is in reach');
});

// As Claude Code writes them: a skill or a command of your own is followed by the prompt it expands to
// (isMeta); one of Claude Code's own is followed by its output.
const skill = (name, args) => user(`<command-message>${name}</command-message>\n<command-name>/${name}</command-name>${args ? `\n<command-args>${args}</command-args>` : ''}`);
const expanded = user([text('Base directory for this skill: ~/.claude/skills/wrap-up\n\n# Wrap up a session')], { isMeta: true });
const builtin = (name, args = '') => user(`<command-name>/${name}</command-name>\n            <command-message>${name}</command-message>\n            <command-args>${args}</command-args>`);
const stdout = user('<local-command-stdout>Set model to Opus</local-command-stdout>');

test('lastPrompt counts a skill or a command of your own, with its arguments', () => {
  const { c, sessionId } = withClaude();
  c.transcript(sessionId, [user('fix it'), skill('wrap-up'), expanded, assistant([text('Wrapping up.')])]);
  assert.equal(c.srv.lastPrompt({ sessionId }), '/wrap-up');
  c.transcript(sessionId, [user('fix it'), skill('prep-class', 'week 3'), expanded]);
  assert.equal(c.srv.lastPrompt({ sessionId }), '/prep-class week 3');
});

test('lastPrompt leaves out Claude Code\'s own commands, even with a hidden message later on', () => {
  const { c, sessionId } = withClaude();
  c.transcript(sessionId, [user('fix it'), builtin('model', 'opus'), stdout, user('caveat', { isMeta: true })]);
  assert.equal(c.srv.lastPrompt({ sessionId }), 'fix it');
  c.transcript(sessionId, [user('fix it'), CLEAR, { type: 'system', subtype: 'local_command', content: '<local-command-stdout></local-command-stdout>' },
    user('<local-command-caveat>Caveat</local-command-caveat>', { isMeta: true })]);
  assert.equal(c.srv.lastPrompt({ sessionId }), 'fix it');
  c.transcript(sessionId, [user('fix it'), user('caveat', { isMeta: true })]);
  assert.equal(c.srv.lastPrompt({ sessionId }), 'fix it', 'a hidden message with no command before it');
});

test('lastPrompt counts a skill whose expanded prompt arrives on a later read', () => {
  const { c, sessionId } = withClaude();
  const file = c.transcript(sessionId, [user('fix it'), skill('wrap-up')]);
  assert.equal(c.srv.lastPrompt({ sessionId }), 'fix it');
  fs.appendFileSync(file, `${JSON.stringify(expanded)}\n`);
  assert.equal(c.srv.lastPrompt({ sessionId }), '/wrap-up');
});

test('the overview carries a summary of the last reply while Claude is idle, read once per change to the file', () => {
  const { c, s, sessionId } = withClaude();
  const row = () => c.srv.overview().find((w) => w.id === s.id).claude;
  assert.equal(row().summary, null); // no transcript yet
  const file = c.transcript(sessionId, [user('go'), assistant([text('I fixed the bug.\n\nNext steps:\n1. Run the tests.')])]);
  const then = new Date('2026-11-29T12:00:00Z');
  fs.utimesSync(file, then, then);
  assert.deepEqual(row().summary, { done: 'I fixed the bug.', next: { label: 'Next steps', items: ['Run the tests.'] } });
  // The same size and time give the cached summary, even though the file now says something else.
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('I fixed', 'I fixxd'));
  fs.utimesSync(file, then, then);
  assert.equal(row().summary.done, 'I fixed the bug.');
  c.transcript(sessionId, [user('go'), assistant([toolUse])]);
  assert.equal(row().summary, null); // only tools since your message
  assert.equal(c.srv.overview({ screens: false })[0].claude.summary, null);
});

test('the overview has no summary while Claude works, or in a window parked with /clear', () => {
  const { c, s, sessionId } = withClaude();
  c.transcript(sessionId, [user('/clear'), assistant([text('Done.')])]);
  assert.equal(c.srv.overview()[0].claude.summary, null);
  c.claude(s, { status: 'busy', sessionId });
  c.transcript(sessionId, [user('go'), assistant([text('Done.')])]);
  assert.equal(c.srv.overview()[0].claude.summary, null);
});

test('replySummary gives null when the transcript cannot be read', () => {
  const { c, sessionId } = withClaude();
  const file = c.transcript(sessionId, []);
  fs.rmSync(file);
  fs.mkdirSync(file); // found, but reading it fails
  assert.equal(c.srv.replySummary({ sessionId }), null);
});

test('the summary reads only the last message of the reply, which may span several lines under one id', () => {
  const { c, s, sessionId } = withClaude();
  const msg = (id, ...blocks) => ({ type: 'assistant', message: { role: 'assistant', id, content: blocks } });
  c.transcript(sessionId, [
    user('go'),
    msg('m1', text('Now committing and pushing.'), toolUse),
    toolResult,
    msg('m2', text('The fix is pushed.')),
    msg('m2', toolUse),
    msg('m2', text('Should I tag a release?')),
  ]);
  const row = () => c.srv.overview().find((w) => w.id === s.id).claude.summary;
  assert.deepEqual(row(), { done: 'The fix is pushed.', next: { label: 'Question', items: ['Should I tag a release?'] } });
  // Lines with no message id: only the last one counts.
  c.transcript(sessionId, [user('go'), assistant([text('Working on it.')]), assistant([text('All done.')])]);
  assert.deepEqual(row(), { done: 'All done.', next: null });
  // The whole reply is still there for the Last reply sheet.
  assert.equal(c.srv.lastReply(s).text, 'Working on it.\n\nAll done.');
});

test('lastSent gives the last prompt with when you sent it, kept across reads, and the overview carries both', () => {
  const { c, s, sessionId } = withClaude();
  const file = c.transcript(sessionId, [user('fix it', { timestamp: '2026-11-29T20:00:00.000Z' })]);
  assert.deepEqual(c.srv.lastSent({ sessionId }), { text: 'fix it', at: Date.parse('2026-11-29T20:00:00.000Z') });
  fs.appendFileSync(file, `${JSON.stringify(assistant([text('Done.')]))}\n`);
  assert.deepEqual(c.srv.lastSent({ sessionId }), { text: 'fix it', at: Date.parse('2026-11-29T20:00:00.000Z') });
  const row = c.srv.overview().find((w) => w.id === s.id).claude;
  assert.deepEqual([row.lastPrompt, row.lastPromptAt], ['fix it', Date.parse('2026-11-29T20:00:00.000Z')]);
  // A line with no time, and a conversation with nothing typed yet.
  c.transcript(sessionId, [user('no time')]);
  assert.deepEqual(c.srv.lastSent({ sessionId }), { text: 'no time', at: null });
  const { c: c2, s: s2, sessionId: id2 } = withClaude();
  c2.transcript(id2, [assistant([text('hello')])]);
  assert.equal(c2.srv.lastSent({ sessionId: id2 }), null);
  assert.deepEqual(c2.srv.overview().find((w) => w.id === s2.id).claude.lastPromptAt, null);
});

test('a tool row names what each call works on, cut at 80 characters', () => {
  const { c } = withClaude();
  const w = c.srv.toolWhat;
  assert.equal(w('Bash', { command: 'npm test', description: 'Run the tests' }), 'Run the tests');
  assert.equal(w('Bash', { command: 'git status\ngit log' }), 'git status');
  assert.equal(w('Read', { file_path: '/a/b/server.js' }), 'server.js');
  assert.equal(w('NotebookEdit', { notebook_path: '/a/n.ipynb' }), 'n.ipynb');
  assert.equal(w('Edit', {}), '');
  assert.equal(w('Grep', { pattern: 'TODO' }), 'TODO');
  assert.equal(w('PushNotification', { message: 'Build done' }), 'Build done');
  assert.equal(w('WebFetch', { url: 'https://x.org' }), 'https://x.org');
  assert.equal(w('WebSearch', { query: 'q' }), 'q');
  assert.equal(w('Skill', { skill: 'verify' }), 'verify');
  assert.equal(w('Agent', { description: 'Find files' }), 'Find files');
  assert.equal(w('Agent', { prompt: 'Line one\nline two' }), 'Line one');
  assert.equal(w('AskUserQuestion', { questions: [{ question: 'Which?' }] }), 'Which?');
  assert.equal(w('AskUserQuestion', { questions: 'no' }), '');
  assert.equal(w('Other', null), '');
  assert.equal(w('Other', { pattern: 7 }), '');
  assert.equal(w('Bash', { description: 'x'.repeat(90) }), `${'x'.repeat(79)}…`);
});

test('tool calls in a row share one item; text, an image, or a sent file starts another', () => {
  const { c } = withClaude();
  const line = (o) => JSON.stringify(o);
  const items = c.srv.conversationItems([
    line(assistant([{ type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: '/x/shot.png' } }], { timestamp: 'a' })),
    line(user([{ type: 'tool_result', tool_use_id: 'r1', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AA' } }] }], { timestamp: 'b' })),
    line(assistant([{ type: 'tool_use', name: 'Glob' }, { type: 'tool_use', id: 'g2', name: 'Grep', input: { pattern: 'p' } }, { type: 'tool_use', id: 'z' }], { timestamp: 'c' })),
    line(assistant([{ type: 'tool_use', id: 's1', name: 'SendUserFile', input: { files: ['/x/a.png'] } }], { timestamp: 'd' })),
    line(assistant([{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'ls' } }], { timestamp: 'e' })),
  ]);
  assert.deepEqual(items.map((i) => [i.who, (i.calls || []).map((x) => `${x.id}:${x.name}:${x.what}`)]), [
    ['tools', ['r1:Read:shot.png']], ['shot', []], ['tools', [':Glob:', 'g2:Grep:p', 'z:tool:']], ['file', []], ['tools', ['b1:Bash:ls']],
  ]);
});

test('a tool call\'s input and result come from the transcript when asked for', () => {
  const { c, s, sessionId } = withClaude();
  const line = (o) => JSON.stringify(o);
  const use = (id, name, input) => assistant([{ type: 'tool_use', id, name, input }]);
  const res = (id, content, extra = {}) => user([{ type: 'tool_result', tool_use_id: id, content, ...extra }]);
  c.transcript(sessionId, [
    use('b1', 'Bash', { command: 'npm test' }), res('b1', 'all passed'),
    use('r1', 'Read', { file_path: '/x.png' }), res('r1', [{ type: 'image', source: {} }, { type: 'text', text: 'note' }, { type: 'other' }, null]),
    use('e1', 'Bash', { command: 'false' }), res('e1', 'boom', { is_error: true }),
    use('w1', 'Wait', undefined),
    use('n1', 'Odd', {}), res('n1', 42),
    use('big', 'Bash', { command: 'c'.repeat(40001) }), res('big', 'r'.repeat(40001)),
    '{"id":"bad1", broken', use('bad1', 'Bash', { command: 'ok' }),
    assistant([{ type: 'text', text: 'names it', id: 'n2' }]), // the id, but on no tool call
  ]);
  const d = (id) => c.srv.toolDetail(s, id);
  assert.deepEqual(d('b1'), { status: 200, name: 'Bash', input: 'npm test', result: 'all passed', error: false, cut: false });
  assert.deepEqual(d('r1'), { status: 200, name: 'Read', input: '{\n  "file_path": "/x.png"\n}', result: '[an image]\nnote\n\n', error: false, cut: false });
  assert.deepEqual(d('e1'), { status: 200, name: 'Bash', input: 'false', result: 'boom', error: true, cut: false });
  assert.deepEqual(d('w1'), { status: 200, name: 'Wait', input: '{}', result: null, error: false, cut: false });
  assert.deepEqual(d('n1').result, '');
  const big = d('big');
  assert.deepEqual([big.input.length, big.result.length, big.cut], [40001, 40001, true]);
  assert.equal(d('bad1').input, 'ok'); // a broken line naming the call is passed over
  assert.deepEqual(d('nope'), { status: 404, error: 'no such tool call' });
  assert.deepEqual(d('n2'), { status: 404, error: 'no such tool call' });
  assert.deepEqual(d('bad id!'), { status: 400, error: 'no such tool call' });
  assert.deepEqual(d(null), { status: 400, error: 'no such tool call' });
  const { c: c2, s: s2 } = withClaude();
  fs.rmSync(path.join(c2.home, '.claude/projects'), { recursive: true, force: true });
  assert.deepEqual(c2.srv.toolDetail(s2, 'b1'), { status: 404, error: 'no conversation in this window' });
  assert.deepEqual(c2.srv.toolDetail(c2.open('none'), 'b1'), { status: 404, error: 'no conversation in this window' });
});

test('the conversation is parsed again only when its transcript changes, for the last 20 transcripts', () => {
  const { c, s, sessionId } = withClaude();
  const file = c.transcript(sessionId, [user('one', { timestamp: 'a' })]);
  const first = c.srv.conversation(s).items;
  assert.equal(c.srv.conversation(s).items[0], first[0]); // the same object: not parsed again
  fs.appendFileSync(file, `${JSON.stringify(user('two', { timestamp: 'b' }))}\n`);
  assert.deepEqual(c.srv.conversation(s).items.map((i) => i.text), ['one', 'two']);
  // 21 other windows push the first out, and it is parsed again.
  for (let i = 0; i < 21; i++) {
    const w = c.open(`w${i}`);
    c.transcript(c.claude(w, { status: 'idle' }), [user(`x${i}`)]);
    c.srv.conversation(w);
  }
  const again = c.srv.conversation(s).items;
  assert.notEqual(again[0], first[0]);
  assert.deepEqual(again.map((i) => i.text), ['one', 'two']);
});
