# News

What changed in each version of Corral, newest first. The version is the one
in `package.json`.

## 0.16.2 (January 1, 2027)

- **More Questions blocks get tap buttons** (January 1, 2027). Corral read
  only numbered questions with lettered options under a bare heading, so 26
  of 77 recent blocks showed the long list and no buttons. It now also reads
  a note in brackets after the heading, questions lettered A and B with
  options numbered 1 and 2 (the code is then "A1 B2"), and a short indented
  list under a question. The list shows under the question on its button
  card.

## 0.16.1 (December 31, 2026)

- **A very long conversation no longer crashes Corral** (December 31, 2026).
  The token and cost figures read a window's whole transcript at once the
  first time. A 1.2 GB transcript was too long to read that way, the read
  failed without keeping its place, and every page's request every few
  seconds tried again until the server ran out of memory (about 70 minutes).
  Each look now reads at most 64 MB and carries on from there, so a long
  transcript is counted over a minute or so, and a single line longer than
  that is skipped.

- **Tap an answer when auto mode blocks a call** (December 31, 2026). When a
  turn ends with a call that auto mode blocked, Claude Code asks over the
  input box whether to run it anyway. Corral showed nothing for it, so the
  answer had to be given in the terminal or the Claude app. Now the phone
  card, the bar under a phone window, and the Mac panel show the reason,
  what Claude said, and the command, with **Once**, **For this session**,
  and **Deny**. A tap types Claude Code's keys for that answer (Ctrl+X, then
  a letter), also when words are typed in the input box.

## 0.16.0 (December 31, 2026)

- **Tap the answers to a Questions block** (December 31, 2026). When
  Claude's last reply ends with a **Questions** block (numbered questions
  with lettered options, answered with a code such as "1b 2a"), Corral
  shows each option as a button: on the phone card, in the bar under a
  window, and in a panel over the foot of a Mac window. With one question
  a tap sends its code. With several, a tap picks an answer (the
  recommended ones start picked) and **Send 1b 2a** types the code. Corral
  refuses the send if Claude has moved on or something is typed in the
  input box.

- **A turn that ends with a background job running counts as your turn**
  (December 31, 2026). Claude Code marks such a window "shell", not
  "idle", and Corral did not know that word: the window had no tap
  answers, summary, "your turn" notice, or state color until the job
  ended. It now counts as idle.

- **Tap answers stay after an auto-compaction** (December 31, 2026). Claude
  Code can compact a conversation while it waits for you. Corral then read
  the compaction's summary as your message and dropped the buttons. It now
  skips the summary, so the buttons stay until you answer.

- **The phone says when new page code is waiting** (December 31, 2026).
  The phone page reloads itself only on the window list. While a window
  is open, a bar at its top now says "New version of Corral. Tap to
  reload." A tap reloads into the same window, unless a message is typed.

- **"‹ Corral" stays at the top of the spaces page** (December 30, 2026).
  On `/spaces`, the link back sits in a bar at the top left that stays in
  place while the page scrolls, with the section bar under it. It shows on
  every visit: to the phone list when the phone opened the page, else to
  the Mac page, which sends a phone on to the phone list. Artifacts now
  keep the date a conversation first named them, so a later reply that
  lists old Artifacts again no longer gives them all that day's date.

- **A window's name lists its space's Artifacts** (December 30, 2026). On
  the Mac page and in a pop-out, a click on the name in a window's title bar
  opens a menu under it with the space's claude.ai Artifacts, Tailnet pages,
  and the files Claude made, in that window. The ⋯ menu of a space has
  **Artifacts, pages, and files…**, which shows the same list in place of
  the menu. On the phone, the ⋯ menu of a card still opens
  `/spaces?space=<id>` with that space's menu open. The list is drawn by
  one shared file, `public/spacelinks.js`, on all three pages.

- **The spaces page on the phone** (December 30, 2026). The phone page's
  More menu has a link, "Spaces: pages, Artifacts, and files", to
  `/spaces`. Opened from there, the page shows "‹ Corral" at the top to go
  back, since a Home Screen page has no Back button.

- **Two WebSocket security fixes** (December 30, 2026). The `ws` library
  moves from 8.23.1 to 8.23.4, which fixes two ways that bad WebSocket data
  could crash the server or use up its memory (GitHub's two high-severity
  Dependabot alerts). The test-only `parse5` moves to 8.1.1 for a similar
  fix.

- **A page for unused spaces** (December 30, 2026). `/spaces` lists every
  open herdr space by the last prompt typed in its folder, from Claude
  Code's prompt history (from April 21, 2026), and groups them: never used,
  over 90 days, 31 to 90 days, kept, and active. A strip of dots shows them
  all by age. Close (with a second click), Keep for 90 days or for good,
  Select all, and Reopen for spaces closed there. One row of counts a day
  shows the trend. Each open space holds one of the Mac's 511 ptys, so
  closing unused ones keeps that limit further off.

- **What each space made, under its name** (December 30, 2026). On
  `/spaces`, a click on a space's name opens a menu of the Tailnet pages
  and Artifacts its conversations named, and the files Claude wrote for
  review there, with Open on Mac. The page keeps them after Claude Code
  deletes the transcripts (30 days).

- **Corral no longer uses up the Mac's terminals** (December 30, 2026).
  node-pty 1.1.0 left two pseudo-terminals open in the server each time it
  started a process on macOS, so every window opened and every phone
  connection to a window used two up for good. After a few days the Mac
  reached its limit of 511, and no window, Corral's or Terminal's, could start
  a shell ("fork failed: Device not configured"). Corral now uses node-pty
  1.2.0-beta.19, which closes them, and so needs Node 24 or later.

- **A warning before the terminals run out** (December 30, 2026). The health
  check (`scripts/install-health.sh`) now also counts the ptys in use on the
  whole Mac. It warns once at 75% of the limit and once at 90%, and names the
  programs that hold the most, so a leak like the one above shows days before
  anything fails. A new test starts and ends 40 real processes through
  node-pty and fails if any pty stays open (it fails on node-pty 1.1.0). On a
  Node older than 24, the server now stops at start with a message that says
  so, and `npm ci` refuses to install.

- **Tests for other slow pile-ups** (December 30, 2026). New tests open and
  close 300 Mac-page sockets, 300 phone attaches, and 100 windows, and check
  that no client, tmux client, process, file descriptor, or watch entry stays
  behind. Seven server caches keyed by transcript file or folder had no size
  limit and kept an entry for every conversation and project they ever read.
  They now keep at most 200 entries (50 for folder file lists). A test also
  requires every long-lived Map and Set in the server to have a size limit
  or a stated rule that empties it, so a new one cannot grow unseen.
  `server.log`, which nothing trimmed before, now stays under 5 MB: past
  that, the server moves its lines to `server.log.1` and starts the file
  again.

## 0.15.0 (December 27, 2026)

- **A guessed group for a new space** (December 27, 2026). When a new herdr
  space lands in Uncategorized, the Mac page now asks "put it in
  <group>?" and says why: its parent folder is in that group, or its name
  shares a word with a folder there (a word found in fewer groups counts
  more). Yes files it, the list picks another group, and Not now leaves it
  marked new. With no clear guess, the prompt offers only the list. The
  prompt stays until answered, one space at a time, and replaces the old
  "drag it onto a group" note.

- **An easier way to hide the pop-out's files** (December 27, 2026). The
  pop-out's top-bar button now reads "Hide files" or "Show files" (it read
  "Files" and looked like a heading), and the file panel has its own «
  button that hides it.

- **A tapped notice opens its window in the Home Screen app** (December 26
  and 27, 2026). With ntfy on, every notice now comes as one Corral
  notification (Web Push), whose tap opens the Home Screen app at its
  window. Permission prompts, questions, and the wrap-up close also go to
  ntfy quietly (`X-Firebase: no`, so the iPhone gets no second
  notification); open the ntfy app to press their buttons. While no device
  has Web Push, ntfy is the notification. An ntfy message links to the
  phone page at its window; iOS opens that link in Safari, and no link can
  open a Home Screen web app, so on an iPhone outside the app the page hands
  the window to the Corral app (it takes it when it starts or comes to the
  front, once, within two minutes), with **Open here** to stay in Safari.

- **/pause, then a clean start** (December 25, 2026). A typed `/pause` in a
  Corral window types `/clear` by itself once the pause note is written, and
  then "go" once the note is loaded, so the work goes on in a fresh
  conversation. A `/pause` that wrote no note, and Park, type nothing.

- **Close space from the phone** (December 25, 2026). The wrapped-up notice
  through ntfy carries a **Close space** button, which checks everything
  again before it closes the space. "Only the wrapped-up notice", under the
  ntfy switch, keeps every other notice off ntfy.

