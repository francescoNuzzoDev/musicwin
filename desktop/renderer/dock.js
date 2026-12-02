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

  const cover = window.createCover({ images: [...document.querySelectorAll('.cover, .bg-art')] });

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
  // A new track or the dock coming back: the ring jumps to its place without sliding
  function jumpRing() {
    body.classList.add('jump');
    drawRing();
    requestAnimationFrame(() => requestAnimationFrame(() => body.classList.remove('jump')));
  }
  // Not while the dock is hidden (no fullscreen app, most of the time)
  setInterval(() => session && !document.hidden && drawRing(), 250);
  document.addEventListener('visibilitychange', () => session && !document.hidden && jumpRing());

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
      close();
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

    base = { position: s.position, at: s.updated || Date.now(), duration: s.duration, playing };
    // Some players never update the timestamp while paused: don't let the ring run
    if (!playing) base.at = Date.now();
    const track = `${s.id}\u0001${s.title}\u0001${s.artist}`;
    if (track !== lastTrack) {
      lastTrack = track;
      jumpRing();
    } else drawRing();

    cover.show(s);
    // Development (MUSICWIN_DOCK=open): the order to stay open can arrive before the first
    // session, when there is nothing to open yet
    if (held) open();
  }

  // ---------- open and close ----------
  // While collapsed the window ignores clicks, but Windows still forwards the pointer moves:
  // close to the circle (8 px from the window's right edge) the pill opens, and the window
  // takes clicks while the pointer is on the pill. It closes a moment after it leaves.

  const NEAR_PX = 60; // how close to the edge, at the pill's height, opens it (the circle: 8–52 px)
  const PILL_MARGIN_PX = 8; // around the pill, the pointer still counts as on it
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
    // Open: only the pill (and the strip between it and the edge) counts, so the window doesn't
    // catch clicks above and below it. Collapsed: the part of that area closest to the edge,
    // so what opens the pill always keeps it open (no flicker at the border of the two)
    const onPill = onElement(pill, e.clientX, e.clientY, PILL_MARGIN_PX);
    const near = onPill && (isOpen || e.clientX >= innerWidth - NEAR_PX);
    if (near) {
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
    else {
      // The main process already made the window click-through: nothing to tell it
      interactive = false;
      close();
    }
  });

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
