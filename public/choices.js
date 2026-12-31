// The Questions block that closes a reply of Claude's (lib/choices.js), as buttons, on the Mac page and the
// phone. Chester answers such a block with a code ("1b 2a"); on December 31, 2026 he chose to tap the answers
// instead of typing the code. With one question a tap sends its code at once. With several, a tap picks an
// answer (the recommended ones start picked) and Send types the code. The pages draw their cards again every
// few seconds, so the picks are kept here by the block's key. DOM by textContent only.
window.CorralChoices = (() => {
  const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls, textContent: text ?? '' });
  const picked = new Map(); // block key -> { question number: option key }

  const picksFor = (c) => {
    if (!picked.has(c.key)) {
      const start = {};
      for (const q of c.questions) { const r = q.options.find((o) => o.recommended); if (r) start[q.n] = r.key; }
      picked.set(c.key, start);
    }
    return picked.get(c.key);
  };
  const codeOf = (c, picks) => (c.questions.every((q) => picks[q.n]) ? c.questions.map((q) => `${q.n}${picks[q.n]}`).join(' ') : null);

  // The block for window `id` with choices `c`. opts.toast(text) reports; opts.done() runs after a code is typed.
  function block(id, c, opts) {
    const box = el('div', 'choices');
    box.addEventListener('click', (e) => e.stopPropagation());
    const picks = picksFor(c);
    const one = c.questions.length === 1;
    const sendBtn = one ? null : el('button', 'csend primary allow');
    const paint = () => {
      for (const b of box.querySelectorAll('.copt')) b.setAttribute('aria-pressed', String(picks[b.dataset.n] === b.dataset.key));
      if (!sendBtn) return;
      const code = codeOf(c, picks);
      sendBtn.disabled = !code;
      sendBtn.textContent = code ? `Send ${code}` : 'Pick an answer for each question';
    };
    const send = async (sent) => {
      for (const b of box.querySelectorAll('button')) b.disabled = true;
      let r = null;
      let j = {};
      try {
        r = await fetch(`/api/sessions/${encodeURIComponent(id)}/choose`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: c.key, picks: sent }),
        });
        j = await r.json().catch(() => ({}));
      } catch { /* reported below */ }
      if (r?.ok) {
        picked.delete(c.key);
        opts.toast(j.toast || `Sent ${j.text}.`);
        opts.done();
        return;
      }
      opts.toast(r ? j.error || 'Could not send the answers.' : 'Could not reach Corral.');
      for (const b of box.querySelectorAll('button')) b.disabled = false;
      paint();
    };
    for (const q of c.questions) {
      const part = el('div', 'cq');
      part.append(el('div', 'cqt', `${one ? '' : `${q.n}. `}${q.text}`));
      const row = el('div', 'copts');
      for (const o of q.options) {
        const b = el('button', 'copt');
        b.type = 'button';
        b.dataset.n = q.n;
        b.dataset.key = o.key;
        // A blocked call's card (lib/blocked.js) is answered by name; its keys are Claude Code's, not letters to read.
        b.title = c.kind === 'blocked' ? o.text : `Answer ${q.n}${o.key}`;
        if (c.kind !== 'blocked') b.append(el('span', 'ck', o.key));
        b.append(el('span', 'ctext', o.text));
        if (o.recommended) b.append(el('span', 'crec', 'recommended'));
        b.onclick = () => {
          if (one) return send({ [q.n]: o.key });
          picks[q.n] = o.key;
          paint();
        };
        row.append(b);
      }
      part.append(row);
      box.append(part);
    }
    if (sendBtn) {
      sendBtn.type = 'button';
      sendBtn.onclick = () => send({ ...picks });
      box.append(sendBtn);
    }
    paint();
    return box;
  }

  return { block, codeOf };
})();
