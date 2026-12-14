'use strict';
/* Aquaration desktop client - Electron main process.
 *   - launcher window (local files): pick the server, log in, choose a game
 *   - game window: loads <server>/client?place=N, so the client always matches the server version
 * The login cookie lives in the persistent "persist:aquaration" session and is shared by both windows. */
const { app, BrowserWindow, ipcMain, session, shell, Menu, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const L = require('./lib');

app.setName('Aquaration');
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

const ICON = path.join(__dirname, 'build', 'icon.png');
const COOKIE = 'tsid';
let settings = Object.assign({}, L.DEFAULT_SETTINGS);
let settingsFile = '';
let ses = null, launcher = null, game = null, pendingPlace = null;

/* ---------------------------------------------------------------- settings */
function loadSettings() {
  settingsFile = path.join(app.getPath('userData'), 'settings.json');
  try { settings = L.cleanSettings(JSON.parse(fs.readFileSync(settingsFile, 'utf8'))); } catch (e) { settings = L.cleanSettings(null); }
}
function saveSettings(patch) {
  settings = L.cleanSettings(patch, settings);
  try { fs.mkdirSync(path.dirname(settingsFile), { recursive: true }); fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2)); } catch (e) { /* read-only profile: keep in memory */ }
  return settings;
}
const publicSettings = () => ({ quality: settings.quality, sens: settings.sens, fps: settings.fps, vflip: settings.vflip !== false, fullscreen: settings.fullscreen });
const origin = () => new URL(settings.serverUrl).origin;

/* ---------------------------------------------------------------- talking to the server */
async function api(pathname, opts) {
  opts = opts || {};
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), opts.timeout || 15000);
  try {
    const r = await ses.fetch(origin() + pathname, {
      method: opts.method || 'GET', credentials: 'include', signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: opts.body ? JSON.stringify(opts.body) : undefined
    });
    let data = {}; const text = await r.text(); try { data = JSON.parse(text); } catch (e) { data = { raw: text }; }
    /* belt and braces: if the cookie jar did not take the session cookie, set it ourselves */
    if (opts.expectSession && r.ok) {
      const have = await ses.cookies.get({ url: origin(), name: COOKIE });
      if (!have.length) {
        let sc = []; try { sc = r.headers.getSetCookie ? r.headers.getSetCookie() : [r.headers.get('set-cookie') || '']; } catch (e) { /* header hidden */ }
        const c = L.parseSessionCookie(sc, COOKIE);
        if (c) await ses.cookies.set({ url: origin(), name: COOKIE, value: c.value, path: '/', httpOnly: true, secure: origin().startsWith('https'), sameSite: 'lax', expirationDate: Math.floor(Date.now() / 1000) + (c.maxAge || 1209600) });
      }
    }
    return { status: r.status, ok: r.ok, data };
  } catch (e) {
    return { status: 0, ok: false, data: { error: e && e.name === 'AbortError' ? 'The server did not answer in time.' : 'Could not reach the server. Check the address and your internet connection.' } };
  } finally { clearTimeout(timer); }
}
const absUrl = u => (typeof u === 'string' && u.startsWith('/') ? origin() + u : '');

