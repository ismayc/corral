// The Questions block that closes a reply of Claude's, as answers to choose. Chester's rule (global CLAUDE.md,
// Communication, December 31, 2026) puts every question for him at the end of the reply, after a line
// "**Questions**": numbered questions, each with lettered options on their own lines and the recommended one
// marked, then "Answer with a code such as 1b 2a." His Stop hook (~/.claude/hooks/question-in-text.py) holds a
// reply to that form. He answers with a code; on December 31, 2026 he chose to tap the answers instead, so the
// pages draw a button for each option and Corral types the code.
//
// The block is read as the hook reads it: from the last Questions line to the end of the reply, where every
// line is blank, a question, an option, a detail of a question, or an "Answer with" line. Anything else there
// means it is not such a block, and nothing is offered.
//
// Three forms that sessions wrote, which the first reader refused (26 of 77 blocks, December 30, 2026 to
// January 1, 2027), are read too: a note in brackets after the heading ("**Questions** (still open from round
// 47)"); questions lettered A, B with options numbered 1, 2 (the rule "alternate numbers and letters between
// replies", answered "A1 B2"); and an indented bullet list under a question, before its options.
const crypto = require('crypto');

const BLOCK_START = /^\s*(?:\*\*Questions\*\*|#{1,4}\s*Questions)\s*(?:\([^()\n]*\))?\s*:?\s*$/i;
const NUMBERED = /^\s*(\d+)[.)]\s+(\S.*)$/;
const LETTERED = /^\s*(?:[-*]\s+)?\(?([a-h])[.)]\s+(\S.*)$/;
const CAPITAL = /^\s*([A-H])[.)]\s+(\S.*)$/;
const NUMBER_OPTION = /^\s*(?:[-*]\s+)?\(?(\d+)[.)]\s+(\S.*)$/;
const DETAIL = /^\s+[-*]\s+(\S.*)$/;
const FORMS = [{ question: NUMBERED, option: LETTERED }, { question: CAPITAL, option: NUMBER_OPTION }];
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
  const body = lines.slice(start + 1).filter((line) => line.trim() && !ANSWER_LINE.test(line));
  // The first line sets the form: "1." questions with "a." options, or "A." questions with "1." options.
  const form = FORMS.find((f) => f.question.test(body[0] ?? ''));
  if (!form) return null;
  const questions = [];
  for (const line of body) {
    const q = line.match(form.question);
    if (q) { questions.push({ n: q[1], text: tidy(q[2]), details: [], options: [] }); continue; }
    const last = questions[questions.length - 1];
    const o = line.match(form.option);
    const d = !o && line.match(DETAIL);
    if (d && !last.options.length) { last.details.push(tidy(d[1])); continue; }
    if (!o) return null; // a line the block cannot hold
    if (last.options.some((x) => x.key === o[1])) return null;
    const recommended = RECOMMENDED.test(o[2]);
    last.options.push({ key: o[1], text: tidy(o[2].replace(RECOMMENDED, '')), recommended });
  }
  if (questions.some((q) => !q.options.length)) return null;
  for (const q of questions) {
    // The details show under the question as a list (.cqt keeps the line breaks).
    if (q.details.length) q.text = [q.text, ...q.details.map((d) => `- ${d}`)].join('\n');
    delete q.details;
  }
  if (new Set(questions.map((q) => q.n)).size !== questions.length) return null;
  const key = crypto.createHash('sha256').update(lines.slice(start).join('\n')).digest('base64url').slice(0, 16);
  return { key, questions };
}

// The code Corral types for the answers picked ({ "1": "b", "2": "a" }): "1b 2a", or "A1 B2" for lettered
// questions. Null unless each question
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
