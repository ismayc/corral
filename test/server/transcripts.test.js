// The index of every conversation (lib/transcripts.js): search, totals by day, and reading only what was added.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const T = require('../../lib/transcripts');

const typedText = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x.type === 'text').map((x) => x.text).join('\n') : '');
const uuid = (n) => `${String(n).padStart(8, '0')}-aaaa-4bbb-8ccc-dddddddddddd`;
const NOW = Date.parse('2026-11-29T15:00:00');
const at = (daysAgo, h = 12) => new Date(Date.parse(`2026-11-29T${String(h).padStart(2, '0')}:00:00`) - daysAgo * T.DAY).toISOString();

const you = (text, when = at(0), extra = {}) => ({ type: 'user', timestamp: when, cwd: '/r/alpha', message: { role: 'user', content: text }, ...extra });
const reply = (id, text, when = at(0), u = { input_tokens: 1000, output_tokens: 100 }, model = 'claude-opus-5-5', extra = {}) => ({
  type: 'assistant', timestamp: when, message: { id, model, content: text ? [{ type: 'text', text }, { type: 'tool_use', name: 'Bash' }] : [{ type: 'tool_use' }], usage: u }, ...extra,
});

function projects() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corral-tx-'));
  const write = (folder, name, lines, append = false) => {
    const f = path.join(dir, folder, name);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const text = lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n';
    if (append) fs.appendFileSync(f, text); else fs.writeFileSync(f, text);
    return f;
  };
  return { dir, write };
}
const index = (dir, opts = {}) => T.createIndex(dir, { typedText, now: () => NOW, ...opts });

test('dayKey and snippet', () => {
  assert.equal(T.dayKey(Date.parse('2026-11-02T08:00:00')), '2026-11-02');
  assert.equal(T.snippet('short text here', 'text'), 'short text here');
  const long = `${'a '.repeat(100)}needle ${'b '.repeat(200)}`;
  const s = T.snippet(long, 'needle');
  assert.ok(s.startsWith('…') && s.endsWith('…') && s.includes('needle'));
  assert.equal(T.snippet('no match at all', 'zzz', 0, 4), 'no matc…'); // no match: from the start
});

test('search finds every word in your prompts and Claude\'s replies, newest first, with the folder and title', async () => {
  const p = projects();
  p.write('-r-alpha', `${uuid(1)}.jsonl`, [
    you('Please fix the Uptime monitor', at(2)), reply('m1', 'The kuma monitor is fixed.', at(2)),
    { type: 'ai-title', aiTitle: 'Fix the monitor' }, { type: 'ai-title', aiTitle: 7 },
    you('tool output', at(2), { message: { content: [{ type: 'tool_result', tool_use_id: 'x' }] } }),
    'not json "type":"user"',
  ]);
  p.write('-r-beta', `${uuid(2)}.jsonl`, [
    { type: 'summary', cwd: '/r/beta' },
    you('kuma again', at(0), { cwd: '/r/beta' }), you('meta kuma', at(0), { isMeta: true }), you('side kuma', at(0), { isSidechain: true }),
    you('summary kuma', at(0), { isCompactSummary: true }),
    { type: 'attachment', timestamp: at(0), attachment: { type: 'queued_command', prompt: 'queued kuma note', origin: { kind: 'human' } } },
    { type: 'attachment', timestamp: at(0), attachment: { type: 'queued_command', prompt: 'machine kuma', origin: { kind: 'task' } } },
    { type: 'attachment', timestamp: at(0), attachment: { type: 'queued_command', prompt: '', origin: { kind: 'human' } } },
    reply('m2', '', at(0)), you('', at(0)),
  ]);
  p.write('-r-beta', 'notes.txt', ['x']);
  p.write('-r-beta', 'not-a-uuid.jsonl', [you('kuma hidden')]);
  fs.writeFileSync(path.join(p.dir, 'loose-file'), '');
  const ix = index(p.dir);
  assert.equal(ix.ready, false);
  await ix.refresh();
  assert.equal(ix.ready, true);
  const r = ix.search('KUMA');
  assert.equal(r.total, 2);
  assert.deepEqual(r.results.map((c) => [c.id, c.cwd, c.title, c.count]), [
    [uuid(2), '/r/beta', 'kuma again', 2], [uuid(1), '/r/alpha', 'Fix the monitor', 1],
  ]);
  assert.deepEqual(r.results[0].hits.map((h) => [h.who, h.text]), [['you', 'queued kuma note'], ['you', 'kuma again']]);
  assert.equal(r.results[1].hits[0].who, 'claude');
  assert.equal(ix.search('kuma monitor').total, 1);
  assert.equal(ix.search('kuma', 1).results.length, 1);
  assert.deepEqual(ix.search('k'), { query: 'k', results: [], total: 0 });
  assert.deepEqual(ix.search(null), { query: '', results: [], total: 0 });
  assert.equal(ix.find(uuid(1)).cwd, '/r/alpha');
  assert.equal(ix.find(uuid(9)), null);
  assert.equal(ix.find('../x'), null);
});