- **The weekly scan does not report a failed fetch on an early try**
  (December 27, 2026). `scripts/rc-scan/` now runs hourly on Mondays from
  07:15 to 12:15. When a page fails, it logs the cause (server error,
  refusal, DNS, timeout, the Mac's internet down, or no text on the page),
  sends nothing, and tries again. The 12:15 try sends the report with each
  failed page and its cause, or a short alert when every page failed. A page
  with no text no longer replaces the saved copy. Reinstall the launch agent
  to get the new times.

- **Close a wrapped-up space by itself** (December 25, 2026). When a window
  becomes wrapped up (`/wrap-up` was the last prompt, Claude has finished,
  and git shows nothing left to push), Corral checks the window again and
  closes its herdr space and windows; the folder stays. One notice says
  "repo closed", or "repo not closed" and why. It goes through the ntfy app
  when ntfy is on, else as a notification, and it replaces that turn's "your
  turn" notice. A new Alerts setting, "Close a space after /wrap-up", turns
  it off.

- **Buttons for the iPhone widget** (December 25, 2026). The overview read
  with `?acts=1` gives each window the one-time codes of its buttons (Allow
  and Deny, Recommended, and the quick replies), and a POST of a code to
  `/corral-act/<code>` under the bare tailnet name presses it, as an ntfy
  button does. Widget and ntfy codes do not cancel each other. See "An
  iPhone widget" in the README for the `tailscale serve` path.

- **Projected end time on phone cards** (December 25, 2026). When Claude
  gives a clock end time for a long job ("should end at about 7:18 PM",
  "New end time: about 15:35"), the window's card shows "Ends ~7:18 PM · in
  16m", then "Due 7:18 PM · 12m late" for up to 2 hours after. Corral reads
  the newest such line from the conversation's last 60 replies, said within
  the last 12 hours.

- **Next window that needs you** (December 25, 2026). On the phone, after
  you answer a prompt or question in an open window, and once that window
  goes on, the next window waiting on a prompt or question opens (the one
  waiting longest), with a notice "Next: <name> needs you". A dialog of
  several questions stays until its last. On the Mac page, **Cmd-J** goes to
  the next window that needs you: a prompt or question first, else a
  finished turn, round and round. The command palette has it too.

- **Continue after a plan limit resets** (December 25, 2026). A window
  that a usage limit stopped (its transcript ends on Claude Code's
  `rate_limit` error, such as "your 5-hour limit resets 2pm
  (America/Phoenix)") gets "continue" typed 3 minutes after that reset,
  once, while Claude is idle with nothing typed. The reset comes from the
  message's own words, else from the limits strip. A stop older than a day
  is left alone. Alerts setting: "Continue after a plan limit resets".

- **Buttons on ntfy notices** (December 25, 2026). **Allow** and **Deny**
  on a permission prompt, **Recommended** on a question with an answer
  marked so, and quick replies on "your turn" ("go" and "/wrap-up" by
  default, set under the ntfy switch). They work from the notice itself.
  Each posts a one-time code to Corral's tailnet address, and Corral checks
  the window again first. With ntfy on, those notices (and the wrap-up
  close) go to ntfy alone and the rest stay Corral notifications, so nothing
  comes twice; **Only the wrap-up notice** is gone. Questions get a notice of
  their own (Alerts: "Claude asks a question").

- **Rename a space and its folder** from the space's right-click (⋯) menu on
  the Mac page: Rename space…. Check shows what stops the rename (a folder of
  that name, Claude at work, Claude Code running in the folder outside the
  space's window) and what is worth knowing (a `.venv` that names the old
  path, programs still running in the folder). A private GitHub repo with
  the folder's name gets a box to rename it too. The space closes, the
  folder moves, Claude Code's memory and conversations for the project
  (`~/.claude/projects`) and its `~/.claude.json` settings move with it, and
  the space opens again with its conversation resumed. A new name that the
  folder has already changes only the space's name.

- **Every question Claude asks opens the question panel** on the Mac page,
  over the window. Until now the panel came only when the window's view
  cut the question, so other questions showed only as text in the
  terminal. "Show the terminal" still folds the panel.

- **Reopen in Inactive projects opens the space's window too,** as a click
  on its row does. Until now it only made the space.

- **Right-click a folder in a file tree to open it in Finder,** in the Mac
  page's sidebar and in a pop-out's file panel. Until now only files had a
  right-click menu. A space's right-click (⋯) menu also has Open in Finder,
  for its project folder.

- **Phone Chat shows Claude Code's suggested next prompt,** the dim text in
  its input box, on a line above the status lines. Tap it to put it in the
  message box, to edit or send. Until now only the terminal showed it.

- **A script can start a Claude window without bringing it into view.** Send
  `"quiet": true` with the prompt to `POST /api/sessions`, and the window
  waits in the bottom bar.

- **A notification when a scheduled Claude job starts to fail,** on this Mac
  or another one in `job-hosts`: once, and again only after a run of it has
  worked. Until now the Jobs panel showed a failure only when you opened it.
  Turn it off under Alerts.

- **Fixed: a sandbox's network request showed stray text.** Claude Code
  2.1.354 puts a footer under the answers and a key hint beside the title, and
  Corral added both to what it showed. The buttons themselves still worked.

- **Plan limit colors follow the line on the bar.** The 5-hour, weekly, and
  weekly Fable meters turned red at 80% used, even with most of the window
  gone. Now a meter is green at or behind the line (the share of the window
  that has passed), yellow up to 10 points ahead of it, and red beyond that.
  From 95% used it is always red. A limit with no reset time has no line,
  and keeps yellow from 50% and red from 80%.

- **Questions and permission prompts show at once, and stay gone once
  answered.** The Mac page's panel and the phone's open window waited for
  their next status check, so the choices came up to 3 or 4 seconds after
  the terminal had drawn the question. The server now tells the pages when
  one opens. After an answer, Corral could read the old question off the
  screen and show it again until the dialog closed; now it does not, and the
  dialog closes within a quarter of a second. Fixed too: an answer could be
  lost when another window asked something in the same second. The phone's
  list of windows still checks every 4 seconds.

- **A pop-out can show its files below the terminal.** **Move below**, above
  an open file, puts the tabs under the terminal at its full width, and
  **Move right** puts them back beside it. Every pop-out keeps the choice,
  and each place keeps its own size.

## 0.14.1 (December 13, 2026)

- **Fixed: a window with a named conversation refused model and effort
  picks,** with "Could not change that." Claude Code draws the name on the
  rule above the input box, and Corral read that as no input box, so it
  also held queued prompts, Park, and Stop of a subagent in those windows.
  A refused pick now says the Mac's reason, and a Mac that does not answer
  says "Could not reach the Mac."

## 0.14.0 (December 12, 2026)

- **Compaction and the running step show on the phone,** as on Remote
  Control. While Claude works, Chat shows Claude Code's own step and timer
  in place of "Claude is working…", for example "Compacting conversation…
  6s · ↓ 932 tokens" or "Puzzling… 22m 22s · ↓ 122.3k tokens". While a
  compact runs, the window's card says **Compacting** (not "Working" with
  the time of the whole turn), and the Mac page's dot says "Claude is
  compacting the conversation." Claude Code's session file says only
  "busy" during a compact, so Corral reads the step line off the screen.
  Open windows get this with no restart.

## 0.13.0 (December 12, 2026)

- **Fork a conversation from the phone,** as on Remote Control. **Fork
  this conversation** in a Claude window's ⋯ menu opens a copy of the
  whole conversation in a new window ("<name> fork"), while the original
  keeps going. A tap on one of your messages in Chat offers **Fork from
  before this message**: the copy stops just before it, and the message
  goes in the new window's box to change and send. The fork runs in the
  same folder, in a window of its own outside the space, so both windows
  work on the same files. The Mac refuses while Claude works, as Remote
  Control does. A whole fork uses Claude Code's `--fork-session`; a fork
  from a message copies the transcript's lines before that message into a
  new conversation and resumes it, since Claude Code has no flag for that
  outside print mode.

## 0.12.0 (December 12, 2026)

- **File paths complete on the phone after `@`,** as in Claude Code. An `@`
  at the start of a word lists the files and folders in the folder Claude
  runs in, the best matches for what follows it first: a name that starts
  with it, then a name that holds it, then the path, then a path with its
  letters in order. In a git repo the list is what git tracks plus untracked
  files it does not ignore. A tap on a file puts its path in place of the
  word; a tap on a folder lists what is in it. A path with a space goes in
  quotes (`@"my notes.md"`), which Claude Code reads.
- **Line counts for changes,** as on Remote Control's Changes card. A
  window in a git repo shows the lines not yet committed (`+103 −2`) as a
  chip under the message box, beside the model, and a tap opens Changes.
  Changes shows each file's counts and the totals in its header. A new
  file git does not track yet counts all its lines as added; a binary file
  counts as neither. The chip is read again when Claude's state changes or
  after 15 seconds.

## 0.11.0 (December 9, 2026)

- **Fold a group on the phone.** A tap on a group's header (TO-DO, Waiting
  for you, and the others) folds it to one line with its count, and a second
  tap opens it again. The phone remembers which groups are folded. A folded
  group says how many of its windows wait on a prompt or a question, and its
  chip at the top opens it.
