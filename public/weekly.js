// The weekly limit page (/weekly): how many plan weeks went past 80%, 90%, and 99% of the weekly limit, and a
// row for each week since Claude Code was first started, newest first, with the week's peak and its prompts.
// The server works the weeks out (lib/weekly.js) and changes them only at the Tuesday reset.
(() => {
  const $ = (id) => document.getElementById(id);
  const WEEK = 7 * 86400000;
  const day = (t, o = {}) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...o });
  const long = (t) => new Date(t).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const step = (pct) => (pct >= 90 ? 's90' : pct >= 80 ? 's80' : '');

  function bar(share, cls, lines = []) {
    const track = el('div', 'track');
    const fill = el('div', `fill ${cls}`.trim());
    fill.style.width = `${Math.min(100, Math.max(0, share))}%`;
    track.append(fill);
    for (const at of lines) {
      const l = el('div', 'line');
      l.style.left = `${at}%`;
      track.append(l);
    }
    return track;
  }

  function draw(d) {
    const next = d.asOf + WEEK;
    $('asof').textContent = `Through the week that ended ${long(d.asOf)}. The next week is added after the reset on ${day(next, { weekday: 'long' })}.`;
    const tiles = $('tiles');
    tiles.replaceChildren();
    for (const s of [80, 90, 99]) {
      const t = el('div', 'tile');
      const n = el('div', 'n', String(d.counts[s]));
      n.append(el('span', 'of', ` of ${d.counts.of}`));
      t.append(n, el('div', 'what', `weeks past ${s}%`));
      tiles.append(t);
    }
    const from = [
      d.firstStart ? `Claude Code was first started on this Mac on ${long(d.firstStart)}, ${d.weeks.length} weeks ago.` : '',
      d.counts.of < d.weeks.length ? `${d.counts.of} of the ${d.weeks.length} weeks have a limit reading${d.limitFrom ? `, from ${long(d.limitFrom)}` : ''}.` : '',
    ].filter(Boolean).join(' ');
    $('span').textContent = from;

    const rows = $('rows');
    rows.replaceChildren(el('div', 'head', 'Week ending'), el('div', 'head', 'Peak of the weekly limit'), el('div', 'head num', ''),
      el('div', 'head', 'Prompts'), el('div', 'head num', ''));
    const most = Math.max(1, ...d.weeks.map((w) => w.prompts));
    let month = '';
    for (const w of [...d.weeks].reverse()) {
      const m = day(w.end, { month: 'long', day: undefined, year: 'numeric' });
      if (m !== month) { month = m; rows.append(el('div', 'month', m)); }
      rows.append(el('div', 'when', day(w.end)));
      if (w.peak == null) rows.append(el('div', 'none', 'No reading'), el('div', 'num', ''));
      else rows.append(bar(w.peak, step(w.peak), [80, 90]), el('div', 'num', `${w.peak}%`));
      // Before the prompt history starts there is no count, not a count of 0.
      if (d.promptsFrom == null || w.end <= d.promptsFrom) rows.append(el('div', 'none', 'No record'), el('div', 'num', ''));
      else rows.append(bar((w.prompts / most) * 100, 'p'), el('div', 'num', w.prompts ? w.prompts.toLocaleString() : ''));
    }
  }

  async function load() {
    try {
      const r = await fetch('/api/weekly');
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      draw(await r.json());
    } catch (e) {
      $('asof').textContent = '';
      $('error').hidden = false;
      $('error').textContent = `The weeks could not be read (${e.message}).`;
    }
  }
  load();
})();
