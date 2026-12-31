// Claude Code's card for a call that auto mode blocked, read from a window's screen. When a turn ends with a
// blocked call as its last one, Claude Code 2.1.358 asks about it in a card over the input box (captured
// December 31, 2026 in a Corral window; the session file says only "shell" or "idle", and no hook fires):
//   ╭ Run anyway? Auto mode blocked it: Undermining Oversight
//   │ Claude says: Push the two moderndive commits and list CI runs
//   │ │ cd ~/repos/... && git push ...
//   ╰ ctrl+x y this session · ctrl+x o once · ctrl+x d deny · Learn more
// The input box under it stays live. The keys in its last line answer it. Before this, Chester could answer it
// only in the terminal or the Claude app. Corral gives it as one question of tap answers (public/choices.js),
// with the key letters as the options' keys, and types Ctrl+X and the letter.
const crypto = require('crypto');

const TOP = /^\s*╭\s?(.*)$/;
const SIDE = /^\s*│\s?(.*)$/;
const FOOT = /^\s*╰\s?(.*\bctrl\+x [a-z]\b.*)$/;
const KEY = /ctrl\+x ([a-z]) ([^·]+)/g;
const TEXT_MAX = 1200;
const LABELS = { once: 'Once', 'this session': 'For this session', deny: 'Deny' };
const ORDER = ['o', 'y', 'd'];
const rank = (k) => ORDER.indexOf(k) + 1 || 9; // a key Corral does not know goes last

// { key, kind: 'blocked', questions: [{ n: '1', text, options: [{ key, text }] }] } from a screen's lines, or null.
function parse(lines) {
  if (!Array.isArray(lines)) return null;
  // The card sits right over the input box: its foot is the last line before the box's rule.
  const rule = lines.findLastIndex((l) => /^\s*─{20,}\s*$/.test(l));
  const boxTop = lines.slice(0, rule).findLastIndex((l) => /^\s*─{20,}\s*$/.test(l));
  if (boxTop < 0) return null;
  let foot = boxTop - 1;
  while (foot >= 0 && !lines[foot].trim()) foot--;
  const fm = lines[foot]?.match(FOOT);
  if (!fm) return null;
  const options = [...fm[1].matchAll(KEY)].map((m) => ({ key: m[1], text: LABELS[m[2].trim()] || m[2].trim() }))
    .sort((a, b) => rank(a.key) - rank(b.key));
  if (!options.some((o) => o.key === 'd')) return null;
  let top = foot - 1;
  while (top >= 0 && foot - top < 40 && SIDE.test(lines[top])) top--;
  const head = lines[top]?.match(TOP);
  if (!head || !/auto mode/i.test(head[1])) return null;
  const body = lines.slice(top + 1, foot).map((l) => l.match(SIDE)[1]);
  const says = body.filter((l) => !/^│/.test(l)).map((l) => l.trim()).join(' ');
  const command = body.filter((l) => /^│/.test(l)).map((l) => l.replace(/^│\s?/, '').trim()).join(' ');
  let text = [head[1].trim(), says, command].filter(Boolean).join('\n');
  if (text.length > TEXT_MAX) text = `${text.slice(0, TEXT_MAX - 1)}…`;
  const key = crypto.createHash('sha256').update(lines.slice(top, foot + 1).join('\n')).digest('base64url').slice(0, 16);
  return { key, kind: 'blocked', questions: [{ n: '1', text, options }] };
}

module.exports = { parse };
