# How it is put together

One codebase for macOS, Windows and Linux: plain JavaScript modules with JSDoc types, no build step. `npm test` runs the
tests, `npm run check` type-checks. The app runs in Electron; Orca itself is never modified, only read.

| Folder | What | May import |
| --- | --- | --- |
| `core/` | What the pet says and when. Pure functions and small classes; no Electron, no files except `project.js` | `node:` only |
| `system/` | Orca's window, files and command; the mailbox; session files; the microphone; the quiet question to Claude | `core/`, `koffi`, `node:` |
| `app/` | Electron: the bubble, the gear, the tray, the voice, and `pet-talk.js`, which ties it all together | everything |
| `bin/` | The `<id>-say` command agents call | `node:` only |
| `check-orca.js` | Tells after an update of Orca whether the pet still finds all it needs. Run with plain Node, not part of the installed app | `setup/`, `system/` |
| `setup/` with `install.js` `uninstall.js` `make-voice.js` | Installing and removing, run with plain Node and not part of the installed app. A new runtime dependency has to be named in `setup/build.js` | `core/`, `system/paths.js`, `system/orca-changes.js` (only `orca-report.js`), `node:`, `@electron/packager` |

## Conventions

- Times are epoch milliseconds, durations are milliseconds, all with that in the name where it is not obvious (`tookMs`).
- `Rect` is `{ x, y, width, height }` in Electron's DIP screen coordinates, origin at the top left of the main display.
- Text is counted and cut in graphemes (`Intl.Segmenter`), because Thai marks belong to the letter under them.
- Reading Orca's files can fail at any moment (it is running). A failed read keeps the last known value; nothing throws
  out of a tick. What a read ended with is kept, so that `check` can tell a lock from a change (see "Orca's updates").

## Contracts

