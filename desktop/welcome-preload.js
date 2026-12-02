// Bridge for the welcome window (first start, or "Setup guide…" in the menu)
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('welcome', {
  init: () => ipcRenderer.invoke('welcome-init'),
  strings: (lang) => ipcRenderer.invoke('welcome-strings', lang),
  finish: (choices) => ipcRenderer.invoke('welcome-finish', choices),
  close: () => ipcRenderer.send('welcome-close'),
});
