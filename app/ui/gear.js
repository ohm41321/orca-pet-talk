/** @import { Bridge } from './preload.cjs' */

const bridge = /** @type {{ bridge: Bridge }} */ (/** @type {unknown} */ (window)).bridge;
const gear = /** @type {HTMLButtonElement} */ (document.getElementById('gear'));

bridge.on('state', (/** @type {{ label: string, language: string }} */ { label, language }) => {
  document.documentElement.lang = language;
  gear.ariaLabel = label;
  gear.title = label;
});
gear.addEventListener('click', () => bridge.send('open'));