```js
// core/speech.js
/** @typedef {'happy'|'sulky'|'shocked'|'thinking'|'worried'|'curious'} Mood */
/** @typedef {'agent'|'own'|'offer'|'finished'|'question'|'trouble'|'reminder'} Source
 *    own: the pet's own chat. offer: it would like to have some, and the owner was not asked about Claude yet */
/** @typedef {{ name: string, worktree: string|null, label: string }} Project   from core/project.js */
/** @typedef {{ text: string, mood: Mood|null, cwd: string, project: Project, source: Source, at: number,
 *    session: string, chat: string, isBox: boolean, stays: boolean, isBack: boolean }} Speech */
MOODS; createSpeech({ text, mood = null, cwd, source, at }) -> Speech
secondsOf(speech); tidy(text, max = 180); graphemes(text) -> string[]; isChat(id)
speechFromSayFile(contents, at, sessionFolder = () => null) -> Speech|null
messageFor(speech, answer, persona) -> string
isSettled(speech, session, at) -> boolean
class SpeechQueue { isEmpty; add(speech); answered(session, at); next(now) -> Speech|null; hasNews(shown);
                    drop(speech); dropNotices(session); dropOpeners(); dropAll(source); putBack(shown) }

// core/text.js              shared by speech.js and persona.js, which export these too
graphemes(text); tidy(text, max = 180); fill(line, { slot: value })

// core/labels.js
LABELS = { en: Labels, th: Labels }
/** @typedef {'window'|'settings'|'position'|'chats'|'answers'} Need   what the pet needs from Orca */

// core/persona.js
/** @typedef {{ id, name, language: 'en'|'th', lines: Lines, chatsPerDay: number, words: Record<string, string>, voice?: Record<string, string[]> }} Persona */
readPersona(json: string) -> Persona          // throws PersonaError; the message names the field
labelsOf(persona) -> Labels;  recordings(persona) -> { file: string, text: string }[];  fill(line, { slot: value })

// core/lines.js             the lines a character leaves out; {name} is filled in by readPersona
LINES = { en: Lines, th: Lines }

// core/project.js
projectOf(folder, home = os.homedir()) -> Project

// core/stop.js
/** @typedef {{ kind: 'finished'|'question'|'plan'|'trouble', question: string, session: string, call: string|null,
 *    cwd: string, at: number, tookMs: number|null }} Stop */
/** @typedef {{ type: 'stopped', stop: Stop } | { type: 'replied', session: string, calls: string[], at: number }} Happening */
needsAnswer(stop); speechFor(stop, persona) -> Speech
canIgnore(speech) -> boolean                  // it is about a question that would come up again
class OpenQuestions { isEmpty; add(stop); contains(session); replied(session, calls) -> boolean; ignore(session); isDue(now);
                      reminder(now, persona) -> { speech: Speech, level: number }|null; open(now, persona, shown) -> Speech|null }

// core/chat-times.js        when the pet starts a chat by itself
/** @typedef {{ day: string, count: number, nextAt: number }} ChatDay */
class ChatTimes({ saved: { chatDay: ChatDay|null }, random }) { isDue(now, perDay); started(now, perDay); failed(now) }

// core/workday.js           what the agents did lately, in memory
class Workday { goesOn(session, at); stopped(stop); isQuiet(now) -> boolean; summary(now) -> string[] }   // of the last 12 hours

// core/mind.js              what the pet is told when it thinks for itself
systemPrompt(persona, manner) -> string;  openerPrompt({ now, work, topic, lately }) -> string
/** @typedef {{ who: 'pet'|'owner', text: string }} Said */
replyPrompt({ now, work, talk: Said[] }) -> string;  readThought(answer) -> { mood: Mood|null, text: string }|null

// core/transcript.js        a `line` is one line of a session file, as a string
claudeFolder(head, home) -> string|null;  claudeNews(line, folder, now) -> Happening|null
/** @typedef {{ id: string, cwd: string, isSubagent: boolean }} CodexSession */
codexSession(firstLine) -> CodexSession|null;  codexNews(line, session, now) -> Happening|null;  questionAtEnd(reply) -> string|null

// core/leveldb.js           one key in the files of Chromium's Local Storage; throws for a table it cannot read
latestInLog(buffer, keyEnd) -> { sequence, value: Buffer|null }|null;  latestInTable(buffer, keyEnd) -> the same

// core/pet-position.js      what Orca stores there
POSITION_KEY;  positionIn(value) -> { x, y }|null

// core/placement.js
/** @typedef {{ x: number, y: number, size: number, visible: boolean, zoom: number }} PetState */
petRect(window: Rect, pet: PetState) -> Rect
layout(window: Rect, pet: Rect, bubble: { width, height }) -> { x, y, tailX, tailUp }
spriteRect(pet: Rect) -> Rect               // the part of the box that takes clicks

// core/touch.js             the owner clicks the pet or drags it
/** @typedef {{ presses: number, moves: number, isDown: boolean }} Button */
class Presses { look(isDown, wasPressed = false) -> Button }   // for Windows and Linux, which do not count presses themselves
class Touches { isHeld; isDragging;
                look({ now, pointer, button, grab }) -> { kind: 'poked', place } | { kind: 'dragging'|'dragged', place, by: { x, y } } | null }

// system/paths.js           all from os.homedir(), APPDATA, XDG_CONFIG_HOME, TEMP at call time, so tests can move them
orcaData(); mailbox(id); claudeProjects(); codexSessions()

// system/orca-window.js
/** @typedef {{ window: Rect, above: Rect[], pid: number, exe: string }} OrcaWindow
 *    window: the page's area, without a title bar that is not part of the page. above: other apps' windows in front. */
createOrcaWindows({ toDip = (rect) => rect }) -> {
  find() -> OrcaWindow|null                   // null: Orca is not running, minimised, on another desktop, or on its way to one
  canSee: boolean                             // read it after find(). false: Orca runs, but on Wayland nobody may look at windows
  running() -> { pid: number, exe: string }|null   // works even when canSee is false. Never Orca's copy in the background
  strangerAt(pid) -> string                   // the program there, when it is called like Orca and is none this app knows
  isDisplayAsleep() -> boolean
  focus() }                                   // hands the keyboard back to Orca

// system/orca-pet.js
/** @typedef {{ profile: string, values: Record<string, number|boolean> }} Known   the keys Orca's settings had, and what they said */
new OrcaPet({ windows, workArea: () => Rect, remembered: { get() -> {x,y}|null, set({x,y}) }, known: { get() -> Known|null, set(Known) } })
  .onScreen() -> { window: Rect, pet: Rect, exact: boolean }|null   // null: off, hidden or covered.
      // Without canSee, Orca is taken to fill the work area: exact is false.
  .moved(place, by: { x, y }) -> place      // the owner drags it or let it go; Orca's files say so some seconds later
  .check() -> Finding[]                     // settings, position

// system/orca-chat.js
new OrcaChat({ running: () => { pid, exe }|null })
  .idOfSession(session) -> string|null
  .check() -> Finding[]                     // chats, answers. Starts no program
  .tryCommand() -> Promise<Finding>         // answers, by asking the command. Sends nothing
  .send(text, chat, labels) -> Promise<{ kind: 'sent' } | { kind: 'blocked' } | { kind: 'refused', why: string } | { kind: 'unsure' }>

// system/orca-changes.js
/** @typedef {{ need: Need, state: 'ok'|'busy'|'changed', why: string|null }} Finding */
class Changed extends Error {}              // something is not where it was, or not what it was
findingOf(need, problem) -> Finding;  mustExist(file);  strangerIn(windows) -> { pid, exe }|null
new OrcaWatch({ windows, parts: { check() -> Finding[] }[] })
  .look() -> { version: string, lost: Need[] }|null   // every half minute. null: Orca is closed. lost: gone for good

// system/claude-cli.js
new ClaudeCli({ folder, system, findPath, patienceMs })   // ends Claude with its children: npm's claude.cmd, or a script of the owner's, runs it below itself
  .ask(prompt, signal) -> Promise<{ kind: 'said', text: string } | { kind: 'failed', why: string } | null>   // null: Claude Code is not installed

// system/listener.js
new Listener({ petId, heard(speech), happened(happening) }).start() / .stop()

// system/microphone.js
isMicrophoneOn() -> Promise<boolean>   // rejects when it cannot be told

// system/mouse.js
leftButton() -> Button|null                 // null: it cannot be told, as without an X server

// app/consent.js            the window that asks whether the pet may use Claude, and says what is sent then
new Consent({ persona, app, dialog, settingsFile, openHolder })
  .ask(times) -> Promise<boolean>       // times: chats a day it would start by itself
  .tellUnsaved('off'|'chats') -> Promise<void>   // that Claude is off, or the number of chats, is not on the disk, and an earlier yes is
// openHolder: on macOS only. A message box without a window stops the app there, so this one hangs on a clear point

// app/pet-talk.js
new PetTalk({ persona, manner: string, voiceFolder: string|null }).start() / .stop() / .openMenu()
```

