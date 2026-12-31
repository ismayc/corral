// The unused spaces page (/spaces): every open herdr space by its last prompt, in groups (never, over 90 days,
// 31 to 90 days, kept, active), with Close, Keep, and Reopen, a row of counts a day, and the spaces closed
// here. The server works the rows out (lib/spaceuse.js, /api/space-use).
(() => {
  const $ = (id) => document.getElementById(id);
  const DAY = 86400000;
  const FAST = window.CORRAL_TEST_MS; // tests shorten the waits below
  const ARM_MS = FAST || 4000; // how long a Close button waits for its second click
  const FLASH_MS = FAST || 1600;
  const SAY_MS = FAST || 5000;
  // A Home Screen page has no Back button, so a page opened from the phone's More menu links back itself.
  if (new URLSearchParams(location.search).get('from') === 'm') $('back').hidden = false;
  const GROUPS = ['never', 'idle90', 'idle30', 'kept', 'active'];
  const BULK = ['never', 'idle90', 'idle30'];
  const NAV = { never: 'Never', idle90: 'Over 90 days', idle30: '31 to 90', kept: 'Kept', active: 'Active', trend: 'Over time', closed: 'Closed' };
  const long = (t) => new Date(t).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  const short = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const plural = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  let data = null;

  function say(text) {
    const s = $('status');
    s.textContent = text;
    s.hidden = false;
    clearTimeout(say.t);
    say.t = setTimeout(() => { s.hidden = true; }, SAY_MS);
  }

  async function post(url, body) {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    return j;
  }

  // A button that needs a second click within ARM_MS to act, so one stray tap closes nothing.
  function armed(label, armedLabel, act) {
    const b = el('button', '', label);
    b.type = 'button';
    b.addEventListener('click', async () => {
      if (!b.classList.contains('arm')) {
        b.classList.add('arm');
        b.textContent = armedLabel();
        b.t = setTimeout(() => { b.classList.remove('arm'); b.textContent = label; }, ARM_MS);
        return;
      }
      clearTimeout(b.t);
      b.disabled = true;
      await act();
    });
    return b;
  }

  function button(label, act) {
    const b = el('button', '', label);
    b.type = 'button';
    b.addEventListener('click', act);
    return b;
  }

  const home = (p) => p.replace(/^\/Users\/[^/]+/, '~');
  const ago = (t) => Math.floor((data.asOf - t) / DAY);

  async function closeOne(r) {
    try {
      await post('/api/space-use/close', { space: r.id });
      say(`Closed ${r.label}.`);
      return true;
    } catch (e) {
      say(`${r.label} was not closed: ${e.message}.`);
      return false;
    }
  }

  async function keep(r, days) {
    try {
      await post('/api/space-use/keep', { root: r.root, days });
      say(days === 0 ? `Stopped keeping ${r.label}.` : `Keeping ${r.label}${days ? ` for ${days} days` : ''}.`);
    } catch (e) { say(`Could not change ${r.label}: ${e.message}.`); }
    await load();
  }

  function rowFor(r) {
    const li = el('li', 'row');
    li.id = `space-${r.id}`;
    // Only the groups with a "Close N selected" button get a box to tick.
    const pick = el(BULK.includes(r.bucket) ? 'input' : 'span');
    if (BULK.includes(r.bucket)) {
      pick.type = 'checkbox';
      pick.setAttribute('aria-label', `Select ${r.label}`);
      pick.addEventListener('change', () => countPicked(r.bucket));
      pick.dataset.id = r.id;
    }
    const who = el('div');
    const name = el('button', 'name', r.label);
    name.type = 'button';
    name.setAttribute('aria-expanded', 'false');
    const panel = el('div', 'links');
    panel.hidden = true;
    name.addEventListener('click', () => toggleLinks(r, name, panel));
    who.append(name, el('div', 'where', r.root ? home(r.root) : 'No folder'));
    const facts = el('div', 'facts');
    facts.append(el('span', '', r.last ? `Last prompt ${short(r.last)}, ${plural(ago(r.last), 'day')} ago` : `No prompts since ${short(data.since || data.asOf)}`));
    if (r.prompts) facts.append(el('span', '', plural(r.prompts, 'prompt')));
    if (r.group) facts.append(el('span', '', r.group));
    if (r.windows) facts.append(el('span', '', `${plural(r.windows, 'Corral window')} open`));
    if (r.missing) facts.append(el('span', 'warn', 'Folder is gone'));
    if (r.bucket === 'kept') facts.append(el('span', '', r.keep.until ? `Kept until ${short(r.keep.until)}` : 'Kept for good'));
    const acts = el('div', 'acts');
    const close = armed('Close', () => (r.windows ? `Close it and ${plural(r.windows, 'window')}?` : 'Confirm close'), async () => {
      await closeOne(r);
      await load();
    });
    if (r.bucket === 'kept') acts.append(button('Stop keeping', () => keep(r, 0)), close);
    else acts.append(button('Keep 90 days', () => keep(r, 90)), button('Keep', () => keep(r, null)), close);
    li.append(pick, who, acts, facts, panel);
    return li;
  }

  // "c-office-mac-mini-m2.tail0e51a2.ts.net:8463/results" as "c-office-mac-mini-m2 :8463/results".
  const tailnetName = (href) => {
    const u = new URL(href);
    return `${u.hostname.split('.')[0]} ${u.port ? `:${u.port}` : ''}${u.pathname === '/' ? '' : u.pathname}${u.search}`.replace(/ $/, '');
  };
  // Artifacts first: they are what a window's menu link is for, and a space can have many Tailnet pages.
  const KINDS = [['artifact', 'Artifacts'], ['tailnet', 'Tailnet pages'], ['file', 'Files Claude made']];

  // The menu under a space's name: the Tailnet pages, Artifacts, and files its conversations produced. It is
  // read when first opened, and kept for the next open.
  async function toggleLinks(r, name, panel) {
    const open = panel.hidden;
    panel.hidden = !open;
    name.setAttribute('aria-expanded', String(open));
    if (!open || panel.dataset.loaded) return;
    panel.dataset.loaded = '1';
    panel.replaceChildren(el('p', 'note', 'Looking through this project\'s conversations…'));
    let items;
    try {
      const res = await fetch(`/api/space-use/links?space=${encodeURIComponent(r.id)}`);
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
      items = j.items;
    } catch (e) {
      delete panel.dataset.loaded;
      panel.replaceChildren(el('p', 'note', `The links could not be read (${e.message}).`));
      return;
    }
    if (!items.length) {
      panel.replaceChildren(el('p', 'note', 'No Tailnet pages, Artifacts, or files in this project\'s conversations.'));
      return;
    }
    const parts = [];
    for (const [kind, title] of KINDS) {
      const mine = items.filter((x) => x.kind === kind);
      if (!mine.length) continue;
      const ul = el('ul');
      for (const x of mine) {
        const li = el('li');
        if (kind === 'file') {
          li.append(el('span', 'file', x.label));
          li.append(button('Open on Mac', async () => {
            try { await post('/api/open', { space: r.id, path: x.href, app: 'system' }); say(`Opened ${x.label} on the Mac.`); } catch (e) { say(`${x.label} did not open: ${e.message}.`); }
          }));
        } else {
          const a = el('a', '', x.label || (kind === 'tailnet' ? tailnetName(x.href) : `Artifact ${x.href.split('/').pop()}`));
          a.href = x.href;
          a.target = '_blank';
          a.rel = 'noopener';
          li.append(a);
        }
        if (x.at) li.append(el('span', 'when', short(x.at)));
        ul.append(li);
      }
      parts.push(el('h3', '', title), ul);
    }
    parts.push(el('p', 'note', 'From the conversations Claude Code still keeps (30 days), and what this page found before.'));
    panel.replaceChildren(...parts);
  }

  // The "Close N selected" button of a group: shown when any of its rows is ticked.
  function countPicked(group) {
    const b = document.querySelector(`[data-close-all="${group}"]`);
    const n = $(group).querySelectorAll('.rows input:checked').length;
    const all = $(group).querySelectorAll('.rows input').length;
    const pickAll = document.querySelector(`[data-pick-all="${group}"]`);
    pickAll.hidden = !all;
    pickAll.textContent = n && n === all ? 'Clear' : 'Select all';
    b.hidden = !n;
    b.classList.remove('arm');
    b.textContent = `Close ${plural(n, 'selected space')}`;
  }

  async function closePicked(group, b) {
    if (!b.classList.contains('arm')) {
      b.classList.add('arm');
      b.textContent = `Confirm: close ${b.textContent.slice(6)}`;
      setTimeout(() => countPicked(group), ARM_MS);
      return;
    }
    const ids = [...$(group).querySelectorAll('.rows input:checked')].map((i) => i.dataset.id);
    b.disabled = true;
    let done = 0;
    for (const id of ids) if (await closeOne(data.rows.find((r) => r.id === id))) done++;
    say(`Closed ${done} of ${plural(ids.length, 'space')}.`);
    b.disabled = false;
    await load();
  }

  const STACK = 6; // dots per column
  const PITCH = 11; // px between dots
  // Where a used space goes on the strip: a square-root scale of days over the span of the record, as a share
  // of the width left of the never zone, so the last month gets room and the whole record still fits.
  const share = (days, span) => Math.sqrt(Math.min(1, days / span));

  function drawStrip(rows) {
    const lane = $('lane');
    lane.querySelectorAll('.dot').forEach((d) => d.remove());
    $('strip').querySelectorAll('.tick').forEach((t) => t.remove());
    const span = Math.max(30, Math.ceil((data.asOf - (data.since || data.asOf)) / DAY));
    // Never-used spaces fill a grid on the right, as wide as they need; the days scale gets the rest.
    const never = rows.filter((r) => !r.last).sort(ORDER.never);
    const zone = Math.max(1, Math.ceil(never.length / STACK)) * PITCH + 12;
    lane.style.setProperty('--zone', `${zone}px`);
    const stacks = new Map();
    for (const r of rows) {
      const d = el('button', `dot ${r.bucket}`);
      let k;
      if (!r.last) {
        k = never.indexOf(r);
        d.style.left = `calc(100% - ${zone - 10 - Math.floor(k / STACK) * PITCH}px)`;
      } else {
        const f = share(ago(r.last), span);
        const bin = Math.round((f * Math.max(0, lane.clientWidth - zone - 10)) / PITCH); // a stack per dot width
        k = stacks.get(bin) || 0;
        stacks.set(bin, k + 1);
        d.style.left = `calc(5px + (100% - ${zone + 15}px) * ${f.toFixed(4)})`; // 5px: a dot at today stays inside
      }
      d.type = 'button';
      d.style.top = `${10 + (k % STACK) * PITCH}px`;
      d.title = `${r.label}: ${r.last ? `${plural(ago(r.last), 'day')} ago` : 'never'}`;
      d.setAttribute('aria-label', d.title);
      d.addEventListener('click', () => show(r));
      lane.append(d);
    }
    const ticks = [['Today', 0, 'start'], ['1 week', 7], ['1 month', 30], ['3 months', 91], ['6 months', 182]]
      .filter(([, days]) => days <= span);
    const end = el('span', 'tick end', 'Never');
    $('strip').append(end);
    let right = -Infinity;
    for (const [label, days, cls] of ticks) {
      const t = el('span', `tick ${cls || ''}`.trim(), label);
      t.style.left = `calc(5px + (100% - ${zone + 15}px) * ${share(days, span).toFixed(4)})`;
      $('strip').append(t);
      // On a narrow screen a label that would touch the one before it (or Never) is left out.
      const box = t.getBoundingClientRect();
      if (box.width && (box.left < right + 6 || box.right > end.getBoundingClientRect().left - 6)) t.remove();
      else right = box.right;
    }
  }

  // Opens the row of a dot that was clicked: its group, scrolled into view, marked for a moment.
  function show(r) {
    const li = $(`space-${r.id}`);
    li.closest('details')?.setAttribute('open', '');
    li.scrollIntoView({ block: 'center' });
    li.classList.add('flash');
    setTimeout(() => li.classList.remove('flash'), FLASH_MS);
  }

  const ORDER = {
    never: (a, b) => a.label.localeCompare(b.label),
    idle90: (a, b) => a.last - b.last,
    idle30: (a, b) => a.last - b.last,
    kept: (a, b) => a.label.localeCompare(b.label),
    active: (a, b) => b.last - a.last,
  };

  function draw(d) {
    data = d;
    const c = d.counts;
    const since = d.since ? long(d.since) : 'the start of the prompt history';
    $('asof').textContent = `${plural(c.open, 'open space')}: ${c.never} with no prompt since ${since}, ${c.idle90} with none in over 90 days, and ${c.idle30} with none in 31 to 90 days. Checked ${new Date(d.asOf).toLocaleString('en-US', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.`;
    drawStrip(d.rows);
    for (const g of GROUPS) {
      const list = $(g).querySelector('.rows');
      const rows = d.rows.filter((r) => r.bucket === g).sort(ORDER[g]);
      list.replaceChildren(...(rows.length ? rows.map(rowFor) : [el('li', 'empty', 'None.')]));
      if (BULK.includes(g)) countPicked(g);
    }
    $('active-sum').textContent = `Show ${plural(c.active, 'space')}`;
    const tb = $('trend-rows');
    tb.replaceChildren(...[...d.trend].reverse().slice(0, 60).map((t) => {
      const tr = el('tr');
      for (const v of [short(Date.parse(`${t.date}T12:00:00`)), t.open, t.never, t.idle90, t.idle30, t.kept]) tr.append(el('td', '', String(v)));
      return tr;
    }));
    const closed = $('closed').querySelector('.rows');
    closed.replaceChildren(...(d.closed.length ? d.closed.map((x) => {
      const li = el('li', 'row');
      const who = el('div');
      who.append(el('div', 'name', x.label), el('div', 'where', home(x.root)));
      const acts = el('div', 'acts');
      acts.append(button('Reopen', async () => {
        try { await post('/api/space-use/reopen', { root: x.root }); say(`Reopened ${x.label}.`); } catch (e) { say(`${x.label} was not reopened: ${e.message}.`); }
        await load();
      }));
      const facts = el('div', 'facts');
      facts.append(el('span', '', `Closed ${short(x.at)}`));
      li.append(el('span'), who, acts, facts);
      return li;
    }) : [el('li', 'empty', 'None yet.')]));
    const counts = { ...c, trend: d.trend.length, closed: d.closed.length };
    $('nav').replaceChildren(...Object.entries(NAV).map(([id, label]) => {
      const a = el('a', '', label);
      a.href = `#${id}`;
      a.append(el('b', '', String(counts[id])));
      return a;
    }));
    mark();
  }

  // Marks the nav link of the section nearest the top of the window.
  function mark() {
    const nav = $('nav');
    const y = nav.getBoundingClientRect().bottom + 8;
    const links = [...nav.querySelectorAll('a')];
    let best = -1;
    links.forEach((a, i) => { if ($(a.getAttribute('href').slice(1)).getBoundingClientRect().top <= y) best = i; });
    links.forEach((a, i) => (i === best ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current')));
  }

  // /spaces?space=<id>, from a window's menu on the Mac or phone page: once, on the first good load, go to that
  // space's row and open its menu of Tailnet pages, Artifacts, and files.
  let asked = new URLSearchParams(location.search).get('space');
  function openAsked() {
    if (!asked) return;
    const r = data.rows.find((x) => x.id === asked);
    asked = null;
    if (!r) return say('That space is no longer open.');
    show(r);
    $(`space-${r.id}`).querySelector('button.name').click(); // draw() just made the row, so its menu is closed
  }

  async function load() {
    try {
      const r = await fetch('/api/space-use');
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      $('error').hidden = true;
      draw(j);
      openAsked();
    } catch (e) {
      $('error').hidden = false;
      $('error').textContent = `The spaces could not be read (${e.message}).`;
      if (!data) $('asof').textContent = '';
    }
  }

  for (const b of document.querySelectorAll('[data-pick-all]')) {
    b.addEventListener('click', () => {
      const boxes = [...$(b.dataset.pickAll).querySelectorAll('.rows input')];
      const on = !boxes.every((x) => x.checked);
      for (const x of boxes) x.checked = on;
      countPicked(b.dataset.pickAll);
    });
  }
  for (const b of document.querySelectorAll('[data-close-all]')) b.addEventListener('click', () => closePicked(b.dataset.closeAll, b));
  window.addEventListener('scroll', mark, { passive: true });
  load();
})();
