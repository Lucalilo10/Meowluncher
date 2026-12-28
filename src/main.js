// Meowluncher - one window that lists your own apps and opens them.
const { app, BrowserWindow, ipcMain, dialog, shell, nativeImage, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');

// Test hooks (used by the smoke test, harmless otherwise):
//   MEOWLUNCHER_SMOKE_LAUNCH=<app id>  launch that app once the window is ready
//   MEOWLUNCHER_SMOKE_CAPTURE=<png>    save a screenshot of the window, then quit
//   MEOWLUNCHER_SMOKE_PICK=<exe>       (tests) run the normal add flow on that file: accept -> add, reject -> skip
//   MEOWLUNCHER_SMOKE_VIEW=install     show the Install meows view before the screenshot
//   MEOWLUNCHER_SMOKE_INSTALL=<id>|<parent folder>   (tests) run the install flow into that folder
const SMOKE_LAUNCH = process.env.MEOWLUNCHER_SMOKE_LAUNCH || '';
const SMOKE_CAPTURE = process.env.MEOWLUNCHER_SMOKE_CAPTURE || '';
const SMOKE_PICK = process.env.MEOWLUNCHER_SMOKE_PICK || '';
const SMOKE_VIEW = process.env.MEOWLUNCHER_SMOKE_VIEW || '';
const SMOKE_INSTALL = process.env.MEOWLUNCHER_SMOKE_INSTALL || '';

const ASSETS = path.join(__dirname, 'assets');
// src/main.js -> the project root (apps.json sits next to package.json, both in dev and in the packaged app)
const CONFIG_DIR = __dirname.includes('app.asar') ? app.getPath('userData') : path.join(__dirname, '..');
const CONFIG_PATH = path.join(CONFIG_DIR, 'apps.json');
// quick-apps.tsv sits next to apps.json: a tiny tab-separated copy of the list for the
// Win+K quick picker (tools\MeowluncherWinK.ahk), so the picker can draw the apps
// natively without starting Electron. Rewritten on every load/save of apps.json.
const QUICK_LIST_PATH = path.join(CONFIG_DIR, 'quick-apps.tsv');
const QUICK_LIST_HEADER = '#meowluncher-quick 1'; // name, path, cwd, icon, accent (tab-separated)
const ACCENTS = ['#7c8cff', '#ff5d6c', '#3ddc97', '#ffb84d', '#c084fc', '#38bdf8', '#f472b6', '#facc15'];
const ICON_EXT = /\.(ico|png|jpe?g|webp)$/i;

// A manifest is the "pass" file every app has to ship (see README: "Manifests").
const MANIFEST_NAME = 'meowluncher.json';
const MANIFEST_WALK_UP = 4; // how many parent folders to search (built apps live in dist\...\app.exe, the manifest sits at the project root)

let win = null;
let apps = [];
const iconCache = new Map(); // file path -> data URL
const status = {}; // app id -> true when running
let watcher = null;

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
});

// ---------------------------------------------------------------- config

function normalizeApp(raw, i) {
  const p = typeof raw.path === 'string' ? raw.path : '';
  const watch = raw.watch && Array.isArray(raw.watch.names) && raw.watch.names.length ? {
    names: raw.watch.names.map((n) => String(n).toLowerCase().replace(/\.exe$/, '')).filter(Boolean),
    dirs: Array.isArray(raw.watch.dirs) ? raw.watch.dirs.map((d) => String(d).toLowerCase()) : [],
  } : null;
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : 'app-' + Date.now().toString(36) + '-' + i,
    name: String(raw.name || path.basename(p) || 'App').trim(),
    tagline: String(raw.tagline || ''),
    path: p,
    cwd: typeof raw.cwd === 'string' ? raw.cwd : '',
    icon: typeof raw.icon === 'string' ? raw.icon : '',
    accent: /^#[0-9a-f]{6}$/i.test(raw.accent || '') ? raw.accent : ACCENTS[i % ACCENTS.length],
    watch,
    manifest: typeof raw.manifest === 'string' ? raw.manifest : '',
  };
}

function loadConfig() {
  try {
    const data = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    apps = Array.isArray(data.apps) ? data.apps.map(normalizeApp) : [];
  } catch (e) {
    if (e.code !== 'ENOENT') console.error('Meowluncher: could not read apps.json:', e.message);
    apps = [];
  }
  // Apps that have a manifest refresh their details from it, so editing meowluncher.json
  // (name, tagline, icon, accent, exe...) is enough - no need to touch apps.json as well.
  apps.forEach((a, i) => {
    if (!a.manifest) return;
    const info = readManifest(a.manifest);
    if (info.ok) Object.assign(a, manifestApp(info, i));
  });
  writeQuickList();
}

// One value for a quick-apps.tsv column: tabs/newlines would break the row, so flatten them.
function quickField(v) {
  return String(v == null ? '' : v).replace(/[\t\r\n]+/g, ' ').trim();
}

// Write the Win+K quick picker's list (see QUICK_LIST_PATH). Failures are only logged:
// the picker just falls back to opening the full window when the file is missing.
function writeQuickList() {
  const lines = [QUICK_LIST_HEADER];
  for (const a of apps) {
    let icon = '';
    if (a.icon) {
      const p = path.isAbsolute(a.icon) ? a.icon : path.resolve(a.cwd || (a.path ? path.dirname(a.path) : ''), a.icon);
      try { if (fs.existsSync(p)) icon = p; } catch { icon = ''; }
    }
    lines.push([a.name, a.path, a.cwd, icon, a.accent].map(quickField).join('\t'));
  }
  try {
    fs.writeFileSync(QUICK_LIST_PATH, '\uFEFF' + lines.join('\r\n') + '\r\n', 'utf8');
  } catch (e) {
    console.error('Meowluncher: could not write quick-apps.tsv:', e.message);
  }
}

