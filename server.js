#!/usr/bin/env node
// Corral: a local HTML terminal workspace that sits beside herdr.
// Owns real PTYs (node-pty), streams them to xterm.js over WebSocket, and reads
// herdr's workspace list from `herdr api snapshot` to populate the sidebar.
// Binds to 127.0.0.1 only. A shell is remote code execution, so every request
// is checked for a loopback Host header and every mutation or socket upgrade
// for a loopback Origin (blocks DNS rebinding and cross-site requests).
// Other devices can reach it only through `tailscale serve`, which forwards
// to loopback; those requests must name this Mac's tailnet host and carry an
// allowed Tailscale login (see tailnetAccess below).

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
// Called through the module object (cp.execFile, not a destructured execFile) so tests can stand in for it.
const cp = require('child_process');
require('./lib/node-version').assertNode(process.versions.node); // before node-pty, which needs Node 24
const pty = require('node-pty');
const { WebSocketServer } = require('ws');
const { BoundedMap } = require('./lib/bounded-map');
const logcap = require('./lib/logcap');
const spaceUseLib = require('./lib/spaceuse');
const spaceLinks = require('./lib/spacelinks');
const usage = require('./lib/usage');
const limits = require('./lib/limits');
const weeklyLib = require('./lib/weekly');
const history = require('./lib/history');
const queueLib = require('./lib/queue');
const autoGoLib = require('./lib/autogo');
const limitGoLib = require('./lib/limitgo');
const etaLib = require('./lib/eta');
const untilLib = require('./lib/until');
const ntfyLib = require('./lib/ntfy');
const jobsLib = require('./lib/jobs');
const alertsLib = require('./lib/alerts');
const asksLib = require('./lib/asks');
const batteryLib = require('./lib/battery');
const hooksLib = require('./lib/hooks');
const { createAskStore } = require('./lib/hookask');
const transcriptsLib = require('./lib/transcripts');
const renameLib = require('./lib/rename');
const pauseLib = require('./lib/pause');
const webpush = require('./lib/webpush');
const { summarize } = require('./lib/summary');
const choicesLib = require('./lib/choices');
const blockedLib = require('./lib/blocked');

const HOST = '127.0.0.1';
const PORT = Number(process.env.CORRAL_PORT || process.env.WEBTERM_PORT || 8777);
const SCROLLBACK_BYTES = 256 * 1024;
// herdr's installer puts it in ~/.local/bin, which is often not on PATH; otherwise rely on PATH.
const HERDR = process.env.HERDR_BIN
  || (fs.existsSync(path.join(os.homedir(), '.local/bin/herdr')) ? path.join(os.homedir(), '.local/bin/herdr') : 'herdr');
const PUBLIC = path.join(__dirname, 'public');
const VENDOR = {
  '/vendor/xterm.js': 'node_modules/@xterm/xterm/lib/xterm.js',
  '/vendor/xterm.css': 'node_modules/@xterm/xterm/css/xterm.css',
  '/vendor/addon-fit.js': 'node_modules/@xterm/addon-fit/lib/addon-fit.js',
  '/vendor/addon-web-links.js': 'node_modules/@xterm/addon-web-links/lib/addon-web-links.js',
  '/vendor/addon-search.js': 'node_modules/@xterm/addon-search/lib/addon-search.js',
};
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

const allowedHosts = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
const allowedOrigins = new Set([`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`]);

// Tailnet access. `tailscale serve --bg --https=8443 http://127.0.0.1:8777` makes Corral reachable from
// the user's own devices at https://<this Mac>.<tailnet>.ts.net:8443, still over loopback here.
// Tailscale serve adds Tailscale-User-Login to every request it forwards and replaces any value the
// client sent; a Funnel (public) request has none. So a request is accepted through the tailnet name
// only when that login is allowed: by default, the login that owns this Mac in Tailscale.
const TS_PORT = Number(process.env.CORRAL_TAILSCALE_PORT || 8443);
const TS_BIN = ['/usr/local/bin/tailscale', '/opt/homebrew/bin/tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale']
  .find((p) => fs.existsSync(p)) || null;
let tailnet = null; // {host, origin, url, logins:Set, machine}
// Why Tailscale on this Mac cannot carry the tailnet right now ('off', 'stopped', or 'logged-out'), or
// null. The refusal page names it, so the phone says what to fix on the Mac instead of "bad host".
let tailnetTrouble = null;
const TROUBLE_LOG = {
  off: 'Tailscale is not running on this Mac',
  stopped: 'Tailscale is turned off on this Mac',
  'logged-out': 'Tailscale on this Mac is logged out; sign in from its menu bar icon',
};

function noteTrouble(next) {
  if (next && next !== tailnetTrouble) console.log(`tailnet access: ${TROUBLE_LOG[next]}`);
  tailnetTrouble = next;
}

function detectTailnet() {
  if (process.env.CORRAL_TAILSCALE === '0' || !TS_BIN) return;
  cp.execFile(TS_BIN, ['status', '--json'], { timeout: 5000, maxBuffer: 4 * 1024 * 1024 }, (err, out) => {
    if (err) return noteTrouble('off');
    try {
      const d = JSON.parse(out);
      const name = String(d.Self?.DNSName || '').replace(/\.$/, '');
      const owner = d.User?.[d.Self?.UserID]?.LoginName;
      // A logged-out Tailscale can still report BackendState "Running"; its status then has no users.
      noteTrouble(d.BackendState === 'Stopped' ? 'stopped' : d.BackendState === 'NeedsLogin' || !owner ? 'logged-out' : null);
      const extra = (process.env.CORRAL_TAILSCALE_USERS || '').split(',').map((s) => s.trim()).filter(Boolean);
      const logins = new Set(extra.length ? extra : owner ? [owner] : []);
      if (!/^[a-z0-9.-]+\.ts\.net$/i.test(name) || !logins.size) return;
      const host = `${name}:${TS_PORT}`.toLowerCase();
      const next = { host, origin: `https://${host}`, url: `https://${host}/`, logins, machine: d.Self?.HostName || name, served: false };
      // Whether `tailscale serve` actually forwards that address here; only then is the link offered.
      cp.execFile(TS_BIN, ['serve', 'status', '--json'], { timeout: 5000 }, (err2, out2) => {
        try {
          const proxy = JSON.parse(out2).Web?.[host]?.Handlers?.['/']?.Proxy || '';
          next.served = !err2 && /^(http:\/\/)?(127\.0\.0\.1|localhost):(\d+)\/?$/.test(proxy) && Number(proxy.match(/:(\d+)\/?$/)[1]) === PORT;
        } catch {}
        if (!tailnet || tailnet.host !== next.host || tailnet.served !== next.served) {
          console.log(`tailnet access: ${next.url} for ${[...logins].join(', ')}${next.served ? '' : ` (not served yet: tailscale serve --bg --https=${TS_PORT} http://127.0.0.1:${PORT})`}`);
        }
        tailnet = next;
      });
    } catch {}
  });
}

// Classifies a request: {local:true} from this Mac, {remote:true, login} through the tailnet, or null.
function requestAccess(req) {
  const host = (req.headers.host || '').toLowerCase();
  if (allowedHosts.has(host)) return { local: true, origins: allowedOrigins };
  const login = String(req.headers['tailscale-user-login'] || '');
  if (tailnet && host === tailnet.host && tailnet.logins.has(login)) return { remote: true, login, origins: new Set([tailnet.origin]) };
  // An iPhone widget may fetch only port 443, so `tailscale serve --https=443 --set-path /corral-overview
  // http://127.0.0.1:8777/api/overview` forwards that one read under the bare tailnet name. Only that GET
  // is let in there: every other path and method still needs the Corral port.
  // The widget's buttons go the same way: `tailscale serve --https=443 --set-path /corral-act
  // http://127.0.0.1:8777/api/act` forwards POST /api/act/<code>, which only a valid one-time code can use.
  const bare = tailnet && host === tailnet.host.replace(/:\d+$/, '');
  const path = (req.url || '').split('?')[0];
  const widgetRead = req.method === 'GET' && path === '/api/overview';
  const widgetButton = req.method === 'POST' && /^\/api\/act\/[0-9a-f]{32}$/.test(path);
  if (bare && (widgetRead || widgetButton) && tailnet.logins.has(login)) return { remote: true, login, origins: new Set() };
  return null;
}

// For a refused request that came in through a tailnet name, what went wrong and how to fix it, as
// {title, fix, link?}. Any other host (a rebinding attempt, say) gets null and a bare "bad host".
function refusalReason(req) {
  const host = (req.headers.host || '').toLowerCase();
  if (!/^[a-z0-9.-]+\.ts\.net(:\d+)?$/.test(host)) return null;
  const mac = tailnet?.machine || 'the Mac';
  const back = 'Corral checks again every minute, and this page reloads itself until it opens.';
  if (tailnetTrouble === 'off') return { title: `Tailscale is not running on ${mac}`, fix: `Open the Tailscale app on the Mac and connect. ${back}` };
  if (tailnetTrouble === 'stopped') return { title: `Tailscale is turned off on ${mac}`, fix: `Click the Tailscale icon in the Mac's menu bar and connect. ${back}` };
  if (tailnetTrouble === 'logged-out') return { title: `Tailscale on ${mac} is logged out`, fix: `Click the Tailscale icon in the Mac's menu bar and log in. ${back}` };
  if (!tailnet) return { title: "Corral has not found this Mac's Tailscale address yet", fix: `If this page stays, look for a "tailnet access" line in ~/.local/share/corral/server.log on the Mac. ${back}` };
  if (host !== tailnet.host) return { title: 'Corral answers at a different address', fix: `Open ${tailnet.url} instead.`, link: tailnet.url };
  const login = String(req.headers['tailscale-user-login'] || '');
  if (!login) return { title: 'Corral opens only from devices signed in to your tailnet', fix: 'This request had no Tailscale login (a Tailscale Funnel request has none). Open Corral from a device signed in to Tailscale.' };
  return { title: `${login} is not allowed to open Corral`, fix: 'Sign in to Tailscale on this device as the Mac\'s owner, or add this login to CORRAL_TAILSCALE_USERS on the Mac and restart Corral.' };
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function refusalPage(why) {
  const link = why.link ? `<p><a href="${esc(why.link)}">${esc(why.link)}</a></p>` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
${why.link ? '' : '<meta http-equiv="refresh" content="30">'}<title>Corral: ${esc(why.title)}</title>
<style>:root{color-scheme:light dark;--bg:#fafaf7;--fg:#1d1d1b;--muted:#5d5d58}@media (prefers-color-scheme:dark){:root{--bg:#161615;--fg:#ecece6;--muted:#a3a39b}}
body{margin:0;background:var(--bg);color:var(--fg);font:17px/1.5 -apple-system,system-ui,sans-serif}main{max-width:32rem;padding:3rem 16px}h1{font-size:1.3rem;line-height:1.3}p{color:var(--muted)}a{color:inherit}</style>
</head><body><main><h1>${esc(why.title)}</h1><p>${esc(why.fix)}</p>${link}</main></body></html>`;
}

const TMUX = ['/opt/homebrew/bin/tmux', '/usr/local/bin/tmux', '/usr/bin/tmux'].find((p) => fs.existsSync(p)) || null;
// Before the rename the tmux server used the socket name 'webterm'. If it still holds sessions,
// keep using it so those shells stay reachable; otherwise use 'corral'.
function legacyTmuxInUse() {
  if (!TMUX) return false;
  try {
    return cp.execFileSync(TMUX, ['-L', 'webterm', 'list-sessions', '-F', '#{session_name}'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] })
      .split('\n').some((n) => n.startsWith('wt-'));
  } catch { return false; }
}
const TMUX_SOCKET = process.env.CORRAL_TMUX_SOCKET || process.env.WEBTERM_TMUX_SOCKET || (legacyTmuxInUse() ? 'webterm' : 'corral');
const TMUX_CONF = path.join(__dirname, 'corral.tmux.conf');
const SESSION_PREFIX = 'wt-'; // internal tmux session name prefix; kept so existing sessions are adopted

/** @type {Map<string, {id:string,pty:any,buf:string,clients:Set<any>,cwd:string,label:string,exited:boolean,created:number,tmux:boolean}>} */
const sessions = new Map();
let counter = 0;

// This server may be started from inside a Claude Code session or a herdr pane. Their
// per-session variables (including a messaging token) must not leak into the shells it spawns:
// a Claude Code started there would think it is a child of that session, and a HERDR_PANE_ID
// would make herdr attribute its state to the wrong pane. TMUX would break nested attach.
const LEAKY_ENV = /^(CLAUDECODE|CLAUDE_CODE_.*|CLAUDE_PID|CLAUDE_EFFORT|HERDR_.*|TMUX|TMUX_PANE)$/;
// Started from the Dock launcher, the server has no LANG at all. A tmux client without a UTF-8 locale
// draws every non-ASCII character as "_", so Claude Code's symbols and context bar turn into underscores.
function cleanEnv(extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!LEAKY_ENV.test(k)) env[k] = v;
  if (!env.LC_ALL && !env.LC_CTYPE && !env.LANG) env.LANG = 'en_US.UTF-8';
  return { ...env, ...extra };
}

// Runs tmux on the dedicated socket, so the user's own tmux server is never touched. The first call
// starts the tmux server, which keeps that call's working folder for its whole life; home is used so
// it never holds a folder that may later be moved or deleted (such as this repo).
function tmux(...args) {
  return cp.execFileSync(TMUX, ['-L', TMUX_SOCKET, ...args], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'], env: cleanEnv(), cwd: os.homedir() });
}

// A tmux server started by an earlier run keeps the polluted variables in its global environment
// and hands them to new sessions, so remove them from it too.
function scrubTmuxEnv() {
  if (!TMUX) return;
  for (const k of Object.keys(process.env)) if (LEAKY_ENV.test(k)) { try { tmux('set-environment', '-gu', k); } catch { return; } }
}

// Optional program to start in a new window. A fixed list: the browser can only pick a name,
// never supply a command. The shell stays open after the program exits.
const AGENTS = { claude: 'claude', 'claude-continue': 'claude --continue' };
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
// `resume` comes only from Corral's own restore file, after resumableId() has checked it.
// `prompt` is an opening message for Claude Code, given on its command line (a tool such as
// mail-triager starts a window with the task already stated).
// Once start() has written Corral's hook settings (lib/hooks.js), each claude gets them with --settings.
function programFor(agent, resume, prompt) {
  let program = resume ? `claude --resume ${resume}` : AGENTS[agent] || null;
  if (program && hooksOn) program = program.replace(/^claude\b/, `claude --settings ${shq(HOOKS_SETTINGS)}`);
  return program && prompt ? `${program} ${shq(prompt)}` : program;
}
// The program runs in an interactive login shell (-lic), the shell a terminal gives, so it gets the PATH
// the user's startup files build. A login shell alone (-lc) reads only .zprofile, not .zshrc, which is
// where ~/.local/bin (claude) and nvm join PATH here. Started from the Dock or by launchd, the server
// and its tmux server have a bare PATH, and with -lc every window restored after the November 1, 2026
// reboot read "zsh:1: command not found: claude". Started from a terminal, the full PATH was inherited
// and hid the gap.
const SHELL_FLAGS = '-lic';
function startCommand(agent, resume, prompt) {
  const shell = process.env.SHELL || '/bin/zsh';
  const program = programFor(agent, resume, prompt);
  if (!program) return { shell, command: null };
  return { shell, command: `${shell} ${SHELL_FLAGS} ${shq(`${program}; exec ${shell} -l`)}` };
}

// An opening prompt from a request: one line of printable text, at most PROMPT_MAX characters.
const PROMPT_MAX = 4000;
function cleanPrompt(v) {
  if (typeof v !== 'string') return null;
  const text = v.replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, PROMPT_MAX) : null;
}

// Types a prompt into the Claude Code already running in a window, as if at the keyboard. Refused
// when the window has no Claude Code (a shell would run the text as a command) or Claude is waiting
// on a prompt or dialog of its own, where typed text would answer that instead.
function typePrompt(s, prompt) {
  if (!s.tmux) return { status: 409, error: 'this window has no tmux session' };
  const c = windowClaude(s);
  if (!c) return { status: 409, error: 'no Claude Code is running in that window' };
  if (c.waitingFor) return { status: 409, error: `Claude is waiting on a ${c.waitingFor} in that window; answer it first` };
  tmux('send-keys', '-t', SESSION_PREFIX + s.id, '-l', prompt);
  tmux('send-keys', '-t', SESSION_PREFIX + s.id, 'Enter');
  return { status: 200, typed: true };
}

// Starts the process that feeds the browser: a plain login shell, or a tmux attach client.
function attachPty(id, dir, useTmux, agent, resume, prompt) {
  const env = cleanEnv({ TERM: 'xterm-256color', COLORTERM: 'truecolor', CORRAL_SESSION: id });
  const shell = process.env.SHELL || '/bin/zsh';
  const program = programFor(agent, resume, prompt);
  const [file, args] = useTmux
    ? [TMUX, ['-u', '-L', TMUX_SOCKET, 'attach-session', '-t', SESSION_PREFIX + id]]
    : program ? [shell, [SHELL_FLAGS, `${program}; exec ${shell} -l`]] : [shell, ['-l']];
  return pty.spawn(file, args, { name: 'xterm-256color', cols: 100, rows: 30, cwd: dir, env });
}

// The terminal modes (DEC private modes: mouse reporting, the alternate screen, bracketed paste, and so on)
// set by output trimmed off the front of a window's replay. tmux sets them once, when its client attaches,
// so after a day of output they are gone from the replay, and a page joining then never turned mouse
// reporting on: the wheel scrolled the browser's own empty scrollback instead of reaching Claude Code.
function noteModes(modes, text) {
  for (const m of text.matchAll(/\x1b\[\?([\d;]+)([hl])/g)) for (const n of m[1].split(';')) if (n) modes.set(n, m[2]);
}
// Sets those modes again ahead of the replay. The screen switches come first, since they clear the screen.
function modePrefix(modes) {
  const screen = (n) => (['47', '1047', '1049'].includes(n) ? 0 : 1);
  return [...modes].sort(([a], [b]) => screen(a) - screen(b)).map(([n, v]) => `\x1b[?${n}${v}`).join('');
}

function register(id, dir, label, created, useTmux, space, agent, resume, prompt) {
  const s = {
    id, pty: null, buf: '', modes: new Map(), clients: new Set(), cwd: dir, space: space || null,
    label: label || path.basename(dir) || dir, exited: false, created, tmux: useTmux,
  };
  s.pty = attachPty(id, dir, useTmux, agent, resume, prompt);
  s.pty.onData((d) => {
    s.buf += d;
    if (s.buf.length > SCROLLBACK_BYTES) {
      const cut = s.buf.length - SCROLLBACK_BYTES;
      noteModes(s.modes, s.buf.slice(0, cut));
      s.buf = s.buf.slice(cut);
    }
    for (const ws of s.clients) if (ws.readyState === 1) ws.send(d);
  });
  s.pty.onExit(({ exitCode }) => {
    s.exited = true;
    const msg = `\r\n\x1b[2m[${useTmux ? 'tmux session ended' : 'process exited'}, code ${exitCode}]\x1b[0m\r\n`;
    s.buf += msg;
    for (const ws of s.clients) if (ws.readyState === 1) ws.send(msg);
    saveBackupSoon();
  });
  sessions.set(id, s);
  return s;
}

function createSession(cwd, label, space, agent, resume, prompt) {
  const dir = cwd && fs.existsSync(cwd) && fs.statSync(cwd).isDirectory() ? cwd : os.homedir();
  const id = `s${Date.now().toString(36)}${(counter++).toString(36)}`;
  const name = label || path.basename(dir) || dir;
  if (TMUX) {
    const { shell, command } = startCommand(agent, resume, prompt);
    // tmux 3.7c ignores -c when its server's own working folder has been deleted: the pane starts in the
    // deleted folder and every command there fails. So the pane also changes into the folder itself,
    // falling back to home, before starting the shell. zsh -f (no startup files) is used where it exists
    // because sh prints a "shell-init: getcwd" warning when it starts in a deleted folder.
    const wrap = fs.existsSync('/bin/zsh') ? ['/bin/zsh', '-fc'] : ['/bin/sh', '-c'];
    const inDir = [...wrap, 'cd -- "$1" 2>/dev/null || cd; shift; exec "$@"', 'corral', dir];
    tmux('new-session', '-d', '-s', SESSION_PREFIX + id, '-c', dir, '-x', '100', '-y', '30',
      ...inDir, ...(command ? ['/bin/sh', '-c', command] : [shell, '-l']));
    tmux('source-file', TMUX_CONF);
    tmux('set-option', '-t', SESSION_PREFIX + id, '@corral_label', name);
    if (space) tmux('set-option', '-t', SESSION_PREFIX + id, '@corral_space', String(space));
  }
  const s = register(id, dir, name, Date.now(), Boolean(TMUX), space, agent, resume, prompt);
  saveBackupSoon();
  setTimeout(saveBackupSoon, 8000).unref(); // by then Claude Code has written its session file
  return s;
}

// After a server restart, tmux sessions from the previous run are still alive. Reattach to them.
function adoptSessions() {
  if (!TMUX) return;
  let out = '';
  try {
    out = tmux('list-sessions', '-F', '#{session_name}\t#{session_created}\t#{session_path}\t#{?#{@corral_label},#{@corral_label},#{@webterm_label}}\t#{?#{@corral_space},#{@corral_space},#{@webterm_space}}\t#{@corral_remote}');
  } catch { return; } // no tmux server running means nothing to adopt
  for (const line of out.split('\n')) {
    const [name, created, dir, label, space, remote] = line.split('\t');
    if (!name || !name.startsWith(SESSION_PREFIX)) continue;
    const id = name.slice(SESSION_PREFIX.length);
    if (!/^[\w-]+$/.test(id) || sessions.has(id)) continue;
    try { register(id, dir && fs.existsSync(dir) ? dir : os.homedir(), label, Number(created) * 1000, true, space).remote = remote === '1'; } catch {}
  }
  if (sessions.size) console.log(`adopted ${sessions.size} tmux session(s)`);
}

function publicSession(s) {
  return { id: s.id, cwd: s.cwd, label: s.label, space: s.space, exited: s.exited, created: s.created, persistent: s.tmux, remote: Boolean(s.remote), summoned: s.summoned || 0,
    lowBattery: s.lowBattery ? { at: s.lowBattery.at, pct: s.lowBattery.pct } : null };
}

// Project ledger: every project folder herdr has ever shown this server, so a closed space
// does not erase the project. Kept outside the repo because it holds local paths.
// "Open" is computed from the latest snapshot; the file stores only what was seen and when.
const DATA_DIR = path.join(os.homedir(), '.local/share/corral');
// The status line helper's cache of the plan's usage limits (lib/limits.js reads it).
const LIMITS_FILE = path.join(os.homedir(), '.claude/cache/statusline-usage/official.json');
// The weekly limit and prompts for each week since the first start, for the /weekly page (lib/weekly.js).
const weekly = weeklyLib.createWeekly({
  quotaFile: path.join(os.homedir(), '.claude/cache/statusline-usage/quota-history.jsonl'),
  historyFile: path.join(os.homedir(), '.claude/history.jsonl'),
  configFile: path.join(os.homedir(), '.claude.json'),
});
const LEGACY_DATA_DIR = path.join(os.homedir(), '.local/share/webterm'); // the data directory before the rename
const LEDGER_FILE = path.join(DATA_DIR, 'projects.json');
// Which herdr spaces are in use, for the /spaces page (lib/spaceuse.js): the prompt history, and the page's own
// file of spaces marked Keep, a row of counts a day, and the spaces closed from the page.
const promptIndex = spaceUseLib.createPromptIndex(path.join(os.homedir(), '.claude/history.jsonl'), os.homedir());
const spaceStore = spaceUseLib.createStore(path.join(DATA_DIR, 'space-use.json'));
const linkCache = new BoundedMap(500); // space root + transcript file -> {size, items}
const SORT_BIN = process.env.CORRAL_SORT_BIN || path.join(__dirname, 'scripts', 'herdr-sort-spaces');
const SKIP_ROOT_PREFIXES = ['/tmp', '/private/tmp', '/var/folders', '/private/var/folders'];
const ledger = new Map(); // root -> {root, label, firstSeen, lastSeen}
let openRoots = new Set();
let ledgerDirty = false;

const skippedRoot = (r) => SKIP_ROOT_PREFIXES.some((p) => r === p || r.startsWith(p + '/'));

function saveLedger() {
  try {
    fs.mkdirSync(path.dirname(LEDGER_FILE), { recursive: true, mode: 0o700 });
    const tmp = `${LEDGER_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, projects: [...ledger.values()] }, null, 1), { mode: 0o600 });
    fs.renameSync(tmp, LEDGER_FILE);
    ledgerDirty = false;
  } catch (e) { console.error('ledger save failed:', e.message); }
}

// Copies the ledger from the pre-rename data directory the first time, leaving the old file in place.
function migrateLegacyData() {
  const old = path.join(LEGACY_DATA_DIR, 'projects.json');
  if (fs.existsSync(LEDGER_FILE) || !fs.existsSync(old)) return;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
    fs.copyFileSync(old, LEDGER_FILE);
    fs.chmodSync(LEDGER_FILE, 0o600);
    console.log('copied the project ledger from the earlier data directory');
  } catch (e) { console.error('ledger migration failed:', e.message); }
}

function loadLedger() {
  migrateLegacyData();
  try {
    const d = JSON.parse(fs.readFileSync(LEDGER_FILE, 'utf8'));
    for (const p of d.projects || []) if (p.root) ledger.set(p.root, p);
    return true;
  } catch { return false; }
}

// First run only: herdr keeps its last few session snapshots, which already name spaces that
// were open earlier today. Add the ones that are not open now as inactive projects.
function seedFromSnapshots() {
  const dir = path.join(os.homedir(), '.config/herdr/session-snapshots');
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort(); } catch { return; }
  for (const f of files) {
    try {
      const at = fs.statSync(path.join(dir, f)).mtimeMs;
      const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      for (const w of d.workspaces || []) {
        const root = w.identity_cwd;
        if (!root || skippedRoot(root)) continue;
        const label = w.custom_name || (root === os.homedir() ? '~' : path.basename(root));
        const e = ledger.get(root);
        if (!e) ledger.set(root, { root, label, firstSeen: at, lastSeen: at });
        else { e.lastSeen = Math.max(e.lastSeen, at); e.label = label; }
      }
    } catch {}
  }
}

function updateLedger(spaces) {
  const now = Date.now();
  const nowOpen = new Set();
  for (const s of spaces) {
    if (!s.root || skippedRoot(s.root)) continue;
    nowOpen.add(s.root);
    let e = ledger.get(s.root);
    if (!e) { e = { root: s.root, label: s.label, firstSeen: now, lastSeen: now }; ledger.set(s.root, e); ledgerDirty = true; }
    else {
      if (e.label !== s.label) { e.label = s.label; ledgerDirty = true; }
      if (!openRoots.has(s.root)) ledgerDirty = true; // came back, or first look after a restart
      e.lastSeen = now;
    }
  }
  for (const r of openRoots) if (!nowOpen.has(r)) ledgerDirty = true; // a space was closed
  openRoots = nowOpen;
  if (ledgerDirty) saveLedger();
}

// A project whose space was closed until a date carries that date (the soonest one), so the Mac page
// shows when it comes back in place of a Forget button.
function ledgerView() {
  const back = new Map();
  for (const i of until.list()) if (i.space && !back.has(i.root)) back.set(i.root, { id: i.id, at: i.at });
  return [...ledger.values()]
    .map((e) => ({ ...e, open: openRoots.has(e.root), exists: fs.existsSync(e.root), ...(back.has(e.root) && { until: back.get(e.root) }) }))
    .sort((a, b) => b.lastSeen - a.lastSeen);
}

// New repos: git repositories made in the repos folder in the last two weeks that herdr has never had a
// space for (so they are not in the ledger either). The sidebar offers to make a space for each, or to
// hide it for good. Older folders without a space are left out: those were most likely kept out on purpose.
const REPOS_DIR = process.env.CORRAL_REPOS || path.join(os.homedir(), 'repos');
const NEW_REPO_DAYS = 14;

// The page that lists every page on the tailnet. Its address lives in a file outside the repo, one line, so it
// is read per request; only an http(s) address counts, and anything else (or no file) means no link.
const HUB_FILE = process.env.CORRAL_HUB_FILE || path.join(os.homedir(), '.config', 'tailnet-hub', 'url');
// The Corral watch page on another Mac (scripts/corral-watch.js), in a file of the same form. The phone keeps
// it, to offer when this Mac cannot be reached.
const WATCH_FILE = process.env.CORRAL_WATCH_FILE || path.join(os.homedir(), '.config', 'corral', 'watch-url');
function urlFile(file) {
  let line = '';
  try { line = fs.readFileSync(file, 'utf8').split('\n')[0].trim(); } catch {}
  return /^https?:\/\/\S+$/i.test(line) ? line : null;
}
const HIDDEN_REPOS_FILE = path.join(DATA_DIR, 'hidden-repos.json');
const hiddenRepos = () => new Set(readJsonFile(HIDDEN_REPOS_FILE)?.roots || []);
function newRepos() {
  let names = [];
  try { names = fs.readdirSync(REPOS_DIR); } catch { return []; }
  const cutoff = Date.now() - NEW_REPO_DAYS * 86400000;
  const hidden = hiddenRepos();
  const out = [];
  for (const name of names) {
    const root = path.join(REPOS_DIR, name);
    if (ledger.has(root) || hidden.has(root) || !fs.existsSync(path.join(root, '.git'))) continue;
    const born = fs.statSync(root).birthtimeMs;
    if (born >= cutoff) out.push({ root, label: name, born });
  }
  return out.sort((a, b) => b.born - a.born);
}
// Other repos: every git repo up to two folders into the repos folder that is not in the ledger and not a
// new repo, hidden ones too. A search on the Mac page lists the matches, so a project that was closed and
// then forgotten (out of the ledger, older than two weeks) can still be found and given a space again.
function otherRepos() {
  const skip = new Set([...ledger.keys(), ...newRepos().map((r) => r.root)]);
  const out = [];
  const look = (dir, depth) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const d of entries) {
      if (!d.isDirectory() || d.name.startsWith('.')) continue;
      const root = path.join(dir, d.name);
      if (!skip.has(root) && fs.existsSync(path.join(root, '.git'))) out.push({ root, label: d.name, rel: path.relative(REPOS_DIR, root) });
      if (depth < 2) look(root, depth + 1);
    }
  };
  look(REPOS_DIR, 1);
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}
function hideRepo(root) {
  writeJson(HIDDEN_REPOS_FILE, { roots: [...hiddenRepos().add(root)] });
}

// Categories: the user's own groups for the sidebar. A space belongs to at most one, keyed by its
// project folder so the grouping survives a space being closed and reopened.
const CATEGORIES_FILE = path.join(DATA_DIR, 'categories.json');
let categories = { version: 1, categories: [], uncatCollapsed: false, assign: {}, todo: [], later: [] };

