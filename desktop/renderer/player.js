// The player: shows the session chosen by the main process and sends the controls back.
(() => {
  const $ = (id) => document.getElementById(id);
  const body = document.body;
  let S = window.widget.strings;
  let session = null;
  let state = null;
  let artUrl = null;
  let artKey = null; // the cover the session asks for
  let shownArtKey = null; // the cover on screen
  let artGone = 0;
  // Right after a track change the new cover arrives a moment after the title: until then the
  // last one stays (image, glass and accent), so the widget doesn't flash to the empty look
  const ART_GRACE_MS = 2000;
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
      clearTimeout(artGone);
      artKey = shownArtKey = null;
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
    wave.target = duration > 0 ? Math.min(Math.max(pos / duration, 0), 1) : 0;
    wakeWave();
    $('tPos').textContent = fmtTime(pos);
    $('tDur').textContent = fmtTime(duration);
    $('bar').setAttribute('aria-valuenow', String(Math.round(pos)));
  }
  setInterval(tick, 250);

  // ---------- progress: a Material 3 Expressive wave ----------
  // The part already heard is a wave that runs while the music plays and flattens in pause,
  // then a gap, the rest as a flat track and a dot where it ends; a pill-shaped handle under
  // the pointer. While it plays the position is read from the clock at every frame, so it glides;
  // a jump (seek, new track) is eased; a drag is followed at once. The loop stops when all is still.
  const WAVELENGTH = 26; // px
  const AMPLITUDE = 2.6; // px
  const SPEED = 0.9; // waves per second
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const wave = { target: 0, frac: 0, amp: 0, phase: 0, handle: 0, hover: false, raf: 0, last: 0, colors: null };
  const waveEl = $('wave');
  const waveCtx = waveEl.getContext('2d');

  function wakeWave() {
    if (wave.raf) return;
    wave.last = performance.now();
    wave.raf = requestAnimationFrame(waveFrame);
  }

  function waveColors() {
    const cs = getComputedStyle($('bar'));
    wave.colors = { active: cs.getPropertyValue('--active').trim() || '#9dbbff', track: cs.getPropertyValue('--track').trim() || 'rgba(255,255,255,.2)' };
  }

  const ease = (from, to, dt, rate) => from + (to - from) * (1 - Math.exp(-dt * rate));

  function waveFrame(now) {
    wave.raf = 0;
    const dt = Math.min((now - wave.last) / 1000, 0.1);
    wave.last = now;
    const small = body.classList.contains('size-small');
    const playing = !!session && body.classList.contains('playing');

    let target = wave.target;
    if (playing && !dragging && base.duration > 0) target = Math.min(position() / base.duration, 1);
    const jump = base.duration > 0 ? Math.abs(target - wave.frac) * base.duration > 1.5 : false;
    wave.frac = dragging || !jump ? target : ease(wave.frac, target, dt, 9);

    const ampTarget = playing && !small && !reduceMotion.matches ? AMPLITUDE : 0;
    wave.amp = ease(wave.amp, ampTarget, dt, 5);
    if (Math.abs(wave.amp - ampTarget) < 0.02) wave.amp = ampTarget;
    if (wave.amp > 0) wave.phase = (wave.phase + dt * SPEED * 2 * Math.PI) % (2 * Math.PI);

    const bar = $('bar');
    const handleTarget = !small && canSeek() && (wave.hover || dragging || bar.matches(':focus-visible')) ? 1 : 0;
    wave.handle = ease(wave.handle, handleTarget, dt, 16);
    if (Math.abs(wave.handle - handleTarget) < 0.01) wave.handle = handleTarget;

    drawWave(small);
    const still = !playing && wave.frac === target && wave.amp === ampTarget && wave.handle === handleTarget;
    if (!still) wave.raf = requestAnimationFrame(waveFrame);
  }

  function drawWave(small) {
    const dpr = window.devicePixelRatio || 1;
    const W = waveEl.clientWidth;
    const H = waveEl.clientHeight;
    if (!W || !H) return;
    if (waveEl.width !== Math.round(W * dpr) || waveEl.height !== Math.round(H * dpr)) {
      waveEl.width = Math.round(W * dpr);
      waveEl.height = Math.round(H * dpr);
    }
    if (!wave.colors) waveColors();
    const c = waveCtx;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, W, H);
    const { active, track } = wave.colors;

    if (small) {
      // A thin line along the bottom edge
      c.fillStyle = track;
      c.fillRect(0, 0, W, H);
      c.fillStyle = active;
      c.fillRect(0, 0, W * wave.frac, H);
      return;
    }

    const sw = 4; // track thickness
    const r = sw / 2;
    const mid = H / 2;
    const x0 = r;
    const x1 = W - r;
    const xe = x0 + (x1 - x0) * wave.frac;
    const gap = 4 + wave.handle * 8; // around the handle, the gap grows
    c.lineWidth = sw;
    c.lineCap = 'round';

    // Heard: the wave
    const aEnd = xe - gap / 2 - r;
    if (aEnd > x0) {
      const k = (2 * Math.PI) / WAVELENGTH;
      c.beginPath();
      for (let x = x0; x <= aEnd; x += 1) {
        // the wave grows in over its first length, so the start stays on the line
        const y = mid + wave.amp * Math.min(1, (x - x0) / WAVELENGTH) * Math.sin(k * x - wave.phase);
        if (x === x0) c.moveTo(x, y);
        else c.lineTo(x, y);
      }
      c.lineTo(aEnd, mid + wave.amp * Math.min(1, (aEnd - x0) / WAVELENGTH) * Math.sin(k * aEnd - wave.phase));
      c.strokeStyle = active;
      c.stroke();
    }

    // Still to come: a flat track, and a dot where it ends
    const tStart = xe + gap / 2 + r;
    if (tStart < x1) {
      c.beginPath();
      c.moveTo(tStart, mid);
      c.lineTo(x1, mid);
      c.strokeStyle = track;
      c.stroke();
      if (x1 - tStart > sw * 2) {
        c.beginPath();
        c.arc(x1, mid, r * 0.8, 0, 2 * Math.PI);
        c.fillStyle = active;
        c.fill();
      }
    }

    // The handle, under the pointer
    if (wave.handle > 0) {
      const hh = H * (0.55 + 0.45 * wave.handle);
      c.globalAlpha = wave.handle;
      c.fillStyle = active;
      c.beginPath();
      c.roundRect(xe - 2, mid - hh / 2, 4, hh, 2);
      c.fill();
      c.globalAlpha = 1;
    }
  }

  new ResizeObserver(wakeWave).observe(waveEl);
  // The colours follow the theme and the cover's accent
  new MutationObserver(() => {
    wave.colors = null;
    wakeWave();
  }).observe(body, { attributes: true, attributeFilter: ['class', 'style'] });
  reduceMotion.addEventListener('change', wakeWave);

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
  const hover = (on) => () => {
    wave.hover = on;
    wakeWave();
  };
  bar.addEventListener('pointerenter', hover(true));
  bar.addEventListener('pointerleave', hover(false));
  bar.addEventListener('focus', wakeWave);
  bar.addEventListener('blur', wakeWave);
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