- **Model and effort picker on the phone.** Under the message box, a window
  shows its model and effort ("Opus 5.5 · high"), as the Claude app does. A
  tap opens a sheet to pick another model or effort for that window only.
  Corral sends `/model` or `/effort` and then puts back the defaults for new
  sessions, which Claude Code would otherwise change too. The effort comes
  from a small file that the status line script writes for each session
  (`~/.claude/cache/statusline-usage/sessions/`), because Claude Code shows
  the effort only to that script. A window with no such file shows no picker.

## 0.10.0 (December 8, 2026)

- **Permission prompts and plans answered through Corral's hook too.** The
  hook that holds Claude's questions now holds every permission prompt and
  every plan from plan mode. The phone and the Mac page get the tool and
  what it would run (or the whole plan) as data, not off the screen, and
  Yes goes to Claude Code through the hook. A prompt offers Yes and, where
  Claude Code suggests them, "don't ask again", folder access, or a mode
  change. A plan offers auto mode or manual approval of edits. Deny and
  "Tell Claude what to change" still press Esc, which stops the turn:
  Claude ignored a reason sent back through the hook. A network request
  from the sandbox runs no hook, so Corral still reads it off the screen.
- **Skip and Back on a dialog of several questions,** as on the Claude
  app's question card. A skipped question goes to Claude with no answer,
  and the review step shows it as "(skipped)". Back returns to the
  question before (or from the review step to the last question) and shows
  the answer it had.
- Both need Claude to start or resume in a window after the server
  restarts, as for 0.9.0.

## 0.9.0 (December 8, 2026)

- **Questions answered through Corral's hook, as the Claude app does.**
  Corral used to read each question off the terminal screen and answer it
  with keys, and every redraw in a new Claude Code broke that, so a question
  could lock a window until it was answered in the Claude app. Now the hook
  that Corral gives its windows holds each question and hands it to the
  pages as data. The phone and the Mac page answer it one question at a
  time, and the hook sends all the answers at once. The terminal and the
  Claude app can still answer, and the first answer counts. Words of your
  own now work on a question that takes several answers, and a dialog of
  several questions says "Question 2 of 3". A window gets this the next
  time Claude starts or resumes in it.
- **A message waits while Claude asks.** Words typed into an open question
  become its "Type something else" answer. The phone's message box now
  keeps a message while a question is open, and says to answer or cancel
  the question first.
- **Claude Code 2.1.340's "Enter to confirm".** A multi-select question
  with the cursor on Next, or with your own words typed in, has a new
  footer, and Corral read no question there.
- **Each answer is logged.** `server.log` gets one line per answer: the
  window, the answer's number (never the words), where it came from, and
  the result.

## 0.8.1 (December 7, 2026)

- **Questions and permission prompts from Claude Code 2.1.339.** That
  version redrew both dialogs (a new footer, answers further in, an "Ask"
  row over each question, "Type something else", and a review step with a
  footer), and Corral read none of them: questions showed in neither phone
  Chat nor the Mac page's panel, and the phone could not answer permission
  prompts. Corral now reads the old and the new layouts, in wide and
  39-column windows.
- **The context percentage matches Claude Code's.** Since Claude Code
  2.1.337 the status line counts context against the auto-compact window,
  so Corral's figure and the status line's disagreed for the same session
  (16% against 41%). When the status line has saved its figure in the last
  two minutes, Corral shows that one.

## 0.8.0 (December 7, 2026)

- **Background agents in Chat.** When Claude runs subagents in the background,
  Chat shows "2 agents in the background ›" under the status lines. It opens
  their list, with Stop for each. The Mac stops one as a person would: it
  selects the agent's row under Claude Code's status lines and presses x,
  checking the screen before each key. Nothing is pressed while something
  is typed in the input box or a prompt is open.
- **Any file from the phone.** The camera button now also offers Choose
  Files, so a PDF, CSV, or text file goes to the Mac with its name and is
  added to the message as an `@` reference, as Remote Control sends it.
  Photos still go as before. Uploads older than 14 days are deleted.
- **Claude's own notifications reach the phone.** When Claude uses its
  PushNotification tool (for example, after you ask it to tell you when a
  long task ends), Corral sends the message through Alerts, and through ntfy
  without the message text. Claude Code sends these to a phone only through
  Remote Control. A new switch in Alerts, "Claude sends a notification",
  turns it off.
- **Tool calls in Chat.** Each run of tool calls between Claude's messages
  shows as one folded line, such as "Ran 10 commands, read 2 files ›". A tap
  opens one row per call (its command's description, file, or pattern), and a
  tap on a row opens the call's input and result. Chat now keeps the last 500
  items, and an unchanged conversation is answered with a 304, so the poll
  every 3 seconds sends no body.
- **Command output in Chat.** `/context`, `/usage`, `/cost`, `/status`,
  `/mcp`, and other commands that only draw on the screen (Claude Code keeps
  their output out of the transcript) open a sheet when sent from Chat. It
  shows what the window draws, read again each second, with ↑, ↓, and Esc
  for panels such as `/usage`. Close sends Esc when a panel is open.
- **Pinch to zoom a Chat image.** The full-size image zooms as in Photos and
  Remote Control: two fingers scale it (up to 8x) about the point between
  them, one finger moves it once zoomed, and a double tap zooms in at that
  point or back out. This replaces 0.7.1's tap to switch between fit and the
  image's own size.
- **What Remote Control has that Corral lacks.** `docs/remote-control-parity.md`
  lists Remote Control's features with a status for each in Corral (Gap,
  Partial, Done, or N/A), from its docs, its changelog, and a look at a session
  in claude.ai/code. `scripts/rc-scan/` is a weekly job for the Mac mini that
  diffs those pages and the Claude apps changelog, and emails what changed
  against that list.

## 0.7.1 (December 6, 2026)

- **A tapped Chat image opens over the page.** In 0.7.0 a tap opened the
  image as its own page, and a Home Screen page has no Back button, so there
  was no way back to the window. The image now fills the screen over Chat;
  × or the phone's back closes it, and a tap on the image switches between
  fit to the screen and the image's own size.
- **ws 8.23.1.** The WebSocket package moves from 8.22.0 past a high
  severity flaw (memory exhaustion through unbounded pong replies, fixed in
  8.23.0; Dependabot alert 3).

## 0.7.0 (December 6, 2026)

- **Images Claude sends show in phone Chat.** When Claude sends a file with
  the SendUserFile tool (the files Remote Control shows), Chat draws each
  image at the bubble's width with its caption. A tap opens it at full size.
  Any other file shows by name. Corral sends only a file that the window's
  conversation names, sandboxed as other images are.
- **Images Claude reads show in phone Chat too.** Each image Claude opens
  with Read (a screenshot it checks, say) shows where it read it, between its
  messages, as Remote Control shows them. The image comes from the
  transcript, loads when it scrolls near the view, and stays kept on the Mac
  (up to 64 MB) after the first one is asked for.
- **A question too tall for its window shows whole on the Mac page.** When
  Claude's question does not fit a window's view, a panel over the terminal
  shows its words, each answer with its description, and buttons to answer
  (Next and Cancel too, and a box for your own answer). "Show the terminal"
  folds it. A question with 4 long answers did not fit a 91x25 view on
  December 6, 2026, and the window had to be popped out to read it.
- **A weekly limit page.** `/weekly` (on the Mac or over the tailnet) shows
  how many plan weeks went past 80%, 90%, and 99% of the weekly limit, and a
  row for each week since Claude Code was first started on this Mac, with
  the week's peak and the prompts typed. It adds a week at each Tuesday
  reset. The limit record starts July 22, 2026 and the prompt record April
  21, 2026; earlier weeks say so.
- **Fewer plan limit warnings.** A limit now warns at 90%, then at 93%,
  96%, 98%, and 99%, at most once a step in each reset window; a jump past
  several steps sends one. 80% warned too early and, worse, again on every
  fetch: the reset time came back with a new fraction of a second each time,
  so "Weekly limit at 80%" was sent 8 times on December 6, 2026. Reset
  times less than an hour apart are now one window.