// Accepts only a well-formed whole document; returns the cleaned copy or null.
function cleanCategories(body) {
  if (!body || !Array.isArray(body.categories) || !body.assign || typeof body.assign !== 'object') return null;
  if (body.categories.length > 60) return null;
  const names = new Set();
  const list = [];
  for (const c of body.categories) {
    const name = typeof c?.name === 'string' ? c.name.trim() : '';
    if (!name || name.length > 40 || names.has(name)) return null;
    names.add(name);
    list.push({ name, collapsed: Boolean(c.collapsed) });
  }
  // fromEntries makes plain own properties, so a folder called "__proto__" cannot touch the prototype.
  const assign = Object.fromEntries(Object.entries(body.assign)
    .filter(([root, name]) => root.length < 1024 && typeof name === 'string' && names.has(name)));
  // TO-DO: project folders to work on next, shown above Open windows. Later: folders to look at another
  // time, shown under Parked windows. Older files have neither; a folder in both stays in TO-DO only.
  const roots = (v) => [...new Set(Array.isArray(v) ? v.filter((r) => typeof r === 'string' && r && r.length < 1024) : [])].slice(0, 200);
  const todo = roots(body.todo);
  const later = roots(body.later).filter((r) => !todo.includes(r));
  return { version: 1, categories: list, uncatCollapsed: Boolean(body.uncatCollapsed), assign, todo, later };
}

function loadCategories() {
  try {
    const d = cleanCategories(JSON.parse(fs.readFileSync(CATEGORIES_FILE, 'utf8')));
    if (d) categories = d;
  } catch {}
}

function saveCategories() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
    const tmp = `${CATEGORIES_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(categories, null, 1), { mode: 0o600 });
    fs.renameSync(tmp, CATEGORIES_FILE);
    return true;
  } catch (e) { console.error('categories save failed:', e.message); return false; }
}

// Quick replies: the phone page's one-tap messages, kept on the Mac so every phone and iPad shows the same list.
// null until a device first saves a list.
const QUICK_FILE = path.join(DATA_DIR, 'quick-replies.json');
const quickReplies = () => readJsonFile(QUICK_FILE)?.replies || null;
// Up to 20 non-empty lines of at most 500 characters, or null for anything else.
function cleanQuick(body) {
  if (!Array.isArray(body?.replies) || !body.replies.every((r) => typeof r === 'string')) return null;
  const replies = body.replies.map((r) => r.trim()).filter(Boolean);
  return replies.length <= 20 && replies.every((r) => r.length <= 500) ? replies : null;
}

// What the pages report going wrong (public/clientlog.js), one JSON object per line. At 5 MB the file moves to
// client-log.jsonl.1, so the two files stay under about 10 MB.
const CLIENT_LOG_FILE = path.join(DATA_DIR, 'client-log.jsonl');
const CLIENT_LOG_MAX_BYTES = 5 * 1024 * 1024;
// An event's kind (at most 40 characters) and up to 12 short fields of plain values; null for anything else.
function cleanClientEvent(e) {
  if (typeof e?.kind !== 'string' || !e.kind || e.kind.length > 40) return null;
  const kept = Object.entries(e).slice(0, 12).filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v));
  return Object.fromEntries(kept.map(([k, v]) => [k.slice(0, 40), typeof v === 'string' ? v.slice(0, 1000) : v]));
}
function appendClientLog(lines) {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  if (fs.statSync(CLIENT_LOG_FILE, { throwIfNoEntry: false })?.size > CLIENT_LOG_MAX_BYTES) fs.renameSync(CLIENT_LOG_FILE, `${CLIENT_LOG_FILE}.1`);
  fs.appendFileSync(CLIENT_LOG_FILE, lines.map((l) => `${JSON.stringify(l)}\n`).join(''), { mode: 0o600 });
}

// Backup of the open windows, so they can be brought back after the tmux server or the Mac restarts.
// open-sessions.json always mirrors what is open now, with the Claude Code conversation running in each
// window. At startup, windows in it that are no longer running move to restore.json, where they wait for
// the Restore button; opening new windows first cannot overwrite them.
const BACKUP_FILE = path.join(DATA_DIR, 'open-sessions.json');
const RESTORE_FILE = path.join(DATA_DIR, 'restore.json');
const CLAUDE_DIR = path.join(os.homedir(), '.claude');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function writeJson(file, data) {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1), { mode: 0o600 });
  fs.renameSync(tmp, file);
}
// Corral's Claude Code hooks (lib/hooks.js): the settings file its windows' claude gets, and where the events go.
const HOOKS_DIR = path.join(DATA_DIR, 'hooks');
const HOOKS_SETTINGS = path.join(DATA_DIR, 'hooks-settings.json');
let hooksOn = false;
const hookLog = hooksLib.createHookLog(HOOKS_DIR);
function installHooks() {
  try {
    writeJson(HOOKS_SETTINGS, hooksLib.settings(process.execPath, path.join(__dirname, 'scripts', 'corral-hook.js'), PORT));
    hooksOn = true;
  } catch (e) {
    console.error('hook settings not written:', e.message);
    hooksOn = false;
  }
  hooksLib.prune(HOOKS_DIR);
  return hooksOn;
}
function readJsonFile(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

// Claude Code's status for one conversation, from the session files of the running instances, or null.
function claudeStatusOf(sessionId) {
  let names = [];
  try { names = fs.readdirSync(path.join(CLAUDE_DIR, 'sessions')).filter((n) => n.endsWith('.json')); } catch { return null; }
  for (const n of names) {
    const d = readJsonFile(path.join(CLAUDE_DIR, 'sessions', n));
    if (d?.sessionId === sessionId) return { status: d.status ?? null, waitingFor: d.status === 'waiting' ? d.waitingFor ?? null : null };
  }
  return null;
}
// Questions that Corral's hook holds open until the pages answer them (lib/hookask.js).
const hookAsks = createAskStore({ statusOf: claudeStatusOf });
// A dialog the pages have answered stays on the screen until the hook prints the answer. For the pages Claude
// is back at work by then; read off the screen, the same question would show a second time.
const settled = (c) => (c && hookAsks.answered(c) ? { ...c, status: 'busy', waitingFor: null } : c);

// Tells the pages to look now instead of at their next status check (every 3 or 4 seconds): on December 21, 2026
// the Mac page's panel opened seconds after the terminal had drawn the question. The pages that ask for it
// (&ev=1 on a window's socket) get a binary message, which no terminal output is. Claude Code runs the hook
// about when it writes the session file and draws the dialog, so this waits for the file, then tells the
// pages twice: at once, and when the dialog is on the screen, which says whether the view cuts it.
const watchers = new Set();
const nudge = () => { for (const ws of watchers) if (ws.readyState === 1) ws.send(Buffer.from('look')); };
const NUDGE_EVERY = 100;
const NUDGE_TRIES = 20;
const NUDGE_AGAIN = 400;
function announceAsk(sessionId, tries = NUDGE_TRIES) {
  if (claudeStatusOf(sessionId)?.waitingFor) {
    nudge();
    setTimeout(nudge, NUDGE_AGAIN).unref();
  } else if (tries > 0) setTimeout(announceAsk, NUDGE_EVERY, sessionId, tries - 1).unref();
}

// Claude Code writes ~/.claude/sessions/<pid>.json for each running instance, naming its conversation.
// The window's Claude is somewhere under the pane's shell, so walk the process tree down from it.
function claudeUnder(rootPid, children) {
  const queue = [rootPid];
  for (let i = 0; i < queue.length && i < 200; i++) {
    const d = readJsonFile(path.join(CLAUDE_DIR, 'sessions', `${queue[i]}.json`));
    if (d && UUID.test(d.sessionId || '') && typeof d.cwd === 'string') {
      // Claude Code 2.1.358 writes "shell" when a turn ends while a background shell it started still runs (a
      // status log on December 31, 2026: busy, then shell at the end of the turn, then busy at the next one).
      // Claude takes a prompt then as when idle, but Corral did not know the word: that window got no tap
      // answers, summary, "your turn" notice, or state color. So it counts as idle.
      return {
        sessionId: d.sessionId, cwd: d.cwd, status: d.status === 'shell' ? 'idle' : typeof d.status === 'string' ? d.status : null,
        waitingFor: d.status === 'waiting' && typeof d.waitingFor === 'string' ? d.waitingFor : null,
        since: Number(d.statusUpdatedAt) || null, // when the status last changed, so "Working · 14m" can be shown
      };
    }
    queue.push(...(children.get(queue[i]) || []));
  }
  return null;
}

function processChildren() {
  const children = new Map();
  try {
    for (const line of cp.execFileSync('ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8', timeout: 5000 }).split('\n')) {
      const [pid, ppid] = line.trim().split(/\s+/).map(Number);
      if (pid && ppid) children.set(ppid, [...(children.get(ppid) || []), pid]);
    }
  } catch {}
  return children;
}

function openWindows() {
  const children = processChildren();
  return [...sessions.values()].filter((s) => !s.exited).sort((a, b) => a.created - b.created).map((s) => {
    let root = s.pty.pid;
    if (s.tmux) { try { root = Number(tmux('display-message', '-p', '-t', SESSION_PREFIX + s.id, '#{pane_pid}').trim()); } catch {} }
    const claude = claudeUnder(root, children);
    const w = { id: s.id, label: s.label, cwd: s.cwd, space: s.space };
    if (claude) {
      w.claudeSession = claude.sessionId;
      w.claudeCwd = claude.cwd;
      w.resumeCommand = `cd ${shq(claude.cwd)} && claude --resume ${claude.sessionId}`;
    }
    return w;
  });
}

// What the phone page lists: each open window with its last output time and Claude Code's own status
// (busy, idle, or shell, from its session file). With screens, it also reads each Claude window's screen
// for its mode line and any permission prompt; the push watcher, which runs every few seconds, does not.
function overview({ screens = true } = {}) {
  const children = processChildren();
  const panes = new Map();
  if (TMUX) {
    try {
      for (const line of tmux('list-panes', '-a', '-F', '#{session_name}\t#{pane_pid}\t#{window_activity}').split('\n')) {
        const [name, pid, activity] = line.split('\t');
        if (name?.startsWith(SESSION_PREFIX) && !panes.has(name)) panes.set(name, { pid: Number(pid), activity: Number(activity) * 1000 });
      }
    } catch {}
  }
  return [...sessions.values()].sort((a, b) => a.created - b.created).map((s) => {
    const p = panes.get(SESSION_PREFIX + s.id);
    const found = s.exited ? null : claudeUnder(p ? p.pid : s.pty.pid, children);
    const claude = screens ? settled(found) : found;
    const sent = screens && claude ? lastSent(claude) : null;
    const screen = screens && claude && s.tmux ? screenLines(s.id) : null;
    const rest = screens && claude ? restState(claude) : null;
    const asking = Boolean(screen) && claude.waitingFor === 'input needed';
    const held = asking ? hookAsks.pending(claude.sessionId) : null;
    const question = held ? hookAsks.view(held) : asking ? withQuestionKey(questionPrompt(s.id, screen, screenLines(s.id, true)), claude) : null;
    const heldPrompt = screen && isPrompt(claude) ? hookAsks.pending(claude.sessionId, 'permission') : null;
    const prompt = heldPrompt ? hookAsks.view(heldPrompt) : screen && isPrompt(claude) ? withKey(permissionPrompt(s.id, screen, claude), claude) : null;
    // A permission prompt whose answers a short window cuts is held and grown as a question is, until it closes;
    // one that can be read whole (or that Corral's hook holds) leaves the window alone.
    const promptRead = Boolean(prompt && !prompt.cut);
    const holdPrompt = Boolean(screen) && isPrompt(claude) && (!promptRead || Boolean(s.grown));
    if (screens && s.tmux && !s.exited) fitQuestion(s, asking || holdPrompt, screen, asking ? Boolean(question) : promptRead);
    return {
      ...publicSession(s),
      activity: p ? p.activity : null,
      claude: claude ? { status: claude.status, waitingFor: claude.waitingFor, since: claude.since, mode: screen ? screenMode(screen) : null,
        cleared: rest === 'cleared', compacted: rest === 'compacted', lastPrompt: sent?.text ?? null, lastPromptAt: sent?.at ?? null,
        wrapped: claude.status === 'idle' && !rest && isWrapUp(sent?.text) ? wrapState(claude.cwd || s.cwd) : null,
        usage: screens ? windowUsage(claude) : null,
        model: screens ? modelOf(claude.sessionId) : null,
        // A compact in progress: the session file says only "busy", so the step line on the screen tells.
        compacting: Boolean(screen) && claude.status === 'busy' && /^Compacting\b/.test(screenSpinner(screen)?.text || ''),
        summary: screens && claude.status === 'idle' && !rest ? replySummary(claude) : null,
        // The card for a call auto mode blocked (lib/blocked.js), else the Questions block that closes the reply
        // (lib/choices.js), as answers to tap.
        choices: screens && claude.status === 'idle' ? (screen && blockedLib.parse(screen)) || (rest !== 'cleared' ? replyChoices(claude) : null) : null,
        eta: screens ? windowEta(claude) : null,
        // Why the last turn ended, and what an open permission prompt asks, from Corral's hooks (lib/hooks.js).
        notes: screens ? hooksLib.view(hookLog.latest(claude.sessionId), { status: claude.status, waitingFor: claude.waitingFor, lastPromptAt: sent?.at }) : null,
        // The push watcher needs the conversation id and its folder (for the wrap-up check); the pages do not get them.
        ...(screens ? {} : { sessionId: claude.sessionId, cwd: claude.cwd }) } : null,
      askKey: isPrompt(claude) ? promptKey(claude) : null,
      prompt,
      question: question ? { ...question, cut: questionCut(s, screen) } : null,
      muted: Boolean(push.muted[s.id]),
      queued: queue.count(s.id),
    };
  });
}

// A window whose last typed prompt was /wrap-up and whose Claude has finished is wrapped up when its work
// reached the remote: git shows no commit ahead of the upstream branch (a folder outside git counts too).
// It then gets a Close button on the pages. `dirty` counts the files left uncommitted, which /wrap-up leaves
// alone when they are not the session's work. git runs in the background, at most every 10 seconds per
// folder, since the pages ask every few seconds; the first ask after /wrap-up gets null.
const isWrapUp = (text) => /^\/wrap-up(\s|$)/.test(text || '');
async function wrapCheck(cwd) {
  const out = await git(cwd, ['status', '--porcelain=v2', '--branch']);
  if (out === null) return fs.existsSync(path.join(cwd, '.git')) || !fs.existsSync(cwd) ? null : { repo: false, dirty: 0 };
  const lines = out.split('\n').filter(Boolean);
  const ahead = lines.find((l) => l.startsWith('# branch.ab '))?.match(/\+(\d+) -\d+/);
  if (!lines.some((l) => l.startsWith('# branch.upstream ')) || !ahead || Number(ahead[1]) > 0) return null;
  return { repo: true, dirty: lines.filter((l) => !l.startsWith('#')).length };
}
const wrapCache = new BoundedMap(200); // folder -> wrap-up check
function wrapState(cwd) {
  if (!cwd) return null;
  const hit = wrapCache.get(cwd);
  if ((!hit || Date.now() - hit.at > 10000) && !hit?.pending) {
    wrapCache.set(cwd, { ...(hit || { at: 0, value: null }), pending: true });
    wrapCheck(cwd).then((value) => wrapCache.set(cwd, { at: Date.now(), value }));
  }
  return hit ? hit.value : null;
}

const withKey = (p, claude) => (p ? { ...p, key: promptKey(claude) } : null);
// The key comes from the screen's words, as answerQuestion reads them again; the hook's event then fills in
// the words the screen cut (lib/hooks.js fillQuestion).
// The open permission prompt of a window, the same way.
function windowPrompt(s, c) {
  const held = hookAsks.pending(c.sessionId, 'permission');
  return held ? hookAsks.view(held) : withKey(permissionPrompt(s.id, null, c), c);
}
// The open question of a window: from Corral's hook when it holds the question, else read off the screen.
function windowQuestion(s, c) {
  const held = hookAsks.pending(c.sessionId);
  return held ? hookAsks.view(held) : withQuestionKey(questionPrompt(s.id, null, screenLines(s.id, true)), c);
}
const withQuestionKey = (q, claude) => (q ? { ...hooksLib.fillQuestion(q, hookLog.latest(claude.sessionId).PermissionRequest), key: questionKey(claude, q) } : null);

// With `styled`, the lines keep their color codes (capture-pane -e).
function screenLines(id, styled) {
  try { return tmux('capture-pane', '-p', ...(styled ? ['-e'] : []), '-t', SESSION_PREFIX + id).split('\n').map((l) => l.trimEnd()); } catch { return null; }
}

// Claude Code's permission mode, from the line under its input box: "⏵⏵ auto mode on (shift+tab to cycle)",
// "⏵⏵ accept edits on", "⏸ plan mode on", "⏸ manual mode on". Shift-Tab moves to the next one.
function screenMode(lines) {
  const filled = lines.filter((l) => l.trim()).slice(-8); // the mode line sits near the bottom of what is drawn
  for (let i = filled.length - 1; i >= 0; i--) {
    const m = filled[i].match(/(?:⏵⏵|⏸)\s+([a-z][a-z ]{2,30}?) on\b/i);
    if (m) return m[1].replace(/ mode$/, '').toLowerCase();
  }
  return null;
}

// Claude Code's status lines: everything drawn under the rule below its input box (a status line command's
// output, then the mode line). While a permission prompt is open the input box is gone, so there are none.
// With background agents running, Claude Code 2.1.332 and later draws their list under the mode line
// ("⏺ main", "◯ general-purpose · catch · opus · 18% · ..."); those rows are left out, the selected one
// ("❯ ◯ ...") too.
const AGENT_ROW = /^\s*(❯\s*)?[⏺◯●○◉]\s+(.*)$/;

// The subagent list under the status lines, as { text, selected } rows, "main" (the conversation itself)
// included. Seen on Claude Code 2.1.337, December 7, 2026: from an empty input box, ↓ moves into the footer
// ("enter to view tasks" when background shells run), ↓ again selects a row ("❯ " before it), Enter opens
// the agent's own view, x stops a running agent ("x to stop", then "x to clear" for a stopped one), and Esc
// goes back to the input box.
function screenAgents(lines) {
  const rule = lines.findLastIndex((l) => /^\s*─{20,}\s*$/.test(l));
  return rule < 0 ? [] : lines.slice(rule + 1).map((l) => l.match(AGENT_ROW)).filter(Boolean)
    .map((m) => ({ text: m[2].trim(), selected: Boolean(m[1]) }));
}

// Stops one subagent the way a person would: ↓ until its row is selected on the screen (checked before each
// key, at most AGENT_STEPS keys), x when the footer says "x to stop", then Esc back to the input box. Nothing
// is pressed while a prompt is open or something is typed in the input box, where ↓ would move through the
// draft instead.
const AGENT_STEPS = 12;
async function stopAgent(s, text, { pause = 400 } = {}) {
  const c = s.tmux && windowClaude(s);
  if (!c) return { status: 409, error: 'Claude Code is not running in this window' };
  if (c.waitingFor) return { status: 409, error: 'answer the open prompt first' };
  if (queueLib.inputDraft(screenLines(s.id, true)) !== '') return { status: 409, error: 'something is typed in its input box' };
  if (!screenAgents(screenLines(s.id) || []).some((a) => a.text === text && a.text !== 'main')) return { status: 404, error: 'no such agent on the screen' };
  const key = async (k) => { tmux('send-keys', '-t', SESSION_PREFIX + s.id, k); await new Promise((r) => setTimeout(r, pause)); };
  let lines = [];
  for (let i = 0; i < AGENT_STEPS; i++) {
    await key('Down');
    lines = screenLines(s.id) || [];
    if (screenAgents(lines).find((a) => a.selected)?.text === text) break;
    lines = [];
  }
  if (!lines.length) { await key('Escape'); return { status: 409, error: 'could not select that agent' }; }
  const running = lines.some((l) => /\bx to stop\b/.test(l));
  if (running) await key('x');
  await key('Escape');
  return { status: 200, ok: true, stopped: running };
}
// The phone's model and effort picker (December 9, 2026). Claude Code gives a session's effort only to the
// status line script, so Chester's script (~/.claude/statusline-command.sh) writes each session's model and
// effort to MODEL_DIR/<session id>.json whenever they change, and Corral reads that file.
const MODEL_DIR = path.join(CLAUDE_DIR, 'cache', 'statusline-usage', 'sessions');
const MODELS = ['fable', 'opus', 'sonnet', 'haiku'];
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
function modelOf(sessionId) {
  const d = readJsonFile(path.join(MODEL_DIR, `${sessionId}.json`));
  if (typeof d?.name !== 'string') return null;
  return { name: d.name, effort: EFFORTS.includes(d.effort) ? d.effort : null };
}
// `/model X` and `/effort X` switch the window at once (Claude Code 2.1.340), but each also saves the pick as
// the default for new sessions: `model`, and `modelSettings.<model id>.effortLevel`, in ~/.claude/settings.json.
// Chester wants a pick to change one window only, so both keys go back as they were once the command has
// written them; the window keeps its pick (checked December 9, 2026). With a conversation in the prompt cache,
// /model first asks "Switch model?" (the next reply re-reads the history). The phone says so before it sends,
// so 1 answers it here. Each command waits until settings.json changes, at most `steps` checks.
async function setModel(s, { model, effort } = {}, { pause = 300, steps = 12 } = {}) {
  if (model !== undefined && !MODELS.includes(model)) return { status: 400, error: 'unknown model' };
  if (effort !== undefined && !EFFORTS.includes(effort)) return { status: 400, error: 'unknown effort' };
  if (model === undefined && effort === undefined) return { status: 400, error: 'nothing to change' };
  const c = s.tmux && windowClaude(s);
  if (!c) return { status: 409, error: 'Claude Code is not running in this window' };
  if (c.status !== 'idle') return { status: 409, error: 'wait until Claude is idle' };
  if (queueLib.inputDraft(screenLines(s.id, true)) !== '') return { status: 409, error: 'something is typed in its input box' };
  const file = path.join(CLAUDE_DIR, 'settings.json');
  const before = readJsonFile(file) || {};
  const mtime = () => { try { return fs.statSync(file).mtimeMs; } catch { return 0; } };
  const target = SESSION_PREFIX + s.id;
  const run = async (command) => {
    const was = mtime();
    let confirmed = false;
    tmux('send-keys', '-t', target, '-l', command);
    tmux('send-keys', '-t', target, 'Enter');
    for (let i = 0; i < steps && mtime() === was; i++) {
      await new Promise((r) => setTimeout(r, pause));
      if (!confirmed && (screenLines(s.id) || []).some((l) => /^\s*Switch model\?\s*$/.test(l))) {
        tmux('send-keys', '-t', target, '1');
        confirmed = true;
      }
    }
  };
  if (model) await run(`/model ${model}`);
  if (effort) await run(`/effort ${effort}`);
  const now = readJsonFile(file);
  if (now) {
    let changed = false;
    for (const k of ['model', 'modelSettings']) {
      if (JSON.stringify(now[k]) === JSON.stringify(before[k])) continue;
      if (before[k] === undefined) delete now[k]; else now[k] = before[k];
      changed = true;
    }
    if (changed) {
      const tmp = `${file}.corral.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(now, null, 2) + '\n', { mode: fs.statSync(file).mode });
      fs.renameSync(tmp, file);
    }
  }
  return { status: 200, ok: true };
}

// What a slash command drew on the screen, for the phone's Command output sheet: Claude Code keeps the output of
// /context, /usage, and the like off the transcript (none of 800 transcripts had it, December 7, 2026). With the
// input box drawn (a rule, then a "❯" line), the output is the lines above it, from the last "❯ /<cmd>" echo; with
// no input box, a panel such as /usage fills the screen, and it is everything above the status lines, with panel
// true so the phone knows Esc closes it.
function screenOutput(s, cmd) {
  const lines = s.tmux && screenLines(s.id);
  if (!lines) return { status: 409, error: 'this window has no screen to read' };
  const isRule = (l) => /^\s*─{20,}\s*$/.test(l);
  const box = lines.findLastIndex((l, i) => isRule(l) && /^❯/.test(lines[i + 1] || ''));
  let out;
  if (box >= 0) {
    out = lines.slice(0, box);
    const echo = cmd ? out.findLastIndex((l) => l.startsWith(`❯ /${cmd}`)) : -1;
    if (echo >= 0) out = out.slice(echo);
  } else {
    const foot = lines.findLastIndex(isRule);
    out = foot >= 0 ? lines.slice(0, foot) : lines;
  }
  while (out.length && !out[out.length - 1].trim()) out.pop();
  while (out.length && !out[0].trim()) out.shift();
  return { status: 200, lines: out, panel: box < 0 };
}

function screenStatus(lines) {
  const rule = lines.findLastIndex((l) => /^\s*─{20,}\s*$/.test(l));
  return rule < 0 ? [] : lines.slice(rule + 1).filter((l) => l.trim() && !AGENT_ROW.test(l)).slice(0, 8);
}

// The step Claude Code shows above the input box while it works, with its timer: { text, detail }, or null.
// Seen in 2.1.346 on December 12, 2026: "✢ Puzzling… (22m 22s · ↓ 122.3k tokens)", "✢ Julienning… (2m 29s ·
// ↓ 5.5k tokens · thought for 8s)", and through a compact "✳ Compacting conversation… (6s · ↓ 932 tokens)".
// The glyph turns through · ✢ ✳ ✶ ✻ ✽. The session file says only "busy" while a compact runs, so this line is
// how the pages tell a compact from other work. A finished turn's line ("✻ Crunched for 12s") has no "…".
const SPINNER = /^[·✢✳✶✻✽*] ([A-Z][^()…]{0,80}…)(?: \(([^)]*)\))?\s*$/;
function screenSpinner(lines) {
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = SPINNER.exec(lines[i]);
    if (!m) continue;
    const detail = (m[2] || '').split(' · ').filter((x) => x && !/^esc to interrupt$/i.test(x)).join(' · ');
    return { text: m[1], detail };
  }
  return null;
}

// Keys a card can send to a window without opening it. A fixed list; the page never names a key.
//   stop: Esc, which interrupts Claude while it works. mode: Shift-Tab, Claude Code's next permission mode.
const CARD_KEYS = { stop: { tmux: 'Escape', when: ['busy'] }, mode: { tmux: 'BTab', when: ['busy', 'idle'] } };
function sendCardKey(s, name) {
  const k = CARD_KEYS[name];
  if (!k) return { status: 400, error: 'unknown key' };
  const st = windowClaude(s)?.status;
  if (!k.when.includes(st)) return { status: 409, error: name === 'stop' ? 'Claude is not working in this window' : 'Claude is not ready to change modes' };
  tmux('send-keys', '-t', SESSION_PREFIX + s.id, k.tmux);
  return { status: 200, ok: true };
}

function renameWindow(s, label) {
  const name = typeof label === 'string' ? label.trim().replace(/\s+/g, ' ') : '';
  if (!name || name.length > 60) return { status: 400, error: 'a name of 1 to 60 characters' };
  s.label = name;
  if (s.tmux) { try { tmux('set-option', '-t', SESSION_PREFIX + s.id, '@corral_label', name); } catch {} }
  saveBackupSoon();
  return { status: 200, ok: true, label: name };
}

// Claude Code's own transcript for the conversation running in a window
// (~/.claude/projects/<project>/<conversation>.jsonl), or null.
function transcriptFile(c) {
  if (c.transcript) return c.transcript; // already found (the push watcher keeps each conversation's file)
  try {
    const projects = path.join(CLAUDE_DIR, 'projects');
    for (const d of fs.readdirSync(projects)) {
      const f = path.join(projects, d, `${c.sessionId}.jsonl`);
      if (fs.existsSync(f)) return f;
    }
  } catch {}
  return null;
}

// How a window's conversation was set aside, judged by the last thing in it that you typed or that
// compacted it: 'cleared' when that was /clear (Claude Code starts a new transcript that holds the command),
// 'compacted' when Claude Code compacted it on its own (a compact_boundary line with trigger "auto", in the
// same transcript), else null. Typing anything after either moves the window back. Cached by the file's size
// and time, since the pages ask every few seconds.
const restCache = new BoundedMap(200); // transcript file -> resting state
function restState(c) {
  try {
    const file = transcriptFile(c);
    if (!file) return null;
    const { size, mtimeMs } = fs.statSync(file);
    const hit = restCache.get(file);
    if (hit?.size === size && hit.mtimeMs === mtimeMs) return hit.state;
    let state = null;
    const lines = tailLines(file, 256 * 1024);
    for (let i = lines.length - 1; i >= 0; i--) {
      const boundary = lines[i].includes('"compact_boundary"');
      if (!boundary && (!/"type":\s*"user"/.test(lines[i]) || lines[i].includes('"tool_use_id"'))) continue;
      let d;
      try { d = JSON.parse(lines[i]); } catch { continue; }
      if (d.isSidechain || d.isMeta || d.isCompactSummary) continue;
      if (d.subtype === 'compact_boundary') { state = d.compactMetadata?.trigger === 'auto' ? 'compacted' : null; break; }
      const t = typedText(d.message?.content);
      if (t) { state = t === '/clear' ? 'cleared' : null; break; }
    }
    restCache.set(file, { size, mtimeMs, state });
    return state;
  } catch { return null; }
}

// What you typed, one transcript line at a time, for the line at the top of a window and the list a click on
// it opens. A message sent while Claude was working counts. A slash command counts when Claude Code expands it
// into a prompt, as a skill or a command of your own: the next line in the transcript is then that prompt,
// marked isMeta. Claude Code's own commands (/model, /clear) are followed by their output instead, and are left
// out. `state.command` holds a slash command until the next line decides it; `found(text, at)` gets each prompt.
function promptLine(state, line, found) {
  if (!line) return;
  const command = state.command; // a slash command on the line before
  state.command = null;
  const user = /"type":\s*"user"/.test(line) && !line.includes('"tool_use_id"');
  if (!user && !line.includes('"queued_command"')) return;
  let d;
  try { d = JSON.parse(line); } catch { return; }
  if (d.isSidechain || d.isCompactSummary) return;
  if (d.isMeta) { if (command) found(command.text, command.at); return; }
  let t = '';
  if (d.type === 'user') t = typedText(d.message?.content);
  else if (d.attachment?.type === 'queued_command' && d.attachment.origin?.kind === 'human') t = typedText(d.attachment.prompt);
  if (t.startsWith('/')) state.command = { text: t, at: d.timestamp };
  else if (t) found(t, d.timestamp);
}

