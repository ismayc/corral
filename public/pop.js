// The pop-out (/pop?id=<window>): one Corral window in a browser window of its own. Its project's files are
// on the left, and the panel can be hidden; the choice is kept per space. A file clicked there opens in a tab
// on the right (or below) while the terminal stays in view: markdown drawn, as text, or in Edit mode, images, PDFs, and
// any other text file as text. A file Corral cannot show offers to open on the Mac. The open tabs are kept per
// window, and markdown and text tabs read their file again every 2 seconds while the page shows.
const $ = (s) => document.querySelector(s);
const { h } = corralMd;
const id = new URLSearchParams(location.search).get('id') || '';
const at = (p) => `window=${encodeURIComponent(id)}&path=${encodeURIComponent(p)}`;
const getJson = (url, opts = {}) => fetch(url, {
  ...opts, headers: { 'Content-Type': 'application/json' }, body: opts.body ? JSON.stringify(opts.body) : undefined,
}).then((r) => r.json());

function store(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
function load(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }

const MD = /\.(md|markdown|qmd|rmd)$/i;
const IMAGE = /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i;
const kindOf = (rel) => (MD.test(rel) ? 'md' : IMAGE.test(rel) ? 'image' : /\.pdf$/i.test(rel) ? 'pdf' : 'text');
const nameOf = (rel) => rel.split('/').pop();

let toastTimer;
function toast(text) {
  $('#toast').textContent = text;
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 4000);
}

