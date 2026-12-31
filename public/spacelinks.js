// The list of what a space's Claude conversations produced: its claude.ai Artifacts, Tailnet pages, and the
// files Claude wrote for review (lib/spacelinks.js, /api/space-use/links). The spaces page shows it under a
// space's name, and the Mac page and the pop-out show it in a menu under a window's name.
(() => {
  // Artifacts first: a space can have many Tailnet pages.
  const KINDS = [['artifact', 'Artifacts'], ['tailnet', 'Tailnet pages'], ['file', 'Files Claude made']];
  const short = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };

  // "c-office-mac-mini-m2.tail0e51a2.ts.net:8463/results" as "c-office-mac-mini-m2 :8463/results".
  const tailnetName = (href) => {
    const u = new URL(href);
    return `${u.hostname.split('.')[0]} ${u.port ? `:${u.port}` : ''}${u.pathname === '/' ? '' : u.pathname}${u.search}`.replace(/ $/, '');
  };

  // Fills box with the space's list. A file gets an "Open on Mac" button that calls onFile(item). Returns false
  // when the list could not be read, so the caller can read it again on the next open.
  async function fill(box, space, onFile) {
    box.replaceChildren(el('p', 'note', 'Looking through this project\'s conversations…'));
    let items;
    try {
      const res = await fetch(`/api/space-use/links?space=${encodeURIComponent(space)}`);
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
      items = j.items;
    } catch (e) {
      box.replaceChildren(el('p', 'note', `The links could not be read (${e.message}).`));
      return false;
    }
    if (!items.length) {
      box.replaceChildren(el('p', 'note', 'No Tailnet pages, Artifacts, or files in this project\'s conversations.'));
      return true;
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
          const b = el('button', '', 'Open on Mac');
          b.type = 'button';
          b.addEventListener('click', () => onFile(x));
          li.append(b);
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
    parts.push(el('p', 'note', 'From the conversations Claude Code still keeps (30 days), and what Corral found before.'));
    box.replaceChildren(...parts);
    return true;
  }

  window.CorralLinks = { fill };
})();
