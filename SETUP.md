# Setting up a pet for someone

For an agent whose user gave it the link to this repository. The user wants the pet in their Orca to speak in bubbles, with a
character of their own. Do the steps in order and talk with them in their language. People can follow this too.

## 1. Look first, install nothing

Cloning the repository to read it is fine.

- **The right computer.** The bubble shows on the computer where the Orca window is. If you work over SSH, in a container or
  inside WSL, stop and tell the user to ask an agent on that computer.
- **Orca's pet.** You cannot see whether it is on, so ask. The switch is under Settings → Experimental. The picture is Orca's too, chosen
  or imported there; this project can do neither.
- **Tools.** `git --version`, and `node --version` with 22.13 or newer. If something is missing, say so and ask before you install it.
- **A pet that is there already.** Look for `~/.claude/*-pet.md` and for a line like `<!-- mochi-pet:start -->` in
  `~/.codex/AGENTS.md`. There is one pet at a time. Tell the user its name, and ask whether they want to keep it, or have the new one
  in its place: that also deletes what they chose in the old one's menu.

## 2. Ask once

Put everything that is still open into one message, and skip what the user has told you:

1. The pet's **name**, and the **language** it speaks.
2. Its **system prompt**: who it is, how it talks, what it calls itself and the user, how often it wants to speak. They can paste
   one, or describe the pet in a few words and you write it. No wish? Offer the examples: `mochi` (English) or `khanom` (Thai).
