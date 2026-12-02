const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('widget', {
  // Synchronous so the page is translated before it is first painted
  strings: ipcRenderer.sendSync('get-strings'),
  onStrings: (cb) => ipcRenderer.on('strings', (_e, s) => cb(s)),
  getState: () => ipcRenderer.invoke('get-state'),
  onState: (cb) => ipcRenderer.on('state', (_e, s) => cb(s)),
  command: (cmd, extra) => ipcRenderer.send('command', cmd, extra),
  getSize: () => ipcRenderer.invoke('get-size'),
  onSize: (cb) => ipcRenderer.on('size', (_e, size) => cb(size)),
  sourceMenu: () => ipcRenderer.send('source-menu'),
  openSource: () => ipcRenderer.send('open-source'),
  contextMenu: () => ipcRenderer.send('context-menu'),
  dragStart: () => ipcRenderer.send('drag', 'start'),
  dragMove: () => ipcRenderer.send('drag', 'move'),
  dragEnd: () => ipcRenderer.send('drag', 'end'),

  // The dock over fullscreen apps
  dockInteractive: (on) => ipcRenderer.send('dock-interactive', !!on),
  dockDragStart: () => ipcRenderer.send('dock-drag', 'start'),
  dockDragMove: () => ipcRenderer.send('dock-drag', 'move'),
  dockDragEnd: () => ipcRenderer.send('dock-drag', 'end'),
  onDockOpen: (cb) => ipcRenderer.on('dock-open', (_e, on) => cb(on)),

  // Glass
  getTheme: () => ipcRenderer.invoke('get-theme'),
  onTheme: (cb) => ipcRenderer.on('theme', (_e, theme) => cb(theme)),
  getColors: () => ipcRenderer.invoke('get-colors'),
  onColors: (cb) => ipcRenderer.on('colors', (_e, c) => cb(c)),
  getClarity: () => ipcRenderer.invoke('get-clarity'),
  onClarity: (cb) => ipcRenderer.on('clarity', (_e, v) => cb(v)),
  getWallpaper: () => ipcRenderer.invoke('get-wallpaper'),
  requestGeometry: () => ipcRenderer.send('get-geometry'),
  onGeometry: (cb) => ipcRenderer.on('geometry', (_e, g) => cb(g)),
  onWallpaperChanged: (cb) => ipcRenderer.on('wallpaper-changed', cb),
});
