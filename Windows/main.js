// KarteiKarte for Windows: German flashcards from your Google Sheet, scheduled with FSRS-6.
// Main process: the window, files in %APPDATA%\KarteiKarte, the progress sync folder, networking,
// "Sign in with Google" (loopback redirect + PKCE, Desktop OAuth client) and updates from GitHub (win-v* releases).
'use strict';
const { app, BrowserWindow, Menu, ipcMain, dialog, shell, net, safeStorage, nativeTheme, powerSaveBlocker } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { readXLSX } = require('./src/xlsx.js');
const { readShared, writeShared } = require('./src/shared.js');

const REPO = 'thompsonbobxc/KarteiKarte';   // Windows releases are tagged win-vX.Y.Z (Mac ones mac-vX.Y.Z)
const TITLE = `KarteiKarte for Windows ${app.getVersion()}`;
const UA = `KarteiKarte-Windows/${app.getVersion()} (personal vocabulary app)`;
const SCOPES = 'openid email https://www.googleapis.com/auth/spreadsheets';
const SNAPSHOT = process.env.KK_SNAPSHOT;   // testing aid: open a view, save a picture, quit

if (process.env.KK_DATA) app.setPath('userData', process.env.KK_DATA);   // testing aid: a separate data folder
if (!SNAPSHOT && !app.requestSingleInstanceLock()) app.quit();
app.setAppUserModelId('com.thompsonbobxc.karteikarte');

// Build-time config (gen/config.json, made by build.sh from the git-ignored Personal.json): the Google OAuth client
// and, for your own builds only, the default spreadsheet links.
let config = {};
try { config = JSON.parse(fs.readFileSync(path.join(__dirname, 'gen', 'config.json'), 'utf8')); } catch (e) { config = {}; }
const googleConfigured = () => /\.apps\.googleusercontent\.com$/.test(config.googleClientId || '') && !!config.googleClientSecret;

// ───────────── Files ─────────────

const dataDir = () => { const d = app.getPath('userData'); fs.mkdirSync(d, { recursive: true }); return d; };
const SAFE_NAMES = new Set(['library.json', 'progress.json', 'wiktionary.json']);

function readJSON(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return null; } }
function writeJSON(file, obj) {
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj));
  fs.renameSync(tmp, file);
}

const settingsFile = () => path.join(dataDir(), 'settings.json');
let settings = {};
function loadSettings() { settings = readJSON(settingsFile()) || {}; }
function saveSettings() { try { fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 1)); } catch (e) { console.error(e); } }

ipcMain.on('file:load', (e, name) => { e.returnValue = SAFE_NAMES.has(name) ? readJSON(path.join(dataDir(), name)) : null; });
ipcMain.on('file:save', (e, name, obj) => {
  try { if (SAFE_NAMES.has(name)) writeJSON(path.join(dataDir(), name), obj); e.returnValue = true; }
  catch (err) { console.error('save', name, err); e.returnValue = false; }
});
ipcMain.on('store:get', (e, key) => { e.returnValue = settings[key]; });
ipcMain.on('store:set', (_e, key, value) => { settings[key] = value; saveSettings(); });

// ── Listen: keep the display on while "Show words" is open, and keep playing with the screen off otherwise ──
let blocker = null;
ipcMain.on('power:keepAwake', (_e, kind) => {
  const want = kind === 'display' ? 'prevent-display-sleep' : kind === 'app' ? 'prevent-app-suspension' : null;
  if (blocker && blocker.type === want) return;
  if (blocker) { powerSaveBlocker.stop(blocker.id); blocker = null; }
  if (want) blocker = { type: want, id: powerSaveBlocker.start(want) };
});

// The progress sync folder (e.g. iCloud Drive\KarteiKarte, shared with the Mac and iPhone).
ipcMain.handle('shared:read', () => readShared(settings.syncFolder));
ipcMain.handle('shared:write', (_e, obj, stamp) => (settings.syncFolder ? writeShared(settings.syncFolder, obj, stamp) : 'failed'));
ipcMain.handle('shared:choose', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose the folder to sync progress through', properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  settings.syncFolder = r.filePaths[0]; saveSettings();
  return settings.syncFolder;
});
ipcMain.on('shared:clear', () => { delete settings.syncFolder; saveSettings(); });
ipcMain.on('shared:name', (e) => { e.returnValue = settings.syncFolder || null; });

