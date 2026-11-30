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
    const unpriced = r.week.unpriced;
    kids.push(el('p', 'tnote', `${costOn ? 'Dollar amounts are estimates at Anthropic\'s API prices; a Claude plan does not bill each token. ' : ''}`
      + `Counts every Claude Code conversation and subagent on this Mac, including scheduled claude -p runs.${unpriced ? ` ${unpriced} replies from models with no known price are counted in tokens only.` : ''}`));
    box.replaceChildren(...kids);
    return r;
  }

  return { search, totals, ago, tokens, money, dayName };
})();