- **Corral follows a project folder that moves.** A folder renamed on disk
  left its space, its window, and the project list on the old name, and the
  old folder showed as an inactive project that no longer existed. A script
  can now call `POST /api/projects/rename` with the old and the new folder
  after the move. The space gets the new name (a space with a name of its
  own keeps it), and the window, the category, the TO-DO and Later lists,
  and a space closed until a date all go to the new folder. There is no
  button for this yet.
- **A resumed conversation can start with a message.**
  `POST /api/history/resume` takes an optional `prompt`, which Claude Code
  gets as the next message. A script that closes a session to do work on
  its folder uses it to say what happened.
- **One click from another app selects the window.** Chrome on the Mac
  keeps the click that brings it back from another app, so that click left
  the last window selected and a second click was needed. When the Mac page
  gets focus within a second of the pointer moving onto another window, it
  now selects that window. Coming back with Cmd-Tab changes nothing. Each
  such change goes to the client log as a `focusmove` line.
- **The space list holds still under the pointer.** Open windows go by
  their latest change, and the status check reordered the list every few
  seconds. A row that moved just before a click opened a different space,
  and one that moved during the click ignored it. This was most likely just
  after coming back from another app, when many windows had changed. The
  Mac page now holds the order while the pointer is on the list, and
  reorders it when the pointer leaves.
- **The phone page updates itself.** A page added to the Home Screen kept
  running the code it loaded until it was closed. The phone page now asks
  for Corral's page version each time it comes back into view, and reloads
  when the version changed. It reloads only on the list, with no sheet
  open and nothing typed; otherwise it waits until you go back to the list.
  Each reload goes to the client log.
- **Chat in a new window is empty, not an error.** Claude Code writes no
  transcript until the first prompt, so the phone's Chat said "Could not
  read the conversation" and asked again every 3 seconds, with a 404 each
  time. The server now answers with an empty conversation.
- **A low battery lets the Mac sleep.** On battery at 10% or less, Corral
  stops keeping the Mac awake while Claude works, so the Mac can sleep
  sooner and keep the charge it has left. The 10% warning says so.
- **Cards say why a turn ended (hooks step 3).** From the hook events, a
  phone card whose Claude is waiting for you shows **You stopped it**,
  **You said no to a permission prompt**, or **Stopped by** the session or
  system that stopped it, and an **API error** tag in amber after a failed
  turn. The tag goes when you send something. A permission prompt the Mac
  could not read off the screen shows the tool and its command from the
  hook, with an **Open to answer** button.
- **Claude Code hooks in Corral's windows (step 1: recording).** Corral
  now starts `claude` with `--settings` and its own hook file, so only its
  windows run `scripts/corral-hook.js` on four events: a permission request
  (the tool and its exact input), an interrupt (who stopped the turn and
  why), a turn that failed on an API error, and a compact. Each event goes
  to `~/.local/share/corral/hooks/<session>.jsonl`, and files older than 14
  days are deleted. The hook prints nothing, so it never answers a prompt.
  Open windows get it the next time they start or resume. The phone does
  not show these events yet.
- **The auto-compact warning follows Claude Code.** Claude Code 2.1.334
  moved auto-compact toward 400K tokens on most 1M models, so the fixed
  160k warning came too early. The line is now 80% of the lowest point
  where the last 4 auto-compacts on this Mac started, read from the
  transcripts (160k until 4 are seen). The notification says where they
  started.
- **Battery warnings for the MacBook.** While the Mac runs on battery, the
  phone gets a notification at 25% and at 10%, through Web Push and ntfy,
  even when you are at the Mac. At 5%, each window whose Claude is working
  or waiting gets a **Was working at 5% battery** tag on its phone card,
  and one notification names them. The tag goes when that Claude starts a
  new turn. The phone's home line shows **on battery** and the percent, and
  a window's header shows the battery at 25% or less. A Mac at 1% sleeps;
  it does not shut down, and Corral and Claude Code go on after it wakes.
  The new **The Mac runs low on battery** notification setting turns the
  warnings off.
- **No black band at the bottom of the phone page.** The page took its
  height from the keyboard-open size when iOS did not report the keyboard
  closing. It now measures again when it comes back, when an input loses
  focus, and when the window resizes. The page and its sheets also use that
  measured height only while a text field has focus, the one time the
  keyboard can be open, and the full screen at all other times.
- **No subagent list in a window's status lines.** With background agents
  running, Claude Code draws their list under the mode line. The phone no
  longer shows those rows as status lines.
- **Close a wrapped-up space in one click.** A window whose `/wrap-up`
  finished, with its work pushed (git shows no commit ahead of the upstream
  branch, or the folder is outside git), moves under **Wrapped up** on the
  Mac page and on the phone. Its row or card has a **Close** button that
  asks first, says how many files were left uncommitted, and then closes
  the space as **Close space…** does.
- **Environmental impact in Usage totals.** Totals now estimates energy
  (kWh), water (L), and carbon (kg CO₂) for today, the last 7 days, and a
  year at this week's rate, from the tokens of each type. Energy uses Simon
  Couch's factors (390 Wh per million input tokens, 1,950 output, 490 cache
  writes), with a range that puts a cache read at 1% to 25% of an input
  token (10% in the middle), as Zeke Hausfather did. Water and carbon per
  kWh follow Hadley Wickham's November 20, 2026 post, and the note gives his
  price-based figure as a cross-check. Under each amount it gives an
  everyday equal: days of an average US home's electricity, showers, and
  miles in an average car.
- **Inactive projects moved.** On the Mac page the list now sits under
  Auto-compacted windows, above Parked windows and the categories. A search
  shows the matching projects even when the list is folded; before, a folded
  list hid them, and search did not list them anywhere else.
- **Close until a date.** Close a Claude space now and have it come back
  at a set day and time (08:00 by default), with the same conversation
  resumed and a notice that quotes Claude's last reply. On the Mac page it
  is in a space's menu, and on the phone in a Claude window's ⋯ menu.
  **Spaces closed until a date** (palette, or More on the phone) lists
  them with Open now and Forget. Under Inactive projects on the Mac page,
  such a space says when it comes back, with Open now and no ×, and it
  comes back even if the project was forgotten. These rows come first,
  soonest back at the top.
- **Phone search stays above the keyboard.** The "Start something" sheet
  and "Search every conversation" now open tall, with the search box near
  the top of the screen, and every phone sheet fits the part of the screen
  the keyboard leaves. Before, iOS kept the sheet's bottom under the
  keyboard, so the box went under it.
- **Questions a small Mac view cut off reach phone Chat.** A window held
  at its Mac view's size lost answer 1 off the top of the screen, and
  Chat showed no answers (attendance-study at 35x17). When the question
  cannot be read on two polls in a row, and the screen says it is cut or
  the window is short, the window is held taller until it is answered.
  Chat now says when Claude waits on something the Mac cannot read.
- **Plan prompts in narrow windows.** The plan's file is found from the
  session when the footer is cut off, so Chat shows the plan, and the
  wrapped hint under answer 3 no longer joins its label.
- **Scrolled and cut permission prompts.** In a short window Claude Code
  scrolls the answers and marks them with an arrow ("↓ 2."); Corral read
  two answers as one label, so a tap could send the wrong number. The
  arrows and the "↑ N more lines" marker are now read, and a prompt whose
  answers are cut holds its window taller until it closes, as a question
  does. A line in a question's description that starts with "1." is no
  longer taken for an answer.
- **Sandbox requests and other waits.** A sandbox's "Network request
  outside of sandbox" dialog (no footer) shows its answers on the phone.
  Any other wait Chat cannot show ("dialog open" for /model, and others)
  now gets a notice in Chat, not an empty bar.

## 0.6.0 (November 29, 2026)

- **Hear when Corral stops.** `scripts/install-health.sh` installs a
  LaunchAgent that runs `scripts/corral-health.js` every 5 minutes against
  the new `GET /api/health`. When Corral ran since the Mac started and then
  fails two checks in a row, it sends one notice (macOS, Web Push, and
  ntfy), and one more when Corral is back. It runs on the Mac itself, so
  sleep is never an outage. The push code moved to `lib/webpush.js`, which
  the script shares with the server.
- **Clean up reads use from prompts and status, not file times.** Claude
  Code appends bookkeeping lines to an idle transcript, so a window idle for
  79 hours had looked used 37 minutes before.

- **Clean up windows.** **Clean up** on the Mac page and in the phone's
  **More** menu lists windows not used for 1, 3, 7, or 14 days, with their
  context size, **Park (/clear)**, and **Close…**. New: `GET /api/cleanup`
  and `POST /api/sessions/<id>/park`.

