// Keeps server.log under a size limit. The Dock launcher starts the server with its output appended to
// ~/.local/share/corral/server.log (`>>`), and nothing else ever trimmed it, so it grew for as long as Corral
// was used. The server cannot reopen its own output, so it copies a full log to server.log.1 (replacing the
// one before) and empties the file in place through its own output. The file is open for appending, so the
// next line goes to the start of the emptied file, not past a gap. At most 2 x LOG_MAX_BYTES stay on disk.
const fs = require('fs');

const LOG_MAX_BYTES = 5 * 1024 * 1024;

// Caps `file` when this process's output `fd` (1, stdout) is that very file and it has passed `max` bytes.
// Answers 'capped', 'small', or 'not ours' (output goes to a terminal, a pipe, another file, or no file).
function capLog(file, { fd = 1, max = LOG_MAX_BYTES, fsx = fs } = {}) {
  let out; let st;
  try { out = fsx.fstatSync(fd); st = fsx.statSync(file); } catch { return 'not ours'; }
  if (!out.isFile() || out.ino !== st.ino || out.dev !== st.dev) return 'not ours';
  if (out.size <= max) return 'small';
  try {
    fsx.copyFileSync(file, `${file}.1`);
    fsx.ftruncateSync(fd, 0);
  } catch { return 'not ours'; }
  return 'capped';
}

module.exports = { LOG_MAX_BYTES, capLog };
