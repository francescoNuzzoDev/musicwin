const { app, BrowserWindow, ipcMain, Menu, Tray, nativeImage, nativeTheme, screen, dialog, Notification, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const i18n = require('./i18n');
const { createMedia } = require('./media');
const { createWallpaperWatcher } = require('./wallpaper');
const { createDesktopKeeper } = require('./desktop-keeper');
const { createUpdater } = require('./updater');
const win32 = require('./win32').load();
const { createFader } = require('./fader');
const { createDock } = require('./dock');
const { createFullscreenWatcher } = require('./fullscreen');

const { t } = i18n;

// ---------- configuration ----------

const SIZES = {
  small: { width: 340, height: 88 },
  medium: { width: 410, height: 168 },
  large: { width: 320, height: 474 },
};
// cover: the album art behind the glass · frosted: the wallpaper · clear: see-through · dark: opaque
const THEMES = ['cover', 'frosted', 'clear', 'dark'];
const COLOR_SCHEMES = ['auto', 'light', 'dark'];
// always · media: while a player is open · playing: hides after a while in pause
const APPEAR = ['always', 'media', 'playing'];
const CLARITY_STEPS = [100, 85, 70, 50, 30];
const HIDE_PAUSED_MS = 30 * 1000;
const HIDE_GONE_MS = 2500; // some players drop their session for a moment between tracks
const DONATE_URL = 'https://paypal.me/Tcheat';
const COMMANDS = ['toggle', 'play', 'pause', 'next', 'prev', 'seek', 'shuffle', 'repeat'];

const configPath = () => path.join(app.getPath('userData'), 'config.json');
let config = {};

function loadConfig() {
  // The app was called MusicaWin (settings in %APPDATA%\musicawin): bring them along once
  const old = path.join(app.getPath('appData'), 'musicawin', 'config.json');
  if (!SHOT && !fs.existsSync(configPath()) && fs.existsSync(old)) {
    try {
      fs.mkdirSync(path.dirname(configPath()), { recursive: true });
      fs.copyFileSync(old, configPath());
    } catch (err) {
      console.error('old settings', err);
    }
  }
  try {
    return JSON.parse(fs.readFileSync(configPath(), 'utf8'));
  } catch {
    return {};
  }
}
function saveConfig() {
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(config, null, 2));
}

const currentSize = () => (SIZES[config.size] ? config.size : 'medium');
const currentTheme = () => (THEMES.includes(config.theme) ? config.theme : 'cover');
const colorScheme = () => (COLOR_SCHEMES.includes(config.colorScheme) ? config.colorScheme : 'auto');
const appearMode = () => (APPEAR.includes(config.appear) ? config.appear : 'playing');
const clarity = () => (Number.isFinite(config.glassClarity) ? config.glassClarity : 85);
const includeBrowsers = () => config.includeBrowsers !== false;
const colorsInfo = () => ({ scheme: colorScheme(), systemDark: nativeTheme.shouldUseDarkColors });

// ---------- media sessions ----------

const APP_NAMES = [
  [/spotify/i, 'Spotify'],
  [/zunemusic|zunevideo|mediaplayer|wmplayer/i, () => t('mediaPlayer')],
  [/applemusic|AppleInc\./i, 'Apple Music'],
  [/itunes/i, 'iTunes'],
  [/tidal/i, 'TIDAL'],
  [/deezer/i, 'Deezer'],
  [/amazon.*music/i, 'Amazon Music'],
  [/youtube.*music|ytmdesktop/i, 'YouTube Music'],
  [/soundcloud/i, 'SoundCloud'],
  [/vlc/i, 'VLC'],
  [/foobar/i, 'foobar2000'],
  [/musicbee/i, 'MusicBee'],
  [/aimp/i, 'AIMP'],
  [/winamp/i, 'Winamp'],
  [/dopamine/i, 'Dopamine'],
  [/msedge|MicrosoftEdge/i, 'Edge'],
  [/chrome/i, 'Chrome'],
  [/firefox/i, 'Firefox'],
  [/opera/i, 'Opera'],
  [/brave/i, 'Brave'],
  [/vivaldi/i, 'Vivaldi'],
];
const BROWSERS = /msedge|MicrosoftEdge|chrome|firefox|opera|brave|vivaldi|TheBrowserCompany|thorium|librewolf|zen|waterfox|floorp/i;

