// "Show desktop" (Win+D, the corner of the taskbar) hides every window, widgets included.
// A desktop widget should stay: when the desktop itself becomes the foreground window,
// bring the widget back above it without taking the focus.
// The same 250 ms loop also drives other periodic checks through onTick (the fullscreen
// check), so MusicWin keeps a single timer for them; nothing runs while shouldCheck() is false.
const CHECK_EVERY_MS = 250;
const DESKTOP_CLASSES = new Set(['WorkerW', 'Progman']);
const HWND_TOPMOST = -1;
const HWND_NOTOPMOST = -2;
const SWP_NOSIZE = 0x1;
const SWP_NOMOVE = 0x2;
const SWP_NOACTIVATE = 0x10;

function createDesktopKeeper({ win32, getWindow, isAlwaysOnTop, shouldCheck = () => true, onTick = () => {} }) {
  if (!win32) return { stop() {} };

  const nameBuf = Buffer.alloc(512);
  const className = (hwnd) => {
    const n = win32.GetClassNameW(hwnd, nameBuf, 256);
    return n > 0 ? nameBuf.toString('utf16le', 0, n * 2) : '';
  };

  let onDesktop = false;
  let ticks = 0;
  const timer = setInterval(() => {
    if (!shouldCheck()) return;
    onTick(++ticks);
    const win = getWindow();
    if (!win || win.isDestroyed() || !win.isVisible()) return;
    const fg = win32.GetForegroundWindow();
    const desktop = !!fg && DESKTOP_CLASSES.has(className(fg));
    if (desktop && !onDesktop) {
      // Briefly topmost puts it above the desktop layer; then back to a normal window
      const hwnd = win32.hwndOf(win);
      const flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE;
      win32.SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, flags);
      if (!isAlwaysOnTop()) win32.SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, flags);
    }
    onDesktop = desktop;
  }, CHECK_EVERY_MS);

  return { stop: () => clearInterval(timer) };
}

module.exports = { createDesktopKeeper };
