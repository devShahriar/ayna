# ayna

**Claude can write your UI. It cannot see it.** ayna drives real Chrome, puts the
running page in front of both of you, and turns "this looks wrong" into something
either of you can point at, measure, and check afterwards.

![The review window: activity rail on the left, modes across the top, the page in the middle](docs/screens/01-window.png)

Three ways to use it, and they share one store:

| | who drives | what it is for |
|---|---|---|
| **Review** | you, clicking | mark up a page, Claude fixes exactly what you marked |
| **Inspect** | an agent | check one region headlessly, before reporting work done |
| **Work** | nobody | drain the queue unattended, verifying as it goes |

[The dashboard](#the-dashboard) shows that store as one page: every task,
wherever it stands.

---

## Install

```bash
git clone https://github.com/devshahriar/ayna && cd ayna
npm install          # playwright-core only — it drives the Chrome you have
npm run setup        # links the skill and the `ayna` command
```

Requires **Node 22.13 or newer** (the store is `node:sqlite`, which 22.12 and
earlier do not have without a flag) and a Chromium-family browser on the
machine — Google Chrome, Chromium, Brave, Edge or Vivaldi. Nothing is
downloaded at runtime.

ayna drives whichever of those you already have. If Chrome is missing it uses
another one, and you can name the browser yourself:

```bash
ayna shot --browser brave
ayna shot --browser /path/to/Brave\ Browser.app/Contents/MacOS/Brave\ Browser
```

Start a new Claude Code or puku-cli session and try `/ayna:review` (or just
`/ayna`), or run `ayna` yourself.

Setup also links the skill for other installed hosts, including Codex, Grok Build,
Antigravity, and OpenCode. See [skill directories and config overrides](AGENTS.md).

### Puku CLI

`npm run setup` links the skill into `~/.puku-cli/skills/ayna`, so `/ayna` works
in a new puku-cli session. The Puku editor gets `~/.puku/skills/ayna`.

The per-workflow commands are a plugin. Load the checkout for one session:

```bash
puku-cli --plugin-dir /path/to/ayna
```

Then `/ayna:look`, `/ayna:review`, `/ayna:fix`, `/ayna:design` and `/ayna:qa` are
available. Headless runs can use puku for the model work too:

```bash
ayna work --brain puku
ayna loop --brain puku
```

The model is passed through; puku understands `puku-ai-*` as well as the
`opus`, `sonnet` and `haiku` family aliases.

---

## Flow 1 — Review: you point, Claude fixes

```mermaid
flowchart LR
  A[ayna annotate] --> B[click · draw · comment]
  B --> C[Send to Claude]
  C --> P{taste?}
  P -->|yes| V[ayna preview · variants in the page]
  V -->|keep one| D
  V -->|none| C
  P -->|no| D
  D[Claude edits your source] --> E[ayna applied]
  E --> F{gate re-measures}
  F --> G[Looks right / Needs work]
  G -->|needs work| D
  G -->|looks right| H[approved]
```

### 1. Open the page

```bash
ayna annotate --events --url http://localhost:3000
```

Real Chrome, your profile, your logins. The overlay docks a rail down the left
and a mode bar across the top, and **reserves that space** — it never covers the
app it is showing you.

On a narrow window — a phone layout, a split screen — the rail takes no width at
all. It opens as a drawer from the **Activity** button in the bar, so the app
keeps the whole screen.

![A phone-sized window: the activity opens as a drawer from the bar](docs/screens/07-phone.png)

**Someone has to be listening.** Opened by Claude — `/ayna:review`, or asking it
to run annotate — the window is Claude's from the start. Opened from your own
terminal, it says so the moment you press Send with no session attached: ask
Claude to pick up your review, and it connects with `ayna wait`.

### 1b. For anything that is a matter of taste, try it first

```bash
ayna preview --selector ".hero h1" \
  --css "font-size: 34px; font-weight: 700"   --label "bolder" \
  --css "font-size: 44px; letter-spacing: -0.02em" --label "much bigger"
```

Two or three versions appear on your page. Cycle them with **← →**, keep one with
**Enter**, dismiss them all with **Escape**. **No file is touched either way** —
it is a stylesheet in the browser, and it comes down the moment you answer. Only
the version you keep gets written into the source.

Everywhere else the edit happens first, which makes "no, not that" expensive:
rejecting a change does not undo it. This makes it free.

### 2. Say what is wrong, on the thing that is wrong

![Clicking an element and typing a comment, with the crop of what was selected](docs/screens/02-comment.png)

Click any element, drag a box, or switch to **Draw** and circle it — on a canvas
that is the only thing that works, and the stroke travels with the comment.
Paste a screenshot in if a picture says it faster.

Claude receives the comment plus the crop, the selector, the computed styles, and
`file:line` candidates from your source.

### 3. Everything owed, in one list

![The task panel listing what is still outstanding on this page](docs/screens/03-tasks.png)

Comments are **tasks in a database**, not state in a browser window. Close the
window, end the session, reboot — anything you never approved is still waiting,
and the next session is told before it has to ask.

### 4. Watch it happen without leaving the page

![The activity rail: a round's notes, sent, with Claude replying on the page](docs/screens/04-console.png)

The rail carries both directions. Claude narrates with `ayna say`; anything you
type back arrives as an event it treats as a comment. You never go to the
terminal.

Each round is a card: your notes with what they pointed at, the files Claude
changed — each one opens to its diff — what ayna measured, and your verdict.
The corner says whose move it is. The rail shows this window; earlier ones
fold into a single line that says what they left open.

![One round's card: the notes, the file it changed opened to its diff, the check, and Undo](docs/screens/06-round.png)

### 5. Judge each change where it happened

![Review markers on the changed elements, with the round's files and the gate's answer in the rail](docs/screens/05-review.png)

Each change gets **Looks right** / **Needs work** on the element itself. And when
the changes land, ayna re-measures against the page as it was before the round
and says so — `No new faults · 8 already there`, or what the round added.
*"Done" is a prediction until something looks.* If a round was a mistake,
**Undo this round** puts its files back, and refuses if anything has touched
them since.

**Compare** slides the page as it was before the round over the page as it is now,
from the same spot. Drag the edge, or use **← →**. What changed is outlined.
Anything that only got pushed along is held level across the edge, so a button
under a taller headline does not look broken in two, and the distance is said in
words: `1 area changed · the rest moved down 8px`. Turn **Line up** off to see
both pages exactly where they were.

Nothing is approved on your behalf. Closing the window keeps whatever you did not
judge.

### 6. See the whole project

**Dashboard**, at the top of the activity rail, opens every page's work in a tab
beside the review — see [The dashboard](#the-dashboard).

---

## Flow 2 — Inspect: visual QA an agent runs for itself

An agent has no hands. It can name a thing, and needs back what you get from
pointing at one: the pixels, and what is measurably wrong inside them.

```bash
ayna inspect --selector ".toolbar" --json
```

```
✗ .toolbar (1440×55) — 2 covered
  .ayna/inspect/2026-08-11T20-20-28/inspect.png
```

```mermaid
flowchart LR
  A[agent edits a card] --> B[ayna inspect --selector]
  B --> C{faults in that region?}
  C -->|yes, exit 1| A
  C -->|no, exit 0| D[report done]
```

The scoping is the point. An audit of a real app returns findings from
everywhere; `counts` is what is wrong **in the region you named** and
`pageCounts` is the whole page — so *"the part I changed is fine"* and *"the page
is fine"* stay different claims.

```jsonc
{
  "found": true,
  "clean": false,
  "counts":     { "covered": 2, "lowContrast": 0 },   // in .toolbar
  "pageCounts": { "covered": 2, "lowContrast": 1 },   // everywhere
  "rect": { "x": 0, "y": 96, "width": 1440, "height": 55 },
  "screenshot": ".ayna/inspect/…/inspect.png"
}
```

| flag | for |
|---|---|
| `--frame "iframe#card"` | reach inside a sandboxed iframe the page itself cannot see into |
| `--selector "iframe#card >> .kc"` | the same thing, Playwright-style |
| `--region x,y,w,h` | pixels straight off a previous screenshot |
| `--flow steps.json` | a state that only exists after clicking |
| `--image-base64` | the PNG inline, for a caller with no shared filesystem |
| repeated `--selector` | several regions, one browser launch |

**Exit 1 on a fault *and* on not having been able to look** — a gate that passes
because the selector was wrong is worse than one that fails. A page that cannot be
reached comes back `transportError: true`: that is somebody's server, not
somebody's UI.

---

## Flow 3 — Work: the queue, unattended

```bash
ayna verify     # close what somebody already fixed
ayna work       # then do what is left
```

```
✓ task-0001  gone — no lowContrast fault reported here any more
→ 1 closed as already fixed · 0 need your word

task-0002 — widen the nav bar
task-0002 applied ✓
✓ 1 task worked
```

`verify` re-checks every open task against the live page. A **measured** fault
that no longer reproduces closes itself with the evidence. Anything asked for in
words is only ever flagged for your word — restyling a logo is not the same as
making it bigger.

Task IDs start at `task-0001` and grow beyond four digits. The task list and
worker queue follow numeric order, so `task-9999` comes before `task-10000`.
Existing IDs and their attachment directories keep their original names.

`work` claims open and rejected tasks one at a time. It checks whether the
fault still reproduces before spending a model call and reports `still-broken`
when a fix did not take. It never picks up a `proposed` task.

If navigation fails, the server returns an error or a sign-in page blocks the
check, `verify` reports `unknown` and leaves the task unchanged. Before editing,
`work` defers that task and releases its claim. A deferred attempt counts toward
`--iterations` and the JSON `worked` count. If the check fails after editing,
the task stays `applied` and the worker reports `unverified`. Once access is
restored, run `ayna verify --task task-0001` with the affected task ID to check
again without repeating the edit. If the target or browser cannot start,
`work` exits before claiming any tasks.

A worker renews its ten-minute lease during verification and editing. If it
crashes, the next `ayna work` can recover the task after expiry, even without
`watchd`. A worker that loses its claim cannot save a result over a later
attempt. Recovery cannot undo partial edits or guarantee that a process left
behind by a crash has stopped.

Stop older workers before upgrading. Manually started tasks and older
`in_progress` tasks without a recorded worker attempt stay in progress.
Check the files and confirm nobody is still editing before returning one to
the queue with `ayna task task-0003 --status open` (use its actual ID).

`ayna work` defaults to `claude -p --permission-mode acceptEdits` and accepts any
built-in or configured brain. The Puku worker uses the same arguments. Set
`brains.<name>.args` to replace the worker's default arguments.
`ayna loop` and `ayna critique` support Claude, Puku, Grok, OpenCode, and Antigravity. Grok reviews with
its read tools enabled. OpenCode uses its plan agent and receives the captured
images as attachments. Both use their CLI's default model unless you set
`--model` or `loop.model`. Set
`brains.<name>.cmd` in `ayna.config.json` to choose the executable. If omitted,
Ayna checks `AYNA_CLAUDE_BIN` or `AYNA_PUKU_BIN` for the corresponding provider,
then uses the built-in command. `ayna brains` checks the selected executable
unless you set `brains.<name>.detect` to a separate command.

Grok Build workers (`ayna work --brain grok`) pass an explicit Edit allow rule.
Ayna also uses this rule for Cursor when `cursor-agent` and `grok` resolve to
the same executable. Codex workers use `codex exec --sandbox workspace-write`.

For unattended edits, use `ayna work --brain antigravity` (runs
`agy --mode accept-edits -p`) or `ayna work --brain opencode` (runs
`opencode run`). The one-file edit check passed with Antigravity 1.5.29 and
OpenCode 2.4.5. Antigravity 1.5.27 denied a tool request in the same check.
Use `ayna critique --brain antigravity` for a screenshot review. Ayna applies
permissions for that invocation that deny file edits and terminal commands.
With `ayna loop --brain antigravity`, the same restrictions apply during critique
and verification. Only the improvement step uses `--mode accept-edits`.

<details>
<summary>Headless provider verification on macOS</summary>

Grok 2.0.15 (unified), Antigravity 1.5.29 and OpenCode 2.4.5 each passed
`work`, `critique` and a full `loop` iteration. Each reviewer read a code
from a screenshot and the write check left the project file unchanged. Each
loop edited the test site and returned a positive before-and-after verdict.

Each worker command below received the same one-file task with stdin closed,
exited with status 0 and changed only `marker.txt` from `before\n` to `after\n`.

- Grok 2.0.15 used `grok --permission-mode acceptEdits --allow Edit -p`.
- Antigravity 1.5.29 used `agy --mode accept-edits -p`.
- OpenCode 2.4.5 used `opencode run`. Version 1.15.13 was observed on disk and remains unverified.
- On the unified installation, `cursor-agent` and `grok` both resolved to
  `agent-host-2.0.15-macos-aarch64`. Plain `cursor-agent -p` left the file
  unchanged. `cursor-agent --allow Edit -p` made the edit.
- Codex 0.175.0 used `codex exec --sandbox workspace-write`. Bare `codex exec`
  reported that write approval failed and left the file unchanged.

The Gemini 0.11.3 edit check is outstanding because its OAuth callback could
not open a local listener in the test environment.

</details>

---

## The dashboard

The review window shows one page. The dashboard shows the whole project, on a
page of its own: every note from every review, where each one stands, and what
happened to it.

![The dashboard: what is outstanding, what waits on you, what is stuck, and what happened last](docs/screens/09-dashboard.png)

**Open it** with **Dashboard** at the top of the activity rail, or *All in
Dashboard ↗* in the Tasks list. It opens in a tab beside the review and keeps
itself up to date: leave a note or land a round and it refreshes within a few
seconds, back on the view you were looking at.

Or write it from the terminal — a snapshot in one file, no server needed:

```bash
ayna dashboard --open
```

| View | What it shows |
|---|---|
| **Overview** | how much is outstanding, what is waiting on you, what is stuck and why, and the latest activity |
| **Tasks** | every note in a list. Open one to see the crop of what it pointed at, the files it probably lives in, and every status it went through. Filter by open or done, search, or narrow to one page |
| **Activity** | one box per note telling its story, and one per review window with its rounds, messages, changed files and checks — signed *You*, *Claude* or *Ayna* |
| **Pages** | which page has the most left to do |
| **Agents** | every agent session that worked here, including ones that went away |

![A note sent back for another attempt, in the Light theme: the crop, where it lives, and its history](docs/screens/10-dashboard-task.png)

It comes in two themes — **Ayna**, the review window's own, and **Light** — and
remembers which you chose. Times read the way you would say them: *2 hours
ago*, *Yesterday at 09:10*.

![The activity: a review window's round, the file Claude changed and what ayna measured, then each note's own history](docs/screens/11-dashboard-activity.png)

The dashboard only reads. It never changes a task, it works offline, and it
passes ayna's own audit in both themes, on a desktop and on a phone.

---

## What it can prove

`audit` reports only what the page can demonstrate, which is what lets a fixing
loop know when it is finished:

| check | means |
|---|---|
| `covered` | a control is behind something else and cannot be clicked |
| `offscreen` | content is cut off by the window edge |
| `overlaps` | two elements are drawn on top of each other |
| `clipped` | text is cut off by its container |
| `lowContrast` | below the WCAG minimum — 4.5:1, or 3:1 for large text |
| `noFocusIndicator` | a keyboard user cannot see where they are |
| `faintFocusIndicator` | the focus ring is under 3:1 against its background |
| `smallTargets` | a hit target under 44px |
| `tinyText` · `unlabelled` | text below 12px; an icon-only control with no name |

Where it cannot know — a gradient behind the text, a translucent colour — it says
nothing rather than inventing a number.

**Taste is separate and never affects `clean`.** If
[impeccable](https://github.com/pbakaus/impeccable) is installed, `ayna taste`
reports the tells of a generated page. Those are opinions; a fixing loop needs a
condition under which it is finished, and taste has none.

---

## Commands

| | |
|---|---|
| `ayna annotate --events` | open the review window; one JSON line per thing you do |
| `ayna comments --json` | what you marked, with crops and source locations |
| `ayna preview --selector ".x" --css "…"` | try variants in the page; writes nothing |
| `ayna say "…"` | put a line in the rail you are looking at |
| `ayna events --since 0` | everything that happened, and what is owed — survives every process |
| `ayna tasks` · `ayna task <id> --status s` | the queue, and moving one through it |
| `ayna dashboard --open` | every task, page, agent and review as one page; the window's Dashboard button opens a live one |
| `ayna inspect --selector ".x"` | one region, headless: its crop and its faults |
| `ayna audit` | layout faults the whole page can prove |
| `ayna verify` | ask each open task whether it still applies |
| `ayna work` | do the queue unattended |
| `ayna taste --propose` | design anti-patterns, if impeccable is installed |
| `ayna flow --flow steps.json` | drive a flow and screenshot every step (headless by default; `--headed` to watch) |
| `ayna qa` | run every flow in `ayna-flows/`; exit 1 on failure (headless by default; `--headed` to watch) |
| `ayna login` | open the app so you sign in — ayna never types credentials |
| `ayna watchd start` | background bookkeeping |
| `ayna clean --keep 3` | drop old runs; tasks, database and login profile are kept |

`ayna --help` prints the rest.

---

## Config

`ayna.config.json` in your project:

```jsonc
{
  "target": { "url": "http://localhost:3000" },
  "viewports": [{ "name": "desktop", "width": 1440, "height": 900 }],
  "theme": { "accent": "#ccfe05", "surface": "#0a0a0a", "bar": "#000000" },
  "brains": { "cursor": { "cmd": "cursor-agent", "args": ["--headless"] } },
  "browser": { "channel": "brave" }
}
```

Anything unset keeps its default, so changing one accent is one line. Measurement and flow commands (`shot`, `audit`, `flow`, `qa`, `design`, `verify`) always default to headless so they never steal focus mid-session (`--headed` or `--keep-open` opts in); `loop.headless` applies only to `ayna loop`. **Text on
your colours is computed, not assumed** — white on `#ccfe05` measures 1.18:1, so a
theme could otherwise apply "successfully" and leave every button unreadable.

A light window is the same: set the surfaces and the ink, and leave the rest.
Any lane colour, or accent used as text, that would not read on the surface is
darkened until it does.

```jsonc
"theme": {
  "surface": "#ffffff", "bar": "#f7f7f8", "panel": "#ffffff",
  "text": "#16181d", "panel-text": "#16181d",
  "muted": "rgba(0,0,0,0.62)", "dim": "rgba(0,0,0,0.50)",
  "line": "rgba(0,0,0,0.08)", "panel-line": "rgba(0,0,0,0.10)"
}
```

![The review window in a light theme](docs/screens/08-light.png)

### Which browser

ayna drives the Chromium-family browser you already have. With nothing set, it
uses Google Chrome if Chrome is installed, and otherwise the first of Brave,
Edge, Chromium or Vivaldi it finds — so a machine with only Brave works without
being told to install Chrome.

To choose explicitly:

```bash
ayna shot --browser brave        # a name
ayna shot --browser /path/to/browser   # or a path
```

```jsonc
{ "browser": { "channel": "brave" } }
{ "browser": { "executablePath": "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" } }
```

`AYNA_CHROME_CHANNEL` works the same way as `--browser`.

Brave, Edge and Vivaldi are reached by executable path, not by Playwright
channel — Playwright resolves only a fixed list (`chrome`, `msedge`,
`chromium`, …) and has no `brave` channel, so `channel: "brave"` is refused by
Playwright itself.

**One caveat.** Brave ships shields and an ad blocker that change what a page
loads and how it looks. A screenshot taken in Brave is not always what a user
sees in Chrome, so review in the browser your users actually use.

### In a container

```bash
AYNA_NO_SANDBOX=1              # or it detects /.dockerenv, cgroups
AYNA_CHROME_CHANNEL=chromium   # instead of 400MB of Google Chrome
TZ=UTC LANG=C.UTF-8            # rendered dates and text should not vary
```

Needs fonts (`fonts-liberation`, `fonts-noto-color-emoji`) — without them text
renders as tofu and a visual check produces confident nonsense. Give Chrome
`--shm-size=1g` or rely on `--disable-dev-shm-usage`. `.ayna/` must be writable,
or pass `--out-dir`.

---

## Safety

- **ayna never types your credentials.** `ayna login` opens the window and waits
  while you sign in; the session is saved to a profile so it is asked once.
- **Nothing is edited before you say so.** A fault ayna found itself is
  `proposed` — a suggestion, not permission.
- **A transport failure is not a UI regression.** A server that died is reported
  as unreachable, never as a page that got worse.
- **Screenshots go in your project**, not the plugin directory.
- **Nothing ayna keeps is committed.** `.ayna/` holds screenshots, tasks and your
  signed-in browser profile, and ignores itself with a `.gitignore` of its own.

---

## Known limitations

Written down because finding these mid-task is worse than reading them here.

**Nothing inside a `<canvas>` can be measured.** Diagram editors, charts, maps and
3D are pixels with no DOM behind them, so `audit` sees one element where you see a
hundred. Draw round a region and comment on it instead — the crop is the message.

**Compare shows the part of the page you sent the round from.** A change further up
or down is not in the picture, and an earlier round can be compared only if the
page was still in that spot when the next one was sent.

**Source mapping is a grep, not a compiler.** It matches ids, class names and text
back through your files: fine for HTML, JSX, Vue and Svelte, often empty on
CSS-in-JS with generated class names. The selector, crop and styles still arrive.

**Cross-origin iframes are opaque to the page — but not to `inspect`.** Use
`--frame`. Anything ayna itself cannot enter is reported as `found: false`, never
as clean.

**Rollback preserves excluded files and directories.** `ayna restore` and automatic
`ayna loop` rollback leave `.git`, `.ayna` and `node_modules` untouched at every
depth, even if you created or changed them after the snapshot. Ordinary files
beside them still roll back. If a snapshot file would replace a directory that
contains excluded data, restore stops before changing anything. Move that
directory outside the restore target and retry.

**If your UI is at the project root**, run `ayna snapshot --root .` before editing.
A later `ayna restore` rolls back ordinary files across the whole project, including
dotfiles, and removes files added since the snapshot. The exclusions above still
apply. Use a narrower root if you only want to roll back one directory.

**Rejecting a change does not undo it.** It marks the task for another attempt and
leaves the edit in your files. To roll back a whole round, run `ayna snapshot --root <dir>`
before editing, then `ayna restore` in the same project and session. If a new
snapshot fails, the last complete snapshot remains available. After an interruption,
the next snapshot or restore recovers the last complete version. If another command
is using the same backup, wait for it to finish and retry.

Restore uses the original directory even if the config changes. An explicit
`--root` must match.
If the directory was replaced or an older backup has no recorded destination,
restore stops and tells you where to recover the files manually.

**`ayna loop` has no tests.** It is the standalone path that spawns its own Claude
sessions and costs real money. Everything else here is covered.

**Windows is untested.** The fallbacks exist — a JS file scanner where `grep` is
absent, a platform-aware "open" — but they have never been run there.

**Cropping something scrolled off-screen makes the page flinch.** A crop of what
is on screen is silent; reaching past the viewport needs a full-page capture,
which briefly relays the page out at another size. Scroll it into view first.

**ayna is held to its own standards, and has failed them.**
`scripts/self-taste.mjs` renders the review chrome to a standalone page and runs
impeccable over it. It found 53 things the first time, including white-on-blue
buttons at 3.68:1 — ayna failing the contrast rule it enforces on everyone else.
That is the script's whole reason to exist.

---

## Layout

```
SKILL.md            the in-session loop — what a Claude session reads
commands/           /ayna:fix, :look, :loop, :review
bin/ayna.mjs        the CLI
src/annotate.mjs    the review window
src/overlay.js      the in-page UI (runs in the browser)
src/inspect.mjs     one region, headless — the agent QA entry point
src/audit.mjs       what the page can prove
src/rounds.mjs      what a round changed, and taking it back
src/verify.mjs      does this task still apply?
src/worker.mjs      the queue, unattended
src/db.mjs          sqlite: sessions, tabs, tasks, events
src/dashboard.mjs   that store as one page — what is owed, stuck, sent back, and why
src/theme.mjs       what a theme's colours become once they have to be read
src/watchd.mjs      the bookkeeper
scripts/ui-shots.mjs · self-taste.mjs · readme-shots.mjs
demo/               a deliberately mediocre landing page to improve
```

Plain ESM, no TypeScript, no build step. One dependency: `playwright-core`.

**367 tests.** `npm test`.