function appName(s) {
  const known = APP_NAMES.find(([re]) => re.test(s.aumid));
  if (known) return typeof known[1] === 'function' ? known[1]() : known[1];
  if (s.app) return s.app;
  return path.basename(s.aumid.split('!').pop() || s.aumid).replace(/\.exe$/i, '');
}

let media;
let helperOk = true;
let mediaState = { current: null, sessions: [] };
const artCache = new Map(); // key -> data: URL
let shown = null; // the session on screen
let lastShownId = null;

function visibleSessions() {
  return mediaState.sessions.filter((s) => s.status !== 'closed' && (includeBrowsers() || !BROWSERS.test(s.aumid)));
}

// Which player to show: the one chosen in the menu, else what is playing (preferring the
// one Windows considers current), else the last one shown, so it doesn't jump around.
function pickSession() {
  const list = visibleSessions();
  if (!list.length) return null;
  const pinned = list.find((s) => s.id === config.pinned);
  if (pinned) return pinned;
  const current = list.find((s) => s.id === mediaState.current);
  if (current?.status === 'playing') return current;
  return list.find((s) => s.status === 'playing') || list.find((s) => s.id === lastShownId) || current || list[0];
}

// The cover (often 100 KB+) goes to each page once per track, not with every update
const sentArt = new Map(); // webContents id -> the cover that page has
function publicState(wc) {
  let artUrl = null;
  const art = shown?.art || null;
  if (art !== (sentArt.get(wc.id) ?? null)) {
    // Also a cover gone (null) counts as sent: if the same one comes back, it is sent again
    if (!art) sentArt.set(wc.id, null);
    else if (artCache.has(art)) {
      artUrl = artCache.get(art);
      sentArt.set(wc.id, art);
    }
  }
  return {
    helperOk,
    pinned: config.pinned || null,
    session: shown ? { ...shown, app: appName(shown), artUrl } : null,
    sessions: visibleSessions().map((s) => ({ id: s.id, app: appName(s), title: s.title, artist: s.artist, status: s.status })),
  };
}

// The pages that show the music: the widget, and the dock once it exists
function pages() {
  return [win, dock?.window()].filter((w) => w && !w.isDestroyed()).map((w) => w.webContents);
}

function update() {
  shown = pickSession();
  if (shown) lastShownId = shown.id;
  for (const wc of pages()) wc.send('state', publicState(wc));
  updateTray();
  evaluateVisibility();
}

function onMediaState(state) {
  mediaState = state;
  // A source chosen by hand stays chosen only while it exists
  if (config.pinned && !state.sessions.some((s) => s.id === config.pinned)) {
    config.pinned = null;
    saveConfig();
  }
  update();
}

function onMediaArt({ key, mime, data }) {
  artCache.set(key, `data:${mime};base64,${data}`);
  while (artCache.size > 40) artCache.delete(artCache.keys().next().value);
  if (shown?.art === key) update();
}

function helperPath() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'MusicWin.Media.exe')
    : path.join(__dirname, '..', 'media-helper', 'bin', 'publish', 'MusicWin.Media.exe');
}

// ---------- showing and hiding by itself ----------

let wasPlaying = false;
let hadSession = false;
let idleSince = 0; // not playing since (0: from before the app started)
let goneSince = 0; // no player since
let forced = false; // shown from the tray although the rules would hide it
let userHidden = false; // hidden from the tray although something plays
let recheckTimer;