// The last prompt you typed in a window's conversation, cut to 600 characters. The first read takes the last
// 8 MB of the transcript; after that only what was added since, since the pages ask every few seconds and a
// working Claude adds megabytes of tool output. lastSent gives it with when you sent it, as { text, at } (at in
// ms since 1970, or null when the transcript line has no time).
const PROMPT_TAIL = 8 * 1024 * 1024;
const promptCache = new BoundedMap(200); // transcript file -> last prompt sent
const lastPrompt = (c) => lastSent(c)?.text ?? null;
function lastSent(c) {
  try {
    const file = transcriptFile(c);
    if (!file) return null;
    const { size } = fs.statSync(file);
    let hit = promptCache.get(file);
    if (!hit || size < hit.at) hit = { at: 0, text: null };
    if (size - hit.at > PROMPT_TAIL) hit = { at: size - PROMPT_TAIL, text: hit.text, sent: hit.sent, cut: true };
    if (size > hit.at) {
      const fd = fs.openSync(file, 'r');
      const buf = Buffer.alloc(size - hit.at);
      fs.readSync(fd, buf, 0, buf.length, hit.at);
      fs.closeSync(fd);
      const end = buf.lastIndexOf(0x0a) + 1; // a line still being written waits for the next read
      const lines = buf.subarray(0, end).toString('utf8').split('\n');
      if (hit.cut) lines.shift(); // the first line may be cut
      hit = { at: hit.at + end, text: hit.text, sent: hit.sent, command: hit.command };
      const found = (t, at) => { hit.text = t.length > 600 ? `${t.slice(0, 600)}…` : t; hit.sent = Date.parse(at) || null; };
      for (const line of lines) promptLine(hit, line, found);
    }
    promptCache.set(file, hit);
    return hit.text ? { text: hit.text, at: hit.sent ?? null } : null;
  } catch { return null; }
}

// Tokens, context use, and an estimated cost for the conversation in a window (lib/usage.js), or null.
function windowUsage(c) {
  const file = transcriptFile(c);
  return file ? usage.usageFor(file) : null;
}

// Every prompt you typed in a window's conversation, oldest first, with when you sent it. Read from the last
// 64 MB of the transcript, as the conversation is; the most recent 500.
function promptList(s) {
  const c = windowClaude(s);
  if (!c) return { status: 409, error: 'Claude Code is not running in this window' };
  const file = transcriptFile(c);
  if (!file) return { status: 404, error: 'no transcript yet' };
  const MAX = 64 * 1024 * 1024;
  const prompts = [];
  const state = {};
  for (const line of tailLines(file, MAX)) promptLine(state, line, (text, at) => prompts.push({ text, at }));
  return { status: 200, prompts: prompts.slice(-500), cut: prompts.length > 500 || fs.statSync(file).size > MAX };
}

// The last `max` bytes of a file as whole lines.
function tailLines(file, max) {
  const size = fs.statSync(file).size;
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.alloc(Math.min(size, max));
  fs.readSync(fd, buf, 0, buf.length, size - buf.length);
  fs.closeSync(fd);
  const lines = buf.toString('utf8').split('\n');
  if (buf.length < size) lines.shift(); // the first line may be cut
  return lines;
}

// The end time Claude last gave for the window's work (lib/eta.js): { at, said }, while it is at most
// ETA_LATE past and was said within ETA_FRESH, else null. Read again only when the transcript grows.
const ETA_LATE = 2 * 3600 * 1000;
const ETA_FRESH = 12 * 3600 * 1000;
const etaCache = new BoundedMap(200); // transcript file -> {size, end}
function windowEta(c, now = Date.now()) {
  try {
    const file = transcriptFile(c);
    if (!file) return null;
    const { size } = fs.statSync(file);
    let hit = etaCache.get(file);
    if (hit?.size !== size) {
      hit = { size, end: etaLib.latestEnd(tailLines(file, 512 * 1024), Intl.DateTimeFormat().resolvedOptions().timeZone) };
      etaCache.set(file, hit);
    }
    const end = hit.end;
    return end && now - end.at <= ETA_LATE && now - end.said <= ETA_FRESH ? end : null;
  } catch { return null; }
}

// Claude's last reply in a window: every text block it wrote after the last message you typed, read from
// the end of the window's transcript.
function lastReply(s) {
  const c = windowClaude(s);
  if (!c) return { status: 409, error: 'Claude Code is not running in this window' };
  const file = transcriptFile(c);
  if (!file) return { status: 404, error: 'no transcript yet' };
  const text = replyText(file);
  return text ? { status: 200, text, at: fs.statSync(file).mtimeMs } : { status: 200, text: null };
}

// The text of Claude's last reply in a transcript, or null. With `final`, only the text of the reply's last
// message, which holds the result; the messages before it in the same reply are often progress notes ("Now
// committing"). Claude Code writes each block of a message on its own line, under one message id.
function replyText(file, final = false) {
  const lines = tailLines(file, 1024 * 1024);
  const texts = [];
  let id;
  for (let i = lines.length - 1; i >= 0; i--) {
    let d;
    try { d = JSON.parse(lines[i]); } catch { continue; }
    // A compaction's summary is not a message you sent: Claude Code can compact an idle conversation, and the
    // reply before it is still the last one (December 31, 2026, a Questions block lost its buttons that way).
    if (d.isSidechain || d.isCompactSummary) continue;
    const content = d.message?.content;
    if (d.type === 'user') {
      const typed = typeof content === 'string' || (Array.isArray(content) && content.some((x) => x?.type === 'text'));
      if (typed && !d.isMeta) break; // the message you sent; the reply starts after it
    } else if (d.type === 'assistant' && Array.isArray(content)) {
      const mine = content.filter((x) => x?.type === 'text' && x.text.trim());
      if (final && mine.length) {
        if (id === undefined) id = d.message.id ?? null;
        else if (id === null || d.message.id !== id) break;
      }
      for (const x of mine.reverse()) texts.unshift(x.text.trim());
    }
  }
  if (!texts.length) return null;
  const text = texts.join('\n\n');
  return text.length > 6000 ? `…${text.slice(-6000)}` : text;
}

// A short summary of the last reply (lib/summary.js) for the card of a window whose Claude has finished, and
// the Questions block that closes it (lib/choices.js). Cached by the transcript's size and time, since the
// pages ask every few seconds.
const summaryCache = new BoundedMap(200); // transcript file -> reply summary and choices
function replyRead(c) {
  try {
    const file = transcriptFile(c);
    if (!file) return null;
    const { size, mtimeMs } = fs.statSync(file);
    const hit = summaryCache.get(file);
    if (hit?.size === size && hit.mtimeMs === mtimeMs) return hit;
    const text = replyText(file, true);
    const read = { size, mtimeMs, summary: summarize(text), choices: choicesLib.parse(text) };
    summaryCache.set(file, read);
    return read;
  } catch { return null; }
}
const replySummary = (c) => replyRead(c)?.summary ?? null;
const replyChoices = (c) => replyRead(c)?.choices ?? null;

// Answers the Questions block that closes Claude's last reply: picks is { "1": "b", "2": "a" }, and Corral
// types the code ("1b 2a") as your next message. key names the block the page showed; a reply that has moved
// on since, a Claude that is not idle, or words already in the input box refuse it.
function chooseAnswers(s, body) {
  if (!body || typeof body.key !== 'string' || !body.picks || typeof body.picks !== 'object') return { status: 400, error: 'bad json' };
  const c = settled(windowClaude(s));
  if (c?.status !== 'idle') return { status: 409, error: 'Claude is not waiting for your reply in this window' };
  // The card for a blocked call takes its key letter after Ctrl+X, also with words typed in the box.
  const card = s.tmux ? blockedLib.parse(screenLines(s.id)) : null;
  if (card) {
    if (card.key !== body.key) return { status: 409, error: 'Claude is asking something else now. Look again before answering.' };
    const o = card.questions[0].options.find((x) => x.key === body.picks['1']);
    if (!o) return { status: 400, error: 'that is not one of the answers' };
    tmux('send-keys', '-t', SESSION_PREFIX + s.id, 'C-x');
    tmux('send-keys', '-t', SESSION_PREFIX + s.id, '-l', o.key);
    return { status: 200, ok: true, text: o.key, toast: { o: 'Allowed once.', y: 'Allowed for this session.', d: 'Denied.' }[o.key] || `Sent ${o.text}.` };
  }
  const choices = replyChoices(c);
  if (choices?.key !== body.key) return { status: 409, error: 'Claude has asked something else since. Look again before answering.' };
  const code = choicesLib.answerCode(choices, body.picks);
  if (!code) return { status: 400, error: 'Pick one answer for each question.' };
  if (s.tmux && queueLib.inputDraft(screenLines(s.id, true)) !== '') return { status: 409, error: 'Something is typed in the input box, or the box is not on the screen. Send or clear it first.' };
  return { ...typePrompt(s, code), text: code };
}

// What you typed, as it should read in the conversation: a slash command as "/name args", and nothing
// for Claude Code's own bookkeeping (command output, caveats, reminders).
function typedText(content) {
  const parts = typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : [];
  const out = [];
  let images = 0;
  for (const x of parts) {
    if (x?.type === 'image') { images++; continue; }
    if (x?.type !== 'text' || !x.text.trim()) continue;
    const t = x.text.trim();
    const cmd = t.match(/<command-name>([^<]*)<\/command-name>/);
    if (cmd) {
      const args = t.match(/<command-args>([^<]*)<\/command-args>/)?.[1].trim();
      out.push(args ? `${cmd[1]} ${args}` : cmd[1]);
    } else if (!t.startsWith('<') && !t.startsWith('[Image')) out.push(t);
  }
  if (images) out.push(images === 1 ? '[a photo]' : `[${images} photos]`);
  return out.join('\n\n');
}

// The conversation in a window, oldest first: what you typed and what Claude wrote back, without the tool
// calls in between. Read from the last 64 MB of the transcript (a long session with screenshots runs past
// 40 MB). Lines that cannot hold a prompt or a reply are skipped before parsing: tool results, which are
// most of the file, carry a tool_use_id. A message sent while Claude was working shows up as a queued
// command rather than as a user message.
function conversation(s) {
  const c = windowClaude(s);
  if (!c) return { status: 409, error: 'Claude Code is not running in this window' };
  // Claude Code writes no transcript until the first prompt, so a new window has an empty conversation, not a
  // missing one (the phone asked every 3 s and got a 404 for the first minute of each new window).
  const file = transcriptFile(c);
  const MAX = 64 * 1024 * 1024;
  const items = file ? cachedItems(file, MAX) : [];
  // The files Claude sent with SendUserFile, the only files outside the project that Chat may show.
  s.sentFiles = new Set(items.flatMap((it) => (it.files || []).map((f) => f.path)));
  // And the images Claude read (the newest of each turn), which Chat loads by their tool_use_id.
  s.shotIds = new Set(items.filter((it) => it.who === 'shot').map((it) => it.id));
  // While a prompt or question is open the input box is gone, and the lines under the last rule are its own.
  const screen = s.tmux && !c.waitingFor ? screenLines(s.id) : null;
  return {
    status: 200, items: items.slice(-CHAT_ITEMS), cut: items.length > CHAT_ITEMS || (file ? fs.statSync(file).size > MAX : false),
    claude: c.status, statusLines: screen ? screenStatus(screen) : [],
    // What Claude is doing now, with its timer, while it works (a compact included).
    step: screen && c.status === 'busy' ? screenSpinner(screen) : null,
    agents: screen ? screenAgents(screen).filter((a) => a.text !== 'main').map((a) => a.text) : [],
    // Claude Code's dim suggested next prompt, which Chat offers to put in the message box.
    suggestion: screen ? queueLib.inputSuggestion(screenLines(s.id, true)) : '',
  };
}

// Chat asks every 3 s, and with tool rows nearly every line of the tail is looked at, so a transcript's items are
// kept until its size or time changes (for the last CONV_CACHE_MAX transcripts asked about).
const CHAT_ITEMS = 500;
const CONV_CACHE_MAX = 20;
const convCache = new Map();
function cachedItems(file, max) {
  const st = fs.statSync(file);
  const hit = convCache.get(file);
  if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs) return hit.items;
  const items = conversationItems(tailLines(file, max));
  convCache.delete(file);
  convCache.set(file, { size: st.size, mtimeMs: st.mtimeMs, items });
  if (convCache.size > CONV_CACHE_MAX) convCache.delete(convCache.keys().next().value);
  return items;
}

// One tool call of a window's conversation, for the sheet a tap on its row in Chat opens: { name, input, result,
// error, cut }. The input is a command as typed or the input as JSON; the result is its text, with "[an image]"
// for each picture, or null while the tool still runs. Each is cut at TOOL_TEXT_MAX characters (cut says so).
const TOOL_TEXT_MAX = 40000;
function toolDetail(s, id) {
  if (!/^[\w-]{1,100}$/.test(id || '')) return { status: 400, error: 'no such tool call' };
  const c = windowClaude(s);
  const file = c && transcriptFile(c);
  if (!file) return { status: 404, error: 'no conversation in this window' };
  let use = null, res = null;
  const find = (line, test) => { try { return JSON.parse(line).message.content.find(test) || null; } catch { return null; } };
  for (const l of tailLines(file, 64 * 1024 * 1024)) {
    if (!use && l.includes(`"id":"${id}"`)) use = find(l, (x) => x?.type === 'tool_use' && x.id === id);
    else if (!res && l.includes(`"tool_use_id":"${id}"`)) res = find(l, (x) => x?.tool_use_id === id);
    if (use && res) break;
  }
  if (!use) return { status: 404, error: 'no such tool call' };
  let cut = false;
  const clip = (t) => { if (t.length <= TOOL_TEXT_MAX) return t; cut = true; return `${t.slice(0, TOOL_TEXT_MAX)}…`; };
  const input = use.name === 'Bash' && typeof use.input?.command === 'string' ? use.input.command : JSON.stringify(use.input ?? {}, null, 2);
  const parts = typeof res?.content === 'string' ? [res.content]
    : (Array.isArray(res?.content) ? res.content : []).map((x) => (x?.type === 'image' ? '[an image]' : typeof x?.text === 'string' ? x.text : ''));
  return { status: 200, name: use.name, input: clip(input), result: res ? clip(parts.join('\n')) : null, error: Boolean(res?.is_error), cut };
}

// A file Claude sent to you with the SendUserFile tool (what Remote Control shows): its path, its name, and
// whether Chat can draw it as an image.
function sentFiles(input) {
  return (Array.isArray(input?.files) ? input.files : []).filter((f) => typeof f === 'string' && path.isAbsolute(f))
    .map((f) => ({ path: f, name: path.basename(f), image: Boolean(VIEW_IMAGES[fileKind(f)]) }));
}

// A transcript's lines as the conversation: { who: 'you' | 'claude' | 'note', text, at } items, oldest first,
// a { who: 'file', text, caption, files, at } item for each SendUserFile call, and a { who: 'shot', id, at }
// item for each image Claude read (a screenshot it checked, say) where it read it, between its messages, as
// Remote Control shows them, and a { who: 'tools', calls, at } item for each run of tool calls between Claude's
// messages, each call { id, name, what } (what: its command, file, or pattern, cut short). An image line runs to
// hundreds of KB of base64, so it is matched, not parsed: Claude Code writes compact JSON, and base64 holds no
// quotes. A tool's input and result are read only when asked for (toolDetail, below).
const SHOT_LINE = (line) => line.includes('"tool_use_id"') && line.includes('"type":"image"');
const SHOT_ID = /"tool_use_id":"([^"]+)"/;
function conversationItems(lines) {
  const items = [];
  const call = (x, at) => {
    const last = items[items.length - 1];
    const c = { id: String(x.id || ''), name: String(x.name || 'tool'), what: toolWhat(x.name, x.input) };
    if (last?.who === 'tools') last.calls.push(c); else items.push({ who: 'tools', text: '', calls: [c], at });
  };
  const add = (who, text, at, uuid) => {
    const last = items[items.length - 1];
    if (who === 'claude' && last?.who === 'claude') { last.text += `\n\n${text}`; return; }
    items.push(uuid ? { who, text, at, uuid } : { who, text, at });
  };
  for (const line of lines) {
    if (SHOT_LINE(line)) {
      const id = line.match(SHOT_ID);
      if (id && !line.includes('"isSidechain":true')) items.push({ who: 'shot', text: '', id: id[1], at: line.match(/"timestamp":"([^"]+)"/)?.[1] });
      continue;
    }
    const user = /"type":\s*"user"/.test(line) && !line.includes('"tool_use_id"');
    if (!user && !line.includes('"queued_command"') && !(/"type":\s*"assistant"/.test(line) && /"type":\s*"(text|tool_use)"/.test(line))) continue;
    let d;
    try { d = JSON.parse(line); } catch { continue; }
    if (d.isSidechain) continue;
    const content = d.message?.content;
    if (d.type === 'user' && !d.isMeta) {
      if (d.isCompactSummary) { items.push({ who: 'note', text: 'Earlier messages were summarized to save space.', at: d.timestamp }); continue; }
      const t = typedText(content);
      if (t) add('you', t, d.timestamp, typeof d.uuid === 'string' && UUID.test(d.uuid) ? d.uuid : null); // a fork can start before it
    } else if (d.type === 'attachment' && d.attachment?.type === 'queued_command' && d.attachment.origin?.kind === 'human') {
      const t = typedText(d.attachment.prompt);
      if (t) add('you', t, d.timestamp);
    } else if (d.type === 'assistant' && Array.isArray(content)) {
      for (const x of content) {
        if (x?.type === 'text' && x.text.trim()) add('claude', x.text.trim(), d.timestamp);
        else if (x?.type === 'tool_use' && x.name === 'SendUserFile') {
          const files = sentFiles(x.input);
          const caption = typeof x.input?.caption === 'string' ? x.input.caption.trim() : '';
          if (files.length) items.push({ who: 'file', text: [...files.map((f) => f.name), caption].filter(Boolean).join('\n'), caption, files, at: d.timestamp });
        } else if (x?.type === 'tool_use') call(x, d.timestamp);
      }
    }
  }
  return items;
}

// What a tool call works on, for its row in Chat: a command's description (or its first line), a file's name, a
// search pattern, an address, or a skill or agent; at most 80 characters.
function toolWhat(name, input) {
  const i = input && typeof input === 'object' ? input : {};
  const str = (v) => (typeof v === 'string' ? v : '');
  const pick = name === 'Bash' ? str(i.description) || str(i.command).split('\n')[0]
    : ['Read', 'Edit', 'Write', 'NotebookEdit'].includes(name) ? path.basename(str(i.file_path) || str(i.notebook_path))
      : str(i.message) || str(i.pattern) || str(i.url) || str(i.query) || str(i.skill) || str(i.description) || str(i.prompt).split('\n')[0]
        || str(i.questions?.[0]?.question);
  const t = pick.trim();
  return t.length > 80 ? `${t.slice(0, 79)}…` : t;
}

// An image Claude read, by its tool_use_id, from the window's transcript: { type, data } or null. Finding one
// reads the transcript's tail, so that one read keeps every image of the conversation not yet kept, up to
// SHOT_CACHE_BYTES in all (the oldest kept go first); the one asked for is kept last.
const SHOT_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const SHOT_CACHE_BYTES = 64 * 1024 * 1024;
const shotCache = new Map();
let shotBytes = 0;
function keepShot(id, img) {
  shotCache.set(id, img);
  shotBytes += img.data.length;
  for (const [k, v] of shotCache) {
    if (shotBytes <= SHOT_CACHE_BYTES || k === id) break;
    shotCache.delete(k);
    shotBytes -= v.data.length;
  }
}
// The last image in a line's tool result for id, if it is one Chat can draw.
function lineImage(line, id) {
  let img = null;
  try {
    for (const r of JSON.parse(line).message.content) {
      if (r?.tool_use_id !== id || !Array.isArray(r.content)) continue;
      for (const x of r.content) if (x?.type === 'image' && x.source?.type === 'base64' && SHOT_TYPES.has(x.source.media_type)) img = { type: x.source.media_type, data: Buffer.from(x.source.data, 'base64') };
    }
  } catch { /* not a tool result: no image */ }
  return img;
}
function shotImage(s, id) {
  const hit = shotCache.get(id);
  if (hit) return hit;
  const c = windowClaude(s);
  const file = c && transcriptFile(c);
  if (!file) return null;
  let want = null;
  for (const l of tailLines(file, 64 * 1024 * 1024)) {
    if (!SHOT_LINE(l)) continue;
    const m = l.match(SHOT_ID);
    if (!m || !s.shotIds.has(m[1]) || shotCache.has(m[1])) continue;
    const img = lineImage(l, m[1]);
    if (img && m[1] === id) want = img; else if (img) keepShot(m[1], img);
  }
  if (want) keepShot(id, want);
  return want;
}

// Past conversations (lib/history.js): the list for a project folder, one written out as Markdown or HTML for
// a download, and one resumed in a new window. Each names its folder by window or space, as files do, and a
// conversation only by an id found among that folder's own transcripts.
const PROJECTS_DIR = () => path.join(CLAUDE_DIR, 'projects');
function pastConversations(root) {
  if (!root) return { status: 404, error: 'no such space' };
  return { status: 200, root, ...history.list(PROJECTS_DIR(), root, typedText) };
}
const EXPORT_MAX = 64 * 1024 * 1024;
function exportConversation(root, id, format) {
  if (!['md', 'html'].includes(format)) return { status: 400, error: 'format is md or html' };
  const file = root && history.fileFor(PROJECTS_DIR(), root, id);
  if (!file) return { status: 404, error: 'no such conversation in this project' };
  const items = conversationItems(tailLines(file, EXPORT_MAX)).filter((it) => it.who !== 'shot' && it.who !== 'tools'); // the conversation's words only
  const meta = { ...history.summary(file, typedText), dir: root, cut: fs.statSync(file).size > EXPORT_MAX };
  return {
    status: 200, name: history.fileName(meta.title, format),
    type: format === 'md' ? 'text/markdown; charset=utf-8' : 'text/html; charset=utf-8',
    body: format === 'md' ? history.markdown(meta, items) : history.html(meta, items),
  };
}
// Every conversation on this Mac (lib/transcripts.js), for a search across all of them and for totals by day.
const convIndex = transcriptsLib.createIndex(PROJECTS_DIR(), { typedText });

// The search, with the herdr space each result's folder belongs to (when there is one) and whether that space
// has a window open, so the page can offer Resume or say why not.
async function searchConversations(q) {
  await convIndex.refresh();
  const r = convIndex.search(q);
  const spaces = (await herdrSnapshot()).spaces;
  const running = new Set(openWindows().map((w) => w.claudeSession).filter(Boolean));
  for (const c of r.results) {
    const s = c.cwd && spaces.find((x) => x.root === c.cwd);
    c.space = s ? { id: s.id, label: s.label } : null;
    c.open = Boolean(s && [...sessions.values()].some((x) => !x.exited && x.space === s.id));
    c.running = running.has(c.id); // open in a window now
  }
  return r;
}

// Resumes a conversation found by the search: in its space's window when its folder is a herdr space (as
// Past conversations does), else in a new window of its own in that folder.
async function resumeFound(id) {
  await convIndex.refresh();
  const e = convIndex.find(id);
  if (!e?.cwd || !fs.existsSync(e.cwd)) return { status: 404, error: 'no such conversation, or its folder is gone' };
  const s = (await herdrSnapshot()).spaces.find((x) => x.root === e.cwd);
  if (s) return resumeConversation(s.id, s.root, id);
  const w = createSession(e.cwd, path.basename(e.cwd), null, null, id, null);
  return { status: 201, ...publicSession(w) };
}

// Close until a date (lib/until.js): closes a Claude window now, its whole herdr space when it has one (as
// "Close space…" does), keeping its conversation id and the first paragraph of Claude's last reply. At the time
// set, reopenDue makes the space again, resumes the conversation in it, and sends a notice with that reply.
// Asked for on November 30, 2026: "close the space and then it would open again on December 2 with the
// current message to remind me to follow up".
const until = untilLib.createUntil(path.join(DATA_DIR, 'until.json'));
async function closeUntil(body, now = Date.now()) {
  const at = Number(body?.at);
  if (!Number.isFinite(at) || at <= now) return { status: 400, error: 'pick a time in the future' };
  const s = typeof body.window === 'string' ? sessions.get(body.window)
    : [...sessions.values()].find((x) => !x.exited && x.space && x.space === body.space);
  if (!s || s.exited) return { status: 404, error: 'no window is open there' };
  const c = windowClaude(s);
  if (!c?.sessionId) return { status: 409, error: 'no Claude conversation runs in that window' };
  if (c.status === 'busy') return { status: 409, error: 'Claude is working there; wait until it finishes' };
  const sp = s.space ? (await herdrSnapshot()).spaces.find((x) => x.id === s.space) : null;
  const item = until.add({ at, sessionId: c.sessionId, root: sp?.root || s.cwd, label: sp?.label || s.label, space: Boolean(sp), note: replySummary(c)?.done || '', closed: now });
  if (sp) {
    const r = await closeSpace(sp.id);
    if (r.status !== 200) { until.remove(item.id); return r; }
  } else endSession(s);
  console.log(`closed ${item.label} until ${new Date(at).toISOString()}`);
  return { status: 200, ...item };
}
// Opens one again: its space first (unless one is open for the folder), then the conversation in it.
async function reopenUntil(item) {
  if (item.space && !(await herdrSnapshot()).spaces.some((x) => x.root === item.root)) {
    const r = await reopenProject(item.root, { root: item.root, label: item.label });
    if (r.status !== 200) return r;
  }
  return resumeFound(item.sessionId);
}
async function openUntil(item, why) {
  const r = await reopenUntil(item);
  if (r.status >= 300) {
    until.failed(item.id, r.error);
    console.log(`could not reopen ${item.label}: ${r.error}`);
    return r;
  }
  until.remove(item.id);
  console.log(`reopened ${item.label} (${why})`);
  deliver({ kind: 'until', brief: 'A window you closed until now is open again.', title: `${item.label} is back`, body: (item.note || 'Its window is open again, with the conversation where you left it.').slice(0, 220), tag: r.id, url: `/m?w=${r.id}` });
  return r;
}
let untilRunning = false;
async function reopenDue(now = Date.now()) {
  if (untilRunning) return;
  untilRunning = true;
  try { for (const item of until.due(now)) await openUntil(item, 'its time came'); } finally { untilRunning = false; }
}

// Windows by when each was last used, oldest first, for Clean up. A Claude window counts as used when you last
// sent it a prompt or its Claude Code status last changed. Neither tmux activity (an idle Claude Code redraws
// its screen) nor the transcript's change time (Claude Code appends bookkeeping lines such as
// "artifact-autoreact-ledger" to an idle conversation; seen November 29, 2026 on one idle for 79 hours) shows
// use. A shell counts from when tmux last saw output, which a Corral restart refreshes for every window. With
// each, its context in tokens, so a long conversation sitting unused is easy to spot.
function windowAges() {
  return overview({ screens: false }).filter((w) => !w.exited).map((w) => {
    let last = w.activity || w.created || 0;
    let used = null;
    if (w.claude) {
      const c = { sessionId: w.claude.sessionId };
      last = Math.max(lastSent(c)?.at || 0, w.claude.since || 0, w.created || 0);
      used = windowUsage(c)?.context?.used ?? null;
    }
    return { id: w.id, label: w.label, space: w.space, cwd: w.cwd, claude: Boolean(w.claude), status: w.claude?.status || null, last, used };
  }).sort((a, b) => a.last - b.last);
}
// Parks a window as /clear does (Clean up's Park): types /clear into its Claude Code, only while Claude is
// idle with nothing typed in its input box, so it never clears a conversation in the middle of work.
function parkWindow(s) {
  const c = windowClaude(s);
  if (!c || c.status !== 'idle' || c.waitingFor) return { status: 409, error: 'Claude is not idle in that window' };
  if (queueLib.inputDraft(screenLines(s.id, true)) !== '') return { status: 409, error: 'something is typed in its input box' };
  return typePrompt(s, '/clear');
}

// Pause notes (lib/pause.js) for the herdr spaces: space id -> { at, task } for each space that has one.
const PAUSE_DIR = () => path.join(CLAUDE_DIR, 'pause-state');
async function pausedSpaces() {
  const notes = {};
  for (const s of (await herdrSnapshot()).spaces) {
    const n = pauseLib.note(PAUSE_DIR(), s.root);
    if (n) notes[s.id] = n;
  }
  return { notes };
}

// Resumes a past conversation in a new window for the space. A space has one window, so one that is open
// already is refused; close it first. With a prompt, Claude Code gets it as the next message of the resumed
// conversation (a script that restarts a session uses this to say what happened while it was closed).
function resumeConversation(space, root, id, prompt) {
  const file = root && history.fileFor(PROJECTS_DIR(), root, id);
  if (!file) return { status: 404, error: 'no such conversation in this project' };
  const existing = [...sessions.values()].find((x) => !x.exited && x.space === space);
  if (existing) return { status: 409, error: 'this space already has a window; close it first', existing: publicSession(existing) };
  const s = createSession(root, null, space, null, id, prompt || null);
  return { status: 201, ...publicSession(s) };
}

// Fork, as Remote Control's: a copy of the window's conversation in a window of its own, in the same folder,
// outside the space (a space keeps one window; Chester chose this on December 12, 2026), while the original
// keeps going. Both windows work on the same files. With no message, the whole conversation, through Claude
// Code's own --fork-session. With `at`, the uuid of one of your prompts, the copy stops just before it, so
// another message can go there: Claude Code has no flag for that outside print mode (--resume-session-at is
// ignored there), so Corral writes the transcript's lines before that prompt to a new conversation file, each
// line's sessionId changed to the new one, and resumes it (tested with Claude Code 2.1.346). Refused while
// Claude works, as Remote Control refuses.
const FORK_MAX = 256 * 1024 * 1024;
function forkWindow(s, at) {
  const c = windowClaude(s);
  if (!c) return { status: 409, error: 'Claude Code is not running in this window' };
  if (c.status === 'busy') return { status: 409, error: 'Claude is working. Fork when it waits for you.' };
  const file = transcriptFile(c);
  if (!file) return { status: 409, error: 'There is nothing to fork yet. Send a first message.' };
  let resume = `${c.sessionId} --fork-session`;
  if (at !== undefined && at !== null) {
    if (typeof at !== 'string' || !UUID.test(at)) return { status: 400, error: 'name a message to fork from' };
    const id = crypto.randomUUID();
    const r = forkCopy(file, c.sessionId, at, id);
    if (r.status !== 201) return r;
    resume = id;
  }
  const w = createSession(c.cwd, `${s.label} fork`.slice(0, 60), null, null, resume, null);
  console.log(`forked ${s.label} into ${w.label}${at ? ', before a message' : ''}`);
  return { status: 201, ...publicSession(w) };
}
function forkCopy(file, oldId, at, newId) {
  if (fs.statSync(file).size > FORK_MAX) return { status: 413, error: 'This conversation is too long to fork from a message.' };
  const out = [];
  let found = false;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line) continue;
    let d = null;
    try { d = JSON.parse(line); } catch {}
    if (d?.uuid === at && d.type === 'user') { found = true; break; }
    if (d?.sessionId === oldId) { d.sessionId = newId; out.push(JSON.stringify(d)); } else out.push(line);
  }
  if (!found) return { status: 404, error: 'That message is not in this conversation.' };
  fs.writeFileSync(path.join(path.dirname(file), `${newId}.jsonl`), `${out.join('\n')}\n`, { mode: 0o600 });
  return { status: 201 };
}

// The window's scrollback as plain text, for reading and copying on a phone.
function windowHistory(id) {
  return tmux('capture-pane', '-p', '-J', '-S', '-3000', '-t', SESSION_PREFIX + id).replace(/\n+$/, '\n');
}

