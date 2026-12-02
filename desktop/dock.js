// The dock: a small always-on-top window on the right edge of a display, shown instead of
// the widget while a fullscreen app covers it (see fullscreen.js). It never takes the focus
// (the fullscreen app would leave fullscreen), and lets clicks through to the app underneath
// until the pointer comes close (renderer/dock.js asks for clicks with dock-interactive).
const { BrowserWindow, screen } = require('electron');
const path = require('path');
const { createFader } = require('./fader');

// Room for the open pill; the circle's centre sits on the right side, so half of it shows
const WIDTH = 340;
const HEIGHT = 120;
// After its page has loaded: time for the state and the cover to arrive and be drawn
const READY_MS = 250;
const HWND_TOPMOST = -1;
const SWP_NOSIZE = 0x1;
const SWP_NOMOVE = 0x2;
const SWP_NOACTIVATE = 0x10;

/**
 * getDockY / setDockY: the dock's centre as a fraction (0..1) of the display's height
 * (its bounds: in fullscreen there is no taskbar) · openAtStart: development, keeps the pill open
 */
function createDock({ win32, getDockY, setDockY, openAtStart = false }) {
  let win = null;
  let display = null;
  let drag = null;
  let ready = false; // the page has loaded and had a moment to draw the music
  let pending = false; // asked to show before that
  const fader = createFader(() => win);

  function create() {
    ready = false;
    win = new BrowserWindow({
      width: WIDTH,
      height: HEIGHT,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      roundedCorners: false,
      hasShadow: false,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      focusable: false,
      alwaysOnTop: true,
      show: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    // Above fullscreen windows too
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setIgnoreMouseEvents(true, { forward: true });
    win32?.removeBorder(win);
    win.loadFile(path.join(__dirname, 'renderer', 'dock.html'));
    // The window is made the first time it is needed (a renderer less for whoever never goes
    // fullscreen): it appears once its page has the state and the cover, not as an empty circle
    win.webContents.once('did-finish-load', () => setTimeout(() => {
      ready = true;
      if (pending) appear();
    }, READY_MS));
    win.on('closed', () => {
      win = null;
      ready = pending = false;
    });
  }

  function appear() {
    pending = false;
    if (!win) return;
    // Always collapsed and click-through when it appears, whatever happened before it went
    win.setIgnoreMouseEvents(true, { forward: true });
    win.webContents.send('dock-open', openAtStart);
    fader.show();
  }

  const yRange = (b) => [b.y, b.y + b.height - HEIGHT];
  const clampY = (b, y) => Math.round(Math.min(Math.max(y, yRange(b)[0]), yRange(b)[1]));

  function place() {
    if (!win || !display) return;
    const b = display.bounds;
    win.setBounds({ x: b.x + b.width - WIDTH, y: clampY(b, b.y + b.height * getDockY() - HEIGHT / 2), width: WIDTH, height: HEIGHT });
  }

  return {
    window: () => win,
    shown: () => fader.shown(),
    /** display: the Electron Display the fullscreen app covers */
    show(d) {
      if (!win) create();
      const appearing = !fader.shown();
      // Placed when it appears or moves to another display: not on every state update,
      // which would pull it back to the saved place in the middle of a drag
      const replace = appearing || d.id !== display?.id;
      display = d;
      if (replace && !drag) place();
      if (!appearing) return;
      if (ready) appear();
      else pending = true;
    },
    hide() {
      pending = false;
      // Called at every state update while there is no fullscreen app: nothing to do then
      if (!win || !fader.shown()) return;
      win.webContents.send('dock-open', false);
      // No pointer moves during the fade-out either, or a pointer near the edge would open the
      // pill again and leave the window catching clicks once hidden
      win.setIgnoreMouseEvents(true);
      fader.hide();
    },
    setDisplay(d) {
      display = d;
      // In the middle of a drag the cursor decides; the drag's end saves the place
      if (!drag) place();
    },
    // A borderless game can make itself topmost again when it is activated: back on top
    keepOnTop() {
      if (!win || !win32 || !fader.shown()) return;
      win32.SetWindowPos(win32.hwndOf(win), HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    },
    /** on: the page takes clicks (pill open, pointer on it); off: clicks go through, moves still come */
    interactive(on) {
      // Not while it fades out or is hidden: hide() and show() decide the mouse then
      if (!win || !fader.shown()) return;
      if (on) win.setIgnoreMouseEvents(false);
      else win.setIgnoreMouseEvents(true, { forward: true });
    },
    /** Moving the dock up and down the edge: follows the cursor, keeps its offset */
    drag(phase) {
      if (!win || !display) return;
      const b = display.bounds;
      const cursor = screen.getCursorScreenPoint();
      if (phase === 'start') {
        drag = { dy: cursor.y - win.getBounds().y };
      } else if (drag && phase === 'move') {
        win.setBounds({ x: b.x + b.width - WIDTH, y: clampY(b, cursor.y - drag.dy), width: WIDTH, height: HEIGHT });
      } else if (drag && phase === 'end') {
        drag = null;
        setDockY((win.getBounds().y + HEIGHT / 2 - b.y) / b.height);
      }
    },
  };
}

module.exports = { createDock };
