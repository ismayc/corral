// "Close until a date": Claude windows closed now that open again at a set time, resuming the same
// conversation. Kept in until.json in Corral's data folder, so a restart (or a Mac that was off at the time)
// keeps them: one past its time opens on the next check. Asked for on November 30, 2026, to put a space away
// until a follow-up day.
const fs = require('fs');
const crypto = require('crypto');

const MAX_TRIES = 5; // a reopen that keeps failing stops being tried on its own; Open now still tries it
const NOTE_MAX = 400;

function createUntil(file) {
  let items = [];
  try {
    const x = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (Array.isArray(x)) items = x.filter((e) => e && typeof e.id === 'string' && Number.isFinite(e.at));
  } catch {}
  const save = () => {
    try { fs.writeFileSync(file, `${JSON.stringify(items, null, 2)}\n`); } catch (e) { console.log(`could not save ${file}: ${e.message}`); }
  };
  return {
    // Soonest first.
    list: () => items.slice().sort((a, b) => a.at - b.at),
    get: (id) => items.find((e) => e.id === id) || null,
    add(e) {
      const item = { id: crypto.randomBytes(6).toString('hex'), ...e, note: String(e.note || '').slice(0, NOTE_MAX), tries: 0, error: null };
      items.push(item);
      save();
      return item;
    },
    remove(id) {
      const before = items.length;
      items = items.filter((e) => e.id !== id);
      if (items.length === before) return false;
      save();
      return true;
    },
    // Those whose time has come, and that have not failed too often.
    due: (now) => items.filter((e) => e.at <= now && e.tries < MAX_TRIES).sort((a, b) => a.at - b.at),
    failed(id, error) {
      const e = items.find((x) => x.id === id);
      if (!e) return;
      e.tries += 1;
      e.error = error;
      save();
    },
    // A project folder that moved: its items follow it, so the space comes back in the new folder.
    moved(from, to, label) {
      const mine = items.filter((e) => e.root === from);
      for (const e of mine) { e.root = to; e.label = label; }
      if (mine.length) save();
      return mine.length;
    },
  };
}

module.exports = { createUntil, MAX_TRIES };
