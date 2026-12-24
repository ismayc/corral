// Renames a project's folder and what Claude Code keys by its path, for the Mac page's "Rename space…".
// Asked for on December 24, 2026 ("Let me rename a space"; Chester chose the label and the folder both, built
// into Corral, with the GitHub repo as a choice in the dialog). The steps follow rename-project.py
// (~/.claude/scripts, December 5, 2026), which moved arlo-root to arlo-dashboard: Claude Code finds a
// project's memory and conversations by a folder in ~/.claude/projects named after the path, and its trust
// and tool settings by the path in ~/.claude.json, so both move with the folder or the project loses them.
const fs = require('fs');
const path = require('path');

// A folder name: letters, digits, dots, dashes, and underscores, starting with a letter or digit.
const NAME_OK = /^[A-Za-z0-9][\w.-]{0,99}$/;

// Claude Code's folder name for a project path: every character that is not a letter or digit becomes '-'.
const slug = (p) => String(p).replace(/[^A-Za-z0-9]/g, '-');

// The cwd of the first conversation line that has one, among the first 40 lines of each transcript.
function firstCwd(dir) {
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.jsonl')); } catch { return null; }
  for (const n of names) {
    let text = '';
    try {
      const fd = fs.openSync(path.join(dir, n), 'r');
      const buf = Buffer.alloc(256 * 1024);
      text = buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, 0)).toString('utf8');
      fs.closeSync(fd);
    } catch { continue; }
    for (const line of text.split('\n').slice(0, 40)) {
      const m = line.match(/"cwd":"((?:[^"\\]|\\.)*)"/);
      if (m) { try { return JSON.parse(`"${m[1]}"`); } catch { return m[1]; } }
    }
  }
  return null;
}

// The ~/.claude/projects folders of a project: its own, one with a ".<16 hex>" suffix (Claude Code adds one
// to a long name), and those of its sub-folders. A folder for /repos/name-2 starts the same as one for
// /repos/name/sub ('-' stands for both), so a longer one counts only when its conversations ran inside the project.
function projectDirs(projectsDir, root) {
  const base = slug(root);
  let names = [];
  try { names = fs.readdirSync(projectsDir); } catch { return []; }
  return names.filter((n) => {
    if (!n.startsWith(base)) return false;
    const rest = n.slice(base.length);
    if (!rest || /^\.[0-9a-f]{16}$/.test(rest)) return true;
    const cwd = rest.startsWith('-') ? firstCwd(path.join(projectsDir, n)) : null;
    return Boolean(cwd && cwd.startsWith(`${root}/`));
  }).sort().map((n) => ({ name: n, rest: n.slice(base.length) }));
}

// Moves those folders to the new path's names. A folder that is there already (a session started in the new
// folder made it) gets the old one's files merged in; a file with the same name stays in the old folder.
function moveProjectDirs(projectsDir, from, to) {
  const target = slug(to);
  const moved = [];
  for (const { name, rest } of projectDirs(projectsDir, from)) {
    const src = path.join(projectsDir, name);
    const dest = path.join(projectsDir, target + rest);
    if (!fs.existsSync(dest)) { fs.renameSync(src, dest); moved.push(path.basename(dest)); continue; }
    let left = 0;
    const merge = (a, b) => {
      for (const item of fs.readdirSync(a)) {
        const s = path.join(a, item);
        const d = path.join(b, item);
        if (!fs.existsSync(d)) fs.renameSync(s, d);
        else if (fs.statSync(s).isDirectory() && fs.statSync(d).isDirectory()) merge(s, d);
        else left++;
      }
    };
    merge(src, dest);
    if (left) moved.push(`${path.basename(dest)} (merged; ${left} file${left === 1 ? '' : 's'} with the same name stayed in ${name})`);
    else { fs.rmSync(src, { recursive: true, force: true }); moved.push(`${path.basename(dest)} (merged)`); }
  }
  return moved;
}

// Moves the project's entries in ~/.claude.json (its own path and those under it) to the new path. Other
// Claude Code sessions rewrite this whole file, so the write is atomic and keeps the file's mode.
function moveClaudeJson(file, from, to) {
  let d;
  try { d = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return 0; }
  const projects = d?.projects;
  if (!projects || typeof projects !== 'object') return 0;
  const keys = Object.keys(projects).filter((k) => k === from || k.startsWith(`${from}/`));
  for (const k of keys) {
    const n = to + k.slice(from.length);
    if (!Object.hasOwn(projects, n)) projects[n] = projects[k];
    delete projects[k];
  }
  if (keys.length) {
    const tmp = `${file}.corral-rename.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(d, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }
  return keys.length;
}

// The owner and name of a GitHub remote URL (https or ssh), or null.
function githubOf(url) {
  const m = String(url || '').trim().match(/github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/);
  return m ? { owner: m[1], repo: m[2] } : null;
}
// The same URL with the repo's new name.
function renamedUrl(url, repo, name) {
  return String(url).trim().replace(new RegExp(`${repo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\.git)?/?$`), (_, git) => name + (git || ''));
}

// True when the folder's .venv names the old path (a moved venv's scripts still point there).
function venvNamesPath(root, old) {
  for (const f of ['.venv/pyvenv.cfg', '.venv/bin/activate']) {
    try { if (fs.readFileSync(path.join(root, f), 'utf8').includes(old)) return true; } catch {}
  }
  return false;
}

module.exports = { NAME_OK, slug, firstCwd, projectDirs, moveProjectDirs, moveClaudeJson, githubOf, renamedUrl, venvNamesPath };
