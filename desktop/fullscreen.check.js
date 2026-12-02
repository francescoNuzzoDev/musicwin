// node desktop/fullscreen.check.js – the cases of decideMode (not part of the app)
const { decideMode } = require('./fullscreen');

const MON_A = 1;
const MON_B = 2;
const SCREEN_A = { left: 0, top: 0, right: 1920, bottom: 1080 };
const SCREEN_B = { left: 1920, top: 0, right: 4480, bottom: 1440 };
const SMALL = { left: 200, top: 100, right: 1400, bottom: 900 };
const MAXIMISED = { left: -8, top: -8, right: 1928, bottom: 1048 };
const win = (o = {}) => ({ hwnd: 100, monitor: MON_A, rect: SCREEN_A, monitorRect: SCREEN_A, isShell: false, isOwn: false, minimised: false, maximised: false, ...o });
const other = (o = {}) => win({ hwnd: 300, rect: SMALL, ...o });
const onB = (o = {}) => win({ monitor: MON_B, rect: SCREEN_B, monitorRect: SCREEN_B, ...o });
const DOCKED = { mode: 'dock', monitor: MON_A, trackedHwnd: 100 };
const HIDDEN = { mode: 'hidden', monitor: 0, trackedHwnd: 0 };

// want: the mode, or { mode, trackedHwnd } where the window followed matters
const cases = [
  ['fullscreen video on the widget display', { quns: 2, fg: win(), widgetMonitor: MON_A }, { mode: 'dock', trackedHwnd: 100 }],
  ['packaged app reporting QUNS_APP', { quns: 7, fg: win(), widgetMonitor: MON_A }, 'dock'],
  ['shell says nothing, window is fullscreen', { quns: 5, fg: win(), widgetMonitor: MON_A }, 'dock'],
  ['ordinary window', { quns: 5, fg: other(), widgetMonitor: MON_A }, 'normal'],
  ['maximised window', { quns: 5, fg: win({ rect: MAXIMISED, maximised: true }), widgetMonitor: MON_A }, { mode: 'dock', trackedHwnd: 100 }],
  ['window larger than its monitor, not maximised', { quns: 5, fg: win({ rect: MAXIMISED }), widgetMonitor: MON_A }, 'normal'],
  ['maximised window on another display', { quns: 5, fg: onB({ maximised: true }), widgetMonitor: MON_A }, 'normal'],
  ['Start menu over a maximised window', { quns: 5, fg: other({ hwnd: 500, isShell: true }), tracked: win({ rect: MAXIMISED, maximised: true }), widgetMonitor: MON_A, previous: DOCKED }, { mode: 'dock', trackedHwnd: 100 }],
  ['maximised window restored to a smaller size', { quns: 5, fg: win({ rect: SMALL }), tracked: win({ rect: SMALL }), widgetMonitor: MON_A, previous: DOCKED }, 'normal'],
  ['maximised window minimised', { quns: 5, fg: other({ monitor: MON_B, monitorRect: SCREEN_B }), tracked: win({ rect: MAXIMISED, maximised: true, minimised: true }), widgetMonitor: MON_A, previous: DOCKED }, 'normal'],
  ['fullscreen on another display', { quns: 2, fg: onB(), widgetMonitor: MON_A }, 'normal'],
  ['exclusive Direct3D game', { quns: 3, fg: win(), widgetMonitor: MON_A }, 'hidden'],
  ['presentation mode', { quns: 4, fg: other(), widgetMonitor: MON_A }, 'hidden'],
  ['game with no foreground window', { quns: 3, fg: null, widgetMonitor: MON_A, previous: DOCKED }, 'hidden'],
  ['game over, no foreground window for a moment', { quns: 5, fg: null, widgetMonitor: MON_A, previous: HIDDEN }, 'hidden'],
  ['desktop covering the monitor', { quns: 5, fg: win({ isShell: true }), widgetMonitor: MON_A }, 'normal'],
  ['shell in front, nothing fullscreen before', { quns: 5, fg: other({ isShell: true }), widgetMonitor: MON_A }, 'normal'],
  ['Win+Shift+S overlay covering the monitor', { quns: 5, fg: win({ hwnd: 600, isShell: true }), widgetMonitor: MON_A }, 'normal'],
  ['MusicWin window covering the monitor', { quns: 5, fg: win({ hwnd: 400, isOwn: true }), widgetMonitor: MON_A }, 'normal'],
  ['Task View over a fullscreen video', { quns: 2, fg: win({ hwnd: 200, isShell: true }), tracked: win(), widgetMonitor: MON_A, previous: DOCKED }, { mode: 'dock', trackedHwnd: 100 }],
  ['Start menu over a fullscreen video', { quns: 5, fg: other({ hwnd: 500, isShell: true }), tracked: win(), widgetMonitor: MON_A, previous: DOCKED }, { mode: 'dock', trackedHwnd: 100 }],
  ['focus on another display, video still fullscreen', { quns: 5, fg: other({ monitor: MON_B, monitorRect: SCREEN_B }), tracked: win(), widgetMonitor: MON_A, previous: DOCKED }, { mode: 'dock', trackedHwnd: 100 }],
  ['Alt+Tab to an ordinary window on the same display', { quns: 5, fg: other(), tracked: win(), widgetMonitor: MON_A, previous: DOCKED }, 'normal'],
  ['the video leaves fullscreen', { quns: 5, fg: win({ rect: SMALL }), tracked: win({ rect: SMALL }), widgetMonitor: MON_A, previous: DOCKED }, 'normal'],
  ['tracked window minimised', { quns: 5, fg: other({ monitor: MON_B, monitorRect: SCREEN_B }), tracked: win({ minimised: true }), widgetMonitor: MON_A, previous: DOCKED }, 'normal'],
  ['tracked window closed', { quns: 5, fg: other({ monitor: MON_B, monitorRect: SCREEN_B }), tracked: null, widgetMonitor: MON_A, previous: DOCKED }, 'normal'],
  ['widget moved away from the tracked window', { quns: 5, fg: other({ monitor: MON_B, monitorRect: SCREEN_B }), tracked: onB(), widgetMonitor: MON_A, previous: { ...DOCKED, monitor: MON_B } }, 'normal'],
  ['MusicWin itself in front', { quns: 2, fg: win({ hwnd: 400, isOwn: true }), tracked: win(), widgetMonitor: MON_A, previous: DOCKED }, { mode: 'dock', trackedHwnd: 100 }],
  ['no foreground window keeps the previous mode', { quns: 5, fg: null, tracked: win(), widgetMonitor: MON_A, previous: DOCKED }, { mode: 'dock', trackedHwnd: 100 }],
  ['no foreground window, nothing before', { quns: 5, fg: null, widgetMonitor: MON_A }, 'normal'],
];