function rulesSayVisible(now) {
  const mode = appearMode();
  if (!helperOk || mode === 'always') return { visible: true };
  if (!shown) {
    const left = HIDE_GONE_MS - (now - goneSince);
    return left > 0 ? { visible: true, recheck: left } : { visible: false };
  }
  if (mode === 'media' || shown.status === 'playing') return { visible: true };
  const left = HIDE_PAUSED_MS - (now - idleSince);
  return left > 0 ? { visible: true, recheck: left } : { visible: false };
}

// The dock replaces the widget only with something to show in it
const dockAllowed = () => !!dock && config.dockFullscreen !== false && helperOk && !!shown;
const widgetDisplay = () => screen.getDisplayMatching(win.getBounds());
// With the setting off, MusicWin behaves as before: a fullscreen app (game and slideshow
// included) simply covers the widget
const effectiveScreenMode = () => (config.dockFullscreen !== false ? screenMode : 'normal');

function evaluateVisibility() {
  if (!win || win.isDestroyed()) return;
  const now = Date.now();
  const playing = shown?.status === 'playing';
  if (playing && !wasPlaying) {
    // Music started again: the widget comes back, whatever was done by hand before
    forced = false;
    userHidden = false;
  }
  // The countdowns start when the music stops / the player goes away
  if (!playing && wasPlaying) idleSince = now;
  if (!shown && hadSession) goneSince = now;
  wasPlaying = playing;
  hadSession = !!shown;

  const rules = rulesSayVisible(now);
  clearTimeout(recheckTimer);
  if (rules.recheck) recheckTimer = setTimeout(evaluateVisibility, rules.recheck + 50);
  const want = !userHidden && (forced || rules.visible);
  if (want && !wanted && fullscreen) {
    // Fresh: a fullscreen state left from before a pause must not flash the dock
    screenMode = fullscreen.check({ notify: false }).mode;
  }
  wanted = want;
  const mode = effectiveScreenMode();
  const docked = mode === 'dock' && dockAllowed();
  if (process.env.MUSICWIN_DEBUG) {
    const what = !want ? 'hide' : mode === 'hidden' ? 'hide (game / presentation)' : docked ? 'dock' : 'show';
    console.log(new Date().toISOString().slice(11, 19), what, shown?.status || 'no player');
  }
  if (!want || mode === 'hidden') {
    hideWidget();
    dock?.hide();
  } else if (docked) {
    hideWidget();
    dock.show(widgetDisplay());
  } else {
    dock?.hide();
    showWidget();
  }
}

const widgetFader = createFader(() => win, { onShow: () => sendGeometry() });
function showWidget() {
  widgetFader.show();
}
function hideWidget() {
  widgetFader.hide();
}
// For the tray: is MusicWin on screen at all (the widget, or the dock over a fullscreen app)?
const anyShown = () => widgetFader.shown() || !!dock?.shown();

// ---------- window ----------

let win;
let tray;
let dock = null; // the round dock over fullscreen apps (dock.js), when Win32 is available
let fullscreen = null; // the fullscreen watcher (fullscreen.js)
let screenMode = 'normal'; // what covers the widget's display: 'normal' | 'dock' | 'hidden'
let wanted = false; // the visibility rules want MusicWin on screen

function sendGeometry() {
  if (!win || win.isDestroyed()) return;
  const bounds = win.getBounds();
  const displays = screen.getAllDisplays().map((d) => d.bounds);
  const display = screen.getDisplayMatching(bounds);
  win.webContents.send('geometry', { window: bounds, display: display.bounds, scaleFactor: display.scaleFactor, displays });
}

function defaultPosition() {
  const { workArea } = screen.getPrimaryDisplay();
  const { width, height } = SIZES[currentSize()];
  return { x: workArea.x + workArea.width - width - 24, y: workArea.y + workArea.height - height - 24 };
}

// Keeps the whole widget inside the work area of the display it is on
function fitOnScreen(b) {
  const { workArea: w } = screen.getDisplayMatching(b);
  return {
    ...b,
    x: Math.round(Math.min(Math.max(b.x, w.x), w.x + w.width - b.width)),
    y: Math.round(Math.min(Math.max(b.y, w.y), w.y + w.height - b.height)),
  };
}

