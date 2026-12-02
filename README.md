<p align="center">
  <img src="desktop/assets/icon.png" width="96" height="96" alt="MusicWin icon">
</p>

<h1 align="center">MusicWin</h1>

<p align="center">
  <b>The music you're playing, right on your Windows desktop.</b><br>
  A glass widget with the cover, title and controls of whatever is playing, in Spotify, Apple Music, your browser or any other player.
</p>

<p align="center">
  <a href="https://github.com/francescoNuzzoDev/musicwin/releases/latest"><b>⬇ Download for Windows</b></a> ·
  <a href="https://musicwin.theblackmesa.xyz">Website</a> ·
  <a href="https://musicwin.theblackmesa.xyz/en/privacy/">Privacy</a> ·
  <a href="#italiano">Italiano</a> ·
  <a href="https://paypal.me/Tcheat">♥ Donate</a>
</p>

<p align="center">
  <a href="https://github.com/francescoNuzzoDev/musicwin/releases/latest"><img src="https://img.shields.io/github/v/release/francescoNuzzoDev/musicwin?label=version&color=17151b" alt="Latest version"></a>
  <img src="https://img.shields.io/badge/Windows-10%20%7C%2011-17151b" alt="Windows 10 and 11">
  <img src="https://img.shields.io/badge/price-free-b8325f" alt="Free">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-17151b" alt="MIT license"></a>
</p>

<p align="center">
  <img src="docs/img/large-en.png" height="300" alt="MusicWin, large size: big cover, title, progress bar and controls">
  &nbsp;
  <img src="docs/img/medium-en.png" height="125" alt="MusicWin, medium size: cover on the left, title, progress and controls">
</p>

## What it does

MusicWin is a small widget that lives on your desktop and turns on by itself when music starts.

- **Any player** – it shows every app in the Windows media flyout (the one that opens with the volume keys): Spotify, Apple Music, TIDAL, Deezer, Amazon Music, Windows Media Player, VLC, foobar2000, MusicBee, AIMP, YouTube and SoundCloud in the browser. So your downloaded music too.
- **Every control** – previous, play/pause, next, shuffle, repeat, and a bar you can drag to move through the track.
- **One click to the player** – click the cover or the title to open the app that is playing: the Spotify window, or the browser tab where YouTube is playing, even when it is hidden behind the others.
- **Three sizes** – small, medium or large, with four themes: glass over the cover, glass over the wallpaper, transparent, opaque. The accent colour comes from the cover.
- **There when you want it** – only while music plays, while a player is open, or always. It stays on the desktop even with Win+D.
- **Set up in a minute** – a short setup on first start: language, size, theme, start with Windows.
- **Updates itself**, in English and Italian.

<p align="center">
  <img src="docs/img/open-en.png" width="410" alt="The pointer on the MusicWin cover and the tooltip Open Media Player">
</p>

| Small | Medium | Large |
|:---:|:---:|:---:|
| <img src="docs/img/small-en.png" width="230" alt="Small size"> | <img src="docs/img/medium-en.png" width="270" alt="Medium size"> | <img src="docs/img/large-en.png" width="150" alt="Large size"> |
| cover, title, play and next | cover, app, times, every control | big cover, every control |

## Install

