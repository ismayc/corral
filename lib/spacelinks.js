// The links and files a project's Claude conversations produced, for the menu under a space's name on the
// /spaces page (Chester, December 30, 2026: "a drop down menu when clicked on the name of the space that shows
// useful artifacts and Tailnet links for the project"). Three kinds:
//   tailnet   pages served on the tailnet (https://<machine>.<tailnet>.ts.net...), as Claude or you wrote them
//   artifact  claude.ai Artifacts (https://claude.ai/artifact/<id>)
//   file      files Claude wrote for review (HTML, PDF, Word, PowerPoint, Excel, images) that still exist
//             inside the project folder
// Only what was said in the conversation counts (your prompts and Claude's text, and the files its Write tool
// made), not tool output, which is full of status pages and API calls. Claude Code deletes transcripts after 30
// days, so the server keeps what it found (lib/spaceuse.js store.links) and adds to it on each look.
const fs = require('fs');
const path = require('path');
const { spaceFor } = require('./spaceuse');

const PER_KIND = 12;
const FILE_EXT = /\.(html?|pdf|docx|pptx|xlsx|png|jpe?g|svg)$/i;
const TAILNET = /https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.ts\.net(?::\d+)?(?:\/[^\s)\]"'<>`|]*)?/gi;
const ARTIFACT = /https:\/\/claude\.ai\/artifact\/[A-Za-z0-9_-]+/g;
const MD_LINK = /\[([^\]\n]{1,120})\]\((https:\/\/[^)\s]+)\)/g;

// Claude Code's folder name for a working folder: every character that is not a letter or digit becomes "-".
const folderName = (p) => p.replace(/[^A-Za-z0-9]/g, '-');

// A link as written, without what sticks to its end in text and JSON: closing punctuation and \n or \ debris.
const clean = (u) => u.replace(/(\\[nrt]?|[.,;:!?'"*_])+$/, '');

// The links in one piece of text, each with the words of its markdown link when it had them.
function linksIn(text) {
  const out = [];
  const named = new Map();
  for (const [, label, url] of text.matchAll(MD_LINK)) named.set(clean(url), label.trim());
  for (const [kind, re] of [['tailnet', TAILNET], ['artifact', ARTIFACT]]) {
    for (const [raw] of text.matchAll(re)) {
      const url = clean(raw);
      if (kind === 'tailnet' && /^https:\/\/[^/]+\/api\//.test(url)) continue; // an API call, not a page
      out.push({ kind, href: url, label: named.get(url) || null });
    }
  }
  return out;
}

// What one transcript line adds: links in your prompt or Claude's text, files Claude's Write tool made, and
// Artifacts it published, named by the title it gave (`titles` holds each publish call's title by its id until
// the result with the link comes back).
function itemsOfLine(d, root, titles = new Map()) {
  const at = Date.parse(d.timestamp) || 0;
  const c = d.message?.content;
  const blocks = typeof c === 'string' ? [{ type: 'text', text: c }] : Array.isArray(c) ? c : [];
  const out = [];
  for (const b of blocks) {
    if (b?.type === 'text' && typeof b.text === 'string' && !d.isMeta) out.push(...linksIn(b.text).map((x) => ({ ...x, at })));
    if (b?.type === 'tool_use' && /artifacts__publish/.test(b.name) && typeof b.input?.title === 'string') titles.set(b.id, b.input.title);
    if (b?.type === 'tool_result' && titles.has(b.tool_use_id)) {
      const url = JSON.stringify(b.content ?? '').match(ARTIFACT)?.[0];
      if (url) out.push({ kind: 'artifact', href: url, label: titles.get(b.tool_use_id), at });
      titles.delete(b.tool_use_id);
    }
    const file = b?.type === 'tool_use' && b.name === 'Write' ? b.input?.file_path : null;
    if (typeof file === 'string' && FILE_EXT.test(file) && file.startsWith(`${root.replace(/\/+$/, '')}/`)) {
      out.push({ kind: 'file', href: path.relative(root, file), label: path.relative(root, file), at });
    }
  }
  return out;
}

// Items found in one transcript file, if it belongs to the space at `root` (its working folder is that root or
// under it, and not under another space's root). `cache` keeps each file's answer until the file grows.
function scanFile(file, root, roots, cache) {
  let st;
  try { st = fs.statSync(file); } catch { return []; }
  const key = `${root}\n${file}`;
  const hit = cache.get(key);
  if (hit && hit.size === st.size) return hit.items;
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  let cwd = null;
  const items = [];
  const titles = new Map();
  for (const line of text.split('\n')) {
    if (cwd === null && line.includes('"cwd"')) {
      try { cwd = JSON.parse(line).cwd || null; } catch {}
      if (cwd && spaceFor(cwd, roots) !== root) break; // another space's conversation
    }
    if (!line.includes('ts.net') && !line.includes('claude.ai/artifact') && !line.includes('"Write"') && !line.includes('artifacts__publish')) continue;
    let d;
    try { d = JSON.parse(line); } catch { continue; }
    items.push(...itemsOfLine(d, root, titles));
  }
  const mine = cwd && spaceFor(cwd, roots) === root ? items : [];
  cache.set(key, { size: st.size, items: mine });
  return mine;
}

// Every item for the space at `root` in the transcripts under `projects`: the conversations in folders whose
// name starts with the root's, read once each until they change.
function findLinks({ root, roots, projects, cache }) {
  const prefix = folderName(root);
  let dirs = [];
  try { dirs = fs.readdirSync(projects).filter((n) => n.startsWith(prefix)); } catch { return []; }
  const out = [];
  for (const dir of dirs) {
    let names = [];
    try { names = fs.readdirSync(path.join(projects, dir)); } catch { continue; }
    for (const n of names) if (n.endsWith('.jsonl')) out.push(...scanFile(path.join(projects, dir, n), root, roots, cache));
  }
  return out;
}

// Saved and new items together, one per link (the first sighting, with a name if any sighting had one), files
// only while they exist, newest first, at most PER_KIND of each kind. The first sighting is when Claude made or
// published it: a later reply that lists old Artifacts again gave them all that reply's date (December 30, 2026,
// critical-thinking's nine Artifacts of December 18 to 27). A time of 0 is unknown and gives way to any other.
const first = (a, b) => (a && b ? Math.min(a, b) : a || b);
function merge(saved, found, { root, exists = (p) => fs.existsSync(p) } = {}) {
  const by = new Map();
  for (const x of [...saved, ...found]) {
    const key = `${x.kind} ${x.href.replace(/\/$/, '')}`;
    const was = by.get(key);
    by.set(key, { ...x, at: first(x.at, was?.at || 0), label: x.label || was?.label || null });
  }
  const all = [...by.values()].filter((x) => x.kind !== 'file' || exists(path.join(root, x.href))).sort((a, b) => b.at - a.at);
  const out = [];
  for (const kind of ['tailnet', 'artifact', 'file']) out.push(...all.filter((x) => x.kind === kind).slice(0, PER_KIND));
  return out;
}

module.exports = { PER_KIND, folderName, clean, linksIn, itemsOfLine, scanFile, findLinks, merge };
