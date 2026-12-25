// The app's own small windows. Their pages come from `ui/`, get everything they show as data, and can go nowhere else.

import { BrowserWindow, Menu, screen } from 'electron';
import { join } from 'node:path';

/** @import { BrowserWindowConstructorOptions } from 'electron' */
/** @import { MenuEntry } from './pet-talk.js' */

/**
 * A hidden window with a page in it.
 * @param {string} name of the file in `ui/`
 * @param {BrowserWindowConstructorOptions} [options]
 */
export function openPage(name, options) {
  const window = new BrowserWindow({
    ...options,
    show: false,
    webPreferences: {
      preload: join(import.meta.dirname, 'ui', 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // It would fetch dictionaries from the internet.
      spellcheck: false,
      // A hidden page has to measure itself and be up to date before it is shown.
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });
  const { webContents } = window;
  webContents.on('will-navigate', (event) => event.preventDefault());
  webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  webContents.session.setPermissionRequestHandler((_webContents, _permission, answer) => answer(false));
  // After a pause, in case it crashes again and again.
  webContents.on('render-process-gone', () => setTimeout(() => window.isDestroyed() || webContents.reload(), 1_000));
  window.loadFile(join(import.meta.dirname, 'ui', `${name}.html`));
  return window;
}

/**
 * A page that floats over Orca, also over a full-screen one, without a frame, a shadow or a place in the taskbar.
 * @param {string} name
 * @param {BrowserWindowConstructorOptions} [options]
 */
export function openFloatingPage(name, options) {
  const { platform } = process;
  const window = openPage(name, {
    // On Windows a tool window is left out of Alt+Tab, on Linux the taskbars leave it out. One that cannot have the keyboard is no
    // business of a Linux window manager: it stays where it is put, over everything. Only Sway gives it the keyboard all the same,
    // unless it calls itself a message.
    type: platform === 'darwin' ? 'panel' : platform === 'linux' && !options?.focusable ? 'notification' : 'toolbar',
    frame: false,
    transparent: true,
    hasShadow: false,
    roundedCorners: false,
    thickFrame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: false,
    // Orca stays the active app, so every click here is a "first" one and must still press the button under it.
    acceptFirstMouse: true,
    ...options,
  });
  window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  return window;
}

/**
 * A single clear point for a message box to hang on, on the screen the owner has just clicked. On macOS a message box without a
 * window stops the whole app while it is open, and with it the bubbles of agents that need an answer.
 * @param {{ x: number, y: number }} [at]
 */
export function openHolder(at = middle()) {
  const window = new BrowserWindow({
    ...at,
    width: 1,
    height: 1,
    show: false,
    frame: false,
    transparent: true,
    hasShadow: false,
    roundedCorners: false,
    resizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
  });
  window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  window.show();
  return window;
}

/** Of the screen the pointer is on, a little above the centre. */
function middle() {
  const { x, y, width, height } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  return { x: Math.round(x + width / 2), y: Math.round(y + height / 5) };
}

/**
 * The menu on a window of its own, which has the keyboard until it closes. Windows tells an app about a click beside its menu only
 * while the app is in front, so without that the menu would stay open.
 * @param {MenuEntry[]} entries @param {{ at?: { x: number, y: number }, closed?: () => void }} [options]
 */
export function openMenu(entries, { at, closed = () => {} } = {}) {
  const window = openHolder(at);
  Menu.buildFromTemplate(entries).popup({
    window,
    x: 0,
    y: 0,
    callback() {
      closed();
      // Not while the menu is still being closed on it.
      setImmediate(() => window.destroy());
    },
  });
}