- **Paused work in the sidebar.** A space with a `/pause` note shows ⏸; its
  menu has the note's task and date, **Resume with /restart**, and the whole
  note. New: `lib/pause.js`, `GET /api/paused`, and `GET /api/paused/note`.

- **Search every conversation.** **Search** on the Mac page and **More** on
  the phone search your prompts and Claude's replies in every Claude Code
  conversation on this Mac, with snippets and **Resume**. New:
  `lib/transcripts.js`, an index read once (about 9 seconds for 3 GB of
  transcripts, never blocking the server for more than 40 ms) and then only
  from where it stopped; `GET /api/search` and `POST /api/search/resume`.
- **Usage totals.** **Totals** on the Mac page and **More** on the phone show
  tokens and the estimated cost by day for the last 14 days, today, the last
  7 days, and the week's costliest projects, across every conversation and
  subagent. Replies a resumed conversation copied (215 of 50,233 on
  November 29, 2026) count once. New: `GET /api/totals`.
- **The phone's Jobs button is now More**, a menu of Search, Usage totals,
  and Scheduled Claude jobs.
- **Early warnings for context and plan limits.** The phone's notifications
  and ntfy now also say when a conversation's context passes 160k tokens and
  when a plan limit (5-hour, weekly, or weekly Fable) reaches 80%. The context
  line is a token count because Claude Code auto-compacts at about 200k
  tokens, well under the 1M window: 110 auto-compacts on this Mac between
  October 28 and November 28, 2026 started at 200,876 to 775,141 tokens, never
  lower. Each warning comes once, and again only after a compact or a new
  limit window. Two new switches under Alerts turn them off. New:
  `lib/alerts.js`; the checks run every 30 seconds.
- **Summaries on finished windows.** On the phone's home list, the card of a
  window whose Claude has finished shows a short summary of its last
  message: what was done (the first paragraph) and what comes next (the list
  under its next steps, open items, or questions for you, or a closing
  question). It is read from the reply's own words, with no model call. A
  tap on it opens the whole reply. A permission prompt or a question takes
  its place while one is open.
- **Last message sent on each card.** Each window's card on the phone's home
  list shows the last message you sent in it, cut at two lines, with the time
  you sent it and how long ago ("Last sent 5:00 PM · 12m ago"). The ··· menu's
  **Hide my last prompt** hides it here too.
- **Hold a card to hide its details.** On the phone's home list, a press and
  hold on a Claude window's card hides its "Last sent" line and its summary;
  a second hold shows them again. The phone keeps the choice for each
  window. A permission prompt or a question still shows. The hold no longer
  opens the last reply: use the ··· menu's **Last reply** or a tap on the
  summary.
- **Plan usage limits outside the windows.** The Mac page's sidebar (under
  the logo) and the phone's home header show the 5-hour limit, the weekly
  limit, and the weekly Fable limit, each with the time to its reset, in
  green, yellow from 50%, and red from 80%. Corral reads them from the
  Claude Code status line helper's cache
  (`~/.claude/cache/statusline-usage/official.json`), so it needs no token.
  The numbers refresh while a Claude session is open; older than 10 minutes,
  the strip says how old, and after 2 hours it hides. Each limit is a meter:
  a bar filled to the percent used, with a tick that marks how much of the
  window has passed, so usage ahead of the tick runs ahead of time. The Mac
  sidebar stacks the three meters; the phone puts them side by side.
- **Hide dollar amounts.** A click on a window's usage tag on the Mac page,
  **Hide dollar amounts** in the palette, or the button in the phone's token
  use details hides the estimated cost and leaves the context percentage.
  Each browser keeps its own choice (`corral.cost` on the Mac page,
  `corral.m.cost` on the phone).

## 0.5.0 (November 23, 2026)

- **Scheduled Claude jobs.** A **Jobs** button on the Mac page and the phone
  (and **Scheduled Claude jobs** in the palette) lists the launchd jobs that
  run `claude -p`, on this Mac and on each Mac named in
  `~/.config/corral/job-hosts` (one ssh host per line): the schedule, how the
  last run ended, when its log changed, the log's last lines, and **Run now**
  (`launchctl kickstart`, after asking). New: `scripts/claude-jobs.js` (run
  on another Mac over ssh with the script on stdin, so nothing is installed
  there), `lib/jobs.js`, `GET /api/jobs`, `GET /api/jobs/log`, and
  `POST /api/jobs/run`.

- **ntfy as a second way to be told.** The phone's Alerts sheet can also send
  each notice to the ntfy app through the public ntfy.sh server, for a phone
  where Web Push does not arrive. The topic is a long random name made on the
  Mac, and a message holds only the window's name and why (no prompt text).
  New: `lib/ntfy.js`, `GET`/`POST /api/ntfy`, and `POST /api/ntfy/test`;
  the setting is kept in `ntfy.json` in Corral's data folder.

- **A queue of prompts for each window.** The **Queue** button on a Claude
  window (and **Queue a prompt** in the palette and on the phone) holds
  prompts to send later. When Claude finishes and nothing is typed in its
  prompt box, Corral types in the next one, one at a time. The queue lives
  on the server (`queue.json` in Corral's data folder), so it runs with no
  page open and survives a restart. New: `lib/queue.js` and
  `GET`/`POST /api/sessions/<id>/queue`; `GET /api/overview` gives each
  window's `queued` count.

- **Command palette, find, text size, and saved layouts on the Mac page.**
  **Cmd-K** opens a palette that finds a window, a space, a layout, or a
  page action by name. **Cmd-F** in a window searches its scrollback
  (`@xterm/addon-search`, served as `/vendor/addon-search.js`).
  **Cmd-=**, **Cmd--**, and **Cmd-0** in a window change its text size;
  the palette sets the size for every window. The Layout menu can save the
  current layout and the spaces in its zones under a name, and use it
  again later: a missing window opens, and the others are minimized.

- **Past conversations, resumed or saved.** **Past conversations…** in a
  space's menu lists every Claude Code conversation started in its folder,
  newest first, by the title Claude Code gave it. **Resume** opens it in a
  new window (`claude --resume`) when the space has none open, and
  **Markdown** or **HTML** saves it as a file. The phone's window menu has
  the same list with the save links. New: `lib/history.js`,
  `GET /api/history`, `GET /api/history/export`, and
  `POST /api/history/resume`.

- **Token use for each window.** A Claude window's title bar on the Mac page
  shows how full its context is and an estimated cost ("18% · $2.21"), with
  the token counts on hover. The phone's cards show the same tag, and a tap
  on it opens the details. The cost is an estimate at Anthropic's published
  API prices; a Claude plan does not bill each token. Read from the
  conversation's transcript by `lib/usage.js`, and sent as `claude.usage` in
  `GET /api/overview`.

- **Reload banner.** The Mac page, the pop-out, and the viewer say "Corral
  was updated" with a **Reload** button when the page files change, so an
  open page does not keep running old code. New: `GET /api/version` (a
  fingerprint of `public/`) and `public/fresh.js`.

- **Edit markdown files in Corral.** The viewer and a pop-out's markdown
  tabs have an **Edit** mode with **Save** (Cmd-S). A save is refused when
  the file changed on disk after editing started, with **Save anyway** and
  **Use the version on disk** offered, so it never silently replaces what
  Claude Code wrote. New route: `POST /api/save` (existing markdown files in
  the project only, 2 MB or less). The editor is `public/editor.js`.

- **Light mode.** A **Theme** button on the Mac page, the pop-out, and the
  markdown viewer picks Auto (follow macOS), Light, or Dark, for every Corral
  page in the browser, terminals included. The colors moved to
  `public/theme.css`, and `public/theme.js` applies the choice.
- **Lines wrap at the right place after a pop-out.** A window coming back
  from a pop-out kept the pop-out's size in tmux, so lines wrapped at the
  wrong column. A window coming back into view now always sends its size.

- **Pop a window out.** The new ⧉ button on a window's title bar opens the
  window in a browser window of its own: the space's files on the left, the
  terminal in the middle, and a tab on the right for each file you open
  (markdown drawn or raw, images, PDFs, and any other text file as text).
  The **Files** button hides the file panel, and the choice is kept for each
  space. The tabs and the split between terminal and tabs are kept too. The
  window waits in the bottom bar meanwhile. **Send back** in the pop-out
  closes it and returns the window to a zone, even after the Mac page was
  reloaded; closing the pop-out any other way returns it too. New routes: `/pop`, `GET /api/text`, and `GET /api/pdf`; the file
  tree and the open routes also take `window=`.
- **View a markdown file in Corral.** On the Mac page, the app list for a
  markdown file (`.md`, `.markdown`, `.qmd`, or `.Rmd`) now starts with
  **View in Corral**. It opens the file in a browser window of its own, with
  a **Rendered** and **Raw** switch: the file drawn as a page, or its text as
  written. The window reads the file again every 2 seconds, so it follows a
  file that is being written. Tick "Always open .md files this way" and a
  click on a markdown file opens the viewer. The renderer is the one the
  phone's Chat uses, now in `public/markdown.js`.
- **Images and links work in the viewer.** An image in the project shows by
  its path, and a web image shows over https. A link to another markdown file
  opens it in the same window, a `#heading` link jumps to the heading, and a
  link to any other project file opens it on the Mac. Images go out
  sandboxed, so an SVG cannot run script. The phone's Chat is unchanged.
- **HTML images work in the viewer.** An `<img>` tag shows like a markdown
  image, at its width and height, and `<a href>`, `<br>`, and a block
  centered with `align="center"` are drawn too, on the Mac and the phone.
- **More HTML works in the viewer.** Headings (`<h1>` to `<h6>`, centered
  when they say so), `<hr>`, and text tags such as `<b>`, `<i>`, `<code>`,
  `<kbd>`, `<sub>`, and `<sup>` are drawn, and comments are left out.
- **HTML tables, lists, and details work in the viewer.** A `<table>` (with
  `colspan`, `rowspan`, and `align`), `<ul>` and `<ol>` (nested too), and
  `<details>` with its `<summary>` are drawn, and markdown inside a list
  item or a details block works.
- **The viewer is on the phone page too.** A window's ⋯ menu has **Markdown
  files**, a list of the markdown files of its project. Tap one to read it,
  Rendered or Raw, with images; it follows the file as it changes, and a link
  to another markdown file opens it in place.

- **A drag copy in a shell says it copied.** On the Mac page, tmux clears the
  highlight when you let go of a drag, so nothing showed that the text was on
  the clipboard. A toast now shows the text (or its size, for a long line or
  several lines), or says the copy failed.

- **Close a space from the Mac page.** A space's ⋯ menu (or a right-click on
  it) has **Close space…**. It asks first, then ends any Corral window opened
  for the space, Claude Code included, and closes the space in herdr. The
  project moves to Inactive projects, where × forgets it. Before this, a space
  closed only from herdr itself, or by closing its only pane.

