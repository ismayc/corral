// lib/spacelinks.js: the Tailnet pages, Artifacts, and files a project's conversations produced.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const L = require('../../lib/spacelinks');

const T = (iso) => Date.parse(iso);
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'spacelinks-')));
const jl = (...lines) => `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`;

test('folderName and clean match Claude Code\'s folders and strip what sticks to a link', () => {
  assert.equal(L.folderName('/Users/me/repos/my.app_x'), '-Users-me-repos-my-app-x');
  assert.equal(L.clean('https://a.b.ts.net/x.\\n'), 'https://a.b.ts.net/x');
  assert.equal(L.clean('https://a.b.ts.net:8443/\\'), 'https://a.b.ts.net:8443/');
  assert.equal(L.clean('https://claude.ai/artifact/abc**'), 'https://claude.ai/artifact/abc');
});

test('linksIn finds Tailnet pages and Artifacts, names them from markdown links, and skips API calls', () => {
  const text = 'See [the tracker](https://claude.ai/artifact/Ab1_-x) and https://mac.tail1.ts.net:8443/spaces, '
    + 'not https://mac.tail1.ts.net:8443/api/status, nor https://example.com/x. Bare: https://mini.tail1.ts.net.';
  assert.deepEqual(L.linksIn(text), [
    { kind: 'tailnet', href: 'https://mac.tail1.ts.net:8443/spaces', label: null },
    { kind: 'tailnet', href: 'https://mini.tail1.ts.net', label: null },
    { kind: 'artifact', href: 'https://claude.ai/artifact/Ab1_-x', label: 'the tracker' },
  ]);
});

test('itemsOfLine takes links from prompts and replies, files Claude wrote in the folder, and published titles', () => {
  const root = '/r/p';
  const at = '2026-12-20T10:00:00Z';
  assert.deepEqual(L.itemsOfLine({ timestamp: at, message: { content: 'open https://m.t.ts.net/a' } }, root), [{ kind: 'tailnet', href: 'https://m.t.ts.net/a', label: null, at: T(at) }]);
  assert.deepEqual(L.itemsOfLine({ isMeta: true, timestamp: at, message: { content: 'https://m.t.ts.net/a' } }, root), []); // a skill's own text
  assert.deepEqual(L.itemsOfLine({ message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: '/r/p/out/report.html' } }] } }, root),
    [{ kind: 'file', href: 'out/report.html', label: 'out/report.html', at: 0 }]);
  for (const file of ['/r/p/notes.md', '/r/other/x.html', 5]) {
    assert.deepEqual(L.itemsOfLine({ message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: file } }] } }, root), []);
  }
  assert.deepEqual(L.itemsOfLine({ message: {} }, root), []);
  assert.deepEqual(L.itemsOfLine({}, root), []);
  assert.deepEqual(L.itemsOfLine({ message: { content: [null, { type: 'text' }] } }, root), []);
  // A publish call's title names the Artifact in its result; a result with no link, or for no title, adds nothing.
  const titles = new Map();
  assert.deepEqual(L.itemsOfLine({ message: { content: [{ type: 'tool_use', id: 't1', name: 'mcp__claude-artifacts__publish_version', input: { title: 'Rower day' } }, { type: 'tool_use', id: 't2', name: 'mcp__claude-artifacts__publish_files', input: { title: 'Odd' } }, { type: 'tool_use', id: 't3', name: 'mcp__claude-artifacts__publish_files', input: {} }] } }, root, titles), []);
  assert.deepEqual([...titles.keys()], ['t1', 't2']);
  const res = L.itemsOfLine({ timestamp: at, message: { content: [
    { type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: '{"url":"https://claude.ai/artifact/WQK"}' }] },
    { type: 'tool_result', tool_use_id: 't2' },
    { type: 'tool_result', tool_use_id: 't9', content: 'https://claude.ai/artifact/zzz' },
  ] } }, root, titles);
  assert.deepEqual(res, [{ kind: 'artifact', href: 'https://claude.ai/artifact/WQK', label: 'Rower day', at: T(at) }]);
  assert.equal(titles.size, 0);
});

// A projects folder with conversations for a space, one of its child space, and one of another project.
function world() {
  const projects = tmp();
  const root = '/Users/me/repos/bball';
  const child = '/Users/me/repos/bball/aging';
  const roots = [root, child];
  const dir = (p) => { const d = path.join(projects, L.folderName(p)); fs.mkdirSync(d, { recursive: true }); return d; };
  fs.writeFileSync(path.join(dir(root), 'a.jsonl'), jl(
    { type: 'user', cwd: root, timestamp: '2026-12-01T00:00:00Z', message: { content: 'see https://m.t.ts.net:8460/' } },
    { type: 'assistant', timestamp: '2026-12-02T00:00:00Z', message: { content: [{ type: 'text', text: 'Open [Fouls](https://m.t.ts.net:8460) or https://claude.ai/artifact/AAA' }] } },
  ) + 'not json with ts.net\n' + jl({ type: 'assistant', message: { content: 'no links here' } }));
  fs.writeFileSync(path.join(dir(child), 'b.jsonl'), jl({ type: 'user', cwd: child, message: { content: 'https://m.t.ts.net:9999/' } }));
  fs.writeFileSync(path.join(dir(root), 'notes.txt'), 'https://m.t.ts.net:1/'); // not a transcript
  fs.mkdirSync(path.join(dir(root), 'sub.jsonl')); // a folder with the name of one: unreadable
  fs.writeFileSync(path.join(dir(path.join(root, 'web')), 'c.jsonl'), jl({ type: 'user', cwd: path.join(root, 'web'), timestamp: '2026-12-03T00:00:00Z', message: { content: 'https://m.t.ts.net:8461/x' } }));
  fs.writeFileSync(path.join(dir('/Users/me/repos/bballx'), 'd.jsonl'), jl({ type: 'user', cwd: '/Users/me/repos/bballx', message: { content: 'https://m.t.ts.net:7777/' } }));
  fs.writeFileSync(path.join(dir(path.join(root, 'nocwd')), 'e.jsonl'), jl({ type: 'user', message: { content: 'https://m.t.ts.net:5555/' } }));
  return { projects, root, child, roots };
}