// ───────────── Networking ─────────────

const allowedHost = (url) => /^https:\/\/(sheets\.googleapis\.com|docs\.google\.com|de\.wiktionary\.org)\//.test(url);

ipcMain.handle('http', async (_e, method, url, opts = {}) => {
  if (!allowedHost(url)) return { status: 0, text: 'blocked' };
  try {
    const r = await net.fetch(url, { method, body: opts.body, headers: Object.assign({ 'User-Agent': UA }, opts.headers || {}), cache: 'no-store' });
    return { status: r.status, text: await r.text(), retryAfter: r.headers.get('retry-after') };
  } catch (e) { return { status: 0, text: String(e.message || e) }; }
});

/** Public sheets without sign-in: Google's xlsx export. */
ipcMain.handle('xlsx:download', async (_e, url) => {
  if (!/^https:\/\/docs\.google\.com\/spreadsheets\/d\/[A-Za-z0-9_-]+\/export\?format=xlsx$/.test(url)) return { status: 0 };
  try {
    const r = await net.fetch(url, { headers: { 'User-Agent': UA }, cache: 'no-store' });
    if (r.status !== 200) return { status: r.status };
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf[0] !== 0x50 || buf[1] !== 0x4b) return { status: 200, sheets: null };   // a sign-in page: the sheet is private
    return { status: 200, sheets: readXLSX(buf) };
  } catch (e) { return { status: 0, error: String(e.message || e) }; }
});

ipcMain.handle('xlsx:import', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Import an .xlsx file', filters: [{ name: 'Excel workbook', extensions: ['xlsx'] }], properties: ['openFile'] });
  if (r.canceled || !r.filePaths[0]) return null;
  try { return { sheets: readXLSX(fs.readFileSync(r.filePaths[0])) }; } catch (e) { return { error: String(e.message || e) }; }
});

// ───────────── Sign in with Google (installed-app flow: system browser, loopback redirect, PKCE) ─────────────

const authFile = () => path.join(dataDir(), 'google.json');
let auth = {};          // { refreshToken (encrypted, base64), email, scope }
let access = { token: null, expiry: 0 };
let pendingSignIn = null;

function loadAuth() { auth = readJSON(authFile()) || {}; }
function saveAuth() { try { writeJSON(authFile(), auth); } catch (e) { console.error(e); } }
const seal = (s) => (safeStorage.isEncryptionAvailable() ? 'enc:' + safeStorage.encryptString(s).toString('base64') : 'raw:' + s);
function unseal(s) {
  if (!s) return null;
  try { return s.startsWith('enc:') ? safeStorage.decryptString(Buffer.from(s.slice(4), 'base64')) : s.slice(4); } catch (e) { return null; }
}
const refreshToken = () => unseal(auth.refreshToken);
const b64url = (b) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function authStatus() {
  const scope = auth.scope || '';
  return { configured: googleConfigured(), signedIn: !!refreshToken(), email: auth.email || null, signingIn: !!pendingSignIn,
    canEdit: scope.split(' ').includes('https://www.googleapis.com/auth/spreadsheets') };
}
const pushAuth = () => win && !win.isDestroyed() && win.webContents.send('auth:state', authStatus());

class AuthError extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const MSG = {
  notConfigured: "Google sign-in isn't set up in this build (googleClientId and googleClientSecret in Windows/Personal.json).",
  cancelled: 'Sign-in cancelled.',
  revoked: 'Google access was removed or expired. Sign in again in Settings.',
};

async function tokenRequest(form) {
  const body = Object.entries(form).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
  let r;
  try {
    r = await net.fetch('https://oauth2.googleapis.com/token', { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA } });
  } catch (e) { throw new AuthError('failed', "Couldn't reach Google. Check your internet connection."); }
  const text = await r.text();
  let j = {};
  try { j = JSON.parse(text); } catch (e) { j = {}; }
  if (r.status !== 200) {
    if (j.error === 'invalid_grant') throw new AuthError('revoked', MSG.revoked);
    throw new AuthError('failed', `Google sign-in error ${r.status}${j.error ? ': ' + j.error : ''}.`);
  }
  return j;
}

