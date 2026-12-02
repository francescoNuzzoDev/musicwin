// Is a fullscreen or maximised window covering the widget's display? The decision is a pure function
// (checked by fullscreen.check.js); createFullscreenWatcher reads its inputs through Win32.
//   'normal'  the widget, as always
//   'dock'    a fullscreen or maximised window covers the widget's display: the round dock instead
//   'hidden'  an exclusive Direct3D game or presentation mode: nothing at all
const QUNS_RUNNING_D3D_FULL_SCREEN = 3;
const QUNS_PRESENTATION_MODE = 4;
const NORMAL = Object.freeze({ mode: 'normal', monitor: 0, trackedHwnd: 0 });

const sameRect = (a, b) => a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom;
// Maximised (it hides the widget just as well), or exactly its monitor: fullscreen. Never
// "contains" for the latter: a window merely larger than its monitor is neither.
const coversMonitor = (w) => !!w && !w.minimised && (w.maximised || sameRect(w.rect, w.monitorRect));

/**
 * quns: SHQueryUserNotificationState · fg / tracked: the foreground window and the fullscreen
 * window seen before, as { hwnd, monitor, rect, monitorRect, isShell, isOwn, minimised, maximised } or
 * null · widgetMonitor: the widget's monitor · previous: the last result
 * isShell: a window of Windows itself (explorer.exe or one of SHELL_HOSTS) · isOwn: MusicWin's
 */
function decideMode({ quns, fg, tracked = null, widgetMonitor, previous = NORMAL }) {
  // The shell's own state is only trusted for these two: its "busy" is per user, not per
  // display, and packaged apps report QUNS_APP instead
  if (quns === QUNS_RUNNING_D3D_FULL_SCREEN || quns === QUNS_PRESENTATION_MODE) {
    return { mode: 'hidden', monitor: 0, trackedHwnd: 0 };
  }
  // No foreground window for a moment (switching windows, UAC, lock screen): as before
  if (!fg) return previous;
  if (!fg.isShell && !fg.isOwn && fg.monitor === widgetMonitor && coversMonitor(fg)) {
    return { mode: 'dock', monitor: widgetMonitor, trackedHwnd: fg.hwnd };
  }
  // The fullscreen app is still there while the focus is elsewhere: on MusicWin, on the shell
  // (Alt+Tab, Task View) or on another display. Another window on the same display ends it.
  const elsewhere = fg.isOwn || fg.isShell || fg.monitor !== widgetMonitor;
  if (elsewhere && tracked && tracked.monitor === widgetMonitor && coversMonitor(tracked)) {
    return { mode: 'dock', monitor: widgetMonitor, trackedHwnd: tracked.hwnd };
  }
  return NORMAL;
}

const MONITOR_DEFAULTTONEAREST = 2;
const MONITORINFO_SIZE = 40;
// Parts of Windows that run outside explorer.exe and come in front of a fullscreen app for a
// moment (Start, search, notifications and quick settings, Win+V and emoji, Game Bar), or
// cover the whole monitor without being an app (the Win+Shift+S overlay): like explorer.exe,
// they neither end the dock nor start it.
const SHELL_HOSTS = new Set([
  'startmenuexperiencehost.exe',
  'searchhost.exe',
  'searchapp.exe', // Windows 10's search
  'shellexperiencehost.exe',
  'shellhost.exe', // quick settings and notifications on Windows 11 24H2
  'textinputhost.exe',
  'screenclippinghost.exe',
  'snippingtool.exe',
  'gamebar.exe',
  'lockapp.exe',
]);
// A process id can be reused by another program: a cached answer is read again after a while
const SHELL_CACHE_MS = 60 * 1000;
// File Explorer's folder windows live in explorer.exe too, but they are ordinary windows:
// maximised, they cover the widget like any other
const EXPLORER_WINDOW = 'CabinetWClass';

/**
 * win32: from win32.js · ownPid: process.pid (MusicWin's windows belong to the main process)
 * getWidgetWindow: the widget BrowserWindow (its display is the one that matters, also while
 * it is hidden) · onChange({ mode, monitor }): when the mode or the display changes
 */
function createFullscreenWatcher({ win32, ownPid, getWidgetWindow, onChange }) {
  let state = NORMAL;
  let shellHwnd = 0;
  let shellPid = 0;

  const shellHosts = new Map(); // pid -> { shell, at }
  const nameBuf = Buffer.alloc(512);
  const className = (hwnd) => {
    const n = win32.GetClassNameW(hwnd, nameBuf, 256);
    return n > 0 ? nameBuf.toString('utf16le', 0, n * 2) : '';
  };

  const pidOf = (hwnd) => {
    const out = [0];
    win32.GetWindowThreadProcessId(hwnd, out);
    return out[0];
  };

  function isShellPid(pid) {
    if (pid === shellPid) return true;
    const now = Date.now();
    const known = shellHosts.get(pid);
    if (known && now - known.at < SHELL_CACHE_MS) return known.shell;
    const shell = SHELL_HOSTS.has(win32.exeName(pid));
    if (shellHosts.size > 64) shellHosts.clear();
    shellHosts.set(pid, { shell, at: now });
    return shell;
  }

  function info(hwnd) {
    if (!hwnd || !win32.IsWindow(hwnd)) return null;
    const rect = {};
    if (!win32.GetWindowRect(hwnd, rect)) return null;
    const monitor = Number(win32.MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST));
    const mi = { cbSize: MONITORINFO_SIZE };
    if (!win32.GetMonitorInfoW(monitor, mi)) return null;
    const pid = pidOf(hwnd);
    return {
      hwnd,
      monitor,
      rect,
      monitorRect: mi.rcMonitor,
      isOwn: pid === ownPid,
      isShell: pid !== ownPid && isShellPid(pid) && className(hwnd) !== EXPLORER_WINDOW,
      minimised: !!win32.IsIconic(hwnd),
      maximised: !!win32.IsZoomed(hwnd),
    };
  }

  /** notify: false when the caller reads the result itself (no onChange back into it) */
  function check({ notify = true } = {}) {
    const widget = getWidgetWindow();
    if (!widget || widget.isDestroyed()) return state;
    try {
      // explorer.exe: the desktop, the taskbars, Alt+Tab and Task View (looked up again if
      // explorer restarts)
      const shell = Number(win32.GetShellWindow());
      if (shell !== shellHwnd) {
        shellHwnd = shell;
        shellPid = shell ? pidOf(shell) : 0;
      }
      const q = [0];
      const quns = win32.SHQueryUserNotificationState(q) === 0 ? q[0] : 0;
      const next = decideMode({
        quns,
        fg: info(Number(win32.GetForegroundWindow())),
        tracked: info(state.trackedHwnd),
        widgetMonitor: Number(win32.MonitorFromWindow(win32.hwndOf(widget), MONITOR_DEFAULTTONEAREST)),
        previous: state,
      });
      const changed = next.mode !== state.mode || next.monitor !== state.monitor;
      state = next;
      if (changed) {
        if (process.env.MUSICWIN_DEBUG) console.log(new Date().toISOString().slice(11, 19), 'screen', state.mode, `quns=${quns}`);
        if (notify) onChange({ mode: state.mode, monitor: state.monitor });
      }
    } catch (err) {
      console.error('fullscreen check', err);
    }
    return state;
  }

  return { check };
}

module.exports = { decideMode, NORMAL, createFullscreenWatcher };
