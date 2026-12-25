// The app's windows with an Electron that is not there: which one shows the bubble, and who has the keyboard.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import module from 'node:module';
import nodeTest, { after } from 'node:test';
import { readPersona } from '../core/persona.js';
import { createSpeech } from '../core/speech.js';

/** @import { Rect } from '../core/placement.js' */
/** @import { BubbleState } from '../app/bubble-window.js' */

const persona = readPersona(readFileSync(new URL('../characters/mochi/character.json', import.meta.url), 'utf8'));
const place = { window: { x: 0, y: 0, width: 1200, height: 800 }, pet: { x: 900, y: 600, width: 180, height: 180 }, exact: true };

/** Every window made since the last `reset`. @type {FakeWindow[]} */
let windows = [];
/** What happened to the keyboard and the menus. @type {string[]} */
let log = [];
/** @type {((bounds: Rect, window: FakeWindow) => Rect)} */
let system = (bounds) => bounds;
/** @type {FakeWindow|null} */
let focused = null;

class FakeWindow extends EventEmitter {
  isShown = false;
  isOver = false;
  /** @type {Rect[]} */
  asked = [];
  /** @type {BubbleState|null} */
  state = null;

  /** @param {any} options */
  constructor(options) {
    super();
    this.options = options;
    this.canFocus = options.focusable !== false;
    this.webContents = Object.assign(new EventEmitter(), {
      ipc: new EventEmitter(),
      session: { setPermissionRequestHandler() {} },
      setWindowOpenHandler() {},
      send: (/** @type {string} */ _channel, /** @type {any} */ state) => (this.state = state),
      focus() {},
    });
    windows.push(this);
  }

  loadFile() {}
  setVisibleOnAllWorkspaces() {}
  setSkipTaskbar() {}
  setFocusable(/** @type {boolean} */ can) { this.canFocus = can; }
  isFocusable() { return this.canFocus; }
  isVisible() { return this.isShown; }
  isDestroyed() { return this.isOver; }
  isFocused() { return focused === this; }
  focus() { if (this.canFocus && this.isShown) focused = this; }
  show() { this.isShown = true; this.focus(); }
  showInactive() { this.isShown = true; }
  hide() { this.isShown = false; if (focused === this) focused = null; }
  destroy() { this.hide(); this.isOver = true; }
  setBounds(/** @type {Rect} */ bounds) { this.asked.push(bounds); this.bounds = system(bounds, this); }
  getBounds() { return this.bounds; }

  /** The page is there. */
  load() { this.webContents.emit('did-finish-load'); }
  /** The page tells something about the line it has. @param {string} channel @param {unknown} [value] */
  tell(channel, value) { this.webContents.ipc.emit(channel, {}, this.state?.line, value); }
  /** The page has measured what it shows. */
  measure(width = 200, height = 90) { this.tell('size', { size: this.state?.size, width, height }); }
}

/** @type {any[]} */
let menus = [];
const Menu = {
  buildFromTemplate: (/** @type {any[]} */ entries) => ({
    entries,
    popup(/** @type {any} */ options) { menus.push({ entries, ...options }); },
  }),
};
const screen = {
  getCursorScreenPoint: () => ({ x: 10, y: 10 }),
  getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1000, height: 1000 } }),
};
class Tray extends EventEmitter {
  setToolTip() {}
}
Object.assign(globalThis, { fakeElectron: { BrowserWindow: FakeWindow, Menu, Notification: class {}, Tray, screen } });
const names = ['BrowserWindow', 'Menu', 'Notification', 'Tray', 'screen'];
const source = `export const { ${names.join(', ')} } = globalThis.fakeElectron;`;
module.registerHooks?.({
  resolve: (name, context, next) => (name === 'electron' ? { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true } : next(name, context)),
});

/** @param {string} name @param {() => Promise<void>} run */
const test = (name, run) => nodeTest(name, { skip: !module.registerHooks && 'needs Node 22.15' }, run);

const real = process.platform;
after(() => Object.defineProperty(process, 'platform', { value: real }));

