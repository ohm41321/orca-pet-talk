// All a page can do: tell the app something and hear from it.

const { contextBridge, ipcRenderer } = require('electron');

/** @typedef {{ send(channel: string, ...values: unknown[]): void, on(channel: string, run: (value: any) => void): void }} Bridge */

/** @type {Bridge} */
const bridge = {
  send: (channel, ...values) => ipcRenderer.send(channel, ...values),
  on: (channel, run) => {
    ipcRenderer.on(channel, (_event, value) => run(value));
  },
};
contextBridge.exposeInMainWorld('bridge', bridge);
