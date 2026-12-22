// The pet: what it hears, when it speaks, and where an answer goes. No Electron in here, so that tests run in plain Node.

import { fill, labelsOf } from '../core/persona.js';
import { createSpeech, isSettled, messageFor, secondsOf, SpeechQueue, tidy } from '../core/speech.js';
import { needsAnswer, OpenQuestions, speechFor } from '../core/stop.js';

/** @import { Labels } from '../core/labels.js' */
/** @import { Persona } from '../core/persona.js' */
/** @import { Rect } from '../core/placement.js' */
/** @import { Speech } from '../core/speech.js' */
/** @import { Happening, Stop } from '../core/stop.js' */

/** Where the pet is. `exact` is false where nobody may look at other windows, and the place is a guess.
 * @typedef {{ window: Rect, pet: Rect, exact: boolean }} Place */

/** @typedef {{ kind: 'sent' } | { kind: 'blocked' } | { kind: 'refused', why: string } | { kind: 'unsure' }} Outcome */

/** `failed`: the answer did not arrive. What was written stays in the field.
 * @typedef {'closed'|'writing'|'sending'|'failed'} Answer */

/** @typedef {'finished'|'question'|'trouble'|'reminder'|'hello'} VoiceLine */

/** @typedef {{ label?: string, type?: 'checkbox'|'separator', checked?: boolean, click?: () => void }} MenuEntry */

/**
 * What the pet works with. `parts.js` makes the real ones, tests bring their own.
 * - `bubble.bounds`: null until it is drawn and on the screen.
 * - `bubble.isBusy`: the keyboard is in the field, or there is something written in it.
 * - `owner.isHere`: someone can see and hear the pet.
 * @typedef {{
 *   pet: { onScreen(): Place|null },
 *   chat: { idOfSession(session: string): string|null, send(text: string, chat: string, labels: Labels): Promise<Outcome> },
 *   listener: { start(): void, stop(): void },
 *   bubble: { readonly bounds: Rect|null, readonly isBusy: boolean, say(speech: Speech, canAnswer: boolean): void,
 *     answer(answer: Answer, why?: string): void, place(place: Place): void, show(): void, hide(): void, destroy(): void },
 *   gear: { readonly isVisible: boolean, show(pet: Rect): void, hide(): void, destroy(): void },
 *   tray: { refresh(): void, destroy(): void },
 *   voice: { readonly hasLines: boolean, isFree(): Promise<boolean>, say(line: VoiceLine, level?: number): void, stop(): void },
 *   settings: { quiet: boolean, aloud: boolean },
 *   loginItem: { readonly isAvailable: boolean, isOn: boolean },
 *   owner: { isHere(): boolean, pointer(): { x: number, y: number } },
 *   clock: { now(): number, every(ms: number, run: () => void): () => void },
 *   quit(): void,
 * }} Parts
 */

/** `chat` is where an answer goes, null when it cannot be given here.
 * @typedef {{ speech: Speech, chat: string|null, leftMs: number, answer: Answer }} Speaking */

const TICK_MS = 250;
/** A pointer that rests this long is not reading any more. */
const POINTER_RESTS_MS = 3_000;
const PET_LOOK_MS = 3_000;
const MICROPHONE_LOOK_MS = 5_000;
/** A quick reply in a chat the owner is watching is not worth a voice. */
const LONG_TURN_MS = 60_000;

export class PetTalk {
  #persona;
  #labels;
  #voiceFolder;
  /** Set by `start`. @type {Parts} */
  #parts;
  #queue = new SpeechQueue();
  #questions = new OpenQuestions();
  /** When the owner last wrote to each session. @type {Map<string, number>} */
  #turns = new Map();
  /** @type {Speaking|null} */
  #speaking = null;
  #pointer = { x: 0, y: 0, movedAt: -Infinity };
  /** Where the pet was when the pointer last came near. @type {{ rect: Rect|null, at: number }} */
  #petSeen = { rect: null, at: -Infinity };
  #microphoneAskedAt = -Infinity;
  /** @type {() => void} */
  #stopTicking = () => {};