// ---- Menus (a link in the terminal, a right-clicked file). One at a time; Escape or a click elsewhere closes it.
let menu = null;
function closeMenu() { menu?.remove(); menu = null; }
function showMenu(head, items, x, y) {
  closeMenu();
  menu = h('div', { class: 'menu' }, h('div', { class: 'mhead' }, head),
    ...items.map(([text, go]) => h('button', { type: 'button', onclick: () => { closeMenu(); go?.(); } }, text)));
  document.body.append(menu);
  menu.style.left = `${Math.max(8, Math.min(x, innerWidth - 248))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8))}px`;
  menu.querySelector('button').focus();
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
document.addEventListener('mousedown', (e) => { if (menu && !menu.contains(e.target)) closeMenu(); });

// ---- The file panel, shown or hidden per space (a window with no space: per folder).
let info = null;
const filesKey = () => `corral.pop.files.${info.space || info.cwd}`;
function showFiles(on) {
  $('#files').hidden = !on;
  $('#filesbtn').setAttribute('aria-pressed', String(on));
  // The button says what a click does: a pressed "Files" button read as a heading, and was missed.
  $('#filesbtn').textContent = on ? 'Hide files' : 'Show files';
  $('#filesbtn').title = on ? 'Hide the file panel for this space' : 'Show the file panel for this space';
}
function setFiles(on) {
  store(filesKey(), on);
  showFiles(on);
}
$('#filesbtn').onclick = () => setFiles($('#files').hidden);
$('#fileshide').onclick = () => setFiles(false);
$('#hidden').onchange = () => fillTree($('#tree'), '');
$('#reload').onclick = () => fillTree($('#tree'), '');

// Lists one folder. Names go in as text, never HTML, since file names are untrusted.
async function fillTree(box, rel) {
  box.replaceChildren(h('div', { class: 'note' }, 'Loading...'));
  let r;
  try { r = await getJson(`/api/files?window=${encodeURIComponent(id)}&path=${encodeURIComponent(rel)}&hidden=${$('#hidden').checked ? 1 : 0}`); } catch { r = { error: 'Could not load files.' }; }
  if (r.error) return box.replaceChildren(h('div', { class: 'note' }, r.error));
  box.replaceChildren(...(r.entries.length ? [] : [h('div', { class: 'note' }, '(empty)')]));
  for (const e of r.entries) {
    const path = rel ? `${rel}/${e.name}` : e.name;
    const ic = h('span', { class: 'ic' }, e.type === 'dir' ? '▸' : '');
    const row = h('div', { class: `node ${e.type}`, 'data-path': path }, ic, h('span', {}, e.name), e.link ? h('span', { class: 'lk' }, '↪') : null);
    box.append(row);
    if (e.type === 'dir') {
      const kids = h('div', { style: 'padding-left:14px' });
      box.append(kids);
      row.onclick = () => {
        const opening = !kids.childNodes.length;
        ic.textContent = opening ? '▾' : '▸';
        if (opening) fillTree(kids, path); else kids.replaceChildren();
      };
      row.title = 'Click to show its files. Right-click to open it in Finder.';
      row.oncontextmenu = (ev) => {
        ev.preventDefault();
        showMenu(e.name, [['Open in Finder', () => openFolder(path)]], ev.clientX, ev.clientY);
      };
    } else {
      row.title = 'Click to open in a tab. Right-click for more.';
      row.onclick = () => openTab(path);
      row.oncontextmenu = (ev) => {
        ev.preventDefault();
        showMenu(e.name, [['Open in a tab', () => openTab(path)], ['Open on the Mac', () => openOnMac(path)],
          ['Show in Finder', () => openOnMac(path, 'finder')]], ev.clientX, ev.clientY);
      };
    }
  }
  if (r.truncated) box.append(h('div', { class: 'note' }, 'List cut off at 1000 entries.'));
  markOpen();
}

// On the Mac: the app saved for the file's type, else the macOS default. A markdown file saved to open in
// Corral opens in a tab here instead.
async function openOnMac(rel, app) {
  const post = (body) => getJson('/api/open', { method: 'POST', body: { window: id, path: rel, ...body } });
  let r;
  try {
    r = await post(app ? { app } : {});
    if (r.needsChoice) r = await post({ app: 'system' });
  } catch { r = { error: 'Could not reach Corral.' }; }
  if (r.view) return openTab(rel);
  toast(r.ok ? `Opened ${nameOf(rel)} in ${r.app}.` : `Could not open ${nameOf(rel)}: ${r.error}`);
}

async function openFolder(rel) {
  let r;
  try { r = await getJson('/api/open-folder', { method: 'POST', body: { window: id, path: rel } }); } catch { r = { error: 'Could not reach Corral.' }; }
  toast(r.ok ? `Opened ${nameOf(rel)} in Finder.` : `Could not open ${nameOf(rel)}: ${r.error}`);
}

// ---- Tabs. A tab is {rel, kind, shown, error, v}; `shown` is the file as last read, `v` makes an image load again.
// A markdown tab in Edit mode also has `editing` and `ed` (its editor), and `closeArmed` after one × with unsaved edits.
const TABS_KEY = `corral.pop.tabs.${id}`;
const MODE_KEY = 'corral.view.mode'; // shared with the markdown viewer
let mode = load(MODE_KEY, 'rendered') === 'raw' ? 'raw' : 'rendered';
const tabs = [];
let active = null;
const saveTabs = () => store(TABS_KEY, { open: tabs.map((t) => t.rel), active: active?.rel || null });
const markOpen = () => document.querySelectorAll('#tree .node.file').forEach((n) => n.classList.toggle('on', n.dataset.path === active?.rel));

function openTab(rel, heading) {
  let t = tabs.find((x) => x.rel === rel);
  if (!t) {
    t = { rel, kind: kindOf(rel), shown: null, error: null, v: 0 };
    tabs.push(t);
  }
  t.heading = heading;
  activate(t);
}

function activate(t) {
  active = t;
  saveTabs();
  drawTabs();
  drawPane(true);
  if (t.kind === 'md' || t.kind === 'text') refresh(t);
}

function closeTab(t) {
  // Unsaved edits: the first click warns, and a second click closes the tab without saving.
  if (t.ed?.dirty() && !t.closeArmed) {
    t.closeArmed = true;
    return toast(`${nameOf(t.rel)} has unsaved edits. Click × again to close it without saving.`);
  }
  const i = tabs.indexOf(t);
  tabs.splice(i, 1);
  if (active === t) {
    active = tabs[Math.min(i, tabs.length - 1)] || null;
    if (active) return activate(active);
  }
  saveTabs();
  drawTabs();
  drawPane(true);
}

function drawTabs() {
  const any = tabs.length > 0;
  $('#tabpane').hidden = $('#split').hidden = !any;
  $('#tabs').replaceChildren(...tabs.map((t) => {
    const x = h('button', { class: 'tx', type: 'button', title: 'Close this tab', onclick: (e) => { e.stopPropagation(); closeTab(t); } }, '×');
    return h('div', { class: 'tab', role: 'tab', title: t.rel, 'aria-selected': String(t === active), onclick: () => activate(t),
      onauxclick: (e) => { if (e.button === 1) closeTab(t); } }, h('span', { class: 'tn' }, `${nameOf(t.rel)}${t.ed?.dirty() ? ' •' : ''}`), x);
  }));
  markOpen();
  document.title = `${active ? `${nameOf(active.rel)} · ` : ''}${info.label}`;
}

// Draws the active tab. top: start at the top of the file (a new tab) rather than keep the place (a new version).
function drawPane(top) {
  const pane = $('#pane');
  const y = pane.scrollTop;
  const t = active;
  if (!t) return pane.replaceChildren();
  $('#tabpath').textContent = t.rel;
  $('#mdmode').hidden = t.kind !== 'md';
  $('#tabreload').hidden = t.kind === 'pdf' || Boolean(t.editing); // the editor handles a newer version itself
  $('#rendered').setAttribute('aria-pressed', String(!t.editing && mode === 'rendered'));
  $('#raw').setAttribute('aria-pressed', String(!t.editing && mode === 'raw'));
  $('#edit').setAttribute('aria-pressed', String(Boolean(t.editing)));
  pane.replaceChildren(body(t));
  pane.scrollTop = top ? 0 : y;
  if (top && t.heading && t.shown) corralMd.jump(pane, t.heading);
}

function body(t) {
  if (t.kind === 'image') return h('div', { class: 'imgbox' }, h('img', { src: `/api/image?${at(t.rel)}${t.v ? `&v=${t.v}` : ''}`, alt: t.rel }));
  if (t.kind === 'pdf') return h('iframe', { src: `/api/pdf?${at(t.rel)}`, title: t.rel });
  if (!t.shown) {
    if (!t.error) return h('p', { class: 'note' }, 'Loading...');
    return h('p', { class: 'note' }, t.error, h('button', { type: 'button', onclick: () => openOnMac(t.rel) }, 'Open on the Mac'));
  }
  if (t.editing) return (t.ed ||= editorFor(t)).el;
  if (t.kind === 'text' || mode === 'raw') return h('pre', { class: 'raw' }, t.shown.text);
  return h('div', { class: 'doc' }, corralMd.fileDoc(t.shown.text, {
    base: `window=${encodeURIComponent(id)}`, rel: t.rel,
    openMd: (to, heading) => openTab(to, heading), openFile: (to) => openTab(to), fileTitle: (to) => `Open ${to} in a tab`,
  }));
}

// Reads a markdown or text tab. After the first read it asks only for a newer version. A read that fails
// leaves the last version up and says so in the bar.
async function refresh(t) {
  let r;
  const route = t.kind === 'md' ? '/api/view' : '/api/text';
  try { r = await getJson(`${route}?${at(t.rel)}${t.shown ? `&since=${t.shown.modified}` : ''}`); } catch { r = { error: 'Could not reach Corral.' }; }
  if (r.error) {
    if (t.shown) { if (t === active) $('#state').textContent = `Could not read ${nameOf(t.rel)} again: ${r.error}`; return; }
    t.error = r.error;
  } else {
    if (t === active) $('#state').textContent = '';
    if (r.unchanged) return;
    const first = !t.shown;
    t.shown = r;
    t.ed?.diskChanged(r);
    if (t !== active || t.editing) return; // an editor keeps its text; diskChanged has told it
    return drawPane(first);
  }
  if (t === active) drawPane(true);
}

// Edit mode for a markdown tab (editor.js). Leaving it keeps unsaved edits for the next visit; with none,
// the editor goes, and the next visit starts from the file as it is then.
function editorFor(t) {
  return corralEdit.editor({
    file: t.shown,
    save: (body) => getJson('/api/save', { method: 'POST', body: { window: id, path: t.rel, ...body } }),
    onSaved: (file) => { t.shown = { ...t.shown, ...file }; },
    onDirty: () => { t.closeArmed = false; drawTabs(); },
  });
}
window.addEventListener('beforeunload', (e) => { if (tabs.some((t) => t.ed?.dirty())) e.preventDefault(); });
function showAs(next) {
  active.editing = false;
  if (!active.ed?.dirty()) active.ed = null;
  mode = next;
  store(MODE_KEY, mode);
  drawPane(true);
}
$('#rendered').onclick = () => showAs('rendered');
$('#raw').onclick = () => showAs('raw');
$('#edit').onclick = () => {
  if (!active.shown) return;
  active.editing = true;
  drawPane(true);
  active.ed.focus();
};
$('#tabreload').onclick = () => {
  if (active.kind === 'image') { active.v = Date.now(); return drawPane(false); }
  active.shown = null;
  active.error = null;
  drawPane(true);
  refresh(active);
};
$('#tabmac').onclick = () => openOnMac(active.rel);
setInterval(() => {
  if (document.visibilityState === 'visible' && active && (active.kind === 'md' || active.kind === 'text')) refresh(active);
}, 2000);

// ---- The tabs' place, to the right of the terminal or below it, and the split between the two: drag it,
// double-click to reset. Kept for every pop-out, with a split of its own for each place.
const SPLIT = { def: 0.5, min: 0.2, max: 0.8 };
let below = load('corral.pop.below', false) === true;
const splitKey = () => (below ? 'corral.pop.split.below' : 'corral.pop.split');
function setSplit(f) {
  f = Math.min(SPLIT.max, Math.max(SPLIT.min, Number(f) || SPLIT.def));
  document.documentElement.style.setProperty('--tw', `${(f * 100).toFixed(1)}%`);
  return f;
}
function placeTabs() {
  $('#work').classList.toggle('below', below);
  $('#place').textContent = below ? 'Move right' : 'Move below';
  $('#place').title = below ? 'Show the files to the right of the terminal' : 'Show the files below the terminal';
  setSplit(load(splitKey(), SPLIT.def));
}
placeTabs();
$('#place').onclick = () => {
  below = !below;
  store('corral.pop.below', below);
  placeTabs();
};
$('#split').addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  e.preventDefault();
  const split = $('#split');
  split.setPointerCapture(e.pointerId);
  split.classList.add('drag');
  const box = $('#work').getBoundingClientRect();
  const at = (ev) => (below ? (box.bottom - ev.clientY) / Math.max(1, box.height) : (box.right - ev.clientX) / Math.max(1, box.width));
  const move = (ev) => setSplit(at(ev));
  split.addEventListener('pointermove', move);
  split.addEventListener('pointerup', (ev) => {
    split.removeEventListener('pointermove', move);
    split.classList.remove('drag');
    store(splitKey(), setSplit(at(ev)));
  }, { once: true });
});
$('#split').addEventListener('dblclick', () => store(splitKey(), setSplit(SPLIT.def)));

