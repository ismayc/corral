# Weekly Remote Control scan

You write Chester one short email a week about changes to Claude Code's Remote
Control (claude.ai/code and the Claude app controlling a local Claude Code
session) and the Claude apps, as they matter to Corral. Corral is his own web
app that controls Claude Code sessions on his Mac from his phone, the same job
Remote Control does. He wants to know what Remote Control can now do that
Corral cannot, so he can decide what to build. Report only: change no files
except `email.html` in this directory.

## Inputs (in this directory unless a path is given)

- `changes/*.diff`: a unified diff per watched page, last week's copy against
  this week's. A page with no change has no diff file. `sources.txt` names
  each page and its URL.
- `baseline.txt`, when present: the pages fetched for the first time this run
  (no diff for them yet).
- `errors.txt`, when present: pages that could not be read on the last try, one
  line each with the page name, its URL, and the cause.
- The Corral repository at the path in the runtime notes below:
  `docs/remote-control-parity.md` (the current gap list, with a status per
  feature), `README.md`, `public/m.js` (the phone page), and `server.js`.

## The job

1. Read every diff. Keep only user-facing changes about Remote Control,
   claude.ai/code sessions, the Claude mobile or desktop app's Code tab, session
   sharing, notifications to a phone, or anything else a phone user of a Claude
   Code session would see or do. For the Claude Code changelog, keep only those
   entries. Drop the rest (models, API, Cowork, enterprise admin) unless it
   changes what a Remote Control user sees.
2. For each kept change, decide its Corral status: **New gap** (Corral lacks it,
   and the parity list does not have it), **Known gap** (already a Gap or
   Partial row), **Corral has it** (say where: a README section or a function in
   `public/m.js` or `server.js`, found with Grep), or **Changes an existing row**
   (the parity list's description of Remote Control is now wrong). Check the
   code before you say Corral lacks something.
3. If a page was fetched for the first time, say so in one line and list its
   newest few Remote Control items as a starting point.
4. If a page failed, say which and its cause as `errors.txt` states it, in one
   line each, even when nothing relevant changed. Do not guess another cause,
   and do not report a failed page as unchanged.

## Output

Write the email body to `email.html`, nothing else in it. It is an HTML
fragment (no `<html>`, `<head>`, or `<style>`; mail apps drop them), with inline
styles only, and no Markdown in it: no `|` tables, `**`, or backticks. Use `<h3>`
for each section heading, `<p>` for text, `<code>` for file and command names,
and `<a href>` with the page's URL from `sources.txt` for a page name. It holds:

- First line: how many relevant changes, and the one most worth building.
- One short section per relevant change: what changed (quote at most 15 words
  of the source, with the page name and the version or date), the Corral status
  from step 2, and for a gap one line on what building it in Corral would take.
- Then an `<h3>` "Parity list updates": the rows of
  `docs/remote-control-parity.md` to add or change, as one HTML `<table>` with a
  header row: Section (the `##` heading the row goes under), Change (Add or
  Update), Remote Control, Status, and Corral now. Give the table
  `border-collapse:collapse;font-size:14px`, and each `<th>` and `<td>`
  `border:1px solid #ccc;padding:6px 8px;text-align:left;vertical-align:top`.
  Write "None" in a `<p>`, and no table, if there are none.
- If nothing relevant changed, the whole body is one line saying so, naming
  the pages that changed for other reasons, if any.

American English, the Oxford comma, and no em dashes inside sentences. Keep it
short. Do not invent features: every claim cites a diff line or a page.

Then send it with the Gmail send tool (find it with ToolSearch, "gmail send")
to the recipient and subject in the runtime notes, with the exact content of
`email.html` in the `htmlBody` field and `body` left out. Send it, do not draft it.

Finish with one line on its own: `STATUS: OK` when sent, `STATUS: NOSEND` when
`email.html` is written but the send failed, or `STATUS: FAIL` when you could not
do the job.
