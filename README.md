# MusicWin

Widget musicale in vetro per il desktop di Windows 11.

**Sito:** https://francesconuzzodev.github.io/musicwin/ · **Download:** [ultima versione](https://github.com/francescoNuzzoDev/musicwin/releases/latest) · [♥ Dona](https://paypal.me/Tcheat)

Si accende da solo quando parte la musica e mostra copertina, titolo, artista, album, avanzamento e i comandi (precedente, play/pausa, successivo, riproduzione casuale, ripeti, spostarsi nel brano).

Funziona con **qualsiasi player che compare nel pannello multimediale di Windows** (quello che si apre con i tasti del volume): Spotify, Apple Music, TIDAL, Deezer, Amazon Music, il Lettore multimediale di Windows, VLC, foobar2000, MusicBee, AIMP, YouTube / YouTube Music / SoundCloud nel browser… e quindi anche la **musica scaricata**, se la apri con uno di questi player.

## Dimensioni

Clic destro → **Dimensione**:

| | |
|---|---|
| **Piccola** (340 × 88) | copertina, titolo, artista, play e successivo; l'avanzamento è una linea sottile sul bordo in basso |
| **Media** (410 × 168) | copertina a sinistra, app di provenienza, titolo, artista e album, barra con i tempi, tutti i comandi |
| **Grande** (320 × 474) | copertina grande in alto, testi, barra e comandi sotto |

## Temi

Clic destro → **Tema**:

- **Vetro sulla copertina** (predefinito): dietro al vetro c'è la copertina del brano, sfocata e rifratta ai bordi, come in Apple Music. Senza copertina usa lo sfondo del desktop.
- **Vetro sullo sfondo**: lo sfondo del desktop sfocato dietro al widget.
- **Trasparente**: la finestra è davvero trasparente.
- **Opaco**.

Il colore d'accento (barra, equalizzatore, alone del tasto play) viene preso dalla copertina. **Colori** (chiari / scuri / come Windows) e **Trasparenza del vetro** si scelgono dallo stesso menu.

## Quando compare

Clic destro → **Comparsa**:

- **Solo mentre suona** (predefinito): compare quando parte la musica, sparisce dopo 30 s di pausa o quando chiudi il player.
- **Quando c'è un player aperto**: resta finché il player ha una sessione aperta, anche in pausa.
- **Sempre visibile**: senza musica mostra "Nessuna musica in riproduzione".

Clic sull'icona nella barra delle applicazioni mostra o nasconde il widget a mano. **Mostra anche i browser** (attivo) decide se YouTube e simili lo accendono.

## Più player insieme

Viene mostrato quello che sta suonando (se sono più d'uno, quello che Windows considera attivo). Il nome dell'app sopra il titolo è un menu: si può fissare un player; torna automatico quando quel player si chiude.

## Altro

Trascina il widget per spostarlo (la posizione viene ricordata). Resta sul desktop anche con Win+D. Clic destro: sempre in primo piano, avvia con Windows, lingua (italiano / English), riporta nell'angolo.

**Aggiornamenti automatici** (versione installata con il Setup, non la portable): MusicWin controlla le release su GitHub all'avvio e ogni 6 ore, scarica la nuova versione in background e la installa alla chiusura. Quando è pronta arriva una notifica; clic sulla notifica o su *Riavvia e aggiorna* nel menu per aggiornare subito. Clic destro → *Controlla aggiornamenti* per controllare a mano.

## Come funziona

```
media-helper/   MusicWin.Media.exe (C#, .NET 10): legge le sessioni multimediali di Windows
                (GlobalSystemMediaTransportControlsSessionManager) e parla JSON su stdin/stdout
desktop/        app Electron: finestra, menu, vetro, interfaccia
  main.js       finestra, tre dimensioni, scelta del player, comparsa automatica, menu e icona
  media.js      avvia l'helper (e lo riavvia se si chiude), riceve stato e copertine
  renderer/     index.html · style.css (layout delle tre dimensioni + vetro) ·
                glass.js (vetro liquido, con la copertina come sfondo) · player.js
  wallpaper.js       sfondo del desktop · desktop-keeper.js  resta visibile con Win+D
```

Protocollo dell'helper: una riga JSON per messaggio. Esce `{"type":"state",...}` a ogni cambiamento (brano, stato, posizione con il suo orario: l'app fa avanzare la barra da sola) e `{"type":"art",...}` una volta per copertina. Entrano comandi come `{"cmd":"toggle","id":"…"}` o `{"cmd":"seek","id":"…","position":83.5}`.

## Sviluppo

Serve il .NET 10 SDK e Node.

```
cd desktop
npm install
npm run helper      # compila media-helper\bin\publish\MusicWin.Media.exe
npm start           # sviluppo
npm run dist        # installer e portable in ..\dist (compila anche l'helper)
# release: alza "version" in package.json, npm run dist, poi carica su GitHub
# MusicWin-Setup-<v>.exe, il suo .blockmap, latest.yml e MusicWin-Portable-<v>.exe
# (senza latest.yml le versioni installate non vedono l'aggiornamento)

# immagine del widget, per controllare il layout (non tocca le impostazioni):
$env:MUSICWIN_SHOT="$env:TEMP\shot.png"; $env:MUSICWIN_SIZE="large"; npm start
# MUSICWIN_DEBUG=1 scrive nel terminale quando il widget compare / sparisce e gli errori nella lettura delle copertine
```

Impostazioni: `%APPDATA%\MusicWin\config.json`.
