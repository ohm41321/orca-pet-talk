// The pet: what it hears, when it speaks, and where an answer goes. No Electron in here, so that tests run in plain Node.

import { openerPrompt, readThought, replyPrompt, TOPICS, WORK_TOPIC } from '../core/mind.js';
import { fill, labelsOf } from '../core/persona.js';
import { spriteRect } from '../core/placement.js';
import { createSpeech, isSettled, messageFor, secondsOf, SpeechQueue, tidy } from '../core/speech.js';
import { canIgnore, needsAnswer, OpenQuestions, speechFor } from '../core/stop.js';
import { Touches } from '../core/touch.js';
import { Workday } from '../core/workday.js';

/** @import { ChatTimes } from '../core/chat-times.js' */
/** @import { Labels, Need } from '../core/labels.js' */
/** @import { Said } from '../core/mind.js' */
/** @import { Persona } from '../core/persona.js' */
/** @import { Rect } from '../core/placement.js' */
/** @import { Mood, Speech } from '../core/speech.js' */
/** @import { Happening, Stop } from '../core/stop.js' */
/** @import { Button } from '../core/touch.js' */

/** Where the pet is. `exact` is false where nobody may look at other windows, and the place is a guess.
 * @typedef {{ window: Rect, pet: Rect, exact: boolean }} Place */

/** @typedef {{ kind: 'sent' } | { kind: 'blocked' } | { kind: 'refused', why: string } | { kind: 'unsure' }} Outcome */

/** `failed`: the answer did not arrive. What was written stays in the field.
 * @typedef {'closed'|'writing'|'sending'|'failed'} Answer */

/** @typedef {'finished'|'question'|'trouble'|'reminder'|'hello'} VoiceLine */

/** @typedef {{ label?: string, type?: 'checkbox'|'radio'|'separator', checked?: boolean, click?: () => void, submenu?: MenuEntry[] }} MenuEntry */

/**
 * What the pet works with. `parts.js` makes the real ones, tests bring their own.
 * - `pet.moved`: the owner drags it or has put it down. Orca's files say so only later. Answers where it is now.
 * - `orca.look`: what of Orca the pet can no longer use for good. Null while Orca is closed. `version` changes with its updates.
 * - `tray.tell`: a message of the system, where the pet itself cannot be seen. `open`: its menu, where the tray cannot be seen.
 * - `bubble.bounds`: null until it is drawn and on the screen.
 * - `bubble.isBusy`: the keyboard is in the field, or there is something written in it.
 * - `gear.takes`: a click there is not for the pet.
 * - `owner.button`: null where nobody can tell.
 * - `owner.isHere`: someone can see and hear the pet. `isActive`: they are at the desk right now.
 * - `mind.ask`: the pet thinks for itself, until `signal` calls it off. Null when it has nothing to think with.
 * - `consent.ask`: whether the pet may do so, with what is sent then. `times` is how often a day it would start a chat by itself.
 * - `settings.chooseChats`, `settings.answerAboutClaude`: false when an earlier choice may come back after a restart.
 *   `consent.tellUnsaved` says so: that Claude is off, or how often the pet starts a chat, could not be saved.
 * @typedef {{
 *   pet: { onScreen(): Place|null, moved(place: Place, by: { x: number, y: number }): Place },
 *   chat: { idOfSession(session: string): string|null, send(text: string, chat: string, labels: Labels): Promise<Outcome> },
 *   orca: { look(): { version: string, lost: Need[] }|null },
 *   mind: { ask(prompt: string, signal: AbortSignal): Promise<{ kind: 'said', text: string } | { kind: 'failed', why: string } | null> },
 *   consent: { ask(times: number): Promise<boolean>, tellUnsaved(choice: 'off'|'chats'): Promise<void> },
 *   listener: { start(): void, stop(): void },
 *   bubble: { readonly bounds: Rect|null, readonly isBusy: boolean, say(speech: Speech, canAnswer: boolean, isTyped?: boolean): void,
 *     answer(answer: Answer, why?: string): void, place(place: Place): void, show(): void, hide(): void, destroy(): void },
 *   gear: { readonly isVisible: boolean, takes(point: { x: number, y: number }): boolean, show(pet: Rect): void, hide(): void, destroy(): void },
 *   tray: { refresh(): void, open(): void, tell(text: string): void, destroy(): void },
 *   voice: { readonly hasLines: boolean, isFree(): Promise<boolean>, say(line: VoiceLine, level?: number): void, stop(): void },
 *   chatTimes: ChatTimes,
 *   settings: { quiet: boolean, aloud: boolean, readonly chatsPerDay: number|null, readonly mayAskClaude: boolean|null,
 *     orcaTold: { version: string, lost: string[] }|null,
 *     chooseChats(times: number): boolean, answerAboutClaude(may: boolean, chatsPerDay?: number): boolean },
 *   loginItem: { readonly isAvailable: boolean, isOn: boolean },
 *   owner: { isHere(): boolean, isActive(): boolean, isInCall(): Promise<boolean>, pointer(): { x: number, y: number },
 *     button(): Button|null },
 *   clock: { now(): number, every(ms: number, run: () => void): () => void },
 *   random(): number,
 *   quit(): void,
 * }} Parts
 */