// Claude Code's permission prompt, read from the window's screen. Its session file says only that one is
// open ("waitingFor": "permission prompt"); the screen has what it asks and the numbered answers:
//   Bash command / <what it wants to run> / Do you want to proceed? / ❯ 1. Yes / 2. ... / 4. No / Esc to cancel
// Pressing an answer's number picks it, and Esc denies (both checked against Claude Code 2.1.292).
// Claude Code wraps at spaces, and splits a word only when it is too long for the line (such as a path).
// A plan from plan mode asks with the same status but its own footer, naming the plan's file:
//   Would you like to proceed? / ❯ 1. Yes, and use auto mode / 2. Yes, manually approve edits /
//   3. Tell Claude what to change / shift+tab to approve with this feedback / ctrl+g to edit in VS Code · <file>
// Its answer 3 opens a box for the changes. Once in a test (Claude Code 2.1.302) Enter there approved the
// plan instead, so answer 3 is left out: Esc closes the dialog and leaves Claude in plan mode, and the
// changes go in as a message.
// In a narrow window the footer wraps, and in a short one its file is below the screen: on November 30, 2026
// a 35x17 attendance-study window showed "ctrl+g to edit in VS Code ·" as its last line. The file's name
// ends in "-of-<session id>.md" (Claude Code 2.1.332), so with `claude` it is found from the session.
const rejoin = (a, b) => (/\S{30,}$/.test(a) ? a + b : `${a} ${b}`);
function permissionPrompt(id, screen, claude) {
  const lines = screen || screenLines(id);
  if (!lines) return null;
  // In a short window Claude Code scrolls the answers and marks the first or last one shown with an arrow
  // ("↓ 2. Yes, allow reading from"), and puts "↑ 13 more lines" under them (2.1.332, November 30, 2026).
  const opt = (l) => l.match(/^\s*(?:[❯↑↓]\s*)?(\d)\.\s+(.*)$/);
  // Claude Code 2.1.339 starts the footer "Tab to amend · ctrl+x r to report unwanted prompt · Esc to cancel"
  // ("Tab to amend · Esc to cancel" in 39 columns); on December 7, 2026 that hid every permission prompt.
  let end = lines.findLastIndex((l) => /^\s*(?:Esc to cancel|ctrl\+g to edit in |Tab to amend · )/.test(l));
  // A sandbox's network request ("waitingFor": "sandbox request") has no footer: its answers end the screen.
  // Claude Code 2.1.354 puts one under them, "enter to confirm · esc to cancel", which is no part of the last answer.
  if (end < 0 && claude?.waitingFor === 'sandbox request') {
    end = lines.findLastIndex((l) => l.trim());
    if (!/^\s*enter to confirm · /.test(lines[end] || '')) end++;
  }
  if (end < 0) return null;
  // Only a plan's footer names a file to edit. Corral reads it only from ~/.claude/plans.
  const isPlan = /^\s*ctrl\+g to edit in /.test(lines[end]);
  // The footer's wrapped lines run to a blank line or a rule (a named session's, under it).
  let k = end + 1;
  while (k < lines.length && k < end + 4 && lines[k].trim() && !/^\s*─{3,}/.test(lines[k])) k++;
  const named = isPlan ? lines.slice(end, k).map((l) => l.trim()).join('').match(/·\s*(\S+)$/)?.[1] : null;
  const planFile = named ? named.match(/^~\/\.claude\/plans\/([\w.-]+\.md)$/)?.[1] : isPlan ? sessionPlan(claude) : '';
  // The answers are the last run numbered 1, 2, 3... above the footer. A line between two answers
  // continues the one above it, whether Claude Code indented the wrap or the terminal broke the line.
  let first = -1;
  for (let j = end - 1; j >= 0 && end - j < 40; j--) if (opt(lines[j])?.[1] === '1') { first = j; break; }
  if (first < 0) return null;
  // The hint under a plan's answer 3 ("shift+tab to approve with this feedback") wraps in a narrow window;
  // its lines up to the next answer are no part of the label.
  const options = [];
  let hint = false;
  for (let j = first; j < end; j++) {
    const m = opt(lines[j]);
    if (m && Number(m[1]) === options.length + 1) { options.push({ n: m[1], label: m[2].trim() }); hint = false; }
    else if (/^shift\+tab to approve/.test(lines[j].trim())) hint = true;
    else if (lines[j].trim() && !hint && !/^[↑↓] \d+ more lines?$/.test(lines[j].trim())) {
      options[options.length - 1].label = rejoin(options[options.length - 1].label, lines[j].trim());
    }
  }
  const i = first - 1;
  // The prompt's own text runs from the full-width rule above it down to the answers.
  let top = i;
  while (top > 0 && !/^─{20,}$/.test(lines[top - 1].trim())) top--;
  const text = lines.slice(top, i + 1)
    .filter((l) => l.trim() && !/^[╌─]{20,}$/.test(l.trim()) && !/^\s*Tip:/.test(l))
    // 2.1.354 ends a sandbox request's title with a key hint, cut to fit: "ctrl+x r to report unwanted prompt".
    .map((l) => l.replace(/^\s?│ ?/, '').replace(/^ /, '').replace(/\s{2,}ctrl\+x r\b.*$/, ''))
    .slice(-30);
  // A plan prompt is indented further than other prompts.
  const indent = Math.min(...text.map((l) => l.match(/^ */)[0].length));
  const answers = options.filter((o) => !(isPlan && /^Tell Claude what to change/.test(o.label)));
  // An arrow on an answer means more answers are off the screen: `cut` asks fitQuestion for a taller window.
  const cut = lines.slice(first, end).some((l) => /^\s*[↑↓]\s*\d\.\s/.test(l));
  return {
    text: text.map((l) => l.slice(indent)).join('\n'), options: answers.map((o) => ({ n: o.n, label: o.label.slice(0, 160) })),
    ...(isPlan ? { plan: readPlan(planFile) } : {}),
    ...(cut ? { cut: true } : {}),
  };
}

// The plan a plan-mode prompt asks about, from its file in ~/.claude/plans, so the phone can show all of
// it (the screen shows only what fits). Empty when the file is elsewhere or cannot be read.
function readPlan(name) {
  if (!name) return '';
  try { return fs.readFileSync(path.join(CLAUDE_DIR, 'plans', name), 'utf8').slice(0, 40000); } catch { return ''; }
}

// The plan file of a Claude Code session, "<three words>-of-<session id>.md", or '' when there is none.
function sessionPlan(claude) {
  if (!claude?.sessionId) return '';
  try { return fs.readdirSync(path.join(CLAUDE_DIR, 'plans')).find((f) => f.endsWith(`-of-${claude.sessionId}.md`)) || ''; } catch { return ''; }
}

// Names one permission prompt, so an answer meant for it is refused once another prompt has taken its
// place. Claude Code rewrites statusUpdatedAt each time a prompt opens (and goes busy between two), so the
// conversation plus that time picks out this prompt however the screen is wrapped.
const promptKey = (claude) => crypto.createHash('sha256').update(`${claude.sessionId}:${claude.since}`).digest('hex').slice(0, 16);

// The Claude Code status of one window, read fresh.
// The waits answered like a permission prompt: a tool's permission, and a sandbox's network request.
const isPrompt = (c) => ['permission prompt', 'sandbox request'].includes(c?.waitingFor);

function windowClaude(s) {
  let root = s.pty.pid;
  if (s.tmux) { try { root = Number(tmux('display-message', '-p', '-t', SESSION_PREFIX + s.id, '#{pane_pid}').trim()); } catch {} }
  return claudeUnder(root, processChildren());
}

// Answers a permission prompt with one of its numbered answers, or denies it. The prompt is read again
// first, so an answer can only go to a prompt that is still open and offers that number.
function answerPrompt(s, choice, key) {
  const c = windowClaude(s);
  if (!isPrompt(c)) return { status: 409, error: 'no permission prompt is open in this window' };
  // A prompt the hook holds gets its answer as data; Deny goes to the window as Esc, which stops the turn
  // (a deny through the hook would let Claude carry on, and it ignores a message sent that way).
  const held = hookAsks.pending(c.sessionId, 'permission');
  if (held) {
    const r = hookAsks.answer(held, choice, key);
    if (r.cancel) tmux('send-keys', '-t', SESSION_PREFIX + s.id, 'Escape');
    return r;
  }
  const p = permissionPrompt(s.id, null, c);
  if (!p) return { status: 409, error: 'could not read the prompt on the screen' };
  if (key !== promptKey(c)) return { status: 409, error: 'Claude is asking something else now. Look again before answering.' };
  if (choice === 'deny') tmux('send-keys', '-t', SESSION_PREFIX + s.id, 'Escape');
  else if (p.options.some((o) => o.n === choice)) tmux('send-keys', '-t', SESSION_PREFIX + s.id, '-l', choice);
  else return { status: 400, error: 'that is not one of the answers' };
  return { status: 200, ok: true };
}

