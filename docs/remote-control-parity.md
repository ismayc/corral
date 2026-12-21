# Remote Control parity

What Claude Code's Remote Control (claude.ai/code and the Claude app) offers
that Corral's phone page does or does not, for choosing what to build next.
Started December 6, 2026. The weekly scan (`scripts/rc-scan/`) reads this file
and reports changes against it, so keep each row's status current when a
feature lands.

Sources, read December 6, 2026:

- Docs: [Remote Control](https://code.claude.com/docs/en/remote-control.md),
  [Mobile](https://code.claude.com/docs/en/mobile.md),
  [Claude Code on the web](https://code.claude.com/docs/en/claude-code-on-the-web.md),
  [Share sessions](https://code.claude.com/docs/en/share-sessions.md), and the
  [Claude Code changelog](https://code.claude.com/docs/en/changelog.md)
  (newest 2.1.337, December 4, 2026).
- The catch session open in claude.ai/code in the automation Chrome
  (observed, labeled "seen").
- Corral's code at 5782deb (a `grep` of `public/m.js`, `public/app.js`, and
  `server.js` for each feature).

Status: **Gap** (Corral lacks it), **Partial** (Corral does part of it, said
how), **Done**, or **N/A** (does not apply to Corral's design).

## Conversation display

| Remote Control | Status | Corral now |
|---|---|---|
| Each Claude message its own paragraph, in order (seen) | Partial | Messages of a turn join in one bubble, blank line between |
| Folded tool rows between messages: "Ran 5 commands ›", "Read re3.png ›", "Ran 3 commands, read and edited +15 ›" (seen) | Done | "Ran 10 commands, read 2 files ›" opens to one row per call; no line counts for edits |
| Expand a tool call to see its input and result ([Share sessions](https://code.claude.com/docs/en/share-sessions.md)) | Done | A tapped row opens a sheet with the input and the result, read on request |
| Running step with a timer, "Taking a new scre… 5m 12s" (seen) | Done | Claude Code's step line from the screen, "Puzzling… 22m 22s · ↓ 122.3k tokens", plus its status lines |
| Each image Claude reads, inline under its Read row (seen) | Done | 2a245af |
| Images Claude sends with SendUserFile (seen in this session) | Done | 3908153 |
| Pinch to zoom an image (seen) | Done | 5782deb, unverified on an iPhone |
| "Image couldn't be processed" for a failed image (seen) | Done | "This image could not be shown." |
| Compaction progress, then where it compacted ([Remote Control](https://code.claude.com/docs/en/remote-control.md)) | Done | "Compacting conversation… 6s · ↓ 932 tokens" in Chat and Compacting on the card while it runs, then the note "Earlier messages were summarized" |
| `/clear` resets the conversation on the device | Done | Parked windows (/clear) |
| Text output of `/context`, `/usage`, `/recap`, and others shown in the conversation | Done | Sent from Chat, a Command output sheet shows what the window draws (the transcript never has it) |
| Subagents and workflows listed, and stopping one stops it on the machine | Done | Chat shows "N agents in the background ›"; Stop selects the row on the Mac and presses x (checked live on 2.1.337); workflows not seen yet |
| Run in background for a running skill (changelog 2.1.337) | Gap | None |

## Input and prompts

| Remote Control | Status | Corral now |
|---|---|---|
| Type from terminal, browser, or phone interchangeably | Done | Message box, keys row, Mac page |
| Queue a message while Claude works ("⌘⏎ to queue", seen) | Done | Queue |
| Stop button (seen) | Done | Esc and ^C keys, card Stop |
| Voice (mic button, seen) | Done | Dictation in the message box |
| Attach a photo, with or without a caption | Done | Camera button |
| Attach any other file, sent as an `@` reference | Done | The camera button also offers Choose Files; the file keeps its name and is pasted as `@path` |
| `@` autocompletes local file paths | Done | An `@` word lists the window folder's files and folders (git's list in a repo), best matches first |
| Fork the session from the menu or from an earlier message (needs 2.1.277) | Done | Fork this conversation in the ⋯ menu (`--fork-session`); a tap on your message in Chat forks from before it (a cut copy of the transcript). The fork gets a window of its own in the same folder |
| Rewind to a message (documented for cloud sessions) | N/A | Unconfirmed for Remote Control |
| `/model`, `/effort`, `/rename`, `/fast`, `/color` with a value | Done | Typed in the message box |
| Model and effort shown and chosen under the input ("Opus 5.5 Medium", seen) | Done | "Opus 5.5 · high" under the message box opens a picker; a pick changes that window only, and the defaults for new sessions stay. The effort comes from a file the status line script writes |

## Permissions and questions

| Remote Control | Status | Corral now |
|---|---|---|
| Permission prompts and AskUserQuestion forwarded, open until answered | Done | Questions, permission prompts, and plans as data from Corral's hook (December 8, 2026): your own words on any question, "Question 2 of 3", Yes with Claude Code's suggestions, and a plan into auto or manual mode; Deny is Esc. A sandbox network request is still read off the screen (it runs no hook); its answers checked live on 2.1.354, December 21, 2026. The card after the turn that changelog 2.1.349 describes did not appear in that check |
| Other dialogs close after 5 minutes (`dialogExpiry`) | N/A | Corral reads the screen; no expiry |
| Question card: lettered answers, "Something else", a "1 of 2" pager, Skip, and Send all (seen December 8, 2026) | Done | One question at a time with Skip, Back, and a review step that sends all (December 8, 2026) |
| Mode choice: Manual, Accept edits, Plan, Auto | Done | Shift-Tab key and the card's mode switch |
| Answer a teammate's permission prompt (changelog 2.1.336) | Gap | Unverified whether teammate prompts reach the screen Corral reads |
| Trusted Devices, biometric step-up after 18 hours (skipped where claude.ai accepts a device-bound sign-in) | N/A | Tailscale identity decides who gets in |
| Forms from MCP servers that ask for input (changelog 2.1.352, cloud sessions) | Gap | None |

## Sessions

| Remote Control | Status | Corral now |
|---|---|---|
| Session list with online status (green dot) | Done | Status dots from the Claude status |
| Start a new session on the computer from the phone, by folder | Done | The new session sheet lists herdr spaces and projects, and can make a new folder |
| Copy a whole conversation (changelog 2.1.348) | Done | Markdown and HTML export; Copy on the scrollback view |
| Rename on the device renames the local title | Partial | Rename a Corral window; Claude's own title is not changed |
| Archive, unarchive, and delete sessions | Partial | Close a window or space, Close until a date, Forget |
| Share a session by link (Team or Public), stop sharing | Gap | Export as Markdown or HTML only |
| Reconnect notices (taken over elsewhere, ended, archived) | N/A | One Mac serves the page |
| Search sessions (seen in the sidebar) | Done | Search across conversations |
| Scheduled tasks (seen in the sidebar) | Partial | Jobs panel lists launchd jobs; no scheduling from the phone |
| Artifacts and Plugins (seen in the sidebar) | Gap | None |

## Notifications

| Remote Control | Status | Corral now |
|---|---|---|
| Push when Claude finishes and when an action is needed | Done | Alerts (web push) and ntfy |
| A prompt can ask for a push (PushNotification) | Done | Read from the transcript and sent through Alerts and ntfy (switch "Claude sends a notification"); a real send not yet seen |
| Notification when a scheduled run fails (changelog 2.1.353, web) | Done | Alerts and ntfy, once until a run works again, for launchd jobs on each Mac |
| No push while typing in the connected terminal | Partial | Corral mutes per window, not by typing |

## Environment, context, and changes

| Remote Control | Status | Corral now |
|---|---|---|
| Environment panel: Remote Control, repo, branch (seen) | Partial | Header shows the folder; Changes shows repo and branch |
| Context meter with percent (seen, 80%) | Done | Context percent in the status line |
| Changes card with line counts (+103 −2, seen) | Done | A "+103 −2" chip under the message box opens Changes, which counts each file |
| Diff with line comments and "Compare against" (cloud sessions) | Gap | Read-only diff of uncommitted work |
| Create PR from the Changes card (seen) and auto-fix a PR | N/A | Not built: Chester seldom uses pull requests (decided December 13, 2026) |
| How far the branch is behind its base, and new pull request commits (changelog 2.1.348) | Gap | Changes shows the branch and uncommitted work only; not chosen December 21, 2026 |
| Usage limit banner with the reset time (seen) | Done | Limit warnings and the plan limits strip |
| Share or export button in the header (seen) | Partial | Export from Past conversations |
