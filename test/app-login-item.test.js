import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { LoginItem } from '../app/login-item.js';
import { readPersona } from '../core/persona.js';

/** @import { App, LoginItemSettings, Settings } from 'electron' */

const persona = readPersona(readFileSync(new URL('../characters/mochi/character.json', import.meta.url), 'utf8'));

/** @param {Partial<LoginItemSettings>} [settings] */
function fakeApp(settings = {}, isPackaged = true) {
  /** @type {Settings[]} */
  const changes = [];
  const app = {
    isPackaged,
    getLoginItemSettings: () => /** @type {LoginItemSettings} */ (settings),
    setLoginItemSettings: (/** @type {Settings} */ change) => void changes.push(change),
  };
  return { app: /** @type {Pick<App, 'isPackaged'|'getLoginItemSettings'|'setLoginItemSettings'>} */ (app), changes };
}

test('only an installed app can open at login', () => {
  assert.equal(new LoginItem({ persona, app: fakeApp({}, false).app }).isAvailable, false);
  assert.equal(new LoginItem({ persona, app: fakeApp().app }).isAvailable, true);
});

test('macOS and Windows keep it themselves', () => {
  for (const platform of /** @type {const} */ (['darwin', 'win32'])) {
    const { app, changes } = fakeApp();
    const item = new LoginItem({ persona, app, platform });
    item.isOn = true;
    item.isOn = false;
    assert.deepEqual(changes, [{ openAtLogin: true, name: 'mochi-pet-talk' }, { openAtLogin: false, name: 'mochi-pet-talk' }]);
  }
  const switchedOff = fakeApp({ openAtLogin: true, executableWillLaunchAtLogin: false }).app;
  assert.equal(new LoginItem({ persona, app: switchedOff, platform: 'win32' }).isOn, false, 'switched off in the Task Manager');
  assert.equal(new LoginItem({ persona, app: fakeApp({ openAtLogin: true }).app, platform: 'darwin' }).isOn, true);
});

test('on Linux it is a file in the autostart folder', (t) => {
  const config = mkdtempSync(join(tmpdir(), 'pet-login-'));
  const before = { config: process.env.XDG_CONFIG_HOME, argv: process.argv, execPath: process.execPath };
  t.after(() => {
    if (before.config === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = before.config;
    Object.assign(process, { argv: before.argv, execPath: before.execPath });
    rmSync(config, { recursive: true, force: true });
  });
  process.env.XDG_CONFIG_HOME = config;
  process.execPath = '/opt/100% "pets" $HOME/PetTalk';
  process.argv = ['PetTalk', '--ozone-platform=x11'];

  /** @type {string[]} */
  const errors = [];
  const item = new LoginItem({ persona, app: fakeApp().app, platform: 'linux', showError: (message) => errors.push(message) });
  assert.equal(item.isOn, false);
  item.isOn = true;
  assert.equal(item.isOn, true);
  const file = join(config, 'autostart', 'mochi-pet-talk.desktop');
  assert.deepEqual(readFileSync(file, 'utf8').split('\n'), [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Mochi Pet Talk',
    String.raw`Exec="/opt/100%% \\"pets\\" \\$HOME/PetTalk" "--ozone-platform=x11"`,
    '',
  ]);
  // How a desktop's own list of login programs switches one off: the file stays.
  const entry = readFileSync(file, 'utf8');
  for (const off of ['Hidden=true', 'X-GNOME-Autostart-enabled=false', 'X-GNOME-Autostart-enabled = false ']) {
    writeFileSync(file, `${entry}${off}\n`);
    assert.equal(item.isOn, false, off);
  }
  for (const on of ['Hidden=false', 'X-GNOME-Autostart-enabled=true', '#Hidden=true', '[Desktop Action x]\nHidden=true']) {
    writeFileSync(file, `${entry}${on}\n`);
    assert.equal(item.isOn, true, on);
  }
  writeFileSync(file, `${entry}Hidden=true\n`);
  item.isOn = true;
  assert.equal(item.isOn, true, 'the menu can switch it on again');
  item.isOn = false;
  assert.equal(existsSync(file), false);
  item.isOn = false;
  assert.deepEqual(errors, []);

  rmSync(join(config, 'autostart'), { recursive: true });
  writeFileSync(join(config, 'autostart'), 'in the way');
  item.isOn = true;
  assert.equal(errors.length, 1, 'the owner is told when it does not work');
});