// ---- The terminal: the Mac page's own connection to the window, so the window takes this page's size.
let term, fit, ws, muted = false;
function linkMenu(e, uri) {
  setTimeout(() => showMenu(`Open this link? ${uri}`, [['Open in browser', () => window.open(uri, '_blank', 'noopener')], ['Cancel']], e.clientX, e.clientY + 4), 0);
}
function openTerm() {
  term = new Terminal({ fontFamily: 'Menlo, Monaco, monospace', fontSize: 13, cursorBlink: true,
    scrollback: 5000, macOptionClickForcesSelection: true, linkHandler: { activate: linkMenu },
    theme: corralTheme.term() });
  fit = new FitAddon.FitAddon();
  term.loadAddon(fit);
  term.loadAddon(new WebLinksAddon.WebLinksAddon(linkMenu));
  term.open($('#term'));
  corralTheme.onChange(() => { term.options.theme = corralTheme.term(); });
  // tmux sends a drag selection as OSC 52 on release: put it on the clipboard (writes only, never replays).
  term.parser.registerOscHandler(52, (data) => {
    const b64 = data.slice(data.indexOf(';') + 1);
    if (muted || !b64 || b64 === '?') return true;
    try {
      const text = new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
      navigator.clipboard.writeText(text).then(() => toast(text.length <= 60 && !text.includes('\n') ? `Copied: ${text}` : `Copied ${text.length} characters.`),
        () => toast('Could not copy. Option-drag to select it, then press Cmd-C.'));
    } catch {}
    return true;
  });
  term.onData((d) => !muted && ws?.readyState === 1 && ws.send(JSON.stringify({ t: 'in', d })));
  // Cmd-Backspace erases to the start of the line, as on the Mac page.
  term.attachCustomKeyEventHandler((e) => {
    if (e.key !== 'Backspace' || !e.metaKey || e.altKey || e.ctrlKey) return true;
    if (e.type === 'keydown') term.input('\x15');
    e.preventDefault();
    return false;
  });
  term.onResize(({ cols, rows }) => ws?.readyState === 1 && ws.send(JSON.stringify({ t: 'resize', cols, rows })));
  new ResizeObserver(() => fit.fit()).observe($('#term'));
  connect();
  term.focus();
}

