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