function saveConfig() {
  const data = {
    apps: apps.map(({ id, name, tagline, path: p, cwd, icon, accent, watch, manifest }) => ({
      id, name, tagline, path: p, cwd, icon, accent,
      ...(watch ? { watch } : {}),
      ...(manifest ? { manifest } : {}),
    })),
  };
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(data, null, 2) + '\n', 'utf8');
  writeQuickList();
}

function findApp(id) {
  return apps.find((a) => a.id === id) || null;
}

// ---------------------------------------------------------------- manifests
//
// Each app ships a meowluncher.json (its "pass" file + its card details):
//   { "meowluncher": 1, "name": "...", "tagline": "...", "exe": "App.exe",
//     "icon": "assets/icon.ico", "accent": "#rrggbb",
//     "watch": { "names": ["App.exe"], "dirs": ["."] } }
// Paths inside the file are relative to the folder that contains the manifest.

function cleanAbs(p) {
  return path.resolve(p);
}

// Exact file/folder comparison that works on Windows (case-insensitive, trailing slash ignored).
function normKey(p) {
  return path.resolve(p).replace(/[\\/]+$/, '').toLowerCase();
}

function safeName(s) {
  return String(s || '').replace(/[\r\n]+/g, ' ').trim();
}

// Read a meowluncher.json and validate it.
// Returns { ok: true, manifest, fields } or { ok: false } when the file is missing or unusable.
function readManifest(manifestPath) {
  if (!manifestPath) return { ok: false };
  let data;
  try {
    data = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return { ok: false };
  }
  const fields = manifestFields(data, manifestPath);
  return fields ? { ok: true, manifest: cleanAbs(manifestPath), fields } : { ok: false };
}

// Turn a parsed manifest into the launcher's fields (null when the file is not a usable manifest).
function manifestFields(data, manifestPath) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  if (!data.meowluncher) return null;
  const name = safeName(data.name);
  const exeRel = safeName(data.exe);
  if (!name || !exeRel) return null;

  const dir = path.dirname(cleanAbs(manifestPath));
  const rel = (p) => path.resolve(dir, String(p));
  const exe = rel(exeRel);

  // watch.names: process names that mean "this app is running" (".exe" is optional).
  // watch.dirs: folders those processes must live in (relative to the manifest folder).
  //   omitted -> [folder of exe]   |   [] -> any folder   |   ["."] -> the manifest folder
  let watch = null;
  const w = data.watch;
  if (w && typeof w === 'object' && Array.isArray(w.names)) {
    const names = [...new Set(w.names.map((n) => String(n).trim().toLowerCase().replace(/\.exe$/, '')).filter(Boolean))];
    if (names.length) {
      const dirs = Array.isArray(w.dirs) ? w.dirs.map((d) => String(d).trim()).filter(Boolean).map((d) => rel(d).toLowerCase()) : [path.dirname(exe).toLowerCase()];
      watch = { names, dirs };
    }
  }

  return {
    name,
    tagline: safeName(data.tagline),
    exe,
    cwd: data.cwd ? rel(data.cwd) : path.dirname(exe),
    icon: data.icon ? rel(data.icon) : '',
    accent: /^#[0-9a-f]{6}$/i.test(data.accent || '') ? data.accent : '',
    watch,
    id: safeName(data.id),
  };
}

// Resolve the fields of a manifest into a full app entry.
function manifestApp(info, i) {
  const f = info.fields;
  return {
    name: f.name,
    tagline: f.tagline,
    path: f.exe,
    cwd: f.cwd,
    icon: f.icon,
    accent: f.accent || ACCENTS[i % ACCENTS.length],
    watch: f.watch,
    manifest: info.manifest,
  };
}