/** The app's module as it is on that system. @param {NodeJS.Platform} platform @param {string} name */
async function on(platform, name) {
  Object.defineProperty(process, 'platform', { value: platform });
  windows = [];
  menus = [];
  log = [];
  focused = null;
  system = (bounds) => bounds;
  return import(`../app/${name}.js?${platform}`);
}

/** @param {NodeJS.Platform} platform */
async function bubbleOn(platform) {
  const { BubbleWindow } = /** @type {typeof import('../app/bubble-window.js')} */ (await on(platform, 'bubble-window'));
  const note = (/** @type {string} */ what) => () => void log.push(what);
  const bubble = new BubbleWindow({
    persona, focusOrca: note('orca'), on: { click: note('click'), close: note('close'), ignore: note('ignore'), send: note('send') },
  });
  const [reader] = windows;
  reader.load();
  bubble.place(place);
  return { bubble, reader };
}
const speech = createSpeech({ text: 'Really?', mood: null, cwd: '/a', source: 'agent', at: 0 });

test('on Linux an answer is written in a window of its own, and the other one never has the keyboard', async () => {
  const { bubble, reader } = await bubbleOn('linux');
  assert.equal(reader.options.focusable, false);
  assert.equal(reader.options.type, 'notification');
  bubble.say(speech, false);
  assert.equal(windows.length, 1, 'nothing to answer');

  bubble.say(speech, true);
  const [, writer] = windows;
  assert.equal(writer.options.focusable, true);
  writer.load();
  bubble.show();
  reader.measure();
  assert.deepEqual([reader.isShown, writer.isShown], [true, false]);
  const { bounds } = bubble;

  bubble.answer('writing');
  assert.deepEqual([reader.isShown, writer.isShown], [true, false], 'the line does not go away until the field is drawn');
  assert.deepEqual(bubble.bounds, bounds);
  assert.ok(bubble.isBusy, 'the time does not run out in between');
  reader.measure();
  assert.equal(writer.isShown, false, 'what the other page says does not count');
  assert.equal(writer.state?.answer, 'writing');
  writer.measure(200, 130);
  assert.deepEqual([reader.isShown, writer.isShown, focused === writer], [false, true, true]);
  assert.equal(bubble.bounds?.height, 146, 'with the room around it');

  writer.tell('draft', true);
  bubble.answer('sending');
  assert.deepEqual([writer.isShown, focused, log], [true, null, ['orca']], 'the keyboard goes back');
  writer.measure(200, 130);
  bubble.answer('failed', 'no');
  writer.measure(200, 150);
  assert.deepEqual([reader.isShown, writer.isShown, focused], [false, true, null], 'what was written is still in its field');
  writer.tell('write');
  assert.equal(focused, writer);

  bubble.say({ ...speech, text: 'Next' }, false);
  reader.measure();
  assert.deepEqual([reader.isShown, writer.isShown, focused], [true, false, null]);
  assert.deepEqual(log, ['orca', 'orca']);
  assert.ok(!bubble.isBusy);
  bubble.hide();
  assert.deepEqual([reader.isShown, writer.isShown, log.length], [false, false, 2], 'it never had the keyboard, so nobody gets it back');
  bubble.destroy();
  assert.ok(reader.isOver && writer.isOver);
});

test('on Linux a bubble can go, or say something else, before the field is drawn', async () => {
  const { bubble, reader } = await bubbleOn('linux');
  bubble.say(speech, true);
  const [, writer] = windows;
  writer.load();
  bubble.show();
  reader.measure();
  bubble.answer('writing');
  bubble.hide();
  assert.deepEqual([reader.isShown, writer.isShown, bubble.bounds, bubble.isBusy], [false, false, null, false]);
  writer.measure();
  assert.equal(writer.isShown, false);

  bubble.say(speech, true);
  bubble.show();
  reader.measure();
  bubble.answer('writing');
  bubble.say(speech, true);
  reader.measure();
  assert.deepEqual([reader.isShown, writer.isShown, bubble.isBusy], [true, false, false]);
  bubble.hide();
  assert.deepEqual([reader.isShown, log], [false, []]);
});