// Only the app that got the last input (the widget, just clicked) may bring a window to the
// front: it lends that right to the helper, which brings the player forward
function lendForeground(pid) {
  try {
    win32?.AllowSetForegroundWindow(pid);
  } catch (err) {
    console.error('foreground', err); // the helper falls back on its own
  }
}

function openSource() {
  if (!shown || !media) return;
  const pid = media.pid();
  if (pid) lendForeground(pid);
  media.send({ cmd: 'focus', id: shown.id });
}

function setBounds(b) {
  // Size changes are refused while the window is not resizable
  win.setResizable(true);
  win.setBounds(b);
  win.setResizable(false);
}

function createWindow() {
  const { width, height } = SIZES[currentSize()];
  const pos = config.position || defaultPosition();
  const bounds = fitOnScreen({ x: pos.x, y: pos.y, width, height });
  // See-through window: the page draws the large, iOS-like rounded corners itself
  // (Windows rounds windows by a fixed 8 px, and only that)
  win = new BrowserWindow({
    ...bounds,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    roundedCorners: false,
    hasShadow: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: !!config.alwaysOnTop,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win32?.removeBorder(win);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.once('did-finish-load', evaluateVisibility);

  let saveTimer;
  win.on('move', sendGeometry);
  win.on('resize', sendGeometry);
  win.on('moved', () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      const [x, y] = win.getPosition();
      config.position = { x, y };
      saveConfig();
    }, 300);
  });
  // Right click on the draggable area opens our menu, not the window's system menu
  win.on('system-context-menu', (e) => {
    e.preventDefault();
    showContextMenu();
  });
}

function setSize(size) {
  if (!SIZES[size]) return;
  config.size = size;
  saveConfig();
  const [x, y] = win.getPosition();
  setBounds(fitOnScreen({ x, y, ...SIZES[size] }));
  win.webContents.send('size', size);
}

function setTheme(theme) {
  if (!THEMES.includes(theme)) return;
  config.theme = theme;
  saveConfig();
  win.webContents.send('theme', theme);
}

function sendStrings() {
  for (const wc of pages()) wc.send('strings', i18n.strings());
}

// ---------- menus and tray ----------

const loginItem = () => {
  if (!app.isPackaged) return { path: process.execPath, args: [app.getAppPath()] };
  if (process.env.PORTABLE_EXECUTABLE_FILE) return { path: process.env.PORTABLE_EXECUTABLE_FILE };
  return {};
};

const radio = (label, checked, click) => ({ label, type: 'radio', checked, click });

function sourceItems() {
  const list = visibleSessions();
  return [
    radio(t('sourceAuto'), !config.pinned, () => pinSource(null)),
    ...(list.length ? [{ type: 'separator' }] : []),
    ...list.map((s) => {
      const what = [s.title, s.artist].filter(Boolean).join(' – ');
      const label = `${appName(s)}${what ? `  ·  ${what.length > 48 ? `${what.slice(0, 47)}…` : what}` : ''}`;
      return radio(label, config.pinned === s.id, () => pinSource(s.id));
    }),
  ];
}

function pinSource(id) {
  config.pinned = id;
  saveConfig();
  update();
}