// ---- Files and folders dropped on the terminal, as on the Mac page (app.js addFiles): the server finds the file
// from its name, size, and modified time and its path is pasted, escaped as Terminal.app pastes it. An image it
// cannot find is uploaded to Corral's data folder and that copy's path pasted.
const filesIn = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/heic', 'image/webp', 'image/gif'];
const dropPath = (p) => p.replace(/[^\w@%+=:,./-]/g, '\\$&');
const base64 = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(',')[1]);
  r.onerror = reject;
  r.readAsDataURL(blob);
});
async function addFiles(files) {
  term.focus();
  for (const f of files) {
    let found = null;
    try { found = (await getJson(`/api/locate?${new URLSearchParams({ name: f.name, size: f.size, modified: f.lastModified })}`)).path; } catch {}
    if (found) { term.paste(`${dropPath(found)} `); continue; }
    if (!IMAGE_TYPES.includes(f.type)) { toast(`Could not find ${f.name} on this Mac. Paste its path instead.`); continue; }
    try {
      const j = await getJson(`/api/sessions/${encodeURIComponent(id)}/upload`, { method: 'POST', body: { type: f.type, data: await base64(f) } });
      if (!j.path) { toast(j.error || `Could not add ${f.name}.`); continue; }
      term.paste(`${j.path} `);
    } catch { toast(`Could not add ${f.name}.`); }
  }
}
// A file dropped anywhere else (the file panel, a tab) would make the browser open it in place of the pop-out.
document.addEventListener('dragover', (e) => { if (filesIn(e)) e.preventDefault(); });
document.addEventListener('drop', (e) => { if (filesIn(e)) e.preventDefault(); });
$('#termpane').addEventListener('dragover', (e) => { if (filesIn(e)) { e.preventDefault(); $('#termpane').classList.add('filedrop'); } });
$('#termpane').addEventListener('dragleave', () => $('#termpane').classList.remove('filedrop'));
$('#termpane').addEventListener('drop', (e) => {
  $('#termpane').classList.remove('filedrop');
  if (!filesIn(e)) return;
  e.preventDefault();
  addFiles([...e.dataTransfer.files]);
});