// Find the first meowluncher.json between `exePath`'s folder and MANIFEST_WALK_UP parents above it.
function findManifest(exePath) {
  let dir = path.dirname(cleanAbs(exePath));
  for (let i = 0; i <= MANIFEST_WALK_UP; i++) {
    const candidate = path.join(dir, MANIFEST_NAME);
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return '';
}

// Decide whether `exePath` may be added, using its manifest as the pass.
// Returns { ok: true, info, entry } or { ok: false, code, reason }.
function inspectExe(exePath) {
  const exe = cleanAbs(exePath);
  const file = path.basename(exe);
  const manifestPath = findManifest(exe);
  if (!manifestPath) {
    return { ok: false, code: 'no-manifest', reason: `“${file}” can't be added — no ${MANIFEST_NAME} found for it.` };
  }
  const info = readManifest(manifestPath);
  if (!info.ok) {
    return { ok: false, code: 'bad-manifest', reason: `“${file}” can't be added — its ${MANIFEST_NAME} is invalid or incomplete.` };
  }
  if (normKey(info.fields.exe) !== normKey(exe)) {
    return { ok: false, code: 'exe-mismatch', reason: `“${file}” can't be added — its ${MANIFEST_NAME} opens “${path.basename(info.fields.exe)}” instead.` };
  }
  // the manifest's own id is reused when it is free, so the same app keeps its id if apps.json is rebuilt
  const entry = { ...manifestApp(info, apps.length), id: info.fields.id };
  return { ok: true, info, entry };
}

// Is this app (same exe or same manifest) already in the list?
function findDuplicate(exePath, manifestPath) {
  return apps.find((a) => (a.path && normKey(a.path) === normKey(exePath)) || (a.manifest && manifestPath && normKey(a.manifest) === normKey(manifestPath))) || null;
}

// What the add-app sheet shows before the app is added.
async function pickResult(exePath) {
  const res = inspectExe(exePath);
  if (!res.ok) return { accepted: false, path: exePath, code: res.code, reason: res.reason };
  const dup = findDuplicate(res.entry.path, res.info.manifest);
  if (dup) return { accepted: false, path: exePath, code: 'duplicate', reason: `“${dup.name}” is already in your list.` };
  const preview = { ...res.entry, id: 'preview' };
  return {
    accepted: true,
    path: res.entry.path,
    name: res.entry.name,
    tagline: res.entry.tagline,
    accent: res.entry.accent,
    manifest: res.info.manifest,
    iconDataUrl: await iconDataUrl(preview),
  };
}

// Add the app behind `exePath` to the list: manifest check (the pass), duplicate check, then save.
// Returns { ok: true, app } or { ok: false, error }.
function addPickedApp(exePath) {
  const picked = typeof exePath === 'string' ? exePath : '';
  if (!picked || !fs.existsSync(picked)) return { ok: false, error: "Couldn't find the app you picked" };
  const res = inspectExe(picked);
  if (!res.ok) return { ok: false, error: res.reason };
  const dup = findDuplicate(res.entry.path, res.info.manifest);
  if (dup) return { ok: false, error: `“${dup.name}” is already in your list.` };

  const id = res.entry.id && !findApp(res.entry.id) ? res.entry.id : 'app-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const a = normalizeApp({ ...res.entry, id }, apps.length);
  apps.push(a);
  try { saveConfig(); } catch (e) { apps.pop(); return { ok: false, error: "Couldn't save apps.json: " + e.message }; }
  startWatcher();
  return { ok: true, app: a };
}

// ---------------------------------------------------------------- icons + list

async function iconDataUrl(a) {
  const key = a.icon && fs.existsSync(a.icon) ? a.icon : (a.path && fs.existsSync(a.path) ? a.path : '');
  if (!key) return '';
  if (iconCache.has(key)) return iconCache.get(key);
  let img = null;
  if (ICON_EXT.test(key)) {
    try { img = nativeImage.createFromPath(key); } catch { img = null; }
  }
  if (!img || img.isEmpty()) {
    try { img = await app.getFileIcon(key, { size: 'large' }); } catch { img = null; }
  }
  const url = img && !img.isEmpty() ? img.resize({ width: 128, height: 128, quality: 'best' }).toDataURL() : '';
  iconCache.set(key, url);
  return url;
}

async function listApps() {
  const out = [];
  for (const a of apps) {
    out.push({
      id: a.id,
      name: a.name,
      tagline: a.tagline,
      path: a.path,
      folder: a.cwd || (a.path ? path.dirname(a.path) : ''),
      accent: a.accent,
      exists: !!a.path && fs.existsSync(a.path),
      running: !!status[a.id],
      icon: await iconDataUrl(a),
    });
  }
  return out;
}

// ---------------------------------------------------------------- launching

function launchApp(a) {
  return new Promise((resolve) => {
    if (!a.path) return resolve({ ok: false, error: 'No path saved for this app' });
    if (!fs.existsSync(a.path)) return resolve({ ok: false, error: 'File not found: ' + a.path });
    const cwd = a.cwd && fs.existsSync(a.cwd) ? a.cwd : path.dirname(a.path);
    const ext = path.extname(a.path).toLowerCase();

    // .exe / .com -> start the program itself with the right working folder
    if (ext === '.exe' || ext === '.com') {
      let child;
      try {
        child = spawn(a.path, [], { cwd, detached: true, stdio: 'ignore', windowsHide: false });
      } catch (e) {
        return resolve({ ok: false, error: e.message });
      }
      let settled = false;
      child.once('error', (e) => {
        if (settled) return;
        settled = true;
        status[a.id] = false;
        resolve({ ok: false, error: e.message });
      });
      child.once('spawn', () => {
        if (settled) return;
        settled = true;
        child.unref();
        resolve({ ok: true });
      });
      return;
    }

    // shortcuts, scripts, folders... let Windows open them
    shell.openPath(a.path).then((err) => {
      resolve(err ? { ok: false, error: err } : { ok: true });
    });
  });
}

// ---------------------------------------------------------------- running status

function stopWatcher() {
  if (!watcher) return;
  try { watcher.kill(); } catch { /* already gone */ }
  watcher = null;
}

function startWatcher() {
  stopWatcher();
  for (const id of Object.keys(status)) delete status[id];

  const names = new Set();
  const dirs = new Set();
  for (const a of apps) {
    if (!a.watch) continue;
    a.watch.names.forEach((n) => names.add(n));
    a.watch.dirs.forEach((d) => dirs.add(d));
  }
  if (!names.size) return;

  const ps = `
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$names = @(${[...names].map((n) => "'" + n.replace(/'/g, "''") + "'").join(',')})
while ($true) {
  foreach ($p in @(Get-Process -Name $names -ErrorAction SilentlyContinue)) {
    $full = ''
    try { $full = [string]$p.Path } catch {}
    if ($full) { [Console]::WriteLine('P|' + $p.ProcessName + '|' + $full) }
  }
  [Console]::WriteLine('E')
  Start-Sleep -Milliseconds 2000
}`;

  try {
    watcher = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    watcher = null;
    return;
  }

  let buffer = '';
  let batch = [];
  let knownDirs = new Set();
  watcher.stdout.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).replace(/\r$/, '');
      buffer = buffer.slice(nl + 1);
      if (line === 'E') {
        applyProcesses(batch);
        batch = [];
      } else if (line.startsWith('P|')) {
        const rest = line.slice(2);
        const bar = rest.indexOf('|');
        if (bar > 0) batch.push({ name: rest.slice(0, bar).toLowerCase(), path: rest.slice(bar + 1).toLowerCase() });
      }
    }
  });
  watcher.on('exit', () => { if (watcher && watcher.exitCode !== null) watcher = null; });

  function applyProcesses(procs) {
    let changed = false;
    for (const a of apps) {
      if (!a.watch) continue;
      const running = procs.some((p) => a.watch.names.includes(p.name) && (!a.watch.dirs.length || a.watch.dirs.some((d) => p.path.startsWith(d))));
      if (!!status[a.id] !== running) {
        status[a.id] = running;
        changed = true;
      }
    }
    if (changed && win && !win.isDestroyed()) win.webContents.send('status', { ...status });
  }
}

