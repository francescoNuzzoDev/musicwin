# Fullscreen dock – design

When an app goes fullscreen over the widget, MusicWin shrinks to a small round "dock" half
tucked into the right edge of that screen: the cover in a circle, with the track's progress
as a ring around it. Moving the pointer close to it opens a compact pill with the title and
the controls.

Today the widget is a normal window: a fullscreen app simply covers it.

## Behaviour

- **When.** Only for a fullscreen window (a video, a browser in fullscreen, a borderless
  game, a packaged app such as Media Player) that covers the widget's display. Not for
  exclusive Direct3D games and not in presentation mode (PowerPoint slideshow, screen
  sharing with do-not-disturb): there neither the dock nor the widget show.
- **Visibility rules.** The dock follows the same rules as the widget ("Show": always /
  while a player is open / only while playing, the 30 s pause timeout, hide/show from the
  tray). It never shows without a player session or when the helper is not running, even
  with "Always".
- **Collapsed.** A 44 px circle: the cover clipped round, a 3 px ring around it. The ring is
  the progress bar: the part already heard in the accent colour taken from the cover, the
  rest as a faint track. In pause the cover dims slightly. Only the left half of the circle
  is visible; the right half is cut by the screen edge.
- **Approach.** When the pointer comes within 60 px of the circle's centre, the circle
  slides out and grows to the left into a pill: cover with ring, "Title · Artist" on one
  line (ellipsis), previous / play-pause / next. It closes 400 ms after the pointer leaves
  the pill. About 180 ms of motion; none with reduced motion.
- **Look.** A dark translucent pill (no wallpaper glass over a video). Same cover grace as
  the widget: after a track change the last cover stays up to 2 s until the new one
  arrives.
- **Clicks pass through** the dock while it is collapsed: clicks and scrolling reach the
  fullscreen app underneath.
- **Never takes the focus**, so the fullscreen app does not leave fullscreen when the dock
  is used. The right-click menu is a native popup and may take the foreground: if that
  makes the fullscreen app leave fullscreen, it is accepted (checked by hand, see Testing).
- **Click on the cover** opens the player, as in the widget (the fullscreen app may then
  leave fullscreen: same as the widget, accepted).
- **Drag** moves the dock up and down along the edge. The position is saved as the
  fraction of the display's height (`config.dockY`, of the display's `bounds`, not its
  work area: in fullscreen the taskbar is hidden; default 0.5), so it holds across displays.
- **Leaving fullscreen** (also while the pill is open), or switching (Alt+Tab) to another
  window on the same display: the dock goes away and the widget comes back where it was,
  at its size.

## Settings

- Context and tray menu, after "Show": checkbox **"Round player over fullscreen apps"** /
  **"Tondo sopra lo schermo intero"**, on by default (`config.dockFullscreen !== false`).
  Strings in `i18n.js` (en, it). Not in the first-start setup.
- "Always on top" does not apply to the dock: the dock is always on top.
- With the setting off, today's behaviour stays (the fullscreen app covers the widget,
  unless "Always on top" is on).

## Architecture

### `desktop/fullscreen.js` – what covers the widget's display

- **No timer of its own.** `desktop-keeper.js` gets two more options:
  `shouldCheck()` (the widget or the dock should be visible by the rules; checked instead of
  `win.isVisible()`, which is false in dock mode) and `onTick(n)`. On every other tick
  (500 ms) it calls `fullscreen.check()`. `main.js` also calls `fullscreen.check()` once
  right away when the rules turn visibility back on, so a mode left over from before a
  pause cannot flash the dock. One check costs ~0.1 ms (measured).
- **Win32 inputs** through koffi: `SHQueryUserNotificationState` (shell32);
  `GetForegroundWindow`, `GetClassNameW`, `GetWindowThreadProcessId`, `GetWindowRect`,
  `MonitorFromWindow`, `GetMonitorInfoW`, `IsWindow`, `IsIconic`, `SetWindowPos` (user32);
  `OpenProcess`, `QueryFullProcessImageNameW`, `CloseHandle` (kernel32).
  The explorer.exe process id is looked up once (from `GetShellWindow`) and again if it
  changes. Other processes' program names are read once per process id and cached for a
  minute (ids can be reused).
- **One set of bindings.** The koffi declarations of `desktop-keeper.js` move into a small
  `desktop/win32.js` (loaded once, `null` when koffi is unavailable), used by the keeper,
  `fullscreen.js` and `dock.js`. Without it, the feature is off and the widget behaves as
  today.
- **The keeper's Win+D job is unchanged**: that branch still runs only while the widget
  window is visible, and is skipped in dock mode.