function menuTemplate(fromTray) {
  const theme = currentTheme();
  const ready = updater?.readyVersion();
  return [
    ...(ready ? [{ label: t('updateRestart').replace('{v}', ready), click: () => updater.install() }, { type: 'separator' }] : []),
    ...(fromTray
      ? [
        anyShown()
          ? { label: t('hide'), click: hideFromTray }
          // Nothing can show over an exclusive game or a slideshow: say so instead of doing nothing
          : { label: t('show'), click: showFromTray, enabled: effectiveScreenMode() !== 'hidden' },
        { type: 'separator' },
      ]
      : []),
    { label: t('source'), submenu: sourceItems() },
    { type: 'separator' },
    {
      label: t('size'),
      submenu: [
        radio(t('sizeSmall'), currentSize() === 'small', () => setSize('small')),
        radio(t('sizeMedium'), currentSize() === 'medium', () => setSize('medium')),
        radio(t('sizeLarge'), currentSize() === 'large', () => setSize('large')),
      ],
    },
    {
      label: t('theme'),
      submenu: [
        radio(t('themeCover'), theme === 'cover', () => setTheme('cover')),
        radio(t('themeFrosted'), theme === 'frosted', () => setTheme('frosted')),
        radio(t('themeClear'), theme === 'clear', () => setTheme('clear')),
        radio(t('themeDark'), theme === 'dark', () => setTheme('dark')),
      ],
    },
    {
      label: t('colors'),
      submenu: COLOR_SCHEMES.map((s) =>
        radio(t(`colors${s[0].toUpperCase()}${s.slice(1)}`), colorScheme() === s, () => {
          config.colorScheme = s;
          saveConfig();
          win.webContents.send('colors', colorsInfo());
        })),
    },
    {
      label: t('clarity'),
      enabled: theme !== 'dark',
      submenu: CLARITY_STEPS.map((v) =>
        radio(`${v}%`, clarity() === v, () => {
          config.glassClarity = v;
          saveConfig();
          win.webContents.send('clarity', v);
        })),
    },
    { type: 'separator' },
    {
      label: t('appear'),
      submenu: [
        radio(t('appearPlaying'), appearMode() === 'playing', () => setAppear('playing')),
        radio(t('appearMedia'), appearMode() === 'media', () => setAppear('media')),
        radio(t('appearAlways'), appearMode() === 'always', () => setAppear('always')),
      ],
    },
    {
      label: t('dockFullscreen'),
      type: 'checkbox',
      checked: config.dockFullscreen !== false,
      enabled: !!win32,
      click: (item) => {
        config.dockFullscreen = item.checked;
        saveConfig();
        evaluateVisibility();
      },
    },
    {
      label: t('includeBrowsers'),
      type: 'checkbox',
      checked: includeBrowsers(),
      click: (item) => {
        config.includeBrowsers = item.checked;
        saveConfig();
        update();
      },
    },
    {
      label: t('onTop'),
      type: 'checkbox',
      checked: !!config.alwaysOnTop,
      click: (item) => {
        config.alwaysOnTop = item.checked;
        win.setAlwaysOnTop(item.checked);
        saveConfig();
      },
    },
    {
      label: t('startup'),
      type: 'checkbox',
      checked: app.getLoginItemSettings(loginItem()).openAtLogin,
      click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked, ...loginItem() }),
    },
    {
      label: t('language'),
      submenu: [
        radio('Italiano', i18n.getLang() === 'it', () => setLang('it')),
        radio('English', i18n.getLang() === 'en', () => setLang('en')),
      ],
    },
    { label: t('resetPos'), click: () => setBounds(fitOnScreen({ ...defaultPosition(), ...SIZES[currentSize()] })) },
    { type: 'separator' },
    ...(updater?.enabled && !ready ? [{ label: t('checkUpdates'), click: () => updater.check(true) }] : []),
    { label: t('setupAgain'), click: openWelcome },
    { label: t('support'), click: () => shell.openExternal(DONATE_URL) },
    { label: t('about'), click: showAbout },
    { label: t('quit'), click: () => app.quit() },
  ];
}

function setAppear(mode) {
  config.appear = mode;
  saveConfig();
  forced = false;
  evaluateVisibility();
}

function setLang(lang) {
  config.lang = lang;
  i18n.setLang(lang);
  saveConfig();
  sendStrings();
  update();
}

// ---------- welcome window: the first choices ----------

let welcomeWin = null;
let firstRun = false;