/* ---------------------------------------------------------------- windows */
function createLauncher() {
  launcher = new BrowserWindow({
    width: 980, height: 660, minWidth: 820, minHeight: 560, backgroundColor: '#1c1e21', title: 'Aquaration', icon: ICON, autoHideMenuBar: true, show: false,
    webPreferences: { preload: path.join(__dirname, 'preload-launcher.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, devTools: !app.isPackaged, spellcheck: false }
  });
  launcher.loadFile(path.join(__dirname, 'launcher', 'index.html'));
  launcher.once('ready-to-show', () => launcher.show());
  launcher.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  launcher.webContents.on('will-navigate', e => e.preventDefault());
  launcher.on('closed', () => { launcher = null; if (!game) app.quit(); });
}
function showLauncher(reason) {
  if (!launcher) return createLauncher();
  if (launcher.isMinimized()) launcher.restore();
  launcher.show(); launcher.focus();
  if (reason) launcher.webContents.send('game:closed', reason);
}

function openGame(place) {
  place = L.placeId(place);
  if (game && !game.isDestroyed()) { game.focus(); return; }
  const base = origin();
  game = new BrowserWindow({
    width: 1280, height: 720, minWidth: 800, minHeight: 500, backgroundColor: '#232527', title: 'Aquaration', icon: ICON, autoHideMenuBar: true, show: false,
    fullscreen: !!settings.fullscreen,
    webPreferences: { preload: path.join(__dirname, 'preload-game.js'), partition: 'persist:aquaration', contextIsolation: true, sandbox: true, nodeIntegration: false,
      devTools: !app.isPackaged, backgroundThrottling: false, spellcheck: false }
  });
  const wc = game.webContents;
  let failed = '';
  wc.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  wc.on('will-navigate', (e, url) => {
    let u; try { u = new URL(url); } catch (x) { return e.preventDefault(); }
    if (u.origin !== base) { e.preventDefault(); if (/^https?:$/.test(u.protocol)) shell.openExternal(url); return; }
    if (u.pathname === '/client' || u.pathname === '/client/') return;      // reload / "Try again"
    e.preventDefault(); closeGame();                                         // the page sent us home ("Leave game") -> back to the launcher
  });
  wc.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11' || (input.alt && input.key === 'Enter')) { e.preventDefault(); toggleFullscreen(); }
    else if (input.key === 'F5' || (input.control && input.key.toLowerCase() === 'r')) { e.preventDefault(); wc.reloadIgnoringCache(); }
  });
  wc.on('did-fail-load', (e, code, desc, url, isMain) => {
    if (!isMain || code === -3) return;       // -3 = aborted (normal while navigating)
    failed = 'Could not load the game from ' + base + ' (' + desc + ').'; closeGame();
  });
  wc.on('render-process-gone', (e, d) => { if (game && !game.isDestroyed()) { failed = 'The game crashed (' + d.reason + ').'; closeGame(); } });
  game.on('enter-full-screen', () => saveSettings({ fullscreen: true }));
  game.on('leave-full-screen', () => saveSettings({ fullscreen: false }));
  game.once('ready-to-show', () => game && game.show());
  game.on('closed', () => { game = null; showLauncher(failed || 'closed'); });
  game.loadURL(base + '/client?place=' + place);
  if (launcher) launcher.hide();
}
function closeGame() { if (game && !game.isDestroyed()) game.close(); }       // the 'closed' handler brings the launcher back
function toggleFullscreen() { if (game && !game.isDestroyed()) game.setFullScreen(!game.isFullScreen()); return game ? game.isFullScreen() : false; }

