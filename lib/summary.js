// A short summary of Claude's last reply, for the card of a window whose Claude has finished: what was done
// (the reply's first paragraph) and what comes next (the list or line under the last heading or label that
// names next steps, open items, or questions for you). Read from the reply's own words, with no model call,
// so it costs nothing and cannot invent a step. A reply with neither part gives null.
//
// Checked against the last replies of eight real transcripts (November 29, 2026): wrap-up reports open with
// "The wrap-up is done: …", pause notes end with "questions for you:" and a numbered list, and a reply that
// offers choices ends with the list itself.

const DONE_MAX = 280;
const ITEM_MAX = 140;
const ITEMS_MAX = 5;

// A label that names what comes next: "Next steps", "Open item, for you to …", "two questions for you",
// "Options", "To do", "Decide".
const NEXT = /\b(next|open items?|for you|your turn|to[- ]do|questions?|decide|decision|choose|options?|pending)\b/i;
const ITEM = /^(\d+[.)]|[a-z][.)]|[-*•])\s+(.*)$/i;

// Cuts text at a sentence end (or a word) under max characters.
function cut(text, max) {
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  const stop = Math.max(head.lastIndexOf('. '), head.lastIndexOf('? '), head.lastIndexOf(': '));
  if (stop > max / 2) return head.slice(0, stop + 1);
  const space = head.lastIndexOf(' ');
  return `${head.slice(0, space > 0 ? space : max).replace(/[\s,;:]+$/, '')}…`;
}

// The reply as blocks split on blank lines, with code blocks, tables, and rules left out.
function blocks(text) {
  const out = [];
  let cur = [];
  let fence = false;
  const flush = () => { if (cur.length) out.push(cur); cur = []; };
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd();
    if (/^\s*(```|~~~)/.test(line)) { fence = !fence; flush(); continue; }
    if (fence || /^\s*\|/.test(line) || /^\s*([-*_])\1{2,}\s*$/.test(line)) { flush(); continue; }
    if (!line.trim()) { flush(); continue; }
    cur.push(line);
  }
  flush();
  return out;
}

const isItem = (line) => ITEM.test(line.trim()) && !/^\s{2,}/.test(line);
const plain = (line) => line.replace(/^#+\s*/, '').trim();

// A line that leads into what comes next, as { label, rest }: a heading, a bold label ("**Next:** …"), or a
// line that ends with a colon. rest is any text after the label on the same line.
function lead(line) {
  const t = plain(line.trim().replace(ITEM, '$2'));
  const bold = t.match(/^\*\*(.+?)\*\*:?\s*(.*)$/);
  if (bold && NEXT.test(bold[1])) return { label: bold[1].replace(/:$/, ''), rest: bold[2] };
  if (/^#/.test(line.trim()) && NEXT.test(t)) return { label: t, rest: '' };
  if (/:$/.test(t) && NEXT.test(t)) return { label: t.replace(/:$/, '').replace(/\*\*/g, ''), rest: '' };
  return null;
}

// The top-level items of the list that starts at lines[i], each cut short.
function itemsFrom(lines, i) {
  const items = [];
  for (let j = i; j < lines.length && items.length < ITEMS_MAX; j++) {
    if (/^\s{2,}/.test(lines[j])) continue; // a sub-item
    const m = lines[j].trim().match(ITEM);
    if (!m) break;
    items.push(cut(m[2].trim(), ITEM_MAX));
  }
  return items;
}

// { done, next: { label, items } } from a reply's text, or null.
function summarize(text) {
  if (!text || typeof text !== 'string') return null;
  const bs = blocks(text);
  const first = bs.find((b) => !isItem(b[0]) && !/^#/.test(b[0].trim()));
  let done = first ? cut(first.map((l) => l.trim()).join(' '), DONE_MAX) : null;

  // The last line that leads into next steps, with the list under it or the text after its label.
  const lines = bs.flatMap((b) => [...b, '']);
  let next = null;
  for (let i = lines.length - 1; i >= 0 && !next; i--) {
    const l = lines[i] && lead(lines[i]);
    if (!l) continue;
    let j = i + 1;
    if (!lines[j]) j++; // a blank line between the label and its list
    const items = itemsFrom(lines, j);
    if (items.length) next = { label: cut(l.label, ITEM_MAX), items };
    else if (l.rest) next = { label: cut(l.label, ITEM_MAX), items: [cut(l.rest, ITEM_MAX)] };
  }
  // Else a list that ends the reply after a line that asks or leads into it (the choices it offers), or a
  // last paragraph that asks something. A closing list with no such line (a wrap-up's "Not committed") is
  // not a next step.
  if (!next) {
    const last = bs[bs.length - 1];
    const before = bs[bs.length - 2];
    const intro = before && /[:?]$/.test(before[before.length - 1]) ? before.map((l) => l.trim()).join(' ').replace(/\*\*/g, '') : null;
    if (last && intro && isItem(last[0])) {
      next = { label: cut(intro.replace(/:$/, ''), ITEM_MAX * 2), items: itemsFrom(last, 0) };
    } else if (last && last !== first && /\?\s*$/.test(last.join(' '))) {
      next = { label: 'Question', items: [cut(last.join(' '), ITEM_MAX * 2)] };
    }
  }
  if (done && next && done.startsWith(next.label)) done = null;
  return done || next ? { done, next } : null;
}

module.exports = { summarize, cut, blocks };