// Claude Code's question dialog (its AskUserQuestion tool), read from the window's screen. The session file
// says only "waitingFor": "input needed"; the screen has the question, its numbered answers each with a
// description under it, "Type something." for an answer of your own and, under a rule, "Chat about this",
// over a footer "Enter to select · ... · Esc to cancel". Several questions come as tabs
// ("←  ☐ Fruit  ☐ Colors  ✔ Submit  →") and end on "Review your answers", which has no footer:
//   Ready to submit your answers? / ❯ 1. Submit answers / 2. Cancel
// A multi-select question puts "[ ]" or "[✔]" before each answer and "Submit" under them. Checked against
// Claude Code 2.1.302: a number picks an answer and moves to the next question, toggles one on a
// multi-select question, or opens the box of "Type something" (type, then Enter); Right moves on from a
// multi-select question; Esc cancels. The box of "Type something" on a multi-select question did not take
// keys sent this way.
// With `styled` (the screen with its color codes), an answer's label that wrapped stays whole: its next
// line keeps the label's color, while a description is grey (seen on October 31, 2026 in a 39-column
// window, where "(Recommended)" wrapped and read as the start of the description).
const SGR = /\x1b\[[0-9;]*m/g;
const OSC = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g; // OSC 8 links, which capture-pane -e keeps too
const leadSgr = (l) => l.match(/^\s*((?:\x1b\[[0-9;]*m)*)/)[1];
const labelSgr = (l) => l.match(/\d+\.(?:\x1b\[[0-9;]*m)*\s+((?:\x1b\[[0-9;]*m)*)/)?.[1] ?? '';
// The footer of a question, joined onto one line. Up to Claude Code 2.1.337 it began "Enter to select · ↑/↓ to
// navigate". Claude Code 2.1.339 (December 7, 2026) puts the arrows first and changes it by step:
//   ↑/↓ to navigate · Enter to select · Esc to cancel                          (one question)
//   ↑/↓ to navigate · ←/→ to switch · Enter to select · Esc to cancel          (several, and the review step)
//   ↑/↓ to navigate · ←/→ to switch · Space to toggle · Esc to cancel          (a multi-select question)
//   ↑/↓ to navigate · Enter to submit · ctrl+g to edit in VS Code · Esc to cancel (the box of "Type something else")
//   Enter to select · Esc to cancel                                            (a 39-column window)
// On December 7, 2026 the new order hid a mail-triager question from the phone's Chat and the Mac page's panel.
// Claude Code 2.1.340 (December 8, 2026) has one more, on a multi-select question when the cursor is on Next or
// words of your own are typed in:
//   ↑/↓ to navigate · Enter to confirm · Esc to cancel
//   ↑/↓ to navigate · Enter to confirm · ctrl+g to edit in VS Code · Esc to cancel
// A question that Corral's hook holds (lib/hookask.js) needs none of this: the pages get it as data.
const QUESTION_FOOTER = /^(?:(?:↑\/↓|←\/→) to \w+ · )*(?:Enter to (?:select|submit|confirm)|Space to toggle)\b.*\bEsc to cancel$/;
// The row over the question: "Ask · Mail logs" for one question, "Ask  Fruit ✔   Colors   Submit" for
// several (Claude Code 2.1.339), or "←  ☐ Fruit  ✔ Colors  ✔ Submit  →" before it.
const ASK_ROW = /^\s*(?:Ask(?: · |\s{2,}|$)|(?:←\s+)?[☐☒✔]\s)/;
function questionPrompt(id, screen, styled) {
  const sty = styled?.some((l) => l.includes('\x1b[')) ? styled : null;
  const lines = sty ? sty.map((l) => l.replace(SGR, '').replace(OSC, '').trimEnd()) : screen || screenLines(id);
  if (!lines) return null;
  // An answer starts at most 4 columns in (or after ❯, or the arrow of a scrolled list); a description is
  // indented 5 (7 from Claude Code 2.1.339, which moved every answer 2 columns right), so one of its lines
  // that starts "1. " is no answer.
  const opt = (l) => l.match(/^ {0,4}(?:[❯↑↓]\s*)?(\d+)\.\s+(.*)$/);
  // In a narrow window (a phone is about 39 columns) the footer wraps onto two or three lines, at any
  // word ("Esc" can end one line and "to cancel" start the next), so the last lines are joined and read
  // as one, up to "Enter to select".
  // A named session (Claude Code 2.1.332) draws a rule with the name under the footer
  // ("──── viele-lenguas-game-mode ─"); on November 26, 2026 that hid every question from the phone's Chat.
  let end = -1;
  let last = lines.findLastIndex((l) => l.trim());
  while (last > 0 && /^\s*─{3,}[^─]*─*\s*$/.test(lines[last]) && /─{20,}/.test(lines[last])) last = lines.findLastIndex((l, i) => i < last && l.trim());
  for (let j = last; j >= 0 && last - j < 4 && lines[j].trim(); j--) {
    const joined = lines.slice(j, last + 1).map((l) => l.trim()).join(' ');
    if (QUESTION_FOOTER.test(joined)) { end = j; break; }
  }
  let review = end < 0;
  if (review) {
    // Claude Code 2.1.332 no longer draws "Ready to submit your answers?", so "Review your answers" over
    // it counts too (on November 26, 2026 the phone's Chat showed no review step without it).
    const ready = lines.findLastIndex((l) => /^\s*(?:Ready to submit your answers\?|Review your answers)\s*$/.test(l));
    end = lines.findLastIndex((l) => opt(l)) + 1;
    if (ready < 0 || end <= ready) return null;
  }
  let first = -1;
  for (let j = end - 1; j >= 0 && end - j < 60; j--) if (opt(lines[j])?.[1] === '1') { first = j; break; }
  if (first < 0) return null;
  // A question whose answers have previews draws the answers in a left column and the focused answer's preview
  // in a box to their right ("❯ 1. Scroll   ┌────┐"), with "Notes: press n to add notes" under the box. On
  // December 5, 2026 the box ran into the answers' labels in the phone's Chat. So from the column of the box
  // on answer 1, every line is cut, and a line that starts there is dropped.
  const box = lines[first].search(/(?<=\S\s{2,})[┌│]/);
  const col = (l) => (box > 0 ? (l.search(/\S/) >= box ? '' : l.slice(0, box).trimEnd()) : l);
  const options = [];
  // Under the rule below the answers, an unnumbered line is no description: Claude Code 2.1.334 draws
  // "Chat about this" there without a number when the answers have previews.
  let ruled = false;
  for (let j = first; j < end; j++) {
    const m = opt(col(lines[j]));
    const t = col(lines[j]).trim();
    if (/^─{20,}$/.test(t)) ruled = true;
    if (m && Number(m[1]) === options.length + 1) options.push({ n: m[1], label: m[2].trim(), detail: '', sgr: sty && labelSgr(sty[j]) });
    // "↑ 5 more lines" marks a dialog taller than its window: its top is cut, and it is no description.
    // A multi-select question ends on "Submit", or on "Next" from Claude Code 2.1.339.
    else if (t && !ruled && t !== 'Submit' && t !== 'Next' && !/^[↑↓] \d+ more lines?$/.test(t)) {
      const o = options[options.length - 1];
      if (sty && !o.detail && leadSgr(sty[j]) === o.sgr) o.label = rejoin(o.label, t);
      else o.detail = o.detail ? rejoin(o.detail, t) : t;
    }
  }
  // The question runs up to the row of tabs, or to the rule over the dialog when there are none.
  let top = first;
  while (top > 0 && !/^─{20,}$/.test(lines[top - 1].trim()) && !ASK_ROW.test(lines[top - 1])) top--;
  // Claude Code 2.1.339 draws the review step with a footer, like a question, under the tab row: one line per
  // question ("Fruit:   Banana") over "1. Submit answers" and "2. Cancel".
  const apart = !review && top > 0 && ASK_ROW.test(lines[top - 1]) && options.length === 2
    && options[0].label === 'Submit answers' && options[1].label === 'Cancel';
  if (apart) review = true;
  // A line the terminal wrapped joins the one above it; a blank line or a "●" or "→" line starts a new one,
  // as does each line of a review step from 2.1.339. Claude Code 2.1.339 draws a wrapped question with a
  // border ("  │ ") two columns in.
  const text = [];
  let gap = false;
  for (const l of lines.slice(top, first)) {
    const t = l.replace(/^\s*│ ?/, '').trim();
    if (!t) gap = text.length > 0;
    else if (apart) { if (gap) text.push(''); text.push(t.replace(/\s{2,}/g, ' ')); gap = false; }
    else if (text.length && !gap && !/^[●→]/.test(t)) text[text.length - 1] = rejoin(text[text.length - 1], t);
    else { if (gap) text.push(''); text.push(t); gap = false; }
  }
  const answers = options.map((o) => {
    const box = o.label.match(/^\[(.)\]\s*(.*)$/);
    const label = (box ? box[2] : o.label).slice(0, 160);
    return { n: o.n, label, detail: o.detail.slice(0, 400), ...(box ? { checked: box[1] !== ' ' } : {}),
      // "Type something else" from Claude Code 2.1.339.
      ...(/^Type something(?: else)?\.?$/.test(label) ? { free: true } : {}) };
  });
  return { text: text.join('\n'), review, multi: answers.some((o) => 'checked' in o), options: answers };
}

// A question dialog that does not fit its window loses answers: Claude Code draws it on the alternate screen
// and cuts it at the top (so the first answers are in no scrollback), or, in a short window, shows only the
// answer under the cursor. The transcript gets the question only once it is answered. On October 31, 2026
// a 39x29 window lost answer 1, and a 160x9 one showed only the purple top answer.
// So while a question is open, the window is held at least QUESTION_SIZE with `resize-window`, which sets
// its window-size to manual: no client changes it then. (Growing only Corral's own client did not hold: with
// window-size latest, the phone's client took the window back whenever it typed or resized, so the answers
// came and went, and a tap on one that had gone was refused.) Unsetting window-size when the question closes
// gives the window back to its latest client at once. Checked with two node-pty clients on tmux 3.7.
// A window bigger than a client shows that client only the part around the cursor, which Claude Code hides
// above the answers: on October 31, 2026 the Mac page's 96x29 view of a window held at 100x50 showed the
// question but not its answers or footer. So when a roomy client (ROOMY or more, as the Mac page or an iPad
// is) views the window, the window is held at the size of the biggest one, and the phones read the question
// from the server. QUESTION_SIZE is only for a window that phones alone view.
// The Mac page shares Corral's own client (s.pty), and phones get their own, so the Mac page's view counts
// whatever its size while the page shows the window: on November 1, 2026 its 63x27 view of nfl-survivor was
// taken for a phone, and the window held at 100x50 cut off the answers there.
const QUESTION_SIZE = { cols: 100, rows: 50 };
const ROOMY = { cols: 80, rows: 24 };
// The Mac views are checked on every poll while the question is open, and the window follows them when they
// change: the Mac page can connect after the question opened (it did after a server restart on November 1,
// 2026, and the window stayed at 100x30 for a 63x27 view). s.grown is the held size, or 'phone' for the
// QUESTION_SIZE hold, which a later Mac view replaces but nothing else changes.
// A Mac view too short for the dialog cuts its answers for the phone's Chat too, which reads the same
// screen: on November 30, 2026 attendance-study was held at its Mac view's 35x17, answer 1 was off the top
// ("↑ 20 more lines"), and Chat showed no answers at all. So when the question cannot be read on two polls
// in a row, and the screen says it is cut or the window is shorter than ROOMY, the window is held taller
// (s.cut rows): QUESTION_SIZE, or the rows it has plus the hidden ones when it is cut again at that size.
// The Mac view then shows the part around the cursor, which it could not fit whole anyway. s.cut only grows
// once the window has its rows, so a screen Claude Code has not redrawn yet does not grow it twice.
const MAX_QUESTION_ROWS = 120;
const moreLines = (screen) => Math.max(0, ...screen.map((l) => Number(l.trim().match(/^[↑↓] (\d+) more lines?$/)?.[1] || 0)));
const windowSize = (target) => tmux('display-message', '-p', '-t', target, '#{window_width} #{window_height}').trim().split(' ').map(Number);
function fitQuestion(s, asking, screen, readable) {
  const target = SESSION_PREFIX + s.id;
  if (asking) {
    try {
      s.unread = readable ? 0 : (s.unread || 0) + 1;
      if (s.unread >= 2) {
        const rows = windowSize(target)[1];
        const more = moreLines(screen);
        if ((more || rows < ROOMY.rows) && rows >= (s.cut || 0)) {
          s.cut = Math.min(MAX_QUESTION_ROWS, Math.max(s.cut || 0, QUESTION_SIZE.rows, more ? rows + more + 2 : 0));
        }
      }
      let roomy = null;
      try {
        for (const line of tmux('list-clients', '-t', target, '-F', '#{client_pid} #{client_width} #{client_height}').split('\n')) {
          const [pid, cw, ch] = line.trim().split(' ').map(Number);
          const mac = pid === s.pty.pid && s.clients.size > 0;
          if ((mac || (cw >= ROOMY.cols && ch >= ROOMY.rows)) && (!roomy || cw * ch > roomy[0] * roomy[1])) roomy = [cw, ch];
        }
      } catch {}
      let size = roomy;
      let now = null;
      if (!roomy) {
        if (s.grown && !s.cut) return;
        now = windowSize(target);
        size = [Math.max(now[0], QUESTION_SIZE.cols), Math.max(now[1], QUESTION_SIZE.rows)];
      }
      if (s.cut) size = [Math.max(size[0], QUESTION_SIZE.cols), Math.max(size[1], s.cut)];
      const held = roomy || s.cut ? `${size[0]}x${size[1]}` : 'phone';
      if (s.grown === held) return;
      s.grown = held;
      if (now && now[0] === size[0] && now[1] === size[1]) return;
      tmux('resize-window', '-t', target, '-x', String(size[0]), '-y', String(size[1]));
    } catch {}
  } else {
    s.unread = 0;
    s.cut = 0;
    if (!s.grown) return;
    s.grown = false;
    try { tmux('set-option', '-w', '-u', '-t', target, 'window-size'); } catch {}
  }
}

// Whether the Mac page's view of the window cuts the open question, so the page shows it in a panel of its own
// (public/app.js questionPanel). On December 6, 2026 a question with 4 answers, each with a long description,
// did not fit a 91x25 Mac view (the jasmin-etsy space), and Chester had to pop the window out to read it. The
// view cuts the dialog when Claude Code says it hid lines ("↑ 3 more lines"), or when the window is held
// bigger than the view (fitQuestion grew it for the phone's Chat): tmux then shows the view only the part
// around the cursor.
function questionCut(s, screen) {
  if (moreLines(screen) > 0) return true;
  if (!s.clients.size) return false;
  const target = SESSION_PREFIX + s.id;
  try {
    const [cols, rows] = windowSize(target);
    for (const line of tmux('list-clients', '-t', target, '-F', '#{client_pid} #{client_width} #{client_height}').split('\n')) {
      const [pid, cw, ch] = line.trim().split(' ').map(Number);
      if (pid === s.pty.pid) return rows > ch || cols > cw;
    }
  } catch {}
  return false;
}

// Names one question. The session file's time stays the same while you go from one question of a dialog
// to the next, so the question's own words (without spaces, so a rewrap does not change them) go in too.
const questionKey = (claude, q) => crypto.createHash('sha256')
  .update(`${claude.sessionId}:${claude.since}:${q.text.replace(/\s+/g, '')}`).digest('hex').slice(0, 16);

// Answers a question: a numbered answer (with the words for "Type something"), "next" to move on from a
// multi-select question, or "deny" to cancel. The question is read again first, as for a permission prompt.
function answerQuestion(s, choice, key, text) {
  const c = windowClaude(s);
  if (c?.waitingFor !== 'input needed') return { status: 409, error: 'no question is open in this window' };
  // A question the hook holds gets its answers as data; only a cancel goes to the window, as Esc.
  const held = hookAsks.pending(c.sessionId);
  if (held) {
    const r = hookAsks.answer(held, choice, key, text);
    if (r.cancel) tmux('send-keys', '-t', SESSION_PREFIX + s.id, 'Escape');
    return r;
  }
  const q = questionPrompt(s.id);
  if (!q) return { status: 409, error: 'could not read the question on the screen' };
  if (key !== questionKey(c, q)) return { status: 409, error: 'Claude is asking something else now. Look again before answering.' };
  const target = SESSION_PREFIX + s.id;
  const o = q.options.find((x) => x.n === choice);
  const typed = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
  if (choice === 'deny') tmux('send-keys', '-t', target, 'Escape');
  else if (choice === 'next' && q.multi) tmux('send-keys', '-t', target, 'Right');
  else if (!o) return { status: 400, error: 'that is not one of the answers' };
  // On a multi-select question the typed words were lost and Enter toggled the answer under ❯ (2.1.302).
  else if (o.free && q.multi) return { status: 400, error: 'type your own answer in the terminal' };
  else if (o.free && !typed) return { status: 400, error: 'type your answer first' };
  else {
    tmux('send-keys', '-t', target, '-l', choice);
    if (o.free) { tmux('send-keys', '-t', target, '-l', typed); tmux('send-keys', '-t', target, 'Enter'); }
  }
  return { status: 200, ok: true };
}

// The slash commands a window's Claude Code offers, for the phone's autocomplete: skills and commands from
// the project (its folder and the folders above it, up to the home folder), the user's own, those of
// enabled plugins (as plugin:name), and the built-in commands most useful from a phone. A skill turned
// off in skillOverrides, or marked user-invocable: false, is left out, as Claude Code's own menu does.
// The built-in descriptions are copied from Claude Code 2.1.301.
const BUILTIN_COMMANDS = [
  ['clear', 'Start a new session with empty context; previous session stays on disk (resumable with /resume)'],
  ['compact', 'Free up context by summarizing the conversation so far'],
  ['context', 'Visualize current context usage as a colored grid'],
  ['model', 'Set model for new sessions from this window (not saved)'],
  ['effort', 'Set effort level for model usage'],
  ['plan', 'Enable plan mode or view the current session plan'],
  ['resume', 'Resume a previous conversation'],
  ['btw', 'Ask a quick side question without interrupting the main conversation'],
  ['recap', 'Generate a one-line session recap now'],
  ['goal', 'Set a goal Claude checks before stopping'],
  ['status', 'Show Claude Code status including version, model, account, API connectivity, and tool statuses'],
  ['memory', 'Edit CLAUDE.md files and memory settings'],
  ['skills', 'List available skills'],
  ['reload-skills', 'Pick up skills added or changed on disk during this session'],
  ['mcp', 'Manage MCP servers'],
  ['help', 'Show help and available commands'],
  // Skills bundled with Claude Code, which live in its binary rather than on disk.
  ['code-review', 'Review the current diff, or a PR, for correctness bugs'],
  ['simplify', 'Review the changed code for reuse, simplification, and efficiency, then apply the fixes'],
  ['security-review', 'Complete a security review of the pending changes on the current branch'],
  ['init', 'Initialize a new CLAUDE.md file with codebase documentation'],
  ['loop', 'Run a prompt or slash command on a recurring interval'],
];

// The YAML front matter of a skill or command file as flat strings: `key: value`, with a folded
// (`>`, `|`) or indented value joined onto one line. Null when the file cannot be read.
function frontMatter(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  const out = {};
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return out;
  const lines = m[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const kv = lines[i].match(/^([\w-]+):\s*(.*)$/);
    if (!kv) continue;
    let v = kv[2].trim();
    if (/^([>|]-?)?$/.test(v)) {
      const more = [];
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) more.push(lines[++i].trim());
      v = more.join(' ');
    }
    out[kv[1]] = v.replace(/^(["'])(.*)\1$/, '$2');
  }
  return out;
}

function slashCommands(cwd) {
  const found = new Map();
  const add = (name, description, source) => {
    if (!found.has(name)) found.set(name, { name, description: String(description || '').slice(0, 300), source });
  };
  const settings = readJsonFile(path.join(CLAUDE_DIR, 'settings.json')) || {};
  const off = settings.skillOverrides || {};
  const list = (dir) => { try { return fs.readdirSync(dir).sort(); } catch { return []; } };
  const read = (root, prefix, source) => {
    for (const d of list(path.join(root, 'skills'))) {
      const fm = frontMatter(path.join(root, 'skills', d, 'SKILL.md'));
      const name = prefix + (fm?.name || d);
      if (fm && fm['user-invocable'] !== 'false' && off[name] !== 'off') add(name, fm.description, source);
    }
    for (const f of list(path.join(root, 'commands')).filter((x) => x.endsWith('.md'))) {
      const fm = frontMatter(path.join(root, 'commands', f)); // null for a folder named *.md
      if (fm) add(prefix + f.slice(0, -3), fm.description, source);
    }
  };
  const home = os.homedir();
  const projects = [];
  for (let d = path.resolve(cwd || home); d.startsWith(home + path.sep); d = path.dirname(d)) projects.push(d);
  for (const d of projects) read(path.join(d, '.claude'), '', 'project');
  read(CLAUDE_DIR, '', 'user');
  const installed = readJsonFile(path.join(CLAUDE_DIR, 'plugins', 'installed_plugins.json'))?.plugins || {};
  for (const [key, on] of Object.entries(settings.enabledPlugins || {})) {
    if (on !== true) continue;
    const install = (installed[key] || []).find((e) => typeof e?.installPath === 'string' && (e.scope === 'user' || projects.includes(e.projectPath)));
    if (install) read(install.installPath, `${key.split('@')[0]}:`, 'plugin');
  }
  for (const [name, description] of BUILTIN_COMMANDS) add(name, description, 'built-in');
  return [...found.values()];
}

// A read-only look at what changed in a window's project: `git status` plus the diff against HEAD.
// GIT_OPTIONAL_LOCKS=0 keeps git from taking the index lock, so it never gets in the way of Claude's own git.
const DIFF_MAX = 600 * 1024;
function git(cwd, args) {
  return new Promise((resolve) => {
    cp.execFile('git', ['-C', cwd, ...args], { timeout: 15000, maxBuffer: 8 * 1024 * 1024, env: { ...cleanEnv(), GIT_OPTIONAL_LOCKS: '0' } },
      (err, out) => resolve(err ? null : out));
  });
}
// Lines added and deleted per file, from `git diff HEAD --numstat -z` ("3\t1\tpath\0", or for a rename
// "3\t1\t\0old\0new\0"; a binary file has "-" for both). Keyed by the path the file has now.
function numstat(out) {
  const counts = new Map();
  const parts = (out || '').split('\0');
  for (let i = 0; i < parts.length; i++) {
    const m = parts[i].match(/^(\d+|-)\t(\d+|-)\t(.*)$/s);
    if (!m) continue;
    let name = m[3];
    if (!name) { name = parts[i + 2]; i += 2; } // a rename: the old path, then the new one
    counts.set(name, m[1] === '-' ? null : { add: Number(m[1]), del: Number(m[2]) });
  }
  return counts;
}
// The lines of a new file git does not track yet, all of them added; null for a binary or one over 1 MB.
const COUNT_MAX = 1024 * 1024;
function newFileLines(file) {
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > COUNT_MAX) return null;
    const body = fs.readFileSync(file);
    if (body.includes(0)) return null;
    let n = 0;
    for (const b of body) if (b === 10) n++;
    return n + (body.length && body[body.length - 1] !== 10 ? 1 : 0);
  } catch { return null; }
}
// Each file's counts, and the totals over the files that have them (as Remote Control's "+103 −2").
function countChanges(top, files, numstatOut) {
  const counts = numstat(numstatOut);
  let added = 0;
  let deleted = 0;
  for (const f of files) {
    const name = f.path.includes(' -> ') ? f.path.split(' -> ')[1] : f.path;
    const lines = f.code === '??' ? newFileLines(path.join(top, name)) : null;
    const c = f.code === '??' ? lines !== null && { add: lines, del: 0 } : counts.get(name);
    f.add = c ? c.add : null;
    f.del = c ? c.del : null;
    added += f.add || 0;
    deleted += f.del || 0;
  }
  return { added, deleted };
}

async function windowChanges(s, { countsOnly = false } = {}) {
  const cwd = windowClaude(s)?.cwd || s.cwd;
  const top = (await git(cwd, ['rev-parse', '--show-toplevel']))?.trim();
  if (!top) return { status: 200, repo: null, cwd };
  const [branch, status, stat, diff] = await Promise.all([
    git(top, ['branch', '--show-current']),
    git(top, ['status', '--porcelain=v1', '-uall']),
    git(top, ['diff', 'HEAD', '--numstat', '-z', '--no-ext-diff', '-M']),
    countsOnly ? '' : git(top, ['diff', 'HEAD', '--no-color', '--no-ext-diff', '-M']),
  ]);
  const files = (status || '').split('\n').filter(Boolean).slice(0, 500).map((l) => ({ code: l.slice(0, 2), path: l.slice(3) }));
  const totals = countChanges(top, files, stat);
  if (countsOnly) return { status: 200, repo: path.basename(top), files: files.length, ...totals };
  // New files are not in `git diff`; show the start of each small text one.
  let extra = '';
  for (const f of files.filter((x) => x.code === '??').slice(0, 20)) {
    try {
      const file = path.join(top, f.path);
      const st = fs.statSync(file);
      if (!st.isFile() || st.size > 64 * 1024) continue;
      const body = fs.readFileSync(file, 'utf8');
      if (body.includes('\0')) continue;
      const lines = body.replace(/\n$/, '').split('\n').slice(0, 200);
      extra += `diff --git a/${f.path} b/${f.path}\nnew file (not added to git yet)\n--- /dev/null\n+++ b/${f.path}\n@@ -0,0 +1,${lines.length} @@\n${lines.map((l) => `+${l}`).join('\n')}\n`;
    } catch {}
  }
  let text = (diff || '') + extra;
  const truncated = text.length > DIFF_MAX;
  if (truncated) text = text.slice(0, DIFF_MAX);
  return { status: 200, repo: path.basename(top), root: top, branch: (branch || '').trim(), files, ...totals, diff: text, truncated };
}

// Photos and other files from the phone go to Corral's own data folder, not the project, so they never show
// up in git. The phone pastes the saved file's path into its message, which is how Claude Code is given an
// image; any other file (a PDF, a CSV, a text file) is sent with its name and pasted as an @ reference, as
// Remote Control sends it. Its name is kept, with anything but letters, digits, dots, and dashes made "_",
// so the @ reference holds no space.
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const UPLOAD_MAX = 20 * 1024 * 1024;
const IMAGE_TYPES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/heic': '.heic', 'image/webp': '.webp', 'image/gif': '.gif' };
function saveUpload(body) {
  const named = typeof body?.name === 'string';
  const ext = IMAGE_TYPES[body?.type];
  if ((!named && !ext) || typeof body.data !== 'string') return { status: 400, error: 'send a photo (JPEG, PNG, HEIC, WebP, or GIF)' };
  const buf = Buffer.from(body.data, 'base64');
  if (!buf.length || buf.length > UPLOAD_MAX) return { status: 413, error: `the ${named ? 'file' : 'photo'} is empty or too large` };
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
  const name = named ? path.basename(body.name).replace(/[^\w.-]+/g, '_').replace(/^[._]+/, '').slice(-80) || 'file' : '';
  const file = path.join(UPLOAD_DIR, named ? `file-${stamp}-${Math.random().toString(36).slice(2, 6)}-${name}` : `photo-${stamp}-${Math.random().toString(36).slice(2, 6)}${ext}`);
  fs.mkdirSync(UPLOAD_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, buf, { mode: 0o600 });
  return { status: 201, path: file };
}

// A file or folder dropped on a Mac window from Finder: the browser knows only its name, size, and modified
// time, never its path. This finds it: the usual folders first, then Spotlight. Only an entry whose size and
// time both match counts, so a different one with the same name is never pasted in its place. Chrome gives
// a dropped folder the size and time that stat reports for it, so a folder matches the same way.
const LOCATE_DIRS = ['Downloads', 'Desktop', 'Documents', ''];
function locateFile(name, size, modified) {
  return new Promise((resolve) => {
    if (!name || name.includes('/') || !Number.isFinite(size) || !Number.isFinite(modified)) return resolve(null);
    const fits = (p) => {
      try { const st = fs.statSync(p); return (st.isFile() || st.isDirectory()) && st.size === size && Math.abs(st.mtimeMs - modified) < 2000; } catch { return false; }
    };
    const home = os.homedir();
    const near = LOCATE_DIRS.map((d) => path.join(home, d, name)).find(fits);
    if (near) return resolve(near);
    cp.execFile('/usr/bin/mdfind', ['-onlyin', home, '-name', name], { timeout: 5000, maxBuffer: 4 * 1024 * 1024 }, (err, out) => {
      resolve((!err && String(out).split('\n').find((p) => path.basename(p) === name && fits(p))) || null);
    });
  });
}

// Web Push: tells the phone when a window becomes your turn or asks for permission, even with the page
// closed. On an iPhone this works only for Corral added to the Home Screen (iOS 16.4 or later). The
// message is encrypted for the phone (RFC 8291) and signed with this server's own key (VAPID, RFC 8292),
// so Apple's push service carries it without being able to read it. Keys and subscriptions stay in push.json.
const crypto = require('crypto');
const PUSH_FILE = path.join(DATA_DIR, 'push.json');
const { b64u } = require('./lib/webpush');
let push = null; // {publicKey, privateKey (JWK), subs: [{endpoint, keys, ua, added}], prefs: {turn, permission, away}}
function loadPush() {
  push = readJsonFile(PUSH_FILE);
  if (!push?.privateKey) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    push = { publicKey: b64u(publicKey.export({ type: 'spki', format: 'der' }).subarray(-65)), privateKey: privateKey.export({ format: 'jwk' }), subs: [] };
  }
  push.subs = Array.isArray(push.subs) ? push.subs : [];
  // awake: keep the Mac from sleeping while Claude works or waits on a prompt (see keepAwake below).
  // context and limits: the early warnings in lib/alerts.js. battery: the MacBook's battery (lib/battery.js).
  // resume: type "continue" when a plan limit that stopped a window resets (runLimitGo below).
  // wrapped: close a window's herdr space once its /wrap-up finished with the work pushed (wrapCloses below).
  push.prefs = { turn: true, permission: true, question: true, asked: true, away: true, awake: true, context: true, limits: true, battery: true, jobs: true, wrapped: true, resume: true, ...push.prefs };
  push.muted = push.muted && typeof push.muted === 'object' ? push.muted : {}; // window id -> true: no pushes for it
  savePush();
}
function savePush() { try { writeJson(PUSH_FILE, push); } catch (e) { console.error('push save failed:', e.message); } }

// The sending itself is in lib/webpush.js, which scripts/corral-health.js shares.
const vapidHeader = (endpoint) => webpush.vapidHeader(push, endpoint);
const { encryptPush } = webpush;
const sendPush = (sub, message) => webpush.sendPush(push, sub, message);

async function pushAll(message) {
  if (!push.subs.length) return [];
  const results = await Promise.all(push.subs.map((s) => sendPush(s, message)));
  console.log(`push "${message.title}": ${results.join(', ')}`);
  const keep = push.subs.filter((_, i) => results[i] !== 'gone');
  if (keep.length !== push.subs.length) { push.subs = keep; savePush(); }
  return results;
}

// Sends one notice, with one notification on the phone ("nothing comes twice", Chester, December 25, 2026).
// With a device on Web Push, every notice goes by Web Push, whose tap opens the Home Screen app (an ntfy tap
// opens Safari, and no link can open a Home Screen web app). Chester, December 27, 2026: "I don't want two
// notifications, but I can open up ntfy if I want to do the simple buttons." So with ntfy on, the kinds in
// NTFY_KINDS (the ones with buttons, which an iPhone shows only in the ntfy app) also go to ntfy quietly: no
// push, the message waits in the ntfy app's list. With no Web Push device, ntfy is the notification, for
// every kind. Web Push gets the whole event; ntfy, on a public server, only the window's name, the reason,
// and the buttons (ntfyActions). An ntfy message links to the phone page at its window through the tailnet
// address, so only when `tailscale serve` carries it, as for the buttons.
const NTFY_KINDS = new Set(['permission', 'question', 'wrapped']);
function deliver({ kind, brief, ntfyActions, ...e }) {
  if (!ntfy.on) return pushAll(e);
  const click = tailnet?.served && typeof e.url === 'string' && e.url.startsWith('/m?w=') ? `${tailnet.origin}${e.url}` : undefined;
  const msg = { title: e.title, brief, tag: kind, ...(ntfyActions ? { actions: ntfyActions } : {}), ...(click ? { click } : {}) };
  if (!push.subs.length) return ntfy.send(msg);
  if (NTFY_KINDS.has(kind)) ntfy.send({ ...msg, quiet: true });
  return pushAll(e);
}

// Seconds since the Mac last saw a key or the mouse, from IOKit's HIDIdleTime (nanoseconds).
function macIdleSeconds() {
  try {
    const m = cp.execFileSync('ioreg', ['-c', 'IOHIDSystem', '-d', '4'], { encoding: 'utf8', timeout: 3000 }).match(/"HIDIdleTime" = (\d+)/);
    return m ? Number(m[1]) / 1e9 : Infinity;
  } catch { return Infinity; }
}

// Keeps the Mac awake while any window has Claude working or stopped at a prompt, so the phone can still
// reach it and a push can still be sent. `caffeinate -i` blocks idle sleep only: closing the lid or
// choosing Sleep still sleeps. `-w` ends it if this server dies.
let caffeinate = null;
function keepAwake(on) {
  if (on && !caffeinate) {
    try {
      caffeinate = cp.spawn('/usr/bin/caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' });
      caffeinate.on('exit', () => { caffeinate = null; });
    } catch { caffeinate = null; }
  } else if (!on && caffeinate) {
    caffeinate.kill();
    caffeinate = null;
  }
}

// Watches every window's Claude status, every few seconds. It sends a push on the moments worth one (a
// turn ending, busy to idle, and a permission prompt opening) unless the window is muted or, with "away"
// on, the Mac is in use. It also keeps the Mac awake while anything is working or waiting.
const AWAY_SECONDS = 120;
const lastSeen = new Map(); // window id -> 'busy' | 'idle' | 'permission' | ...
let watchPrimed = false;
function watchWindows() {
  let rows;
  try { rows = overview({ screens: false }); } catch { return; }
  const live = rows.filter((w) => !w.exited);
  liveRows = live;
  clearBatteryMarks(live);
  runQueue(live);
  runAutoGo(live);
  // Not on a low battery (lib/battery.js SLEEP_AT): a Mac kept awake there runs out sooner.
  keepAwake(push.prefs.awake && !batteryLib.letSleep(battery) && live.some((w) => w.claude?.status === 'busy' || w.claude?.status === 'waiting'));
  let mutedChanged = false;
  for (const id of Object.keys(push.muted)) if (!live.some((w) => w.id === id)) { delete push.muted[id]; mutedChanged = true; }
  if (mutedChanged) savePush();
  const asked = claudeAsks(live); // read even with nothing to send to, so turning one on later sends no old message
  wrapCloses(live); // also with nothing to send to: closing is not a notice
  runLimitGo(live);
  if (!push.subs.length && !ntfy.on) { lastSeen.clear(); turnHeld.clear(); questionSeen.clear(); watchPrimed = false; alerts.reset(); return; }
  const events = [];
  for (const w of live) {
    const st = !w.claude ? 'shell' : isPrompt(w.claude) ? 'permission' : w.claude.status;
    // Before the first look, every window's state is old news; after it, a new window counts as just started.
    const was = lastSeen.has(w.id) ? lastSeen.get(w.id) : watchPrimed ? 'new' : st;
    lastSeen.set(w.id, st);
    const asking = questionNotice(w);
    if (asking) events.push(asking);
    if (was === st || w.muted) continue;
    if (st === 'permission' && push.prefs.permission) {
      const p = permissionPrompt(w.id);
      // The tool and what it runs: the first lines of the prompt, without the question itself.
      const what = (p?.text || '').split('\n').map((l) => l.trim()).filter((l) => l && !/^Do you want to/.test(l) && !/requires approval$/.test(l));
      events.push({
        kind: 'permission', brief: 'Claude is asking for permission.',
        title: `${w.label} needs permission`, body: (what.slice(0, 4).join(' · ') || 'Claude is asking before it goes on').slice(0, 220),
        tag: w.id, url: `/m?w=${w.id}`,
        // Allow and Deny on the notification itself, where the phone shows them (not on an iPhone).
        ...(p ? {
          answer: { id: w.id, key: w.askKey }, actions: [{ action: 'allow', title: 'Allow' }, { action: 'deny', title: 'Deny' }],
          ntfyActions: actButtons(w, [{ label: 'Allow', act: { type: 'permission', choice: '1', key: w.askKey } }, { label: 'Deny', act: { type: 'permission', choice: 'deny', key: w.askKey } }]),
        } : {}),
      });
    } else if (was === 'busy' && st === 'idle' && push.prefs.turn) {
      const turn = {
        kind: 'turn', brief: 'Claude finished and is waiting for you.', title: `${w.label}: your turn`, body: 'Claude finished and is waiting for you.', tag: w.id, url: `/m?w=${w.id}`,
        ntfyActions: actButtons(w, ntfy.view().replies.map((text) => ({ label: text, act: { type: 'type', text } }))),
      };
      // A turn that ended on /wrap-up waits for the close, whose notice stands in for it (Chester, December 25,
      // 2026: the Corral notice and then the ntfy one were one too many). It goes after all if git still shows
      // work left to push after TURN_HOLD, since then nothing is closed.
      if (!wrapWillClose(w)) events.push(turn);
      else if (!wrapSeen.has(w.id)) turnHeld.set(w.id, { turn, at: Date.now() });
    }
  }
  for (const [id, held] of turnHeld) {
    const w = live.find((x) => x.id === id);
    if (!w || wrapSeen.has(id) || !wrapWillClose(w)) turnHeld.delete(id);
    else if (Date.now() - held.at >= TURN_HOLD) { turnHeld.delete(id); events.push(held.turn); }
  }
  for (const id of lastSeen.keys()) if (!live.some((w) => w.id === id)) lastSeen.delete(id);
  for (const id of questionSeen.keys()) if (!live.some((w) => w.id === id)) questionSeen.delete(id);
  watchPrimed = true;
  if (push.prefs.asked) events.push(...asked);
  events.push(...earlyWarnings(live));
  if (!events.length || (push.prefs.away && macIdleSeconds() < AWAY_SECONDS)) return;
  for (const e of events) deliver(e);
}

// A question Claude asks (its AskUserQuestion dialog) gets a notice each time a new one opens, also the next
// question of the same dialog (its key changes). Its ntfy copy has one button when an answer is marked
// "(Recommended)": that answer. The answers' words never go to ntfy, whose topic anyone with its name can read.
const questionSeen = new Map(); // window id -> the key of the question last seen open
function questionNotice(w) {
  if (w.claude?.waitingFor !== 'input needed') { questionSeen.delete(w.id); return null; }
  const s = sessions.get(w.id);
  const q = s ? windowQuestion(s, w.claude) : null;
  if (!q || questionSeen.get(w.id) === q.key) return null;
  questionSeen.set(w.id, q.key);
  if (!watchPrimed || w.muted || !push.prefs.question) return null;
  const pick = q.multi ? null : q.options.find((o) => !o.free && /\(Recommended\)/.test(o.label));
  return {
    kind: 'question', brief: 'Claude is asking a question.', title: `${w.label} asks`, body: q.text.slice(0, 220),
    tag: w.id, url: `/m?w=${w.id}`,
    ntfyActions: actButtons(w, pick ? [{ label: 'Recommended', act: { type: 'question', choice: pick.n, key: q.key } }] : []),
  };
}

// Buttons on ntfy notices (Chester, December 25, 2026: answer from the notice, and quick replies on "your
// turn"). Each button is an ntfy http action, which the phone sends from the notice itself, without opening
// the app. It posts a random one-time code to POST /api/act/<code> through Corral's tailnet address, so
// buttons go only when `tailscale serve` carries that address; anyone reading the topic sees the link, but no
// device outside the tailnet can reach it. A new notice for a window drops the codes of its older notices,
// and using one code drops its siblings, so a notice is answered once. The answer is checked as the phone
// page's would be (answerPrompt and answerQuestion compare the key; a reply needs Claude idle with nothing
// typed), and a refusal comes back as an ntfy notice saying why.
// Hand-off from Safari to the Home Screen app (Chester, December 26, 2026: an ntfy tap "opens the webpage of
// Corral in browser but not this open Corral"). iOS opens an ntfy link in Safari, and no link can open a Home
// Screen web app, whose storage is apart from Safari's. So the Safari page leaves the window here
// (POST /api/handoff) and the Home Screen app takes it when it comes to the front (POST /api/handoff/take).
// One at a time, taken once, and dropped after two minutes so an old tap never pulls the app away later.
const HANDOFF_TTL = 120000;
let handoff = null; // {id, t}
function leaveHandoff(id) {
  const s = typeof id === 'string' ? sessions.get(id) : null;
  if (!s || s.exited) return { status: 404, error: 'no such window' };
  handoff = { id, t: Date.now() };
  console.log(`handoff ${s.label}: left for the Home Screen app`);
  return { status: 200, ok: true };
}
function takeHandoff() {
  const h = handoff;
  handoff = null;
  return { window: h && Date.now() - h.t < HANDOFF_TTL ? h.id : null };
}
const ACT_TTL = 24 * 3600 * 1000;
const actCodes = new Map(); // code -> {windowId, label, act: {type, choice, key, text}, created, from?: 'widget', state?}
function actButtons(w, buttons) {
  const now = Date.now();
  for (const [code, a] of actCodes) if ((a.windowId === w.id && !a.from) || now - a.created > ACT_TTL) actCodes.delete(code);
  if (!tailnet?.served || !buttons.length) return null;
  return buttons.map(({ label, act }) => {
    const code = crypto.randomBytes(16).toString('hex');
    actCodes.set(code, { windowId: w.id, label: w.label, act, created: now });
    return { action: 'http', label: label.slice(0, 40), url: `${tailnet.origin}/api/act/${code}`, method: 'POST', clear: true };
  });
}
// The same buttons on the iPhone widget (Chester, December 25, 2026: "Can the Claude widget also have added
// functionality built in similar to these new features?"): Allow and Deny on a permission prompt, Recommended on
// a question that marks one, and the quick replies on a finished turn, as [{label, code}] for one overview row.
// The codes stay the same while the window's state does, so each widget read gets the ones it had, and they are
// kept apart from the ntfy codes (a notice does not drop the widget's, nor the widget's a notice's).
function widgetActs(r) {
  const c = r.claude;
  let state = null;
  let buttons = [];
  if (r.prompt?.key && c?.waitingFor === 'permission prompt') {
    state = `p:${r.prompt.key}`;
    buttons = [{ label: 'Allow', act: { type: 'permission', choice: '1', key: r.prompt.key } }, { label: 'Deny', act: { type: 'permission', choice: 'deny', key: r.prompt.key } }];
  } else if (r.question?.key && !r.question.multi) {
    const pick = r.question.options?.find((o) => !o.free && /\(Recommended\)/.test(o.label));
    state = `q:${r.question.key}`;
    if (pick) buttons = [{ label: 'Recommended', act: { type: 'question', choice: pick.n, key: r.question.key } }];
  } else if (c?.status === 'idle' && !c.waitingFor && !c.cleared && !c.compacted && !c.wrapped && !r.queued) {
    state = `t:${c.since}`;
    buttons = ntfy.view().replies.map((text) => ({ label: text, act: { type: 'type', text } }));
  }
  const now = Date.now();
  const mine = [...actCodes].filter(([, a]) => a.from === 'widget' && a.windowId === r.id);
  if (mine.length && mine[0][1].state === state && now - mine[0][1].created <= ACT_TTL) return mine.map(([code, a]) => ({ label: a.button, code }));
  for (const [code] of mine) actCodes.delete(code);
  if (!tailnet?.served) return [];
  return buttons.map(({ label, act }) => {
    const code = crypto.randomBytes(16).toString('hex');
    actCodes.set(code, { windowId: r.id, label: r.label, button: label, act, created: now, from: 'widget', state });
    return { label, code };
  });
}
// A quick reply: typed into the window only while its Claude is idle with nothing in its input box.
function typeReply(s, text) {
  const c = windowClaude(s);
  if (!c) return { status: 409, error: 'Claude is no longer running in its window' };
  if (c.status !== 'idle' || c.waitingFor) return { status: 409, error: c.status === 'busy' ? 'Claude is working again' : 'Claude is waiting for an answer' };
  if (queueLib.inputDraft(screenLines(s.id, true)) !== '') return { status: 409, error: 'something is typed in its input box' };
  return typePrompt(s, text);
}
async function useAct(code) {
  if (typeof code !== 'string' || !/^[0-9a-f]{32}$/.test(code)) return { status: 400, error: 'bad code' };
  const a = actCodes.get(code);
  if (!a) {
    console.log('button refused: unknown or used code');
    return { status: 409, error: 'This button is unknown or was already used.' };
  }
  for (const [k, o] of actCodes) if (o.windowId === a.windowId && o.from === a.from) actCodes.delete(k);
  const s = sessions.get(a.windowId);
  let r;
  if (Date.now() - a.created > ACT_TTL) r = { status: 409, error: 'the button is more than 24 hours old' };
  else if (!s || s.exited) r = { status: 409, error: 'its window is closed' };
  else if (!s.tmux) r = { status: 409, error: 'this window has no tmux session' };
  else if (a.act.type === 'permission') r = answerPrompt(s, a.act.choice, a.act.key);
  else if (a.act.type === 'question') r = answerQuestion(s, a.act.choice, a.act.key);
  else r = typeReply(s, a.act.text);
  const what = a.act.type === 'type' ? 'reply' : `${a.act.type} ${a.act.choice}`;
  console.log(`${a.from || 'ntfy'} button ${a.label}: ${what}: ${r.status}${r.error ? ` ${r.error}` : ''}`);
  if (r.status === 200) return { status: 200, ok: true };
  const why = `${r.error[0].toUpperCase()}${r.error.slice(1)}`.replace(/([^.])$/, '$1.');
  // The widget shows the refusal itself, from this answer.
  if (!a.from) ntfy.send({ title: `${a.label}: not sent`, brief: why, tag: 'act' });
  return { status: 409, error: `Not sent: ${r.error}` };
}

// Closing a wrapped-up window's space by itself (Chester, December 25, 2026: "can wrap-up be followed
// immediately by a close automatically?"). A window is wrapped up when its last typed prompt was /wrap-up,
// Claude is idle, and git shows nothing left to push (wrapState). Entering that state closes its herdr space
// and the space's windows, as the Mac's Close space… does (the folder stays), after wrapRefusal checks it all
// again. One notice says it was closed, or why not. A later /wrap-up in the same window closes again only
// after the window left the state. The Alerts switch "Close a space after /wrap-up" (pref wrapped) turns it off.
const wrapSeen = new Set(); // ids of the windows that are wrapped up now (closed, tried, or passed over)
let wrapPrimed = false;
const turnHeld = new Map(); // window id -> {turn, at}: a "your turn" notice waiting on the close
const TURN_HOLD = 30000;
// Whether a watcher row's last typed prompt is /wrap-up with Claude idle, from the same facts the pages use.
// The transcript file comes from claudeAsks' cache, so this costs no search of the project folders.
function wrapDone(w) {
  const c = w.claude;
  if (c?.status !== 'idle') return false;
  const transcript = askFiles.get(c.sessionId);
  if (!transcript) return false;
  const ref = { sessionId: c.sessionId, transcript };
  return !restState(ref) && isWrapUp(lastSent(ref)?.text);
}
const wrapWillClose = (w) => Boolean(push.prefs.wrapped && w.space && wrapDone(w));
// One watcher pass: starts the close of each window that has just become wrapped up. Returns the closes'
// promises (for tests).
function wrapCloses(live) {
  for (const id of wrapSeen) if (!live.some((w) => w.id === id)) wrapSeen.delete(id);
  const started = [];
  for (const w of live) {
    if (!wrapDone(w)) { wrapSeen.delete(w.id); continue; }
    if (wrapSeen.has(w.id)) continue;
    // Before the watcher's first look, a finished /wrap-up is old news: a space left open then stays open
    // (git may not have answered yet, so this goes by the prompt alone).
    if (!wrapPrimed) { wrapSeen.add(w.id); continue; }
    if (!wrapState(w.claude.cwd)) continue; // git has not answered, or shows work left to push
    wrapSeen.add(w.id);
    if (!push.prefs.wrapped || !w.space) continue;
    started.push(closeWrapped({ windowId: w.id, spaceId: w.space, label: w.label, muted: Boolean(w.muted) }));
  }
  wrapPrimed = true;
  return started;
}
// Why a wrapped-up window's space is not to be closed after all, or null when it is. Everything is read
// afresh: the window and Claude's status, the last typed prompt, git (not its 10-second cache), and herdr.
async function wrapRefusal(target) {
  const row = overview({ screens: false }).find((r) => r.id === target.windowId && !r.exited);
  if (!row) return 'its window is closed';
  const c = row.claude;
  if (!c) return 'Claude is no longer running in its window';
  if (c.status !== 'idle') return c.status === 'busy' ? 'Claude is working again' : 'Claude is waiting for you';
  if (restState(c) || !isWrapUp(lastSent(c)?.text)) return 'something was typed after /wrap-up';
  if (!(await wrapCheck(c.cwd))) return 'git shows work not pushed';
  const snap = await herdrSnapshot();
  if (!snap.available) return 'herdr is not reachable';
  if (!snap.spaces.some((s) => s.id === target.spaceId)) return 'its herdr space is already closed';
  return null;
}
// Closes one wrapped-up window's space, then sends one notice: through ntfy when it is on, else Web Push
// (not both), and not for a muted window or, with "away" on, while the Mac is in use.
async function closeWrapped(target) {
  let why = await wrapRefusal(target);
  let r = null;
  if (!why) {
    r = await closeSpace(target.spaceId);
    if (r.status !== 200) why = r.error;
  }
  const title = why ? `${target.label} not closed` : `${target.label} closed`;
  const body = why ? `${why[0].toUpperCase()}${why.slice(1)}.` : 'Its /wrap-up finished with the work pushed, so Corral closed its herdr space. The folder stays.';
  console.log(why ? `wrapped close refused for ${target.label} (${target.windowId}): ${why}` : `wrapped close: ${target.label} (${target.windowId})`);
  if (!target.muted && !(push.prefs.away && macIdleSeconds() < AWAY_SECONDS)) deliver({ kind: 'wrapped', brief: body, title, body, tag: `${target.windowId}-wrapped`, url: `/m?w=${target.windowId}` });
  return why ? { status: 409, error: `Not closed: ${why}.` } : r;
}
// Messages Claude sent with its PushNotification tool (lib/asks.js), one event each, for windows not muted.
// Web Push shows the message; ntfy, on a public server, says only that Claude sent one. A window's transcript
// is looked up once per conversation (transcriptFile reads every project folder).
const asks = asksLib.createAsks();
const askFiles = new Map(); // Claude conversation id -> its transcript file
function claudeAsks(live) {
  const events = [];
  const keep = new Set();
  for (const w of live) {
    const id = w.claude?.sessionId;
    if (!id) continue;
    let file = askFiles.get(id);
    if (!file) { file = transcriptFile({ sessionId: id }); if (!file) continue; askFiles.set(id, file); }
    keep.add(file);
    for (const message of asks.since(file)) {
      if (w.muted) continue;
      events.push({ kind: 'asked', brief: 'Claude sent you a notification.', title: w.label, body: message, tag: `${w.id}-asked`, url: `/m?w=${w.id}` });
    }
  }
  asks.keepOnly(keep);
  for (const id of askFiles.keys()) if (!live.some((w) => w.claude?.sessionId === id)) askFiles.delete(id);
  return events;
}

// Context near auto-compact, and plan limits nearly used up (lib/alerts.js). Reading every window's transcript
// usage costs more than the status check, so this runs every 30 seconds, not every 3. Each kind is checked
// even with its setting off, so turning it on later does not announce what was already there.
const ALERT_EVERY = 30000;
const alerts = alertsLib.createAlerts();
let alertsAt = 0;
// The context line is learned from the newest auto-compacts in the transcript index (lib/alerts.js contextLine),
// which reads every transcript, so it is brought up to date every 5 minutes, not every 30 seconds. Each look
// uses what the last read found.
const COMPACTS_EVERY = 300000;
let compactsAt = 0;
function earlyWarnings(live, now = Date.now()) {
  if (now - alertsAt < ALERT_EVERY) return [];
  alertsAt = now;
  if (now - compactsAt >= COMPACTS_EVERY) { compactsAt = now; convIndex.refresh(); }
  const rows = live.filter((w) => w.claude?.sessionId).map((w) => ({
    id: w.id, label: w.label, sessionId: w.claude.sessionId,
    used: windowUsage({ sessionId: w.claude.sessionId })?.context?.used ?? null,
  }));
  const found = [...alerts.context(rows, alertsLib.contextLine(convIndex.recentCompacts(alertsLib.RECENT))), ...alerts.limits(limits.read(LIMITS_FILE), now)];
  alerts.prime();
  return found.filter((e) => (e.kind === 'context' ? push.prefs.context : push.prefs.limits));
}
const ntfy = ntfyLib.createNtfy(path.join(DATA_DIR, 'ntfy.json'));

// The MacBook's battery (lib/battery.js): a warning at 25% and 10% while it runs on battery, and at 5% a mark on
// each window whose Claude is working or waiting. Checked every minute, whether or not a phone is subscribed.
// The warnings ignore the "away" setting: a forgotten charger drains the battery while the Mac is in use too.
let battery = null; // { pct, onBattery } from the last check, or null with no battery
let liveRows = []; // the live windows watchWindows saw last
const batteryWatch = batteryLib.createBatteryWatch();
function checkBattery(now = Date.now()) {
  try { battery = batteryLib.parse(cp.execFileSync('/usr/bin/pmset', ['-g', 'batt'], { encoding: 'utf8', timeout: 3000 })); } catch { battery = null; }
  const { events, mark } = batteryWatch.step(battery);
  if (mark) {
    const labels = [];
    for (const w of liveRows) {
      const s = sessions.get(w.id);
      if (!s || !['busy', 'waiting'].includes(w.claude?.status)) continue;
      s.lowBattery = { at: now, pct: battery.pct, idle: w.claude.status !== 'busy' };
      labels.push(w.label);
    }
    events.push(batteryLib.markEvent(battery.pct, labels));
  }
  if (!push.prefs.battery) return events;
  for (const e of events) deliver(e);
  return events;
}
// A window keeps its mark until its Claude starts a new turn: it has to stop working (or be waiting) once,
// and then work again.
function clearBatteryMarks(live) {
  for (const w of live) {
    const s = sessions.get(w.id);
    if (!s?.lowBattery) continue;
    if (w.claude?.status !== 'busy') s.lowBattery.idle = true;
    else if (s.lowBattery.idle) delete s.lowBattery;
  }
}
// Scheduled `claude -p` runs on this Mac and the Macs named in job-hosts (lib/jobs.js).
const JOB_HOSTS_FILE = process.env.CORRAL_JOB_HOSTS_FILE || path.join(os.homedir(), '.config', 'corral', 'job-hosts');
// This Mac's name: the one Tailscale knows it by, else its host name.
const thisMacName = () => tailnet?.machine || os.hostname().replace(/\.local$/, '');
const jobs = jobsLib.createJobs({ hostsFile: JOB_HOSTS_FILE, thisMac: thisMacName });
// A notice when one of them starts to fail, looked for every 10 minutes. Like the battery's, it ignores the "away"
// setting: it is sent once, so one held back would be lost.
const jobWatch = jobsLib.createJobWatch();
async function checkJobs() {
  const events = jobWatch.step((await jobs.list(true)).machines);
  if (!push.prefs.jobs) return events;
  for (const e of events) deliver(e);
  return events;
}

// Prompts waiting their turn (lib/queue.js): each window whose Claude has finished, with nothing typed in its
// input box, gets the next one. Queues of windows that are gone are forgotten.
const QUEUE_FILE = path.join(DATA_DIR, 'queue.json');
const queue = queueLib.createQueue(QUEUE_FILE);
function runQueue(live) {
  queue.prune(new Set(live.map((w) => w.id)));
  for (const w of live) {
    const item = queue.due(w.id, w.claude);
    if (!item) continue;
    const s = sessions.get(w.id);
    if (!s.tmux || queueLib.inputDraft(screenLines(w.id, true)) !== '') continue; // something typed, or no input box
    const r = typePrompt(s, item.text);
    if (r.typed) queue.sent(w.id, item.id);
  }
}

// Types /clear into a window whose /pause turn just wrote its pause note, and "go" into the window whose
// conversation the pause hook then loaded the note into (lib/autogo.js).
const autoGo = autoGoLib.createAutoGo(path.join(CLAUDE_DIR, 'state', 'pause-resume-injected.json'));
// The note file the user's own resolver names for a folder, so Corral and /pause agree on it.
function pauseNotePath(cwd) {
  try {
    return cp.execFileSync('bash', [path.join(CLAUDE_DIR, 'scripts', 'pause-path.sh')], { cwd, encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null;
  } catch { return null; }
}
const autoClear = autoGoLib.createAutoClear(pauseNotePath);
function runAutoGo(live) {
  for (const w of live) {
    const c = w.claude;
    const sent = c?.status === 'idle' && !c.waitingFor ? lastSent(c) : null;
    const go = autoGo.due(c);
    const prompt = go || autoClear.due(c, sent, w.cwd);
    if (!prompt) continue;
    const s = sessions.get(w.id);
    if (!s.tmux || queueLib.inputDraft(screenLines(w.id, true)) !== '') continue; // something typed, or no input box
    if (!typePrompt(s, prompt).typed) continue;
    if (go) autoGo.sent(c.sessionId); else autoClear.sent(c, sent);
    console.log(`typed "${prompt}" in ${w.label} ${go ? 'after /clear loaded its pause note' : 'after /pause wrote its note'}`);
  }
}

// Types "continue" into a window that a plan limit stopped, once the limit resets (lib/limitgo.js), while its
// Claude is idle with nothing typed. The stop is read from the transcript's tail (the file from claudeAsks'
// cache), again only when the file grew. Alerts switch: "Continue after a plan limit resets" (pref resume).
const limitGo = limitGoLib.createLimitGo();
const stopCache = new BoundedMap(200); // transcript file -> {size, stop}
function limitStopOf(file) {
  try {
    const { size } = fs.statSync(file);
    const hit = stopCache.get(file);
    if (hit?.size === size) return hit.stop;
    const stop = limitGoLib.limitStop(tailLines(file, 64 * 1024));
    stopCache.set(file, { size, stop });
    return stop;
  } catch { return null; }
}
function runLimitGo(live) {
  if (!push.prefs.resume) return;
  const now = Date.now();
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  let lim; // the limits strip's reset times, read only when a stop names no time
  for (const w of live) {
    const c = w.claude;
    if (c?.status !== 'idle' || c.waitingFor) continue;
    const file = askFiles.get(c.sessionId);
    const stop = file ? limitStopOf(file) : null;
    if (!stop) continue;
    if (lim === undefined) lim = limits.read(LIMITS_FILE);
    if (!limitGo.due(c.sessionId, stop, now, tz, lim)) continue;
    const s = sessions.get(w.id);
    if (!s.tmux || queueLib.inputDraft(screenLines(w.id, true)) !== '') continue; // something typed, or no input box
    typePrompt(s, limitGoLib.WORD); // cannot refuse here: Claude is running and waits on nothing
    limitGo.sent(c.sessionId, stop);
    console.log(`typed "${limitGoLib.WORD}" in ${w.label} after its plan limit reset`);
  }
}

// Photos from the phone are kept 14 days, then deleted.
const UPLOAD_DAYS = 14;
function pruneUploads() {
  let files = [];
  try { files = fs.readdirSync(UPLOAD_DIR); } catch { return; }
  const cutoff = Date.now() - UPLOAD_DAYS * 86400000;
  let n = 0;
  for (const f of files) {
    const p = path.join(UPLOAD_DIR, f);
    try { if (/^(photo|file)-/.test(f) && fs.statSync(p).mtimeMs < cutoff) { fs.unlinkSync(p); n++; } } catch {}
  }
  if (n) console.log(`deleted ${n} upload(s) older than ${UPLOAD_DAYS} days`);
}

const PUSH_HOSTS = ['push.apple.com', 'fcm.googleapis.com', 'push.services.mozilla.com', 'notify.windows.com'];
function cleanSubscription(b) {
  const s = b?.subscription;
  if (!s || typeof s.endpoint !== 'string' || s.endpoint.length > 2048) return null;
  // Only the browsers' own push services, so the server never posts to an address a page made up.
  try {
    const u = new URL(s.endpoint);
    if (u.protocol !== 'https:' || !PUSH_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`))) return null;
  } catch { return null; }
  if (typeof s.keys?.p256dh !== 'string' || typeof s.keys?.auth !== 'string') return null;
  // Buffer.from never throws on bad base64url; it decodes to fewer bytes, which the lengths catch.
  if (Buffer.from(s.keys.p256dh, 'base64url').length !== 65 || Buffer.from(s.keys.auth, 'base64url').length !== 16) return null;
  return { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } };
}

let backupTimer = null;
function saveBackup() {
  clearTimeout(backupTimer);
  try { writeJson(BACKUP_FILE, { version: 1, savedAt: new Date().toISOString(), windows: openWindows() }); }
  catch (e) { console.error('backup save failed:', e.message); }
}
function saveBackupSoon() {
  clearTimeout(backupTimer);
  backupTimer = setTimeout(saveBackup, 1000);
  backupTimer.unref();
}

// Runs once at startup, after adoptSessions(): whatever the backup lists that is not running now can be restored.
function prepareRestore() {
  const prev = readJsonFile(BACKUP_FILE);
  const gone = (prev?.windows || []).filter((w) => w && typeof w.id === 'string' && !sessions.has(w.id));
  if (gone.length) {
    try { writeJson(RESTORE_FILE, { version: 1, savedAt: prev.savedAt, windows: gone }); }
    catch (e) { console.error('restore list save failed:', e.message); }
    console.log(`${gone.length} window(s) from ${prev.savedAt} can be restored`);
  }
}

// A conversation ID is used only if it is well formed and Claude Code has that conversation on disk.
function resumableId(id) {
  if (typeof id !== 'string' || !UUID.test(id)) return null;
  const projects = path.join(CLAUDE_DIR, 'projects');
  try {
    return fs.readdirSync(projects).some((d) => fs.existsSync(path.join(projects, d, `${id}.jsonl`))) ? id : null;
  } catch { return null; }
}

function restoreList() {
  const r = readJsonFile(RESTORE_FILE);
  return r && Array.isArray(r.windows) ? r : { savedAt: null, windows: [] };
}

// Reopens every window in restore.json. The page sends no paths or IDs; everything comes from that file.
function restoreWindows() {
  const restored = [];
  const plain = [];
  for (const w of restoreList().windows) {
    if (!w || typeof w.label !== 'string') continue;
    const space = typeof w.space === 'string' && /^[\w-]+$/.test(w.space) ? w.space : null;
    const resume = resumableId(w.claudeSession);
    if (w.claudeSession && !resume) plain.push(w.label);
    const cwd = resume && typeof w.claudeCwd === 'string' ? w.claudeCwd : typeof w.cwd === 'string' ? w.cwd : null;
    try { restored.push(publicSession(createSession(cwd, w.label, space, null, resume))); } catch {}
  }
  try { fs.unlinkSync(RESTORE_FILE); } catch {}
  return { sessions: restored, notResumed: plain };
}

// With CORRAL_AUTO_RESTORE=1 (the login item, or a restart from corral-watch.js), a start that finds windows
// a restart took away reopens them without waiting for the Restore button, and tells the phone.
function autoRestore() {
  if (process.env.CORRAL_AUTO_RESTORE !== '1' || !restoreList().windows.length) return null;
  const r = restoreWindows();
  const n = r.sessions.length;
  const body = `Reopened ${n} window${n === 1 ? '' : 's'} after a restart.${r.notResumed.length ? ` Started fresh: ${r.notResumed.join(', ')}.` : ''}`;
  console.log(`auto-restore: ${body}`);
  pushAll({ title: 'Corral is back', body, tag: 'restore', url: '/m' });
  return r;
}

// Ends a Corral window: its tmux session, its process, and the pages attached to it.
function endSession(s) {
  if (s.tmux) { try { tmux('kill-session', '-t', SESSION_PREFIX + s.id); } catch {} }
  try { s.pty.kill(); } catch {}
  for (const ws of s.clients) ws.close();
  sessions.delete(s.id);
  saveBackupSoon();
}

// Closes a herdr space from the Mac page's space menu. The Corral windows opened for the space end
// first, then herdr closes the space and its panes. The folder stays, so the project moves to
// Inactive projects.
async function closeSpace(id) {
  const snap = await herdrSnapshot();
  if (!snap.available) return { status: 502, error: 'herdr not reachable' };
  const sp = snap.spaces.find((s) => s.id === id);
  if (!sp) return { status: 404, error: 'no such space' };
  const mine = [...sessions.values()].filter((s) => s.space === id);
  for (const s of mine) endSession(s);
  const closed = await new Promise((resolve) => {
    cp.execFile(HERDR, ['workspace', 'close', id], { timeout: 10000 }, (err) => resolve(!err));
  });
  if (!closed) return { status: 502, error: 'herdr could not close the space' };
  console.log(`closed space ${sp.label} (${id}, ${sp.root}) and ${mine.length} window(s)`);
  await herdrSnapshot(); // refreshes the ledger's open set
  return { status: 200, ok: true, label: sp.label, windows: mine.length };
}

// Every open herdr space with its last prompt, for the /spaces page, and today's counts kept for its table.
async function spaceUse(now = Date.now()) {
  const snap = await herdrSnapshot();
  if (!snap.available) return { status: 502, error: 'herdr not reachable' };
  const windows = new Map();
  for (const s of sessions.values()) if (s.space && !s.exited) windows.set(s.space, (windows.get(s.space) || 0) + 1);
  const prompts = promptIndex();
  const rows = spaceUseLib.build({ spaces: snap.spaces, prompts, keep: spaceStore.data.keep, groups: categories.assign, windows, now });
  const c = spaceUseLib.counts(rows);
  spaceStore.record(c, now);
  return { status: 200, asOf: now, since: prompts.first, rows, counts: c, trend: spaceStore.data.trend, closed: spaceStore.data.closed };
}

// The Tailnet pages, Artifacts, and files a space's conversations produced, for the menu under its name on the
// /spaces page: what the transcripts hold now, added to what was found before (lib/spacelinks.js).
async function spaceLinksFor(id) {
  const snap = await herdrSnapshot();
  if (!snap.available) return { status: 502, error: 'herdr not reachable' };
  const root = snap.spaces.find((s) => s.id === id)?.root;
  if (!root) return { status: 404, error: 'no such space, or it has no folder' };
  const found = spaceLinks.findLinks({ root, roots: snap.spaces.map((s) => s.root).filter(Boolean), projects: PROJECTS_DIR(), cache: linkCache });
  const items = spaceLinks.merge(spaceStore.data.links[root]?.items || [], found, { root });
  spaceStore.links(root, items);
  return { status: 200, root, items };
}

// Closes a space from the /spaces page, and lists it there under "Closed from this page" so it can be reopened.
async function closeSpaceFromPage(id) {
  const sp = (await herdrSnapshot()).spaces.find((s) => s.id === id);
  const r = await closeSpace(id);
  if (r.status === 200 && sp?.root) spaceStore.closed(sp.root, sp.label);
  return r;
}

// Reopens a space closed from the /spaces page, and takes it off that list.
async function reopenFromPage(root) {
  const r = await reopenProject(root);
  if (r.status === 200 || r.status === 409) spaceStore.reopened(root);
  return r;
}

// Creates a herdr space for a ledger project, then re-sorts the spaces alphabetically with the
// existing herdr-sort-spaces script (best effort; the new space is kept either way).
// Makes a herdr space for a project in the ledger, or for one of the new repos. A space closed until a date
// passes its own root and label as `known`, so it comes back even after its ledger entry was forgotten.
async function reopenProject(root, known) {
  const e = ledger.get(root) || known || newRepos().find((r) => r.root === root) || otherRepos().find((r) => r.root === root);
  if (!e) return { status: 404, error: 'unknown project' };
  const snap = await herdrSnapshot();
  if (!snap.available) return { status: 502, error: 'herdr not reachable' };
  if (snap.spaces.some((s) => s.root === root)) return { status: 409, error: 'already open in herdr' };
  try { if (!fs.statSync(root).isDirectory()) throw new Error('not a folder'); } catch { return { status: 410, error: 'folder no longer exists' }; }
  let label = e.label;
  if (snap.spaces.some((s) => s.label === label)) label = `${path.basename(path.dirname(root))}/${path.basename(root)}`;
  const created = await new Promise((resolve) => {
    cp.execFile(HERDR, ['workspace', 'create', '--cwd', root, '--label', label, '--no-focus'], { timeout: 10000 }, (err) => resolve(!err));
  });
  if (!created) return { status: 502, error: 'herdr could not create the space' };
  await new Promise((resolve) => cp.execFile(SORT_BIN, ['--apply'], { timeout: 15000 }, () => resolve()));
  await herdrSnapshot(); // refreshes the ledger's open set
  return { status: 200, ok: true, label };
}

// Makes a new project from the phone's Start sheet: a folder in the repos folder, a git repo in it (so it
// counts as a new repo), and a herdr space for it. A herdr that cannot make the space still leaves the
// folder, and the phone starts a plain window there.
const PROJECT_NAME = /^[A-Za-z0-9][\w.-]{0,99}$/;
async function createProject(name) {
  if (typeof name !== 'string' || !PROJECT_NAME.test(name)) return { status: 400, error: 'A folder name can use letters, digits, dots, dashes, and underscores.' };
  const root = path.join(REPOS_DIR, name);
  const shown = root.replace(os.homedir(), '~');
  if (fs.existsSync(root)) return { status: 409, error: `${shown} already exists.` };
  try { fs.mkdirSync(root, { recursive: true }); } catch { return { status: 500, error: `Could not make ${shown}.` }; }
  const git = await new Promise((resolve) => cp.execFile('git', ['init', '-q'], { cwd: root, timeout: 10000 }, (err) => resolve(!err)));
  if (!git) {
    fs.rmSync(root, { recursive: true, force: true });
    return { status: 500, error: `Could not start a git repo in ${shown}.` };
  }
  const made = await reopenProject(root);
  const space = made.ok ? (await herdrSnapshot()).spaces.find((s) => s.root === root)?.id || null : null;
  return { status: 201, root, label: made.label || name, space, ...(made.ok ? {} : { warning: made.error }) };
}

// Follows a project folder that was moved or renamed on disk. Asked for on December 5, 2026, after a
// rename left the space, the ledger, and the window on the old name. The caller moves the folder first.
// herdr 0.9.3 follows a folder that moves: its space keeps its id and reports the new folder, but keeps the
// old name (seen that day: space w6B read ~/repos/arlo-dashboard, still named arlo-root). So the usual
// case is one `herdr workspace rename`. A space that still reports the old folder is replaced: a new space
// is made for the new folder, the Corral windows of the old space move to it, and the old space is closed.
// A space whose name was not the folder's name keeps its name. The ledger entry, the category, the TO-DO
// and Later lists, and the spaces closed until a date all move to the new folder.
async function renameProject(from, to, newLabel) {
  const abs = (p) => typeof p === 'string' && path.isAbsolute(p) && p.length < 1024;
  if (!abs(from) || !abs(to) || from === to) return { status: 400, error: 'from and to must be two different absolute paths' };
  const entry = ledger.get(from);
  if (!entry) return { status: 404, error: 'unknown project' };
  if (fs.existsSync(from)) return { status: 409, error: 'the old folder still exists; move the folder first' };
  try { if (!fs.statSync(to).isDirectory()) throw new Error('not a folder'); } catch { return { status: 410, error: 'the new folder does not exist; move the folder first' }; }
  const snap = await herdrSnapshot(); // this can add the new folder to the ledger, when herdr followed it
  if (!snap.available) return { status: 502, error: 'herdr not reachable' };
  const label = newLabel || (entry.label === path.basename(from) ? path.basename(to) : entry.label);
  const followed = snap.spaces.find((s) => s.root === to);
  const old = followed ? null : snap.spaces.find((s) => s.root === from);
  const herdr = (args) => new Promise((resolve) => cp.execFile(HERDR, args, { timeout: 10000 }, (err) => resolve(!err)));
  let space = followed ? followed.id : null;
  let warning = null;
  if (followed && followed.label !== label && !await herdr(['workspace', 'rename', followed.id, label])) warning = 'herdr could not rename the space';
  if (old) {
    if (!await herdr(['workspace', 'create', '--cwd', to, '--label', label, '--no-focus'])) return { status: 502, error: 'herdr could not create the space' };
    space = (await herdrSnapshot()).spaces.find((s) => s.root === to)?.id || null;
    if (!space) return { status: 502, error: 'herdr did not list the new space' };
    if (!await herdr(['workspace', 'close', old.id])) warning = 'herdr could not close the old space';
  }
  if (space) await new Promise((resolve) => cp.execFile(SORT_BIN, ['--apply'], { timeout: 15000 }, () => resolve()));
  // A window of the project's space stays with it. A window with no space that sat in the folder follows it.
  const was = (followed || old)?.id;
  const moved = [...sessions.values()].filter((s) => !s.exited && (s.space ? s.space === was : s.cwd === from));
  for (const s of moved) {
    if (s.space) s.space = space;
    if (s.cwd === from) s.cwd = to;
    if (s.label === entry.label) s.label = label;
    if (s.tmux) { try { tmux('set-option', '-t', SESSION_PREFIX + s.id, '@corral_label', s.label); if (s.space) tmux('set-option', '-t', SESSION_PREFIX + s.id, '@corral_space', s.space); } catch {} }
  }
  ledger.delete(from);
  ledger.set(to, { ...entry, root: to, label, lastSeen: Date.now() });
  saveLedger();
  const swap = (list) => list.map((r) => (r === from ? to : r));
  if (Object.hasOwn(categories.assign, from)) { categories.assign[to] = categories.assign[from]; delete categories.assign[from]; }
  categories.todo = swap(categories.todo);
  categories.later = swap(categories.later);
  saveCategories();
  until.moved(from, to, label);
  rootCache = { at: 0, map: new Map() };
  saveBackupSoon();
  await herdrSnapshot(); // refreshes the ledger's open set
  console.log(`renamed project ${from} to ${to} (${moved.length} window(s)${space ? `, space ${space}` : ''})`);
  return { status: 200, ok: true, label, space, windows: moved.length, ...(warning && { warning }) };
}

// Rename space… on the Mac page (lib/rename.js): gives a space a new name and its folder the same name, in the
// same parent folder. renamePlan is the dialog's look ahead (what blocks it, what is worth knowing, and the
// GitHub repo it could rename too); renameSpace does it. Claude Code writes its conversation by path, so the
// space closes first (as Close space… does), then the folder, its ~/.claude/projects folders, and its
// ~/.claude.json entries move, renameProject moves the ledger, the category, the lists, and "closed until"
// items, and the space opens again with each conversation resumed in it.
const GH_BIN = process.env.CORRAL_GH_BIN || 'gh';
const GH_ENV = () => cleanEnv({ PATH: `${process.env.PATH}:/opt/homebrew/bin:/usr/local/bin` }); // a Dock start has a bare PATH
const CLAUDE_JSON = () => path.join(os.homedir(), '.claude.json');
const RENAME_SETTLE_MS = Number(process.env.CORRAL_RENAME_SETTLE_MS ?? 2000); // then ~/.claude.json is checked again
const SHELL_NAMES = new Set(['zsh', '-zsh', 'bash', '-bash', 'sh', 'fish', 'tmux', 'login', 'herdr', 'claude', 'caffeinate']);
const runProgram = (file, args, opts = {}) => new Promise((resolve) => {
  cp.execFile(file, args, { timeout: 30000, maxBuffer: 4 * 1024 * 1024, env: cleanEnv(), ...opts }, (err, out, errOut) => {
    resolve({ ok: !err, out: String(out || '').trim(), err: String(errOut || err?.message || '').trim() });
  });
});
const alivePid = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const inFolder = (p, root) => typeof p === 'string' && (p === root || p.startsWith(`${root}/`));

// The live Claude Code instances whose folder is the project or inside it, from their session files.
function claudesIn(root) {
  let names = [];
  try { names = fs.readdirSync(path.join(CLAUDE_DIR, 'sessions')).filter((n) => /^\d+\.json$/.test(n)); } catch { return []; }
  return names.map((n) => readJsonFile(path.join(CLAUDE_DIR, 'sessions', n)))
    .filter((d) => d && Number(d.pid) > 0 && inFolder(d.cwd, root) && alivePid(Number(d.pid)))
    .map((d) => ({ pid: Number(d.pid), sessionId: d.sessionId, name: d.name || null }));
}

// Programs, not shells and not Claude Code, whose working folder is in the project. They keep running after
// the move, in the moved folder, but a path they hold to the old name stops working. Report only. A program
// under one of the Claude Codes that close, or in a herdr pane, ends with the space, so it is left out (the
// first live check, December 24, 2026, listed the tail and printf of a pane's shell start).
async function programsIn(root, closing) {
  const r = await runProgram('lsof', ['-a', '-d', 'cwd', '-Fpcn', '-u', String(process.getuid())], { timeout: 15000 });
  const tree = await runProgram('ps', ['-axo', 'pid=,ppid=,comm='], { timeout: 5000 });
  const parent = new Map();
  const named = new Map();
  for (const line of tree.out.split('\n')) {
    const m = line.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/);
    if (m) { parent.set(Number(m[1]), Number(m[2])); named.set(Number(m[1]), path.basename(m[3])); }
  }
  const ends = (pid) => {
    for (let p = pid, i = 0; p > 1 && i < 64; p = parent.get(p), i++) if (closing.has(p) || named.get(p) === 'herdr') return true;
    return false;
  };
  const hits = [];
  let pid = null;
  let cmd = '';
  for (const line of r.out.split('\n')) {
    if (line[0] === 'p') pid = Number(line.slice(1));
    else if (line[0] === 'c') cmd = line.slice(1);
    else if (line[0] === 'n' && pid && inFolder(line.slice(1), root) && !SHELL_NAMES.has(cmd) && !ends(pid)) hits.push(`${cmd} (pid ${pid})`);
  }
  return [...new Set(hits)];
}

// What a rename to `name` would do, and what stops it.
async function renamePlan(id, name) {
  if (typeof id !== 'string' || typeof name !== 'string') return { status: 400, error: 'bad json' };
  name = name.trim();
  if (!renameLib.NAME_OK.test(name)) return { status: 400, error: 'A name uses letters, digits, dots, dashes, and underscores, and starts with a letter or digit.' };
  const snap = await herdrSnapshot();
  if (!snap.available) return { status: 502, error: 'herdr not reachable' };
  const sp = snap.spaces.find((s) => s.id === id);
  if (!sp) return { status: 404, error: 'no such space' };
  const root = sp.root;
  if (!root || !path.isAbsolute(root) || !fs.statSync(root, { throwIfNoEntry: false })?.isDirectory()) return { status: 409, error: 'this space has no project folder' };
  if (root === os.homedir() || path.dirname(root) === root) return { status: 409, error: 'Corral does not rename your home folder' };
  const to = path.join(path.dirname(root), name);
  if (to === root && sp.label === name) return { status: 400, error: `It is called ${name} already.` };
  const blockers = [];
  const notes = [];
  // On a Mac's disk a new name that differs only in capitals is the same folder, which a rename can change.
  if (to !== root && to.toLowerCase() !== root.toLowerCase() && fs.existsSync(to)) blockers.push(`A folder ${to} exists already.`);
  const windows = [...sessions.values()].filter((s) => !s.exited && s.space === id);
  const claudes = windows.map((s) => windowClaude(s)).filter(Boolean);
  if (claudes.some((c) => c.status === 'busy')) blockers.push('Claude is working in this space. Rename it when Claude waits for you.');
  const mine = new Set(claudes.map((c) => c.sessionId));
  const running = to === root ? [] : claudesIn(root);
  const others = running.filter((c) => !mine.has(c.sessionId));
  if (others.length) blockers.push(`Claude Code also runs in this folder outside the space's window (${others.map((c) => `pid ${c.pid}`).join(', ')}). Close it first.`);
  let github = null;
  if (to !== root) {
    const url = (await runProgram('git', ['-C', root, 'remote', 'get-url', 'origin'], { timeout: 10000 })).out;
    const gh = renameLib.githubOf(url);
    if (gh && gh.repo === path.basename(root)) { // a folder of another name keeps its repo's name
      const view = await runProgram(GH_BIN, ['repo', 'view', `${gh.owner}/${gh.repo}`, '--json', 'isPrivate'], { env: GH_ENV() });
      let isPrivate = null;
      try { isPrivate = JSON.parse(view.out).isPrivate === true; } catch {}
      if (isPrivate === null) notes.push(`gh could not read ${gh.owner}/${gh.repo}, so its name stays.`);
      else if (!isPrivate) notes.push(`${gh.owner}/${gh.repo} is public, so its name stays (a new name breaks its links).`);
      else {
        const taken = (await runProgram(GH_BIN, ['repo', 'view', `${gh.owner}/${name}`, '--json', 'name'], { env: GH_ENV() })).ok;
        if (taken) notes.push(`${gh.owner}/${name} exists already on GitHub, so the repo keeps its name.`);
        else github = { owner: gh.owner, repo: gh.repo, url };
      }
    }
    if (renameLib.venvNamesPath(root, root)) notes.push('.venv names the old path. Make it again after the rename.');
    const progs = await programsIn(root, new Set(running.map((c) => c.pid)));
    if (progs.length) notes.push(`Still running in the folder: ${progs.slice(0, 6).join(', ')}${progs.length > 6 ? ', and more' : ''}. Each keeps its old path.`);
  }
  return {
    status: 200, space: id, root, to, name, label: sp.label, folder: to !== root,
    windows: windows.length, conversations: claudes.map((c) => c.sessionId), github, blockers, notes,
  };
}

async function renameSpace(body) {
  const plan = await renamePlan(body?.space, body?.name);
  if (plan.status !== 200) return plan;
  if (plan.blockers.length) return { status: 409, error: plan.blockers.join(' ') };
  const { space: id, root, to, name } = plan;
  const herdr = (args) => runProgram(HERDR, args, { timeout: 10000 }).then((r) => r.ok);
  if (!plan.folder) { // only the space's name changes; the folder has the name already
    if (!await herdr(['workspace', 'rename', id, name])) return { status: 502, error: 'herdr could not rename the space' };
    const e = ledger.get(root); // a space in a temporary folder has no entry
    if (e) { e.label = name; saveLedger(); }
    for (const s of sessions.values()) {
      if (s.space !== id || s.exited) continue;
      s.label = name;
      if (s.tmux) { try { tmux('set-option', '-t', SESSION_PREFIX + s.id, '@corral_label', name); } catch {} }
    }
    await herdrSnapshot();
    return { status: 200, ok: true, root, label: name, space: id, warnings: [] };
  }
  const warnings = [];
  let github = null;
  if (body.github === true) { // first, so a refusal changes nothing
    if (!plan.github) return { status: 409, error: 'The GitHub repo cannot be renamed from here.' };
    const { owner, repo, url } = plan.github;
    const r = await runProgram(GH_BIN, ['repo', 'rename', name, '--repo', `${owner}/${repo}`, '--yes'], { env: GH_ENV() });
    if (!r.ok) return { status: 502, error: `gh could not rename ${owner}/${repo}: ${r.err.slice(0, 200)}` };
    const newUrl = renameLib.renamedUrl(url, repo, name);
    if (!(await runProgram('git', ['-C', root, 'remote', 'set-url', 'origin', newUrl])).ok) warnings.push(`Set origin to ${newUrl} by hand.`);
    github = `${owner}/${name}`;
  }
  const pids = claudesIn(root).map((c) => c.pid);
  const closed = await closeSpace(id);
  if (closed.status !== 200) return { ...closed, error: `${closed.error}${github ? ` (the GitHub repo is ${github} now)` : ''}` };
  for (let i = 0; i < 100 && pids.some(alivePid); i++) await new Promise((r) => setTimeout(r, 100));
  // Opens the space again where the folder is, with each conversation resumed in it.
  const reopen = async (where, label) => {
    const made = await reopenProject(where, { root: where, label });
    if (made.status !== 200) { warnings.push(`The space did not open again: ${made.error}`); return null; }
    const sp = (await herdrSnapshot()).spaces.find((s) => s.root === where);
    for (const c of plan.conversations) {
      const r = sp ? resumeConversation(sp.id, where, c) : { error: 'no space' };
      if (r.status !== 201) warnings.push(`Conversation ${c} did not resume (${r.error}). In Terminal: cd ${shq(where)} && claude --resume ${c}`);
    }
    return sp?.id || null;
  };
  try {
    fs.renameSync(root, to);
  } catch (e) {
    await reopen(root, plan.label);
    return { status: 500, error: `The folder could not be renamed: ${e.message}. The space is open again under its old name.`, warnings };
  }
  try {
    const moved = renameLib.moveProjectDirs(PROJECTS_DIR(), root, to);
    if (moved.some((m) => m.includes('stayed in'))) warnings.push(`Claude Code project folder: ${moved.join('; ')}`);
  } catch (e) { warnings.push(`Claude Code's project folder did not move: ${e.message}`); }
  try {
    renameLib.moveClaudeJson(CLAUDE_JSON(), root, to);
    await new Promise((r) => setTimeout(r, RENAME_SETTLE_MS));
    renameLib.moveClaudeJson(CLAUDE_JSON(), root, to); // a session that held the old copy may have written it back
  } catch (e) { warnings.push(`~/.claude.json was not changed: ${e.message}`); }
  const r = await renameProject(root, to, name);
  if (r.status !== 200) warnings.push(`Corral's lists did not follow the folder: ${r.error}`); // no space is open, so no herdr warning
  const space = await reopen(to, name);
  console.log(`renamed space ${plan.label} to ${name} (${root} -> ${to}${github ? `, ${github}` : ''})`);
  return { status: 200, ok: true, root: to, label: name, space, github, warnings: [...warnings, ...plan.notes] };
}

// herdr stores each space's project folder as identity_cwd in session.json. A pane's own cwd
// drifts when the user cd's, so the file tree roots at the identity folder when it is known.
function identityRoots() {
  try {
    const d = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.config/herdr/session.json'), 'utf8'));
    return new Map((d.workspaces || []).filter((w) => w.identity_cwd).map((w) => [w.id, w.identity_cwd]));
  } catch { return new Map(); }
}

function herdrSnapshot() {
  return new Promise((resolve) => {
    cp.execFile(HERDR, ['api', 'snapshot'], { maxBuffer: 32 * 1024 * 1024, timeout: 5000 }, (err, out) => {
      if (err) return resolve({ available: false, error: String(err.message || err), spaces: [] });
      try {
        const snap = JSON.parse(out).result.snapshot;
        const cwdByWs = new Map();
        for (const p of snap.panes || []) if (!cwdByWs.has(p.workspace_id)) cwdByWs.set(p.workspace_id, p.foreground_cwd || p.cwd);
        const roots = identityRoots();
        const spaces = (snap.workspaces || []).map((w) => ({
          id: w.workspace_id, number: w.number, label: w.label, status: w.agent_status,
          panes: w.pane_count, focused: w.focused, cwd: cwdByWs.get(w.workspace_id) || null,
          root: roots.get(w.workspace_id) || cwdByWs.get(w.workspace_id) || null,
        }));
        // Only a real answer counts: an unreachable herdr or an empty list must never mark
        // every project closed.
        if (spaces.length) updateLedger(spaces);
        resolve({ available: true, spaces });
      } catch (e) {
        resolve({ available: false, error: 'could not parse herdr snapshot', spaces: [] });
      }
    });
  });
}

// Space id -> project root, refreshed from herdr when stale or when the id is unknown.
let rootCache = { at: 0, map: new Map() };
async function rootFor(spaceId) {
  if (Date.now() - rootCache.at > 10000 || !rootCache.map.has(spaceId)) {
    const r = await herdrSnapshot();
    rootCache = { at: Date.now(), map: new Map(r.spaces.map((s) => [s.id, s.root])) };
  }
  return rootCache.map.get(spaceId) || null;
}

const TREE_SKIP = new Set(['.git', 'node_modules', '.DS_Store', '__pycache__', '.venv', '.Trash']);
const TREE_MAX = 1000;

// Lists one directory under a space's root. Read-only. The real path of the target (symlinks
// resolved) must stay inside the real root, so neither `..` nor a symlink can leave the project.
function listDir(root, rel, showHidden) {
  if (rel.includes('\0') || path.isAbsolute(rel)) return { status: 400, error: 'bad path' };
  let realRoot, target;
  try {
    realRoot = fs.realpathSync(root);
    target = fs.realpathSync(path.join(realRoot, rel));
  } catch { return { status: 404, error: 'not found' }; }
  const inside = (p) => p === realRoot || p.startsWith(realRoot + path.sep);
  if (!inside(target)) return { status: 403, error: 'outside the project folder' };
  let dirents;
  try { dirents = fs.readdirSync(target, { withFileTypes: true }); } catch { return { status: 404, error: 'not a readable folder' }; }
  const entries = [];
  for (const d of dirents) {
    if (TREE_SKIP.has(d.name) || (!showHidden && d.name.startsWith('.'))) continue;
    let type = d.isDirectory() ? 'dir' : 'file';
    const link = d.isSymbolicLink();
    if (link) {
      try {
        const rp = fs.realpathSync(path.join(target, d.name));
        type = inside(rp) && fs.statSync(rp).isDirectory() ? 'dir' : 'file';
      } catch { type = 'file'; }
    }
    entries.push({ name: d.name, type, link });
  }
  entries.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) : a.type === 'dir' ? -1 : 1));
  return { status: 200, root: realRoot, path: path.relative(realRoot, target), entries: entries.slice(0, TREE_MAX), truncated: entries.length > TREE_MAX };
}

// Open with: a click on a file in a space's tree opens it in a Mac app. The apps offered are the ones
// macOS itself lists for that file; the user's choice per file type is kept in open-with.json.
// The page names a file (space plus relative path) and an app; the server checks both.
const OPEN_WITH_FILE = path.join(DATA_DIR, 'open-with.json');
const APPS_SCRIPT = path.join(__dirname, 'scripts', 'apps-for-file.js');
const openWith = new Map(); // file type -> app path, 'system', or nothing
function loadOpenWith() {
  const d = readJsonFile(OPEN_WITH_FILE);
  if (d && d.defaults && typeof d.defaults === 'object') for (const [k, v] of Object.entries(d.defaults)) if (typeof v === 'string') openWith.set(k, v);
}
function saveOpenWith() {
  try { writeJson(OPEN_WITH_FILE, { version: 1, defaults: Object.fromEntries(openWith) }); return true; } catch (e) { console.error('open-with save failed:', e.message); return false; }
}

// The type a default applies to: the extension (".md"), or the whole name for files without one ("Makefile").
const fileKind = (file) => path.extname(file).toLowerCase() || path.basename(file);

// The project folder a request names: a window's (its space's folder, or the folder it opened in), with
// ?window=, or a space's, with ?space=. The phone page knows windows; the Mac page's tree knows spaces.
const windowRoot = async (s) => (s.space && await rootFor(s.space)) || s.cwd;
async function askedRoot(q) {
  const s = sessions.get(q.get('window') || '');
  return s ? windowRoot(s) : rootFor(q.get('space') || '');
}
const askedFile = async (q) => fileUnder(await askedRoot(q), q.get('path'));
// The same, from a JSON body's window, space, and path.
const bodyFile = (b) => askedFile({ get: (k) => (typeof b[k] === 'string' ? b[k] : null) });

function fileUnder(root, rel) {
  if (!root || typeof rel !== 'string' || !rel || rel.includes('\0') || path.isAbsolute(rel)) return null;
  try {
    const realRoot = fs.realpathSync(root);
    const file = fs.realpathSync(path.join(realRoot, rel));
    if (!file.startsWith(realRoot + path.sep) || !fs.statSync(file).isFile()) return null;
    return file;
  } catch { return null; }
}

// The same for a folder of the project, or the project folder itself when rel is ''.
function dirUnder(root, rel) {
  if (!root || typeof rel !== 'string' || rel.includes('\0') || path.isAbsolute(rel)) return null;
  try {
    const realRoot = fs.realpathSync(root);
    const dir = fs.realpathSync(path.join(realRoot, rel));
    if ((dir !== realRoot && !dir.startsWith(realRoot + path.sep)) || !fs.statSync(dir).isDirectory()) return null;
    return dir;
  } catch { return null; }
}

// Opens a folder in a Finder window. "-a Finder" keeps a bundle folder (Foo.app) from launching.
function openFolder(dir) {
  return new Promise((resolve) => cp.execFile('open', ['-a', 'Finder', dir], { timeout: 10000 }, (err) => resolve(err ? { status: 502, error: 'macOS could not open it' } : { status: 200, ok: true })));
}

function appsFor(file) {
  return new Promise((resolve) => {
    cp.execFile('osascript', ['-l', 'JavaScript', APPS_SCRIPT, file], { timeout: 10000 }, (err, out) => {
      try { resolve(err ? { def: null, apps: [] } : JSON.parse(out)); } catch { resolve({ def: null, apps: [] }); }
    });
  });
}

// The apps for a file. A type macOS knows nothing about gets the apps that open plain text.
async function openChoices(file) {
  const r = await appsFor(file);
  if (r.apps.length) return { ...r, asText: false };
  const sample = path.join(DATA_DIR, 'plain-text-sample.txt');
  try { if (!fs.existsSync(sample)) { fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 }); fs.writeFileSync(sample, '', { mode: 0o600 }); } } catch {}
  const t = await appsFor(sample);
  return { def: null, apps: t.apps, asText: true };
}

// app is 'system' (the macOS default), 'finder' (show it in Finder), 'corral' (the page shows it in the
// viewer; nothing opens here), or the path of one of the offered apps.
async function openFile(file, app) {
  if (app === 'corral') return viewable(file) ? { status: 200, ok: true, view: true } : { status: 400, error: 'Corral shows only markdown files' };
  let args;
  if (app === 'finder') args = ['-R', file];
  else if (app === 'system') {
    if (!(await appsFor(file)).def) return { status: 409, error: 'macOS has no default app for this file' };
    args = [file];
  } else {
    const { apps } = await openChoices(file);
    if (!apps.some((a) => a.path === app)) return { status: 400, error: 'that app does not open this file' };
    args = ['-a', app, file];
  }
  const ok = await new Promise((resolve) => cp.execFile('open', args, { timeout: 10000 }, (err) => resolve(!err)));
  return ok ? { status: 200, ok: true } : { status: 502, error: 'macOS could not open it' };
}

// Images a markdown file in the viewer shows. An SVG can hold script, which an <img> never runs but a page
// opened at the image's own address would, so every image goes out sandboxed: no script, no origin.
const VIEW_IMAGES = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.avif': 'image/avif', '.bmp': 'image/bmp', '.ico': 'image/x-icon',
};
const VIEW_IMAGE_MAX = 20 * 1024 * 1024;
const IMAGE_HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'" };
function imageFile(file) {
  const type = VIEW_IMAGES[fileKind(file)];
  if (!type) return { status: 415, error: 'not an image Corral shows' };
  try {
    if (fs.statSync(file).size > VIEW_IMAGE_MAX) return { status: 413, error: 'This image is over 20 MB, too large to show' };
    return { status: 200, type, data: fs.readFileSync(file) };
  } catch { return { status: 404, error: 'could not read the file' }; }
}