## Windows of its own

- **The bubble never takes the keyboard by itself.** On macOS and Windows its window may have the keyboard only while an answer is
  written. Electron cannot switch that on Linux, so there an answer is written in a second window. The first one is out of the window
  manager's hands (`focusable: false`): tiling ones leave it where it is, and a full-screen Orca does not cover it.
- **The one that is shown last goes first when the other one is drawn**, not before, so the line does not flicker.
- **A menu needs a window in front on Windows.** Windows tells an app about a click beside its menu only while the app is in front, so
  the gear's menu opens on a small clear window that has the keyboard until then.
- **A second start opens the menu.** GNOME shows no tray without an extension, and on Wayland there is no gear either.
- **✕ and "Ignore".** ✕ closes a line; a question that is still open comes back with the reminders. "Ignore" is on questions and
  reminders only, and forgets the question: no reminder, and a click on the pet does not bring it back.

## What a window manager does not say

- **Desktops on Linux.** `_NET_CURRENT_DESKTOP` is one number. i3 and others like it have a desktop for each monitor, so there a window
  counts as shown when the X server says it is viewable. GNOME and KDE keep windows of other desktops mapped, so there it does not.
- **NVIDIA's own driver under X11** leaves `dpms` in `/sys/class/drm` at `Off`. Its outputs are left out.
- **Idle time on Wayland** counts only what happens over X windows. For reminders only a locked screen or a dark display means that
  nobody is there. To start a chat, which costs something, it still has to say that the owner is active.
- **Spaces on macOS.** While a full-screen window slides in or out, its place is that of no display and changes at every look. `find()`
  is null for that moment.
- **Clear windows on macOS.** Whether clicks go through a floating window cannot be asked without a permission. One that fills most of a
  display, or has an alpha of 0, is taken for a clear one.

## The mailbox

`<id>-say` writes `<epoch>-<pid>.say` into a folder only the owner can write to: `/tmp/<id>-pet-<uid>` (mode 0700) on macOS and
Linux, `%TEMP%\<id>-pet` on Windows. Six parts, one per line: the shell's folder, the Claude or Codex session id, the Orca
chat id, the mood, `keep` or nothing, then the text to the end of the file. It is written under another name and renamed, so
the app never reads half a file.

The app touches `alive` in the same folder every 30 seconds, with its process number inside. No folder, or an `alive` older than
five minutes, means the app is closed: the command says so and exits 0. The installer uses the number to end an app whose folder
was deleted while it ran.

## What the agents are told

`agent/rules.md` with the character's `persona.md`, its system prompt, as the last part. The rules before it say what the prompt may
change and what always holds, and that it is about the bubble only. The prompt goes in unread and unchanged, so it has to come last:
a heading in it would otherwise take in the rules after it.

`SETUP.md` is for the agent of somebody who has only the link. Its examples are checked by `test/setup-install.test.js`.

## The pet's own chat

A line with the source `own` was thought up by the pet and not by an agent at work. Its answer goes to `mind.ask` and not to a chat
in Orca. Choices worth knowing:

- **Nothing without consent.** `settings.mayAskClaude` is null until the owner was asked, and `#think`, the one place that calls
  `mind.ask`, does nothing unless it is true. Until then the menu shows "Never", whatever the character or an earlier version chose.
  The menu asks in a window at once. A character's `chatsPerDay` asks in the bubble first, because a window out of nowhere would take
  the keyboard; closing that bubble is a no, a break is not. The words are in `core/labels.js` and not in the character's lines, so a
  character from somebody else cannot change them. A yes also stores the number of chats the window named, in the same write, so neither
  a character nor a full disk can raise it later. A no in the menu ends a chat that is open and calls off what Claude was just asked
  (`signal`).
