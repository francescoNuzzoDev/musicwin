// The player: shows the session chosen by the main process and sends the controls back.
(() => {
  const $ = (id) => document.getElementById(id);
  const body = document.body;
  let S = window.widget.strings;
  let session = null;
  let state = null;
  let artUrl = null;
  let artKey = null;
  // Position: the player reports it with a timestamp; in between we count from there
  let base = { position: 0, at: 0, duration: 0, playing: false };
  let dragging = false;

  const fmtTime = (sec) => {
    if (!Number.isFinite(sec) || sec < 0) sec = 0;
    const s = Math.floor(sec % 60);
    const m = Math.floor(sec / 60) % 60;
    const h = Math.floor(sec / 3600);
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
  };

  function position() {
    if (!base.playing) return base.position;
    return Math.min(base.position + (Date.now() - base.at) / 1000, base.duration || Infinity);
  }

  // ---------- render ----------

  function render() {
    const s = session;
    body.classList.toggle('idle', !s);
    body.classList.toggle('playing', s?.status === 'playing');
    if (!s) {
      setText('title', state && !state.helperOk ? S.helperMissing : S.nothingPlaying);
      setText('artist', state && !state.helperOk ? '' : S.nothingHint);
      artKey = null;
      setArt(null);
      $('artWrap').removeAttribute('title');
      fitTitle();
      return;
    }
    setText('title', s.title || S.unknownTitle);
    setText('artist', [s.artist || s.albumArtist, s.album && s.album !== s.title ? s.album : ''].filter(Boolean).join(' — '));
    $('srcName').textContent = s.app;
    $('src').title = `${S.source}: ${s.app}`;
    $('artWrap').title = S.openSource.replace('{app}', s.app);
    $('src').querySelector('.chev').style.display = (state?.sessions.length || 0) > 1 ? '' : 'none';

    const playing = s.status === 'playing';
    const play = $('btnPlay');
    play.disabled = !(s.canToggle || s.canPlay || s.canPause);
    play.title = playing ? S.pause : S.play;
    play.setAttribute('aria-label', play.title);
    setButton('btnPrev', s.canPrev, S.prev);
    setButton('btnNext', s.canNext, S.next);
    const shuffle = $('btnShuffle');
    shuffle.classList.toggle('hidden', !s.canShuffle);
    shuffle.classList.toggle('on', !!s.shuffle);
    setButton('btnShuffle', s.canShuffle, S.shuffle);
    const repeat = $('btnRepeat');
    repeat.classList.toggle('hidden', !s.canRepeat);
    repeat.classList.toggle('on', s.repeat !== 'none');
    body.classList.toggle('repeat-track', s.repeat === 'track');
    setButton('btnRepeat', s.canRepeat, S.repeat);

    base = { position: s.position, at: s.updated || Date.now(), duration: s.duration, playing };
    // Some players never update the timestamp while paused: don't let the bar run
    if (!playing) base.at = Date.now();
    body.classList.toggle('no-time', !(s.duration > 0));
    body.classList.toggle('no-seek', !s.canSeek);
    $('bar').setAttribute('aria-label', S.seek);
    $('bar').setAttribute('aria-valuemax', String(Math.round(s.duration)));
    tick();

    if (s.art !== artKey) {
      // A new cover comes with its image; until it arrives, the placeholder
      artKey = s.art;
      setArt(s.artUrl);
    } else if (s.artUrl) {
      setArt(s.artUrl);
    }
    fitTitle();
  }

  function setText(id, text) {
    const e = $(id);
    if (e.textContent !== text) e.textContent = text;
    e.title = text;
  }

  function setButton(id, enabled, label) {
    const b = $(id);
    b.disabled = !enabled;
    b.title = label;
    b.setAttribute('aria-label', label);
  }

  // Long titles scroll slowly back and forth
  function fitTitle() {
    const box = document.querySelector('.title');
    const span = $('title');
    box.classList.remove('marquee');
    requestAnimationFrame(() => {
      const over = span.scrollWidth - box.clientWidth;
      if (over > 4) {
        box.style.setProperty('--shift', `${-over - 12}px`);
        box.style.setProperty('--dur', `${Math.max(8, over / 14)}s`);
        box.classList.add('marquee');
      }
    });
  }

  function tick() {
    if (dragging || !session) return;
    const pos = position();
    showPosition(pos, base.duration);
  }

  function showPosition(pos, duration) {
    const pct = duration > 0 ? Math.min(Math.max(pos / duration, 0), 1) * 100 : 0;
    $('fill').style.width = `${pct}%`;
    $('knob').style.left = `${pct}%`;
    $('tPos').textContent = fmtTime(pos);
    $('tDur').textContent = fmtTime(duration);
    $('bar').setAttribute('aria-valuenow', String(Math.round(pos)));
  }
  setInterval(tick, 250);

  // ---------- cover: image, glass behind it, accent color ----------

  function setArt(url) {
    if (url === artUrl) return;
    artUrl = url;
    const img = $('art');
    if (!url) {
      img.classList.remove('ready');
      img.removeAttribute('src');
      window.glassTheme.setCover(null);
      resetAccent();
      return;
    }
    const next = new Image();
    next.onload = () => {
      if (artUrl !== url) return;
      img.classList.remove('ready');
      img.src = url;
      requestAnimationFrame(() => img.classList.add('ready'));
      const { accent, brightness } = analyze(next);
      applyAccent(accent);
      window.glassTheme.setCover(url, brightness);
    };
    next.src = url;
  }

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

  function applyAccent(rgb) {
    const [h, s] = toHsl(rgb);
    if (s < 0.12) {
      resetAccent();
      return;
    }
    const sat = Math.round(Math.min(Math.max(s, 0.45), 0.9) * 100);
    body.style.setProperty('--accent', `hsl(${Math.round(h)} ${sat}% 72%)`);
    body.style.setProperty('--accent-dark', `hsl(${Math.round(h)} ${sat}% 38%)`);
    body.style.setProperty('--accent-glow', `hsl(${Math.round(h)} ${sat}% 60% / 0.45)`);
  }

  function resetAccent() {
    body.style.removeProperty('--accent');
    body.style.removeProperty('--accent-dark');
    body.style.removeProperty('--accent-glow');
  }

  // ---------- input ----------

  $('btnPlay').addEventListener('click', () => {
    if (!session) return;
    const playing = session.status === 'playing';
    if (session.canToggle) window.widget.command('toggle');
    else window.widget.command(playing ? 'pause' : 'play');
    // Instant feedback; the next state from the player confirms it
    session.status = playing ? 'paused' : 'playing';
    base = { ...base, position: position(), at: Date.now(), playing: !playing };
    body.classList.toggle('playing', !playing);
  });
  $('btnNext').addEventListener('click', () => window.widget.command('next'));
  $('btnPrev').addEventListener('click', () => window.widget.command('prev'));
  $('btnShuffle').addEventListener('click', () => session && window.widget.command('shuffle', { on: !session.shuffle }));
  $('btnRepeat').addEventListener('click', () => {
    if (!session) return;
    const next = { none: 'list', list: 'track', track: 'none' }[session.repeat] || 'none';
    window.widget.command('repeat', { mode: next });
  });
  $('src').addEventListener('click', () => window.widget.sourceMenu());

  // Seek: click or drag on the bar, arrows with the keyboard
  const bar = $('bar');
  const canSeek = () => session && session.canSeek && base.duration > 0;
  const posAt = (e) => {
    const r = bar.getBoundingClientRect();
    return Math.min(Math.max((e.clientX - r.left) / r.width, 0), 1) * base.duration;
  };
  function seek(pos) {
    window.widget.command('seek', { position: pos });
    base = { ...base, position: pos, at: Date.now() };
    showPosition(pos, base.duration);
  }
  bar.addEventListener('pointerdown', (e) => {
    if (!canSeek() || e.button !== 0) return;
    dragging = true;
    bar.classList.add('dragging');
    bar.setPointerCapture(e.pointerId);
    showPosition(posAt(e), base.duration);
  });
  bar.addEventListener('pointermove', (e) => {
    if (dragging) showPosition(posAt(e), base.duration);
  });
  bar.addEventListener('pointerup', (e) => {
    if (!dragging) return;
    dragging = false;
    bar.classList.remove('dragging');
    seek(posAt(e));
  });
  bar.addEventListener('pointercancel', () => {
    dragging = false;
    bar.classList.remove('dragging');
  });
  bar.addEventListener('keydown', (e) => {
    if (!canSeek()) return;
    const step = { ArrowLeft: -5, ArrowRight: 5, PageDown: -30, PageUp: 30 }[e.key];
    if (!step) return;
    e.preventDefault();
    seek(Math.min(Math.max(position() + step, 0), base.duration));
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === ' ' && e.target === document.body) $('btnPlay').click();
  });

  // Move the widget by dragging anywhere but the buttons and the bar. The main process
  // follows the cursor; the pointer capture keeps the moves coming outside the window.
  // A click that does not move, on the cover or the title, opens the player instead.
  let moving = false;
  let press = null;
  const panel = $('panel');
  panel.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button, .bar')) return;
    moving = true;
    press = { x: e.screenX, y: e.screenY, opens: !!e.target.closest('.art-wrap, .info') };
    panel.setPointerCapture(e.pointerId);
    window.widget.dragStart();
  });
  panel.addEventListener('pointermove', (e) => {
    if (!moving) return;
    if (press && Math.hypot(e.screenX - press.x, e.screenY - press.y) > 4) press.opens = false;
    window.widget.dragMove();
  });
  const stopMoving = () => {
    if (!moving) return;
    moving = false;
    window.widget.dragEnd();
  };
  panel.addEventListener('pointerup', (e) => {
    const opens = press?.opens && session && Math.hypot(e.screenX - press.x, e.screenY - press.y) <= 4;
    press = null;
    stopMoving();
    if (opens) window.widget.openSource();
  });
  panel.addEventListener('pointercancel', stopMoving);
  panel.addEventListener('lostpointercapture', stopMoving);

  // Right click anywhere: the widget menu
  document.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    window.widget.contextMenu();
  });

  // ---------- main process ----------

  function applySize(size) {
    body.classList.remove('size-small', 'size-medium', 'size-large');
    body.classList.add(`size-${size}`);
    fitTitle();
  }

  function onState(st) {
    state = st;
    session = st.session;
    render();
  }

  window.widget.onState(onState);
  window.widget.onSize(applySize);
  window.widget.onStrings((s) => {
    S = s;
    render();
  });
  window.widget.getSize().then(applySize);
  window.widget.getState().then(onState);
})();