- **Coordinates.** Everything is compared in physical pixels and monitor handles:
  the widget's display is `MonitorFromWindow(widgetHwnd)`, the fullscreen window's display
  is `MonitorFromWindow(fg)`. The watcher reports `{ mode, monitor }`; `main.js` gets the
  Electron `Display` for the dock from the widget's bounds (`screen.getDisplayMatching`):
  `dock` means the fullscreen window is on the widget's monitor, so it is the same display,
  and no physical → DIP conversion is needed.
- **A pure function decides the mode**, so it can be checked without Windows:

  ```js
  decideMode({ quns, fg, tracked, widgetMonitor, previous }) // -> { mode, monitor, trackedHwnd }
  // fg / tracked: { hwnd, monitor, rect, monitorRect, isShell, isOwn, minimised } or null
  // (a window that no longer exists is null)
  // (isShell: the window belongs to Windows itself, see rule 3; isOwn: to MusicWin's process)
  // mode: 'normal' | 'dock' | 'hidden'
  ```

  1. `quns` is 3 (`QUNS_RUNNING_D3D_FULL_SCREEN`) or 4 (`QUNS_PRESENTATION_MODE`) →
     `hidden`. These are the only uses of `quns`. It does not open the dock, because
     `QUNS_BUSY` is per user rather than per monitor, may only reflect the primary display,
     and packaged apps report `QUNS_APP` (7).
  2. No foreground window (`fg` is null: it happens for a moment while the active window
     changes, and on the secure desktop: UAC, lock screen) → the previous mode and
     `tracked` stay as they are.
  3. The foreground window covers its whole monitor (`rect` **equals** `monitorRect`, never
     "contains": a maximised window overhangs its monitor by its invisible resize border and
     must not count as fullscreen; a comment in the code says so), is on the widget's
     monitor, and is not the shell or MusicWin → `dock`, and that window becomes `tracked`.
     The shell is any window of `explorer.exe` (the desktop `WorkerW` / `Progman`, the
     taskbars, and the Alt+Tab and Task View overlays, which can cover the whole monitor)
     or of the parts of Windows that run in their own process: Start
     (`StartMenuExperienceHost`), search (`SearchHost`, `SearchApp` on Windows 10),
     notifications and quick settings (`ShellExperienceHost`, `ShellHost`), Win+V and emoji
     (`TextInputHost`), the Win+Shift+S overlay (`ScreenClippingHost`, `SnippingTool`),
     Game Bar (`GameBar`), the lock screen (`LockApp`). They come in front of a fullscreen
     app for a moment, or cover the monitor without being an app. MusicWin is any window of
     our own process.
  4. The foreground is a window of MusicWin or of the shell, or a window on **another**
     monitor, and `tracked` is still alive, not minimised and still covering the widget's
     monitor → stays `dock`.
  5. Anything else → `normal` (this includes Alt+Tab to an ordinary window on the same
     display), and `tracked` is dropped.
- Emits `onChange({ mode, monitor })` only when the mode or the display changes.
  `check({ notify: false })` returns the result without calling `onChange`, for `main.js`'s
  own fresh check (no re-entry into `evaluateVisibility`).

### `desktop/dock.js` – the dock window (main process)

- `BrowserWindow`: frameless, transparent, `focusable: false`, `skipTaskbar`,
  `alwaysOnTop` at level `screen-saver`, fixed size about 340 × 120 px, placed **inside**
  the display with its right side on the display's right edge, vertically centred on
  `dockY`. The half circle is drawn clipped by the window's right side, so on several
  displays nothing spills onto the neighbour.
- While shown, every fullscreen check (500 ms) re-asserts it on top
  (`SetWindowPos(HWND_TOPMOST, …, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE)`), since a
  borderless game can make itself topmost again when it is activated.
- Collapsed: `setIgnoreMouseEvents(true, { forward: true })`. The page still gets pointer
  moves and decides when to open. Open: `setIgnoreMouseEvents(false)` so the buttons work.
  While it fades out: `setIgnoreMouseEvents(true)` with no moves, so the pill cannot open
  again on its way out; it always reappears collapsed and click-through.
- Made the first time it is needed, and faded in once its page has loaded and had a moment
  (250 ms) to draw the state and the cover, not as an empty circle.
- Repositions on `display-metrics-changed` and when the display changes, except during a
  drag.

### `main.js`

- **Mode × rules.** The visibility rules (`rulesSayVisible`, `userHidden`, `forced`) give
  "should something show"; the mode from `fullscreen.js` gives "what". `normal` → widget;
  `dock` (and the setting on, and a session, and the helper running) → dock, widget hidden;
  `dock` without one of those → treated as `normal` (the widget, under the fullscreen app
  unless "Always on top" is on); `hidden` → neither.
- **Fade per window.** `fade()`, `fadeTimer` and `target` become per window (a small
  helper used by the widget and the dock), as the widget's fade is today.
