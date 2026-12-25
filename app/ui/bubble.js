// Draws the speech bubble, and tells the app how big it is and what the owner does with it.

import { graphemes } from '../../core/text.js';

/** @import { BubbleState } from '../bubble-window.js' */
/** @import { Bridge } from './preload.cjs' */

const TAIL = 11;
const RADIUS = 14;
const LETTER_MS = 12;
const PROJECT_END = 12;

const bridge = /** @type {{ bridge: Bridge }} */ (/** @type {unknown} */ (window)).bridge;
const bubble = element('bubble', HTMLElement);
const outline = element('outline', SVGPathElement);
const text = element('text', HTMLElement);
const form = element('form', HTMLFormElement);
const field = element('field', HTMLTextAreaElement);
const send = element('send', HTMLButtonElement);
const answer = element('answer', HTMLButtonElement);
const answerInChat = element('answer-in-chat', HTMLElement);
const ignore = element('ignore', HTMLButtonElement);
const close = element('close', HTMLButtonElement);
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const unsaid = new Highlight();
CSS.highlights.set('unsaid', unsaid);

/** What is drawn now. @type {BubbleState|null} */
let state = null;
let size = { width: 0, height: 0 };
/** The letters still to come. @type {number|undefined} */
let typing;

bridge.on('state', (/** @type {BubbleState} */ next) => {
  const last = state;
  state = next;
  if (next.line !== last?.line) startLine(next);
  if (next.size !== last?.size) {
    fill(next);
    size = measure();
    bridge.send('size', next.line, { size: next.size, ...size });
  }
  draw(next);
  // On Linux the window for writing is still a single point then. The page would scroll to the field, and stay like that.
  if (next.answer === 'writing' && (last?.answer !== 'writing' || next.line !== last.line)) field.focus({ preventScroll: true });
  if (next.answer !== 'closed') stopTyping();
  if (next.isShown) type();
});

/** @param {BubbleState} next */
function startLine(next) {
  field.value = '';
  stopTyping();
  // The Thai repeat mark belongs to the word before it, across the space.
  text.textContent = next.text.replaceAll(' ๆ', '\u00A0ๆ');
  // Laid out in full from the start, only without colour.
  if (next.isTyped && !reducedMotion.matches && text.firstChild) {
    const rest = document.createRange();
    rest.selectNodeContents(text.firstChild);
    unsaid.add(rest);
  }
}

function type() {
  const [rest] = unsaid;
  if (!(rest instanceof Range) || typing !== undefined) return;
  const letters = graphemes(text.textContent);
  typing = window.setInterval(() => {
    const letter = letters.shift();
    if (letter === undefined) return stopTyping();
    rest.setStart(rest.startContainer, rest.startOffset + letter.length);
  }, LETTER_MS);
}

function stopTyping() {
  clearInterval(typing);
  typing = undefined;
  unsaid.clear();
}

/** @param {BubbleState} next */
function fill({ language, labels, speaker, mood, project, hint, canIgnore, canClose, answer: answering, why }) {
  document.documentElement.lang = language;
  bubble.dataset.mood = mood ?? '';
  bubble.classList.toggle('answering', answering !== 'closed');
  bubble.classList.toggle('clickable', answering === 'closed');
  element('speaker', HTMLElement).textContent = `${speaker}: `;

  form.hidden = answering === 'closed';
  field.placeholder = labels.field;
  field.ariaLabel = labels.field;
  field.disabled = answering === 'sending';
  send.ariaLabel = labels.send;
  send.disabled = answering === 'sending';
  element('why', HTMLElement).textContent = why;

  const letters = graphemes(project);
  element('project-start', HTMLElement).textContent = letters.slice(0, -PROJECT_END).join('');
  element('project-end', HTMLElement).textContent = letters.slice(-PROJECT_END).join('');
  answer.textContent = labels.answer;
  answer.hidden = hint !== 'answer' || answering !== 'closed';
  answerInChat.textContent = labels.answerInChat;
  answerInChat.hidden = hint !== 'answerInChat' || answering !== 'closed';
  ignore.textContent = labels.ignore;
  ignore.title = labels.ignoreDetail;
  ignore.hidden = !canIgnore || answering !== 'closed';
  close.ariaLabel = labels.close;
  close.hidden = !canClose;
  element('footer', HTMLElement).hidden = !project && !canClose;
}

/** The body and its tail, in whole pixels. */
function measure() {
  bubble.style.width = '';
  const { width, height } = bubble.getBoundingClientRect();
  const whole = { width: Math.ceil(width), height: Math.ceil(height) + TAIL };
  bubble.style.width = `${whole.width}px`;
  return whole;
}

/** @param {BubbleState} next */
function draw({ tailX, tailUp, isShown }) {
  bubble.classList.toggle('up', tailUp);
  bubble.classList.toggle('shown', isShown);
  const { width } = size;
  const height = size.height - TAIL;
  const corner = (/** @type {number} */ x, /** @type {number} */ y) => `A${RADIUS} ${RADIUS} 0 0 1 ${x} ${y}`;
  const above = tailUp ? `H${tailX - 12}L${tailX} ${-TAIL}L${tailX + 6} 0` : '';
  const below = tailUp ? '' : `H${tailX + 6}L${tailX} ${height + TAIL}L${tailX - 12} ${height}`;
  // One line around the body and the tail, clockwise from the top left corner.
  outline.setAttribute('d', [
    `M${RADIUS} 0${above}H${width - RADIUS}${corner(width, RADIUS)}`,
    `V${height - RADIUS}${corner(width - RADIUS, height)}${below}`,
    `H${RADIUS}${corner(0, height - RADIUS)}V${RADIUS}${corner(RADIUS, 0)}Z`,
  ].join(''));
}

/** Every message names its line: the app may be a line further already. @param {string} channel @param {unknown} [value] */
function tell(channel, value) {
  if (state) bridge.send(channel, state.line, value);
}

bubble.addEventListener('click', ({ target }) => {
  if (target instanceof Element && !target.closest('#form, #ignore, #close')) tell('click');
});
ignore.addEventListener('click', () => tell('ignore'));
close.addEventListener('click', () => tell('close'));
form.addEventListener('submit', (event) => {
  event.preventDefault();
  tell('send', field.value);
});
field.addEventListener('input', () => tell('draft', field.value !== ''));
// After a failure, or back from another window, the field does not have the keyboard until it is clicked.
field.addEventListener('pointerdown', () => tell('write'));
document.addEventListener('keydown', (event) => {
  // This key belongs to the input method that is putting a word together.
  if (event.isComposing) return;
  if (event.key === 'Escape') tell('close');
  if (event.key === 'Enter' && !event.shiftKey && event.target === field) {
    event.preventDefault();
    form.requestSubmit();
  }
});

/**
 * @template {Element} T
 * @param {string} id
 * @param {new () => T} type
 */
function element(id, type) {
  const found = document.getElementById(id);
  if (found instanceof type) return found;
  throw new Error(`#${id} is missing`);
}