function openWelcome() {
  if (welcomeWin && !welcomeWin.isDestroyed()) {
    welcomeWin.show();
    welcomeWin.focus();
    return;
  }
  const { workArea } = screen.getPrimaryDisplay();
  welcomeWin = new BrowserWindow({
    width: 560,
    height: Math.min(800, workArea.height - 40),
    useContentSize: true,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    title: 'MusicWin',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    backgroundColor: '#120c22',
    show: false,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#120c22', symbolColor: '#f3effa', height: 40 },
    webPreferences: {
      preload: path.join(__dirname, 'welcome-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  welcomeWin.removeMenu();
  welcomeWin.loadFile(path.join(__dirname, 'renderer', 'welcome.html'));
  welcomeWin.once('ready-to-show', () => welcomeWin.show());
  welcomeWin.on('closed', () => {
    welcomeWin = null;
    // Closed without choosing: the defaults stay, and it does not come back by itself
    if (!config.setupDone) {
      config.setupDone = true;
      saveConfig();
    }
  });
}

function welcomeChoices() {
  return {
    lang: i18n.getLang(),
    size: currentSize(),
    theme: currentTheme(),
    appear: appearMode(),
    // On the first start the suggestion is yes; later it shows how things are
    startup: firstRun && !config.setupDone ? true : app.getLoginItemSettings(loginItem()).openAtLogin,
    includeBrowsers: includeBrowsers(),
  };
}

function applyWelcome(c) {
  if (i18n.LANGS.includes(c.lang) && c.lang !== i18n.getLang()) setLang(c.lang);
  if (SIZES[c.size] && c.size !== currentSize()) setSize(c.size);
  if (APPEAR.includes(c.appear)) config.appear = c.appear;
  config.includeBrowsers = !!c.includeBrowsers;
  config.setupDone = true;
  saveConfig();
  app.setLoginItemSettings({ openAtLogin: !!c.startup, ...loginItem() });
  if (THEMES.includes(c.theme) && c.theme !== currentTheme()) setTheme(c.theme);
  // Show the widget once, so the choices can be seen right away
  update();
  showFromTray();
}

function showFromTray() {
  userHidden = false;
  forced = true;
  evaluateVisibility();
}
function hideFromTray() {
  forced = false;
  userHidden = true;
  evaluateVisibility();
}

function showContextMenu(w = win) {
  Menu.buildFromTemplate(menuTemplate(false)).popup({ window: w });
}

function updateTray() {
  if (!tray) return;
  const s = shown;
  const line = s && s.title ? `\n${[s.title, s.artist].filter(Boolean).join(' – ')}` : '';
  tray.setToolTip(`MusicWin${line}`.slice(0, 127));
}

let updater;

function onUpdateReady(version) {
  if (!Notification.isSupported()) return;
  const n = new Notification({
    title: t('updateReadyTitle'),
    body: t('updateReadyBody').replace('{v}', version),
    icon: path.join(__dirname, 'assets', 'icon.png'),
  });
  n.on('click', () => updater.install());
  n.show();
}

function createTray() {
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray.png')));
  tray.setToolTip('MusicWin');
  tray.on('click', () => (anyShown() ? hideFromTray() : showFromTray()));
  tray.on('right-click', () => tray.popUpContextMenu(Menu.buildFromTemplate(menuTemplate(true))));
}

async function showAbout() {
  await dialog.showMessageBox(win, {
    type: 'info',
    title: 'MusicWin',
    message: `MusicWin ${app.getVersion()}`,
    detail: 'Francesco Nuzzo',
    buttons: ['OK'],
    noLink: true,
  });
}

// ---------- start ----------

// Development: MUSICWIN_SHOT=<file.png> [MUSICWIN_SIZE, MUSICWIN_THEME, MUSICWIN_COLORS] saves a
// picture of the widget after a few seconds and quits (own settings folder, nothing else touched)
const SHOT = !app.isPackaged && process.env.MUSICWIN_SHOT;
if (SHOT) app.setPath('userData', path.join(app.getPath('temp'), 'musicwin-shot'));
// Development: MUSICWIN_DOCK=1 shows the dock instead of the widget, as over a fullscreen app
// (=open keeps its pill open): with MUSICWIN_DEMO and MUSICWIN_SHOT, pictures of the dock
const DOCK_DEV = !app.isPackaged ? process.env.MUSICWIN_DOCK || '' : '';
function devShot() {
  config = {
    size: process.env.MUSICWIN_SIZE || 'medium',
    theme: process.env.MUSICWIN_THEME || 'cover',
    colorScheme: process.env.MUSICWIN_COLORS || 'dark',
    appear: 'always',
    ...(process.env.MUSICWIN_LANG ? { lang: process.env.MUSICWIN_LANG } : {}),
  };
  setTimeout(async () => {
    const target = process.env.MUSICWIN_WELCOME && welcomeWin ? welcomeWin : DOCK_DEV && dock?.window() ? dock.window() : win;
    const img = await target.webContents.capturePage();
    fs.writeFileSync(SHOT, img.toPNG());
    app.quit();
  }, Number(process.env.MUSICWIN_WAIT) || 4500);
}

// MUSICWIN_DEMO=1 (with MUSICWIN_SHOT): an invented track and cover instead of the real players,
// for the pictures of the website
function startDemo() {
  const cover = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600">
    <defs>
      <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2b1055"/><stop offset=".55" stop-color="#d4418e"/><stop offset="1" stop-color="#ff9a5a"/></linearGradient>
      <linearGradient id="sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a1c71"/><stop offset="1" stop-color="#120a2a"/></linearGradient>
    </defs>
    <rect width="600" height="600" fill="url(#sky)"/>
    <circle cx="300" cy="350" r="120" fill="#ffd08a" opacity=".95"/>
    <rect y="380" width="600" height="220" fill="url(#sea)"/>
    <g fill="#ffd08a" opacity=".55"><rect x="200" y="400" width="200" height="6" rx="3"/><rect x="230" y="425" width="140" height="5" rx="2.5"/><rect x="260" y="448" width="80" height="4" rx="2"/></g>
  </svg>`;
  onMediaArt({ key: 'demo', mime: 'image/svg+xml', data: Buffer.from(cover).toString('base64') });
  onMediaState({
    current: 'demo',
    sessions: [{
      id: 'demo', aumid: 'Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic', app: '',
      title: 'Luci sul lungomare', artist: 'Aurora Vale', album: 'Estate notturna', albumArtist: 'Aurora Vale',
      track: 3, type: 'music', art: 'demo', status: 'playing',
      canPlay: true, canPause: true, canToggle: true, canNext: true, canPrev: true, canSeek: true,
      canShuffle: true, canRepeat: true, shuffle: false, repeat: 'none',
      duration: 214, position: 83, updated: Date.now(),
    }],
  });
}

if (!SHOT && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showFromTray);

  app.whenReady().then(() => {
    config = loadConfig();
    firstRun = !SHOT && !fs.existsSync(configPath());
    if (SHOT) devShot();
    i18n.setLang(config.lang || i18n.detect(app.getLocale()));
    app.setAppUserModelId('local.musicwin');

    ipcMain.on('get-strings', (e) => {
      e.returnValue = i18n.strings();
    });
    ipcMain.handle('get-state', (e) => {
      sentArt.delete(e.sender.id); // a fresh page has no cover yet
      return publicState(e.sender);
    });
    ipcMain.handle('get-size', () => currentSize());
    ipcMain.handle('get-theme', () => currentTheme());
    ipcMain.handle('get-colors', () => colorsInfo());
    ipcMain.handle('get-clarity', () => clarity());
    ipcMain.on('get-geometry', sendGeometry);
    ipcMain.on('context-menu', (e) => showContextMenu(BrowserWindow.fromWebContents(e.sender) || win));
    ipcMain.handle('welcome-init', () => ({ strings: i18n.strings(), choices: welcomeChoices() }));
    ipcMain.handle('welcome-strings', (_e, lang) => i18n.strings(i18n.LANGS.includes(lang) ? lang : i18n.getLang()));
    ipcMain.handle('welcome-finish', (_e, c) => applyWelcome(c || {}));
    ipcMain.on('welcome-close', () => welcomeWin?.close());
    // Moving the widget: the window keeps its offset from the cursor while the button is down
    let drag = null;
    ipcMain.on('drag', (_e, phase) => {
      if (!win || win.isDestroyed()) return;
      const cursor = screen.getCursorScreenPoint();
      if (phase === 'start') {
        const [x, y] = win.getPosition();
        drag = { dx: cursor.x - x, dy: cursor.y - y };
      } else if (drag && phase === 'move') {
        // With the size given every time: on a scaled display setPosition alone lets Windows
        // round the size up, and the widget grows a pixel at each move while the button is held
        const { width, height } = SIZES[currentSize()];
        win.setBounds({ x: cursor.x - drag.dx, y: cursor.y - drag.dy, width, height });
      } else if (drag && phase === 'end') {
        drag = null;
        const [x, y] = win.getPosition();
        config.position = { x, y };
        saveConfig();
      }
    });
    ipcMain.on('open-source', openSource);
    ipcMain.on('source-menu', (e) => Menu.buildFromTemplate(sourceItems()).popup({ window: BrowserWindow.fromWebContents(e.sender) || win }));
    ipcMain.on('command', (_e, cmd, extra) => {
      if (!shown || !COMMANDS.includes(cmd)) return;
      const msg = { cmd, id: shown.id };
      if (cmd === 'seek') msg.position = Math.max(0, Number(extra?.position) || 0);
      if (cmd === 'shuffle') msg.on = !!extra?.on;
      if (cmd === 'repeat') msg.mode = ['none', 'track', 'list'].includes(extra?.mode) ? extra.mode : 'none';
      media.send(msg);
    });
    ipcMain.on('dock-interactive', (_e, on) => dock?.interactive(!!on));
    ipcMain.on('dock-drag', (_e, phase) => dock?.drag(phase));
    nativeTheme.on('updated', () => win?.webContents.send('colors', colorsInfo()));

    const wallpaper = createWallpaperWatcher(app.getPath('appData'), () => win?.webContents.send('wallpaper-changed'));
    ipcMain.handle('get-wallpaper', () => {
      try {
        return wallpaper.read();
      } catch (err) {
        console.error('wallpaper', err);
        return null;
      }
    });
    screen.on('display-metrics-changed', () => {
      sendGeometry();
      if (dock?.shown()) dock.setDisplay(widgetDisplay());
    });

    if (!SHOT) updater = createUpdater({ t, onReady: onUpdateReady });
    createTray();
    createWindow();
    if (win32) {
      dock = createDock({
        win32,
        openAtStart: DOCK_DEV === 'open',
        getDockY: () => (Number.isFinite(config.dockY) ? config.dockY : 0.5),
        setDockY: (y) => {
          config.dockY = Math.min(Math.max(y, 0), 1);
          saveConfig();
        },
      });
      if (DOCK_DEV) screenMode = 'dock';
      else {
        fullscreen = createFullscreenWatcher({
          win32,
          ownPid: process.pid,
          getWidgetWindow: () => win,
          // Also when only the display changes: evaluateVisibility moves the dock there
          onChange: (m) => {
            screenMode = m.mode;
            evaluateVisibility();
          },
        });
      }
    }
    createDesktopKeeper({
      win32,
      getWindow: () => win,
      isAlwaysOnTop: () => !!config.alwaysOnTop,
      shouldCheck: () => wanted,
      // Every 500 ms while MusicWin should be on screen
      onTick: (n) => {
        if (n % 2) return;
        fullscreen?.check();
        dock?.keepOnTop();
      },
    });
    if ((firstRun && !config.setupDone) || process.env.MUSICWIN_WELCOME) openWelcome();

    if (SHOT && process.env.MUSICWIN_DEMO) {
      win.webContents.once('did-finish-load', () => setTimeout(startDemo, 800));
      return;
    }
    helperOk = fs.existsSync(helperPath());
    media = createMedia({ exePath: helperPath(), onState: onMediaState, onArt: onMediaArt });
  });

  app.on('before-quit', () => media?.stop());
  app.on('window-all-closed', () => app.quit());
}
