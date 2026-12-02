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
    const kernel32 = koffi.load('kernel32.dll');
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
      IsZoomed: user32.func('bool __stdcall IsZoomed(intptr_t hWnd)'),
      SetWindowPos: user32.func('bool __stdcall SetWindowPos(intptr_t hWnd, intptr_t after, int x, int y, int cx, int cy, uint32_t flags)'),
      AllowSetForegroundWindow: user32.func('int __stdcall AllowSetForegroundWindow(uint32_t pid)'),
      SHQueryUserNotificationState: shell32.func('int32_t __stdcall SHQueryUserNotificationState(_Out_ int32_t *state)'),
      DwmSetWindowAttribute: dwmapi.func('int __stdcall DwmSetWindowAttribute(intptr_t hwnd, uint32_t attr, _In_ uint32_t *value, uint32_t size)'),
      OpenProcess: kernel32.func('intptr_t __stdcall OpenProcess(uint32_t access, bool inherit, uint32_t pid)'),
      QueryFullProcessImageNameW: kernel32.func('bool __stdcall QueryFullProcessImageNameW(intptr_t process, uint32_t flags, _Out_ uint8_t *name, _Inout_ uint32_t *size)'),
      CloseHandle: kernel32.func('bool __stdcall CloseHandle(intptr_t handle)'),
    };
    const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
    const exeBuf = Buffer.alloc(2048);
    lib = {
      ...fn,
      hwndOf,
      // The file name of a process's program, lower case ("searchhost.exe"), or '' when it
      // cannot be read (a process of another user or an elevated one, or already gone)
      exeName(pid) {
        const h = fn.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
        if (!h) return '';
        try {
          const size = [exeBuf.length / 2];
          if (!fn.QueryFullProcessImageNameW(h, 0, exeBuf, size)) return '';
          const full = exeBuf.toString('utf16le', 0, size[0] * 2);
          return full.slice(full.lastIndexOf('\\') + 1).toLowerCase();
        } finally {
          fn.CloseHandle(h);
        }
      },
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