/* ---------------------------------------------------------------- aquaration://play/<id> links */
async function handleDeepLink(raw) {
  const place = L.parseDeepLink(raw); if (place === null) return;
  pendingPlace = place; showLauncher();
  const me = await api('/api/me');
  if (me.ok && me.data && me.data.user) { pendingPlace = null; openGame(place); }
}
const linkFrom = argv => (argv || []).find(a => /^aquaration:\/\//i.test(a));

/* ---------------------------------------------------------------- IPC */
const fromLauncher = e => launcher && !launcher.isDestroyed() && e.sender === launcher.webContents;
const fromGame = e => game && !game.isDestroyed() && e.sender === game.webContents;
function handle(name, fn) { ipcMain.handle(name, (e, a) => { if (!fromLauncher(e)) throw new Error('forbidden'); return fn(a || {}); }); }

function wireIpc() {
  handle('app:info', () => ({ version: app.getVersion(), serverUrl: settings.serverUrl, lastUser: settings.lastUser, settings: publicSettings(), pending: pendingPlace }));
  handle('server:set', async a => {
    const n = L.normalizeServer(a.url);
    if (!n) return { ok: false, error: 'That does not look like a server address. Example: toxim.win or localhost:3000' };
    const prev = settings.serverUrl; settings.serverUrl = n;
    const r = await api('/healthz', { timeout: 8000 });
    if (!r.ok || String(r.data.raw || '').trim() !== 'ok') { settings.serverUrl = prev; return { ok: false, error: r.status ? 'That address answered, but it is not an Aquaration server.' : r.data.error }; }
    if (prev !== n) await ses.clearStorageData({ storages: ['cookies'] });
    saveSettings({ serverUrl: n }); return { ok: true, url: n };
  });
  handle('auth:me', async () => {
    const r = await api('/api/me');
    if (!r.ok) return { ok: false, error: r.data.error || 'Server error', offline: r.status === 0 };
    return { ok: true, user: r.data.user || null };
  });
  handle('auth:login', async a => {
    const username = String(a.username || '').trim(), password = String(a.password || '');
    if (!username || !password) return { ok: false, error: 'Enter your username and password.' };
    const r = await api('/api/login', { method: 'POST', body: { username, password }, expectSession: true });
    if (r.ok && r.data.user) {
      const check = await api('/api/me');          // make sure the session cookie really stuck before showing the game list
      if (!check.ok || !check.data.user) return { ok: false, error: 'Logged in, but the app could not keep the session cookie. Try again, and check that the server address matches what the website uses (http vs https).' };
      saveSettings({ lastUser: username });
      if (pendingPlace) { const p = pendingPlace; pendingPlace = null; setTimeout(() => openGame(p), 50); }
      return { ok: true, user: r.data.user };
    }
    if (r.status === 403 && r.data.error === 'banned') return { ok: false, banned: true, reason: String(r.data.reason || ''), until: r.data.until || null, error: 'This account is banned.' };
    if (r.status === 403 && r.data.error === 'needDiscord') return { ok: false, needDiscord: true, error: 'This account has not verified its Discord yet. Log in once on the website to verify it, then come back.' };
    return { ok: false, error: r.data.error || 'Login failed (' + r.status + ').' };
  });
  handle('auth:logout', async () => { await api('/api/logout', { method: 'POST' }); await ses.clearStorageData({ storages: ['cookies'] }); return { ok: true }; });
  handle('places:list', async () => {
    const r = await api('/api/places');
    if (!r.ok) return { ok: false, error: r.data.error || 'Could not load the games list.' };
    return { ok: true, places: (r.data.places || []).map(p => ({ id: p.id, name: String(p.name || ''), creator: String(p.creator || ''), playing: +p.playing || 0, image: absUrl(p.imageUrl) })) };
  });
  handle('game:play', a => { openGame(a.place); return { ok: true }; });
  handle('settings:set', a => { saveSettings(a); return { ok: true, settings: publicSettings() }; });
  handle('web:open', a => {
    const p = String(a.path || '/'); if (!/^\/[A-Za-z0-9/_\-.?=&%#]*$/.test(p) || p.startsWith('//')) return { ok: false };
    shell.openExternal(origin() + p); return { ok: true };
  });

  /* game window -> main */
  ipcMain.on('game:init', e => { let ok = false; try { ok = fromGame(e) && new URL(e.sender.getURL()).origin === origin(); } catch (x) { ok = false; }
    e.returnValue = ok ? { settings: publicSettings(), version: app.getVersion() } : null; });
  ipcMain.on('game:settings', (e, patch) => { if (fromGame(e) && patch && typeof patch === 'object') saveSettings({ quality: patch.quality, sens: patch.sens, fps: patch.fps, vflip: patch.vflip }); });
  ipcMain.on('game:leave', e => { if (fromGame(e)) closeGame(); });
  ipcMain.on('game:fullscreen', e => { if (fromGame(e)) toggleFullscreen(); });
}

/* ---------------------------------------------------------------- start */
if (gotLock) {
  app.on('second-instance', (e, argv) => {
    const link = linkFrom(argv);
    if (link) handleDeepLink(link); else if (game && !game.isDestroyed()) game.focus(); else showLauncher();
  });
  app.on('open-url', (e, url) => { e.preventDefault(); handleDeepLink(url); });          // macOS
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    if (process.defaultApp) { if (process.argv.length >= 2) app.setAsDefaultProtocolClient('aquaration', process.execPath, [path.resolve(process.argv[1])]); }
    else app.setAsDefaultProtocolClient('aquaration');
    loadSettings();
    ses = session.fromPartition('persist:aquaration');
    ses.setUserAgent(ses.getUserAgent() + ' AquarationDesktop/' + app.getVersion());
    ses.setPermissionRequestHandler((wc, perm, cb) => cb(perm === 'fullscreen' || perm === 'pointerLock'));
    ses.setPermissionCheckHandler((wc, perm) => perm === 'fullscreen' || perm === 'pointerLock');
    wireIpc();
    createLauncher();
    const link = linkFrom(process.argv); if (link) setTimeout(() => handleDeepLink(link), 400);
  });
  app.on('window-all-closed', () => app.quit());
}