function connect() {
  ws = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/ws?id=${encodeURIComponent(id)}`); // https gives wss
  let first = true;
  ws.onopen = () => { $('#state').textContent = ''; term.reset(); fit.fit(); ws.send(JSON.stringify({ t: 'resize', cols: term.cols, rows: term.rows })); };
  // The first message replays saved output; answers xterm gives to old queries in it must not reach the shell.
  ws.onmessage = (e) => {
    if (!first) return term.write(e.data);
    first = false;
    muted = true;
    term.write(e.data, () => { muted = false; });
  };
  ws.onclose = async () => {
    const r = await getJson('/api/sessions').catch(() => null);
    if (r && !r.sessions.some((s) => s.id === id && !s.exited)) { $('#state').textContent = 'This window has closed.'; return; }
    $('#state').textContent = 'Reconnecting...';
    setTimeout(connect, 1500);
  };
}

corralTheme.button($('#theme')); // Auto, Light, or Dark, shared with the Mac page (theme.js)

// ---- The title bar's status dot, usage tag, Queue button, and last prompt, as on the Mac page (app.js), read
// from the same /api/overview every 3 seconds. The usage tag's dollar amount and the last-prompt line follow the
// Mac page's settings on this browser (corral.cost, corral.prompts), and a change here reaches the Mac page.
let status = null; // this window in /api/overview, once read
const setting = (k) => load(k, true) !== false;
// Yellow while Claude works, green when it is your turn, blue after a /wrap-up, red when the shell ended.
function stateOf(s) {
  if (s.exited) return ['blocked', 'The shell ended.'];
  const st = s.claude?.status;
  if (st === 'busy') return ['working', 'Claude is working.'];
  if (st === 'waiting') return ['idle', s.claude.waitingFor === 'permission prompt' ? 'Claude is asking for permission.' : 'Claude is waiting on a prompt.'];
  if (st === 'idle' && /^\/wrap-up\b/.test(s.claude.lastPrompt || '')) return ['wrapped', 'Wrapped up: /wrap-up finished.'];
  if (st === 'idle') return ['idle', 'Your turn: Claude finished.'];
  return ['', ''];
}
function paintBar() {
  const s = status;
  const [state, says] = stateOf(s);
  $('#dot').className = `dot ${state}`;
  $('#dot').title = says;
  const u = s.claude?.usage;
  const cost = setting('corral.cost');
  $('#use').hidden = !u;
  $('#use').textContent = window.CorralUsage.text(u, { cost });
  $('#use').title = u ? `${window.CorralUsage.title(u, { cost })}\nClick to ${cost ? 'hide' : 'show'} the dollar amount.` : '';
  const n = s.queued || 0;
  $('#queue').hidden = !s.claude && !n;
  $('#queue').textContent = n ? `Queue ${n}` : 'Queue';
  $('#queue').classList.toggle('has', n > 0);
  const said = (setting('corral.prompts') && s.claude?.lastPrompt) || '';
  $('#lastprompt').hidden = !said;
  $('#lastprompt .pt').textContent = said;
  if (s.label !== info.label) { info.label = s.label; $('#label').textContent = s.label; drawTabs(); }
}
async function watchStatus() {
  const r = await getJson('/api/overview').catch(() => null);
  status = r?.sessions?.find((s) => s.id === id) || status;
  if (status) paintBar();
}
// A setting changed on the Mac page or another pop-out.
window.addEventListener('storage', (e) => { if (status && (e.key === 'corral.cost' || e.key === 'corral.prompts')) paintBar(); });
$('#use').onclick = () => {
  const on = !setting('corral.cost');
  store('corral.cost', on);
  paintBar();
  toast(on ? 'Dollar amounts are shown.' : 'Dollar amounts are hidden. Click the usage tag to show them again.');
};
$('#lastprompt button').onclick = (e) => {
  e.stopPropagation();
  store('corral.prompts', false);
  paintBar();
  toast('Last prompts are hidden. Prompts in the Mac page toolbar shows them again.');
};

// A menu of any content under an element (the Queue button, the last-prompt line).
function menuUnder(anchor, ...kids) {
  closeMenu();
  menu = h('div', { class: 'menu wide' }, ...kids);
  document.body.append(menu);
  const b = anchor.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(b.right - menu.offsetWidth, innerWidth - menu.offsetWidth - 8))}px`;
  menu.style.top = `${b.bottom + 4}px`;
  return menu;
}