// Every markdown file of a project, for the phone page's list: top folders first, hidden and skipped
// folders left out, links not followed. It stops at MD_LIST_MAX files or MD_WALK_MAX names read.
const MD_LIST_MAX = 500;
const MD_WALK_MAX = 20000;
function markdownFiles(root, listMax = MD_LIST_MAX, walkMax = MD_WALK_MAX) {
  const files = [];
  const queue = [''];
  let seen = 0;
  let truncated = false;
  while (queue.length && !truncated) {
    const dir = queue.shift();
    let dirents;
    try { dirents = fs.readdirSync(path.join(root, dir), { withFileTypes: true }); } catch { continue; }
    dirents.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    for (const d of dirents) {
      if (TREE_SKIP.has(d.name) || d.name.startsWith('.')) continue;
      if (++seen > walkMax || files.length >= listMax) { truncated = true; break; }
      const rel = dir ? `${dir}/${d.name}` : d.name;
      if (d.isDirectory()) queue.push(rel);
      else if (d.isFile() && viewable(d.name)) files.push(rel);
    }
  }
  return { files, truncated };
}

// The files and folders a window's Claude can name with "@", for the phone's autocomplete, relative to the
// folder Claude runs in, as Claude Code resolves them. In a git repo it is what git tracks plus untracked files
// it does not ignore (as Claude Code's own list); elsewhere a walk that skips hidden and TREE_SKIP folders.
// Folders come from the files' paths and end in "/". Kept PATHS_TTL per folder, as each keystroke asks.
const PATHS_MAX = 20000;
const PATHS_TTL = 30 * 1000;
const pathCache = new BoundedMap(50); // folder -> its file list (up to PATHS_MAX names each)
async function pathList(cwd, now = Date.now()) {
  const hit = pathCache.get(cwd);
  if (hit && now - hit.at < PATHS_TTL) return hit.list;
  const out = await git(cwd, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  const files = out === null ? walkFiles(cwd) : out.split('\0').filter(Boolean).slice(0, PATHS_MAX);
  const all = new Set();
  for (const f of files) {
    const parts = f.split('/');
    for (let i = 1; i < parts.length; i++) all.add(`${parts.slice(0, i).join('/')}/`);
    all.add(f);
  }
  const list = [...all];
  pathCache.set(cwd, { at: now, list });
  return list;
}
function walkFiles(root, max = PATHS_MAX) {
  const files = [];
  const queue = [''];
  while (queue.length && files.length < max) {
    const dir = queue.shift();
    let dirents;
    try { dirents = fs.readdirSync(path.join(root, dir), { withFileTypes: true }); } catch { continue; }
    for (const d of dirents) {
      if (TREE_SKIP.has(d.name) || d.name.startsWith('.')) continue;
      const rel = dir ? `${dir}/${d.name}` : d.name;
      if (d.isDirectory()) queue.push(rel);
      else if (d.isFile()) { files.push(rel); if (files.length >= max) break; }
    }
  }
  return files;
}
// The best PATHS_SHOWN matches for what follows "@": a name that starts with it, then a name that holds it,
// then a path that holds it, then a path with its letters in order; shorter paths first within each. Text with
// a "/" matches against the whole path. Nothing typed lists the top level, folders first.
const PATHS_SHOWN = 40;
function matchPaths(list, typed, max = PATHS_SHOWN) {
  const q = typed.toLowerCase();
  const byLength = (a, b) => a.length - b.length || a.localeCompare(b);
  if (!q) {
    const top = list.filter((p) => !p.slice(0, -1).includes('/'));
    return top.sort((a, b) => b.endsWith('/') - a.endsWith('/') || a.localeCompare(b)).slice(0, max);
  }
  const inOrder = (p) => { let i = 0; for (const ch of p) if (ch === q[i]) i++; return i === q.length; };
  const rank = (p) => {
    const lp = p.toLowerCase();
    const name = q.includes('/') ? lp : lp.replace(/\/$/, '').split('/').pop();
    if (name.startsWith(q)) return 0;
    if (name.includes(q)) return 1;
    if (lp.includes(q)) return 2;
    return inOrder(lp) ? 3 : -1;
  };
  return list.map((p) => [rank(p), p]).filter(([r]) => r >= 0)
    .sort((a, b) => a[0] - b[0] || byLength(a[1], b[1])).slice(0, max).map(([, p]) => p);
}

const appName = (p) => (p === 'system' ? 'its macOS default app' : p === 'finder' ? 'Finder' : p === 'corral' ? 'Corral' : path.basename(p, '.app'));

// The viewer: a markdown file shown in a Corral page of its own (/view), as text or drawn. It is the one
// place Corral sends a file's contents to the page, so it reads only markdown types, and only up to VIEW_MAX
// (and the images such a file shows, below).
const VIEW_KINDS = new Set(['.md', '.markdown', '.qmd', '.rmd']);
const VIEW_MAX = 2 * 1024 * 1024;
const viewable = (file) => VIEW_KINDS.has(fileKind(file));
function viewFile(file, since) {
  if (!viewable(file)) return { status: 415, error: 'Corral shows only markdown files' };
  try {
    const st = fs.statSync(file);
    if (st.mtimeMs === since) return { status: 200, unchanged: true }; // the page has this version
    if (st.size > VIEW_MAX) return { status: 413, error: 'This file is over 2 MB, too large to show' };
    return { status: 200, name: path.basename(file), text: fs.readFileSync(file, 'utf8'), modified: st.mtimeMs };
  } catch { return { status: 404, error: 'could not read the file' }; }
}

// Saves a markdown file edited in the viewer or a pop-out tab. Only a markdown file that already exists in
// the project (bodyFile has resolved its real path inside it), up to VIEW_MAX. base is the modified time of
// the version the edit started from: if the file changed since (Claude Code wrote it, say), the save is
// refused with the version on disk, unless force is set. Written in place, so the file keeps its mode.
const SAVE_BODY_MAX = 6 * 1024 * 1024; // VIEW_MAX of text, with room for JSON escapes
function saveFile(file, body) {
  if (!viewable(file)) return { status: 415, error: 'Corral edits only markdown files' };
  if (typeof body.text !== 'string') return { status: 400, error: 'no text to save' };
  if (Buffer.byteLength(body.text) > VIEW_MAX) return { status: 413, error: 'This file would be over 2 MB, too large to save' };
  try {
    const st = fs.statSync(file);
    if (!body.force && st.mtimeMs !== body.base) {
      return { status: 409, error: 'The file changed on disk after you started editing', conflict: true, text: fs.readFileSync(file, 'utf8'), modified: st.mtimeMs };
    }
    fs.writeFileSync(file, body.text);
    return { status: 200, ok: true, modified: fs.statSync(file).mtimeMs };
  } catch { return { status: 500, error: 'could not save the file' }; }
}

// The pop-out page's tabs: any text file of the project (code, data, logs, HTML as its source), shown as
// text with textContent, never parsed as HTML. A file with a NUL byte in its first 8 KB is not text.
function textFile(file, since) {
  try {
    const st = fs.statSync(file);
    if (st.mtimeMs === since) return { status: 200, unchanged: true };
    if (st.size > VIEW_MAX) return { status: 413, error: 'This file is over 2 MB, too large to show' };
    const data = fs.readFileSync(file);
    if (data.subarray(0, 8192).includes(0)) return { status: 415, error: 'This is not a text file' };
    return { status: 200, name: path.basename(file), text: data.toString('utf8'), modified: st.mtimeMs };
  } catch { return { status: 404, error: 'could not read the file' }; }
}

// A PDF for a pop-out tab. Chrome draws it with its own viewer, which runs apart from the page's origin.
const PDF_MAX = 50 * 1024 * 1024;
function pdfFile(file) {
  if (fileKind(file) !== '.pdf') return { status: 415, error: 'not a PDF' };
  try {
    if (fs.statSync(file).size > PDF_MAX) return { status: 413, error: 'This PDF is over 50 MB, too large to show' };
    return { status: 200, data: fs.readFileSync(file) };
  } catch { return { status: 404, error: 'could not read the file' }; }
}

// A fingerprint of the page files (public/, top level): each file's name, size, and modified time. A page
// records it when it loads and shows a "Reload" banner when it changes, since a page keeps running the
// scripts it loaded until it is reloaded (public/fresh.js).
function pageVersion(dir = PUBLIC) {
  const h = crypto.createHash('sha256');
  for (const name of fs.readdirSync(dir).sort()) {
    let st;
    try { st = fs.statSync(path.join(dir, name)); } catch { continue; } // gone since the listing, or a dangling link
    if (st.isFile()) h.update(`${name}:${st.size}:${st.mtimeMs}\n`);
  }
  return h.digest('hex').slice(0, 16);
}

function send(res, code, body, type = 'application/json; charset=utf-8') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function serveFile(res, file) {
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, { error: 'not found' });
    send(res, 200, data, TYPES[path.extname(file)] || 'application/octet-stream');
  });
}