function emailFromIDToken(t) {
  try { return JSON.parse(Buffer.from(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')).email || null; }
  catch (e) { return null; }
}

const PAGE = (title, text) => `<!doctype html><meta charset="utf-8"><title>KarteiKarte</title>
<body style="font-family:Segoe UI,system-ui,sans-serif;display:grid;place-items:center;height:90vh;color:#1b1b1b">
<div style="text-align:center"><h2>${title}</h2><p>${text}</p></div>`;

async function signIn() {
  if (!googleConfigured()) throw new AuthError('notConfigured', MSG.notConfigured);
  if (pendingSignIn) pendingSignIn.cancel();
  const verifier = b64url(crypto.randomBytes(48));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const state = b64url(crypto.randomBytes(16));
  const server = http.createServer();
  await new Promise((res, rej) => { server.once('error', rej); server.listen(0, '127.0.0.1', res); });
  const redirect = `http://127.0.0.1:${server.address().port}`;
  const code = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new AuthError('cancelled', MSG.cancelled)), 10 * 60 * 1000);
    function finish(err, value) {
      clearTimeout(timer); server.close(); pendingSignIn = null; pushAuth();
      if (err) reject(err); else resolve(value);
    }
    pendingSignIn = { cancel: () => finish(new AuthError('cancelled', MSG.cancelled)) };
    pushAuth();
    server.on('request', (req, res) => {
      const u = new URL(req.url, redirect);
      if (u.pathname !== '/') { res.writeHead(404); res.end(); return; }
      const q = (k) => u.searchParams.get(k);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      if (q('error')) {
        res.end(PAGE('Not signed in', 'You can close this tab and go back to KarteiKarte.'));
        finish(q('error') === 'access_denied' ? new AuthError('cancelled', MSG.cancelled) : new AuthError('failed', 'Google said: ' + q('error')));
      } else if (q('state') !== state || !q('code')) {
        res.end(PAGE('Something went wrong', "Google's reply didn't match the request. Try again from KarteiKarte."));
        finish(new AuthError('failed', "Google's reply didn't match the request."));
      } else {
        res.end(PAGE('Signed in', 'You can close this tab and go back to KarteiKarte.'));
        finish(null, q('code'));
      }
    });
    const params = { client_id: config.googleClientId, redirect_uri: redirect, response_type: 'code', scope: SCOPES,
      code_challenge: challenge, code_challenge_method: 'S256', state, prompt: 'consent', access_type: 'offline' };
    shell.openExternal('https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams(params).toString());
  });
  if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.focus(); }
  const t = await tokenRequest({ client_id: config.googleClientId, client_secret: config.googleClientSecret, code,
    code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: redirect });
  if (!t.refresh_token) throw new AuthError('failed', "Google didn't return a refresh token.");
  if (t.scope && !t.scope.includes('spreadsheets')) {
    throw new AuthError('failed', "Spreadsheet access wasn't allowed. Sign in again and tick the box for access to your Google Sheets.");
  }
  auth = { refreshToken: seal(t.refresh_token), scope: t.scope || SCOPES, email: (t.id_token && emailFromIDToken(t.id_token)) || null };
  saveAuth();
  access = { token: t.access_token, expiry: Date.now() + (t.expires_in || 3000) * 1000 };
  pushAuth();
}

function signOut() {
  const t = refreshToken();
  if (t) net.fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(t), { method: 'POST' }).catch(() => {});
  auth = {}; saveAuth();
  access = { token: null, expiry: 0 };
  pushAuth();
}

/** A valid access token, refreshed when needed; null when not signed in. */
async function validToken() {
  const refresh = refreshToken();
  if (!googleConfigured() || !refresh) return null;
  if (access.token && access.expiry > Date.now() + 60000) return access.token;
  try {
    const t = await tokenRequest({ client_id: config.googleClientId, client_secret: config.googleClientSecret, refresh_token: refresh, grant_type: 'refresh_token' });
    access = { token: t.access_token, expiry: Date.now() + (t.expires_in || 3000) * 1000 };
    if (t.scope) { auth.scope = t.scope; saveAuth(); }
    return access.token;
  } catch (e) {
    if (e.code === 'revoked') { delete auth.refreshToken; saveAuth(); pushAuth(); }
    throw e;
  }
}

