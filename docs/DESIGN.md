# MusicWin website – design

Direction: **liner notes**. A light, paper-coloured page with black ink type, like the
sleeve of a record. The page itself stays quiet; the colour comes from the product: the
widget screenshots and the app icon. No gradients on the page, no glass on the page, no
card grids.

Why: the widget is dark, glassy and colourful. On a dark gradient page it disappears into
the background and the site looks like every generated landing page. On paper it stands
out the way it does on a real desktop, and the serif headings give it a crafted, human
voice.

Not based on a comparison with real sites (the UXKIN tools were not connected): it comes
from the product's own look (icon, widget) and the rules below.

## Color

| Token | Value | Role |
|---|---|---|
| `--paper` | `#f4f1ea` | page background |
| `--paper-2` | `#ebe6db` | alternate band (players, install) |
| `--ink` | `#17151b` | headings, body text, primary button |
| `--ink-2` | `#4a4652` | secondary text (contrast 8.6:1 on paper) |
| `--ink-3` | `#6f6a76` | captions, metadata (4.9:1 on paper) |
| `--rule` | `#d6cfc1` | hairlines, borders |
| `--accent` | `#b8325f` | the one accent, from the icon's pink: link underlines, small labels, focus ring (5.3:1 on paper) |
| `--desk` | `#1d2433` | the Windows desktop mock behind the widget |

Light only: the site has no dark mode (the screenshots carry the dark look).

## Typography

- Display: **Instrument Serif** 400 (self-hosted, OFL), headings only.
- Text: **Segoe UI Variable Text** → system-ui. Windows' own face, fitting a Windows app.
- Metadata: **Cascadia Mono** → ui-monospace, for small labels like track times and file names.

| Step | Size / line height | Use |
|---|---|---|
| `--t-hero` | clamp(48px, 7vw, 92px) / 0.98 | hero headline |
| `--t-h2` | clamp(34px, 4.4vw, 54px) / 1.05 | section headings |
| `--t-h3` | 21px / 1.3, weight 600, text face | sub-headings |
| `--t-lead` | 20px / 1.55 | hero and section intros |
| `--t-body` | 17px / 1.6 | body |
| `--t-small` | 15px / 1.5 | captions |
| `--t-label` | 12.5px / 1.4, mono, uppercase, 0.08em | section labels ("A1 · Comandi") |

Body lines at most 64ch.

## Spacing

8-based: 4, 8, 12, 16, 24, 32, 48, 64, 96, 128. Sections: 112px top and bottom on desktop,
72px on phones. Content width 1160px; text columns 64ch.

## Shape and depth

- Radius: 4px (buttons, code), 10px (screenshots), 14px (the desktop mock). No pill shapes.
- One shadow, only on screenshots: `0 1px 2px rgba(23,21,27,.12), 0 24px 48px -16px rgba(23,21,27,.35)`.
  The widget pictures have see-through rounded corners (like the widget itself): they get the
  same shadow as `filter: drop-shadow(...)` (`--shot-drop`), which follows their shape, and no radius of their own.
- Hairline rules (1px `--rule`) separate list items instead of boxes.

## Components

- **Primary button**: ink background, paper text, 4px radius, 14px 22px padding. Hover: accent background. Focus: 2px accent ring with 3px offset.
- **Secondary button**: text link with an arrow, underline in accent on hover.
- **Links**: ink text, 1px accent underline, 3px offset.
- **Section label**: mono, uppercase, accent, with a side number like a vinyl track (A1, A2, B1…).
- **Feature list**: two-column rows separated by hairlines (title left, text right), never cards.
- **Player list**: a plain inline list separated by middots, set in the text face.
- **Install**: an ordered list with large serif numerals in the margin.
- **Navigation**: wordmark left, three text links right, hairline below. No sticky blur.
- **Footer**: two columns on paper-2, small text.

## Imagery and icons

- The real widget screenshots (docs/img, demo track and cover) are the only pictures.
- The hero puts the widget on a drawn Windows desktop (wallpaper colours + taskbar strip), so
  it is seen in place, not floating.
- The fullscreen section (A4) does the same for the round player: a drawn fullscreen video
  (`.screen`, dark, 14px radius) with the dock picture on its right edge, where the real one
  sits. The picture is shown larger than life, as the widget is in the hero, to be readable.
- No decorative icons. The only glyphs are the download arrow and the right arrow, drawn as
  inline SVG strokes, 1.75px.

## Publishing

GitHub Pages lets browsers keep `style.css` for 10 minutes. Every page links it as
`style.css?v=N`: raise N on all four pages whenever the stylesheet changes, or visitors
see the new pages with the old style.