// Prompts waiting their turn: each with an ×, a box to add one, and Clear. The server types the next one in
// when Claude finishes and nothing is typed in its prompt box.
const queueUrl = () => `/api/sessions/${encodeURIComponent(id)}/queue`;
async function queueMenu() {
  const r = await getJson(queueUrl()).catch(() => null);
  if (!r?.items) return toast('Could not read the queue.');
  const post = async (body, fail) => {
    const x = await getJson(queueUrl(), { method: 'POST', body }).catch(() => null);
    if (!x?.items) return toast(`${fail}${x?.error ? `: ${x.error}` : ''}.`);
    draw(x.items);
  };
  const draw = (items) => {
    status = { ...status, queued: items.length };
    paintBar();
    const input = h('input', { placeholder: 'A prompt to send when Claude finishes, then Enter', maxlength: '4000' });
    input.onkeydown = (e) => { if (e.key === 'Enter' && input.value.trim()) post({ text: input.value }, 'Could not queue it'); };
    menuUnder($('#queue'),
      h('div', { class: 'mhead' }, items.length ? `Waiting to go to ${info.label}, in order` : `Nothing is waiting for ${info.label}`),
      ...items.map((it) => h('div', { class: 'qrow' }, h('span', { class: 'qtext' }, it.text),
        h('button', { type: 'button', title: 'Take it out of the queue', onclick: () => post({ remove: it.id }, 'Could not take it out') }, '×'))),
      input,
      items.length ? h('button', { type: 'button', onclick: () => post({ clear: true }, 'Could not clear the queue') }, 'Clear the queue') : null,
      h('div', { class: 'mnote' }, 'Corral types the next one in when Claude has finished and nothing is typed in its prompt box.'));
    input.focus();
  };
  draw(r.items);
}
$('#queue').onclick = queueMenu;