1. Download **`MusicWin-Setup-x.y.z.exe`** from the [latest release](https://github.com/francescoNuzzoDev/musicwin/releases/latest).
2. Run it. The app isn't code-signed yet, so Windows may show a SmartScreen warning: click **More info → Run anyway**.
3. Pick language, size and theme in the setup, then start your music.

Prefer not to install? Use **`MusicWin-Portable-x.y.z.exe`** (it doesn't update itself).

**Tips:** drag the widget to move it · click the cover or title to open the player · right-click it for size, theme, when it appears, *Always on top*, *Start with Windows* · click the taskbar icon to show or hide it by hand.

Requires Windows 10 (version 2004) or Windows 11.

## Privacy

No account, no server, no tracking. MusicWin only reads what Windows already shows in its media flyout, and keeps your settings on your PC. The only connection is the update check on GitHub. [Full privacy policy](https://musicwin.theblackmesa.xyz/en/privacy/).

## Support MusicWin

MusicWin is free and ad-free. If you enjoy it, you can [**buy me a coffee on PayPal ♥**](https://paypal.me/Tcheat).

## Questions and feedback

Open an [issue](https://github.com/francescoNuzzoDev/musicwin/issues).

## License

[MIT](LICENSE) – free to use, modify and share, keeping the copyright notice.

---

<a id="italiano"></a>

## Italiano

**MusicWin** porta sul desktop di Windows la musica che stai ascoltando: copertina, titolo e comandi in un widget di vetro, che si accende da solo quando parte un brano.

- **Qualsiasi player** – tutte le app del pannello multimediale di Windows: Spotify, Apple Music, TIDAL, Deezer, Amazon Music, Lettore multimediale, VLC, foobar2000, MusicBee, AIMP, YouTube e SoundCloud nel browser. Quindi anche la musica scaricata.
- **Tutti i comandi** – precedente, play/pausa, successivo, casuale, ripeti e la barra per spostarsi nel brano.
- **Un clic e sei nel player** – clicca la copertina o il titolo e si apre l'app che sta suonando: la finestra di Spotify, o la scheda del browser dove suona YouTube, anche se è nascosta dietro le altre.
- **Tre dimensioni e quattro temi** – il colore d'accento viene dalla copertina.
- **Compare quando serve** – solo mentre suona, quando c'è un player aperto o sempre. Resta anche con Win+D.
- **Si configura al primo avvio** e **si aggiorna da solo**.

<p align="center">
  <img src="docs/img/open-it.png" width="410" alt="Il puntatore sulla copertina di MusicWin e il suggerimento Apri Lettore multimediale">
</p>

**Installazione:** scarica **`MusicWin-Setup-x.y.z.exe`** dall'[ultima versione](https://github.com/francescoNuzzoDev/musicwin/releases/latest) e aprilo. Se compare SmartScreen: **Ulteriori informazioni → Esegui comunque**. Preferisci non installare? C'è la versione portable.

**Ti piace?** MusicWin è gratuito e senza pubblicità: puoi [**offrirmi un caffè con PayPal ♥**](https://paypal.me/Tcheat).

**Licenza:** [MIT](LICENSE), libera da usare, modificare e condividere.

**Privacy:** nessun account, nessun server, impostazioni solo sul tuo PC. [Informativa completa](https://musicwin.theblackmesa.xyz/privacy/).

---

## Development

<details>
<summary><b>How it works</b></summary>

```
media-helper/   MusicWin.Media.exe (C#, .NET 10): reads the Windows media sessions
                (GlobalSystemMediaTransportControlsSessionManager), JSON lines on stdin/stdout
desktop/        Electron app: window, menus, glass, interface
  main.js       window, three sizes, player choice, showing/hiding by itself, menus, tray
  media.js      runs the helper (restarts it if it exits), receives state and covers
  updater.js    automatic updates from the GitHub releases
  renderer/     index.html · style.css · glass.js (liquid glass) · player.js
                welcome.html / .css / .js: the setup on first start
  wallpaper.js  the desktop wallpaper · desktop-keeper.js: stays visible with Win+D
  fullscreen.js dock.js  the round dock over fullscreen apps · win32.js: the Win32 calls (koffi)
docs/           the website (GitHub Pages), with its DESIGN.md
```

Helper protocol: one JSON object per line. Out: `{"type":"state",...}` on every change (track, state, position with its timestamp, so the app moves the bar by itself) and `{"type":"art",...}` once per cover. In: commands like `{"cmd":"toggle","id":"…"}` or `{"cmd":"seek","id":"…","position":83.5}`.

</details>

<details>
<summary><b>Build and release</b></summary>

Needs the .NET 10 SDK and Node.

```powershell
cd desktop
npm install
npm run helper      # builds media-helper\bin\publish\MusicWin.Media.exe
npm start           # development
npm run dist        # installer and portable in ..\dist (builds the helper too)
```

**Release:** raise `version` in `desktop/package.json`, run `npm run dist`, then upload to a GitHub release `MusicWin-Setup-<v>.exe`, its `.blockmap`, `latest.yml` and `MusicWin-Portable-<v>.exe`. Without `latest.yml` installed copies don't see the update.

**Pictures of the widget** (own settings folder, nothing else touched):

```powershell
$env:MUSICWIN_SHOT="$env:TEMP\shot.png"; $env:MUSICWIN_SIZE="large"; npm start
# MUSICWIN_DEMO=1    an invented track and cover instead of what is playing (used for the website)
# MUSICWIN_LANG=en   language · MUSICWIN_THEME, MUSICWIN_COLORS · MUSICWIN_WELCOME=1 the setup window
# MUSICWIN_DEBUG=1   logs when the widget shows / hides and errors reading covers
# MUSICWIN_DOCK=1    the round dock instead of the widget, as over a fullscreen app (=open: with its pill open)
```

Settings: `%APPDATA%\musicwin\config.json`.

</details>
