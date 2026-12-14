'use strict';
/* Exposed to the game page (public/01.html) as window.aquarationDesktop. Only the Aquaration server's own pages get it (main checks the origin). */
const { contextBridge, ipcRenderer } = require('electron');
const init = ipcRenderer.sendSync('game:init');
if (init) {
  contextBridge.exposeInMainWorld('aquarationDesktop', {
    isDesktop: true,
    version: init.version,
    settings: init.settings,
    setSettings: patch => ipcRenderer.send('game:settings', { quality: patch && patch.quality, sens: patch && patch.sens, fps: patch && patch.fps }),
    leave: () => ipcRenderer.send('game:leave'),
    toggleFullscreen: () => ipcRenderer.send('game:fullscreen')
  });
}
