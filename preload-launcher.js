'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const call = (name, arg) => ipcRenderer.invoke(name, arg);
contextBridge.exposeInMainWorld('desk', {
  info: () => call('app:info'),
  setServer: url => call('server:set', { url }),
  me: () => call('auth:me'),
  login: (username, password) => call('auth:login', { username, password }),
  logout: () => call('auth:logout'),
  places: () => call('places:list'),
  play: place => call('game:play', { place }),
  setSettings: patch => call('settings:set', patch),
  openWeb: p => call('web:open', { path: p }),
  onGameClosed: cb => { ipcRenderer.on('game:closed', (e, reason) => cb(reason)); }
});