/** - `chat` is where an answer goes, null when it cannot be given here. The pet's own chat has no id: it is `OWN_CHAT`.
 * - `opensFieldUntil`: on the screen before then, it lets the owner write at once. Later that would take the keyboard from
 *   whatever they are doing by then.
 * @typedef {{ speech: Speech, chat: string|null, leftMs: number, answer: Answer, opensFieldUntil: number }} Speaking */

const OWN_CHAT = '';

const TICK_MS = 250;
/** While the hand is on the pet, or Orca's window moves: more often than any screen draws, so that the bubble stays on the head. */
const FOLLOW_MS = 8;
/** While the hand rests on the pet: shorter than a click, which some systems do not tell afterwards. */
const REST_MS = 30;
/** Looking for a while longer costs less than a bubble that falls behind. */
const STILL_AFTER_MS = 500;
/** A pointer that rests this long is not reading any more. */
const POINTER_RESTS_MS = 3_000;
const PET_LOOK_MS = 3_000;
const MICROPHONE_LOOK_MS = 5_000;
/** A quick reply in a chat the owner is watching is not worth a voice. */
const LONG_TURN_MS = 60_000;
const CHAT_LOOK_MS = 10_000;
const OPENS_FIELD_MS = 5_000;
/** `OrcaWatch` counts these looks. */
const ORCA_LOOK_MS = 30_000;
/** A warning that nobody could see in the bubble for this long goes to the system. */
const UNSEEN_MS = 5 * 60_000;
const CHAT_CHOICES = [0, 1, 3, 5];
/** What the pet says to a touch is over soon. */
const TOUCH_LINE_MS = 5_000;
const DOUBLE_CLICK_MS = 300;
/** Openers and topics that are not to come again soon. */
const NOT_AGAIN = 5;

export class PetTalk {
  #persona;
  #labels;
  #manner;
  #voiceFolder;
  /** Set by `start`. @type {Parts} */
  #parts;
  #queue = new SpeechQueue();
  #questions = new OpenQuestions();
  #workday = new Workday();
  #chatLookedAt = -Infinity;
  #isThinkingOfChat = false;
  #isAskingOwner = false;
  /** Ends what Claude was asked when the owner takes their yes back. */
  #consent = new AbortController();
  #isOver = false;
  /** The pet's own chat, up to its last line. A line that is not its last begins a new one. @type {Said[]} */
  #talk = [];
  /** @type {string[]} */
  #lately = [];
  /** @type {string[]} */
  #lastTopics = [];
  /** When the owner last wrote to each session. @type {Map<string, number>} */
  #turns = new Map();
  /** @type {Speaking|null} */
  #speaking = null;
  #pointer = { x: 0, y: 0, movedAt: -Infinity };
  /** Where the pet was when the pointer last came near. @type {{ rect: Rect|null, at: number }} */
  #petSeen = { rect: null, at: -Infinity };
  #microphoneAskedAt = -Infinity;
  /** @type {Touches<Place>} */
  #touches = new Touches();
  /** False where nobody can tell the button. */
  #canFeel = false;
  /** Set while something is followed closely. @type {{ ms: number, stop: () => void }|null} */
  #following = null;
  /** Where the bubble was last put, and when that changed. @type {{ place: Place|null, at: number }} */
  #put = { place: null, at: -Infinity };
  /** What it last said to a touch. @type {Speech|null} */
  #joke = null;
  #pokedAt = -Infinity;
  #orcaLookedAt = -Infinity;
  /** What no longer works with the Orca that runs. @type {Need[]} */
  #lost = [];
  /** What of it the owner was not told yet. `since` is when it began to wait for its turn in the bubble.
   * @type {{ version: string, lost: Need[], speech: Speech, since: number|null }|null} */
  #warning = null;
  /** @type {() => void} */
  #stopTicking = () => {};