- **Tray.** The show/hide toggle (tray click, and the Show/Hide entry of the tray menu)
  checks "the widget or the dock is visible" through one helper, not the widget alone.
- **State to both pages.** The same state goes to the widget and the dock. **`sentArt`
  becomes per page** (keyed by `webContents.id`): today it is one value, and with two pages
  one of them would miss the cover. `get-state` resets it for the page that asks.
- **Menus.** `context-menu` and `source-menu` open their popup on the sender's window
  (`BrowserWindow.fromWebContents(e.sender)`), not always on the widget's.
- **IPC for the dock.** `dock-interactive` (true/false → ignore mouse events or not) and
  `dock-drag` (`start` / `move` / `end`, vertical only, saves `dockY`). Commands and
  "open the player" reuse the existing channels (`command`, `open-source`).
- **Menu entry** for the setting.
- **Development.** `MUSICWIN_DOCK=1` forces the dock mode. With `MUSICWIN_DEMO` and
  `MUSICWIN_SHOT` it gives pictures of the dock for the website: `devShot` then captures
  the dock window, and the demo also starts when the dock page has loaded.

### `renderer/dock.html`, `dock.css`, `dock.js`, and `renderer/cover.js`

- The dock page uses `preload.js`, which gets `dockInteractive(on)` and
  `dockDragStart/Move/End()`.
- Proximity from pointer moves (forwarded while collapsed), open / close with the 400 ms
  delay, reduced motion respected. Collapsed, the pointer within 60 px of the edge at the
  pill's height opens it; open, only the pill (and the strip up to the edge) keeps it open
  and takes clicks. The first area is inside the second, so the pill cannot flicker.
- The ring is not redrawn while the dock is hidden.
- The ring: an SVG circle with `stroke-dasharray` driven by the same position logic as the
  widget (position + timestamp, moved locally while playing).
- **Cover and accent colour are shared, not copied.** The cover logic of `player.js`
  (`setArt`, the 2 s grace, `analyze`, `applyAccent`, `resetAccent`) moves into
  `renderer/cover.js`. It takes the `<img>` element and an optional `onCover(url,
  brightness)` callback as parameters. The widget passes `window.glassTheme.setCover`; the
  dock, which has no glass, passes nothing.
- A click that does not move opens the player; a press that moves drags vertically (as the
  widget does today).

## Edge cases

| Situation | Result |
|---|---|
| Fullscreen on another display than the widget | Widget unchanged |
| Focus moves to a window on another display, fullscreen app still there | Dock stays |
| Alt+Tab to an ordinary window on the same display | Widget back |
| Paused longer than 30 s with "Only while playing" | Dock fades out; back when music plays |
| No player session / helper not running | No dock |
| Fullscreen ends while the pill is open | Dock closes, widget back in place |
| Display unplugged / resolution changed | Dock repositioned from `dockY` |
| Exclusive game / presentation mode | No dock, no widget, until it ends; "Show" in the tray menu is disabled (also when the game is on another display: the shell's state is per user) |
| Borderless game re-asserts topmost | Dock put back on top within 500 ms |
| Start, search, quick settings, Win+V over the fullscreen app | Dock stays |
| Win+Shift+S overlay, nothing fullscreen | Widget stays |
| A borderless window maximised with an auto-hiding taskbar | Counts as fullscreen (known limit) |
| Hidden from the tray | Dock hidden too; "Show" brings it back if still fullscreen |
| Setting off | Today's behaviour, games and presentations included |

## Testing

No test runner in the repo.

- `decideMode` checked with a handful of cases run with `node` (a small script next to the
  module; not part of the build): each numbered rule, Alt+Tab on the same display, focus on
  another display, the tracked window minimised / closed, no foreground window, a
  maximised window (rect larger than the monitor), a shell overlay covering the monitor.
- `MUSICWIN_DOCK=1` to work on the dock's look without a fullscreen app.
- By hand on Windows 11: YouTube fullscreen in Chrome; a video fullscreen in the Media
  Player app; PowerPoint slideshow (no dock); Alt+Tab away and back; track change with the
  dock collapsed and open; the cover grace; drag up and down, restart, same place; pause
  over 30 s; leave fullscreen with the pill open; hide / show from the tray while in
  fullscreen; right-click menu on the dock over a fullscreen video (does the video stay
  fullscreen?); Win+D afterwards; a display with scaling over 100%; two displays if
  available; Start, search, quick settings and Win+V over a fullscreen video (the dock
  stays); Win+Shift+S with nothing fullscreen (the widget stays and can be captured).

## Out of scope

Seeking on the ring, shuffle / repeat in the pill, a choice of edge (left / right), the
dock outside fullscreen.
