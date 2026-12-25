# Orca Pet Talk

[![test](https://github.com/ohm41321/orca-pet-talk/actions/workflows/test.yml/badge.svg)](https://github.com/ohm41321/orca-pet-talk/actions/workflows/test.yml)
[![release](https://img.shields.io/github/v/release/ohm41321/orca-pet-talk?color=1c2145&sort=semver)](https://github.com/ohm41321/orca-pet-talk/releases/latest)
![macOS, Windows, Linux](https://img.shields.io/badge/macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-1c2145)
[![MIT](https://img.shields.io/badge/license-MIT-1c2145)](LICENSE)

[ภาษาไทย](README.th.md)

**Your pet in [Orca](https://github.com/stablyai/orca) gets a voice of its own.** While Claude Code or Codex works for you, the pet
says what it thinks in a speech bubble, and you can answer right in it.

![Mochi, a pet in Orca, worries in its bubble: "Those photos have no backup. Shall we really delete them?" The owner clicks the bubble and types "Keep them in the archive!". The answer arrives in the chat, the agent moves the photos, and Mochi says: "Phew. I was about to hide them under my shirt."](docs/demo.gif)

*Orca, Claude Code and this app, recorded on Linux. The agent's words were scripted for the recording, and the waiting is cut out.*

- **Thoughts, not reports.** A hunch, a worry, a joke: something to smile at, and a feeling for how the work is going.
- **Question reminders.** When the app detects a question in your agent's chat, it reminds you if you haven't answered.
- **Answer where you look.** Click the bubble, type, Enter. It goes to the chat that asked.
- **Your character.** A name and a few sentences are enough. English and Thai examples are included.
- **No extra model.** The words come from the agent that is already working. Orca is not modified, and nothing else leaves your
  machine, unless you [talk to the pet or let it start a chat](#a-chat-now-and-then).

**Are you an agent, asked to set this up? Follow [SETUP.md](https://raw.githubusercontent.com/ohm41321/orca-pet-talk/main/SETUP.md).**

*An unofficial companion. Not made by or affiliated with Orca's makers.*

## Install

You need [Orca](https://github.com/stablyai/orca) with its pet switched on (Settings → Experimental) and
[Node.js](https://nodejs.org) 22.13 or newer.

### Let your agent do it

Paste this into a Claude Code or Codex chat on the computer Orca runs on:

```text
Set up my Orca pet with https://github.com/ohm41321/orca-pet-talk and follow its SETUP.md.
My pet: <its name, the language it speaks, and its system prompt, or a few words about what it is like>
```

Leave the second line out and the agent asks you. It tells you what it is going to change before it does.

### Or do it yourself

```sh
git clone https://github.com/ohm41321/orca-pet-talk.git
cd orca-pet-talk
npm install
```

Then install **one** pet. Mochi speaks English:

```sh
node install.js mochi
```

Khanom speaks Thai, and the command is then `khanom-say`:

```sh
node install.js khanom
```

The same commands work on macOS, Windows and Linux. Chats started from now on know the pet. Try it, here with Mochi:

```sh
mochi-say 'Hello!'
mochi-say --mood shocked --keep 'Which one should I delete?'
```

If the command is not found, `~/.local/bin` is not on your `PATH`; the installer prints the full path to use instead.
To [update, change or remove it](#update-change-or-remove), see below.

## What it does

![Six bubbles, one for each mood: happy, sulky, shocked, thinking, worried, curious](docs/moods.png)

- **Six moods.** `happy` `sulky` `shocked` `thinking` `worried` `curious`: the agent picks one that fits, and it colours the bubble.
- **Important things stay.** A question, trouble, a reminder, the pet's own chat and any line with `--keep` stay until you answer
  or press ✕. Other lines go after 8 to 25 seconds, depending on their length.
- **Not worth an answer?** "Ignore" on a question ends its reminders for good. ✕ only closes it for now.
- **Answers go to the chat that spoke.** A busy chat reads yours after its current turn. A question with buttons has to be answered in
  the chat itself.
- **Reminders.** A question the app finds in your agent's chat comes back while you have not answered it: after 10 minutes, then
  after 15, 20 and 30 more. Reminders wait while you are away. What the pet asks in its own words is not repeated.
- **Talk to it.** "Talk to Mochi" in the menu opens a chat with the pet itself. It can also start one, if you switch that on.
- **It feels your hand.** Click the pet, and it brings back the newest question you have not answered; click again for the one before
  it. Questions can be opened like that for a day. With no other one open, and for a drag, it says one of its `poked` or `dragged`
  lines; what was on screen comes back after that. While you drag it, the bubble stays on its head.
- **One menu.** Point at the pet and click the gear at its feet, or use the cat in the menu bar or system tray: a chat, a test
  line, a break, open at login, and the voice if you have added one. No gear and no cat, as on GNOME with Wayland? Start the app again
  from the list of apps, and the menu opens.

## Your own pet, with your own system prompt

Make a folder in `pets/` with two files. Git ignores it, so an update leaves your pet alone.

`pets/poko/character.json` says what it is called. `id` names the command, here `poko-say`; `language` is that of the menu, `en` or `th`:

```json
{ "id": "poko", "name": "Poko", "language": "en" }
```

`pets/poko/persona.md` is its **system prompt**. Write whatever you like:

```md
Poko is an old lighthouse keeper who has seen every storm. Speaks English, calls me "captain", dry humour, never in a hurry.
Compares bugs to weather. Speaks once at the end of a task, and earlier only when something is about to go wrong.
```

Then run `node install.js poko`, now and after every change. New chats know the change; open ones keep the old character.

Your prompt goes to the agents word for word, after the rules every pet shares ([agent/rules.md](agent/rules.md)). It wins over them on
language, length, mood and how often the pet speaks. A few rules stay whatever it says: no success before it was checked, no
secrets in the bubble. It holds for the bubble only, so your agent's work and its replies do not turn into a lighthouse keeper's.
Every chat reads it, so a few sentences are better than a few pages.

The pet's own chats use the same prompt.

Some lines come from the app and not from an agent: "done", "a question for you", the reminders. The prompt does not change them. Add
`lines` to `character.json` for your own, as in `characters/mochi`; words in `{braces}` are filled in. The installer names every
mistake.

A question is read out in the agent's own words. If your pet would never say some of them, `words` puts others in their place, as in
`characters/khanom`: `"words": { "ผม": "ขนม" }`. A Thai word is found inside longer ones too, so name those that have to stay as
themselves: `"ทรงผม": "ทรงผม"`.

The picture is Orca's: choose or import a pet there. This project comes with no pet picture, no voice and no voice model. Bring
your own, and only ones you may use.

### A voice, if you want one

The pet is silent until you give it recordings. Any program that turns a line into a sound file will do, including a script around
your own voice model:

```sh
node make-voice.js mochi 'say -o "$OUT" "$LINE"'     # macOS's own voice, as an example
node install.js mochi                                # then switch "Voice" on in the menu
```

The command runs once per fixed line, with the text in `LINE` and the file to write in `OUT` (on Windows write `!LINE!` and `!OUT!`).
You can also put recordings into the
character's `voice/` folder by hand (`finished-1.m4a`, `question-1.mp3`, `reminder-1.wav`, ...). The pet keeps quiet while an app
uses the microphone, while the screen is locked, and after half an hour without a touch of mouse or keyboard (on Wayland nobody tells
it about that half hour).

## A chat now and then

Choose under "Starts a chat by itself" in the menu how often it may: never, or up to 1, 3 or 5 times a day. **It is off until you
choose.** When you switch it on, the first line comes right away, so you see what you get. "Talk to Mochi" works either way.

**The first time, a window asks whether the pet may use Claude**, and says what is sent and that it counts towards your plan. Nothing
goes to Claude before you allow it, also when a character comes with chats switched on: then the pet asks in its bubble first. After a
no it does not ask again by itself. "Chats may use Claude" in the menu changes your answer at any time. Once it is off,
nothing new is asked, and an answer that was still on its way is not shown.

- It picks a moment when you are at the computer, no agent is working, nothing waits for your answer, and no app uses the
  microphone. The chats of a day are hours apart, and one you do not answer is not followed by another. "Take a break" stops them.
- Answer in the bubble and it answers back. It remembers the chat until you close the bubble, and nothing after that.
- It has no tools: it cannot see your screen, files or chats, and cannot do any work.

This part needs Claude Code; everything else also works with Codex alone. For each line of such a chat, whoever began it, the app
asks Claude in the background, **with the account you are logged in with, so it counts towards your plan**: its Sonnet model, less
than a thousand tokens a line. API keys in the environment are not used. No chat appears in Orca and no session is saved. What is
sent: the pet's system prompt, the time, this chat, the last few openers, and for the projects of the last twelve hours their
folder names, how many replies were finished or failed, and when. **Projects you work on with Codex are among them**, so their folder
names go to Claude too. Claude Code itself adds the path of the app's folder, which has your user name in it, your system and your
shell. If Claude does not answer, the pet tries again an hour later, at most three times a day.

`"chatsPerDay": 3` in a `character.json` asks for this from the start: the pet offers it, and it begins once you allow it. From then on
the menu decides, also when the number in the file changes.

## Systems

| | Bubble sits on the pet | Notes |
| --- | --- | --- |
| macOS | yes | No special permission needed |
| Windows 10 and 11 | yes | Agents inside WSL cannot reach the pet |
| Linux, X11 | yes | See-through corners need a compositor, which every common desktop has |
| Linux, Wayland | in the corner | Wayland hides where other windows are, so the pet does not feel a click or a drag either. Start Orca with `--ozone-platform=x11` for both |

Every change is tested on all three systems next to the newest real Orca, and again every week, because Orca has no interface for
its pet: this app reads the pet's place and size from Orca's own files. **An Orca update can change them.** The pet then
goes by what it last knew, and tells you once what no longer works until this app is updated. To look for yourself, open Orca and run
this in the folder of this project. It only reads, and sends nothing to your chats:

```sh
node check-orca.js
```

Each line says `OK`, `CHANGED` or `NOT CHECKED`. The exit code is 0 when all is well, 1 when something has changed, and 2 when not
everything could be checked, for example because Orca is closed or minimised.

One thing no test can see: the window that asks about Claude has been looked at by a person on macOS only. If you use Windows or
Linux, [tell us how it looks](https://github.com/ohm41321/orca-pet-talk/issues).

## Update, change or remove

### Update

In the same folder:

```sh
git pull
npm install
```

Then install the pet you have again: `node install.js mochi`, `node install.js khanom`, or the name of your own. Your choices in its
menu stay as they are, and so does opening at login.

### Change to another pet

There is one pet at a time. With another name than that of the pet you have, the installer stops, changes nothing and tells you which
one is there. To take it out for the new one, together with **what you chose in its menu**, add `--replace`:

```sh
node install.js khanom --replace
```

Files in `pets/` and `characters/` are never deleted.

### Remove

```sh
node uninstall.js
```

It takes out everything the installer added, and what you chose in the pet's menu.

## What the installer changes

| | macOS | Windows | Linux |
| --- | --- | --- | --- |
| App | `~/Applications/Mochi Pet Talk.app` | `%LOCALAPPDATA%\Programs\mochi-pet-talk` | `~/.local/share/mochi-pet-talk` |
| Command | `~/.local/bin/mochi-say` | `%USERPROFILE%\.local\bin\mochi-say` | `~/.local/bin/mochi-say` |

On every system it also writes `~/.claude/mochi-pet.md` with one import line in `~/.claude/CLAUDE.md`, and a marked block in
`~/.codex/AGENTS.md`.

If Claude asks for permission before every line, allow the command in `~/.claude/settings.json`:

```json
{ "permissions": { "allow": ["Bash(mochi-say:*)"] } }
```

## How it works

- The say command drops a small file into a folder only you can write to. The app shows it and deletes it. With the app closed the
  command prints a note and exits 0, so a silent pet never breaks an agent's work.
- An agent that stops without a word gets one of the character's fixed lines, read from the session files in `~/.claude/projects`
  and `~/.codex/sessions`. A reply counts as a question when its last line asks something, in English or Thai.
- An answer goes through Orca's own command, `orca agent send`. Orca queues messages behind an open question or permission box,
  so an answer to such a chat is held back with a note.

[DESIGN.md](DESIGN.md) describes the modules. `npm test` runs the tests and `npm run check` the type check.

## Planned

- **A pet outside Orca's window.** Today the pet lives inside that window, so you only see it while Orca is in view. In the future
  it will float on your desktop and talk to you while you work in another app. This does not work yet, and there is no date for it.

## Join in

Something does not work, or you have an idea? [Open an issue](https://github.com/ohm41321/orca-pet-talk/issues). Fixes are welcome too.
And if you made a pet with a character worth meeting, show us its best line.

## License

[MIT](LICENSE)
