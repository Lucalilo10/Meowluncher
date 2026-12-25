// Meowluncher - one window that lists your own apps and opens them.
const { app, BrowserWindow, ipcMain, dialog, shell, nativeImage, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

// Test hooks (used by the smoke test, harmless otherwise):
//   MEOWLUNCHER_SMOKE_LAUNCH=<app id>  launch that app once the window is ready
//   MEOWLUNCHER_SMOKE_CAPTURE=<png>    save a screenshot of the window, then quit
//   MEOWLUNCHER_SMOKE_PICK=<exe>       (tests) run the normal add flow on that file: accept -> add, reject -> skip
const SMOKE_LAUNCH = process.env.MEOWLUNCHER_SMOKE_LAUNCH || '';
const SMOKE_CAPTURE = process.env.MEOWLUNCHER_SMOKE_CAPTURE || '';
const SMOKE_PICK = process.env.MEOWLUNCHER_SMOKE_PICK || '';

const ASSETS = path.join(__dirname, 'assets');
// src/main.js -> the project root (apps.json sits next to package.json, both in dev and in the packaged app)
const CONFIG_DIR = __dirname.includes('app.asar') ? app.getPath('userData') : path.join(__dirname, '..');
const CONFIG_PATH = path.join(CONFIG_DIR, 'apps.json');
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

  ipcMain.on('win:minimize', () => win && win.minimize());
  ipcMain.on('win:close', () => win && win.close());
}

// ---------------------------------------------------------------- smoke test

function smokeTest() {
  if (!SMOKE_LAUNCH && !SMOKE_CAPTURE && !SMOKE_PICK) return;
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

app.on('window-all-closed', () => {
  stopWatcher();
  app.quit();
});

app.on('before-quit', stopWatcher);