// Besides the mode: a dock is on the widget's display and follows a window; the other modes
// follow nothing
function problems(got, want, input) {
  const out = [];
  if (got.mode !== want.mode) out.push(`mode ${got.mode} (want ${want.mode})`);
  if (want.trackedHwnd !== undefined && got.trackedHwnd !== want.trackedHwnd) out.push(`trackedHwnd ${got.trackedHwnd} (want ${want.trackedHwnd})`);
  if (got.mode === 'dock' && (got.monitor !== input.widgetMonitor || !got.trackedHwnd)) out.push(`dock on monitor ${got.monitor}, tracking ${got.trackedHwnd}`);
  if (got.mode !== 'dock' && (got.monitor || got.trackedHwnd)) out.push(`${got.mode} with monitor ${got.monitor}, tracking ${got.trackedHwnd}`);
  return out;
}

let failed = 0;
for (const [name, input, w] of cases) {
  const got = decideMode(input);
  const bad = problems(got, typeof w === 'string' ? { mode: w } : w, input);
  if (bad.length) failed++;
  console.log(`${bad.length ? 'FAIL' : 'ok  '} ${name}: ${bad.length ? bad.join(', ') : got.mode}`);
}
console.log(failed ? `${failed} failed` : `all ${cases.length} passed`);
process.exitCode = failed ? 1 : 0;