test('findLinks reads the space\'s conversations, not a child space\'s or a look-alike folder\'s, and caches each file', () => {
  const { projects, root, roots } = world();
  const cache = new Map();
  const found = L.findLinks({ root, roots, projects, cache });
  assert.deepEqual(found.map((x) => [x.kind, x.href, x.label]).sort(), [
    ['artifact', 'https://claude.ai/artifact/AAA', null],
    ['tailnet', 'https://m.t.ts.net:8460', 'Fouls'],
    ['tailnet', 'https://m.t.ts.net:8460/', null],
    ['tailnet', 'https://m.t.ts.net:8461/x', null],
  ]);
  const file = path.join(projects, L.folderName(root), 'a.jsonl');
  const hit = cache.get(`${root}\n${file}`);
  fs.writeFileSync(path.join(projects, 'stub'), ''); // the cached answer is used while the file keeps its size
  assert.equal(L.scanFile(file, root, roots, cache), hit.items);
  assert.deepEqual(L.scanFile(path.join(projects, 'gone.jsonl'), root, roots, cache), []);
  assert.deepEqual(L.findLinks({ root, roots, projects: path.join(projects, 'none'), cache }), []);
  // A broken line that names "cwd", or an empty cwd, leaves the folder unknown: such a file counts for no space.
  const odd = path.join(projects, L.folderName(root), 'odd.jsonl');
  fs.writeFileSync(odd, '{"cwd": broken https://m.t.ts.net:1/\n' + jl({ cwd: '', message: { content: 'https://m.t.ts.net:2/' } }));
  assert.deepEqual(L.scanFile(odd, root, roots, new Map()), []);
  fs.rmSync(odd);
  // A file that cannot be read gives nothing.
  const locked = path.join(projects, L.folderName(root), 'locked.jsonl');
  fs.writeFileSync(locked, jl({ cwd: root, message: { content: 'https://m.t.ts.net:1234/' } }));
  fs.chmodSync(locked, 0);
  assert.deepEqual(L.scanFile(locked, root, roots, new Map()), []);
  fs.chmodSync(locked, 0o600);
  // A folder that cannot be listed is passed over.
  const shut = path.join(projects, `${L.folderName(root)}-shut`);
  fs.mkdirSync(shut);
  fs.chmodSync(shut, 0);
  assert.equal(L.findLinks({ root, roots, projects, cache: new Map() }).length, 5); // the readable one now counts too
  fs.chmodSync(shut, 0o700);
});

test('merge keeps one item per link with its first sighting and any name, files that exist, newest first, a few of each', () => {
  const root = tmp();
  fs.writeFileSync(path.join(root, 'here.html'), '');
  const saved = [
    { kind: 'tailnet', href: 'https://m.t.ts.net:1/', label: 'Old name', at: 5 },
    { kind: 'file', href: 'gone.html', label: 'gone.html', at: 9 },
  ];
  const found = [
    { kind: 'tailnet', href: 'https://m.t.ts.net:1', label: null, at: 7 },
    { kind: 'file', href: 'here.html', label: 'here.html', at: 3 },
    { kind: 'artifact', href: 'https://claude.ai/artifact/A', label: null, at: 0 },
    ...Array.from({ length: L.PER_KIND + 3 }, (_, i) => ({ kind: 'artifact', href: `https://claude.ai/artifact/n${i}`, label: null, at: 100 + i })),
  ];
  const out = L.merge(saved, found, { root });
  assert.deepEqual(out.filter((x) => x.kind === 'tailnet'), [{ kind: 'tailnet', href: 'https://m.t.ts.net:1', label: 'Old name', at: 5 }]);
  // A later reply that names an Artifact again keeps the date it was first named; an unknown time (0) gives way.
  const again = L.merge([{ kind: 'artifact', href: 'https://claude.ai/artifact/B', label: 'B', at: 50 }, { kind: 'artifact', href: 'https://claude.ai/artifact/C', label: null, at: 0 }],
    [{ kind: 'artifact', href: 'https://claude.ai/artifact/B', label: null, at: 900 }, { kind: 'artifact', href: 'https://claude.ai/artifact/C', label: null, at: 40 }], { root });
  assert.deepEqual(again.map((x) => [x.href.slice(-1), x.label, x.at]), [['B', 'B', 50], ['C', null, 40]]);
  assert.deepEqual(out.filter((x) => x.kind === 'file').map((x) => x.href), ['here.html']);
  const arts = out.filter((x) => x.kind === 'artifact');
  assert.equal(arts.length, L.PER_KIND);
  assert.equal(arts[0].href, `https://claude.ai/artifact/n${L.PER_KIND + 2}`);
  assert.deepEqual(L.merge([], [{ kind: 'file', href: 'x.html', label: 'x.html', at: 1 }], { root, exists: () => true }).length, 1);
  assert.deepEqual(L.merge([], []), []);
});