- **A choice that cannot be saved.** A no, or another number of chats a day, leaves a yes to something else in the file. That yes is then
  overwritten in place with `null`, which needs no new file and no room and leaves the other choices alone; after a restart the owner is
  asked again. When even that fails, a window tells them which choice may come back. At the start a yes counts only when the settings
  can be written, because a no could not be kept either.
- **What Claude Code adds.** Safe mode or not, each request also carries its working folder, the system and the shell (seen with
  2.1.355 against a stand-in server). The folder is in the owner's home and so has their user name in it. The window says so.
- **Claude Code as a command**, not a chat in Orca and not an API: the owner has logged in already, and nothing shows up in their
  list of chats. `--no-session-persistence` also keeps the listener from taking the pet's own thinking for an agent that has
  finished.
- **No tools, and nothing of the owner's setup**: their CLAUDE.md tells agents to speak through the pet, and hooks are for work.
  `--tools ""` and `--safe-mode` see to that. An older version that does not know them answers with an error.
- **Not Codex.** With every switch we found, `codex exec` 0.179 could still edit files, start agents and use the owner's ChatGPT
  connectors, and it always read `~/.codex/AGENTS.md`. A line about tea is not worth that.
- **Failures are counted**, three a day at most: one that came to nothing can have used some of the plan all the same.
- **What was typed never reaches a command line.** Prompts go through standard input and the system prompt through a file, because
  on Windows Claude can be a `.cmd` file.
- **Two silences.** A chat the owner began, or switched on just now, says why it failed. One the pet wanted to start does not.

## Orca's updates

Orca has no interface for its pet, so an update can move anything this app reads. `OrcaWatch` looks at all of it every half minute.

- **Busy or changed.** An error of SQLite about a table or column, a file that is gone and a key that is missing are a change; a lock
  is not. Either has to last: four looks in a row for a change, twenty for a lock, because Orca may rebuild its files after an update.
  Nothing counts while Orca is closed, and a new process number starts the count again.
- **A key that is not there.** Orca writes `petSize` and `petVisible` only once the owner has changed them, and the place of the pet
  only once it was moved. So a key is missed only after it was there: `orcaKnown` and `petPosition` in the settings remember it, also
  over a restart, and `check-orca.js` reads them there. Until the app is updated the last values hold.
- **Not by searching Orca's program for the names.** Orca goes on reading names it has given up (`sidekick-overlay-position`), so an
  old name that is still in there says nothing.
- **What cannot be seen.** Should Orca store the pet's place under a new name and leave the old one behind, the old place still reads
  well. The bubble is then beside the pet, and nothing here notices.
- **Telling the owner.** Once for each version of Orca and each thing that is lost, in a bubble that stays; `orcaTold` is saved when it
  was on the screen. After five minutes in which nobody could see it, a message of the system says it instead. The version is the time and
  size of Orca's program: it changes with every update and needs no other file. The menu has a line about it for as long as it lasts.
- **Without `places` in the answer of `orca agent show`** nothing is sent: a question might be open, and the answer would wait behind it.
- **A new process.** What was known about processes, the tables read and a drag that was not written down yet go with the old one.

## Installed files

| | macOS | Windows | Linux |
| --- | --- | --- | --- |
| App | `~/Applications/<Name> Pet Talk.app` | `%LOCALAPPDATA%\Programs\<id>-pet-talk\` + Start menu | `~/.local/share/<id>-pet-talk/` + `.desktop` file |
| Command | `~/.local/bin/<id>-say` | `%USERPROFILE%\.local\bin\<id>-say` (sh) and `.cmd` | `~/.local/bin/<id>-say` |
| Rules | `~/.claude/<id>-pet.md` and an import line in `~/.claude/CLAUDE.md`; a marked block in `~/.codex/AGENTS.md` | same | same |
| Settings | Electron's `userData`, `<appData>/<id>-pet-talk/settings.json`: `quiet`, `aloud`, `petPosition`, `chatsPerDay`, `chatDay`, `mayAskClaude`, `orcaKnown`, `orcaTold`; and `mind/system.md`, the prompt of the pet's own chats | same | same |

One pet at a time. `install.js` with another one stops before it builds or changes anything, because taking a pet out deletes its
settings; `--replace` says that this is wanted.

The character travels inside the app: `character.json`, `persona.md` and `voice/` in `<resources>/character/`. The app answers a
second start with `--quit` by closing, which is how the installer stops it. Any other second start opens the menu.
