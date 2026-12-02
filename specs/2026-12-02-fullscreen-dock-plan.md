# Fullscreen dock Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use rcs:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When an app goes fullscreen over the MusicWin widget, show a small round "dock" on the right edge of that display (cover + progress ring) that opens into a pill with title and controls when the pointer comes close. Spec: `specs/2026-12-02-fullscreen-dock-design.md`.

**Architecture:** A fullscreen detector (`desktop/fullscreen.js`: a pure `decideMode()` plus a Win32 read through koffi) runs inside the existing `desktop-keeper.js` 250 ms loop. `main.js` combines its mode (`normal` / `dock` / `hidden`) with today's visibility rules and shows either the widget or a second window (`desktop/dock.js`, non-focusable, always on top, click-through until approached) with its own page (`renderer/dock.*`). Both pages get the same state; the cover/accent logic moves to `renderer/cover.js`, shared by both.

**Tech Stack:** Electron 45 (main + renderer, no bundler, plain scripts), koffi 2 (Win32 FFI), Node 22 for development, Windows 10/11.

**Two small changes from the approved checkpoint:**
- One more file, `desktop/fader.js`, because the fade becomes per window.
- `fullscreen.js` reports `{ mode, monitor }`. `main.js` gets the Electron `Display` from the widget's bounds: by definition it is the same display, and no physical→DIP conversion is needed.

**Conventions of this repo:**
- Code comments are in plain English, and say *why*.
- No semicolon-free style: semicolons everywhere.
- 2-space indent, single quotes.
- Commit messages are short English sentences ("Title and cover follow the track again"), ending with the `Co-Authored-By` line.
- There is no test runner.

**Paths:** All paths are relative to the repo root `C:\Users\francesco.nuzzo\Documents\Personal\musicwin`. Commands run in PowerShell.

---

### Task 0: Commit the title/cover fix already in the working tree

**Files:** `media-helper/Program.cs`, `desktop/renderer/player.js` (already modified, uncommitted).

- [ ] **Step 1: Check what is staged / modified**

Run: `git -C C:\Users\francesco.nuzzo\Documents\Personal\musicwin status --short`
Expected: ` M desktop/renderer/player.js`, ` M media-helper/Program.cs`, `?? specs/`

- [ ] **Step 2: Commit only the fix**

```powershell
cd C:\Users\francesco.nuzzo\Documents\Personal\musicwin
git add media-helper/Program.cs desktop/renderer/player.js
git commit -m @'
Covers are read by a child process; the last cover stays until the next arrives

On some PCs, once a process has opened a session's Thumbnail, Windows keeps handing that
process the same media properties: the timeline moves on, title and cover stay on the old
track. The helper now reads covers through a short-lived copy of itself
(MusicWin.Media.exe --art <id>), which also reports the track it saw, so a cover that
belongs to an older track is dropped. In the widget, after a track change the last cover
(image, glass, accent) stays up to 2 s until the new one arrives, instead of flashing to
the empty look.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
'@
```

Expected: one commit, 2 files changed. `specs/` stays untracked for now: it is committed with the feature.

---

### Task 1: Prerequisite – Node 22 for development

This PC has Node 8, which cannot run `npm install` for Electron 45 / electron-builder 26. Install a user-level Node, as was done for the .NET SDK. No admin rights are needed.

- [ ] **Step 1: Download and unpack Node 22**

```powershell
$dir = "$env:LOCALAPPDATA\Programs"
$zip = "$env:TEMP\node-v22.12.0-win-x64.zip"
Invoke-WebRequest https://nodejs.org/dist/v22.12.0/node-v22.12.0-win-x64.zip -OutFile $zip -UseBasicParsing
Expand-Archive $zip -DestinationPath $dir -Force
& "$dir\node-v22.12.0-win-x64\node.exe" --version
```

Expected: `v22.12.0`

- [ ] **Step 2: Install the app's dependencies**

```powershell
$env:PATH = "$env:LOCALAPPDATA\Programs\node-v22.12.0-win-x64;$env:LOCALAPPDATA\Microsoft\dotnet;$env:PATH"
cd C:\Users\francesco.nuzzo\Documents\Personal\musicwin\desktop
npm install
```

Expected: `added N packages`, no errors (warnings are fine).

Every later `npm` / `node` command in this plan assumes this `$env:PATH` line was run in the same shell.

- [ ] **Step 3: Check the app starts in development**

The installed MusicWin holds the single-instance lock, so quit it first (tray icon → right click → Quit), then:

```powershell
npm start
```