- **Tap a `! command` to copy it on an iPhone.** A long press gives a page no
  permission to write to the clipboard, so a hold copied only if a tap came a
  few seconds before it, and the page often answered "Could not copy". A tap
  now copies, in Chat and in Terminal. A hold still works, and if iOS refuses
  it, a sheet shows the command with a Copy button.
- **The pages report errors to a log on the Mac.** Uncaught errors, failed
  requests, and each clipboard copy's result go to
  `~/.local/share/corral/client-log.jsonl`, over the page's own connection.
- **Claude Code starts in a window when Corral was started from the Dock or
  at login.** Corral ran a window's program in a login shell, which reads
  `.zprofile` but not `.zshrc`, where `~/.local/bin` (Claude Code's install)
  and nvm join PATH. Started from a terminal, Corral passed its own full PATH
  on, so this went unseen. Started from the Dock or by launchd, with the bare
  system PATH, every window restored after a reboot read
  `zsh:1: command not found: claude`. The program now runs in an interactive
  login shell, the shell a terminal gives, so PATH comes from the startup
  files either way.
- **A question's window follows the Mac page's view at any size.** Corral
  took a Mac view smaller than 80 by 24 for a phone and held the window at
  100 by 50, which cut off the answers on the Mac. It now finds the Mac
  page's view by its tmux client, and checks the size on every poll, so a
  page that connects after the question opened gets the right size too. A
  question taller than the Mac view still loses rows; make the window bigger.
- **A list of the windows from before a restart.** When the Dock launcher
  starts Corral, it first writes
  `~/.local/share/corral/before-restart.html` from the backup and opens it
  after the Corral page: each window, its folder, and the
  `claude --resume` command for its conversation, with a Copy button.
- **The Dock launcher reopens your windows after a restart.** When a click
  on the Dock tile starts Corral, Corral now reopens the windows the restart
  took away, each resuming its Claude conversation, as the login item does.
  Before, the windows waited for the Restore button, so after the restarts of
  October 27 and October 31, 2026 no Claude conversation came back on its
  own. Set `CORRAL_AUTO_RESTORE=0` to keep the old behavior.
- **A Later section for spaces to look at another time.** On the Mac page,
  the space menu has a "Later" entry under "TO-DO", and spaces can be
  dragged onto the Later header. The section sits under Parked windows. A
  space is in TO-DO or Later, not both. As with TO-DO, a space whose window
  is cleared with /clear leaves Later and goes under Parked windows. On the
  phone page, a card's menu has "Add to Later", and those windows form the
  last group. The list is saved on the Mac with the categories.
- **A tap on a phone notice opens its window.** The notice that another
  window is waiting for you, or needs an answer, now says "Tap to open it",
  and a tap opens that window.
- **Questions stay readable in a small window.** In a window the size of a
  phone (39 columns), Claude Code's question dialog lost its answers on the
  phone page: its footer wrapped onto several lines, and a long question was
  cut off at the top of the screen. A short window showed only the answer
  under the cursor, and the answers came and went as the phone and the Mac
  took turns sizing the window, so a tap could be refused with "that is not
  one of the answers". Corral now reads a wrapped footer, holds the window
  at a fixed size while a question is open (no device can change that size
  until the question closes), and keeps a label that wrapped, such as
  "(Recommended)", out of the answer's description. The fixed size is the
  size of the biggest Mac or iPad view of the window (80 by 24 or more), so
  the Mac page shows the whole question, or 100 by 50 when only phones view
  it. (Holding every window at 100 by 50 hid the answers from a Mac view
  only 29 rows high.)
- **Corral can come back on its own after a restart or power loss.**
  `scripts/install-launcher.sh --login` adds a login item that starts Corral
  and herdr at login without opening the page. Started that way, or by
  Restart Corral on the watch page, Corral reopens the windows the restart
  took away, resuming their Claude conversations, and tells the phone
  "Corral is back" (`CORRAL_AUTO_RESTORE=1`). The README explains what
  FileVault and Tailscale need for it to work with no one at the Mac.
- **Another Mac can find out why the phone cannot reach Corral.**
  `scripts/corral-watch.js` runs on a Mac that stays on at home and serves a
  page saying whether the Corral Mac is asleep or away, has Tailscale off,
  logged out, or not running, or has Corral stopped. It offers Wake,
  Reconnect Tailscale (with the login link when one is needed), and Restart
  Corral. `scripts/install-watch.sh` sets it up. When a page load to the
  Corral Mac fails or gets no answer in 10 seconds, the phone shows a page
  saying so, linking to the watch page from `~/.config/corral/watch-url`.
  `CORRAL_NO_OPEN=1` makes `corral-launcher.sh` start the servers without
  opening the page.
- **Tapping a notification on an iPhone opens its window.** iOS could wake
  the phone page on the window it showed last and drop the message saying
  which one was tapped. The page now looks for the tap for a few seconds,
  and if it still has not taken it, the service worker reloads the page at
  that window's link. A window newer than the page's list opens too.
- **A window that finished `/wrap-up` turns blue on the Mac page.** Its
  border, title dot, bottom-bar chip, and sidebar dot are blue while Claude
  is idle and the last thing typed was `/wrap-up`. Typing anything else
  brings back the usual colors.
- **Symbols no longer turn into underscores after a restart.** A server
  started from the Dock tile had no locale, so tmux drew every non-ASCII
  character (Claude Code's bullets, spinners, and context bar) as `_`. The
  server now gives its children `LANG=en_US.UTF-8` when no locale is set,
  attaches tmux with `-u`, and the Dock launcher sets the same `LANG` for
  the herdr server.
- **A folder dropped on a Mac window pastes its path.** Drag a folder from
  Finder onto a window, and its path goes into Claude Code's prompt, escaped
  the way Terminal.app pastes it, as a dropped file's path already did.
  Before, a folder got the toast "Could not find" and nothing was pasted.
- **Quick replies are the same on every device.** The list that **Edit**
  saves is now kept on the Mac, in `~/.local/share/corral/quick-replies.json`,
  so a change on the iPhone shows on the iPad the next time its page loads
  or comes back to the front. The first device to open the page with a list
  of its own edits gives that list to the Mac.
- **Press and hold a `! command` to copy it.** In the phone's Chat view, a
  code span or code block in Claude's reply that starts with `! ` (Claude
  Code's prefix for a shell command) is outlined after half a second of
  holding, and lifting the finger copies the whole span or block. In the
  phone's Terminal view, holding a line with a `! ` command shows a toast
  that names it, and lifting the finger copies it. On the
  Mac page, holding the mouse still for half a second on a terminal line
  with a `! ` command copies it, from the `!` to the end of the line. A
  toast says what was copied.
- **A TO-DO section for spaces you still need to work on.** On the Mac
  page, the space menu (the dots, or a right-click) has a "TO-DO" entry, and
  spaces can be dragged onto the TO-DO header. The section sits above Open
  windows. When Claude's window in a TO-DO space is cleared with /clear, the
  space leaves TO-DO and goes under Parked windows. The phone page has the
  same: a card's menu has "Add to TO-DO", and those windows form the first
  group. The list is saved on the Mac with the categories, by project folder.
- **A notice when a space opens a plain shell.** On the Mac page, a
  click on a space that opens a shell instead of Claude Code says so, and
  names the "A space opens" setting behind it. The browser no longer brings
  back an old value for that setting when it reloads the page; the saved
  choice decides.
- **A link to your tailnet's page list.** When `~/.config/tailnet-hub/url`
  holds an `http://` or `https://` address, the Mac page's top bar and the
  phone page's header show an "All tailnet pages" link to it, in the same
  tab. Without the file, or with anything else in it, they show nothing.
- **Opening a space from a search clears the search.** On the Mac page,
  clicking a space you found with "Find a space" empties the box, so the
  sidebar shows the full list again, and the keyboard stays in the window
  that opens. The x and Esc still clear the search and keep you in the box.
- **Shortcuts in the Mac page's top bar.** A Shortcuts button lists the
  keys and clicks that work on the page: erasing what you typed, Claude
  Code's own keys, the mouse in a window, and the sidebar. A click
  outside it, or Esc, closes it.
- **Cmd-Backspace erases the line on the Mac.** In a window on the Mac
  page, Cmd-Backspace erases back to the start of the line (it sends
  Ctrl-U, as Positron and VS Code do) instead of one letter.
  Option-Backspace still erases one word at a time.
- **New project on the Mac.** A New project button in the top bar asks
  for a folder name, then makes the folder in the repos folder with a git
  repo and a herdr space (the phone's `POST /api/projects/create`), and
  opens a window there as "A space opens" says. A name that is taken or
  not allowed says why and keeps the box open to fix it.
- **Your last prompt at the top of each window.** On the Mac page, a line
  under each window's title bar shows the last prompt you typed there, and
  on the phone a line under the window's header does the same, in Chat and
  Terminal alike. It stays in place while the terminal scrolls; a click or
  tap lists every prompt you sent in that conversation, oldest first, with
  when you sent it (the most recent 500, from the last 64 MB of the
  transcript, through `GET /api/sessions/:id/prompts`). A skill or a command of your own (`/wrap-up`)
  counts, Claude Code's own commands (`/model`, `/clear`) do not, and a
  message sent while Claude was working counts. Its × hides it on that browser:
  Prompts in the Mac toolbar, or the phone's ··· menu, shows it again. The
  server reads it from the end of the window's transcript, then only from
  what was added since.
- **The phone answers Claude's questions.** When Claude Code asks with its
  question dialog (its session file says `input needed`), the card and the
  bar under the window show the question, a button per answer with its
  description, a box for an answer of your own, Next on a question that
  takes several answers, the review screen's Submit, and Cancel. Each answer
  names the question it was shown for, so it is refused once Claude asks
  something else. In Chat, the bar now shows what a permission prompt or
  question asks, since the terminal is covered, and the dialog's own lines
  are no longer shown as status lines.
- **The phone approves plans.** A plan from plan mode asks with a
  permission prompt that has no "Esc to cancel" line, so the phone showed
  no answers for it. Its answers now show, with Read the plan, which opens
  the whole plan from its file in `~/.claude/plans`. "Tell Claude what to
  change" closes the dialog and leaves Claude in plan mode, for the changes
  to go in as a message: Claude Code's own box for them once approved the
  plan instead in a test.
- **A tapped notification opens its own window.** The tap was passed to the
  open phone page by a single message, which an iPhone can drop while the
  page is asleep, so the page woke on the window it showed last. The tap is
  now also left in Cache Storage, and the page opens that window when it
  comes back (ignoring a tap older than two minutes).
- **Auto-compacted windows get their own section, just above Parked.** A
  window whose conversation Claude Code compacted on its own (a
  `compact_boundary` with trigger `auto` in its transcript), and that has
  finished with nothing typed since, is listed under Auto-compacted windows
  on the Mac and on the phone. A manual `/compact` does not count, and
  typing anything moves the window back.
- **Links in a window open after you confirm.** Clicking a link on the Mac
  or tapping one on the phone shows the address with Open in browser and
  Cancel, and Open uses that device's browser. This covers the links Claude
  Code marks (OSC 8, which tmux now passes on, so a long address wrapped
  onto two lines opens whole), plain http(s) text in any window, and the
  links in phone Chat, which used to open at once.
- **Scrolling works again on the Mac once Corral has run a while.** A Mac
  page gets a window's last 256 KB of output when it connects. tmux turns
  mouse reporting on only once, when its client attaches, so after enough
  output that was no longer in the replay: the page never turned mouse
  reporting on, and the wheel scrolled its own empty scrollback instead of
  reaching Claude Code. The server now keeps the terminal modes set by the
  output it trims and sends them ahead of the replay.

- **Any file dropped on a Mac window pastes its path.** The browser never
  sees a dropped file's path, only its name, size, and modified time, so the
  server finds the file from those: in Downloads, Desktop, Documents, or the
  home folder first, then through Spotlight, taking only a file whose size
  and time both match. Its path is pasted, escaped the way Terminal.app
  pastes a dropped file, and nothing is copied. An image that cannot be
  found (dragged from a screenshot's thumbnail, say) is still uploaded and
  its copy's path pasted; any other file that cannot be found is named in a
  message. Only the Mac's own page can ask where a file is.

- **Slash commands autocomplete on the phone.** Typing `/` at the start of
  the message box lists the window's skills and commands, narrowed as you
  type, with names that start with what you typed first. A tap fills in the
  name and a space, ready for arguments, without sending. The list comes from
  the Mac: skills and commands in the project's `.claude` folder (and the
  folders above it), the user's own in `~/.claude`, enabled plugins' (as
  `plugin:name`), and the built-in commands most useful from a phone. Skills
  turned off in `skillOverrides`, or marked `user-invocable: false`, are left
  out.

- **The phone says why it cannot open Corral.** A request that comes in
  through the tailnet address but is refused now gets a page saying what is
  wrong and what to do, instead of a bare `{"error":"bad host"}`: Tailscale on
  the Mac is logged out, turned off, or not running; Corral has not found its
  tailnet address yet; the address is out of date (with a link to the right
  one); or the request had no allowed Tailscale login. While the fix is on the
  Mac, the page reloads itself every 30 seconds, so it opens once Tailscale is
  back. API calls get the same explanation as their error, and the server log
  notes each change in Tailscale's state. Requests for any other host still
  get only "bad host".

- **`/clear` parks a window.** A window whose last typed command was `/clear`
  moves to a Parked windows section: below Open windows on the Mac, and last
  on the phone, after Shells, with its own chip and no count in the page
  title. It stays easy to find for coming back to, without mixing in with the
  windows still holding work. The server reads this from Claude Code's
  transcript, where a cleared conversation starts with the `/clear` command,
  and rereads a transcript only when its size or time changes. Typing in the
  window moves it back.

- **Windows that need you most recently come first.** On the phone, each
  group of the list (Waiting for you, Working, Shells) and the herdr spaces
  in the Start sheet are ordered by when the window's Claude last changed
  status, newest on top; on the Mac, the sidebar's Open windows section is.
  tmux's activity time was no use for this: an idle Claude still redraws its
  screen, so every Claude window looked active within the last minute. Plain
  shells, which have no Claude status, go by their last output. A window
  asking for permission no longer jumps ahead of newer "Your turn" windows.

- **A Dock icon that starts the server.** `scripts/install-launcher.sh`
  builds `~/Applications/Corral.app`, which starts the herdr server and the
  Corral server when they are not running, waits for Corral, and opens the
  page. It replaces the
  Chrome web app's icon in the Dock (same icon, same position), so a click
  after a Mac restart works instead of showing a page that cannot connect.

- **Trusting a folder takes one tap on the phone.** When Claude Code opens in
  a folder it has not seen, it asks whether to trust it, with "No, exit"
  selected. The phone terminal now shows a "Yes, I trust this folder" button
  above the keys. It presses ↓ only when ❯ is on No (↓ wraps, and number keys
  do nothing in this dialog), and Enter only once the screen shows ❯ on Yes.
  The phone reads the dialog from its own terminal, since Claude Code writes
  no session file until the folder is trusted.

- **A window can start with an opening prompt.** `POST /api/sessions` takes
  a `prompt` (one line, up to 4000 characters) and starts Claude Code with it
  on its command line. When the space already has a window, the prompt is
  typed into the Claude Code running there instead, unless that window has
  no Claude Code or Claude is waiting on a prompt or dialog of its own, which
  answers 409 and says why. This is for tools that hand Corral a task, such
  as mail-triager's "Open in Corral with Claude" Mail action; the page itself
  still starts windows with no prompt.

- **A window handed a task comes into view.** A window started with a
  prompt, or one whose Claude Code had a prompt typed into it, opens in a
  zone on the Mac's page and takes the keyboard, coming out of the bottom bar
  if it was there. Windows started elsewhere with no prompt still wait in the
  bottom bar. A note says which window got the task.

- **Start something can make a new project.** Type a name in its search box
  that is not a project yet, and a **New folder** row appears at the bottom.
  Tapping it makes the folder in `~/repos` (or `CORRAL_REPOS`), starts a git
  repo there, and gives it a herdr space, then starts the kind you picked
  (Claude Code, Last session, or Shell) in it. Spaces in the name become dashes; a
  name that is taken, or has other characters, is refused. If herdr cannot
  make the space, the folder is kept and the window starts there anyway.

- **Claude's replies in phone Chat are drawn as Markdown**: headings, bold
  and italic text, inline code and code blocks, lists (nested ones too),
  quotes, rules, links, and tables. A wide table or code block scrolls
  sideways inside its bubble. Your own prompts stay as you typed them. The
  reply is built as page elements, never as HTML, so nothing in it can add
  markup or run a script.

- The **focused window** on the Mac page now has a solid purple title bar
  (and a purple border) in place of the thin lavender line across its top,
  so the window your typing goes to is plain at a glance. The site's
  workspace and layout screenshots are retaken to match.

- **New repos get a space in one click.** A new **New in ~/repos** section
  in the sidebar lists git repos made in the last 14 days that herdr has
  never had a space for. **Add to herdr** makes the space, which then
  arrives in Uncategorized marked new; **×** hides a folder from the section
  for good. Set `CORRAL_REPOS` to watch a folder other than `~/repos`.

- **New herdr spaces show up by themselves.** The Mac page checks herdr every
  10 seconds while it is showing (and on ↻). A space made since the page
  loaded that lands in Uncategorized while you have groups is announced,
  with a note to drag it onto a group, and marked **new** until it is filed.
  A check that finds nothing added, closed, or renamed only updates the
  status dots, so open file trees are not reloaded.

- **Drop a screenshot on a window** on the Mac page to give it to Claude Code,
  as you would in Positron or Terminal.app. The browser never sees a dropped
  file's path, so the image is uploaded to Corral's data folder (where the
  phone's photos go) and that path is pasted into the window, which Claude
  Code attaches as `[Image #n]`. PNG, JPEG, HEIC, WebP, and GIF files are
  taken; other files are skipped with a note. A file dropped outside every
  window no longer replaces Corral with the file.

- The phone's **Chat** view shows Claude Code's status lines in full. Claude
  Code cuts each status line at the terminal's width, and the phone had sized
  the terminal to its own screen (about 50 columns), so long lines ended in
  `…`. While Chat is showing, the terminal is now kept at least 100 columns
  wide and the phone wraps the lines; **Terminal** still fits the phone.

## 0.4.0 (October 7, 2026)

### Chat or Terminal on the phone

- A window running Claude Code now opens on its **conversation**: your prompts
  and Claude's replies as chat bubbles, read from Claude Code's transcript
  without the tool calls in between, with a time over each of your prompts.
  It refreshes every 3 seconds, follows new messages while you are at the
  bottom, and stays put while you scroll back.
- Claude Code's **status lines** (whatever it draws under its input box, such
  as a status line command's output and the mode) sit under the conversation.
- **Terminal** switches to the full terminal and **Chat** switches back. The
  phone remembers the choice. The terminal stays connected under the
  conversation, so the keys, the message box, and the photo button work in
  both views. A plain shell opens in the terminal.
- The prompts include ones typed on the Mac, slash commands (shown as
  `/model opus`), photos, and messages sent while Claude was working.
- **Changes** and **Scrollback as text** moved into a ⋯ menu in the window's
  header, which leaves room for the window's name.

### Tests

- `npm test` runs 637 Node tests and 14 pytest tests and fails below 100%
  line, branch, and function coverage of `server.js`, `public/*.js`, and the
  scripts in `scripts/`, or when a file in scope is not loaded by any test.
  `npm run coverage:gaps` lists any gap with its source line.
- The server runs against a throwaway home folder with tmux, `ps`, herdr, and
  the macOS helpers replaced by fakes; the pages run in jsdom.
- The pages' scripts moved, unchanged, out of the HTML into `public/app.js`
  (the Mac) and `public/m.js` (the phone), and `server.js` starts nothing when
  a test loads it.

### Fixes

- On the phone, tapping a notification while Changes or the scrollback was
  open left that view on top of the window it opened.
- On the Mac, a window that took more than about 3 seconds to start could end
  up in the bottom bar while holding the keyboard. It now comes out of the
  bottom bar.
- `scripts/herdr-sort-spaces` runs only when executed, not when imported.

## 0.3.0 (October 7, 2026)

Remote control from the phone, for Claude Code in particular.

- **Allow and Deny.** A window stopped at a Claude Code permission prompt goes
  to the top of the phone list, marked Needs permission, with what Claude
  wants to run and a button for each answer. Each answer names the prompt it
  is for, so it never lands on a newer one.
- **Notifications.** Web Push from the Mac when a permission prompt opens or a
  turn ends, even with Corral closed, by default only while the Mac is idle.
  Each window can be muted. Android and desktop browsers show Allow and Deny
  on the notification. On an iPhone this needs Corral on the Home Screen.
- **Photos.** The camera button sends a picture to the Mac and pastes its path
  into Claude Code, which attaches it. Photos are deleted after 14 days.
- **Changes.** A read-only view of the project's uncommitted git changes, with
  **Ask Claude to commit these**.
- **Cards.** A working window shows how long it has worked and a Stop button.
  Each card shows Claude Code's permission mode, and a ⋯ menu has Last reply,
  Next mode, Mute, Rename, and Close. Press and hold a card for the last reply.
- **Quick replies** above the message box, and a swipe across a terminal to
  move to the next window.
- **Conversation in History.** The first version of the conversation view,
  inside History, with the scrollback under a Screen tab.
- **Keep the Mac awake** while any window is working or waiting on a prompt
  (idle sleep only; a closed lid still sleeps).
- **On the Mac.** Allow and Deny under a window's title bar, a red chip in the
  bottom bar, optional desktop notifications, and windows renamed or closed
  elsewhere follow along.
- **One window per space.** A second click on a space, on the Mac or the
  phone, brings its open window forward instead of starting another.

## 0.2.0 (October 7, 2026)

Corral on your phone and other devices, through Tailscale.

- **Tailscale access.** Requests through `tailscale serve` are accepted only
  for this Mac's tailnet address and an allowed Tailscale login; Corral still
  listens on 127.0.0.1 only.
- **The phone page** at `/m`: every window sorted by whose turn it is, with
  Claude Code's status; a terminal with the keys a phone lacks and a message
  box that works with dictation; a **Use suggestion** key; starting Claude
  Code in any project; Restore. It can be added to the Home Screen.
- **Phone list:** sticky group headers and a jump bar, and no second window
  for a space that is already open.
- **Each device gets its own tmux client** per window, so a window takes the
  size of whichever device typed last.
- **Windows started elsewhere** show up in the Mac's bottom bar without taking
  the keyboard.
- **Open with.** Clicking a file in a space's tree opens it in a Mac app,
  chosen from the apps macOS offers, asking until a default is set.
- The project site gained a sticky top bar with section links and a remote
  control section with phone screenshots.

## 0.1.0 (October 6, 2026)

The first version: a local browser workspace for herdr spaces.

- Real terminals (node-pty and xterm.js, kept alive in tmux) for every herdr
  space, with Claude Code a click away.
- Layouts with drag to swap, and a resizable bottom bar for minimized windows.
- Categories for the sidebar, with multi-select, right-click, drop on rows,
  and Undo.
- Read-only file trees, and a ledger of inactive projects with Reopen.
- Restore after a restart: Corral backs up the open windows with the Claude
  Code conversation in each, and reopens them, resuming each conversation.
- Copying from tmux to the clipboard, and Option-drag for a browser selection.
- Loopback only, with Host and Origin checks on every request.
- A project site for GitHub Pages, with icons and a link preview.
