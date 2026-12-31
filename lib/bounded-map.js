// A Map that keeps at most `max` entries: set() makes its key the newest, and the oldest go past the limit.
// The server runs for days, and a cache keyed by transcript file or folder gets a new key for every
// conversation and project it ever reads, so without a limit it grows for as long as the server runs (the
// same slow kind of failure as the pty leak of December 30, 2026). A dropped entry is only read again.
class BoundedMap extends Map {
  constructor(max) {
    super();
    if (!(Number.isInteger(max) && max > 0)) throw new Error(`BoundedMap needs a whole number above 0, not ${max}`);
    this.max = max;
  }

  set(key, value) {
    super.delete(key);
    super.set(key, value);
    while (this.size > this.max) super.delete(this.keys().next().value);
    return this;
  }
}

module.exports = { BoundedMap };