function readJson(req, max = 64 * 1024) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > max) req.destroy(); });
    req.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch { resolve(null); } });
    req.on('close', () => resolve(null)); // a body over the limit destroys the request, and 'end' never comes
  });
}

const server = http.createServer(async (req, res) => {
  const access = requestAccess(req);
  if (!access) {
    const why = refusalReason(req);
    if (!why) return send(res, 403, { error: 'bad host' });
    if ((req.headers.accept || '').includes('text/html')) return send(res, 403, refusalPage(why), 'text/html; charset=utf-8');
    return send(res, 403, { error: `${why.title}. ${why.fix}` });
  }
  const url = new URL(req.url, `http://${req.headers.host}`);
  const mutating = req.method !== 'GET' && req.method !== 'HEAD';
  // A button on an ntfy notice (useAct): the ntfy app posts it with no Origin and no body, so its one-time
  // code stands in for both checks. It still needs a tailnet login or this Mac.
  const button = req.method === 'POST' && url.pathname.match(/^\/api\/act\/([^/]*)$/);
  if (button) {
    const { status, ...r } = await useAct(button[1]);
    return send(res, status, r);
  }
  if (mutating) {
    if (!access.origins.has(req.headers.origin || '')) return send(res, 403, { error: 'bad origin' });
    if (!(req.headers['content-type'] || '').startsWith('application/json')) return send(res, 415, { error: 'json only' });
  }

  if (url.pathname === '/api/herdr' && req.method === 'GET') return send(res, 200, await herdrSnapshot());
  if (url.pathname === '/api/categories' && req.method === 'GET') return send(res, 200, categories);
  if (url.pathname === '/api/categories' && req.method === 'POST') {
    const clean = cleanCategories(await readJson(req));
    if (!clean) return send(res, 400, { error: 'bad categories' });
    categories = clean;
    return saveCategories() ? send(res, 200, categories) : send(res, 500, { error: 'could not save' });
  }
  if (url.pathname === '/api/quick' && req.method === 'GET') return send(res, 200, { replies: quickReplies() });
  if (url.pathname === '/api/quick' && req.method === 'POST') {
    const replies = cleanQuick(await readJson(req));
    if (!replies) return send(res, 400, { error: 'bad quick replies' });
    try { writeJson(QUICK_FILE, { version: 1, replies }); } catch (e) { console.error('quick replies save failed:', e.message); return send(res, 500, { error: 'could not save' }); }
    return send(res, 200, { replies });
  }
  if (url.pathname === '/api/clientlog' && req.method === 'POST') {
    const body = await readJson(req);
    if (!Array.isArray(body?.events) || body.events.length > 50) return send(res, 400, { error: 'bad client log' });
    const at = new Date().toISOString();
    const lines = body.events.map(cleanClientEvent).filter(Boolean)
      .map((e) => ({ ...e, at, page: String(body.page).slice(0, 100), ua: (req.headers['user-agent'] || '').slice(0, 200) }));
    try { appendClientLog(lines); } catch (e) { console.error('client log write failed:', e.message); return send(res, 500, { error: 'could not save' }); }
    return send(res, 200, { kept: lines.length });
  }
  if (url.pathname === '/api/projects' && req.method === 'GET') {
    await herdrSnapshot(); // keeps the open/inactive split current
    return send(res, 200, { projects: ledgerView(), newRepos: newRepos(), reposDir: REPOS_DIR.replace(os.homedir(), '~') });
  }
  if (url.pathname === '/api/projects/other' && req.method === 'GET') {
    await herdrSnapshot(); // a space made a moment ago is in the ledger, so it is left out
    return send(res, 200, { repos: otherRepos() });
  }
  if (url.pathname === '/api/projects/hide' && req.method === 'POST') {
    const body = await readJson(req);
    if (!body || typeof body.root !== 'string') return send(res, 400, { error: 'bad json' });
    if (!newRepos().some((r) => r.root === body.root)) return send(res, 404, { error: 'not a new repo' });
    hideRepo(body.root);
    return send(res, 200, { ok: true });
  }
  if (url.pathname === '/api/projects/reopen' && req.method === 'POST') {
    const body = await readJson(req);
    if (!body || typeof body.root !== 'string') return send(res, 400, { error: 'bad json' });
    const r = await reopenProject(body.root);
    return send(res, r.status, r);
  }
  if (url.pathname === '/api/projects/create' && req.method === 'POST') {
    const body = await readJson(req);
    if (!body) return send(res, 400, { error: 'bad json' });
    const { status, ...r } = await createProject(body.name);
    return send(res, status, r);
  }
  if (url.pathname === '/api/spaces/close' && req.method === 'POST') {
    const body = await readJson(req);
    if (!body || typeof body.space !== 'string') return send(res, 400, { error: 'bad json' });
    const { status, ...r } = await closeSpace(body.space);
    return send(res, status, r);
  }
  if (url.pathname === '/api/spaces/rename' && req.method === 'GET') {
    const { status, ...r } = await renamePlan(url.searchParams.get('space'), url.searchParams.get('name'));
    return send(res, status, r);
  }
  if (url.pathname === '/api/spaces/rename' && req.method === 'POST') {
    const body = await readJson(req);
    if (!body) return send(res, 400, { error: 'bad json' });
    const { status, ...r } = await renameSpace(body);
    return send(res, status, r);
  }
  if (url.pathname === '/api/projects/rename' && req.method === 'POST') {
    const body = await readJson(req);
    if (!body) return send(res, 400, { error: 'bad json' });
    const { status, ...r } = await renameProject(body.from, body.to);
    return send(res, status, r);
  }
  if (url.pathname === '/api/projects/forget' && req.method === 'POST') {
    const body = await readJson(req);
    if (!body || typeof body.root !== 'string') return send(res, 400, { error: 'bad json' });
    await herdrSnapshot(); // the open set can be up to 30 seconds old
    if (openRoots.has(body.root)) return send(res, 409, { error: 'a space is open for this project' });
    if (!ledger.delete(body.root)) return send(res, 404, { error: 'unknown project' });
    saveLedger();
    console.log(`forgot project ${body.root}`);
    return send(res, 200, { ok: true });
  }
  if (url.pathname === '/api/files' && req.method === 'GET') {
    const root = await askedRoot(url.searchParams);
    if (!root) return send(res, 404, { error: 'unknown space' });
    const r = listDir(root, url.searchParams.get('path') || '', url.searchParams.get('hidden') === '1');
    return send(res, r.status, r);
  }
  if (url.pathname === '/api/open-with' && req.method === 'GET') {
    const file = await askedFile(url.searchParams);
    if (!file) return send(res, 404, { error: 'no such file in this space' });
    const kind = fileKind(file);
    const c = await openChoices(file);
    return send(res, 200, { name: path.basename(file), kind, saved: openWith.get(kind) || null, ...c, viewable: viewable(file) });
  }
  if (url.pathname === '/api/view' && req.method === 'GET') {
    const file = await askedFile(url.searchParams);
    if (!file) return send(res, 404, { error: 'no such file in this project' });
    const { status, ...r } = viewFile(file, Number(url.searchParams.get('since') || NaN));
    return send(res, status, r);
  }
  if (url.pathname === '/api/text' && req.method === 'GET') {
    const file = await askedFile(url.searchParams);
    if (!file) return send(res, 404, { error: 'no such file in this project' });
    const { status, ...r } = textFile(file, Number(url.searchParams.get('since') || NaN));
    return send(res, status, r);
  }
  if (url.pathname === '/api/pdf' && req.method === 'GET') {
    const file = await askedFile(url.searchParams);
    if (!file) return send(res, 404, { error: 'no such file in this project' });
    const r = pdfFile(file);
    if (r.error) return send(res, r.status, { error: r.error });
    res.writeHead(200, { 'Content-Type': 'application/pdf', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    return res.end(r.data);
  }
  if (url.pathname === '/api/image' && req.method === 'GET') {
    const file = await askedFile(url.searchParams);
    if (!file) return send(res, 404, { error: 'no such file in this project' });
    const r = imageFile(file);
    if (r.error) return send(res, r.status, { error: r.error });
    res.writeHead(200, { 'Content-Type': r.type, ...IMAGE_HEADERS });
    return res.end(r.data);
  }
  // Opens a file. With no app, uses the saved default for its type, or answers needsChoice.
  if (url.pathname === '/api/open' && req.method === 'POST') {
    const body = await readJson(req);
    if (!body) return send(res, 400, { error: 'bad json' });
    const file = await bodyFile(body);
    if (!file) return send(res, 404, { error: 'no such file in this space' });
    const kind = fileKind(file);
    const app = typeof body.app === 'string' && body.app ? body.app : openWith.get(kind);
    if (!app) return send(res, 200, { needsChoice: true });
    const r = await openFile(file, app);
    if (r.ok && body.remember && app !== 'finder') { openWith.set(kind, app); saveOpenWith(); }
    if (!r.ok && !body.app && openWith.has(kind)) return send(res, 200, { needsChoice: true, error: r.error }); // a saved app that is gone
    const { status, ...result } = r;
    return send(res, status, { ...result, kind, app: appName(app), remembered: openWith.get(kind) === app });
  }
  // Opens a folder of the project in Finder: the right-click menu of a folder in a file tree.
  if (url.pathname === '/api/open-folder' && req.method === 'POST') {
    const body = await readJson(req);
    if (!body) return send(res, 400, { error: 'bad json' });
    const get = (k) => (typeof body[k] === 'string' ? body[k] : null);
    const dir = dirUnder(await askedRoot({ get }), get('path'));
    if (!dir) return send(res, 404, { error: 'no such folder in this project' });
    const { status, ...result } = await openFolder(dir);
    return send(res, status, result);
  }
  if (url.pathname === '/api/save' && req.method === 'POST') {
    const body = await readJson(req, SAVE_BODY_MAX);
    if (!body) return send(res, 400, { error: 'bad json' });
    const file = await bodyFile(body);
    if (!file) return send(res, 404, { error: 'no such file in this project' });
    const { status, ...r } = saveFile(file, body);
    return send(res, status, r);
  }
  if (url.pathname === '/api/open-with/forget' && req.method === 'POST') {
    const body = await readJson(req);
    if (!body || typeof body.kind !== 'string') return send(res, 400, { error: 'bad json' });
    openWith.delete(body.kind);
    return saveOpenWith() ? send(res, 200, { ok: true }) : send(res, 500, { error: 'could not save' });
  }
  if (url.pathname === '/api/sessions' && req.method === 'GET') {
    return send(res, 200, { sessions: [...sessions.values()].map(publicSession) });
  }
  if (url.pathname === '/api/sessions' && req.method === 'POST') {
    const body = await readJson(req);
    if (!body) return send(res, 400, { error: 'bad json' });
    const space = typeof body.space === 'string' && /^[\w-]+$/.test(body.space) ? body.space : null;
    // One window per space. A second click on a space (a double-click, or a click while its window sits
    // minimized) gets the window that is already open rather than a duplicate. Requests are handled one at
    // a time, so two quick clicks cannot both get through.
    const existing = space && [...sessions.values()].find((x) => !x.exited && (x.space === space || (!x.space && body.cwd && x.cwd === body.cwd)));
    // With an opening prompt, the window that is already open gets the prompt typed into its Claude Code.
    // A window handed a task is marked `summoned` (when), and the Mac's page brings it into view at once
    // rather than leaving it in the bottom bar, since the task was sent there to be worked on now. A job
    // that starts work nobody asked to watch sends `quiet`, and its window waits in the bottom bar.
    const prompt = cleanPrompt(body.prompt);
    if (existing && prompt) {
      const { status, ...r } = typePrompt(existing, prompt);
      if (r.typed && body.quiet !== true) existing.summoned = Date.now();
      return send(res, status, { ...r, existing: publicSession(existing) });
    }
    if (existing) return send(res, 409, { error: 'this space already has a window', existing: publicSession(existing) });
    try {
      const s = createSession(body.cwd, body.label, space, typeof body.agent === 'string' ? body.agent : null, null, prompt);
      if (prompt && body.quiet !== true) s.summoned = Date.now();
      // Which program a new window got, and from where: on November 26, 2026 three windows opened as plain
      // shells, and nothing showed whether the page had asked for one.
      console.log(`opened ${s.label} from ${access.remote ? 'another device' : 'this Mac'}: ${AGENTS[body.agent] || 'a plain shell'}`);
      // Started from another device: the Mac's page puts it in the bottom bar rather than in a zone.
      if (access.remote) {
        s.remote = true;
        if (s.tmux) { try { tmux('set-option', '-t', SESSION_PREFIX + s.id, '@corral_remote', '1'); } catch {} }
      }
      return send(res, 201, publicSession(s));
    } catch (e) {
      return send(res, 500, { error: `could not start shell: ${e.message}` });
    }
  }
  if (url.pathname === '/api/weekly' && req.method === 'GET') return send(res, 200, weekly());
  if (url.pathname === '/api/space-use' && req.method === 'GET') {
    const { status, ...r } = await spaceUse();
    return send(res, status, r);
  }
  if (url.pathname === '/api/space-use/links' && req.method === 'GET') {
    const { status, ...r } = await spaceLinksFor(url.searchParams.get('space') || '');
    return send(res, status, r);
  }
  if (url.pathname === '/api/space-use/keep' && req.method === 'POST') {
    const body = await readJson(req);
    const err = body ? spaceStore.keep(body.root, body.days === undefined ? null : body.days) : 'bad json';
    return err ? send(res, 400, { error: err }) : send(res, 200, { ok: true, keep: spaceStore.data.keep[body.root] || null });
  }
  if (url.pathname === '/api/space-use/close' && req.method === 'POST') {
    const body = await readJson(req);
    if (!body || typeof body.space !== 'string') return send(res, 400, { error: 'bad json' });
    const { status, ...r } = await closeSpaceFromPage(body.space);
    return send(res, status, r);
  }
  if (url.pathname === '/api/space-use/reopen' && req.method === 'POST') {
    const body = await readJson(req);
    if (!body || typeof body.root !== 'string') return send(res, 400, { error: 'bad json' });
    const { status, ...r } = await reopenFromPage(body.root);
    return send(res, status, r);
  }
  if (url.pathname === '/api/overview' && req.method === 'GET') {
    const rows = overview();
    // The iPhone widget asks with ?acts=1 for the codes of its buttons (widgetActs).
    if (url.searchParams.get('acts') === '1') for (const r of rows) r.acts = widgetActs(r);
    return send(res, 200, { machine: thisMacName(), sessions: rows, limits: limits.read(LIMITS_FILE), battery });
  }
  if (url.pathname === '/api/locate' && req.method === 'GET') {
    // Says where files are on the Mac, so only the Mac's own page may ask.
    if (!access.local) return send(res, 403, { error: 'only from this Mac' });
    const q = url.searchParams;
    const found = await locateFile(q.get('name'), Number(q.get('size')), Number(q.get('modified')));
    return found ? send(res, 200, { path: found }) : send(res, 404, { error: 'not found on this Mac' });
  }
  if (url.pathname === '/api/history' && req.method === 'GET') {
    const { status, ...r } = pastConversations(await askedRoot(url.searchParams));
    return send(res, status, r);
  }
  if (url.pathname === '/api/history/export' && req.method === 'GET') {
    const q = url.searchParams;
    const r = exportConversation(await askedRoot(q), q.get('id'), q.get('format') || 'md');
    if (r.error) return send(res, r.status, { error: r.error });
    res.writeHead(200, { 'Content-Type': r.type, 'Content-Disposition': `attachment; filename="${r.name}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    return res.end(r.body);
  }
  if (url.pathname === '/api/history/resume' && req.method === 'POST') {
    const body = await readJson(req);
    if (typeof body?.space !== 'string') return send(res, 400, { error: 'bad json' });
    const { status, ...r } = resumeConversation(body.space, await rootFor(body.space), body.id, cleanPrompt(body.prompt));
    return send(res, status, r);
  }
  if (url.pathname === '/api/search' && req.method === 'GET') return send(res, 200, await searchConversations(url.searchParams.get('q') || ''));
  if (url.pathname === '/api/search/resume' && req.method === 'POST') {
    const body = await readJson(req);
    const { status, ...r } = await resumeFound(body?.id);
    return send(res, status, r);
  }
  if (url.pathname === '/api/until' && req.method === 'GET') return send(res, 200, { items: until.list() });
  if (url.pathname === '/api/until' && req.method === 'POST') {
    const body = await readJson(req);
    if (!body) return send(res, 400, { error: 'bad json' });
    const { status, ...r } = await closeUntil(body);
    return send(res, status, r);
  }
  const untilAct = url.pathname.match(/^\/api\/until\/(open|forget)$/);
  if (untilAct && req.method === 'POST') {
    const item = until.get((await readJson(req))?.id);
    if (!item) return send(res, 404, { error: 'no such closed window' });
    if (untilAct[1] === 'forget') { until.remove(item.id); return send(res, 200, { ok: true }); }
    const { status, ...r } = await openUntil(item, 'opened by hand');
    return send(res, status, r);
  }
  if (url.pathname === '/api/cleanup' && req.method === 'GET') return send(res, 200, { windows: windowAges() });
  if (url.pathname === '/api/paused' && req.method === 'GET') return send(res, 200, await pausedSpaces());
  if (url.pathname === '/api/paused/note' && req.method === 'GET') {
    const n = pauseLib.read(PAUSE_DIR(), await askedRoot(url.searchParams));
    return n ? send(res, 200, n) : send(res, 404, { error: 'this space has no pause note' });
  }
  if (url.pathname === '/api/totals' && req.method === 'GET') {
    await convIndex.refresh();
    return send(res, 200, convIndex.totals());
  }
  // For scripts/corral-health.js: the server answers, with how long it has run and how many windows it has.
  if (url.pathname === '/api/health' && req.method === 'GET') {
    return send(res, 200, { ok: true, version: pageVersion(), uptime: Math.round(process.uptime()), windows: [...sessions.values()].filter((x) => !x.exited).length });
  }
  if (url.pathname === '/api/version' && req.method === 'GET') return send(res, 200, { version: pageVersion() });
  // scripts/corral-hook.js --ask, from this Mac only: a question to hold (POST), then whether it has its answers.
  if (url.pathname === '/api/hook/ask' && req.method === 'POST') {
    if (!access.local) return send(res, 403, { error: 'only from this Mac' });
    const ev = await readJson(req);
    const id = hookAsks.register(ev);
    if (id) announceAsk(ev.session_id);
    return id ? send(res, 200, { id }) : send(res, 400, { error: 'not a question' });
  }
  const held = url.pathname.match(/^\/api\/hook\/ask\/([0-9a-f]{16})$/);
  if (held && req.method === 'GET') {
    if (!access.local) return send(res, 403, { error: 'only from this Mac' });
    const r = hookAsks.poll(held[1]);
    return r ? send(res, 200, r) : send(res, 404, { error: 'no such question' });
  }
  if (url.pathname === '/api/hub' && req.method === 'GET') return send(res, 200, { url: urlFile(HUB_FILE), watch: urlFile(WATCH_FILE) });
  if (url.pathname === '/api/remote' && req.method === 'GET') {
    return send(res, 200, { url: tailnet?.served ? tailnet.url : null, machine: tailnet?.machine || null, remote: Boolean(access.remote) });
  }
  const hist = url.pathname.match(/^\/api\/sessions\/([\w-]+)\/history$/);
  if (hist && req.method === 'GET') {
    const s = sessions.get(hist[1]);
    if (!s || !s.tmux || s.exited) return send(res, 404, { error: 'no such window' });
    try { return send(res, 200, windowHistory(s.id), 'text/plain; charset=utf-8'); } catch { return send(res, 500, { error: 'could not read the window' }); }
  }
  const act = url.pathname.match(/^\/api\/sessions\/([\w-]+)\/(prompt|answer|changes|upload|key|rename|mute|last|conversation|sent-file|screen|tool|agents|model|prompts|commands|paths|fork|markdown|queue|park|choose)$/);
  if (act) {
    const s = sessions.get(act[1]);
    if (!s || s.exited) return send(res, 404, { error: 'no such window' });
    if (act[2] === 'prompt' && req.method === 'GET') {
      const c = settled(windowClaude(s));
      return send(res, 200, {
        prompt: isPrompt(c) ? windowPrompt(s, c) : null,
        question: c?.waitingFor === 'input needed' ? windowQuestion(s, c) : null,
      });
    }
    if (act[2] === 'answer' && req.method === 'POST') {
      if (!s.tmux) return send(res, 409, { error: 'this window has no tmux session' });
      const body = await readJson(req);
      if (!body || typeof body.choice !== 'string') return send(res, 400, { error: 'bad json' });
      const key = typeof body.key === 'string' ? body.key : null;
      // {question: true} answers Claude's question dialog; otherwise the answer is to a permission prompt.
      const { status, ...r } = body.question ? answerQuestion(s, body.choice, key, body.text) : answerPrompt(s, body.choice, key);
      // Each answer is logged (the choice's number, not any words typed), so a report of a question that would
      // not take an answer can be checked: on December 8, 2026 nothing showed what had been tried.
      console.log(`answer ${s.label}: ${body.question ? 'question' : 'prompt'} ${body.choice.slice(0, 8)} from ${access.remote ? 'another device' : 'this Mac'}: ${status}${r.error ? ` ${r.error}` : ''}${r.submitted ? ' (sent by the hook)' : ''}`);
      return send(res, status, r);
    }
    if (act[2] === 'choose' && req.method === 'POST') {
      const { status, ...r } = chooseAnswers(s, await readJson(req));
      console.log(`choose ${s.label}: ${r.text || '-'} from ${access.remote ? 'another device' : 'this Mac'}: ${status}${r.error ? ` ${r.error}` : ''}`);
      return send(res, status, r);
    }
    if (act[2] === 'key' && req.method === 'POST') {
      if (!s.tmux) return send(res, 409, { error: 'this window has no tmux session' });
      const body = await readJson(req);
      const { status, ...r } = sendCardKey(s, body?.key);
      return send(res, status, r);
    }
    if (act[2] === 'park' && req.method === 'POST') {
      const { status, ...r } = parkWindow(s);
      return send(res, status, r);
    }
    if (act[2] === 'rename' && req.method === 'POST') {
      const { status, ...r } = renameWindow(s, (await readJson(req))?.label);
      return send(res, status, r);
    }
    if (act[2] === 'mute' && req.method === 'POST') {
      const body = await readJson(req);
      if (typeof body?.muted !== 'boolean') return send(res, 400, { error: 'bad json' });
      if (body.muted) push.muted[s.id] = true; else delete push.muted[s.id];
      savePush();
      return send(res, 200, { muted: body.muted });
    }
    if (act[2] === 'last' && req.method === 'GET') {
      try { const { status, ...r } = lastReply(s); return send(res, status, r); } catch { return send(res, 500, { error: 'could not read the transcript' }); }
    }
    if (act[2] === 'prompts' && req.method === 'GET') {
      try { const { status, ...r } = promptList(s); return send(res, status, r); } catch { return send(res, 500, { error: 'could not read the transcript' }); }
    }
    // With tool rows the conversation runs to 150 KB or more, and the phone asks every 3 s, so an unchanged one
    // is answered 304 by its ETag; the browser then hands the page the copy it kept.
    if (act[2] === 'conversation' && req.method === 'GET') {
      let status, r;
      try { ({ status, ...r } = conversation(s)); } catch { return send(res, 500, { error: 'could not read the transcript' }); }
      if (status !== 200) return send(res, status, r);
      const body = JSON.stringify(r);
      const tag = `"${crypto.createHash('sha1').update(body).digest('base64url')}"`;
      if (req.headers['if-none-match'] === tag) { res.writeHead(304, { ETag: tag, 'Cache-Control': 'no-cache' }); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', ETag: tag, 'Cache-Control': 'no-cache' });
      return res.end(body);
    }
    // An image Claude sent with SendUserFile, for Chat: only a path the conversation names, sandboxed as
    // /api/image is. The phone reads the conversation first, so the list is there unless the server restarted.
    // ?shot=<tool_use_id> is an image Claude read, the newest of its turn, from the transcript itself.
    if (act[2] === 'sent-file' && req.method === 'GET') {
      const file = url.searchParams.get('path') || '';
      const shot = url.searchParams.get('shot');
      if (!s.sentFiles) try { conversation(s); } catch { /* the check below answers 404 */ }
      if (shot) {
        const img = s.shotIds?.has(shot) && shotImage(s, shot);
        if (!img) return send(res, 404, { error: 'no such image in this window\'s conversation' });
        res.writeHead(200, { 'Content-Type': img.type, ...IMAGE_HEADERS });
        return res.end(img.data);
      }
      if (!s.sentFiles?.has(file)) return send(res, 404, { error: 'Claude did not send this file in this window' });
      const r = imageFile(file);
      if (r.error) return send(res, r.status, { error: r.error });
      res.writeHead(200, { 'Content-Type': r.type, ...IMAGE_HEADERS });
      return res.end(r.data);
    }
    if (act[2] === 'model' && req.method === 'POST') {
      const body = await readJson(req);
      const pick = (v) => (typeof v === 'string' ? v : undefined);
      const { status, ...r } = await setModel(s, { model: pick(body?.model), effort: pick(body?.effort) });
      return send(res, status, r);
    }
    if (act[2] === 'agents' && req.method === 'POST') {
      const body = await readJson(req);
      const { status, ...r } = await stopAgent(s, typeof body?.text === 'string' ? body.text : '');
      return send(res, status, r);
    }
    if (act[2] === 'tool' && req.method === 'GET') {
      try { const { status, ...r } = toolDetail(s, url.searchParams.get('id')); return send(res, status, r); } catch { return send(res, 500, { error: 'could not read the transcript' }); }
    }
    if (act[2] === 'screen' && req.method === 'GET') {
      const cmd = url.searchParams.get('cmd');
      const { status, ...r } = screenOutput(s, /^[\w-]{1,40}$/.test(cmd || '') ? cmd : '');
      return send(res, status, r);
    }
    if (act[2] === 'commands' && req.method === 'GET') {
      return send(res, 200, { commands: slashCommands(windowClaude(s)?.cwd || s.cwd) });
    }
    if (act[2] === 'fork' && req.method === 'POST') {
      const body = await readJson(req);
      if (!body) return send(res, 400, { error: 'bad json' });
      const { status, ...r } = forkWindow(s, body.at);
      return send(res, status, r);
    }
    if (act[2] === 'paths' && req.method === 'GET') {
      const list = await pathList(windowClaude(s)?.cwd || s.cwd);
      return send(res, 200, { paths: matchPaths(list, (url.searchParams.get('q') || '').slice(0, 200)) });
    }
    if (act[2] === 'queue' && req.method === 'GET') return send(res, 200, { items: queue.list(s.id) });
    // {text} adds a prompt to the end, {remove: id} takes one out, {clear: true} empties the queue.
    if (act[2] === 'queue' && req.method === 'POST') {
      const body = await readJson(req);
      if (!body) return send(res, 400, { error: 'bad json' });
      const { status, ...r } = body.clear === true ? queue.clear(s.id) : typeof body.remove === 'string' ? queue.remove(s.id, body.remove) : queue.add(s.id, body.text);
      return send(res, status, r);
    }
    if (act[2] === 'markdown' && req.method === 'GET') {
      return send(res, 200, markdownFiles(await windowRoot(s)));
    }
    if (act[2] === 'changes' && req.method === 'GET') {
      const { status, ...r } = await windowChanges(s, { countsOnly: url.searchParams.get('counts') === '1' });
      return send(res, status, r);
    }
    if (act[2] === 'upload' && req.method === 'POST') {
      const body = await readJson(req, Math.ceil(UPLOAD_MAX * 1.4));
      if (!body) return send(res, 400, { error: 'bad json, or the file is too large' });
      try { const { status, ...r } = saveUpload(body); return send(res, status, r); } catch (e) { return send(res, 500, { error: `could not save: ${e.message}` }); }
    }
  }
  if (url.pathname === '/api/push' && req.method === 'GET') {
    return send(res, 200, { key: push.publicKey, devices: push.subs.length, prefs: push.prefs });
  }
  if (url.pathname === '/api/push/subscribe' && req.method === 'POST') {
    const sub = cleanSubscription(await readJson(req));
    if (!sub) return send(res, 400, { error: 'not a push subscription from a known push service' });
    push.subs = [...push.subs.filter((x) => x.endpoint !== sub.endpoint), { ...sub, added: Date.now(), ua: String(req.headers['user-agent'] || '').slice(0, 200) }].slice(-10);
    savePush();
    return send(res, 200, { ok: true, devices: push.subs.length });
  }
  if (url.pathname === '/api/jobs' && req.method === 'GET') return send(res, 200, await jobs.list(url.searchParams.get('fresh') === '1'));
  if (url.pathname === '/api/jobs/log' && req.method === 'GET') {
    const { status, ...r } = await jobs.log(url.searchParams.get('host') || '', url.searchParams.get('label'));
    return send(res, status, r);
  }
  if (url.pathname === '/api/jobs/run' && req.method === 'POST') {
    const body = await readJson(req);
    const { status, ...r } = await jobs.run(typeof body?.host === 'string' ? body.host : '', body?.label);
    return send(res, status, r);
  }
  if (url.pathname === '/api/handoff' && req.method === 'POST') {
    const { status, ...r } = leaveHandoff((await readJson(req))?.window);
    return send(res, status, r);
  }
  if (url.pathname === '/api/handoff/take' && req.method === 'POST') return send(res, 200, takeHandoff());
  if (url.pathname === '/api/ntfy' && req.method === 'GET') return send(res, 200, ntfy.view());
  if (url.pathname === '/api/ntfy' && req.method === 'POST') {
    const { status, ...r } = ntfy.set(await readJson(req));
    return send(res, status, r);
  }
  if (url.pathname === '/api/ntfy/test' && req.method === 'POST') {
    const r = await ntfy.send({ title: 'Corral', brief: 'ntfy works. You will hear from Corral here when a window needs you.', tag: 'test' });
    return r === 'ok' ? send(res, 200, { ok: true }) : send(res, r === 'off' ? 409 : 502, { error: r === 'off' ? 'ntfy is off' : 'ntfy.sh did not take the message' });
  }
  if (url.pathname === '/api/push/unsubscribe' && req.method === 'POST') {
    const body = await readJson(req);
    if (!body || typeof body.endpoint !== 'string') return send(res, 400, { error: 'bad json' });
    push.subs = push.subs.filter((x) => x.endpoint !== body.endpoint);
    savePush();
    return send(res, 200, { ok: true, devices: push.subs.length });
  }
  if (url.pathname === '/api/push/prefs' && req.method === 'POST') {
    const body = await readJson(req);
    if (!body) return send(res, 400, { error: 'bad json' });
    for (const k of ['turn', 'permission', 'question', 'asked', 'away', 'awake', 'context', 'limits', 'battery', 'jobs', 'wrapped', 'resume']) if (typeof body[k] === 'boolean') push.prefs[k] = body[k];
    savePush();
    return send(res, 200, { prefs: push.prefs });
  }
  // Sends a test notification to one device (the one asking), so the setup can be checked from the phone.
  if (url.pathname === '/api/push/test' && req.method === 'POST') {
    const body = await readJson(req);
    const sub = push.subs.find((x) => x.endpoint === body?.endpoint);
    if (!sub) return send(res, 404, { error: 'this device is not subscribed' });
    const r = await sendPush(sub, { title: 'Corral', body: 'Notifications work. You will hear from Corral when a window needs you.', tag: 'test', url: '/m' });
    return send(res, r === 'ok' ? 200 : 502, r === 'ok' ? { ok: true } : { error: `the push service answered: ${r}` });
  }
  const del = url.pathname.match(/^\/api\/sessions\/([\w-]+)$/);
  if (del && req.method === 'DELETE') {
    const s = sessions.get(del[1]);
    if (!s) return send(res, 404, { error: 'no such session' });
    endSession(s);
    return send(res, 200, { ok: true });
  }
  if (url.pathname === '/api/restore' && req.method === 'GET') {
    const r = restoreList();
    return send(res, 200, { savedAt: r.savedAt, windows: r.windows.map((w) => ({ label: w.label, claude: Boolean(w.claudeSession) })) });
  }
  if (url.pathname === '/api/restore' && req.method === 'POST') return send(res, 200, restoreWindows());
  if (url.pathname === '/api/restore/dismiss' && req.method === 'POST') {
    try { fs.unlinkSync(RESTORE_FILE); } catch {}
    return send(res, 200, { ok: true });
  }

  if (req.method === 'GET') {
    if (VENDOR[url.pathname]) return serveFile(res, path.join(__dirname, VENDOR[url.pathname]));
    const rel = url.pathname === '/' ? 'index.html' : url.pathname === '/m' ? 'm.html' : url.pathname === '/view' ? 'view.html' : url.pathname === '/pop' ? 'pop.html' : url.pathname === '/weekly' ? 'weekly.html' : url.pathname === '/spaces' ? 'spaces.html' : url.pathname.slice(1);
    const file = path.join(PUBLIC, rel);
    if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, { error: 'forbidden' });
    return serveFile(res, file);
  }
  send(res, 404, { error: 'not found' });
});

const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
  const access = requestAccess(req);
  const ok = access && access.origins.has(req.headers.origin || '');
  const url = new URL(req.url, `http://${req.headers.host}`);
  const s = sessions.get(url.searchParams.get('id') || '');
  if (!ok || url.pathname !== '/ws' || !s) {
    socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
    return socket.destroy();
  }
  // Another device (or the phone page) gets its own tmux client for the window instead of sharing the
  // Mac's. tmux then sizes the window for whichever device typed last, rather than the two fighting.
  const own = s.tmux && !s.exited && (access.remote || url.searchParams.get('own') === '1');
  wss.handleUpgrade(req, socket, head, (ws) => {
    let target = s.pty;
    if (own) {
      const size = (v, max, d) => Math.min(Math.max(Number(v) || d, 10), max);
      try {
        target = pty.spawn(TMUX, ['-u', '-L', TMUX_SOCKET, 'attach-session', '-t', SESSION_PREFIX + s.id], {
          name: 'xterm-256color', cols: size(url.searchParams.get('cols'), 500, 80), rows: size(url.searchParams.get('rows'), 200, 24),
          cwd: os.homedir(), env: cleanEnv({ TERM: 'xterm-256color', COLORTERM: 'truecolor', CORRAL_SESSION: s.id }),
        });
      } catch { return ws.close(); }
      target.onData((d) => { if (ws.readyState === 1) ws.send(d); });
      target.onExit(() => {
        if (ws.readyState === 1) ws.send('\r\n\x1b[2m[window closed]\x1b[0m\r\n');
        ws.close();
      });
    } else {
      s.clients.add(ws);
      if (s.buf) ws.send(modePrefix(s.modes) + s.buf);
    }
    if (url.searchParams.get('ev') === '1') watchers.add(ws);
    ws.on('close', () => watchers.delete(ws));
    ws.on('message', (raw) => {
      let m;
      try { m = JSON.parse(raw.toString()); } catch { return; }
      if (s.exited) return;
      if (m.t === 'in' && typeof m.d === 'string') target.write(m.d);
      else if (m.t === 'resize' && m.cols > 0 && m.rows > 0) {
        try { target.resize(Math.min(m.cols, 500), Math.min(m.rows, 200)); } catch {}
      }
    });
    // Killing a tmux attach client only detaches it; the window keeps running.
    ws.on('close', () => { if (own) { try { target.kill(); } catch {} } else s.clients.delete(ws); });
  });
});

// Killing a tmux attach client only detaches it; the tmux session keeps running.
function shutdown() {
  for (const s of sessions.values()) { try { s.pty.kill(); } catch {} }
  process.exit(0);
}

// Everything that touches tmux, the network, or the data folder at startup. Loading this file (as the tests
// do) runs none of it; `node server.js` does. Tests pass a port of 0 to listen anywhere.
// Keeps ~/.local/share/corral/server.log, where the launcher sends this process's output, under its limit.
function capServerLog() {
  if (logcap.capLog(path.join(DATA_DIR, 'server.log')) === 'capped') console.log(`server.log passed ${logcap.LOG_MAX_BYTES} bytes; the earlier lines are in server.log.1`);
}

function start(port = PORT) {
  scrubTmuxEnv();
  adoptSessions();
  prepareRestore(); // must read the previous backup before saveBackup() replaces it
  saveBackup();
  setInterval(saveBackup, 30000).unref(); // also catches a window switching to another Claude conversation
  loadCategories();
  loadOpenWith();
  loadPush();
  installHooks(); // before autoRestore, so the windows it reopens get the hooks
  autoRestore(); // after loadPush, so the phone hears about it
  setInterval(watchWindows, 3000).unref();
  pruneUploads();
  setInterval(pruneUploads, 6 * 3600000).unref();
  if (!loadLedger()) seedFromSnapshots();
  herdrSnapshot(); // records the current spaces right away
  setInterval(herdrSnapshot, 30000).unref(); // notices closed spaces even with no page open
  detectTailnet();
  setInterval(detectTailnet, 60000).unref(); // picks up Tailscale starting, or a renamed Mac
  setTimeout(convIndex.refresh, 5000).unref(); // the first read of every transcript takes seconds
  setTimeout(reopenDue, 20000).unref(); // a window whose time came while Corral was down opens soon after it starts
  setInterval(reopenDue, 60000).unref();
  checkBattery();
  setInterval(checkBattery, 60000).unref();
  capServerLog();
  setInterval(capServerLog, 3600000).unref(); // server.log stays under 5 MB (lib/logcap.js)
  setInterval(spaceUse, 3600000).unref(); // the /spaces page's row of counts a day, kept with no page open
  setTimeout(checkJobs, 30000).unref(); // the first look only records which jobs fail already
  setInterval(checkJobs, 600000).unref();
  server.listen(port, HOST, () => console.log(`Corral listening on http://${HOST}:${server.address().port} (${TMUX ? 'tmux ' + TMUX_SOCKET : 'no tmux, plain shells'})`));
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  return server;
}

module.exports = {
  start, shutdown, capServerLog, spaceUse, spaceStore, server, wss, sessions, ledger, openWith, lastSeen,
  // Module state the tests read and set.
  state: {
    get tailnet() { return tailnet; }, set tailnet(v) { tailnet = v; },
    get tailnetTrouble() { return tailnetTrouble; }, set tailnetTrouble(v) { tailnetTrouble = v; },
    get push() { return push; }, set push(v) { push = v; },
    get queue() { return queue; },
    get ntfy() { return ntfy; },
    get until() { return until; },
    get jobs() { return jobs; },
    get categories() { return categories; },
    get openRoots() { return openRoots; },
    get caffeinate() { return caffeinate; },
    get watchPrimed() { return watchPrimed; },
    get alerts() { return alerts; },
    get alertsAt() { return alertsAt; }, set alertsAt(v) { alertsAt = v; },
    get battery() { return battery; },
    set hooksOn(v) { hooksOn = v; },
    get liveRows() { return liveRows; }, set liveRows(v) { liveRows = v; },
    wrapSeen, turnHeld, questionSeen, actCodes, watchers,
    get wrapPrimed() { return wrapPrimed; },
    set rootCache(v) { rootCache = v; },
  },
  constants: { PORT, TMUX, TMUX_SOCKET, TS_BIN, HERDR, DATA_DIR, CLAUDE_DIR, SESSION_PREFIX, UPLOAD_DIR, REPOS_DIR },
  detectTailnet, requestAccess, refusalReason, refusalPage, legacyTmuxInUse, cleanEnv, tmux, scrubTmuxEnv, shq, programFor, startCommand,
  attachPty, register, createSession, adoptSessions, publicSession, skippedRoot, saveLedger, migrateLegacyData,
  loadLedger, seedFromSnapshots, updateLedger, ledgerView, cleanCategories, loadCategories, saveCategories,
  writeJson, readJsonFile, claudeUnder, processChildren, openWindows, overview, withKey, screenLines, screenMode, screenStatus, screenSpinner,
  sendCardKey, windowEta, renameWindow, transcriptFile, restState, isWrapUp, wrapCheck, wrapState, lastPrompt, windowUsage, conversationItems, screenAgents, stopAgent, modelOf, setModel, toolDetail, toolWhat, screenOutput, shotImage, keepShot, shotCache, pastConversations, exportConversation, resumeConversation, searchConversations, resumeFound, closeUntil, reopenUntil, openUntil, reopenDue, pausedSpaces, windowAges, parkWindow, promptList, tailLines, lastReply, replySummary, replyChoices, chooseAnswers, lastSent, typedText, conversation, windowHistory, rejoin,
  permissionPrompt, readPlan, promptKey, windowClaude, answerPrompt, questionPrompt, questionKey, answerQuestion, hookAsks, claudeStatusOf, windowQuestion, windowPrompt, frontMatter, slashCommands, pathList, walkFiles, matchPaths, pathCache, git, windowChanges, numstat, newFileLines, countChanges, forkWindow, forkCopy, saveUpload, loadPush, savePush,
  vapidHeader, encryptPush, sendPush, pushAll, macIdleSeconds, keepAwake, watchWindows, runLimitGo, wrapCloses, closeWrapped, deliver, useAct, widgetActs, questionNotice, claudeAsks, earlyWarnings, checkBattery, checkJobs, clearBatteryMarks, installHooks, runQueue, runAutoGo, pruneUploads,
  locateFile, cleanSubscription, saveBackup, saveBackupSoon, prepareRestore, resumableId, restoreList, restoreWindows, autoRestore,
  reopenProject, renameProject, renamePlan, renameSpace, newRepos, otherRepos, hideRepo, identityRoots, herdrSnapshot, rootFor, listDir, loadOpenWith, saveOpenWith, fileKind, bodyFile,
  appsFor, openChoices, openFile, appName, viewFile, imageFile, textFile, pdfFile, saveFile, pageVersion, markdownFiles, send, serveFile, readJson,
};

if (require.main === module) start();