test('a conversation with no prompt and no title is Untitled, and its time falls back to the file\'s', async () => {
  const p = projects();
  p.write('-r-x', `${uuid(3)}.jsonl`, [reply('m', 'only claude speaks', 'not a time')]);
  const ix = index(p.dir);
  await ix.refresh();
  const [c] = ix.search('speaks').results;
  assert.equal(c.title, 'Untitled conversation');
  assert.equal(c.last, c.updated);
});

test('totals add tokens and cost by day, count a copied reply once, and rank the week\'s projects', async () => {
  const p = projects();
  const u = { input_tokens: 1e6, output_tokens: 1e5, cache_read_input_tokens: 2e6, cache_creation_input_tokens: 0 };
  p.write('-r-alpha', `${uuid(1)}.jsonl`, [you('a', at(0)), reply('a1', 'x', at(0), u), reply('a2', 'x', at(1), u), reply('old', 'x', at(9), u), reply('ancient', 'x', at(40), u),
    reply('mystery', 'x', at(0), { output_tokens: 5 }, 'gpt-9'), reply('nouse', 'x', at(0), null), reply('synthetic', 'x', at(0), u, '<synthetic>'), reply('notime', 'x', 'bad', u)]);
  // A resumed conversation that copied a1, and a subagent of it with its own reply.
  p.write('-r-alpha', `${uuid(2)}.jsonl`, [you('b', at(0)), reply('a1', 'x', at(0), u)]);
  p.write('-r-alpha', `${uuid(2)}/subagents/agent-1.jsonl`, [reply('s1', 'x', at(0), u, 'claude-opus-5-5', { isSidechain: true })]);
  p.write('-r-alpha', `${uuid(2)}/subagents/readme.md`, ['x']);
  fs.mkdirSync(path.join(p.dir, '-r-alpha', uuid(4)));
  p.write('-r-beta', `${uuid(5)}.jsonl`, [reply('b1', 'x', at(3), { output_tokens: 1000 }, 'claude-haiku-5-5')]);
  const ix = index(p.dir);
  await ix.refresh();
  const t = ix.totals();
  assert.equal(t.days.length, 14);
  assert.equal(t.days.at(-1).date, '2026-11-29');
  const cost = 4 + 2 + 0.4; // one reply of u at Opus 5.5 prices
  const today = t.days.at(-1);
  assert.equal(today.input, 2e6); // a1 and s1, not the copy
  assert.equal(today.tokens, 2 * 3.1e6 + 5);
  assert.ok(Math.abs(today.cost - 2 * cost) < 1e-9);
  assert.equal(today.unpriced, 1);
  assert.equal(t.days.at(-2).input, 1e6);
  assert.equal(t.days.find((d) => d.date === '2026-11-20').input, 1e6); // 9 days ago is on the chart
  assert.ok(Math.abs(t.week.cost - (3 * cost + 1000 * 0.5 / 1e6)) < 1e-9);
  assert.equal(t.today.input, 2e6);
  assert.deepEqual(t.projects.map((x) => [x.name, x.cwd]), [['alpha', '/r/alpha'], ['-r-beta', '-r-beta']]);
  assert.equal(t.at, NOW);
  // Only the last 35 days are kept at all.
  assert.ok(![...ix.files.values()].some((e) => e.replies.has('ancient')));
});

test('projects of equal cost are ranked by tokens', async () => {
  const p = projects();
  p.write('-r-a', `${uuid(1)}.jsonl`, [reply('x1', 'x', at(0), { output_tokens: 10 }, 'gpt')]);
  p.write('-r-b', `${uuid(2)}.jsonl`, [reply('x2', 'x', at(0), { output_tokens: 20 }, 'gpt')]);
  const ix = index(p.dir);
  await ix.refresh();
  assert.deepEqual(ix.totals(7).projects.map((x) => x.name), ['-r-b', '-r-a']);
});

test('refresh reads only what was added, waits for a line being written, and starts over on a shorter file', async () => {
  const p = projects();
  let now = NOW;
  const ix = T.createIndex(p.dir, { typedText, now: () => now, every: 1000 });
  const f = p.write('-r-a', `${uuid(1)}.jsonl`, [you('first words')]);
  await ix.refresh();
  fs.appendFileSync(f, JSON.stringify(you('second words')).slice(0, 20)); // half a line
  await ix.refresh(true);
  assert.equal(ix.search('second').total, 0);
  fs.appendFileSync(f, `${JSON.stringify(you('second words')).slice(20)}\n`);
  await ix.refresh(); // under a second since the last read: nothing is read
  assert.equal(ix.search('second').total, 0);
  now += 1000;
  await ix.refresh();
  assert.equal(ix.search('second').total, 1);
  fs.writeFileSync(f, `${JSON.stringify(you('fresh start'))}\n`);
  now += 1000;
  await ix.refresh();
  assert.equal(ix.search('first').total, 0);
  assert.equal(ix.search('fresh').total, 1);
  fs.rmSync(f);
  now += 1000;
  await ix.refresh();
  assert.equal(ix.files.size, 0);
});