  /** `manner` is the character's system prompt. @param {{ persona: Persona, manner?: string, voiceFolder?: string|null, parts?: Parts }} options */
  constructor({ persona, manner = '', voiceFolder = null, parts }) {
    this.#persona = persona;
    this.#labels = labelsOf(persona);
    this.#manner = manner;
    this.#voiceFolder = voiceFolder;
    this.#parts = /** @type {Parts} */ (parts);
  }

  async start() {
    // Loaded here and not at the top, because plain Node cannot import Electron.
    this.#parts ??= (await import('./parts.js')).createParts({
      persona: this.#persona, manner: this.#manner, voiceFolder: this.#voiceFolder, petTalk: this,
    });
    this.#parts.tray.refresh();
    this.#parts.listener.start();
    this.#stopTicking = this.#parts.clock.every(TICK_MS, () => this.#tick());
  }

  stop() {
    this.#isOver = true;
    this.#stopTicking();
    this.#following?.stop();
    if (!this.#parts) return;
    const { listener, voice, bubble, gear, tray } = this.#parts;
    // One that cannot end must not leave the bubble open: its window would keep the whole app from closing.
    for (const end of [() => listener.stop(), () => voice.stop(), () => bubble.destroy(), () => gear.destroy(), () => tray.destroy()]) {
      try {
        end();
      } catch (error) {
        console.error('the pet does not end cleanly:', error);
      }
    }
  }

  // What the agents do

  /** @param {Speech} speech */
  hear(speech) {
    if (this.#parts.settings.quiet) return;
    this.#queue.add(speech);
    this.#show();
  }

  /** @param {Happening} news */
  notice(news) {
    if (news.type === 'replied') this.#replied(news);
    else this.#stopped(news.stop);
  }

  /** @param {{ session: string, calls: string[], at: number }} reply */
  #replied({ session, calls, at }) {
    this.#workday.goesOn(session, at);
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
    this.#workday.stopped(stop);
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
    this.#feel();
    this.#watchOrca();
    this.#remind();
    this.#speak();
    this.#startChat();
    this.#showGear(hasMoved);
    this.#follow();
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

  /** The line whose turn it is, on the pet's head. Nothing is looked up while there is nothing to say.
   * @returns {Speaking|null} null when there is none, or nobody can see it */
  #show() {
    const { pet, bubble } = this.#parts;
    if (!this.#speaking && this.#queue.isEmpty) return null;
    const place = pet.onScreen();
    if (!place) {
      bubble.hide();
      return null;
    }
    const speaking = this.#speaking ?? this.#next();
    if (!speaking) return null;
    this.#place(place);
    bubble.show();
    if (speaking.speech === this.#warning?.speech) this.#warned();
    return speaking;
  }

  /** @param {Place} place */
  #place(place) {
    const last = this.#put.place;
    if (!last || !isSame(last.pet, place.pet) || !isSame(last.window, place.window)) this.#put = { place, at: this.#parts.clock.now() };
    this.#parts.bubble.place(place);
  }

  /** The time does not run out while nobody can see the pet. */
  #speak() {
    const { bubble } = this.#parts;
    const speaking = this.#show();
    if (!speaking) return;
    // On a busy computer the page can take seconds to draw its first line.
    if (!bubble.bounds) return;
    if (this.#parts.clock.now() < speaking.opensFieldUntil && speaking.answer === 'closed') {
      speaking.opensFieldUntil = -Infinity;
      this.#setAnswer(speaking, 'writing');
    }
    // What it says about being carried is not over while it is.
    if (this.#touches.isDragging && speaking.speech === this.#joke) return;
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
    const speech = this.#queue.next(this.#parts.clock.now());
    return speech && this.#say(speech, this.#chatOf(speech));
  }

  /** Where an answer to it goes. @param {Speech} speech */
  #chatOf(speech) {
    if (speech.source === 'own') return OWN_CHAT;
    return speech.isBox ? null : speech.chat || this.#parts.chat.idOfSession(speech.session);
  }

  /** The owner wants another line first. A joke is not worth coming back. @param {Speaking} speaking */
  #putBack({ speech }) {
    if (speech !== this.#joke) this.#queue.putBack(speech);
  }

  /** @param {Speech} speech @param {string|null} chat @param {number} [leftMs] @param {boolean} [isTyped] */
  #say(speech, chat, leftMs = secondsOf(speech) * 1000, isTyped) {
    this.#speaking = { speech, chat, leftMs, answer: 'closed', opensFieldUntil: -Infinity };
    this.#parts.bubble.say(speech, chat !== null, isTyped);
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
    if (this.#speaking.speech.source === 'offer') this.#takeOffer();
    else if (this.#speaking.chat === null) this.#finish();
    else this.#setAnswer(this.#speaking, 'writing');
  }

  close() {
    if (this.#speaking?.speech.source === 'offer') {
      this.#answerAboutClaude(false);
      this.#parts.tray.refresh();
    }
    this.#finish();
  }

  /** The question on screen needs no answer. Closed, it would come up again. */
  ignore() {
    if (this.#speaking?.answer !== 'closed' || !canIgnore(this.#speaking.speech)) return;
    const { session } = this.#speaking.speech;
    this.#questions.ignore(session);
    this.#queue.dropNotices(session);
    this.#finish();
  }

  /** @param {string} draft */
  async send(draft) {
    const speaking = this.#speaking;
    const answer = draft.trim();
    if (!speaking || speaking.chat === null || !answer) return;
    if (speaking.answer !== 'writing' && speaking.answer !== 'failed') return;
    this.#setAnswer(speaking, 'sending');
    if (speaking.speech.source === 'own') return this.#goOn(speaking, answer);
    const message = messageFor(speaking.speech, answer, this.#persona);
    const outcome = await this.#parts.chat.send(message, speaking.chat, this.#labels).catch(() => /** @type {Outcome} */ ({ kind: 'unsure' }));

    // Closed while it was on its way: a failure still has to be told.
    const isOpen = this.#speaking === speaking;
    // For the owner to see which chat it was. The line itself comes from no agent, so it has no folder.
    const { project } = speaking.speech;
    const at = this.#parts.clock.now();
    if (outcome.kind === 'sent') {
      if (isOpen) this.#say({ ...createSpeech({ text: this.#persona.lines.sent, mood: 'happy', cwd: '', source: 'agent', at }), project }, null, 2_500);
      return;
    }
    const why = this.#reason(outcome);
    if (isOpen) return this.#setAnswer(speaking, 'failed', why);
    const text = `${why} “${tidy(answer, 100)}”`;
    this.#queue.add({ ...createSpeech({ text, mood: 'worried', cwd: '', source: 'agent', at }), project, stays: true });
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

  // The pet's own chat: it thinks for itself instead of speaking for an agent

  /** Chosen in the menu, or else by the character. Nothing comes of it without the owner's consent. */
  get #chatsWanted() {
    return this.#parts.settings.chatsPerDay ?? this.#persona.chatsPerDay;
  }

  get #chatsPerDay() {
    return this.#parts.settings.mayAskClaude ? this.#chatsWanted : 0;
  }

  /** Nothing goes to Claude before the owner has read what that means. @param {number} [times] @returns {Promise<boolean>} */
  async #askOwner(times = this.#chatsWanted) {
    const { settings, consent, tray } = this.#parts;
    // Asked twice, the first window is still open.
    if (!this.#isAskingOwner) {
      this.#isAskingOwner = true;
      this.#withdrawOffer();
      const answer = await consent.ask(times).catch((error) => (console.error('nobody could be asked:', error), null));
      this.#isAskingOwner = false;
      // An update or a restart of the computer closed the window. That was not the owner's no.
      if (this.#isOver) return false;
      // What the window said holds, also when the character asks for more chats later.
      if (answer !== null) this.#answerAboutClaude(answer, answer ? times : undefined);
    }
    // The click has moved the mark in the tray's menu already.
    tray.refresh();
    return settings.mayAskClaude === true;
  }

  /** @param {boolean} may @param {number} [chatsPerDay] */
  #answerAboutClaude(may, chatsPerDay) {
    if (!this.#parts.settings.answerAboutClaude(may, chatsPerDay)) this.#tellUnsaved(may ? 'chats' : 'off');
  }

  /** @param {'off'|'chats'} choice */
  #tellUnsaved(choice) {
    this.#parts.consent.tellUnsaved(choice).catch((error) => console.error('the owner could not be told:', error));
  }

  /** The character would like to chat. A window out of nowhere would take the keyboard, so the bubble asks first. */
  #offerChats() {
    const text = fill(this.#labels.offer, { name: this.#persona.name });
    this.#say(this.#ownLine({ mood: 'curious', text }, 'offer'), null);
    this.#show();
  }

  async #takeOffer() {
    if (await this.#askOwner()) await this.#openChat();
  }

  #withdrawOffer() {
    this.#queue.dropAll('offer');
    if (this.#speaking?.speech.source === 'offer') this.#finish();
  }

  /** Company, not an interruption: only while nothing else is going on. */
  async #startChat() {
    const { settings, owner, pet, clock, chatTimes } = this.#parts;
    const now = clock.now();
    if (now - this.#chatLookedAt < CHAT_LOOK_MS) return;
    this.#chatLookedAt = now;
    const isIdle = () => !settings.quiet && !this.#speaking && this.#queue.isEmpty && this.#questions.isEmpty && this.#workday.isQuiet(clock.now());
    // Whoever said no is not asked again.
    const wanted = () => (settings.mayAskClaude === false ? 0 : this.#chatsWanted);
    if (this.#isThinkingOfChat || this.#isAskingOwner || !wanted() || !isIdle() || !owner.isActive()) return;
    if (!chatTimes.isDue(now, wanted()) || !pet.onScreen() || (await owner.isInCall())) return;
    // Asking about the microphone took a moment.
    if (this.#isAskingOwner || !isIdle() || !wanted()) return;
    if (settings.mayAskClaude) await this.#thinkOfChat();
    else this.#offerChats();
  }

  /** The owner has just agreed, or switched it on: they see at once what they get, and whether it works at all. */
  async #openChat() {
    const { settings } = this.#parts;
    if (settings.quiet) return;
    const why = await this.#thinkOfChat();
    if (why === null || settings.quiet || !this.#chatsPerDay) return;
    this.#queue.add({ ...this.#ownLine({ text: this.#speechless(why), mood: 'worried' }, 'agent'), stays: true });
  }

  /** @returns {Promise<string|null>} why there is none */
  async #thinkOfChat() {
    const { clock, chatTimes, random } = this.#parts;
    if (this.#isThinkingOfChat) return null;
    this.#isThinkingOfChat = true;
    const work = this.#workday.summary(clock.now());
    const topics = [...TOPICS, ...(work.length ? [WORK_TOPIC] : [])].filter((topic) => !this.#lastTopics.includes(topic));
    const topic = topics[Math.floor(random() * topics.length)];
    const thought = await this.#think(openerPrompt({ now: clock.now(), work, topic, lately: this.#lately }));
    this.#isThinkingOfChat = false;
    if ('why' in thought) {
      chatTimes.failed(clock.now());
      return thought.why;
    }
    chatTimes.started(clock.now(), this.#chatsPerDay);
    this.#lastTopics = [topic, ...this.#lastTopics].slice(0, NOT_AGAIN);
    this.#lately = [thought.text, ...this.#lately].slice(0, NOT_AGAIN);
    // Work may have begun meanwhile, or the owner may be writing. Then the line waits its turn.
    if (this.#chatsPerDay) this.hear(this.#ownLine(thought));
    return null;
  }

  /** The owner answered in the pet's own chat. @param {Speaking} speaking @param {string} answer */
  async #goOn(speaking, answer) {
    const { clock } = this.#parts;
    const now = clock.now();
    const { text } = speaking.speech;
    /** @type {Said[]} */
    const before = this.#talk.at(-1)?.text === text ? this.#talk : [{ who: 'pet', text }];
    /** @type {Said[]} */
    const talk = [...before, { who: 'owner', text: answer }];
    const thought = await this.#think(replyPrompt({ now, work: this.#workday.summary(now), talk }));
    // Closed while the pet was thinking: the owner is done talking.
    if (this.#speaking !== speaking) return;
    if ('why' in thought) return this.#setAnswer(speaking, 'failed', this.#speechless(thought.why));
    this.#talk = [...talk, { who: 'pet', text: thought.text }];
    this.#say(this.#ownLine(thought), OWN_CHAT);
  }

  /** The owner wants to talk. */
  async #listen() {
    // An answer is being written, or on its way.
    const isAnswering = () => this.#speaking !== null && this.#speaking.answer !== 'closed';
    if (isAnswering()) return;
    if (!this.#parts.settings.mayAskClaude && !(await this.#askOwner())) return;
    if (isAnswering()) return;
    const speaking = this.#speaking;
    const opensFieldUntil = this.#parts.clock.now() + OPENS_FIELD_MS;
    if (speaking?.speech.source === 'own') return void (speaking.opensFieldUntil = opensFieldUntil);
    if (speaking) this.#putBack(speaking);
    this.#say(this.#ownLine({ mood: 'curious', text: this.#persona.lines.listening }), OWN_CHAT).opensFieldUntil = opensFieldUntil;
  }

  /** @param {string} prompt @returns {Promise<{ mood: Mood|null, text: string } | { why: string }>} */
  async #think(prompt) {
    // Everything that goes to Claude comes through here.
    if (!this.#parts.settings.mayAskClaude) return { why: this.#labels.noConsent };
    const answer = await this.#parts.mind.ask(prompt, this.#consent.signal).catch((error) => ({ kind: /** @type {const} */ ('failed'), why: String(error) }));
    if (!answer) return { why: this.#labels.noClaude };
    if (answer.kind === 'failed') return { why: answer.why };
    return readThought(answer.text) ?? { why: this.#labels.unknown };
  }

  /** A line that belongs to no project. The pet's name stands in for one. @param {{ mood: Mood|null, text: string }} thought
   * @param {'own'|'agent'|'offer'} [source] `agent` for one that cannot be answered */
  #ownLine({ mood, text }, source = 'own') {
    const { name } = this.#persona;
    const speech = createSpeech({ text, mood, cwd: '', source, at: this.#parts.clock.now() });
    return { ...speech, project: { name, worktree: null, label: name } };
  }

  /** @param {string} why */
  #speechless(why) {
    return fill(this.#persona.lines.speechless, { reason: tidy(why, 120) });
  }

  // A touch

  /** After the gear, which has just found out where the pet is. */
  #follow() {
    const ms = this.#pace();
    if (ms === (this.#following?.ms ?? null)) return;
    this.#following?.stop();
    this.#following = ms === null ? null : { ms, stop: this.#parts.clock.every(ms, () => {
      this.#feel();
      if (this.#isMoving()) this.#show();
      this.#follow();
    }) };
  }

  /** The time between two looks, null when the ordinary ones are enough. */
  #pace() {
    if (this.#touches.isHeld || this.#isMoving()) return FOLLOW_MS;
    const { rect } = this.#petSeen;
    // At rest a touch gets no answer, but a chat with the pet may be open and comes along.
    const isIdle = this.#parts.settings.quiet && !this.#speaking;
    if (!this.#canFeel || isIdle || !rect || !contains(rect, this.#pointer)) return null;
    return this.#parts.clock.now() - this.#pointer.movedAt < STILL_AFTER_MS ? FOLLOW_MS : REST_MS;
  }

  /** Orca's window moves, and the bubble with it. */
  #isMoving() {
    return this.#speaking !== null && !this.#touches.isDragging && this.#parts.clock.now() - this.#put.at < STILL_AFTER_MS;
  }

  #feel() {
    const { pet, owner, clock } = this.#parts;
    const button = owner.button();
    this.#canFeel = button !== null;
    if (!button) return;
    const wasDragging = this.#touches.isDragging;
    const touch = this.#touches.look({ now: clock.now(), pointer: owner.pointer(), button, grab: (point) => this.#petAt(point) });
    if (!touch) return;
    if (touch.kind === 'poked') return this.#answerTouch('poked');
    const place = pet.moved(touch.place, touch.by);
    // The hand is on it wherever it goes, and may take it again at once.
    this.#petSeen = { rect: place.pet, at: clock.now() };
    if (this.#speaking) this.#place(place);
    if (!wasDragging) this.#answerTouch('dragged');
  }

  /** @param {{ x: number, y: number }} point */
  #petAt(point) {
    const { pet, gear } = this.#parts;
    const place = pet.onScreen();
    return place?.exact && contains(spriteRect(place.pet), point) && !gear.takes(point) ? place : null;
  }

  /**
   * A click brings back a question that is still open, and each further click the one before it. Otherwise the pet jokes. The owner
   * did it on purpose, so there is always an answer, and what was on screen comes back after it.
   * @param {'poked'|'dragged'} kind
   */
  #answerTouch(kind) {
    const { settings, clock } = this.#parts;
    const now = clock.now();
    if (settings.quiet || this.#isAnswering()) return;
    if (kind === 'poked') {
      if (now - this.#pokedAt < DOUBLE_CLICK_MS) return;
      this.#pokedAt = now;
    }
    const speaking = this.#speaking;
    const shown = speaking && speaking.speech.source !== 'agent' ? speaking.speech.session : null;
    const question = kind === 'poked' ? this.#questions.open(now, this.#persona, shown) : null;
    const speech = question ?? this.#jokeAbout(kind);
    if (!speech) return;
    if (speaking) this.#putBack(speaking);
    if (question) {
      // It may still be waiting for its turn.
      this.#queue.dropNotices(question.session);
      this.#say(question, this.#chatOf(question));
    } else {
      this.#joke = speech;
      this.#say(speech, null, TOUCH_LINE_MS, false);
    }
    this.#show();
  }

  /** An answer is being written, or on its way. A field that was left empty does not count. */
  #isAnswering() {
    const answer = this.#speaking?.answer ?? 'closed';
    return answer === 'writing' ? this.#parts.bubble.isBusy : answer !== 'closed';
  }

  /** @param {'poked'|'dragged'} kind */
  #jokeAbout(kind) {
    const all = this.#persona.lines[kind];
    const others = all.filter((line) => line !== this.#joke?.text);
    const lines = others.length ? others : all;
    if (!lines.length) return null;
    const text = lines[Math.floor(this.#parts.random() * lines.length)];
    return this.#ownLine({ text, mood: kind === 'poked' ? 'sulky' : 'shocked' }, 'agent');
  }

  // Orca's updates

  /** The owner hears once for each version of Orca what the pet can no longer do with it. */
  #watchOrca() {
    const { orca, settings, owner, tray, clock } = this.#parts;
    const now = clock.now();
    if (now - this.#orcaLookedAt < ORCA_LOOK_MS) return;
    this.#orcaLookedAt = now;
    const seen = orca.look();
    if (!seen) return;
    const hasChanged = seen.lost.join() !== this.#lost.join();
    this.#lost = seen.lost;
    if (hasChanged) tray.refresh();
    const told = settings.orcaTold?.version === seen.version ? settings.orcaTold.lost : [];
    const lost = seen.lost.filter((need) => !told.includes(need));
    if (lost.join() !== (this.#warning?.lost.join() ?? '')) {
      if (this.#warning) this.#queue.drop(this.#warning.speech);
      this.#warning = lost.length ? { version: seen.version, lost, speech: this.#lineAbout(lost), since: null } : null;
    }
    // A pet that takes a break tells it afterwards.
    if (!this.#warning || settings.quiet) return;
    if (this.#warning.since === null) {
      this.#warning.since = now;
      this.#queue.add(this.#warning.speech);
    } else if (now - this.#warning.since >= UNSEEN_MS && owner.isHere()) {
      this.#queue.drop(this.#warning.speech);
      tray.tell(this.#warning.speech.text);
      this.#warned();
    }
  }

  #warned() {
    if (!this.#warning) return;
    const { settings } = this.#parts;
    const { version, lost } = this.#warning;
    const before = settings.orcaTold?.version === version ? settings.orcaTold.lost : [];
    settings.orcaTold = { version, lost: [...before, ...lost] };
    this.#warning = null;
  }

  /** @param {Need[]} lost */
  #lineAbout(lost) {
    const what = lost.map((need) => this.#labels.lost[need]).join(' ');
    return { ...this.#ownLine({ text: fill(this.#labels.orcaLost, { what }), mood: 'worried' }, 'agent'), stays: true };
  }

  // The gear

  /** The gear shows while the pointer is on the pet. A resting pointer costs nothing, and one far away costs a look at
   * Orca's window every few seconds. @param {boolean} hasMoved */
  #showGear(hasMoved) {
    const { pet, gear, clock } = this.#parts;
    // It would hop after a pet that is carried around.
    if (this.#touches.isDragging) return gear.hide();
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

  /** The owner started the app again. It is running, so what they want can only be this. */
  openMenu() {
    if (!this.#isOver) this.#parts?.tray.open();
  }

  /** @returns {MenuEntry[]} */
  menu() {
    const { settings, voice, loginItem, quit } = this.#parts;
    const labels = this.#labels;
    /** @type {MenuEntry[]} */
    const entries = [
      { label: fill(labels.talk, { name: this.#persona.name }), click: () => this.#listen() },
      { label: labels.chats, submenu: this.#chatChoices() },
      { type: 'checkbox', label: labels.claude, checked: settings.mayAskClaude === true, click: () => this.#toggleClaude() },
      { type: 'separator' },
    ];
    if (this.#lost.length) entries.unshift({ label: labels.orcaChanged, click: () => this.#queue.add(this.#lineAbout(this.#lost)) }, { type: 'separator' });
    if (voice.hasLines) entries.push({ type: 'checkbox', label: labels.voice, checked: settings.aloud, click: () => this.#toggleAloud() });
    entries.push(
      { type: 'checkbox', label: labels.rest, checked: settings.quiet, click: () => this.#toggleQuiet() },
      { label: labels.test, click: () => this.#test() },
    );
    if (loginItem.isAvailable) entries.push({ type: 'checkbox', label: labels.login, checked: loginItem.isOn, click: () => this.#toggleLogin() });
    entries.push({ type: 'separator' }, { label: labels.quit, click: quit });
    return entries;
  }

  #chatChoices() {
    const { chatsUpTo, chatsOff } = this.#labels;
    const now = this.#chatsPerDay;
    return [...new Set([...CHAT_CHOICES, this.#persona.chatsPerDay, now])].sort((a, b) => a - b).map((times) => ({
      type: /** @type {const} */ ('radio'),
      label: times ? fill(chatsUpTo, { times: String(times) }) : chatsOff,
      checked: times === now,
      click: () => this.#chooseChats(times),
    }));
  }

  /** @param {number} times */
  async #chooseChats(times) {
    const { settings, tray } = this.#parts;
    const wasOff = this.#chatsPerDay === 0;
    if (times && !settings.mayAskClaude) {
      // The answer in the window is saved with the number.
      if (!(await this.#askOwner(times))) return;
    } else if (!settings.chooseChats(times)) this.#tellUnsaved('chats');
    tray.refresh();
    if (!times) {
      this.#queue.dropOpeners();
      this.#withdrawOffer();
    } else if (wasOff) await this.#openChat();
  }

  async #toggleClaude() {
    const { settings, tray } = this.#parts;
    if (!settings.mayAskClaude) return void (await this.#askOwner());
    this.#answerAboutClaude(false);
    this.#consent.abort();
    this.#consent = new AbortController();
    tray.refresh();
    // An answer in a chat that is open would go to Claude as well.
    this.#queue.dropAll('own');
    if (this.#speaking?.speech.source === 'own') this.#finish();
  }

  #test() {
    this.#queue.add(this.#ownLine({ text: this.#persona.lines.test, mood: 'happy' }, 'agent'));
    this.#sayAloud('hello');
  }

  #toggleQuiet() {
    const { settings, voice, tray } = this.#parts;
    settings.quiet = !settings.quiet;
    tray.refresh();
    if (!settings.quiet) return;
    this.#queue = new SpeechQueue();
    if (this.#warning) this.#warning.since = null;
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

/** @param {Rect} a @param {Rect} b */
function isSame(a, b) {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

/** @param {Rect} rect @param {{ x: number, y: number }} point */
function contains({ x, y, width, height }, point) {
  return point.x >= x && point.x < x + width && point.y >= y && point.y < y + height;
}
