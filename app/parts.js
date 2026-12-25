// The real parts of the pet: windows, files, sounds and Orca.

import { app, dialog, powerMonitor, screen } from 'electron';
import { join } from 'node:path';
import { ChatTimes } from '../core/chat-times.js';
import { systemPrompt } from '../core/mind.js';
import { labelsOf } from '../core/persona.js';
import { ClaudeCli } from '../system/claude-cli.js';
import { isWayland } from '../system/linux.js';
import { Listener } from '../system/listener.js';
import { isMicrophoneOn } from '../system/microphone.js';
import { leftButton } from '../system/mouse.js';
import { OrcaChat } from '../system/orca-chat.js';
import { OrcaWatch } from '../system/orca-changes.js';
import { OrcaPet } from '../system/orca-pet.js';
import { createOrcaWindows } from '../system/orca-window.js';
import { BubbleWindow } from './bubble-window.js';
import { Consent } from './consent.js';
import { GearWindow } from './gear-window.js';
import { LoginItem } from './login-item.js';
import { openHolder } from './page.js';
import { PagePlayer } from './player.js';
import { Settings } from './settings.js';
import { PetTray } from './tray.js';
import { Voice } from './voice.js';

/** @import { Persona } from '../core/persona.js' */
/** @import { Rect } from '../core/placement.js' */
/** @import { Parts, PetTalk } from './pet-talk.js' */

/** Half an hour, because watching a video needs no hand on the mouse. */
const AWAY_SECONDS = 30 * 60;
/** To start a chat, the owner has to be at the desk right now. */
const PAUSED_SECONDS = 2 * 60;

/** @param {{ persona: Persona, manner: string, voiceFolder: string|null, petTalk: PetTalk }} options @returns {Parts} */
export function createParts({ persona, manner, voiceFolder, petTalk }) {
  const labels = labelsOf(persona);
  const name = `${persona.name} Pet Talk`;
  const menu = () => petTalk.menu();
  const windows = createOrcaWindows({ toDip });
  const settingsFile = join(app.getPath('userData'), 'settings.json');
  const settings = new Settings(settingsFile);

  /** @param {number} seconds without a touch of mouse or keyboard @param {string[]} [gone] */
  const isHere = (seconds, gone = ['idle', 'locked']) => !windows.isDisplayAsleep() && !gone.includes(powerMonitor.getSystemIdleState(seconds));

  const pet = new OrcaPet({
    windows,
    workArea: () => screen.getPrimaryDisplay().workArea,
    remembered: { get: () => settings.petPosition, set: (position) => (settings.petPosition = position) },
    known: { get: () => settings.orcaKnown, set: (known) => (settings.orcaKnown = known) },
  });
  const chat = new OrcaChat({ running: () => windows.running() });

  const parts = {
    settings,
    pet,
    chat,
    orca: new OrcaWatch({ windows, parts: [pet, chat] }),
    mind: new ClaudeCli({ folder: join(app.getPath('userData'), 'mind'), system: systemPrompt(persona, manner) }),
    consent: new Consent({ persona, app, dialog, settingsFile, openHolder: process.platform === 'darwin' ? openHolder : undefined }),
    listener: new Listener({
      petId: persona.id,
      heard: (speech) => petTalk.hear(speech),
      happened: (news) => petTalk.notice(news),
    }),
    bubble: new BubbleWindow({
      persona,
      focusOrca: () => windows.focus(),
      on: { click: () => petTalk.click(), close: () => petTalk.close(), ignore: () => petTalk.ignore(), send: (draft) => petTalk.send(draft) },
    }),
    gear: new GearWindow({ label: labels.settings, language: persona.language, menu }),
    tray: new PetTray({ name, menu }),
    voice: new Voice({ folder: voiceFolder, player: new PagePlayer(), isMicrophoneOn }),
    loginItem: new LoginItem({ persona, app, showError: (message) => dialog.showErrorBox(name, message) }),
    owner: {
      // A computer left on at night has nobody to remind. On Wayland the idle time comes from the X server beside it, which hears of
      // mouse and keyboard only over X windows: an owner who works anywhere else would seem to be gone.
      isHere: () => isHere(AWAY_SECONDS, isWayland() ? ['locked'] : undefined),
      // Also there: a chat costs something, so not knowing is a no.
      isActive: () => isHere(PAUSED_SECONDS),
      // Only a bubble is at stake here, so not knowing is no reason to stay silent for good.
      isInCall: () => isMicrophoneOn().catch(() => false),
      pointer: () => screen.getCursorScreenPoint(),
      button: leftButton,
    },
    clock: {
      now: Date.now,
      every: (/** @type {number} */ ms, /** @type {() => void} */ run) => {
        const timer = setInterval(run, ms);
        return () => clearInterval(timer);
      },
    },
    chatTimes: new ChatTimes({ saved: settings, random: Math.random }),
    random: Math.random,
    quit: () => app.quit(),
  };
  return parts;
}

/** From the pixels the system counts in to Electron's coordinates. macOS uses the same ones. @param {Rect} rect @returns {Rect} */
function toDip(rect) {
  const { x, y, width, height } = rect;
  if (process.platform === 'win32') return screen.screenToDipRect(null, rect);
  if (process.platform !== 'linux') return rect;
  const from = screen.screenToDipPoint({ x, y });
  const to = screen.screenToDipPoint({ x: x + width, y: y + height });
  return { ...from, width: to.x - from.x, height: to.y - from.y };
}