test('two refreshes at once share one read, and a file that cannot be read keeps what was read before', async () => {
  const p = projects();
  const f = p.write('-r-a', `${uuid(1)}.jsonl`, [you('hello there')]);
  const ix = index(p.dir);
  const a = ix.refresh();
  assert.equal(ix.refresh(), a);
  await a;
  assert.equal(ix.search('hello').total, 1);
  const stat = fs.promises.stat;
  fs.promises.stat = async () => { throw new Error('gone'); };
  try { await ix.refresh(true); } finally { fs.promises.stat = stat; }
  assert.equal(ix.search('hello').total, 1);
  fs.rmSync(f);
});

test('a file read in several chunks keeps lines cut at a chunk edge, and an empty read stops', async () => {
  const p = projects();
  const big = 'x'.repeat(17 * 1024 * 1024);
  const f = p.write('-r-a', `${uuid(1)}.jsonl`, [you(`${big} tail words`), you('after it')]);
  const ix = index(p.dir);
  await ix.refresh();
  assert.equal(ix.search('tail words').total, 1);
  assert.equal(ix.search('after').total, 1);
  // A file that claims more bytes than it gives back.
  const open = fs.promises.open;
  fs.promises.open = async (...a) => { const fh = await open(...a); const read = fh.read.bind(fh); fh.read = async (...r) => ({ ...(await read(...r)), bytesRead: 0 }); return fh; };
  fs.appendFileSync(f, `${JSON.stringify(you('never read'))}\n`);
  try { await ix.refresh(true); } finally { fs.promises.open = open; }
  assert.equal(ix.search('never').total, 0);
});

test('a missing projects folder, or a folder that cannot be read, gives an empty index', async () => {
  const ix = index('/no/such/folder');
  await ix.refresh();
  assert.equal(ix.files.size, 0);
  const p = projects();
  p.write('-r-a', `${uuid(1)}.jsonl`, [you('x')]);
  const readdir = fs.promises.readdir;
  fs.promises.readdir = async (d, o) => { if (d.endsWith('-r-a')) throw new Error('denied'); return readdir(d, o); };
  const ix2 = index(p.dir);
  try { await ix2.refresh(); } finally { fs.promises.readdir = readdir; }
  assert.equal(ix2.files.size, 0);
});

test('odd lines and the passing of time: no id, no output count, no cwd, an unchanged file, replies that age out', async () => {
  const p = projects();
  let now = NOW;
  const ix = T.createIndex(p.dir, { typedText, now: () => now });
  assert.equal(ix.totals().at, null); // nothing read yet
  p.write('-r-a', `${uuid(1)}.jsonl`, ['oops "cwd" not json', { type: 'assistant', uuid: 'u-1', timestamp: at(0), message: { model: 'claude-opus-5-5', content: [], usage: { input_tokens: 5 } } }]);
  await ix.refresh();
  await ix.refresh(true); // nothing new in the file
  const e = [...ix.files.values()][0];
  assert.equal(e.cwd, null);
  assert.ok(e.replies.has('u-1'));
  assert.equal(ix.totals().today.tokens, 5);
  now += 36 * T.DAY;
  await ix.refresh(true);
  assert.equal(e.replies.size, 0);
  // With no clock given, the real one is used.
  const real = T.createIndex(p.dir, { typedText });
  await real.refresh();
  assert.ok(real.totals().at > NOW);
});

test('recentCompacts lists the newest auto-compact points, each once, and skips the rest', async () => {
  const p = projects();
  const compact = (n, when, tokens, extra = {}) => ({ type: 'system', subtype: 'compact_boundary', uuid: uuid(n), timestamp: when, compactMetadata: { trigger: 'auto', preTokens: tokens }, ...extra });
  p.write('-r-alpha', `${uuid(1)}.jsonl`, [
    you('start'), compact(10, at(3), 210061), compact(11, at(1), 367385),
    { ...compact(12, at(0, 9), 50000), compactMetadata: { trigger: 'manual', preTokens: 50000 } }, // /compact
    compact(13, at(0, 10), 999999, { isSidechain: true }),
    { ...compact(14, at(0, 11), 0), compactMetadata: { trigger: 'auto' } }, // no size
    { ...compact(15, 'not a date', 300000) },
    '{"subtype":"compact_boundary", cut off',
  ]);
  // A resumed conversation copies the line from December 1; a subagent's own compact does not count.
  p.write('-r-alpha', `${uuid(2)}.jsonl`, [compact(11, at(1), 367385), compact(16, at(0, 12), 319120)]);
  p.write('-r-alpha', `${uuid(2)}/subagents/agent-a.jsonl`, [compact(17, at(0, 13), 1000)]);
  const ix = index(p.dir);
  await ix.refresh();
  assert.deepEqual(ix.recentCompacts(10), [319120, 367385, 210061, 300000]);
  assert.deepEqual(ix.recentCompacts(2), [319120, 367385]);
});