// ---------------------------------------------------------------- install meows
//
// install.json (next to apps.json) lists the Meow apps that can be downloaded from
// GitHub Releases: https://github.com/<owner>/<repo>/releases/latest/download/<asset>
//   kind "zip": the zip holds the app's folder with its own meowluncher.json inside
//   kind "exe": one exe is downloaded and the catalog's manifest is written next to it
// An app is installed into "<folder the user picked>\<folder>" and then added to the list.

const INSTALL_CATALOG_PATH = path.join(CONFIG_DIR, 'install.json');
const INSTALL_PREFS_PATH = path.join(app.getPath('userData'), 'install-prefs.json');
const INSTALL_TEMP_ROOT = path.join(os.tmpdir(), 'Meowluncher-install');
const INSTALL_WALK_DEPTH = 3; // how many folders deep an extracted zip may hold meowluncher.json

let installCatalogCache = null;
let activeInstall = null; // only one install runs at a time
const installIconCache = new Map(); // icon file -> data URL

function loadInstallCatalog() {
  if (installCatalogCache) return installCatalogCache;
  let data = {};
  try {
    data = JSON.parse(fs.readFileSync(INSTALL_CATALOG_PATH, 'utf8').replace(/^\uFEFF/, ''));
  } catch (e) {
    if (e.code !== 'ENOENT') console.error('Meowluncher: could not read install.json:', e.message);
  }
  const owner = safeName(data.owner);
  const list = [];
  for (const [i, raw] of (Array.isArray(data.apps) ? data.apps : []).entries()) {
    if (!raw || typeof raw !== 'object') continue;
    const repo = safeName(raw.repo);
    const asset = safeName(raw.asset);
    const folder = safeName(raw.folder) || safeName(raw.name);
    if (!owner || !repo || !asset || !folder || /[\\/:*?"<>|]/.test(folder)) continue;
    const kind = raw.kind === 'exe' ? 'exe' : 'zip';
    list.push({
      id: safeName(raw.id) || 'app-' + i,
      name: safeName(raw.name) || asset,
      tagline: safeName(raw.tagline),
      accent: /^#[0-9a-f]{6}$/i.test(raw.accent || '') ? raw.accent : ACCENTS[i % ACCENTS.length],
      repo,
      asset,
      kind,
      folder,
      exe: safeName(raw.exe),
      manifest: raw.manifest && typeof raw.manifest === 'object' ? raw.manifest : null,
      icon: safeName(raw.icon),
      sizeMB: Number(raw.sizeMB) > 0 ? Number(raw.sizeMB) : 0,
      url: `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases/latest/download/${encodeURIComponent(asset)}`,
      page: `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases`,
    });
  }
  installCatalogCache = { owner, apps: list };
  return installCatalogCache;
}

function findInstallEntry(id) {
  return loadInstallCatalog().apps.find((e) => e.id === id) || null;
}

function installIconDataUrl(entry) {
  const file = entry.icon ? path.join(ASSETS, entry.icon) : '';
  if (!file || !ICON_EXT.test(file) || !fs.existsSync(file)) return '';
  if (installIconCache.has(file)) return installIconCache.get(file);
  let url = '';
  try {
    const mime = /\.png$/i.test(file) ? 'image/png' : /\.ico$/i.test(file) ? 'image/x-icon' : /\.webp$/i.test(file) ? 'image/webp' : 'image/jpeg';
    url = `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;
  } catch { url = ''; }
  installIconCache.set(file, url);
  return url;
}

// Everything the Install meows view needs for its cards.
async function installCatalogView() {
  const cat = loadInstallCatalog();
  return cat.apps.map((e) => ({
    id: e.id,
    name: e.name,
    tagline: e.tagline,
    accent: e.accent,
    repo: `${cat.owner}/${e.repo}`,
    page: e.page,
    asset: e.asset,
    kind: e.kind,
    folder: e.folder,
    sizeMB: e.sizeMB,
    icon: installIconDataUrl(e),
    inList: !!findApp(e.id),
  }));
}

function loadInstallPrefs() {
  try {
    const prefs = JSON.parse(fs.readFileSync(INSTALL_PREFS_PATH, 'utf8'));
    return prefs && typeof prefs === 'object' ? prefs : {};
  } catch { return {}; }
}

function saveInstallPrefs(patch) {
  try {
    fs.mkdirSync(path.dirname(INSTALL_PREFS_PATH), { recursive: true });
    fs.writeFileSync(INSTALL_PREFS_PATH, JSON.stringify({ ...loadInstallPrefs(), ...patch }, null, 2) + '\n', 'utf8');
  } catch { /* remembering the last folder is optional */ }
}

// Is the asset really on GitHub Releases? A missing release redirects to the
// releases page (HTML 200), a missing asset is a 404 - only a 200/206 with a
// non-HTML body and a real download URL means the file is there.
async function checkInstallEntry(entry) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(entry.url, { headers: { Range: 'bytes=0-0' }, redirect: 'follow', signal: ctrl.signal });
    try { if (res.body) await res.body.cancel(); } catch { /* nothing to drain */ }
    const type = (res.headers.get('content-type') || '').toLowerCase();
    let pathname = '';
    try { pathname = new URL(res.url).pathname; } catch { /* keep empty */ }
    const landedOnPage = /\/releases(\/tag\/[^/]+)?\/?$/i.test(pathname);
    if (res.ok && !type.includes('text/html') && !landedOnPage) {
      const range = res.headers.get('content-range') || '';
      const m = range.match(/\/(\d+)\s*$/);
      const sizeBytes = m ? Number(m[1]) : Math.round((entry.sizeMB || 0) * 1048576);
      return { id: entry.id, available: true, sizeBytes: sizeBytes || 0 };
    }
    if (res.status === 404) return { id: entry.id, available: false, error: 'Release not published yet' };
    return { id: entry.id, available: false, error: 'No release found yet' };
  } catch (e) {
    const timedOut = e && (e.name === 'AbortError' || e.name === 'TimeoutError');
    return { id: entry.id, available: false, error: timedOut ? 'Timed out — check your connection' : 'Offline or GitHub is unreachable' };
  } finally {
    clearTimeout(timer);
  }
}

async function checkInstalls() {
  const cat = loadInstallCatalog();
  const results = await Promise.all(cat.apps.map(checkInstallEntry));
  const map = {};
  for (const r of results) map[r.id] = { available: r.available, sizeBytes: r.sizeBytes || 0, error: r.error || '' };
  return map;
}

function emitInstall(payload) {
  if (win && !win.isDestroyed()) win.webContents.send('install:progress', payload);
}

function throwIfCanceled(signal) {
  if (signal.aborted) {
    const e = new Error('Install canceled');
    e.canceled = true;
    throw e;
  }
}

function runTool(exe, args, job, signal) {
  return new Promise((resolve, reject) => {
    let stderr = '';
    let child;
    try {
      child = spawn(exe, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    } catch (e) {
      reject(e);
      return;
    }
    job.child = child;
    const onAbort = () => { try { child.kill(); } catch { /* already gone */ } };
    signal.addEventListener('abort', onAbort, { once: true });
    child.stderr.on('data', (d) => { stderr = (stderr + d.toString()).slice(-2000); });
    child.once('error', (e) => {
      signal.removeEventListener('abort', onAbort);
      job.child = null;
      reject(e);
    });
    child.once('close', (code) => {
      signal.removeEventListener('abort', onAbort);
      job.child = null;
      if (code === 0) resolve();
      else reject(new Error(stderr.trim().split(/\r?\n/).filter(Boolean).pop() || `exit code ${code}`));
    });
  });
}

// Extract a zip with Windows' built-in tar.exe (bsdtar); PowerShell Expand-Archive is the fallback.
async function extractZip(zipPath, outDir, job, signal) {
  await fs.promises.mkdir(outDir, { recursive: true });
  const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  if (fs.existsSync(tar)) {
    try {
      await runTool(tar, ['-xf', zipPath, '-C', outDir], job, signal);
      return;
    } catch (e) {
      if (signal.aborted) throw e;
      // fall through to Expand-Archive
    }
  }
  const ps = `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${outDir.replace(/'/g, "''")}' -Force`;
  await runTool('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')], job, signal);
}

// First meowluncher.json inside an extracted zip (breadth-first, skipping big runtime folders).
function findZipManifest(root) {
  const queue = [{ dir: root, depth: 0 }];
  while (queue.length) {
    const { dir, depth } = queue.shift();
    const candidate = path.join(dir, MANIFEST_NAME);
    if (fs.existsSync(candidate)) return candidate;
    if (depth >= INSTALL_WALK_DEPTH) continue;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const ent of entries) {
      if (!ent.isDirectory() || ent.name === 'node_modules' || ent.name === 'locales') continue;
      queue.push({ dir: path.join(dir, ent.name), depth: depth + 1 });
    }
  }
  return '';
}

// Copy the contents of one folder into another (creating it), checking for cancel between entries.
async function copyInto(src, dest, signal) {
  await fs.promises.mkdir(dest, { recursive: true });
  for (const name of await fs.promises.readdir(src)) {
    throwIfCanceled(signal);
    await fs.promises.cp(path.join(src, name), path.join(dest, name), { recursive: true, force: true });
  }
}

async function downloadTo(url, file, signal, onBytes) {
  let res;
  try {
    res = await fetch(url, { redirect: 'follow', signal });
  } catch (e) {
    if (signal.aborted) throw e;
    throw new Error('Could not reach GitHub — check your internet connection.');
  }
  let pathname = '';
  try { pathname = new URL(res.url).pathname; } catch { /* keep empty */ }
  const type = (res.headers.get('content-type') || '').toLowerCase();
  if (res.status === 404 || /\/releases(\/tag\/[^/]+)?\/?$/i.test(pathname) || type.includes('text/html')) {
    throw new Error('This app has no release on GitHub yet.');
  }
  if (!res.ok || !res.body) throw new Error(`Download failed (HTTP ${res.status}).`);

  const headerTotal = Number(res.headers.get('content-length') || 0);
  const out = fs.createWriteStream(file);
  let received = 0;
  let lastEmit = 0;
  const write = (chunk) => new Promise((resolve, reject) => out.write(chunk, (err) => (err ? reject(err) : resolve())));
  try {
    for await (const chunk of res.body) {
      throwIfCanceled(signal);
      received += chunk.length;
      await write(chunk);
      const now = Date.now();
      if (now - lastEmit > 120) {
        lastEmit = now;
        onBytes(received, headerTotal);
      }
    }
    await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
  } catch (e) {
    out.destroy();
    throw e;
  }
  if (!received) throw new Error('The download was empty.');
  onBytes(received, headerTotal || received);
  return { received, total: headerTotal || received };
}

// Install one catalog app into "<parentDir>\<folder>" and add it to the list.
// Emits 'install:progress' events: download -> extract -> finalize -> done.
async function runInstall(id, parentDir) {
  const entry = findInstallEntry(id);
  if (!entry) return { ok: false, error: 'This app is not in the install list.' };
  if (activeInstall) return { ok: false, error: 'Another install is already running — wait for it to finish.' };
  if (typeof parentDir !== 'string' || !path.isAbsolute(parentDir) || !fs.existsSync(parentDir)) {
    return { ok: false, error: 'Pick an existing folder to install into.' };
  }

  const dest = path.join(parentDir, entry.folder);
  let preexisting = false;
  if (fs.existsSync(dest)) {
    let st = null;
    try { st = fs.statSync(dest); } catch { st = null; }
    if (!st || !st.isDirectory()) return { ok: false, error: `“${entry.folder}” already exists in that folder and is not a folder.` };
    try { preexisting = fs.readdirSync(dest).length > 0; } catch { preexisting = true; }
  }

  const tempDir = path.join(INSTALL_TEMP_ROOT, `${entry.id}-${Date.now().toString(36)}`);
  const abort = new AbortController();
  const job = { id: entry.id, abort, child: null, dest, tempDir, createdDest: false };
  activeInstall = job;
  const send = (phase, extra) => emitInstall({ id: entry.id, phase, ...extra });
  const approxTotal = Math.round(entry.sizeMB * 1048576);

  try {
    await fs.promises.mkdir(tempDir, { recursive: true });
    if (!fs.existsSync(dest)) {
      await fs.promises.mkdir(dest, { recursive: true });
      job.createdDest = true;
    } else if (!preexisting) {
      job.createdDest = true; // an empty folder we can fill (and remove again if it fails)
    }

    // 1) download from GitHub Releases
    send('download', { percent: 0, received: 0, total: approxTotal });
    const file = path.join(tempDir, entry.asset);
    await downloadTo(entry.url, file, abort.signal, (received, total) => {
      send('download', { percent: total ? Math.min(99, Math.round((received / total) * 100)) : 0, received, total: total || approxTotal });
    });
    throwIfCanceled(abort.signal);

    // 2) unpack (zip) or lay out the exe + catalog manifest
    send('extract', { percent: 0 });
    let appRoot = '';
    let relManifest = MANIFEST_NAME;
    if (entry.kind === 'zip') {
      const extractDir = path.join(tempDir, 'extracted');
      try {
        await extractZip(file, extractDir, job, abort.signal);
      } catch (e) {
        if (abort.signal.aborted) throw e;
        throw new Error("Couldn't extract the download — it may be incomplete. Try again.");
      }
      throwIfCanceled(abort.signal);
      const manifestPath = findZipManifest(extractDir);
      if (!manifestPath) throw new Error("The download doesn't include a meowluncher.json (the app's pass).");
      appRoot = path.dirname(manifestPath);
      relManifest = path.relative(appRoot, manifestPath) || MANIFEST_NAME;
      const info = readManifest(manifestPath);
      if (!info.ok) throw new Error(`The meowluncher.json inside ${entry.asset} is invalid.`);
      if (!fs.existsSync(info.fields.exe)) throw new Error(`The download is missing ${path.basename(info.fields.exe)}.`);
    } else {
      if (!entry.manifest) throw new Error('This app has no manifest in install.json.');
      appRoot = path.join(tempDir, 'app');
      await fs.promises.mkdir(appRoot, { recursive: true });
      await fs.promises.copyFile(file, path.join(appRoot, entry.exe || entry.asset));
      await fs.promises.writeFile(path.join(appRoot, MANIFEST_NAME), JSON.stringify(entry.manifest, null, 2) + '\n', 'utf8');
      const info = readManifest(path.join(appRoot, MANIFEST_NAME));
      if (!info.ok || !fs.existsSync(info.fields.exe)) throw new Error('The manifest for this app in install.json is invalid.');
    }
    throwIfCanceled(abort.signal);

    // 3) move it into the chosen folder
    send('finalize', { percent: 0 });
    await copyInto(appRoot, dest, abort.signal);
    throwIfCanceled(abort.signal);

    const installedManifest = path.join(dest, relManifest);
    const info = readManifest(installedManifest);
    const exePath = info.ok ? info.fields.exe : '';
    if (!exePath || !fs.existsSync(exePath)) throw new Error("The app was copied, but its meowluncher.json couldn't be read back.");

    // 4) add it to the list (unless it is already there)
    let added = false;
    let already = false;
    let listId = entry.id;
    let addError = '';
    const dup = findApp(entry.id) || findDuplicate(exePath, installedManifest);
    if (dup) {
      already = true;
      listId = dup.id;
    } else {
      const res = addPickedApp(exePath);
      if (res.ok) {
        added = true;
        listId = res.app.id;
      } else {
        addError = res.error || "Couldn't add it to your list";
      }
    }
    send('done', { percent: 100 });
    return { ok: true, id: entry.id, name: entry.name, dest, dir: dest, exe: exePath, added, alreadyInList: already, listId, addError, apps: await listApps() };
  } catch (e) {
    if (job.createdDest) {
      try { await fs.promises.rm(dest, { recursive: true, force: true }); } catch { /* leave it if Windows locks a file */ }
    }
    if (abort.signal.aborted || (e && e.canceled)) {
      emitInstall({ id: entry.id, phase: 'canceled' });
      return { ok: false, canceled: true, error: 'Install canceled.' };
    }
    emitInstall({ id: entry.id, phase: 'error', error: (e && e.message) || 'Install failed.' });
    return { ok: false, error: (e && e.message) || 'Install failed.' };
  } finally {
    activeInstall = null;
    try { await fs.promises.rm(tempDir, { recursive: true, force: true }); } catch { /* temp files can stay if locked */ }
    try { await fs.promises.rmdir(INSTALL_TEMP_ROOT); } catch { /* not empty or already gone */ }
  }
}

// ---------------------------------------------------------------- window

function createWindow() {
  win = new BrowserWindow({
    width: 1020,
    height: 720,
    minWidth: 720,
    minHeight: 520,
    frame: false,
    show: false,
    backgroundColor: '#0d0b1a',
    title: 'Meowluncher',
    icon: path.join(ASSETS, 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.once('ready-to-show', () => win.show());
  win.on('closed', () => { win = null; });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

// ---------------------------------------------------------------- IPC

function registerIpc() {
  ipcMain.handle('apps:list', () => listApps());

  ipcMain.handle('apps:launch', async (_e, id) => {
    const a = findApp(id);
    if (!a) return { ok: false, error: 'App not found in the list' };
    const res = await launchApp(a);
    if (res.ok) setTimeout(() => win && win.webContents.send('refresh-status'), 1200);
    return res;
  });

  ipcMain.handle('apps:reveal', async (_e, id) => {
    const a = findApp(id);
    if (!a) return { ok: false, error: 'App not found in the list' };
    const folder = a.cwd && fs.existsSync(a.cwd) ? a.cwd : path.dirname(a.path || '');
    if (!folder || !fs.existsSync(folder)) return { ok: false, error: 'Folder not found' };
    const err = await shell.openPath(folder);
    return err ? { ok: false, error: err } : { ok: true };
  });

  // A manifest can be picked directly too, in which case its own "exe" is what gets checked.
  ipcMain.handle('apps:inspect', async (_e, filePath) => {
    const p = typeof filePath === 'string' ? filePath : '';
    if (!p) return { accepted: false, path: '', code: 'bad-input', reason: 'No file was picked.' };
    if (!fs.existsSync(p)) return { accepted: false, path: p, code: 'missing', reason: `“${path.basename(p)}” was not found.` };
    if (path.basename(p).toLowerCase() === MANIFEST_NAME) {
      const info = readManifest(p);
      if (!info.ok) return { accepted: false, path: p, code: 'bad-manifest', reason: `This ${MANIFEST_NAME} is invalid or incomplete.` };
      return pickResult(info.fields.exe);
    }
    return pickResult(p);
  });

  ipcMain.handle('apps:pick', async () => {
    const res = await dialog.showOpenDialog(win, {
      title: 'Pick an app',
      properties: ['openFile'],
      filters: [
        { name: 'Apps', extensions: ['exe'] },
        { name: 'Meowluncher manifest', extensions: ['json'] },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    if (res.canceled || !res.filePaths.length) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('apps:add', async (_e, input) => {
    const picked = typeof input === 'string' ? input : String((input && input.path) || '');
    const res = addPickedApp(picked);
    if (!res.ok) return res;
    return { ok: true, added: res.app.name, apps: await listApps() };
  });

  ipcMain.handle('apps:remove', async (_e, id) => {
    const a = findApp(id);
    if (!a) return { ok: false, error: 'App not found in the list' };
    const { response } = await dialog.showMessageBox(win, {
      type: 'question',
      buttons: ['Remove', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
      title: 'Remove app',
      message: `Remove “${a.name}” from Meowluncher?`,
      detail: "This only removes it from the list — the app's own files are left untouched.",
    });
    if (response !== 0) return { ok: false, canceled: true };
    apps = apps.filter((x) => x.id !== id);
    try { saveConfig(); } catch (e) { return { ok: false, error: "Couldn't save apps.json: " + e.message }; }
    startWatcher();
    return { ok: true, apps: await listApps() };
  });

  // Install meows: the folder is picked by the user, the app goes into a subfolder of it.
  ipcMain.handle('install:catalog', () => installCatalogView());
  ipcMain.handle('install:check', () => checkInstalls());

  ipcMain.handle('install:choose-folder', async (_e, id) => {
    const entry = findInstallEntry(id);
    if (!entry) return { canceled: true, error: 'This app is not in the install list.' };
    const prefs = loadInstallPrefs();
    const last = typeof prefs.lastParent === 'string' && prefs.lastParent && fs.existsSync(prefs.lastParent) ? prefs.lastParent : '';
    const res = await dialog.showOpenDialog(win, {
      title: `Install ${entry.name} — choose a folder`,
      defaultPath: last || app.getPath('home'),
      buttonLabel: 'Install here',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || !res.filePaths.length) return { canceled: true };
    const parentDir = res.filePaths[0];
    const dest = path.join(parentDir, entry.folder);
    let existing = false;
    try { existing = fs.existsSync(dest) && fs.readdirSync(dest).length > 0; } catch { existing = false; }
    if (existing) {
      const { response } = await dialog.showMessageBox(win, {
        type: 'question',
        buttons: ['Install anyway', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
        title: 'Folder already exists',
        message: `“${entry.folder}” already exists in that folder`,
        detail: `Installing ${entry.name} will overwrite files in:\n${dest}`,
      });
      if (response !== 0) return { canceled: true };
    }
    saveInstallPrefs({ lastParent: parentDir });
    return { canceled: false, parentDir, dest, existing };
  });

  ipcMain.handle('install:run', (_e, id, parentDir) => runInstall(id, parentDir));

  ipcMain.handle('install:cancel', () => {
    if (!activeInstall) return { ok: false };
    try { activeInstall.abort.abort(); } catch { /* already aborted */ }
    try { if (activeInstall.child) activeInstall.child.kill(); } catch { /* process already gone */ }
    return { ok: true };
  });

  ipcMain.on('win:minimize', () => win && win.minimize());
  ipcMain.on('win:close', () => win && win.close());
}

// ---------------------------------------------------------------- smoke test

function smokeTest() {
  if (!SMOKE_LAUNCH && !SMOKE_CAPTURE && !SMOKE_PICK && !SMOKE_VIEW && !SMOKE_INSTALL) return;
  win.webContents.once('did-finish-load', async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    // a packaged (GUI) exe has no stdout, so writing there can throw EPIPE - never let logging break the test
    const log = (k, v) => {
      try { console.log('[smoke] ' + k + ': ' + (typeof v === 'string' ? v : JSON.stringify(v))); } catch { /* no console attached */ }
    };
    try {
      await sleep(1800);
      log('config', CONFIG_PATH);
      log('apps', (await listApps()).map((a) => ({ name: a.name, tagline: a.tagline, exists: a.exists, running: a.running, icon: a.icon ? a.icon.slice(0, 30) + '…' : '' })));
      if (SMOKE_VIEW) {
        win.webContents.send('view', SMOKE_VIEW);
        await sleep(600);
      }
      if (SMOKE_INSTALL) {
        const bar = SMOKE_INSTALL.indexOf('|');
        const id = bar > 0 ? SMOKE_INSTALL.slice(0, bar) : SMOKE_INSTALL;
        const parentDir = bar > 0 ? SMOKE_INSTALL.slice(bar + 1) : '';
        // runInstall reports progress by sending on the window's webContents; tap that to log it
        const seen = [];
        const origSend = win.webContents.send.bind(win.webContents);
        win.webContents.send = (channel, payload) => {
          if (channel === 'install:progress' && payload && payload.id === id) seen.push({ phase: payload.phase, percent: payload.percent || 0 });
          return origSend(channel, payload);
        };
        const res = await runInstall(id, parentDir);
        win.webContents.send = origSend;
        const phases = [...new Set(seen.map((p) => p.phase))].join(' > ');
        log('install ' + id, { ok: res.ok, canceled: res.canceled || false, error: res.error || '', added: res.added || false, alreadyInList: res.alreadyInList || false, dest: res.dest || '', addError: res.addError || '', progressEvents: seen.length, phases });
        log('apps after install', (await listApps()).map((a) => ({ id: a.id, name: a.name, path: a.path, exists: a.exists })));
        await sleep(1200);
      }
      if (SMOKE_PICK) {
        const seen = await pickResult(SMOKE_PICK);
        log('inspect ' + SMOKE_PICK, { accepted: seen.accepted, name: seen.name, code: seen.code, reason: seen.reason, icon: seen.iconDataUrl ? seen.iconDataUrl.slice(0, 30) + '…' : '' });
        if (seen.accepted) {
          // same code path as the UI's Add button
          log('add', addPickedApp(SMOKE_PICK).ok ? 'added' : 'failed');
        }
        await sleep(2200);
        log('status', status);
      }
      if (SMOKE_LAUNCH) {
        const a = findApp(SMOKE_LAUNCH);
        const res = a ? await launchApp(a) : { ok: false, error: 'no such app id' };
        log('launch ' + SMOKE_LAUNCH, res);
        await sleep(4000);
        log('status', status);
      }
      if (SMOKE_CAPTURE) {
        const img = await win.webContents.capturePage();
        fs.writeFileSync(SMOKE_CAPTURE, img.toPNG());
        log('capture', SMOKE_CAPTURE + ' (' + img.getSize().width + 'x' + img.getSize().height + ')');
      }
    } catch (e) {
      log('error', String((e && e.stack) || e));
    }
    app.quit();
  });
}

// ---------------------------------------------------------------- start

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  loadConfig();
  registerIpc();
  createWindow();
  startWatcher();
  smokeTest();
});

function stopActiveInstall() {
  if (!activeInstall) return;
  try { activeInstall.abort.abort(); } catch { /* already aborted */ }
  try { if (activeInstall.child) activeInstall.child.kill(); } catch { /* process already gone */ }
}

app.on('window-all-closed', () => {
  stopActiveInstall();
  stopWatcher();
  app.quit();
});

app.on('before-quit', () => {
  stopActiveInstall();
  stopWatcher();
});
