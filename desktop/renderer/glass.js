// Liquid Glass.
// Windows only blurs what is behind a window while it is focused, and a desktop widget rarely
// is. So the "glass" is drawn here: an image behind the window (the album cover, or the desktop
// wallpaper aligned to the exact spot the window covers), bent at the edges like a lens
// (SVG displacement map) and blurred.
(() => {
  const MARGIN = 60; // the backdrop overflows the window so the blur has no dark edges
  const LENS_BAND = 26; // px from the edge where the glass refracts
  const CORNER = 8; // Windows 11 rounds frameless windows by 8px

  const backdrop = document.getElementById('backdrop');
  const lensMap = document.getElementById('lensMap');
  const lensBlur = document.getElementById('lensBlur');
  const glass = {
    theme: 'cover',
    wallpaper: null,
    geometry: null,
    lensSize: '',
    clarity: 0.85,
    brightness: 0,
    scheme: 'auto',
    systemDark: true,
    light: false,
    cover: null, // { url, brightness }
  };

  async function loadWallpaper() {
    const wp = await window.widget.getWallpaper();
    if (!wp) {
      glass.wallpaper = null;
      paintBackdrop();
      return;
    }
    // data: URL -> blob URL without fetch() (the page's CSP allows no connections)
    const [head, b64] = wp.dataUrl.split(',');
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: head.slice(5, head.indexOf(';')) }));
    const img = new Image();
    img.src = url;
    await img.decode();
    if (glass.wallpaper) URL.revokeObjectURL(glass.wallpaper.url);
    glass.wallpaper = { url, img, width: img.naturalWidth, height: img.naturalHeight, style: wp.style };
    paintBackdrop();
  }

  // The cover theme falls back to the wallpaper while there is no cover
  const usesCover = () => glass.theme === 'cover' && glass.cover;
  const usesWallpaper = () => glass.theme === 'frosted' || (glass.theme === 'cover' && !glass.cover);

  function paintBackdrop() {
    backdrop.classList.toggle('on-cover', !!usesCover());
    if (usesCover()) {
      backdrop.style.backgroundImage = `url("${glass.cover.url}")`;
      backdrop.style.backgroundSize = 'cover';
      backdrop.style.backgroundPosition = 'center';
      backdrop.style.backgroundRepeat = 'no-repeat';
      glass.brightness = glass.cover.brightness;
      if (glass.geometry) updateLens(glass.geometry.window.width, glass.geometry.window.height);
      applyTint();
      return;
    }
    if (usesWallpaper()) {
      if (!glass.wallpaper) {
        backdrop.style.backgroundImage = '';
        // Read once; again only when Windows says the wallpaper changed
        if (!glass.wallpaperTried) {
          glass.wallpaperTried = true;
          loadWallpaper().catch((err) => console.error('wallpaper', err));
        }
        return;
      }
      backdrop.style.backgroundImage = `url("${glass.wallpaper.url}")`;
      layoutWallpaper();
    }
  }

  // Rectangle where Windows draws the wallpaper, in the display's coordinates (DIP)
  function wallpaperRect(wp, area, scale) {
    const iw = wp.width;
    const ih = wp.height;
    switch (wp.style) {
      case 'stretch':
        return { x: 0, y: 0, w: area.width, h: area.height };
      case 'fit': {
        const s = Math.min(area.width / iw, area.height / ih);
        return { x: (area.width - iw * s) / 2, y: (area.height - ih * s) / 2, w: iw * s, h: ih * s };
      }
      case 'center':
      case 'tile': {
        const w = iw / scale;
        const h = ih / scale;
        return wp.style === 'tile' ? { x: 0, y: 0, w, h } : { x: (area.width - w) / 2, y: (area.height - h) / 2, w, h };
      }
      default: {
        const s = Math.max(area.width / iw, area.height / ih);
        return { x: (area.width - iw * s) / 2, y: (area.height - ih * s) / 2, w: iw * s, h: ih * s };
      }
    }
  }

  function layoutWallpaper() {
    const g = glass.geometry;
    const wp = glass.wallpaper;
    if (!g || !wp || !usesWallpaper()) return;

    let area = g.display;
    if (wp.style === 'span') {
      const x = Math.min(...g.displays.map((d) => d.x));
      const y = Math.min(...g.displays.map((d) => d.y));
      area = {
        x,
        y,
        width: Math.max(...g.displays.map((d) => d.x + d.width)) - x,
        height: Math.max(...g.displays.map((d) => d.y + d.height)) - y,
      };
    }
    const r = wallpaperRect(wp, area, g.scaleFactor || 1);
    backdrop.style.backgroundSize = `${r.w}px ${r.h}px`;
    backdrop.style.backgroundPosition = `${r.x - (g.window.x - area.x) + MARGIN}px ${r.y - (g.window.y - area.y) + MARGIN}px`;
    backdrop.style.backgroundRepeat = wp.style === 'tile' ? 'repeat' : 'no-repeat';
    updateLens(g.window.width, g.window.height);
    updateTint(wp, r, g.window.x - area.x, g.window.y - area.y, g.window.width, g.window.height);
  }

  // Brighter image behind the window -> darker glass, so white text stays readable
  const probe = document.createElement('canvas');
  probe.width = probe.height = 12;
  const probeCtx = probe.getContext('2d', { willReadFrequently: true });
  function updateTint(wp, r, wx, wy, ww, wh) {
    if (wp.style === 'tile') return;
    probeCtx.clearRect(0, 0, 12, 12);
    probeCtx.drawImage(wp.img, ((wx - r.x) * wp.width) / r.w, ((wy - r.y) * wp.height) / r.h, (ww * wp.width) / r.w, (wh * wp.height) / r.h, 0, 0, 12, 12);
    const px = probeCtx.getImageData(0, 0, 12, 12).data;
    let sum = 0;
    for (let i = 0; i < px.length; i += 4) sum += (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255;
    glass.brightness = Math.min(Math.max((sum / (px.length / 4) - 0.2) / 0.6, 0), 1);
    applyTint();
  }

  // Displacement map: neutral (128,128) inside, pushing the image inward near the rounded edge,
  // so the backdrop bends there like the rim of a thick lens.
  function updateLens(width, height) {
    const size = `${width}x${height}`;
    if (size === glass.lensSize) return;
    glass.lensSize = size;

    const W = width + MARGIN * 2;
    const H = height + MARGIN * 2;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(W, H);
    const d = img.data;
    const cx = W / 2;
    const cy = H / 2;
    const hx = width / 2 - CORNER;
    const hy = height / 2 - CORNER;
    const sdf = (x, y) => {
      const qx = Math.abs(x - cx) - hx;
      const qy = Math.abs(y - cy) - hy;
      return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - CORNER;
    };
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        let r = 128;
        let g = 128;
        const dist = -sdf(x + 0.5, y + 0.5);
        if (dist > 0 && dist < LENS_BAND) {
          const nx = sdf(x + 1.5, y + 0.5) - sdf(x - 0.5, y + 0.5);
          const ny = sdf(x + 0.5, y + 1.5) - sdf(x + 0.5, y - 0.5);
          const len = Math.hypot(nx, ny) || 1;
          const tt = 1 - dist / LENS_BAND;
          const strength = tt * tt * (3 - 2 * tt);
          r = 128 - (nx / len) * strength * 127;
          g = 128 - (ny / len) * strength * 127;
        }
        d[i] = r;
        d[i + 1] = g;
        d[i + 2] = 128;
        d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    lensMap.setAttribute('href', canvas.toDataURL());
  }

  // clarity 0..1: 1 = clearest glass. Bright images still get a little extra tint.
  function applyTint() {
    const fog = 1 - glass.clarity;
    const contrast = glass.light ? 1 - glass.brightness : glass.brightness;
    let tint;
    if (glass.light) {
      tint = glass.theme === 'clear' ? 0.45 + 0.45 * fog : 0.4 + 0.4 * fog + 0.15 * contrast;
    } else if (glass.theme === 'clear') {
      tint = 0.04 + 0.6 * fog;
    } else if (usesCover()) {
      // A cover is busier than a wallpaper: always a bit of shade so the text reads
      tint = 0.18 + fog * 0.45 + 0.22 * contrast;
    } else {
      tint = fog * (0.28 + 0.32 * contrast) + 0.04 * contrast;
    }
    document.body.style.setProperty('--glass-tint', tint.toFixed(3));
  }

  function setClarity(percent) {
    glass.clarity = Math.min(Math.max(percent / 100, 0), 1);
    const fog = 1 - glass.clarity;
    lensBlur.setAttribute('stdDeviation', (0.6 + 9 * fog).toFixed(1));
    document.body.style.setProperty('--glass-fill', (0.03 + 0.1 * fog).toFixed(3));
    applyTint();
  }

  function applyTheme(theme) {
    glass.theme = theme;
    document.body.classList.toggle('theme-glass', theme !== 'dark');
    document.body.classList.toggle('theme-clear', theme === 'clear');
    document.body.classList.toggle('theme-cover', theme === 'cover');
    document.documentElement.classList.toggle('clear', theme === 'clear');
    applyTint();
    if (theme === 'cover' || theme === 'frosted') {
      window.widget.requestGeometry();
      paintBackdrop();
    }
  }

  function applyColors() {
    glass.light = glass.scheme === 'light' || (glass.scheme === 'auto' && !glass.systemDark);
    document.body.classList.toggle('light', glass.light);
    document.documentElement.classList.toggle('light', glass.light);
    applyTint();
  }

  window.widget.onGeometry((g) => {
    glass.geometry = g;
    if (usesCover()) updateLens(g.window.width, g.window.height);
    else layoutWallpaper();
  });
  window.widget.onWallpaperChanged(() => {
    glass.wallpaperTried = usesWallpaper();
    if (glass.wallpaperTried) loadWallpaper().catch((err) => console.error('wallpaper', err));
    else glass.wallpaper = null;
  });
  window.widget.onColors((c) => {
    glass.scheme = c.scheme;
    glass.systemDark = c.systemDark;
    applyColors();
  });
  window.widget.onTheme(applyTheme);
  window.widget.onClarity(setClarity);

  window.glassTheme = {
    /** url: the cover (data: URL) or null; brightness 0..1 of the cover */
    setCover(url, brightness) {
      if ((glass.cover?.url || null) === (url || null)) return;
      glass.cover = url ? { url, brightness } : null;
      if (glass.theme === 'cover') paintBackdrop();
    },
  };

  window.widget.getClarity().then(setClarity);
  window.widget.getTheme().then(applyTheme);
  window.widget.getColors().then((c) => {
    glass.scheme = c.scheme;
    glass.systemDark = c.systemDark;
    applyColors();
  });
})();