const wrap = (fn) => async (...a) => { try { return { ok: true, value: await fn(...a) }; } catch (e) { return { ok: false, code: e.code || 'failed', error: e.message }; } };
ipcMain.handle('auth:signIn', wrap(signIn));
ipcMain.handle('auth:token', wrap(validToken));
ipcMain.on('auth:signOut', () => signOut());
ipcMain.on('auth:cancel', () => pendingSignIn && pendingSignIn.cancel());
ipcMain.on('auth:status', (e) => { e.returnValue = authStatus(); });

// ───────────── The window ─────────────

let win = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1100, height: 740, minWidth: 760, minHeight: 520, show: false, title: TITLE,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#202020' : '#f3f3f3', autoHideMenuBar: true,
    icon: path.join(__dirname, "resources", "icon.png"),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, spellcheck: false, offscreen: !!SNAPSHOT },
  });
  if (process.platform !== 'darwin') win.setMenu(null);
  win.loadFile(path.join(__dirname, 'src', 'index.html'));
  win.on('page-title-updated', (e) => e.preventDefault());
  win.once('ready-to-show', () => { if (!SNAPSHOT) win.show(); });
  win.on('focus', () => win.webContents.send('app:focus'));
  // Hand the latest reviews to the progress folder before the window goes away.
  win.on('close', (e) => {
    if (left || (SNAPSHOT && process.env.KK_SNAPSHOT_VIEW !== 'leave') || !settings.syncFolder) return;
    e.preventDefault();
    win.hide();
    beforeLeaving().then(() => app.quit());
  });
  win.webContents.setWindowOpenHandler(({ url }) => { openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
}

let left = false, leaving = null;
/** Asks the window to sync progress; carries on after 5 s if the folder doesn't answer. */
function beforeLeaving() {
  if (!leaving) {
    leaving = new Promise((resolve) => {
      if (!win || win.isDestroyed() || !settings.syncFolder) { resolve(); return; }
      ipcMain.once('app:readyToLeave', () => resolve());
      setTimeout(resolve, 5000);
      win.webContents.send('app:leaving');
    }).then(() => { left = true; });
  }
  return leaving;
}

function openExternal(url) { if (/^https:\/\//i.test(url)) shell.openExternal(url); }
ipcMain.on('open:url', (_e, url) => openExternal(url));
ipcMain.on('app:info', (e) => {
  e.returnValue = { version: app.getVersion(), title: TITLE, repo: REPO, platform: process.platform, snapshot: !!SNAPSHOT,
    defaults: { sheetLink: config.defaultSheetId ? `https://docs.google.com/spreadsheets/d/${config.defaultSheetId}/edit` : '',
      lookupSheetLink: config.lookupSheetId ? `https://docs.google.com/spreadsheets/d/${config.lookupSheetId}/edit` : '' } };
});

// ───────────── Updates from GitHub (releases tagged win-vX.Y.Z with KarteiKarte-Windows-Setup-X.Y.Z.exe) ─────────────

const update = { state: 'idle', version: null, asset: null, message: '', lastCheck: 0 };
const publicUpdate = () => ({ state: update.state, version: update.version, message: update.message });
function setUpdate(state, extra = {}) {
  Object.assign(update, { state, message: '' }, extra);
  if (win && !win.isDestroyed()) win.webContents.send('update:state', publicUpdate());
}
function isNewer(a, b) {
  const pa = a.split('.').map((x) => parseInt(x, 10) || 0), pb = b.split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
}
async function checkForUpdate(userInitiated) {
  if (update.state === 'downloading') return;
  update.lastCheck = Date.now();
  if (userInitiated) setUpdate('checking');
  try {
    const r = await net.fetch(`https://api.github.com/repos/${REPO}/releases?per_page=30`, { headers: { 'User-Agent': UA, Accept: 'application/vnd.github+json' } });
    if (!r.ok) throw new Error('GitHub answered with error ' + r.status + '.');
    const versionOf = (x) => x.tag_name.replace(/^win-v/i, '');
    const releases = (await r.json()).filter((x) => !x.draft && !x.prerelease && /^win-v/i.test(x.tag_name));
    releases.sort((a, b) => (isNewer(versionOf(a), versionOf(b)) ? -1 : 1));
    const latest = releases[0];
    const asset = latest && latest.assets.find((a) => /^KarteiKarte-Windows-Setup-.*\.exe$/i.test(a.name));
    if (latest && asset && isNewer(versionOf(latest), app.getVersion())) setUpdate('available', { version: versionOf(latest), asset });
    else setUpdate(userInitiated ? 'upToDate' : 'idle');
  } catch (e) {
    setUpdate(userInitiated ? 'failed' : 'idle', { message: userInitiated ? String(e.message || e) : '' });
  }
}
/** Downloads the installer, checks it against the SHA-256 GitHub publishes, then runs it silently. */
async function installUpdate() {
  if (update.state !== 'available' || !update.asset) return;
  const { asset, version } = update;
  const expected = (asset.digest || '').startsWith('sha256:') ? asset.digest.slice(7).toLowerCase() : null;
  if (!expected) { setUpdate('failed', { message: 'GitHub gave no checksum for the download, so it was not installed.' }); return; }
  setUpdate('downloading', { version, asset });
  try {
    const r = await net.fetch(asset.browser_download_url, { headers: { 'User-Agent': UA } });
    if (!r.ok) throw new Error('Download failed (' + r.status + ').');
    const buf = Buffer.from(await r.arrayBuffer());
    if (crypto.createHash('sha256').update(buf).digest('hex') !== expected) throw new Error('The download did not match its checksum, so it was not installed.');
    if (process.platform !== 'win32') throw new Error('Updates install on Windows only.');
    const file = path.join(os.tmpdir(), `KarteiKarte-Windows-Setup-${version}.exe`);
    fs.writeFileSync(file, buf);
    await beforeLeaving();   // the installer closes the app
    // /S = silent install for the current user; --force-run starts KarteiKarte again afterwards.
    spawn(file, ['/S', '--force-run'], { detached: true, stdio: 'ignore' }).unref();
    setTimeout(() => app.quit(), 300);
  } catch (e) {
    left = false; leaving = null;   // staying open after all
    setUpdate('failed', { message: String(e.message || e), version, asset });
  }
}
ipcMain.on('update:check', () => checkForUpdate(true));
ipcMain.on('update:install', () => installUpdate());
ipcMain.on('update:get', (e) => { e.returnValue = publicUpdate(); });

// ───────────── Start-up ─────────────

app.whenReady().then(() => {
  if (SNAPSHOT && app.dock) app.dock.hide();   // no Dock icon while taking test pictures on the Mac
  loadSettings();
  loadAuth();
  createWindow();
  if (SNAPSHOT) return runSnapshot();
  setTimeout(() => checkForUpdate(false), 5000);
  setInterval(() => { if (Date.now() - update.lastCheck > 6 * 3600 * 1000) checkForUpdate(false); }, 3600 * 1000);
});
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });
app.on('window-all-closed', () => app.quit());

// ───────────── Testing aid ─────────────
// KK_SNAPSHOT=1 KK_SNAPSHOT_OUT=out.png KK_SNAPSHOT_VIEW=deck|study|done|drill|drillAnswer|detail|edit|opposite|oppositeStudy|oppositeEdit|tenses|tensesLong|settings|listen|leave KK_DATA=<folder> electron .
function runSnapshot() {
  const out = process.env.KK_SNAPSHOT_OUT || path.join(os.tmpdir(), 'karteikarte-snapshot.png');
  ipcMain.once('snapshot:ready', async () => {
    if (process.env.KK_SNAPSHOT_VIEW === 'leave') { app.quit(); return; }   // answers a card, then quits the normal way
    await new Promise((r) => setTimeout(r, 400));
    const img = await win.webContents.capturePage();
    fs.writeFileSync(out, img.toPNG());
    console.log('snapshot saved', out, img.getSize());
    app.exit(0);
  });
  setTimeout(() => { console.error('snapshot timed out'); app.exit(1); }, 30000);
  win.webContents.once('did-finish-load', () => win.webContents.send('snapshot:run', process.env.KK_SNAPSHOT_VIEW || 'deck'));
}
