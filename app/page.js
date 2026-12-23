// The app's own small windows. Their pages come from `ui/`, get everything they show as data, and can go nowhere else.

import { BrowserWindow, screen } from 'electron';
import { join } from 'node:path';

/** @import { BrowserWindowConstructorOptions } from 'electron' */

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
  const window = openPage(name, {
    // On Windows a tool window is left out of Alt+Tab, on Linux the taskbars leave it out.
    type: process.platform === 'darwin' ? 'panel' : 'toolbar',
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
 */
export function openHolder() {
  const { x, y, width, height } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const window = new BrowserWindow({
    x: Math.round(x + width / 2),
    y: Math.round(y + height / 5),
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