// Every prompt in the conversation, oldest first, opened on the newest.
function sentAt(at) {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return '';
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${time}`;
}
$('#lastprompt').onclick = async () => {
  const r = await getJson(`/api/sessions/${encodeURIComponent(id)}/prompts`).catch(() => null);
  if (!r?.prompts) return toast(`Could not list the prompts${r?.error ? `: ${r.error}` : ''}.`);
  const n = r.prompts.length;
  const m = menuUnder($('#lastprompt'), h('div', { class: 'mhead' }, `${n} prompt${n === 1 ? '' : 's'} in ${info.label}${r.cut ? ' (the most recent)' : ''}`),
    ...r.prompts.map((p) => h('div', { class: 'prow' }, h('span', { class: 'pwhen' }, sentAt(p.at)), h('span', { class: 'ptext' }, p.text))));
  m.style.left = '8px';
  m.scrollTop = m.scrollHeight;
};

// A click on the name lists the space's Artifacts, Tailnet pages, and files (public/spacelinks.js).
async function linksMenu() {
  const box = h('div', { class: 'links' });
  const m = menuUnder($('#label'), h('div', { class: 'mhead' }, `Artifacts, pages, and files in ${info.label}`), box);
  m.style.left = `${Math.max(8, $('#label').getBoundingClientRect().left)}px`;
  await window.CorralLinks.fill(box, info.space, async (x) => {
    const r = await getJson('/api/open', { method: 'POST', body: { space: info.space, path: x.href, app: 'system' } }).catch(() => ({ error: 'Could not reach Corral.' }));
    toast(r.ok ? `Opened ${x.label} on the Mac.` : `${x.label} did not open: ${r.error}`);
  });
}

// Send back: the Mac page puts the window back into a zone (app.js listens on this channel), and this
// browser window closes. A browser window the page did not open itself may refuse to close; the note says
// what to do then.
const popChannel = new BroadcastChannel('corral-pop');
$('#sendback').onclick = () => {
  popChannel.postMessage({ sendBack: id });
  $('#state').textContent = 'Sent back to Corral. Close this window.';
  window.close();
};
// ×, as on the Mac page: ends the window and its shell. The Mac page takes it off at once (app.js listens on
// the channel), and this browser window closes.
$('#close').onclick = async () => {
  $('#close').disabled = true;
  const r = await getJson(`/api/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => null);
  if (!r?.ok && r?.error !== 'no such session') { // already gone counts as closed
    $('#close').disabled = false;
    return toast(`Could not close the window${r?.error ? `: ${r.error}` : ''}.`);
  }
  popChannel.postMessage({ closed: id });
  $('#state').textContent = 'Closed. Close this browser window.';
  window.close();
};

async function start() {
  const r = await getJson('/api/sessions').catch(() => null);
  info = r?.sessions.find((s) => s.id === id && !s.exited) || null;
  if (!info) {
    $('#label').textContent = 'Corral';
    $('#files').hidden = true;
    $('#filesbtn').hidden = true;
    $('#sendback').hidden = true;
    $('#close').hidden = true;
    $('#term').append(h('p', { class: 'note' }, r ? 'This window is not open any more. Open it again from Corral.' : 'Could not reach Corral.'));
    return;
  }
  $('#label').textContent = info.label;
  if (info.space) {
    $('#label').classList.add('haslinks');
    $('#label').title = 'Artifacts, Tailnet pages, and files from this space\'s conversations';
    $('#label').onclick = linksMenu;
  }
  $('#cwd').textContent = info.cwd.replace(/^\/Users\/[^/]+/, '~');
  showFiles(load(filesKey(), true));
  fillTree($('#tree'), '');
  openTerm();
  watchStatus();
  setInterval(watchStatus, 3000);
  const saved = load(TABS_KEY, { open: [], active: null });
  for (const rel of saved.open || []) tabs.push({ rel, kind: kindOf(rel), shown: null, error: null, v: 0 });
  const back = tabs.find((t) => t.rel === saved.active) || tabs.at(-1);
  if (back) activate(back); else drawTabs();
  for (const t of tabs) if (t !== back && (t.kind === 'md' || t.kind === 'text')) refresh(t);
}
start();
