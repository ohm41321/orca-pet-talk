/** @import { Bridge } from './preload.cjs' */

const bridge = /** @type {{ bridge: Bridge }} */ (/** @type {unknown} */ (window)).bridge;
const audio = new Audio();
const end = () => bridge.send('ended');

bridge.on('play', (/** @type {string} */ url) => {
  audio.src = url;
  audio.play().catch(end);
});
audio.addEventListener('ended', end);
