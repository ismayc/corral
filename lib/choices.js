// The Questions block that closes a reply of Claude's, as answers to choose. Chester's rule (global CLAUDE.md,
// Communication, December 31, 2026) puts every question for him at the end of the reply, after a line
// "**Questions**": numbered questions, each with lettered options on their own lines and the recommended one
// marked, then "Answer with a code such as 1b 2a." His Stop hook (~/.claude/hooks/question-in-text.py) holds a
// reply to that form. He answers with a code; on December 31, 2026 he chose to tap the answers instead, so the
// pages draw a button for each option and Corral types the code.
//
// The block is read as the hook reads it: from the last Questions line to the end of the reply, where every
// line is blank, a numbered question, a lettered option, or an "Answer with" line. Anything else there means
// it is not such a block, and nothing is offered.
const crypto = require('crypto');

const BLOCK_START = /^\s*(?:\*\*Questions\*\*|#{1,4}\s*Questions)\s*:?\s*$/i;
const NUMBERED = /^\s*(\d+)[.)]\s+(\S.*)$/;
const LETTERED = /^\s*(?:[-*]\s+)?\(?([a-h])[.)]\s+(\S.*)$/;
const ANSWER_LINE = /^\s*(?:\*\*)?(?:Answer|Reply)\b/i;
const RECOMMENDED = /\s*[([]\s*recommended\b[^)\]]*[)\]]|\s*[-–—]\s*recommended\s*$/i;
const TEXT_MAX = 400;

const tidy = (t) => {
  const s = t.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
  return s.length > TEXT_MAX ? `${s.slice(0, TEXT_MAX - 1)}…` : s;
};

// { key, questions: [{ n, text, options: [{ key, text, recommended }] }] } from a reply's text, or null.
function parse(text) {
  if (typeof text !== 'string') return null;
  const lines = text.split('\n');
  let start = -1;
  lines.forEach((line, i) => { if (BLOCK_START.test(line)) start = i; });
  if (start < 0) return null;
  const questions = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.trim() || ANSWER_LINE.test(line)) continue;
    const q = line.match(NUMBERED);
    if (q) { questions.push({ n: q[1], text: tidy(q[2]), options: [] }); continue; }
    const o = line.match(LETTERED);
    const last = questions[questions.length - 1];
    if (!o || !last) return null; // a line the block cannot hold, or an option before any question
    const key = o[1].toLowerCase();
    if (last.options.some((x) => x.key === key)) return null;
    const recommended = RECOMMENDED.test(o[2]);
    last.options.push({ key, text: tidy(o[2].replace(RECOMMENDED, '')), recommended });
  }
  if (!questions.length || questions.some((q) => !q.options.length)) return null;
  if (new Set(questions.map((q) => q.n)).size !== questions.length) return null;
  const key = crypto.createHash('sha256').update(lines.slice(start).join('\n')).digest('base64url').slice(0, 16);
  return { key, questions };
}

// The code Corral types for the answers picked ({ "1": "b", "2": "a" }): "1b 2a". Null unless each question
// has one of its own options.
function answerCode(choices, picks) {
  if (!choices || !picks || typeof picks !== 'object') return null;
  const parts = [];
  for (const q of choices.questions) {
    const p = picks[q.n];
    if (typeof p !== 'string' || !q.options.some((o) => o.key === p)) return null;
    parts.push(`${q.n}${p}`);
  }
  return parts.join(' ');
}

module.exports = { parse, answerCode };