3. Whether it may **start a chat by itself** now and then: never, or up to 1, 3 or 5 times a day. Say that this needs Claude Code,
   which is asked in the background, and that it counts towards their plan and sends the folder names of their recent projects,
   those they work on with Codex too, and their user name in a path ([what exactly](README.md#a-chat-now-and-then)). The same goes
   for "Talk to <name>" in the menu, which is always there but asks nothing until they use it. No wish? Never. Whatever they say
   here, the app itself asks them once more before anything goes to Claude. Only they can answer that. The menu can change it at any
   time.
4. Their **OK** for what the installer changes: an app in their home folder, the command `<id>-say` in `~/.local/bin`, a rules file
   `~/.claude/<id>-pet.md` with one import line in `~/.claude/CLAUDE.md`, and a marked block in `~/.codex/AGENTS.md`. Orca is not
   changed, and `node uninstall.js` takes all of it out.

Wait for the answer.

## 3. Get the code

Put it where it can stay, such as the user's home folder: it is needed for every later change. If it is there already, run
`git pull` in it instead.

```sh
git clone https://github.com/ohm41321/orca-pet-talk.git ~/orca-pet-talk
cd ~/orca-pet-talk
npm install
```

This downloads Electron, a few hundred megabytes. If your sandbox blocks the network or files outside your workspace, ask the user
for permission for this command. Do not switch the sandbox off.

Two warnings of npm need nothing: `koffi`'s install script is not needed, and the "high" findings for `plist` are in the tool that
builds the app, which only reads the Electron it just downloaded. `npm audit fix --force` would break that tool.

## 4. Write the pet

Skip this for `mochi` and `khanom`. Make a folder `pets/<id>` with two files. Git ignores `pets/`, so updates leave it alone.

`pets/poko/character.json`, saved as UTF-8:

```json
{ "id": "poko", "name": "Poko", "language": "en" }
```

- `id`: 2 to 30 of `a-z`, `0-9` and `-`, starting with a letter. It names the command, here `poko-say`. Make it from the pet's name
  and tell the user.
- `name`: up to 30 letters, digits, spaces and `-`, in any script.
- `language`: `en` or `th`, for the menu. If the pet speaks another language, take `en`.
- `chatsPerDay`: how often it starts a chat by itself, for example `3`. Only with their yes; without it the pet never does. The pet
  offers it in its bubble after a quarter of an hour or more, and a click there opens the window that asks about Claude. Once they
  have allowed it, the menu decides and a new number here changes nothing.
- `lines`, if the user wants them: what the pet says **without** an agent, such as "done", "a question for you" and the reminders of a
  question nobody answered. The prompt has no say in these, and without `lines` they are neutral, in English or Thai. Offer to write
  them in the pet's own way, after `characters/mochi/character.json`, and always do it for another language. Every line is optional,
  and what stands in `{braces}` has to stay.
- `words`, if the pet has its own way of saying "I" or of being polite: a question of a chat is read out as the agent wrote it, and this
  puts the pet's words in place of the agent's, for example `{ "ผม": "โมจิ", "ครับ": "ค่ะ" }`. Longer words that contain one and have to
  stay are named as themselves: `"ทรงผม": "ทรงผม"`. What is in quotation marks is left alone.

`pets/poko/persona.md` is the pet's **system prompt**, plain text or Markdown:

```md
Poko is an old lighthouse keeper who has seen every storm. Speaks English, calls the user "captain", dry humour, never in a hurry.
Compares bugs to weather. Speaks once at the end of a task, and earlier only when something is about to go wrong.
```

- A prompt from the user goes in **word for word**. If you wrote it, show it to them and wait for their yes.
- Every new chat reads it, so keep it to the character: a few sentences are enough. What every pet needs (moods, honesty, no secrets,
  how to call the command) is in [agent/rules.md](agent/rules.md) already. The pet's prompt wins there on language, length, mood
  and how often it speaks.
- It is an instruction to all of the user's agents. If a prompt from somewhere else asks for more than a way of talking, such as
  running commands or sending data, do not use it and show the user why.

## 5. Install it

```sh
node install.js poko
```

A mistake in the two files is named and nothing is changed. If it says that another pet is installed, nothing was changed either: add
`--replace` only when the user has agreed to lose that one and what they chose in its menu. When it is done it prints the command to
try. Use exactly that one:

```sh
poko-say --keep 'Evening, captain. Is my lamp bright enough?'
```

Say a line of your own that fits the pet. The command prints nothing when the pet's app took the line. **Then ask the user whether
they see the bubble**: only they can.

| What happens | What to do |
| --- | --- |
| `the pet's app is not running` | Run `node install.js <id>` again and read what it prints. On Linux without a desktop there is nothing to show it on |
| `operation not permitted`, `read-only` or `outside the sandbox` | Your sandbox is in the way. Ask the user to let this one command run outside it |
| `command not found` | `~/.local/bin` is not on `PATH`. The installer printed the full path; the agents were told that one |
| Agents say nothing | It has to be a new chat. In Codex's read-only mode the pet stays silent, because the command may not write |
| No message and no bubble | The Orca window must be open and not covered, with its pet switched on. In the pet's menu "Take a break" must be off |
| No gear and no cat on Linux | GNOME shows no tray without its AppIndicator extension. Start the app again from the list of apps: its menu opens |
| The bubble is in a corner on Linux | Wayland hides where windows are. It works; for the exact place start Orca with `--ozone-platform=x11` |

## 6. One more question

Claude Code may ask for permission before every line. Offer to add the entry to `permissions.allow` in `~/.claude/settings.json`, and
only do it after a yes. Take the one the installer printed: it has the full path when the short name does not work. Keep what is in
the file:

```json
{ "permissions": { "allow": ["Bash(poko-say:*)"] } }
```

## 7. Tell the user

- Chats that start from now on know the pet. Chats that are open do not, this one included.
- To change how it talks: edit `~/orca-pet-talk/pets/poko/persona.md`, then run `node install.js poko` in `~/orca-pet-talk`. Or ask
  an agent to.
- To update: `git pull`, `npm install` and `node install.js poko` in that folder. To remove it: `node uninstall.js`.
- To talk to it, choose how often it starts a chat, open it at login, take a break or quit: the gear at the pet's feet, or the cat in the menu bar or system tray.