Expected: the widget appears (it shows Spotify's track). Close it from its context menu → Quit.

---

### Task 2: `desktop/win32.js` – one set of Win32 bindings

**Files:**
- Create: `desktop/win32.js`
- Modify: `desktop/desktop-keeper.js` (whole file)
- Modify: `desktop/main.js:283-315` (`removeWindowBorder`, `lendForeground`), `desktop/main.js:357`

- [ ] **Step 1: Create `desktop/win32.js`**

```js
// The Win32 functions MusicWin calls through koffi, declared once for the whole app.
// load() returns null when koffi or a DLL is missing: the features that need them stay off.
let lib;

// A BrowserWindow's HWND as a Number (HWNDs fit in 32 bits, also on 64-bit Windows)
function hwndOf(win) {
  const h = win.getNativeWindowHandle();
  return Number(h.length === 8 ? h.readBigInt64LE(0) : h.readInt32LE(0));
}

function load() {
  if (lib !== undefined) return lib;
  try {
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    const shell32 = koffi.load('shell32.dll');
    const dwmapi = koffi.load('dwmapi.dll');
    koffi.struct('MW_RECT', { left: 'int32_t', top: 'int32_t', right: 'int32_t', bottom: 'int32_t' });
    koffi.struct('MW_MONITORINFO', { cbSize: 'uint32_t', rcMonitor: 'MW_RECT', rcWork: 'MW_RECT', dwFlags: 'uint32_t' });
    const fn = {
      GetForegroundWindow: user32.func('intptr_t __stdcall GetForegroundWindow()'),
      GetShellWindow: user32.func('intptr_t __stdcall GetShellWindow()'),
      GetClassNameW: user32.func('int __stdcall GetClassNameW(intptr_t hWnd, _Out_ uint8_t *name, int max)'),
      GetWindowThreadProcessId: user32.func('uint32_t __stdcall GetWindowThreadProcessId(intptr_t hWnd, _Out_ uint32_t *pid)'),
      GetWindowRect: user32.func('bool __stdcall GetWindowRect(intptr_t hWnd, _Out_ MW_RECT *rect)'),
      MonitorFromWindow: user32.func('intptr_t __stdcall MonitorFromWindow(intptr_t hWnd, uint32_t flags)'),
      GetMonitorInfoW: user32.func('bool __stdcall GetMonitorInfoW(intptr_t hMonitor, _Inout_ MW_MONITORINFO *info)'),
      IsWindow: user32.func('bool __stdcall IsWindow(intptr_t hWnd)'),
      IsIconic: user32.func('bool __stdcall IsIconic(intptr_t hWnd)'),
      SetWindowPos: user32.func('bool __stdcall SetWindowPos(intptr_t hWnd, intptr_t after, int x, int y, int cx, int cy, uint32_t flags)'),
      AllowSetForegroundWindow: user32.func('int __stdcall AllowSetForegroundWindow(uint32_t pid)'),
      SHQueryUserNotificationState: shell32.func('int32_t __stdcall SHQueryUserNotificationState(_Out_ int32_t *state)'),
      DwmSetWindowAttribute: dwmapi.func('int __stdcall DwmSetWindowAttribute(intptr_t hwnd, uint32_t attr, _In_ uint32_t *value, uint32_t size)'),
    };
    lib = {
      ...fn,
      hwndOf,
      // Windows 11 draws a thin light outline around every window: not on ours
      removeBorder(win) {
        try {
          const DWMWA_BORDER_COLOR = 34;
          const DWMWA_COLOR_NONE = 0xfffffffe;
          fn.DwmSetWindowAttribute(hwndOf(win), DWMWA_BORDER_COLOR, Uint32Array.of(DWMWA_COLOR_NONE), 4);
        } catch (err) {
          console.error('window border', err); // older Windows: nothing to remove
        }
      },
    };
  } catch (err) {
    console.error('win32 unavailable', err);
    lib = null;
  }
  return lib;
}

module.exports = { load };
```

- [ ] **Step 2: Rewrite `desktop/desktop-keeper.js` on top of it (same behaviour)**

```js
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
```

- [ ] **Step 3: Use it in `desktop/main.js`**

After `const { createUpdater } = require('./updater');` (line 8) add:

```js
const win32 = require('./win32').load();
```

Replace the whole block from `// Windows 11 draws a thin light outline around every window: not on the widget` down to the end of `function lendForeground(pid) { … }` (lines 283–315) with:

```js
// Only the app that got the last input (the widget, just clicked) may bring a window to the
// front: it lends that right to the helper, which brings the player forward
function lendForeground(pid) {
  try {
    win32?.AllowSetForegroundWindow(pid);
  } catch (err) {
    console.error('foreground', err); // the helper falls back on its own
  }
}
```

In `createWindow()`, replace `removeWindowBorder(win);` with `win32?.removeBorder(win);`.

Replace `createDesktopKeeper({ getWindow: () => win, isAlwaysOnTop: () => !!config.alwaysOnTop });` with:

```js
    createDesktopKeeper({ win32, getWindow: () => win, isAlwaysOnTop: () => !!config.alwaysOnTop });
```

- [ ] **Step 4: Verify nothing changed for the user**

Run: `npm start` (in `desktop`, installed MusicWin quit).
Expected:
- The widget shows without the thin Windows 11 outline.
- Win+D leaves it on the desktop.
- Clicking the cover brings Spotify to the front.
- No `win32 unavailable` in the terminal.

---

### Task 3: `desktop/fullscreen.js` – the decision, and its check script

**Files:**
- Create: `desktop/fullscreen.js`
- Create: `desktop/fullscreen.check.js`

- [ ] **Step 1: Write the check script first**

`desktop/fullscreen.check.js`:

```js
// node desktop/fullscreen.check.js – the cases of decideMode (not part of the app)
const { decideMode } = require('./fullscreen');

const MON_A = 1;
const MON_B = 2;
const SCREEN_A = { left: 0, top: 0, right: 1920, bottom: 1080 };
const SCREEN_B = { left: 1920, top: 0, right: 4480, bottom: 1440 };
const SMALL = { left: 200, top: 100, right: 1400, bottom: 900 };
const MAXIMISED = { left: -8, top: -8, right: 1928, bottom: 1048 };
const win = (o = {}) => ({ hwnd: 100, monitor: MON_A, rect: SCREEN_A, monitorRect: SCREEN_A, isShell: false, isOwn: false, minimised: false, ...o });
const other = (o = {}) => win({ hwnd: 300, rect: SMALL, ...o });
const DOCKED = { mode: 'dock', monitor: MON_A, trackedHwnd: 100 };

const cases = [
  ['fullscreen video on the widget display', { quns: 2, fg: win(), widgetMonitor: MON_A }, 'dock'],
  ['packaged app reporting QUNS_APP', { quns: 7, fg: win(), widgetMonitor: MON_A }, 'dock'],
  ['shell says nothing, window is fullscreen', { quns: 5, fg: win(), widgetMonitor: MON_A }, 'dock'],
  ['ordinary window', { quns: 5, fg: other(), widgetMonitor: MON_A }, 'normal'],
  ['maximised window overhanging its monitor', { quns: 5, fg: win({ rect: MAXIMISED }), widgetMonitor: MON_A }, 'normal'],
  ['fullscreen on another display', { quns: 2, fg: win({ monitor: MON_B, rect: SCREEN_B, monitorRect: SCREEN_B }), widgetMonitor: MON_A }, 'normal'],
  ['exclusive Direct3D game', { quns: 3, fg: win(), widgetMonitor: MON_A }, 'hidden'],
  ['presentation mode', { quns: 4, fg: other(), widgetMonitor: MON_A }, 'hidden'],
  ['desktop covering the monitor', { quns: 5, fg: win({ isShell: true }), widgetMonitor: MON_A }, 'normal'],
  ['Task View over a fullscreen video', { quns: 2, fg: win({ hwnd: 200, isShell: true }), tracked: win(), widgetMonitor: MON_A, previous: DOCKED }, 'dock'],
  ['focus on another display, video still fullscreen', { quns: 5, fg: other({ monitor: MON_B, monitorRect: SCREEN_B }), tracked: win(), widgetMonitor: MON_A, previous: DOCKED }, 'dock'],
  ['Alt+Tab to an ordinary window on the same display', { quns: 5, fg: other(), tracked: win(), widgetMonitor: MON_A, previous: DOCKED }, 'normal'],
  ['tracked window minimised', { quns: 5, fg: other({ monitor: MON_B, monitorRect: SCREEN_B }), tracked: win({ minimised: true }), widgetMonitor: MON_A, previous: DOCKED }, 'normal'],
  ['tracked window closed', { quns: 5, fg: other({ monitor: MON_B, monitorRect: SCREEN_B }), tracked: null, widgetMonitor: MON_A, previous: DOCKED }, 'normal'],
  ['MusicWin itself in front', { quns: 2, fg: win({ hwnd: 400, isOwn: true }), tracked: win(), widgetMonitor: MON_A, previous: DOCKED }, 'dock'],
  ['no foreground window keeps the previous mode', { quns: 5, fg: null, tracked: win(), widgetMonitor: MON_A, previous: DOCKED }, 'dock'],
  ['no foreground window, nothing before', { quns: 5, fg: null, widgetMonitor: MON_A }, 'normal'],
];

let failed = 0;
for (const [name, input, want] of cases) {
  const got = decideMode(input).mode;
  if (got !== want) failed++;
  console.log(`${got === want ? 'ok  ' : 'FAIL'} ${name}: ${got}${got === want ? '' : ` (want ${want})`}`);
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exitCode = failed ? 1 : 0;
```

- [ ] **Step 2: Run it to see it fail**

Run: `node fullscreen.check.js` (in `desktop`)
Expected: `Error: Cannot find module './fullscreen'`

- [ ] **Step 3: Create `desktop/fullscreen.js` with `decideMode` (the watcher comes in Task 4)**

```js
// Is a fullscreen app covering the widget's display? The decision is a pure function
// (checked by fullscreen.check.js); createFullscreenWatcher reads its inputs through Win32.
//   'normal'  the widget, as always
//   'dock'    a fullscreen window covers the widget's display: the round dock instead
//   'hidden'  an exclusive Direct3D game or presentation mode: nothing at all
const QUNS_RUNNING_D3D_FULL_SCREEN = 3;
const QUNS_PRESENTATION_MODE = 4;
const NORMAL = Object.freeze({ mode: 'normal', monitor: 0, trackedHwnd: 0 });

const sameRect = (a, b) => a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom;
// Exactly its monitor, never "contains": a maximised window overhangs its monitor by its
// invisible resize border and must not count as fullscreen
const coversMonitor = (w) => !!w && !w.minimised && sameRect(w.rect, w.monitorRect);

/**
 * quns: SHQueryUserNotificationState · fg / tracked: the foreground window and the fullscreen
 * window seen before, as { hwnd, monitor, rect, monitorRect, isShell, isOwn, minimised } or
 * null · widgetMonitor: the widget's monitor · previous: the last result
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

module.exports = { decideMode, NORMAL };
```

- [ ] **Step 4: Run the check**

Run: `node fullscreen.check.js`
Expected: 17 lines starting with `ok`, then `all passed`.

---

### Task 4: `fullscreen.js` – the watcher that reads Win32

**Files:** Modify `desktop/fullscreen.js` (append before `module.exports`, and change the export).

- [ ] **Step 1: Add the watcher**

Before `module.exports = { decideMode, NORMAL };` insert:

```js
const MONITOR_DEFAULTTONEAREST = 2;
const MONITORINFO_SIZE = 40;

/**
 * win32: from win32.js · ownPid: process.pid (MusicWin's windows belong to the main process)
 * getWidgetWindow: the widget BrowserWindow (its display is the one that matters, also while
 * it is hidden) · onChange({ mode, monitor }): when the mode or the display changes
 */
function createFullscreenWatcher({ win32, ownPid, getWidgetWindow, onChange }) {
  let state = NORMAL;
  let shellHwnd = 0;
  let shellPid = 0;

  const pidOf = (hwnd) => {
    const out = [0];
    win32.GetWindowThreadProcessId(hwnd, out);
    return out[0];
  };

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
      isShell: pid === shellPid,
      isOwn: pid === ownPid,
      minimised: !!win32.IsIconic(hwnd),
    };
  }

  function check() {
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
        onChange({ mode: state.mode, monitor: state.monitor });
      }
    } catch (err) {
      console.error('fullscreen check', err);
    }
    return state;
  }

  return { check, mode: () => state.mode };
}
```

Change the export to:

```js
module.exports = { decideMode, NORMAL, createFullscreenWatcher };
```

- [ ] **Step 2: The check script still passes**

Run: `node fullscreen.check.js`
Expected: `all passed`.

(The watcher is wired and tried on Windows in Task 11.)

---

### Task 5: `renderer/cover.js` – cover and accent shared by both pages

**Files:**
- Create: `desktop/renderer/cover.js`
- Modify: `desktop/renderer/player.js` (top variables, `render()`, the cover section)
- Modify: `desktop/renderer/index.html:69-70`

- [ ] **Step 1: Create `desktop/renderer/cover.js`**

```js
// The cover of the session on screen, for the widget (player.js) and the dock (dock.js):
// the image, the accent colour taken from it, and a grace after a track change, when the new
// cover arrives a moment after the title: until then the last one stays (image, glass and
// accent), so the page doesn't flash to its empty look.
(() => {
  const ART_GRACE_MS = 2000;

  const probe = document.createElement('canvas');
  probe.width = probe.height = 24;
  const probeCtx = probe.getContext('2d', { willReadFrequently: true });

  // Average luminance (for the glass tint) and the most colorful tone (for the accent)
  function analyze(img) {
    probeCtx.clearRect(0, 0, 24, 24);
    probeCtx.drawImage(img, 0, 0, 24, 24);
    const px = probeCtx.getImageData(0, 0, 24, 24).data;
    let lum = 0;
    let wr = 0, wg = 0, wb = 0, wsum = 0;
    for (let i = 0; i < px.length; i += 4) {
      const r = px[i] / 255, g = px[i + 1] / 255, b = px[i + 2] / 255;
      lum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      const sat = max === 0 ? 0 : (max - min) / max;
      const w = sat * sat * max + 0.002;
      wr += r * w; wg += g * w; wb += b * w; wsum += w;
    }
    const n = px.length / 4;
    return { brightness: Math.min(Math.max((lum / n - 0.2) / 0.6, 0), 1), accent: [wr / wsum, wg / wsum, wb / wsum] };
  }

  function toHsl([r, g, b]) {
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h;
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    return [h * 60, s, l];
  }

  /**
   * images: the <img> elements that show the cover · onCover(url|null, brightness): told when
   * the cover on screen changes (the widget's glass) · root: where the accent variables go
   */
  window.createCover = ({ images, onCover = () => {}, root = document.body }) => {
    let artUrl = null;
    let artKey = null; // the cover the session asks for
    let shownArtKey = null; // the cover on screen
    let artGone = 0;

    function resetAccent() {
      root.style.removeProperty('--accent');
      root.style.removeProperty('--accent-dark');
      root.style.removeProperty('--accent-glow');
    }

    function applyAccent(rgb) {
      const [h, s] = toHsl(rgb);
      if (s < 0.12) {
        resetAccent();
        return;
      }
      const sat = Math.round(Math.min(Math.max(s, 0.45), 0.9) * 100);
      root.style.setProperty('--accent', `hsl(${Math.round(h)} ${sat}% 72%)`);
      root.style.setProperty('--accent-dark', `hsl(${Math.round(h)} ${sat}% 38%)`);
      root.style.setProperty('--accent-glow', `hsl(${Math.round(h)} ${sat}% 60% / 0.45)`);
    }

    function setArt(url) {
      if (url === artUrl) return;
      artUrl = url;
      if (!url) {
        for (const img of images) {
          img.classList.remove('ready');
          img.removeAttribute('src');
        }
        onCover(null);
        resetAccent();
        return;
      }
      const next = new Image();
      next.onload = () => {
        if (artUrl !== url) return;
        for (const img of images) {
          img.classList.remove('ready');
          img.src = url;
        }
        requestAnimationFrame(() => images.forEach((img) => img.classList.add('ready')));
        const { accent, brightness } = analyze(next);
        applyAccent(accent);
        onCover(url, brightness);
      };
      next.src = url;
    }

    return {
      /** s: the session from the main process ({ art, artUrl, ... }) */
      show(s) {
        if (s.art !== artKey) {
          artKey = s.art;
          clearTimeout(artGone);
          if (s.artUrl) {
            shownArtKey = artKey;
            setArt(s.artUrl);
          } else if (shownArtKey !== artKey) {
            // No cover yet (or its image still on the way): keep the last one for a moment
            artGone = setTimeout(() => {
              if (shownArtKey === artKey) return;
              shownArtKey = null;
              setArt(null);
            }, ART_GRACE_MS);
          }
        } else if (s.artUrl) {
          clearTimeout(artGone);
          shownArtKey = artKey;
          setArt(s.artUrl);
        }
      },
      /** Nothing to show: no cover, at once */
      clear() {
        clearTimeout(artGone);
        artKey = shownArtKey = null;
        setArt(null);
      },
    };
  };
})();
```

- [ ] **Step 2: Load it in `desktop/renderer/index.html` before `player.js`**

```html
  <script src="glass.js"></script>
  <script src="cover.js"></script>
  <script src="player.js"></script>
```

- [ ] **Step 3: Use it in `desktop/renderer/player.js`**

Replace these lines near the top:

```js
  let artUrl = null;
  let artKey = null; // the cover the session asks for
  let shownArtKey = null; // the cover on screen
  let artGone = 0;
  // Right after a track change the new cover arrives a moment after the title: until then the
  // last one stays (image, glass and accent), so the widget doesn't flash to the empty look
  const ART_GRACE_MS = 2000;
```

with:

```js
  const cover = window.createCover({
    images: [$('art')],
    onCover: (url, brightness) => window.glassTheme.setCover(url, brightness),
  });
```

In `render()`, inside `if (!s) { … }`, replace:

```js
      clearTimeout(artGone);
      artKey = shownArtKey = null;
      setArt(null);
```

with:

```js
      cover.clear();
```

At the end of `render()`, replace the whole `if (s.art !== artKey) { … } else if (s.artUrl) { … }` block with:

```js
    cover.show(s);
```

Delete the whole section from the line `// ---------- cover: image, glass behind it, accent color ----------` to the closing `}` of `function resetAccent() { … }` (it now lives in `cover.js`).

- [ ] **Step 4: Nothing in `player.js` still refers to the moved code**

Run: `Select-String -Path renderer\player.js -Pattern 'setArt|artKey|artUrl|analyze|applyAccent|resetAccent|toHsl|probeCtx|ART_GRACE'`
Expected: no output.

- [ ] **Step 5: The widget behaves as before**

Run: `npm start`
Expected:
- Cover, glass and accent colour show for the current track.
- On the next track the old cover stays until the new one appears, with no flash to the wallpaper.
- No errors in the renderer console (open it with `Ctrl+Shift+I` on the widget).

---

### Task 6: `desktop/fader.js` and the `main.js` groundwork

The widget must keep working exactly as today after this task. The dock does not exist yet.

**Files:**
- Create: `desktop/fader.js`
- Modify: `desktop/main.js` (sections: cover to the pages, fade, tray, menus, `get-state`, `sendStrings`)

- [ ] **Step 1: Create `desktop/fader.js`**

```js
// Fades a window in and out, without ever taking the focus. One per window (widget, dock).
function createFader(getWin, { onShow } = {}) {
  let timer;
  let target = 0; // where the window is going: 1 shown, 0 hidden

  function fade(win, to, done) {
    clearInterval(timer);
    target = to;
    let o = win.getOpacity();
    const step = (to - o) / 9;
    if (Math.abs(to - o) < 0.01) {
      win.setOpacity(to);
      done?.();
      return;
    }
    timer = setInterval(() => {
      if (win.isDestroyed()) return clearInterval(timer);
      o += step;
      if ((step > 0 && o >= to) || (step < 0 && o <= to)) {
        clearInterval(timer);
        win.setOpacity(to);
        done?.();
        return;
      }
      win.setOpacity(o);
    }, 18);
  }

  return {
    show() {
      const win = getWin();
      if (!win || win.isDestroyed()) return;
      if (win.isVisible() && target === 1) return;
      if (!win.isVisible()) {
        win.setOpacity(0);
        win.showInactive();
        onShow?.();
      }
      fade(win, 1);
    },
    hide() {
      const win = getWin();
      if (!win || win.isDestroyed()) return;
      if (!win.isVisible() || target === 0) return;
      fade(win, 0, () => win.hide());
    },
    shown() {
      const win = getWin();
      return !!win && !win.isDestroyed() && win.isVisible() && target === 1;
    },
  };
}

module.exports = { createFader };
```

- [ ] **Step 2: Requires in `desktop/main.js`**

After the `win32` line added in Task 2, add:

```js
const { createFader } = require('./fader');
```

- [ ] **Step 3: The cover goes to each page on its own (`main.js:120-147`)**

Replace from `// The cover (often 100 KB+) goes to the page once per track, not with every update` through the end of `function update() { … }` with:

```js
// The cover (often 100 KB+) goes to each page once per track, not with every update
const sentArt = new Map(); // webContents id -> the cover that page has
function publicState(wc) {
  let artUrl = null;
  const art = shown?.art || null;
  if (art !== (sentArt.get(wc.id) ?? null)) {
    // Also a cover gone (null) counts as sent: if the same one comes back, it is sent again
    if (!art) sentArt.set(wc.id, null);
    else if (artCache.has(art)) {
      artUrl = artCache.get(art);
      sentArt.set(wc.id, art);
    }
  }
  return {
    helperOk,
    pinned: config.pinned || null,
    session: shown ? { ...shown, app: appName(shown), artUrl } : null,
    sessions: visibleSessions().map((s) => ({ id: s.id, app: appName(s), title: s.title, artist: s.artist, status: s.status })),
  };
}

// The pages that show the music: the widget, and the dock once it exists
function pages() {
  return [win, dock?.window()].filter((w) => w && !w.isDestroyed()).map((w) => w.webContents);
}

function update() {
  shown = pickSession();
  if (shown) lastShownId = shown.id;
  for (const wc of pages()) wc.send('state', publicState(wc));
  updateTray();
  evaluateVisibility();
}
```

- [ ] **Step 4: Fade through `fader.js` (`main.js:217-252`)**

Replace from `let fadeTimer;` through the end of `function hideWidget() { … }` with:

```js
const widgetFader = createFader(() => win, { onShow: () => sendGeometry() });
function showWidget() {
  widgetFader.show();
}
function hideWidget() {
  widgetFader.hide();
}
// For the tray: is MusicWin on screen at all (the widget, or the dock over a fullscreen app)?
const anyShown = () => widgetFader.shown() || !!dock?.shown();
```

Next to `let win;` and `let tray;` (window section) add:

```js
let dock = null; // the round dock over fullscreen apps (dock.js), when Win32 is available
```

- [ ] **Step 5: The tray toggles whatever is on screen**

In `menuTemplate`, replace the whole line that starts with `? [win?.isVisible() && target === 1 ? { label: t('hide'), …` with:

```js
      ? [anyShown() ? { label: t('hide'), click: hideFromTray } : { label: t('show'), click: showFromTray }, { type: 'separator' }]
```

In `createTray`, replace the click handler with:

```js
  tray.on('click', () => (anyShown() ? hideFromTray() : showFromTray()));
```

- [ ] **Step 6: Menus open on the window that asked**

Replace `function showContextMenu() { … }` with:

```js
function showContextMenu(w = win) {
  Menu.buildFromTemplate(menuTemplate(false)).popup({ window: w });
}
```

In `app.whenReady()`, replace `ipcMain.on('context-menu', showContextMenu);` with:

```js
    ipcMain.on('context-menu', (e) => showContextMenu(BrowserWindow.fromWebContents(e.sender) || win));
```

and replace the `source-menu` line with:

```js
    ipcMain.on('source-menu', (e) => Menu.buildFromTemplate(sourceItems()).popup({ window: BrowserWindow.fromWebContents(e.sender) || win }));
```

Replace the `get-state` handler with:

```js
    ipcMain.handle('get-state', (e) => {
      sentArt.delete(e.sender.id); // a fresh page has no cover yet
      return publicState(e.sender);
    });
```

Replace `function sendStrings() { … }` with:

```js
function sendStrings() {
  for (const wc of pages()) wc.send('strings', i18n.strings());
}
```

- [ ] **Step 7: Nothing still uses the old names**

Run: `Select-String -Path main.js -Pattern 'fadeTimer|\btarget === 1|removeWindowBorder|dwmSetAttribute|allowForeground\b'`
Expected: no output.

- [ ] **Step 8: The widget behaves as before**

Run: `npm start`
Expected:
- The widget fades in when music plays and fades out 30 s after a pause.
- The tray click hides and shows it, and the tray menu says "Nascondi"/"Mostra" correctly.
- The right-click menu and the source menu open.
- The cover shows.

---

### Task 7: `desktop/dock.js` – the dock window, and its IPC

**Files:**
- Create: `desktop/dock.js`
- Modify: `desktop/preload.js`
- Modify: `desktop/main.js` (IPC in `whenReady`)

- [ ] **Step 1: Create `desktop/dock.js`**

```js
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
  const fader = createFader(() => win);

  function create() {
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
    if (openAtStart) win.webContents.on('did-finish-load', () => win.webContents.send('dock-open', true));
    win.on('closed', () => {
      win = null;
    });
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
      // Placed when it appears or moves to another display: not on every state update,
      // which would pull it back to the saved place in the middle of a drag
      const replace = !fader.shown() || d.id !== display?.id;
      display = d;
      if (replace && !drag) place();
      fader.show();
    },
    hide() {
      // Called at every state update while there is no fullscreen app: nothing to do then
      if (!win || (!fader.shown() && !win.isVisible())) return;
      win.webContents.send('dock-open', false);
      win.setIgnoreMouseEvents(true, { forward: true });
      fader.hide();
    },
    setDisplay(d) {
      display = d;
      place();
    },
    // A borderless game can make itself topmost again when it is activated: back on top
    keepOnTop() {
      if (!win || !win32 || !fader.shown()) return;
      win32.SetWindowPos(win32.hwndOf(win), HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    },
    /** on: the page takes clicks (pill open, pointer on it); off: clicks go through, moves still come */
    interactive(on) {
      if (!win) return;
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
```

- [ ] **Step 2: Add the dock calls to `desktop/preload.js`**

Inside the object passed to `exposeInMainWorld('widget', { … })`, after `dragEnd: …,` add:

```js

  // The dock over fullscreen apps
  dockInteractive: (on) => ipcRenderer.send('dock-interactive', !!on),
  dockDragStart: () => ipcRenderer.send('dock-drag', 'start'),
  dockDragMove: () => ipcRenderer.send('dock-drag', 'move'),
  dockDragEnd: () => ipcRenderer.send('dock-drag', 'end'),
  onDockOpen: (cb) => ipcRenderer.on('dock-open', (_e, on) => cb(on)),
```

- [ ] **Step 3: IPC in `desktop/main.js`**

Add the require after the `fader` one:

```js
const { createDock } = require('./dock');
```

In `app.whenReady()`, after the `command` handler, add:

```js
    ipcMain.on('dock-interactive', (_e, on) => dock?.interactive(!!on));
    ipcMain.on('dock-drag', (_e, phase) => dock?.drag(phase));
```

- [ ] **Step 4: Syntax check**

Run: `node --check dock.js; node --check main.js; node --check preload.js`
Expected: no output.

---

### Task 8: The dock page – collapsed circle, ring, cover

**Files:**
- Create: `desktop/renderer/dock.html`
- Create: `desktop/renderer/dock.css`
- Create: `desktop/renderer/dock.js` (first part: state, ring, cover; the input is in Task 9)

- [ ] **Step 1: Create `desktop/renderer/dock.html`**

```html
<!doctype html>
<html lang="it">
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data: blob:">
  <title>MusicWin</title>
  <link rel="stylesheet" href="dock.css">
</head>
<body class="idle">
  <!-- Collapsed: a circle cut in half by the screen's edge -->
  <div class="puck" aria-hidden="true">
    <svg class="ring" viewBox="0 0 44 44"><circle class="ring-track" cx="22" cy="22" r="20.5"/><circle class="ring-fill" cx="22" cy="22" r="20.5"/></svg>
    <img class="cover" alt="">
  </div>

  <!-- Open: a pill with the cover, the title and the controls -->
  <div class="pill" id="pill">
    <div class="disc" id="disc">
      <svg class="ring" viewBox="0 0 44 44"><circle class="ring-track" cx="22" cy="22" r="20.5"/><circle class="ring-fill" cx="22" cy="22" r="20.5"/></svg>
      <img class="cover" alt="">
    </div>
    <div class="text" id="text"></div>
    <button class="ctl" id="btnPrev">
      <svg viewBox="0 0 24 24"><g transform="translate(24 0) scale(-1 1)"><path d="M5 6.2v11.6a1 1 0 0 0 1.55.83L15 12.83a1 1 0 0 0 0-1.66L6.55 5.37A1 1 0 0 0 5 6.2z"/><rect x="16.5" y="5.5" width="2.5" height="13" rx="1.1"/></g></svg>
    </button>
    <button class="ctl play" id="btnPlay">
      <svg viewBox="0 0 24 24" class="i-play"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>
      <svg viewBox="0 0 24 24" class="i-pause"><rect x="6.5" y="5" width="4" height="14" rx="1.2"/><rect x="13.5" y="5" width="4" height="14" rx="1.2"/></svg>
    </button>
    <button class="ctl" id="btnNext">
      <svg viewBox="0 0 24 24"><path d="M5 6.2v11.6a1 1 0 0 0 1.55.83L15 12.83a1 1 0 0 0 0-1.66L6.55 5.37A1 1 0 0 0 5 6.2z"/><rect x="16.5" y="5.5" width="2.5" height="13" rx="1.1"/></svg>
    </button>
  </div>

  <script src="cover.js"></script>
  <script src="dock.js"></script>
</body>
</html>
```

- [ ] **Step 2: Create `desktop/renderer/dock.css`**

```css
/* The dock over fullscreen apps. Dark and opaque enough to read over any video:
   no glass here (the wallpaper behind a fullscreen app is not what shows through). */
:root {
  --fg: #ececf1;
  --muted: #a3a3b2;
  --accent: #9dbbff;
  --surface: rgba(18, 18, 24, 0.88);
  --hover: rgba(255, 255, 255, 0.1);
}

* { box-sizing: border-box; margin: 0; }

html, body {
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: transparent;
  font: 13px/1.35 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif;
  color: var(--fg);
  user-select: none;
}

.idle .puck, .idle .pill { display: none; }

/* The ring around the cover is the progress bar: drawn from the top, clockwise */
.ring { position: absolute; inset: 0; width: 100%; height: 100%; transform: rotate(-90deg); }
.ring circle { fill: none; stroke-width: 3; }
.ring-track { stroke: rgba(255, 255, 255, 0.18); }
.ring-fill { stroke: var(--accent); stroke-linecap: round; transition: stroke-dashoffset 0.25s linear; }
.jump .ring-fill { transition: none; }

.cover {
  position: absolute;
  left: 4px;
  top: 4px;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  object-fit: cover;
  opacity: 0;
  transition: opacity 0.35s ease, filter 0.3s ease;
}
.cover.ready { opacity: 1; }
.paused .cover { filter: brightness(0.6) saturate(0.7); }

/* Collapsed: the circle's centre on the window's right side (= the screen's edge) */
.puck {
  position: absolute;
  right: -22px;
  top: calc(50% - 22px);
  width: 44px;
  height: 44px;
  border-radius: 50%;
  background: var(--surface);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.45);
  transition: opacity 0.18s ease, transform 0.18s ease;
}
.open .puck { opacity: 0; transform: translateX(-12px); }

/* Open: the pill grows from the right edge to the left */
.pill {
  position: absolute;
  right: 8px;
  top: calc(50% - 28px);
  height: 56px;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px 8px 6px 6px;
  border-radius: 28px;
  background: var(--surface);
  box-shadow: 0 6px 22px rgba(0, 0, 0, 0.45);
  clip-path: inset(0 0 0 100% round 28px);
  opacity: 0;
  pointer-events: none;
  transition: clip-path 0.18s ease, opacity 0.12s ease;
}
.open .pill { clip-path: inset(0 0 0 0 round 28px); opacity: 1; pointer-events: auto; }

.disc { position: relative; flex: none; width: 44px; height: 44px; cursor: pointer; }
.text {
  flex: 0 1 auto;
  min-width: 0;
  max-width: 120px;
  padding: 0 6px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
}
.text .artist { color: var(--muted); }

.ctl {
  flex: none;
  width: 36px;
  height: 36px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--fg);
  cursor: pointer;
  transition: background 0.12s, transform 0.08s;
}
.ctl:hover { background: var(--hover); }
.ctl:active { transform: scale(0.92); }
.ctl:focus-visible { outline: 2px solid var(--accent); }
.ctl:disabled { opacity: 0.35; cursor: default; background: transparent; transform: none; }
.ctl svg { width: 18px; height: 18px; fill: currentColor; }
.ctl.play { width: 40px; height: 40px; background: var(--fg); color: #12121a; }
.ctl.play:hover { background: var(--fg); filter: brightness(1.08); }
.ctl .i-pause, .playing .ctl .i-play { display: none; }
.playing .ctl .i-pause { display: block; }

@media (prefers-reduced-motion: reduce) {
  .puck, .pill, .ring-fill, .cover { transition: none; }
}
```

- [ ] **Step 3: Create `desktop/renderer/dock.js` (state, ring, cover)**

```js
// The dock over fullscreen apps: a circle on the screen's right edge with the cover and the
// track's progress as a ring around it; close to it, a pill with the title and the controls.
// The window lets clicks through while collapsed (the main process gets dock-interactive).
(() => {
  const $ = (id) => document.getElementById(id);
  const body = document.body;
  let S = window.widget.strings;
  let session = null;
  let lastTrack = null;
  // Position: the player reports it with a timestamp; in between we count from there
  let base = { position: 0, at: 0, duration: 0, playing: false };

  const cover = window.createCover({ images: [...document.querySelectorAll('.cover')] });

  // ---------- the ring ----------

  const CIRCUMFERENCE = 2 * Math.PI * 20.5;
  const fills = [...document.querySelectorAll('.ring-fill')];
  for (const f of fills) f.style.strokeDasharray = String(CIRCUMFERENCE);

  function position() {
    if (!base.playing) return base.position;
    return Math.min(base.position + (Date.now() - base.at) / 1000, base.duration || Infinity);
  }

  function drawRing() {
    const p = base.duration > 0 ? Math.min(Math.max(position() / base.duration, 0), 1) : 0;
    for (const f of fills) f.style.strokeDashoffset = String(CIRCUMFERENCE * (1 - p));
  }
  setInterval(() => session && drawRing(), 250);

  // ---------- render ----------

  function setButton(id, enabled, label) {
    const b = $(id);
    b.disabled = !enabled;
    b.title = label;
    b.setAttribute('aria-label', label);
  }

  function render() {
    const s = session;
    body.classList.toggle('idle', !s);
    if (!s) {
      cover.clear();
      return;
    }
    const playing = s.status === 'playing';
    body.classList.toggle('playing', playing);
    body.classList.toggle('paused', !playing);

    const title = s.title || S.unknownTitle;
    const artist = s.artist || s.albumArtist || '';
    const text = $('text');
    const artistEl = document.createElement('span');
    artistEl.className = 'artist';
    artistEl.textContent = artist ? ` · ${artist}` : '';
    text.replaceChildren(document.createTextNode(title), artistEl);
    text.title = artist ? `${title} – ${artist}` : title;
    $('disc').title = S.openSource.replace('{app}', s.app);

    const play = $('btnPlay');
    play.disabled = !(s.canToggle || s.canPlay || s.canPause);
    play.title = playing ? S.pause : S.play;
    play.setAttribute('aria-label', play.title);
    setButton('btnPrev', s.canPrev, S.prev);
    setButton('btnNext', s.canNext, S.next);

    // A new track: the ring jumps back without sliding
    const track = `${s.id}\u0001${s.title}\u0001${s.artist}`;
    if (track !== lastTrack) {
      lastTrack = track;
      body.classList.add('jump');
      requestAnimationFrame(() => requestAnimationFrame(() => body.classList.remove('jump')));
    }
    base = { position: s.position, at: s.updated || Date.now(), duration: s.duration, playing };
    // Some players never update the timestamp while paused: don't let the ring run
    if (!playing) base.at = Date.now();
    drawRing();

    cover.show(s);
  }

  // ---------- main process ----------

  function onState(st) {
    session = st.session;
    render();
  }

  window.widget.onState(onState);
  window.widget.onStrings((s) => {
    S = s;
    render();
  });
  window.widget.getState().then(onState);
})();
```

- [ ] **Step 4: Syntax check**

Run: `node --check renderer\dock.js; node --check renderer\cover.js`
Expected: no output.

---

### Task 9: The dock page – approach, pill, controls, click and drag

**Files:** Modify `desktop/renderer/dock.js` (insert before `// ---------- main process ----------`).

- [ ] **Step 1: Add the input section**

Insert, just before the line `  // ---------- main process ----------`:

```js
  // ---------- open and close ----------
  // While collapsed the window ignores clicks, but Windows still forwards the pointer moves:
  // close to the circle (whose centre is the window's right edge) the pill opens and the
  // window takes clicks while the pointer is on it. It closes a moment after the pointer leaves.

  const NEAR_PX = 60;
  const CLOSE_MS = 400;
  const pill = $('pill');
  let isOpen = false;
  let held = false; // development: kept open (MUSICWIN_DOCK=open)
  let interactive = false;
  let closeTimer = 0;
  let press = null;
  let dragging = false;

  function setInteractive(on) {
    if (on === interactive) return;
    interactive = on;
    window.widget.dockInteractive(on);
  }

  function open() {
    if (isOpen || !session) return;
    isOpen = true;
    body.classList.add('open');
  }

  function close() {
    clearTimeout(closeTimer);
    closeTimer = 0;
    if (!isOpen || held) return;
    isOpen = false;
    body.classList.remove('open');
    setInteractive(false);
  }

  function closeSoon() {
    if (!closeTimer) closeTimer = setTimeout(close, CLOSE_MS);
  }

  function stayOpen() {
    clearTimeout(closeTimer);
    closeTimer = 0;
  }

  const onElement = (el, x, y, margin) => {
    const r = el.getBoundingClientRect();
    return x >= r.left - margin && x <= r.right + margin && y >= r.top - margin && y <= r.bottom + margin;
  };

  document.addEventListener('mousemove', (e) => {
    if (dragging) return;
    const nearCircle = Math.hypot(e.clientX - innerWidth, e.clientY - innerHeight / 2) < NEAR_PX;
    const onPill = isOpen && onElement(pill, e.clientX, e.clientY, 6);
    if (nearCircle || onPill) {
      open();
      stayOpen();
      setInteractive(true);
    } else if (isOpen) {
      setInteractive(false);
      closeSoon();
    }
  });
  // Out of the window while it takes clicks (left, up or down off the pill)
  document.documentElement.addEventListener('mouseleave', () => {
    if (!isOpen || dragging) return;
    setInteractive(false);
    closeSoon();
  });

  // ---------- controls ----------

  $('btnPlay').addEventListener('click', () => {
    if (!session) return;
    const playing = session.status === 'playing';
    if (session.canToggle) window.widget.command('toggle');
    else window.widget.command(playing ? 'pause' : 'play');
    // Instant feedback; the next state from the player confirms it
    session.status = playing ? 'paused' : 'playing';
    base = { ...base, position: position(), at: Date.now(), playing: !playing };
    body.classList.toggle('playing', !playing);
    body.classList.toggle('paused', playing);
  });
  $('btnNext').addEventListener('click', () => window.widget.command('next'));
  $('btnPrev').addEventListener('click', () => window.widget.command('prev'));

  // A press on the cover or the title that does not move opens the player; one that moves
  // drags the dock up or down the edge
  pill.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button')) return;
    press = { x: e.screenX, y: e.screenY, opens: !!e.target.closest('.disc, .text') };
    pill.setPointerCapture(e.pointerId);
  });
  pill.addEventListener('pointermove', (e) => {
    if (!press) return;
    if (!dragging && Math.hypot(e.screenX - press.x, e.screenY - press.y) > 4) {
      dragging = true;
      press.opens = false;
      window.widget.dockDragStart();
    }
    if (dragging) window.widget.dockDragMove();
  });
  function endPress() {
    const p = press;
    press = null;
    if (dragging) {
      dragging = false;
      window.widget.dockDragEnd();
    }
    return p;
  }
  pill.addEventListener('pointerup', () => {
    const p = endPress();
    if (p?.opens && session) window.widget.openSource();
  });
  pill.addEventListener('pointercancel', endPress);
  pill.addEventListener('lostpointercapture', endPress);

  // Right click: the MusicWin menu
  document.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    window.widget.contextMenu();
  });

  // The main process closes the pill when the dock goes away; development keeps it open
  window.widget.onDockOpen((on) => {
    held = !!on;
    if (on) open();
    else close();
  });
```

- [ ] **Step 2: Close the pill when the session goes away**

In `render()`, inside `if (!s) { … }`, before `return;`, add:

```js
      close();
```

`close` is a function declaration in the same closure, so it is hoisted.

- [ ] **Step 3: Syntax check**

Run: `node --check renderer\dock.js`
Expected: no output.

---

### Task 10: `main.js` wiring – mode × rules, the setting, development

**Files:**
- Modify: `desktop/main.js`
- Modify: `desktop/i18n.js`
- Modify: `desktop/package.json`

- [ ] **Step 1: Require the watcher**

After the `createDock` require:

```js
const { createFullscreenWatcher } = require('./fullscreen');
```

- [ ] **Step 2: State next to `let dock = null;`**

```js
let fullscreen = null; // the fullscreen watcher (fullscreen.js)
let screenMode = { mode: 'normal', monitor: 0 }; // what covers the widget's display
let wanted = false; // the visibility rules want MusicWin on screen
```

- [ ] **Step 3: Development switch, next to `const SHOT = …`**

```js
// Development: MUSICWIN_DOCK=1 shows the dock instead of the widget, as over a fullscreen app
// (=open keeps its pill open): with MUSICWIN_DEMO and MUSICWIN_SHOT, pictures of the dock
const DOCK_DEV = !app.isPackaged ? process.env.MUSICWIN_DOCK || '' : '';
```

- [ ] **Step 4: Show the widget or the dock (`evaluateVisibility`)**

Above `function evaluateVisibility()` add:

```js
// The dock replaces the widget only with something to show in it
const dockAllowed = () => !!dock && config.dockFullscreen !== false && helperOk && !!shown;
const widgetDisplay = () => screen.getDisplayMatching(win.getBounds());
```

Replace the end of `evaluateVisibility()`, from `const want = !userHidden && (forced || rules.visible);` to the closing `else hideWidget();`, with:

```js
  const want = !userHidden && (forced || rules.visible);
  if (want && !wanted) {
    wanted = true;
    // Fresh: a fullscreen state left from before a pause must not flash the dock
    fullscreen?.check();
  }
  wanted = want;
  const mode = screenMode.mode;
  const docked = mode === 'dock' && dockAllowed();
  if (process.env.MUSICWIN_DEBUG) {
    const what = !want ? 'hide' : mode === 'hidden' ? 'hide (game / presentation)' : docked ? 'dock' : 'show';
    console.log(new Date().toISOString().slice(11, 19), what, shown?.status || 'no player');
  }
  if (!want || mode === 'hidden') {
    hideWidget();
    dock?.hide();
  } else if (docked) {
    hideWidget();
    dock.show(widgetDisplay());
  } else {
    dock?.hide();
    showWidget();
  }
```

(The `if (process.env.MUSICWIN_DEBUG) console.log(… want ? 'show' : 'hide' …)` line that was there before is replaced by the block above.)

- [ ] **Step 5: The setting in the menus**

In `menuTemplate`, right after the `appear` submenu item (`{ label: t('appear'), submenu: [ … ] },`) add:

```js
    {
      label: t('dockFullscreen'),
      type: 'checkbox',
      checked: config.dockFullscreen !== false,
      enabled: !!win32,
      click: (item) => {
        config.dockFullscreen = item.checked;
        saveConfig();
        evaluateVisibility();
      },
    },
```

- [ ] **Step 6: Create the dock and the watcher (`whenReady`)**

Replace:

```js
    createDesktopKeeper({ win32, getWindow: () => win, isAlwaysOnTop: () => !!config.alwaysOnTop });
```

with:

```js
    if (win32) {
      dock = createDock({
        win32,
        openAtStart: DOCK_DEV === 'open',
        getDockY: () => (Number.isFinite(config.dockY) ? config.dockY : 0.5),
        setDockY: (y) => {
          config.dockY = Math.min(Math.max(y, 0), 1);
          saveConfig();
        },
      });
      if (DOCK_DEV) screenMode = { mode: 'dock', monitor: 0 };
      else {
        fullscreen = createFullscreenWatcher({
          win32,
          ownPid: process.pid,
          getWidgetWindow: () => win,
          onChange: (m) => {
            screenMode = m;
            evaluateVisibility();
          },
        });
      }
    }
    createDesktopKeeper({
      win32,
      getWindow: () => win,
      isAlwaysOnTop: () => !!config.alwaysOnTop,
      shouldCheck: () => wanted,
      // Every 500 ms while MusicWin should be on screen
      onTick: (n) => {
        if (n % 2) return;
        fullscreen?.check();
        dock?.keepOnTop();
      },
    });
```

Replace `screen.on('display-metrics-changed', sendGeometry);` with:

```js
    screen.on('display-metrics-changed', () => {
      sendGeometry();
      if (dock?.shown()) dock.setDisplay(widgetDisplay());
    });
```

- [ ] **Step 7: Pictures of the dock (`devShot`)**

In `devShot`, replace:

```js
    const target = process.env.MUSICWIN_WELCOME && welcomeWin ? welcomeWin : win;
```

with:

```js
    const target = process.env.MUSICWIN_WELCOME && welcomeWin ? welcomeWin : DOCK_DEV && dock?.window() ? dock.window() : win;
```

- [ ] **Step 8: Strings in `desktop/i18n.js`**

In the `it` block, after `onTop: 'Sempre in primo piano',` add:

```js
    dockFullscreen: 'Tondo sopra lo schermo intero',
```

In the `en` block, after `onTop: 'Always on top',` add:

```js
    dockFullscreen: 'Round player over fullscreen apps',
```

- [ ] **Step 9: Ship the new files (`desktop/package.json`)**

In `build.files`, after `"updater.js",` add:

```json
      "win32.js",
      "fader.js",
      "fullscreen.js",
      "dock.js",
```

(`renderer/**/*` already covers `dock.html`, `dock.css`, `dock.js`, `cover.js`. `fullscreen.check.js` stays out.)

- [ ] **Step 10: Syntax check and the decision cases**

Run: `node --check main.js; node fullscreen.check.js`
Expected: no output from the first, `all passed` from the second.

- [ ] **Step 11: The dock on screen, forced**

```powershell
$env:MUSICWIN_DOCK = 'open'; npm start; Remove-Item Env:MUSICWIN_DOCK
```

Expected:
- With Spotify playing, the widget does not show.
- On the right edge of the widget's display, vertically centred, there is a dark pill: the cover in a circle with the accent-coloured ring advancing, "Title · Artist", ⏮ ⏯ ⏭. ⏯ pauses and plays, ⏭ changes track, and the cover changes after a moment with no flash.

Then the same with `$env:MUSICWIN_DOCK = '1'`. Expected:
- Only the left half of the circle shows on the edge.
- Moving the pointer close opens the pill, moving away closes it after a moment.
- Clicks on the desktop next to the closed circle go through to the desktop.
- Dragging the pill moves it up and down; restarting keeps the place.

---

### Task 11: The real fullscreen cases, by hand

Run the app with `$env:MUSICWIN_DEBUG = '1'; npm start`. The terminal then prints `screen dock|normal|hidden quns=N` at each change and `dock|show|hide` at each visibility decision. Spotify must be playing.

- [ ] **Step 1: Browser fullscreen**

Open YouTube in Chrome on the widget's display and press F on a video.
Expected:
- The terminal prints `screen dock`, the widget goes and the half circle appears on the right.
- The pill opens on approach, and its controls change the Spotify track.
- The video stays fullscreen throughout.
- Esc prints `screen normal` and the widget comes back where it was.

- [ ] **Step 2: Packaged app fullscreen**

Play a video in the Windows Media Player app and press F11 (or double-click it).
Expected: as Step 1.

- [ ] **Step 3: Alt+Tab and Task View**

Make YouTube fullscreen, then:
- Alt+Tab to an ordinary window on the same display. Expected: widget back, no dock.
- Alt+Tab back to the video. Expected: dock.
- Win+Tab, then Esc. Expected: the dock stays throughout, with no flicker to the widget.

- [ ] **Step 4: Presentation**

Start a PowerPoint slideshow (F5).
Expected: `screen hidden`, neither widget nor dock. After Esc, the widget is back.

- [ ] **Step 5: Rules and tray**

With YouTube fullscreen and the dock shown:
- Pause Spotify and wait 30 s. Expected: the dock fades out. Play again: it comes back.
- Tray icon click. Expected: the dock hides, and the tray menu says "Mostra". Click again: it shows.
- With "Always on top" checked, change Spotify track a few times. Expected: the dock stays. If a player drops its session for a moment between tracks, the widget may flash over the video for up to 2.5 s. That is accepted by the spec, but note it.
- Uncheck "Tondo sopra lo schermo intero" in the tray menu. Expected: the dock goes away, and the widget stays under the video. Check it again.

- [ ] **Step 6: Right-click and open-the-player over a fullscreen video**

On the open pill, right-click. Note whether YouTube leaves fullscreen, and whether the menu closes when clicking elsewhere (the dock window cannot take the focus, and Windows' popup menus expect their owner in the foreground). Leaving fullscreen is accepted either way, as the spec says, but write it down for the release notes. If the menu does not close, open it on the (hidden) widget window instead: in the `context-menu` handler, pass `win` when the sender is the dock. Then click the cover. Expected: Spotify comes to the front (YouTube may leave fullscreen: accepted).

- [ ] **Step 7: Leaving fullscreen with the pill open, Win+D, scaling**

- With the pill open, press Esc on the video. Expected: the pill closes and the widget is back.
- Then Win+D. Expected: the widget stays on the desktop.
- If the display is scaled above 100% (Settings → Display), repeat Step 1. Expected: the dock sits exactly on the right edge, half circle visible.

- [ ] **Step 8: Two displays (if available)**

Move the widget to display 1 and make YouTube fullscreen on display 2. Expected: nothing changes. Then click a window on display 1 while YouTube is fullscreen on the widget's display. Expected: the dock stays.

- [ ] **Step 9: Windows' own panels (added after the code review)**

With YouTube fullscreen and the dock shown, open and close in turn: Start (Win), search (Win+S), quick settings (Win+A), notifications (Win+N), the clipboard (Win+V). Expected: the dock stays throughout, the widget never shows, the terminal prints no `screen normal`. Then with nothing fullscreen, Win+Shift+S. Expected: the widget stays and can be captured. During a PowerPoint slideshow, the tray menu shows "Mostra" greyed out.

---

### Task 12: README, build, commit

**Files:** Modify `README.md` (development notes).

- [ ] **Step 1: Document the switch**

In `README.md`, in the "Pictures of the widget" code block, after the `# MUSICWIN_DEBUG=1 …` line, add:

```
# MUSICWIN_DOCK=1    the round dock instead of the widget, as over a fullscreen app (=open: with its pill open)
```

In the "How it works" tree, under `desktop/`, after the `wallpaper.js` line, add:

```
  fullscreen.js dock.js  the round dock over fullscreen apps · win32.js: the Win32 calls (koffi)
```

- [ ] **Step 2: Build the installer**

```powershell
cd C:\Users\francesco.nuzzo\Documents\Personal\musicwin\desktop
npm run dist
```

Expected: `..\dist\MusicWin-Setup-0.4.1.exe` and `MusicWin-Portable-0.4.1.exe` are created, with no errors. The version number is raised later, at release time.

- [ ] **Step 3: Try the installed build**

Quit the dev app, run `..\dist\MusicWin-Setup-0.4.1.exe`, then repeat Task 11 Step 1.
Expected: the same as in development. The installer replaces the `.bak`-patched files from this session's earlier test.

- [ ] **Step 4: Commit (when the user confirms)**

```powershell
cd C:\Users\francesco.nuzzo\Documents\Personal\musicwin
git add desktop README.md specs
git status --short
git commit -m @'
A round dock over fullscreen apps

When a fullscreen window covers the widget's display, MusicWin shows a small circle half
tucked into the right edge instead: the cover with the track's progress as a ring. Close to
it, it opens into a pill with the title and previous / play-pause / next. It never takes the
focus, lets clicks through until approached, and can be dragged along the edge. Not shown
for exclusive games and in presentation mode. On by default, in the menu as "Round player
over fullscreen apps".

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
'@
```

Expected: `git status --short` before the commit lists only files under `desktop/`, `README.md` and `specs/` (no `node_modules`: it is in `.gitignore`).