for (const platform of /** @type {const} */ (['darwin', 'win32'])) {
  test(`one window does for everything on ${platform}`, async () => {
    const { bubble, reader } = await bubbleOn(platform);
    bubble.say(speech, true);
    bubble.show();
    reader.measure();
    assert.ok(!reader.canFocus);
    bubble.answer('writing');
    reader.measure(200, 130);
    assert.equal(focused, reader);
    bubble.answer('sending');
    assert.deepEqual([reader.isShown, reader.canFocus, focused], [true, false, null]);
    assert.deepEqual(log, platform === 'darwin' ? [] : ['orca']);
    assert.equal(windows.length, 1);
  });
}

test('on Windows a bubble that comes to a monitor with another scale gets its size there too', async () => {
  const { bubble, reader } = await bubbleOn('win32');
  // The first time Windows counts with the scale of the monitor the window comes from.
  system = (bounds, window) => (window.asked.length === 1 ? { ...bounds, width: bounds.width * 1.5, height: bounds.height * 1.5 } : bounds);
  bubble.say(speech, false);
  bubble.show();
  reader.measure();
  assert.equal(reader.getBounds()?.width, reader.asked[0].width);
  assert.equal(reader.asked.length, 2);
  // A pixel more or less is how a scaled display counts.
  system = (bounds) => ({ ...bounds, width: bounds.width + 1 });
  bubble.place({ ...place, pet: { ...place.pet, x: 700 } });
  assert.equal(reader.asked.length, 3);
});

test('on Windows the gear\'s menu is on a window that has the keyboard, so that a click beside it closes it', async () => {
  const { GearWindow } = /** @type {typeof import('../app/gear-window.js')} */ (await on('win32', 'gear-window'));
  let chosen = 0;
  const gear = new GearWindow({ label: 'Settings', language: 'en', menu: () => [{ label: 'x', click: () => (chosen += 1) }] });
  gear.show(place.pet);
  const [button] = windows;
  button.tell('open');
  const [, holder] = windows;
  assert.equal(focused, holder);
  assert.equal(menus[0].window, holder);
  const { x = 0, y = 0 } = button.getBounds() ?? {};
  assert.deepEqual([holder.options.x, holder.options.y, menus[0].x, menus[0].y], [x, y + 34, 0, 0], 'below the gear');
  assert.ok(gear.takes({ x: 0, y: 0 }));
  gear.hide();
  assert.ok(button.isShown, 'the gear stays with its menu');
  menus[0].callback();
  assert.ok(!holder.isOver, 'not yet: the menu is still closing');
  await new Promise(setImmediate);
  assert.ok(holder.isOver);
  gear.hide();
  assert.ok(!button.isShown);
  assert.equal(chosen, 0);
});

test('elsewhere it is on the gear itself', async () => {
  for (const platform of /** @type {const} */ (['darwin', 'linux'])) {
    const { GearWindow } = /** @type {typeof import('../app/gear-window.js')} */ (await on(platform, 'gear-window'));
    const gear = new GearWindow({ label: 'Settings', language: 'en', menu: () => [] });
    gear.show(place.pet);
    windows[0].tell('open');
    assert.equal(windows.length, 1);
    assert.equal(menus[0].window, windows[0]);
    assert.equal(focused, null);
  }
});

test('the tray\'s menu can be opened without the tray', async () => {
  const { PetTray } = /** @type {typeof import('../app/tray.js')} */ (await on('linux', 'tray'));
  const tray = new PetTray({ name: 'Mochi Pet Talk', menu: () => [{ label: 'x' }] });
  tray.open();
  tray.open();
  assert.deepEqual([windows.length, menus.length, focused === windows[0]], [1, 1, true], 'once is enough');
  assert.deepEqual(menus[0].entries, [{ label: 'x' }]);
  menus[0].callback();
  await new Promise(setImmediate);
  assert.ok(windows[0].isOver);
  tray.open();
  assert.equal(menus.length, 2);
});
