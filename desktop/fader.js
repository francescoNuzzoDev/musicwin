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
