// Pause notes: the handoff a `/pause` command writes so a later `/restart` can pick the work up. Claude Code
// keeps none of this; it is Chester's own command (~/.claude/commands/pause.md), which writes the note to
// ~/.claude/pause-state/<slug>.md, where <slug> is the project folder (its git root) with every character
// other than a letter or digit turned into "-" (~/.claude/scripts/pause-path.sh). `/restart` deletes a note it
// has finished with, so a note that is there marks work set aside in that folder.
const fs = require('fs');
const path = require('path');

const slug = (root) => String(root).replace(/[^a-zA-Z0-9]/g, '-');
const fileFor = (dir, root) => path.join(dir, `${slug(root)}.md`);
const NOTE_MAX = 200 * 1024;

// The note's task in one line: the first paragraph under "## Task", else its title without "Pause:".
function taskLine(text) {
  const lines = String(text).split('\n');
  const at = lines.findIndex((l) => /^##\s+Task\b/i.test(l));
  if (at >= 0) {
    const para = [];
    for (const l of lines.slice(at + 1)) {
      if (/^#/.test(l) || (!l.trim() && para.length)) break;
      if (l.trim()) para.push(l.trim());
    }
    if (para.length) return cut(para.join(' '));
  }
  const title = lines.find((l) => /^#\s/.test(l));
  return title ? cut(title.replace(/^#\s+/, '').replace(/^Pause( state)?:?\s*/i, '')) : 'A pause note, with no task line.';
}
const cut = (t, n = 240) => (t.length > n ? `${t.slice(0, n)}…` : t);

// { at, task } for the note of the project at `root`, or null when there is none.
function note(dir, root) {
  if (!root) return null;
  try {
    const f = fileFor(dir, root);
    const { mtimeMs } = fs.statSync(f);
    return { at: mtimeMs, task: taskLine(fs.readFileSync(f, 'utf8').slice(0, NOTE_MAX)) };
  } catch { return null; }
}

// The whole note (up to 200 KB) with its time, or null.
function read(dir, root) {
  if (!root) return null;
  try {
    const f = fileFor(dir, root);
    const text = fs.readFileSync(f, 'utf8');
    return { at: fs.statSync(f).mtimeMs, text: text.length > NOTE_MAX ? `${text.slice(0, NOTE_MAX)}\n\n[cut at 200 KB]` : text };
  } catch { return null; }
}

module.exports = { slug, fileFor, taskLine, note, read, NOTE_MAX };
