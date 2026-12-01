// Panels the Mac page and the phone share, drawn into a box each page gives: Search all conversations, Usage
// totals, and (below) Clean up windows. Like public/jobs.js, they build their DOM with textContent only.
window.CorralTools = (() => {
  const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls || '', textContent: text ?? '' });
  const button = (text, onclick, cls) => Object.assign(el('button', cls, text), { onclick, type: 'button' });
  async function get(url, opts) {
    const r = await fetch(url, opts);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    return j;
  }
  const post = (url, body) => get(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  // 5 min ago, 3 h ago, 4 days ago, or Nov 2 for older.
  function ago(ms) {
    if (!ms) return '';
    const m = Math.round((Date.now() - ms) / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return `${m} min ago`;
    if (m < 48 * 60) return `${Math.round(m / 60)} h ago`;
    if (m < 30 * 1440) return `${Math.round(m / 1440)} days ago`;
    return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }
  const home = (cwd) => (cwd || '').replace(/^\/Users\/[^/]+/, '~');

  // ---- Search every conversation ----
  // A box to type in; Return (or a pause in typing) searches. Each result names its folder and offers Resume.
  function search(box, opts = {}) {
    const input = Object.assign(el('input', 'tsearch'), { type: 'search', placeholder: 'Words from a prompt or a reply', autocomplete: 'off' });
    input.setAttribute('aria-label', 'Search every conversation');
    const note = el('p', 'tnote', 'Searches what you typed and what Claude wrote back, in every Claude Code conversation on this Mac.');
    const list = el('div', 'tresults');
    box.replaceChildren(input, note, list);
    let timer = null;
    let asked = 0;
    async function run() {
      clearTimeout(timer);
      const q = input.value.trim();
      if (q.length < 2) { list.replaceChildren(); note.textContent = 'Type at least two letters.'; return; }
      const n = ++asked;
      note.textContent = 'Searching… (the first search after Corral starts reads every conversation, which takes a few seconds)';
      let r;
      try { r = await get(`/api/search?q=${encodeURIComponent(q)}`); } catch (e) { if (n === asked) note.textContent = `Could not search: ${e.message}`; return; }
      if (n !== asked) return; // a newer search is on its way
      note.textContent = !r.total ? 'No conversation has all of those words.'
        : r.total > r.results.length ? `${r.total} conversations match; the ${r.results.length} with the newest matches are listed.`
          : `${r.total} conversation${r.total === 1 ? '' : 's'} match.`;
      list.replaceChildren(...r.results.map((c) => result(c, opts)));
    }
    input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); run(); } };
    input.oninput = () => { clearTimeout(timer); timer = setTimeout(run, 400); };
    input.focus();
    return { input, run };
  }

  function result(c, opts) {
    const row = el('div', 'tresult');
    row.append(el('div', 'ttitle', c.title),
      el('div', 'tmeta', `${c.space ? c.space.label : home(c.cwd) || c.folder} · ${c.count} match${c.count === 1 ? '' : 'es'} · ${ago(c.last)}`));
    for (const hit of c.hits) {
      const p = el('p', `thit ${hit.who}`);
      p.append(el('b', '', hit.who === 'you' ? 'You: ' : 'Claude: '), document.createTextNode(hit.text));
      row.append(p);
    }
    const btns = el('div', 'tbtns');
    const resume = button('Resume', async () => {
      resume.disabled = true;
      let x;
      try { x = await post('/api/search/resume', { id: c.id }); } catch (e) { resume.disabled = false; return opts.toast?.(`Could not resume it: ${e.message}`); }
      opts.toast?.(`Resumed "${c.title.slice(0, 60)}".`);
      opts.onResumed?.(x);
    });
    if (c.running) { resume.disabled = true; resume.title = 'This conversation is open in a window now.'; resume.textContent = 'Open now'; }
    else if (c.open) { resume.disabled = true; resume.title = `${c.space.label} has a window open. Close it first.`; }
    else if (!c.cwd) { resume.disabled = true; resume.title = 'Its folder is not known.'; }
    btns.append(resume);
    row.append(btns);
    return row;
  }

  // ---- Usage totals ----
  const money = (n) => (n >= 100 ? `$${Math.round(n).toLocaleString('en-US')}` : `$${n.toFixed(2)}`);
  function tokens(n) {
    if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
    if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1)}M`;
    if (n >= 1e3) return `${Math.round(n / 1e3)}k`;
    return String(n);
  }
  const dayName = (date) => new Date(`${date}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });

  // Energy, water, and carbon from the tokens of each type. Simon Couch ("Electricity use of AI coding agents",
  // January 20, 2026) scaled Epoch AI's GPT-4o estimate by Anthropic's price ratios: 390 Wh per million input
  // tokens, 1,950 per million output, 490 per million cache writes, and a tenth of input (39) per million cache
  // reads. Cache reads are almost all of a Claude Code log (96% in Zeke Hausfather's 3.2 billion tokens,
  // August 5, 2026) and their energy was never measured for Claude, so the range runs the cache read from 1%
  // to 25% of input, as Hausfather did. Water and carbon per kWh follow Hadley Wickham's November 20, 2026
  // post: 0.33 L/kWh on site at a PUE of 1.25 plus 2.2 L/kWh for power generation, and the US average grid's
  // 0.348 kg CO2/kWh (EPA eGRID 2023).
  const WH_PER_MTOK = { input: 390, output: 1950, cacheWrite: 490, cacheRead: 390 };
  const CACHE_READ = { low: 0.01, mid: 0.1, high: 0.25 };
  const L_PER_KWH = 0.33 / 1.25 + 2.2;
  const KG_PER_KWH = 0.348;
  const kwh = (o, share) => (o.input * WH_PER_MTOK.input + o.output * WH_PER_MTOK.output + o.cacheWrite * WH_PER_MTOK.cacheWrite
    + o.cacheRead * WH_PER_MTOK.cacheRead * share) / 1e9;
  // Each row also says what its middle amount equals in everyday terms: days of an average US home's
  // electricity (EIA: 10,791 kWh in 2022), average US showers (15.8 gallons, the 2016 Residential End Uses of
  // Water Study), and miles in an average US car (EPA: about 400 g CO2 a mile).
  const IMPACT = [
    ['Energy', 'kWh', 1, 'days of a US home\'s electricity', 10791 / 365],
    ['Water', 'L', L_PER_KWH, 'showers', 15.8 * 3.785],
    ['Carbon', 'kg CO₂', KG_PER_KWH, 'miles driven in an average car', 0.4],
  ];
  const IMPACT_LINKS = {
    couch: 'https://www.simonpcouch.com/blog/2026-01-20-cc-impact/',
    hausfather: 'https://www.theclimatebrink.com/p/the-real-energy-use-of-agentic-ai',
    hadley: 'https://substack.hadley.nz/p/whats-the-environmental-impact-of',
  };
  const amount = (n) => (n >= 10 ? Math.round(n).toLocaleString('en-US') : n.toFixed(1));
  const link = (text, href) => Object.assign(el('a', '', text), { href, target: '_blank', rel: 'noopener' });
  function impact(r) {
    const year = {};
    for (const k of Object.keys(WH_PER_MTOK)) year[k] = (r.week[k] * 365) / 7;
    const cols = [['Today', r.today], ['7 days', r.week], ['A year at this rate', year]];
    const grid = el('div', 'timpact');
    grid.setAttribute('role', 'table');
    grid.setAttribute('aria-label', 'Estimated environmental impact');
    const cell = (cls, text, role = 'cell') => { const c = el('span', cls, text); c.setAttribute('role', role); return c; };
    const head = el('div', 'trow');
    head.setAttribute('role', 'row');
    head.append(cell('tname', '', 'columnheader'), ...cols.map(([label]) => cell('tval thead', label, 'columnheader')));
    grid.append(head);
    for (const [name, unit, perKwh, like, per] of IMPACT) {
      const row = el('div', 'trow');
      row.setAttribute('role', 'row');
      const label = cell('tname', `${name} (${unit})`, 'rowheader');
      label.append(el('span', 'tlike', 'range'), el('span', 'tlike', `≈ ${like}`));
      row.append(label, ...cols.map(([, o]) => {
        const [low, mid, high] = [CACHE_READ.low, CACHE_READ.mid, CACHE_READ.high].map((share) => kwh(o, share) * perKwh);
        const c = cell('tval', amount(mid));
        c.append(el('span', 'tlike', `${amount(low)}–${amount(high)}`), el('span', 'tlike', `≈ ${amount(mid / per)}`));
        return c;
      }));
      grid.append(row);
    }
    const method = el('p', 'tnote', 'From the tokens of each type, with the factors in ');
    method.append(link('Simon Couch\'s January 2026 post', IMPACT_LINKS.couch), ': 390 Wh per million input tokens, 1,950 per million output, '
      + '490 per million cache writes, and 39 per million cache reads. Cache reads are most of the tokens and nobody has measured their energy for Claude, '
      + 'so the range puts them at 1% to 25% of an input token, as ', link('Zeke Hausfather', IMPACT_LINKS.hausfather), ' did. '
      + 'Water (2.5 L per kWh, on site and at the power plant) and carbon (0.348 kg CO₂ per kWh, the US grid average) follow ',
    link('Hadley Wickham\'s November 2026 post', IMPACT_LINKS.hadley), `, whose price-based method gives ${amount((r.week.cost * 0.14) / 0.69)} kWh for these 7 days. `
      + 'It counts running the model only (not training or hardware), so read it as an order of magnitude.');
    const like = el('p', 'tnote', 'Comparisons: an average US home uses 10,791 kWh a year (EIA, 2022), an average shower 15.8 gallons (60 L), '
      + 'and an average car emits about 400 g CO₂ a mile (EPA).');
    return [el('div', 'tsection', 'Environmental impact, estimated'), grid, method, like];
  }

  // Today and the last 7 days, a bar for each of the last 14 days, and the projects that cost most this week.
  // Each bar sits in its own track between its date and its amount, so no text is ever drawn on a bar.
  async function totals(box, opts = {}) {
    box.replaceChildren(el('p', 'tnote', 'Adding up every conversation… (the first time after Corral starts takes a few seconds)'));
    let r;
    try { r = await get('/api/totals'); } catch (e) { return box.replaceChildren(el('p', 'tnote', `Could not add them up: ${e.message}`)); }
    const costOn = opts.cost !== false;
    const main = (o) => (costOn ? money(o.cost) : tokens(o.tokens));
    const tiles = el('div', 'ttiles');
    for (const [label, o] of [['Today', r.today], ['Last 7 days', r.week]]) {
      const t = el('div', 'ttile');
      t.append(el('div', 'tlabel', label), el('div', 'tbig', main(o)), el('div', 'tsmall', `${tokens(o.tokens)} tokens · ${tokens(o.output)} written`));
      tiles.append(t);
    }
    const max = Math.max(...r.days.map((d) => (costOn ? d.cost : d.tokens)), 0) || 1;
    const chart = el('div', 'tchart');
    chart.setAttribute('role', 'list');
    chart.setAttribute('aria-label', `${costOn ? 'Estimated cost' : 'Tokens'} by day, last ${r.days.length} days`);
    for (const d of r.days) {
      const v = costOn ? d.cost : d.tokens;
      const row = el('div', 'tday');
      row.setAttribute('role', 'listitem');
      const track = el('div', 'ttrack');
      const bar = el('div', 'tbar');
      bar.style.width = `${Math.max(v > 0 ? 1 : 0, (v / max) * 100)}%`;
      track.append(bar);
      row.title = `${dayName(d.date)}: ${money(d.cost)} at API prices, ${d.tokens.toLocaleString('en-US')} tokens`;
      row.append(el('span', 'tdate', dayName(d.date)), track, el('span', 'tval', main(d)));
      chart.append(row);
    }
    const kids = [tiles, el('div', 'tsection', `By day, last ${r.days.length} days`), chart];
    if (r.projects.length) {
      kids.push(el('div', 'tsection', 'Projects, last 7 days'));
      const t = el('div', 'tprojects');
      for (const p of r.projects) {
        const row = el('div', 'tproj');
        row.title = home(p.cwd);
        row.append(el('span', 'tname', p.name), el('span', 'tval', main(p)));
        t.append(row);
      }
      kids.push(t);
    }
    kids.push(...impact(r));
    const unpriced = r.week.unpriced;
    kids.push(el('p', 'tnote', `${costOn ? 'Dollar amounts are estimates at Anthropic\'s API prices; a Claude plan does not bill each token. ' : ''}`
      + `Counts every Claude Code conversation and subagent on this Mac, including scheduled claude -p runs.${unpriced ? ` ${unpriced} replies from models with no known price are counted in tokens only.` : ''}`));
    box.replaceChildren(...kids);
    return r;
  }

  // ---- Clean up windows ----
  // The windows not used for at least `days` days, oldest first, each with its context size, Park (types
  // /clear, only while Claude is idle) and Close (asks once more first). opts.onChange runs after either.
  const DAYS = [1, 3, 7, 14];
  async function cleanup(box, opts = {}) {
    const days = DAYS.includes(opts.days) ? opts.days : 3;
    box.replaceChildren(el('p', 'tnote', 'Reading the windows…'));
    let r;
    try { r = await get('/api/cleanup'); } catch (e) { return box.replaceChildren(el('p', 'tnote', `Could not list the windows: ${e.message}`)); }
    const pick = el('div', 'tbtns');
    for (const d of DAYS) {
      const b = button(`${d} day${d === 1 ? '' : 's'}`, () => cleanup(box, { ...opts, days: d }));
      if (d === days) { b.disabled = true; b.title = 'Showing this now'; }
      pick.append(b);
    }
    const old = r.windows.filter((w) => Date.now() - w.last >= days * 86400000);
    const rest = r.windows.length - old.length;
    const kids = [el('p', 'tnote', 'Not used for at least:'), pick];
    kids.push(el('p', 'tnote', old.length
      ? `${old.length} of ${r.windows.length} windows.${rest ? ` ${rest} used more recently ${rest === 1 ? 'is' : 'are'} not listed.` : ''}`
      : `Every window was used in the last ${days} day${days === 1 ? '' : 's'}.`));
    for (const w of old) kids.push(cleanRow(box, w, opts, days));
    box.replaceChildren(...kids);
    return r;
  }

  function cleanRow(box, w, opts, days) {
    const row = el('div', 'tresult');
    const h = Math.round((Date.now() - w.last) / 3600000);
    const bits = [`not used for ${h < 48 ? `${h} h` : `${Math.round(h / 24)} days`}`];
    if (w.claude) bits.push(w.used !== null ? `${tokens(w.used)} tokens of context` : 'Claude Code');
    else bits.push('shell');
    row.append(el('div', 'ttitle', w.label), el('div', 'tmeta', `${home(w.cwd)} · ${bits.join(' · ')}`));
    const btns = el('div', 'tbtns');
    const again = () => { opts.onChange?.(); cleanup(box, { ...opts, days }); };
    if (w.claude) {
      const park = button('Park (/clear)', async () => {
        park.disabled = true;
        try { await post(`/api/sessions/${encodeURIComponent(w.id)}/park`, {}); } catch (e) { park.disabled = false; return opts.toast?.(`Could not park it: ${e.message}`); }
        opts.toast?.(`Typed /clear in ${w.label}.`);
        again();
      });
      if (w.status !== 'idle') { park.disabled = true; park.title = 'Claude is not idle in this window.'; }
      btns.append(park);
    }
    const close = button('Close…', async () => {
      if (close.dataset.sure !== '1') { close.dataset.sure = '1'; close.textContent = 'Close it: sure?'; close.classList.add('danger'); return; }
      close.disabled = true;
      try { await get(`/api/sessions/${encodeURIComponent(w.id)}`, { method: 'DELETE' }); } catch (e) { close.disabled = false; return opts.toast?.(`Could not close it: ${e.message}`); }
      opts.toast?.(`Closed ${w.label}.`);
      again();
    });
    close.title = 'Ends the window and what runs in it. A Claude conversation stays on disk and can be found with Search.';
    btns.append(close);
    row.append(btns);
    return row;
  }

  // ---- Close until a date ----
  // A day and a time (08:00 unless changed); Corral closes the window, or its whole space, now and opens it
  // again then, resuming the same Claude conversation, with a notice that quotes Claude's last reply.
  // `target` is { window } or { space }.
  const pad = (n) => String(n).padStart(2, '0');
  const dayOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const when = (ms) => new Date(ms).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  function closeUntil(box, opts) {
    const tomorrow = new Date(Date.now() + 86400000);
    const day = Object.assign(el('input'), { type: 'date', value: dayOf(tomorrow), min: dayOf(tomorrow) });
    const time = Object.assign(el('input'), { type: 'time', value: '08:00' });
    day.setAttribute('aria-label', 'Day to open it again');
    time.setAttribute('aria-label', 'Time to open it again');
    const note = el('p', 'tnote', `Closes ${opts.label} now${opts.space ? ', with its space' : ''}. At that time Corral opens it again with the same Claude conversation and sends you a notice with Claude's last reply.`);
    const go = button('Close until then', async () => {
      const at = new Date(`${day.value}T${time.value || '08:00'}`).getTime();
      if (!Number.isFinite(at)) { note.textContent = 'Pick a day.'; return; }
      go.disabled = true;
      let r;
      try { r = await post('/api/until', { ...opts.target, at }); } catch (e) { go.disabled = false; note.textContent = `Could not close it: ${e.message}.`; return; }
      opts.toast?.(`Closed ${r.label} until ${when(r.at)}.`);
      opts.onDone?.(r);
    }, 'primary');
    const row = el('div', 'tuntil');
    row.append(day, time);
    box.replaceChildren(note, row, el('div', 'tbtns'));
    box.lastChild.append(go, ...(opts.onCancel ? [button('Cancel', opts.onCancel)] : []));
    return { day, time, go, note };
  }

  // The windows closed until a date, soonest first, each with Open now and Forget (stays closed, no reopen).
  async function closedList(box, opts = {}) {
    box.replaceChildren(el('p', 'tnote', 'Loading…'));
    let r;
    try { r = await get('/api/until'); } catch (e) { box.replaceChildren(el('p', 'tnote', `Could not list them: ${e.message}`)); return null; }
    if (!r.items.length) { box.replaceChildren(el('p', 'tnote', 'No window is closed until a date. Use "Close until a date" in a window\'s menu.')); return r; }
    box.replaceChildren(...r.items.map((x) => {
      const row = el('div', 'tresult');
      row.append(el('div', 'ttitle', x.label), el('div', 'tmeta', `opens ${when(x.at)} · ${home(x.root)}`));
      if (x.note) row.append(el('div', 'tnote', x.note));
      if (x.error) row.append(el('div', 'tnote terr', `Could not open it (${x.tries} ${x.tries === 1 ? 'try' : 'tries'}): ${x.error}`));
      const btns = el('div', 'tbtns');
      const open = button('Open now', async () => {
        open.disabled = true;
        let o;
        try { o = await post('/api/until/open', { id: x.id }); } catch (e) { open.disabled = false; return opts.toast?.(`Could not open it: ${e.message}`); }
        opts.toast?.(`Opened ${x.label}.`);
        opts.onOpened?.(o);
        closedList(box, opts);
      });
      const forget = button('Forget', async () => {
        if (forget.dataset.sure !== '1') { forget.dataset.sure = '1'; forget.textContent = 'Forget: it stays closed. Sure?'; forget.classList.add('danger'); return; }
        try { await post('/api/until/forget', { id: x.id }); } catch (e) { return opts.toast?.(`Could not forget it: ${e.message}`); }
        closedList(box, opts);
      });
      btns.append(open, forget);
      row.append(btns);
      return row;
    }));
    return r;
  }

  return { search, totals, cleanup, closeUntil, closedList, ago, tokens, money, dayName };
})();