  /** @param {{ persona: Persona, voiceFolder?: string|null, parts?: Parts }} options */
  constructor({ persona, voiceFolder = null, parts }) {
    this.#persona = persona;
    this.#labels = labelsOf(persona);
    this.#voiceFolder = voiceFolder;
    this.#parts = /** @type {Parts} */ (parts);
  }

  async start() {
    // Loaded here and not at the top, because plain Node cannot import Electron.
    this.#parts ??= (await import('./parts.js')).createParts({ persona: this.#persona, voiceFolder: this.#voiceFolder, petTalk: this });
    this.#parts.tray.refresh();
    this.#parts.listener.start();
    this.#stopTicking = this.#parts.clock.every(TICK_MS, () => this.#tick());
  }

  stop() {
    this.#stopTicking();
    if (!this.#parts) return;
    const { listener, voice, bubble, gear, tray } = this.#parts;
    listener.stop();
    voice.stop();
    for (const part of [bubble, gear, tray]) part.destroy();
  }

  // What the agents do

  /** @param {Speech} speech */
  hear(speech) {
    if (!this.#parts.settings.quiet) this.#queue.add(speech);
  }

  /** @param {Happening} news */
  notice(news) {
    if (news.type === 'replied') this.#replied(news);
    else this.#stopped(news.stop);
  }

  /** @param {{ session: string, calls: string[], at: number }} reply */
  #replied({ session, calls, at }) {
    const isMessage = calls.length === 0;
    if (isMessage) this.#turns.set(session, at);
    const endedQuestion = this.#questions.replied(session, calls);
    if (!endedQuestion && !isMessage) return;
    this.#queue.answered(session, at);
    if (!this.#speaking) return;
    const { speech, answer } = this.#speaking;
    if (answer === 'closed' && isSettled(speech, session, at)) this.#finish();
    // The answer did not go through here, so the owner gave it in the chat.
    if (answer === 'failed' && speech.session === session && speech.at < at) this.#finish();
  }

  /** @param {Stop} stop */
  #stopped(stop) {
    // Codex asks and then ends its turn; the question is still the news.
    if (stop.kind === 'finished' && this.#questions.contains(stop.session)) return;
    this.#questions.add(stop);
    // Anything newer from the same session replaces the fixed line on screen.
    const speaking = this.#speaking;
    if (speaking?.speech.session === stop.session && speaking.answer === 'closed') {
      if (speaking.speech.source !== 'agent') this.#finish();
      else if (needsAnswer(stop)) speaking.speech = { ...speaking.speech, stays: false };
    }
    this.hear(speechFor(stop, this.#persona));
    if (stop.kind === 'trouble') this.#sayAloud('trouble');
    else if (needsAnswer(stop)) this.#sayAloud('question');
    else {
      const startedAt = this.#turns.get(stop.session);
      const tookMs = stop.tookMs ?? (startedAt === undefined ? Infinity : stop.at - startedAt);
      if (tookMs >= LONG_TURN_MS) this.#sayAloud('finished');
    }
  }

  /** @param {VoiceLine} line @param {number} [level] */
  #sayAloud(line, level) {
    const { settings, owner, voice } = this.#parts;
    if (settings.aloud && !settings.quiet && owner.isHere()) voice.say(line, level);
  }

  // The bubble

  #tick() {
    const { owner, clock } = this.#parts;
    const { x, y } = owner.pointer();
    const hasMoved = x !== this.#pointer.x || y !== this.#pointer.y;
    if (hasMoved) this.#pointer = { x, y, movedAt: clock.now() };
    this.#remind();
    this.#speak();
    this.#showGear(hasMoved);
  }

  /** A reminder nobody can see or hear would be used up for nothing. */
  async #remind() {
    const { settings, owner, pet, clock } = this.#parts;
    if (settings.quiet || !this.#questions.isDue(clock.now()) || !owner.isHere()) return;
    if (!pet.onScreen() && !(await this.#canBeHeard())) return;
    // Asking about the microphone took a moment.
    if (settings.quiet) return;
    const reminder = this.#questions.reminder(clock.now(), this.#persona);
    if (!reminder) return;
    const speaking = this.#speaking;
    if (speaking?.speech.session === reminder.speech.session && speaking.speech.source !== 'agent' && speaking.answer === 'closed') this.#finish();
    this.#queue.add(reminder.speech);
    this.#sayAloud('reminder', reminder.level);
  }

  /** Looking at the microphone can take a process of its own, so not on every tick. */
  async #canBeHeard() {
    const { settings, voice, clock } = this.#parts;
    if (!settings.aloud || clock.now() - this.#microphoneAskedAt < MICROPHONE_LOOK_MS) return false;
    this.#microphoneAskedAt = clock.now();
    return voice.isFree();
  }

  /** Nothing is looked up while there is nothing to say. */
  #speak() {
    const { pet, bubble } = this.#parts;
    if (!this.#speaking && this.#queue.isEmpty) return;
    const place = pet.onScreen();
    // The time does not run out while nobody can see the pet.
    if (!place) return bubble.hide();
    const speaking = this.#speaking ?? this.#next();
    if (!speaking) return;
    bubble.place(place);
    bubble.show();
    // On a busy computer the page can take seconds to draw its first line.
    if (!bubble.bounds) return;
    // The bubble waits for a pointer moving over it and for an answer being written, but not for a field left empty.
    if (this.#isPointedAt(bubble.bounds) || speaking.answer === 'sending' || (speaking.answer !== 'closed' && bubble.isBusy)) return;
    speaking.leftMs -= TICK_MS;
    if (speaking.leftMs > 0) return;
    if (speaking.speech.stays) {
      if (!this.#queue.hasNews(speaking.speech)) return;
      this.#queue.putBack(speaking.speech);
    }
    this.#finish();
  }

  #next() {
    const { clock, chat } = this.#parts;
    const speech = this.#queue.next(clock.now());
    if (!speech) return null;
    return this.#say(speech, speech.isBox ? null : speech.chat || chat.idOfSession(speech.session), secondsOf(speech) * 1000);
  }

  /** @param {Speech} speech @param {string|null} chat @param {number} leftMs */
  #say(speech, chat, leftMs) {
    this.#speaking = { speech, chat, leftMs, answer: 'closed' };
    this.#parts.bubble.say(speech, chat !== null);
    return this.#speaking;
  }

  /** @param {Rect} rect */
  #isPointedAt(rect) {
    return contains(rect, this.#pointer) && this.#parts.clock.now() - this.#pointer.movedAt < POINTER_RESTS_MS;
  }

  #finish() {
    this.#speaking = null;
    this.#parts.bubble.hide();
  }

  // The answer

  /** The bubble was clicked. */
  click() {
    if (this.#speaking?.answer !== 'closed') return;
    if (this.#speaking.chat === null) this.#finish();
    else this.#setAnswer(this.#speaking, 'writing');
  }

  close() {
    this.#finish();
  }

  /** @param {string} draft */
  async send(draft) {
    const speaking = this.#speaking;
    const answer = draft.trim();
    if (!speaking || speaking.chat === null || !answer) return;
    if (speaking.answer !== 'writing' && speaking.answer !== 'failed') return;
    this.#setAnswer(speaking, 'sending');
    const message = messageFor(speaking.speech, answer, this.#persona);
    const outcome = await this.#parts.chat.send(message, speaking.chat, this.#labels).catch(() => /** @type {Outcome} */ ({ kind: 'unsure' }));

    // Closed while it was on its way: a failure still has to be told.
    const isOpen = this.#speaking === speaking;
    const { cwd } = speaking.speech;
    const at = this.#parts.clock.now();
    if (outcome.kind === 'sent') {
      if (isOpen) this.#say(createSpeech({ text: this.#persona.lines.sent, mood: 'happy', cwd, source: 'agent', at }), null, 2_500);
      return;
    }
    const why = this.#reason(outcome);
    if (isOpen) return this.#setAnswer(speaking, 'failed', why);
    const text = `${why} “${tidy(answer, 100)}”`;
    this.#queue.add({ ...createSpeech({ text, mood: 'worried', cwd, source: 'agent', at }), stays: true });
  }

  /** @param {Exclude<Outcome, { kind: 'sent' }>} outcome */
  #reason(outcome) {
    const { lines } = this.#persona;
    return outcome.kind === 'refused' ? fill(lines.refused, { reason: tidy(outcome.why, 120) }) : lines[outcome.kind];
  }

  /** @param {Speaking} speaking @param {Answer} answer @param {string} [why] */
  #setAnswer(speaking, answer, why) {
    speaking.answer = answer;
    this.#parts.bubble.answer(answer, why);
  }

  // The gear

  /** The gear shows while the pointer is on the pet. A resting pointer costs nothing, and one far away costs a look at
   * Orca's window every few seconds. @param {boolean} hasMoved */
  #showGear(hasMoved) {
    const { pet, gear, clock } = this.#parts;
    if (!hasMoved && !gear.isVisible) return;
    const isOnPet = () => this.#petSeen.rect !== null && contains(this.#petSeen.rect, this.#pointer);
    if (isOnPet() || clock.now() - this.#petSeen.at > PET_LOOK_MS) {
      const place = pet.onScreen();
      // Where the place is a guess, the gear would appear beside the pet or not at all. The tray has the same menu.
      this.#petSeen = { rect: place?.exact ? place.pet : null, at: clock.now() };
    }
    if (this.#petSeen.rect && isOnPet()) gear.show(this.#petSeen.rect);
    else gear.hide();
  }

  // The menu

  /** @returns {MenuEntry[]} */
  menu() {
    const { settings, voice, loginItem, quit } = this.#parts;
    const labels = this.#labels;
    /** @type {MenuEntry[]} */
    const entries = [];
    if (voice.hasLines) entries.push({ type: 'checkbox', label: labels.voice, checked: settings.aloud, click: () => this.#toggleAloud() });
    entries.push(
      { type: 'checkbox', label: labels.rest, checked: settings.quiet, click: () => this.#toggleQuiet() },
      { label: labels.test, click: () => this.#test() },
    );
    if (loginItem.isAvailable) entries.push({ type: 'checkbox', label: labels.login, checked: loginItem.isOn, click: () => this.#toggleLogin() });
    entries.push({ type: 'separator' }, { label: labels.quit, click: quit });
    return entries;
  }

  #test() {
    const { name, lines } = this.#persona;
    this.#queue.add(createSpeech({ text: lines.test, mood: 'happy', cwd: `${name} Pet Talk`, source: 'agent', at: this.#parts.clock.now() }));
    this.#sayAloud('hello');
  }

  #toggleQuiet() {
    const { settings, voice, tray } = this.#parts;
    settings.quiet = !settings.quiet;
    tray.refresh();
    if (!settings.quiet) return;
    this.#queue = new SpeechQueue();
    voice.stop();
    this.#finish();
  }

  #toggleAloud() {
    const { settings, voice, tray } = this.#parts;
    settings.aloud = !settings.aloud;
    tray.refresh();
    if (settings.aloud) this.#sayAloud('hello');
    else voice.stop();
  }

  #toggleLogin() {
    const { loginItem, tray } = this.#parts;
    loginItem.isOn = !loginItem.isOn;
    tray.refresh();
  }
}

/** @param {Rect} rect @param {{ x: number, y: number }} point */
function contains({ x, y, width, height }, point) {
  return point.x >= x && point.x < x + width && point.y >= y && point.y < y + height;
}
