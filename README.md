<p align="center">
  <img src="assets/og-image.png" alt="Corral: a pen for your herdr spaces" width="720">
</p>

# Corral

[![Tests](https://github.com/ismayc/corral/actions/workflows/test.yml/badge.svg)](https://github.com/ismayc/corral/actions/workflows/test.yml)

A pen for your [herdr](https://github.com/herdrdev/herdr) spaces. Corral is a
small local web app that runs beside herdr and gives every space a real
terminal in your browser: click a project and Claude Code (or a plain shell)
opens in its folder, arranged in the layout you pick.

It does not replace herdr. herdr keeps managing your spaces and agents; Corral
reads herdr's list of spaces and opens its own terminals for them.

Project site, with screenshots and use cases: <https://ismayc.github.io/corral/>

## What you get

- **Every herdr space in a sidebar**, with herdr's agent status (working,
  idle, blocked) as a colored dot, and a search box.
- **Click a space to start work there.** By default that starts Claude Code in
  the project folder; you can switch to "Claude Code, last session"
  (`claude --continue`) or a plain shell. The shell stays open after Claude
  exits. A space has one window: clicking a space that already has one
  brings that window forward (out of the bottom bar if it is there), and a
  double-click never makes a second one.
- **Start a new project.** **New project** in the top bar asks for a folder
  name, then makes that folder in `~/repos` with a git repo and a herdr
  space, and opens a window in it the way "A space opens" says, as the
  phone's Start sheet does.
- **Layouts for your windows**, in the spirit of
  [Sash](https://github.com/ismayc/sash): Auto (picks a tiling from how many
  windows are open and the shape of the screen), Halves, Thirds, Quarters,
  Main + 2, 2 over 1, 3 x 3, and more, plus a plain columns-by-rows grid. Drag a
  window's title bar onto another zone to move it there or swap.
- **Your last prompt at the top of each window**, in a line under the title
  bar that stays put while the terminal scrolls. Click it to list every
  prompt you sent in that conversation, with when you sent it.
  Its × hides it; **Prompts** in the toolbar shows it again. The phone has
  the same line under a window's header.
- **Token use for each window.** A Claude window's title bar shows how full
  its context is and an estimated cost, such as "18% · $2.21". Hover over it
  for the input, output, and cache token counts. The percentage is Claude
  Code's own (how far toward auto-compact, as `/context` and the status line
  show it) when Claude Code's status line has saved it to
  `~/.claude/state/context/<session id>.json` in the last two minutes;
  otherwise it is the share of the model's whole context window. The cost uses Anthropic's
  published API prices for the conversation's models, so it is an estimate:
  a Claude plan does not bill each token. The phone's cards show the same
  tag; tap it for the details. To hide the dollar amount, click the tag on
  the Mac page (or use **Hide dollar amounts** in the palette), or tap
  **Hide dollar amounts** in the phone's details. Each browser keeps its own
  choice.
- **A queue of prompts.** The **Queue** button in a Claude window's title
  bar holds prompts to send later, in order. When Claude finishes and has
  been idle for 5 seconds, and nothing is typed in its prompt box, Corral
  types in the next one; the one after waits until Claude has taken that one
  up. Claude Code's dim suggested prompt does not count as typed text. A
  queued prompt is one line. The queue is kept on the Mac, so it keeps
  going with no page open and after a restart. The phone has the same
  queue under a window's ⋯ menu, and its card shows how many are waiting.
- **Command palette.** **Cmd-K** opens a box that finds what you type: a
  window to go to, a space to open, a layout, a saved layout, or a page
  action (new shell, theme, text size, past conversations). The arrow keys
  and Return pick one; Esc closes it.
- **Find in a window.** **Cmd-F** in a window opens a find bar under its
  title. Return finds the next match, Shift-Return the one before, and Esc
  closes it. It searches what the page has received for the window, up to
  5,000 lines.
- **Text size.** **Cmd-=** and **Cmd--** in a window make its text larger or
  smaller (9 to 24), and **Cmd-0** puts it back. The palette changes the size
  for every window. Outside a window, those keys still zoom the browser.
- **Saved layouts.** At the foot of the Layout menu, **Save this layout as…**
  keeps the layout and the spaces in its zones under a name, in this
  browser. Click the name later to use it: a space without a window gets
  one, each window goes to its zone, and the other windows are minimized.
  Nothing is closed. The × deletes a saved layout, with Undo.
- **Minimize** a window to the bottom bar; it keeps running, and one click
  brings it back.
- **Terminals that survive.** Each shell lives in its own tmux session, so
  closing the tab, reloading, or restarting Corral leaves your work running.
  Every running terminal gets a window when the page loads, even in a new
  browser or after the browser's storage is cleared.
- **Restore after a restart.** Corral keeps a backup of the open windows,
  including the Claude Code conversation in each. If the windows are gone
  (after a Mac restart, say), a **Restore** button reopens them, each in its
  folder and resuming its conversation with `claude --resume`. The page never
  sends the IDs: the server reads them from its own backup, and resumes only a
  well-formed ID that Claude Code has on disk.
- **A resizable bottom bar.** Minimized windows wait in the bar at the
  bottom. Drag its top edge to make it bigger or smaller; double-click the
  edge to reset it.
- **Your windows on your phone**, through [Tailscale](https://tailscale.com)
  (setup and screenshots below, in
  [Remote control from your phone](#remote-control-from-your-phone-with-tailscale)).
  Open `/m` from any device signed in to your tailnet to see every window on
  the Mac, sorted by whose turn it is (Claude waiting for you, Claude working,
  plain shells), with each one's folder and when it last printed. Tap one
  running Claude Code and it opens on the **conversation**: your prompts and
  Claude's replies, with Claude Code's status lines under them. **Terminal**
  switches to the full terminal (and **Chat** back). Both views have the keys
  a phone lacks (Esc, Shift-Tab, Ctrl, arrows, and the numbers for Claude
  Code's menus), a **Use suggestion** key that sends Claude Code's suggested
  next prompt (Tab, then Enter), a message box that works with dictation, and
  a photo button that hands Claude a picture. The **⋯** menu has a Changes
  view of the project's uncommitted git diff, the project's markdown files,
  and the window's scrollback as text. When Claude Code asks for
  permission, its request and answers (Yes, don't ask again, Deny) appear on
  the window's card, and the phone can get a push notification for it, or
  when a turn ends, even with the page closed. Cards also offer Stop, the
  permission mode, and a menu to rename, mute, or close a window; quick
  replies and a swipe between windows save typing and tapping. Corral keeps
  the Mac awake while Claude works. You can also start
  Claude Code in any project (it also appears, minimized, in the bottom bar of
  the Mac's Corral page), or restore windows after a restart. Add it to
  your Home Screen and it opens like an app. Another computer on your tailnet
  gets the full desktop page.
- **Scheduled Claude jobs.** **Jobs** (top bar on the Mac page, **More** in
  the phone's header, or **Scheduled Claude jobs** in the palette) lists the launchd
  jobs whose program, or the script it names, runs `claude -p`. For each:
  its schedule, whether its last run worked, when its log last changed,
  **Log** (the last 80 lines of its output and error logs), and **Run now**,
  which asks first and then starts it as its schedule would. To include
  another Mac, put its ssh host name on a line of
  `~/.config/corral/job-hosts`; Corral sends the finder script over ssh, so
  that Mac needs only Node in `/opt/homebrew/bin` or `/usr/local/bin` and
  ssh keys that work without a prompt. When a job starts to fail, a
  notification (and ntfy) says so once, and again only after a run of it has
  worked. Corral looks every 10 minutes, and its first look after a start only
  records what fails already. Turn it off under Alerts.
- **The ntfy app, too.** If notifications do not reach your phone, turn on
  **Also send to the ntfy app** in the phone's Alerts sheet. Corral makes a
  long random topic on ntfy.sh; subscribe to it in the
  [ntfy app](https://ntfy.sh). Anyone who knows a topic's name can read it on
  the public server, so a message says only the window's name and why
  ("needs permission", "your turn"), never what Claude asked or wrote. **New
  topic** replaces the topic, and **Send a test** checks the path.

  With ntfy on, each notice still makes one notification on the phone: a
  Corral notification, which opens the Home Screen app when tapped.
  Permission prompts, questions, and the wrap-up close also go to ntfy
  quietly (with ntfy.sh's `X-Firebase: no`, so the iPhone gets no push),
  since an iPhone shows buttons only in the ntfy app: open the ntfy app
  (or pull its list down to refresh) to press them. When no device has
  notifications on, ntfy is the notification, for every notice. A tap on
  an ntfy message opens Corral in Safari, which hands the window to the
  Home Screen app when you switch to it. The buttons:

  - **Allow** and **Deny** on a permission prompt.
  - **Recommended** on a question when one answer is marked
    "(Recommended)". The answers' words never go to ntfy.
  - **Quick replies** on "your turn", when it goes to ntfy (no device has
    notifications on): up to 3 words, set under the ntfy switch (by
    default "go" and "/wrap-up"). Each types its words into the
    window, only while Claude is idle with nothing typed.

  Each button posts a random one-time code to Corral's tailnet address, so
  buttons need Corral served on the tailnet (`npm run tailscale`). Anyone
  who reads the topic sees the link, but no device outside your tailnet can
  reach it. A new notice for a window cancels the buttons of its older
  ones, a notice is answered once, and a code works for 24 hours. Corral
  checks the prompt again before it answers; when it refuses, an ntfy notice
  says why. A question now gets its own notice under Alerts ("Claude asks a
  question"), one for each question of a dialog.
- **Categories** you define, with collapsible groups. To move a space,
  right-click it (or use its ⋯ button) and pick a group, or drag it onto any
  group's header or rows. Cmd-click or Shift-click to select several spaces
  and move them together, or search and move every match at once. Each move
  can be undone from the notice that follows it. A new space that lands in
  Uncategorized gets a guessed group, and Corral asks before filing it: the
  group of its nearest parent folder, or else the group whose folder names
  share the most words with its name.
- **Past conversations.** **Past conversations…** in a space's menu lists
  every Claude Code conversation started in the project folder, newest
  first, under the title Claude Code gave it, with when it last changed.
  **Resume** opens one in a new window with `claude --resume` (close the
  space's open window first). **Markdown** and **HTML** save it as a file:
  your prompts and Claude's replies with their times, without the tool calls.
  On the phone, the same list is under a window's ⋯ menu, with the save links.
- **Search every conversation.** **Search** in the top bar (or **More** on
  the phone, or the palette) finds words in what you typed and what Claude
  wrote back, in every Claude Code conversation on this Mac, not only the open
  ones. Each result names its folder, how many messages match, and the newest
  matches. **Resume** opens it in its space's window, or in a new window in
  its folder when the folder is not a herdr space. Corral keeps the text in
  memory (about 11 MB for 20,000 messages); the first search after a start
  waits a few seconds while it reads the transcripts.
- **Usage totals.** **Totals** in the top bar (or **More** on the phone)
  adds up tokens and the estimated cost at API prices for today, the last 7
  days, and each of the last 14 days, across every conversation and subagent
  on this Mac (scheduled `claude -p` runs too), and lists the projects that
  cost most this week. A reply that a resumed conversation copied counts once.
  With dollar amounts hidden, it shows tokens. It also estimates energy,
  water, and carbon from the tokens of each type, with a range for cache
  reads, using factors from [Simon Couch](https://www.simonpcouch.com/blog/2026-01-20-cc-impact/),
  [Zeke Hausfather](https://www.theclimatebrink.com/p/the-real-energy-use-of-agentic-ai),
  and [Hadley Wickham](https://substack.hadley.nz/p/whats-the-environmental-impact-of).
- **Clean up windows.** **Clean up** in the top bar (or **More** on the
  phone, or the palette) lists the windows not used for at least 3 days
  (or 1, 7, or 14), longest unused first, with each Claude window's context
  in tokens. A Claude window counts as used when its conversation or its
  Claude Code status last changed; a shell, when it last printed. **Park
  (/clear)** types `/clear` into it, only while Claude is idle with nothing
  typed. **Close…** asks once more, then ends the window; its conversation
  stays on disk, where Search finds it.
- **Close until a date.** A space's menu on the Mac page, or a Claude
  window's ⋯ menu on the phone, has **Close until a date…**: pick a day and
  a time (08:00 unless changed). Corral closes the space (or the window,
  when it has no space) now. At that time it makes the space again, resumes
  the same conversation in it with `claude --resume`, and sends a notice
  that quotes the first paragraph of Claude's last reply. Corral checks
  once a minute, and soon after it starts, so a time that passed while it
  was down opens then. **Spaces closed until a date** (palette, or **More**
  on the phone) lists them with **Open now** and **Forget** (it stays
  closed). They are kept in `until.json` in Corral's data folder; one that
  fails to open 5 times shows its error and waits for **Open now**. On the
  Mac page, such a space also stays under **Inactive projects**, where it
  shows when it comes back and **Open now**, with no × to forget it. These
  rows come first in the list, soonest back at the top.
- **Paused work.** A space whose project has a note from `/pause` (in
  `~/.claude/pause-state/`) shows ⏸ beside its name; hover for when it was
  saved and its task. A click opens a menu: **Resume with /restart** opens
  Claude Code in the space and runs `/restart`, which reads the note (with a
  window already open, **Go to its window** instead, then `/clear` and
  `/restart` there), and **Read the whole note** shows it. `/restart` deletes
  a note it has finished with, and the ⏸ goes with it.
- **Close a space** from a space's ⋯ menu: **Close space…** asks first, then
  ends any Corral window opened for the space and closes the space in herdr,
  with everything running in it. The folder stays, under "Inactive projects".
- **Projected end time.** Claude gives a clock end time for long jobs
  ("should end at about 7:18 PM", "ends near 10:35", "New end time: about
  15:35"). A phone card shows the newest one as "Ends ~7:18 PM · in 16m",
  and after that time "Due 7:18 PM · 12m late" in the warning color, for up
  to 2 hours. A time with no am or pm takes whichever reading comes first
  after the message. Only the conversation's last 60 replies, from the last
  12 hours, count.
- **Next window that needs you.** On the phone, answering a prompt or
  question in an open window takes you to the next window that waits on
  one, once the answered window goes on (a dialog of several questions
  stays until its last). On the Mac page, **Cmd-J** goes to the next window
  that needs you: a prompt or question first, the one waiting longest, else
  a finished turn (not parked, auto-compacted, or wrapped up), round and
  round.
- **Continue after a plan limit resets.** When a usage limit stops a
  window, Claude Code ends the turn with a message such as "your 5-hour
  limit resets 2pm (America/Phoenix)". Corral types "continue" there 3
  minutes after that time, once, if Claude is idle and nothing is typed in
  the window. The 3 minutes let Claude Code's own resume go first where it
  has one (version 2.1.358 carries one behind an experiment, not seen on
  this Mac); if it resumed, the transcript no longer ends on the limit and
  Corral types nothing. Turn it off under Alerts ("Continue after a plan
  limit resets").
- **Close a wrapped-up space in one click, or by itself.** When `/wrap-up`
  was the last prompt in a window, Claude has finished, and git shows no
  commit left to push (or the folder is outside git), the space moves under
  "Wrapped up", below Open windows, with a blue **Close** button on its row.
  The button asks the same question as **Close space…**, and says how many
  files `/wrap-up` left uncommitted. On the phone, such a window has its own
  "Wrapped up" group after Working, and its card has the same **Close**
  button. Anything typed after `/wrap-up` moves the window back.

  Corral also closes such a space by itself, the moment the window becomes
  wrapped up, so you do not have to. Before it closes the space, Corral
  checks again that nothing was typed after `/wrap-up`, that Claude is not
  working, that git shows nothing left to push, and that the space is still
  open. Then one notice says "repo closed", or "repo not closed" with the
  reason. It comes as a notification (with a quiet copy in the ntfy app
  when ntfy is on, or through ntfy when no device has notifications on),
  and it replaces the "your turn" notice for that turn (which
  still comes if git shows work left to push 30 seconds later). A `/wrap-up`
  finished before Corral started is left open. Turn the automatic close off
  under Alerts ("Close a space after /wrap-up"); a muted window is still
  closed but gets no notice, and "Only when I am away from the Mac" applies
  to the notice as to the others.
- **A file tree for each space**, limited to that project's folder. Click a
  file to open it in a Mac app. Until you set a default for that type of file,
  Corral asks which app, from the list macOS itself offers (the same as
  Finder's Open With), with the macOS default marked. Tick "Always open .md
  files this way" to skip the question next time; right-click a file to pick
  another app or forget the default. Files of a type macOS does not know get
  the apps that open plain text.
- **A markdown viewer.** For a markdown file (`.md`, `.markdown`, `.qmd`, or
  `.Rmd`), the app list starts with **View in Corral**, which opens the file
  in a small browser window of its own. **Rendered** draws it as a page
  (headings, lists, tables, code, and links, with any YAML front matter shown
  above); **Raw** shows the text as written. Corral remembers which one you
  used last. The window reads the file again every 2 seconds, so a file that
  Claude Code is writing stays current. Tick "Always open .md files this way"
  to make a click open the viewer. Images show: one in the project by its
  path (relative to the file, or to the project folder when it starts with
  `/`), one on the web only over https. A link to another markdown file of
  the project opens it in the same window, a `#heading` link jumps to that
  heading, and a link to any other project file opens it on the Mac, in the
  app saved for its type or the macOS default. The HTML that a README often
  holds also works: `<img>` (with its width and height), `<a href>`, `<br>`,
  `<hr>`, headings (`<h1>` to `<h6>`), text tags (`<b>`, `<strong>`, `<i>`,
  `<em>`, `<code>`, `<kbd>`, `<sub>`, `<sup>`, `<del>`, `<s>`, `<u>`,
  `<mark>`, and `<small>`), tables (with `colspan`, `rowspan`, and `align`),
  lists (`<ul>`, `<ol>`, nested ones too), `<details>` with its `<summary>`
  (markdown inside it works), and a block or heading centered with
  `align="center"`. Comments are left out. Any other HTML tag is shown as
  text.
- **Pop a window out.** The ⧉ button on a window's title bar opens it in a
  browser window of its own, with the space's files on the left, the
  terminal in the middle, and a tab on the right for each file you click.
  Markdown is drawn (with the **Rendered** and **Raw** switch), images and
  PDFs show as they are, and any other text file (code, data, logs, an HTML
  page's source) shows as text. Markdown and text tabs read their file again
  every 2 seconds. A link in a markdown tab to another project file opens
  that file in a tab. A file Corral cannot show offers **Open on the Mac**,
  and right-clicking a file offers a tab, the Mac, or Finder. **Hide files**
  at the left of the top bar (or « in the panel's heading) hides the file
  panel, **Show files** brings it back, and Corral keeps that choice for each
  space. **Move below**, above an open file, puts the tabs under the terminal
  instead, and **Move right** puts them back; every pop-out keeps the choice.
  Drag the bar between the terminal and the tabs to resize them. The
  open tabs come back when the pop-out opens again. While popped out, the
  window waits in the Mac page's bottom bar. **Send back** in the pop-out's
  top bar closes the pop-out and returns the window to a zone, even if the
  Mac page was reloaded meanwhile. Closing the pop-out any other way returns
  it too, unless the Mac page was reloaded; then click its chip in the bottom
  bar.
- **Edit a markdown file.** In the viewer and in a pop-out's markdown tab,
  **Edit** (next to Rendered and Raw) shows the file's text to change.
  **Save** or Cmd-S writes it. If the file changed on disk after you started
  (Claude Code wrote to it, say), Corral keeps your edits, does not save over
  the newer version, and offers **Save anyway** or **Use the version on
  disk**. With no unsaved edits, the text follows the file as it changes.
  Unsaved edits mark the tab with •, and closing that tab takes a second
  click. Corral edits only markdown files that already exist in the project.
- **A banner when Corral is updated.** An open page keeps running the
  scripts it loaded. When Corral's page files change (a pull or an edit),
  the Mac page, a pop-out, and the viewer show "Corral was updated" with a
  **Reload** button, within a minute or as soon as the page is back in view.
  The × hides the banner until the next update. A change to `server.js`
  needs a server restart instead; the banner does not cover that.
- **Light or dark.** The **Theme** button on the Mac page, the pop-out, and
  the markdown viewer moves between **Auto** (follow the macOS appearance),
  **Light**, and **Dark**. The choice is kept in the browser and reaches every
  Corral page open in it at once, terminals included. In light mode a
  terminal's 16 named colors are darker, so yellow and white text stays
  readable. Claude Code chooses its own colors: run `/theme` in it and pick a
  light theme to match. The phone page stays dark.
- **Inactive projects.** Corral remembers every project folder it has seen. If
  a herdr space disappears (closed from its menu, or by closing its only
  pane), the project shows under "Inactive projects" with a Reopen button and
  a × that forgets it. The list sits in the sidebar under "Auto-compacted
  windows", above "Parked windows" and the categories. A search shows the
  matching projects even when the list is folded.

## Requirements

- macOS. That is where Corral is built and tested; Linux may work but is
  untested.
- [Node.js](https://nodejs.org/) 24 or later (the terminal library,
  node-pty, needs it).
- [herdr](https://github.com/herdrdev/herdr) on your `PATH` or at
  `~/.local/bin/herdr` (tested with herdr 0.9.3).
- [tmux](https://github.com/tmux/tmux) (recommended; `brew install tmux`).
  Without it, Corral still works, but shells end when the server stops.
- [Claude Code](https://github.com/anthropics/claude-code) if you want a
  click to start it.

## Run it

```sh
git clone https://github.com/ismayc/corral.git
cd corral
npm install      # also makes node-pty's helper executable
npm start        # then open http://127.0.0.1:8777
```

Settings, all optional, by environment variable:

| Variable | Default | What it does |
|---|---|---|
| `CORRAL_PORT` | `8777` | Port to listen on (always on 127.0.0.1) |
| `CORRAL_TMUX_SOCKET` | `corral` | Name of Corral's private tmux server |
| `HERDR_BIN` | `~/.local/bin/herdr`, else `herdr` on your `PATH` | Path to the herdr command |
| `CORRAL_SORT_BIN` | `scripts/herdr-sort-spaces` | Script that re-sorts herdr spaces after a Reopen |
| `CORRAL_TAILSCALE` | on | Set to `0` to refuse every request through Tailscale |
| `CORRAL_TAILSCALE_PORT` | `8443` | The HTTPS port `tailscale serve` uses for Corral |
| `CORRAL_TAILSCALE_USERS` | the login that owns this Mac in Tailscale | Comma-separated Tailscale logins allowed in |
| `CORRAL_AUTO_RESTORE` | off | Set to `1` to reopen the windows a restart took away when the server starts (the Dock launcher and the login item set it; set `0` to turn it off there) |
| `CORRAL_WATCH_FILE` | `~/.config/corral/watch-url` | File naming the Corral watch page the phone offers when this Mac does not answer |

To use Corral from your phone or another computer, see the next section.

### Start it from the Dock (macOS)

Unless you add the login item (below), after a restart the server is gone
and the page cannot connect. `scripts/install-launcher.sh` builds `~/Applications/Corral.app`,
a Dock launcher that starts the herdr server (`herdr server`, headless) and the
Corral server when they are not running, waits for Corral, and then opens the page (the Chrome web app for `http://127.0.0.1:8777`
if you have one, otherwise the URL in your browser). When it starts Corral,
Corral reopens the windows a restart took away, each resuming its Claude
conversation, without waiting for the Restore button. It takes the Chrome app's
icon and its place in the Dock; `--no-dock` builds the app without touching
the Dock. The app only calls `scripts/corral-launcher.sh`, so re-run the
installer after moving the repo, and start the launcher's log from
`~/.local/share/corral/server.log` if the page still does not open.

### Come back after a restart or power loss

```sh
scripts/install-launcher.sh --login             # with the Dock tile
scripts/install-launcher.sh --login --no-dock   # login item only
```

`--login` also installs a LaunchAgent that runs the launcher at login
without opening the page, so Corral and herdr are back as soon as you are
logged in. Started that way (or by **Restart Corral** on the watch page,
below), Corral reopens the windows a restart took away without waiting for
the Restore button, resuming each Claude conversation, and sends the phone
"Corral is back". Its log is `~/.local/share/corral/login.log`. Anything
Claude was in the middle of when the power went is lost; the conversation
resumes from its last saved message. Remove it with
`launchctl bootout gui/$(id -u)/com.github.ismayc.corral` and delete
`~/Library/LaunchAgents/com.github.ismayc.corral.plist`.

For this to happen with no one at the Mac:

- **FileVault** (on by default) makes a Mac that lost power wait at its
  startup password screen, off the network, until someone types the
  password. Nothing, including Tailscale and the watch page's Wake button,
  can get past that screen remotely. With FileVault off, turn on automatic
  login in **System Settings > Users & Groups**; whether that trade is worth
  it is your call.
- **Tailscale** must start at login: turn on **Launch at login** in its
  settings.
- **A MacBook** cannot restart after power loss until it has power again,
  and may need its lid opened or power button pressed to start.

### Find and close unused spaces

`/spaces` (on the Mac, or on the phone at the tailnet address) lists every
open herdr space by the last prompt typed in its folder: never used, over 90
days, 31 to 90 days, kept, and used in the last 30 days. A strip at the top
shows every space as a dot by days since its last prompt. Each row has:

- **Close**, which needs a second click, ends the herdr space and any Corral
  windows in it, and lists it under "Closed from this page" with Reopen. The
  folder stays.
- **Keep 90 days** or **Keep**, which moves it to Kept until the mark runs
  out or you stop keeping it.

Click a space's name for a menu of what its Claude conversations produced:
the claude.ai Artifacts and Tailnet pages named in your prompts or Claude's
replies (an Artifact by the title Claude published it under), and the files
Claude wrote for review (HTML, PDF, Word, PowerPoint, Excel, images) that
still exist in the folder, each with Open on Mac. Claude Code deletes
transcripts after 30 days, so the page keeps what it finds and adds to it.
The same list shows in a window itself: click the name in a window's title
bar (on the Mac page or in a pop-out), or pick **Artifacts, pages, and
files…** in a space's ⋯ menu. On a phone card, **Pages, Artifacts, and
files** in its ⋯ menu opens this page at that space with the menu open, and
**More** also links here.

Tick several, or use Select all, to close a group in one go. An "Over time"
table keeps one row of counts a day, taken each hour while Corral runs.

"Used" comes from Claude Code's prompt history (`~/.claude/history.jsonl`,
from April 21, 2026), not from the transcripts, which Claude Code deletes
after 30 days. A prompt in a folder that is its own space counts only for
that space. The page keeps its marks, counts, closed list, and links in
`~/.local/share/corral/space-use.json`.

### Hear when Corral stops

```sh
scripts/install-health.sh
```

This installs a LaunchAgent that runs `scripts/corral-health.js` every 5
minutes. Each run asks Corral's `/api/health`. When Corral answered at some
point since the Mac started and then fails two checks in a row (about 10
minutes), one notice goes out: a macOS notification, a push to each phone
that turned on notifications, and ntfy when it is on. One more says when
Corral answers again. It runs on the Mac itself, not on another machine,
because launchd does not run it while the Mac sleeps: a closed lid is never
reported as an outage. A Mac that just started, with Corral not opened yet,
is not one either.

Each run also counts the pseudo-terminals (ptys) in use on the whole Mac.
macOS has a fixed number of them (`kern.tty.ptmx_max`, 511), and when they
run out, no new window, Corral's or Terminal's, can start a shell ("fork
failed: Device not configured"). The same notices go out once when use
reaches 75% and once at 90%, and name the programs that hold the most. It
warns again only after use drops below 65%. Each herdr space holds one pty
for as long as it is open, so many open spaces also count toward the limit.

It keeps its state in `~/.local/share/corral/health.json`
and logs each notice to `~/.local/share/corral/health.log`. Remove it with
`launchctl bootout gui/$(id -u)/com.github.ismayc.corral-health` and delete
`~/Library/LaunchAgents/com.github.ismayc.corral-health.plist`.

## Remote control from your phone, with Tailscale

<p align="center">
  <img src="docs/img/phone-list.jpg" width="200" alt="Corral's phone page listing four windows: notes and dashboard under Waiting for you, api-server under Working, and a blog shell, each with its folder.">
  <img src="docs/img/phone-conversation.jpg" width="200" alt="The notes window on a phone, in Conversation: your prompts as purple bubbles on the right with their times, Claude's replies on the left, the status line under them, then a row of keys starting with Use suggestion, Type, Esc, and Shift-Tab, quick replies, a camera button, a message box, and a Send button. The header has a Terminal button and a menu button.">
  <img src="docs/img/phone-start.jpg" width="200" alt="The Start in a project sheet: a choice of Claude Code, Last session, or Shell, a search box, and the list of herdr spaces with their status dots.">
  <img src="docs/img/phone-permission.jpg" width="200" alt="The phone list with data-lab at the top, marked Needs permission in red. Its card shows the command Claude wants to run, then buttons for Yes, Yes and don't ask again, and Deny.">
  <img src="docs/img/phone-changes.jpg" width="200" alt="The Changes view for the dashboard project: the changed files, api.js and a new empty.test.js, then the diff with removed lines in red and added lines in green.">
</p>
<p align="center"><sub>The phone page with made-up projects: the list of windows, a Claude Code window in Conversation, starting something new, a permission prompt, and Changes.</sub></p>

Corral works as a remote control for every terminal on your Mac. From your
phone (or a tablet, or another computer), you can see which Claude Code
sessions are waiting for you, answer them, start new ones, and read back
what happened, all over [Tailscale](https://tailscale.com), the private
network between your own devices.

### What you can do from the phone

- **See whose turn it is.** Every window on the Mac is listed, Claude Code
  sessions waiting for you first, then the ones still working, then plain
  shells, each with its folder and when it last printed. A bar under the
  title counts each group (Your turn, Working, Shells) and jumps to it, and
  each group's header stays at the top while you scroll through it. When a
  session finishes while the page is open, a notice says so. Tap a group's
  header to fold it to one line with its count; a folded group says how many
  of its windows wait on you, and the phone remembers which groups are
  folded.
- **Pick the model and effort.** Under the message box, a Claude window shows
  its model and effort ("Opus 5.5 · high"). Tap it to pick another model or
  effort for that window only: Corral sends `/model` or `/effort`, then puts
  back the defaults for new sessions, which Claude Code would otherwise
  change too. The effort comes from a small file the status line script
  writes for each session, so a window with no such file shows no picker.
- **Stop, switch modes, and more from the card.** A working session's card
  shows how long it has been working and a **Stop** button (Esc, without
  opening the window). Each Claude card shows its permission mode (Accept
  edits, Plan mode, Auto mode, and so on). The **⋯** button opens the window's
  menu: Last reply, Next mode (Shift-Tab), mute its notifications, Rename,
  and Close (after asking).
- **Fork a conversation.** **Fork this conversation** in a Claude window's
  ⋯ menu opens a copy of it in a new window in the same folder, while the
  original keeps going. Tap one of your messages in Chat to fork from just
  before it instead; that message goes in the new window's box to change
  and send. Both windows work on the same files. Claude must be waiting
  for you, not working.
- **Read the last reply.** Tap a card's summary, or use Last reply in its
  menu, to read what Claude last said, taken from Claude Code's own
  transcript, without opening the window.
- **Hide a card's details.** Press and hold a Claude card to hide its "Last
  sent" line and its summary; hold it again to show them. The phone keeps
  the choice for each window.
- **Copy a `! command`.** In Chat, tap a code span or code block that starts
  with `! ` to copy all of it. In Terminal, tap a line with a `! ` command.
  iOS can refuse a copy made by pressing and holding, so if you hold one, a
  sheet may ask you to tap Copy. On the Mac page, hold the mouse still for half a
  second on a terminal line with a `! ` command to copy the command.
- **Allow or deny from the list.** A session stopped at a permission prompt
  goes to the top with a red **Needs permission** label. Its card shows what
  Claude wants to run and a button for each answer Claude Code offers (Yes,
  Yes and don't ask again, and so on) plus **Deny**. A plan from plan mode can
  be read whole and approved into auto mode or manual approval of edits. The
  same buttons appear under the terminal when you open that window, and on
  the Mac's desktop page. Corral's hook in each window hands the prompt to
  Corral as data, as Claude Code sends it, and an answer names the prompt it
  was given for: if another prompt has opened since, Corral refuses it rather
  than answer the wrong one.
- **Get notified.** Tap **Alerts** to have the Mac send a push notification
  when a permission prompt opens or Claude finishes its turn, even when Corral
  is closed. By default nothing is sent while you are using the Mac. Tapping
  a notification opens that window. To silence one busy window, mute it from
  its ⋯ menu. On an iPhone, this needs Corral on the Home Screen (step 5
  below) and iOS 16.4 or later. On Android and desktop browsers, a permission
  notification also has **Allow** and **Deny** buttons; an iPhone does not
  show them.
- **Early warnings.** The same notifications (and ntfy) also say when a
  conversation's context nears auto-compact, and when the 5-hour, weekly, or
  weekly Fable limit reaches 90%, then again at 93%, 96%, 98%, and 99%
  (at most once a step in each reset window). The context line is 80% of the lowest
  point where the last 4 auto-compacts on this Mac started, read from the
  transcripts every 5 minutes (160k tokens until 4 are seen). Claude Code
  moves that point: 110 auto-compacts up to November 28, 2026 all started at
  200k or more, and after Claude Code 2.1.334 they started at 319k to 369k.
  A 1M-token model shows either as only 20% to 40% full, so the warning
  counts tokens, not the percent. Each warning comes once per conversation (again
  after a compact) or once per limit window. Turn either off under Alerts.
- **Keep the Mac awake.** While any window is working or waiting on a prompt,
  Corral stops the Mac from going to sleep on its own (`caffeinate -i`), so
  the phone can still reach it. Closing the lid still sleeps. Turn it off
  under Alerts.
- **Chat or Terminal.** A window running Claude Code opens on its
  conversation: your prompts and Claude's replies as chat bubbles, with
  Claude Code's status lines (such as your status line command's output and
  the mode) under them. **Terminal** in the window's header switches to the
  full terminal, and **Chat** switches back; the phone remembers which you
  used last. The keys, the message box, and the photo button work in both.
  A plain shell opens in the terminal.
- **Your last prompt, pinned.** A line under the window's header shows the
  last prompt you typed there, in Chat and Terminal alike, and stays put
  while the window scrolls; tap it to list every prompt you sent in that
  conversation, with when you sent it. A skill or a command
  of your own (`/wrap-up`) counts, Claude Code's own commands (`/model`,
  `/clear`) do not. Its × hides it on that phone, and **Show my last
  prompt** in the ⋯ menu brings it back.
- **Keys a phone lacks.** In either view, a row of keys covers
  what a phone keyboard lacks: **Use suggestion** (sends Claude Code's dimmed
  suggested prompt in one tap), Esc, Shift-Tab (Claude Code's modes), Tab,
  Ctrl, ^C, the arrows, Enter, 1, 2, and 3 for Claude Code's menus, and text
  size. Swipe left or right across the terminal to go to the next or
  previous window in the list.
- **Quick replies.** A row of chips above the message box (Continue, Run the
  tests, Commit and push, `/clear`, and others) puts that text in the box;
  tap Send to send it. **Edit** changes the list, which is kept on the Mac,
  so every phone and iPad shows the same chips.
- **Type or dictate.** The message box at the bottom works with the
  keyboard's microphone. A message with several lines goes in as one.
- **Complete commands and files.** A `/` at the start of the box lists the
  window's skills and commands. An `@` at the start of a word lists the files
  and folders in the folder Claude runs in (what git tracks plus untracked
  files it does not ignore), best matches first. A tap on a file puts in its
  path; a tap on a folder lists what is in it.
- **Send a photo.** The camera button next to the message box opens the
  phone's photo picker. The photo goes to the Mac (scaled to 2048 pixels on its long side), and
  its path is pasted into Claude Code, which shows it as `[Image #1]`. Type
  your question after it and send.
- **Check the changes.** **Changes** shows what is not yet committed in the
  window's project: each changed file with the lines it adds and deletes
  (`+40 −2`), then the diff in color, with new files included. The window
  shows the total as a chip under the message box, beside the model, and a
  tap on it opens Changes. It is read-only; **Ask Claude to commit these** sends "Commit
  these changes." to that window.
- **Start something new.** Pick Claude Code, its last session, or a shell, then
  a herdr space or another project. The new window also shows up, minimized,
  in the bottom bar of Corral on the Mac, so it is there when you sit down. A
  space that already has a window is marked **Open**, and tapping it says so
  instead of starting a second one.
- **Read back.** The terminal itself does not scroll back on a phone, so the
  conversation is where you read. It lists every prompt you typed (including
  ones sent from the Mac, slash commands, and messages sent while Claude was
  working) and every reply, read from Claude Code's transcript every few
  seconds without the tool calls in between, newest at the bottom; scroll up
  for older ones, and it stays where you are while new messages arrive. The
  status lines under it are the ones Claude Code draws under its input box,
  such as a status line command's output and the mode. The phone remembers
  whether you last used Chat or Terminal. **Scrollback as text**, in the ⋯
  menu, shows the window's scrollback to select or copy in one tap.
- **Markdown files**, in the ⋯ menu, lists the markdown files of the window's
  project (up to 500, with a filter box for a long list). Tap one to read it,
  **Rendered** or **Raw**, with its images. It is read again every 2 seconds,
  so it follows a file that Claude Code is writing. A link to another
  markdown file of the project opens it in place, a web link asks first, and
  a link to any other file does not open on the phone.
- **Restore** the windows from before a Mac restart.

On the Mac's desktop page, a window with a permission prompt gets the same
answer buttons under its title bar (and its chip in the bottom bar turns
red). **Alerts** in the top bar turns on desktop notifications for when a
window needs you while the page is in the background or the window is
minimized. A window renamed or closed from the phone changes there too.

How it compares with Claude Code's Remote Control (`/rc`): Remote Control
needs no setup beyond signing in, and reaches the Claude Code sessions you
turned it on for, through Anthropic's servers. Corral needs Tailscale on both
devices, and then shows every window on the Mac without turning anything on
(Claude Code and plain shells alike), lets you start new ones in any project,
and reaches your Mac over your tailnet, encrypted end to end.

### Set it up

1. **Install Tailscale** on the Mac and on your phone from
   <https://tailscale.com/download>, and sign in to the same account on both.
2. **Turn on HTTPS for your tailnet.** In the Tailscale admin console, open
   the **DNS** page, make sure **MagicDNS** is on, and under **HTTPS
   Certificates** choose **Enable HTTPS**. Tailscale's certificates are
   recorded in a public log that includes the machine's name, so rename the
   Mac in Tailscale first if its name says anything private.
3. **Have Tailscale forward to Corral.** With Corral running, run this once
   on the Mac:

   ```sh
   npm run tailscale   # tailscale serve --bg --https=8443 http://127.0.0.1:8777
   ```

   If HTTPS is not on yet, the command prints a link to turn it on. The
   setting survives restarts. Port 8443 leaves 443 free for anything else you
   serve.
4. **Open it on the phone.** On the Mac, Corral's **On your phone** button
   copies the address, which looks like
   `https://<this Mac>.<your tailnet>.ts.net:8443/m`. Send it to your phone and
   open it. (Corral's log also prints it, on the line that starts with
   `tailnet access:`.)
5. **Keep it on your Home Screen.** In Safari, use the Share button and
   choose **Add to Home Screen**. Corral then opens full screen, like an app.
6. **Turn on notifications (optional).** Open Corral from its Home Screen
   icon, tap **Alerts**, then **Turn on notifications**, and allow them when
   the phone asks. **Send a test** checks the whole path.

Another computer on your tailnet can open the same address without the `/m`
to get the full desktop page. A phone that opens `/` is sent to `/m`, and
`/?desktop` keeps the desktop page.

### Who can get in

Only you. Corral itself still listens on `127.0.0.1` only; Tailscale delivers
requests from your devices to that address. A request through Tailscale must
name this Mac's tailnet address and carry an allowed Tailscale login, which
Tailscale adds to each request and which a device cannot fake. By default the
only allowed login is the one that owns the Mac in Tailscale; set
`CORRAL_TAILSCALE_USERS` to change that. A public Tailscale Funnel request
carries no login, so it gets nothing.

### An iPhone widget

A Claude widget on the iPhone can fetch only port 443, so two paths under
the bare tailnet name carry it, and nothing else does:

```sh
tailscale serve --bg --https=443 --set-path /corral-overview http://127.0.0.1:8777/api/overview
tailscale serve --bg --https=443 --set-path /corral-act http://127.0.0.1:8777/api/act
```

The first is the window list (a GET). With `?acts=1` each window also gets
the one-time codes of its buttons: Allow and Deny on a permission prompt,
Recommended on a question that marks one answer "(Recommended)", and your
ntfy quick replies (default `go` and `/wrap-up`) on a finished turn. The
second takes a POST of one of those codes. A code stays the same while its
window's state does, works once (with its siblings), and lasts at most a
day; a refused press says why in the reply. Both need an allowed login, as
above.

### Turn it off

```sh
tailscale serve --https=8443 off
```

Or start Corral with `CORRAL_TAILSCALE=0`, which refuses every request that
comes through Tailscale.

### When the phone cannot reach the Mac

If the Mac that runs Corral is asleep, or Tailscale on it is off or logged
out, the phone cannot reach it, and neither can anything else on your
tailnet. Another Mac that stays on at home (a Mac mini, say) can still find
out why over the home network and often fix it. `scripts/corral-watch.js`
runs there and serves a page that shows:

- whether Tailscale sees the Corral Mac online, and when it last did;
- whether the Corral Mac answers a ping on the home network (awake) or not
  (asleep, off, or away);
- over SSH: whether its Tailscale is connected, turned off, logged out, or
  not running, and whether Corral answers.

It names the problem and offers the fix: **Wake** (a Wake-on-LAN packet),
**Reconnect Tailscale** (opens the app, then connects it or starts a login
and links to it, so you can sign the Mac back in from the phone), or
**Restart Corral** (runs `scripts/corral-launcher.sh` without opening the
page). When a page load to the Corral Mac fails or gets no answer in 10
seconds, the phone shows a page saying so, with a link to the watch page.

To set it up:

1. On the **Corral Mac**, turn on **System Settings > General > Sharing >
   Remote Login**, and **Wake for network access** in **Battery** (or
   **Energy**) settings. A MacBook usually wakes for it only on power.
2. On the **watching Mac**, clone this repo and make sure SSH to the Corral
   Mac works with no prompt: `ssh <you>@<Corral Mac>.local true`. Use a key
   with no passphrase, or one stored in the keychain (`ssh-add
   --apple-use-keychain`), and answer the host key question once.
3. Still there, run the installer with the Corral Mac's Tailscale machine
   name (and the SSH user and host if they differ from yours and
   `<name>.local`):

   ```sh
   scripts/install-watch.sh Chesters-MacBook-Pro you@Chesters-MacBook-Pro.local
   ```

   It installs a LaunchAgent that keeps the watcher running, runs
   `tailscale serve --bg --https=8444 http://127.0.0.1:8778`, and prints the
   page's address.
4. On the Corral Mac, put that address in `~/.config/corral/watch-url` (the
   installer prints the command), then open Corral once on the phone so it
   remembers it. You may also want to add it to your tailnet page list.

The watcher learns the Corral Mac's network address for Wake-on-LAN the first
time it sees it awake; `WATCH_MAC` sets it instead. Other settings, read when
it starts: `WATCH_LAN_HOST` (default `<Tailscale name>.local`), `WATCH_SSH`,
`WATCH_CORRAL_REPO` (on the Corral Mac, default `$HOME/repos/corral`),
`WATCH_CORRAL_PORT`, `WATCH_BROADCAST`, `WATCH_PORT`,
`WATCH_TAILSCALE_PORT`, and `WATCH_USERS` (Tailscale logins allowed in;
default the one that owns the watching Mac). Like Corral, it listens on
`127.0.0.1` only, takes tailnet requests only with an allowed login, and
runs its actions only for requests from its own page. Its log is
`~/.local/share/corral/watch.log`.

Away from home, the watching Mac can tell you only what Tailscale last saw.

## Security

A browser terminal is remote code execution by design, so Corral is strict
about who can reach it:

- It listens on `127.0.0.1` only and has **no login of its own**. Do not
  expose it on another interface or behind any other proxy.
- Through Tailscale, a request must name this Mac's tailnet address and carry
  an allowed Tailscale login. `tailscale serve` adds that login to every
  request it forwards and replaces any value the sender supplied; a Funnel
  (public internet) request has none, so turning on Funnel for this port lets
  no one in. By default only the login that owns this Mac is allowed. Each
  change and terminal connection must also come from that same address as its
  `Origin`.
- Every request must carry a loopback `Host` header, which blocks DNS
  rebinding. Every change and every terminal connection must also come from a
  loopback `Origin`, so other websites you visit cannot drive it.
- The browser can only choose from a fixed list of things to start (Claude
  Code, Claude Code with `--continue`, or a shell). It never sends a command.
- The file tree lists names only, and refuses any path whose real location
  (after resolving symlinks) is outside the project. The only file contents
  Corral sends to a page are those of a markdown file you open in the viewer:
  a file inside the project, with a markdown extension, of 2 MB or less, and
  the image files inside the project that it shows (20 MB or less), and, in a
  pop-out's tabs, a text file inside the project (2 MB or less, with no NUL
  byte in its first 8 KB) or a PDF inside it (50 MB or less). Anyone who can
  reach Corral can already read these files through the window's terminal.
  The viewer draws markdown as text and elements, never as HTML, and a text
  tab shows its file as plain text, so a file cannot run script in the page.
  A PDF is drawn by Chrome's own viewer, apart from the page. Each image goes out with a sandbox policy, so an
  SVG that holds script cannot run it, even opened at its own address. A link
  in a file can go only to a web or mail address, a heading, or a file inside
  the project. The phone's list of a project's markdown files gives their
  names only, leaves out hidden folders, and does not follow links.
- The only file Corral writes for a page is a markdown file saved from Edit
  mode: one that already exists inside the project (its real path, after
  symlinks, must be inside the project folder), with a markdown extension,
  and 2 MB or less. A save names the version it started from and is refused
  if the file changed since, unless the reader chooses Save anyway. Saving
  works from this Mac and from your own login over Tailscale, the same as
  the terminals.
- Opening a file hands it to macOS `open`, either to show it in Finder or with
  an app that macOS lists for that file, checked again on every open. The
  page cannot name any other program.
- Answering a permission prompt goes to Claude Code through Corral's hook in
  that window, and Deny sends Esc. A prompt the hook does not hold (a
  window whose Claude started before the hook, or a sandbox's network
  request) gets one key instead (the answer's number, or Esc), and only
  after Corral has read Claude Code's session file and the screen again and
  found the same prompt still open with that answer. The page must name the
  prompt, so an answer never lands on a newer prompt.
- A card can send only Esc (Stop, while Claude works) or Shift-Tab (next
  mode), from a fixed list; the page never names a key.
- A photo from the phone is saved under `~/.local/share/corral/uploads`, not
  in the project, and only as an image type (JPEG, PNG, HEIC, WebP, or GIF).
- The Changes view runs read-only `git status` and `git diff` with
  `GIT_OPTIONAL_LOCKS=0`, so it never takes git's index lock.
- Push notifications go only to the push services browsers use (Apple's,
  Google's, Mozilla's, and Microsoft's); the server will not post to any other
  address. Each one is encrypted for your device and signed with a key that
  Corral makes on first run.
- If you start Corral from inside a Claude Code session or a herdr pane, it
  removes that session's environment variables (`CLAUDE_CODE_*`, `CLAUDECODE`,
  `HERDR_*`, `TMUX*`) from every shell it starts, so they do not inherit
  another session's identity or tokens.

## What Corral stores

- `~/.local/share/corral/projects.json`: the project folders it has seen and
  when (owner-only permissions).
- `~/.local/share/corral/categories.json`: your categories and which project is
  in each (owner-only permissions).
- `~/.local/share/corral/open-with.json`: the app you chose for each type of
  file (owner-only permissions).
- `~/.local/share/corral/open-sessions.json`: the open windows, rewritten when
  one opens or closes and every 30 seconds. Each entry has the window's name,
  folder, and, when Claude Code is running in it, the conversation ID and a
  `cd ... && claude --resume ...` command you can run by hand (owner-only
  permissions).
- `~/.local/share/corral/restore.json`: written at startup when windows in that
  backup are no longer running; the Restore button reads it and then deletes
  it.
- `~/.local/share/corral/push.json`: the key Corral signs notifications with,
  the devices that turned them on, your notification and keep-awake settings,
  and which windows are muted (owner-only permissions).
- `~/.config/tailnet-hub/url` (optional, one line, written by you): when it
  holds an `http://` or `https://` address, both pages show an "All tailnet
  pages" link to it. Corral only reads this file. `CORRAL_HUB_FILE` points it
  elsewhere.
- `~/.config/corral/watch-url` (optional, one line, written by you): the
  Corral watch page on another Mac, which the phone offers when this Mac
  does not answer. `CORRAL_WATCH_FILE` points it elsewhere.
- On a Mac running `scripts/corral-watch.js`: `~/.local/share/corral/watch.json`
  (the Corral Mac's network address, for Wake-on-LAN) and
  `~/.local/share/corral/watch.log`.
- With `scripts/install-health.sh`: `~/.local/share/corral/health.json` (the
  health check's count of failed checks, when Corral last answered, and the
  pty warning step already sent) and
  `~/.local/share/corral/health.log`.
- `~/.local/share/corral/quick-replies.json`: the phone page's quick replies,
  shared by every device. Each device also keeps a copy in its browser
  storage to show them at once.
- `~/.local/share/corral/client-log.jsonl`: what the pages report going wrong,
  one JSON object per line: uncaught errors, failed requests by path and
  status, and each clipboard copy's result, never the text (owner-only
  permissions). At 5 MB the file moves to `client-log.jsonl.1`.
- `~/.local/share/corral/server.log`: the server's output when the Dock
  launcher starts it. The server checks it at start and every hour: past
  5 MB, it copies the file to `server.log.1` (replacing the one before) and
  empties it, so at most 10 MB stay on disk.
- `~/.local/share/corral/uploads/`: photos sent from the phone (owner-only
  permissions). Corral deletes each one after 14 days.
- Your browser's local storage: window layout, which windows are open or
  minimized, and display preferences.
- A private tmux server named `corral`, separate from your own tmux and
  `~/.tmux.conf`. You can attach to a Corral shell from any terminal with
  `tmux -L corral attach -t wt-<id>`.

Nothing is sent anywhere, except to your own devices when you turn on
Tailscale access, and, if you turn on notifications, through your phone's
push service (Apple's for an iPhone). A notification carries the window's
name and what it is waiting for (the first line of a permission prompt),
encrypted so that the push service cannot read it. The page loads no outside
resources; the font is bundled.

## How it works

`server.js` is a single Node process. It serves the page, runs each shell in a
PTY ([node-pty](https://github.com/microsoft/node-pty)) attached to a tmux
session, and streams it to [xterm.js](https://xtermjs.org/) over a WebSocket
([ws](https://github.com/websockets/ws)). It reads the space list from
`herdr api snapshot` and each space's project folder from herdr's
`~/.config/herdr/session.json`, and polls herdr every 30 seconds so it notices
a space that closes while no page is open. herdr's session files are not a
public API, so a future herdr release could change them. The pages' scripts
are `public/app.js` (the Mac) and `public/m.js` (the phone).

## Tests

```bash
npm test               # every test, failing below 100% line, branch, and function coverage
npm run coverage:gaps  # lists each uncovered line, branch, and function with its source
```

The tests never touch tmux, herdr, git remotes, or your data: `server.js`
runs against a throwaway home folder with tmux, `ps`, herdr, and macOS's
helpers replaced by fakes, and the two pages run in
[jsdom](https://github.com/jsdom/jsdom) with stand-ins for xterm.js, the
WebSocket, and push. `scripts/herdr-sort-spaces` is tested with pytest against
a fake herdr socket; set it up once with
`python3 -m venv .venv && .venv/bin/pip install pytest pytest-cov`.
GitHub Actions runs the same `npm test` on macOS for every push to `main`
and every pull request (`.github/workflows/test.yml`).
Coverage spans `server.js`, `public/*.js`, and both scripts in `scripts/`;
`scripts/render-assets.sh`, which renders the site's images, is the one file
outside it.

## Limits

- Corral's terminals are its own. herdr's API offers snapshots and events but
  no live byte stream, so Corral cannot show or type into the terminals inside
  herdr itself.
- A window open on the Mac and a phone at once takes the size of whichever
  one typed last (tmux's `window-size latest`), so the other shows it smaller
  or larger until you type there.
- A sandbox's network request runs no hook, so Corral reads it off the
  screen (tested with Claude Code 2.1.354). If a later release changes how
  it looks, the buttons stop appearing and it has to be answered in the
  terminal.
- "Only when I am away from the Mac" goes by the last key press or mouse
  move on the Mac, so a Mac playing a video with no input counts as away.
- Keeping the Mac awake blocks idle sleep only. A closed lid or a chosen
  Sleep still puts the Mac to sleep, and then the phone cannot reach it.
- The mode shown on a card and the phone's status lines are read from Claude
  Code's screen, and the conversation and Last reply from its transcript file;
  all are tested with Claude Code 2.1.292.
- After a Corral restart, a window shows the current screen; older scrollback
  stays in tmux (`tmux -L corral attach`) rather than in the browser.
- Reopen re-sorts herdr's spaces alphabetically with
  `scripts/herdr-sort-spaces`, which uses an undocumented herdr method
  (`workspace.move_block`).

## Icons and link preview

The icon is `assets/icon.svg`; the link-preview image is
`assets/og-image.html` rendered to `assets/og-image.png` (1200 x 630).
`scripts/render-assets.sh` re-renders both, plus `public/favicon-32.png` and
`public/apple-touch-icon.png`, with headless Google Chrome and macOS `sips`.

The project site is `docs/index.html`, served by GitHub Pages from the `docs/`
folder on `main`. `render-assets.sh` copies the icons and preview image into
`docs/`. The screenshots in `docs/img/` come from Corral itself, run against a
demo herdr snapshot with made-up projects.

## News

[NEWS.md](NEWS.md) lists what changed in each version.

## Credits and licenses

Corral is released under the [MIT License](LICENSE).

It depends on, but does not include, these packages (all MIT): xterm.js and
its fit and web-links add-ons, node-pty (and node-addon-api), and ws. `npm
install` fetches them.

The page bundles the [Bricolage Grotesque](https://github.com/ateliertriay/bricolage)
typeface under the SIL Open Font License 1.1 (`public/fonts/OFL.txt`). The
link-preview image also uses Inter and JetBrains Mono, both under the SIL Open
Font License 1.1.

Corral is an independent project. It is not affiliated with or endorsed by the
herdr project, Anthropic (makers of Claude Code), or tmux. herdr is licensed
under Apache 2.0; Corral uses only its command-line interface and includes none
of its code.
