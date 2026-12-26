// Meowluncher renderer: draws the app cards and talks to the main process through window.meowluncher.
const api = window.meowluncher;

const mainEl = document.querySelector('main');
const grid = document.getElementById('grid');
const empty = document.getElementById('empty');
const runningChip = document.getElementById('running-chip');
const toasts = document.getElementById('toasts');
const modal = document.getElementById('modal');
const addForm = document.getElementById('add-form');
const sheetTitle = document.getElementById('sheet-title');
const sheetPreview = document.getElementById('sheet-preview');
const sheetReject = document.getElementById('sheet-reject');
const pvIcon = document.getElementById('pv-icon');
const pvName = document.getElementById('pv-name');
const pvTagline = document.getElementById('pv-tagline');
const pvPath = document.getElementById('pv-path');
const pvManifest = document.getElementById('pv-manifest');
const rejectReason = document.getElementById('reject-reason');
const rejectPath = document.getElementById('reject-path');
const btnAddConfirm = document.getElementById('btn-add-confirm');
const btnPickAgain = document.getElementById('btn-pick-again');
const heroTitle = document.getElementById('hero-title');
const heroSub = document.getElementById('hero-sub');
const brandSub = document.getElementById('brand-sub');
const btnAdd = document.getElementById('btn-add');
const footerHint = document.getElementById('footer-hint');
const installView = document.getElementById('install-view');
const installGrid = document.getElementById('install-grid');
const installEmpty = document.getElementById('install-empty');
const tabs = [...document.querySelectorAll('.tab')];

let apps = [];
let pending = null; // the inspected app waiting in the sheet (null while the sheet shows a rejection)
let addBusy = false;

/* ---------------------------------------------------------------- install meows state */

let view = 'mine'; // 'mine' | 'install'
let catalog = []; // install.json entries (+ inList) from the main process
let avail = {}; // id -> { status: 'checking'|'available'|'unavailable', sizeBytes, error }
let installs = {}; // id -> { phase, percent, received, total }
let notes = {}; // id -> { text, type: 'ok'|'error'|'' } shown under the card

const SVG = {
  folder: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2.2h7.5A2.5 2.5 0 0 1 21 9.7v7.8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z"/></svg>',
  trash: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9.5 7V5.2A1.2 1.2 0 0 1 10.7 4h2.6a1.2 1.2 0 0 1 1.2 1.2V7M6.5 7l.9 11.2A2 2 0 0 0 9.4 20h5.2a2 2 0 0 0 2-1.8L17.5 7M10 11v5M14 11v5"/></svg>',
  cancel: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"/></svg>',
};

function esc(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function initials(name) {
  const words = String(name || '?').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

function formatBytes(n) {
  const bytes = Number(n) || 0;
  if (bytes <= 0) return '';
  if (bytes >= 1048576) return (bytes / 1048576).toFixed(bytes >= 10485760 ? 0 : 1) + ' MB';
  return Math.max(1, Math.round(bytes / 1024)) + ' KB';
}

function statusInfo(a) {
  if (!a.exists) return { text: 'File not found' };
  if (a.running) return { text: 'Running' };
  return { text: 'Not running' };
}

/* ---------------------------------------------------------------- toasts */

function toast(text, type = '') {
  const node = document.createElement('div');
  node.className = 'toast ' + type;
  node.textContent = text;
  toasts.appendChild(node);
  setTimeout(() => {
    node.classList.add('out');
    setTimeout(() => node.remove(), 300);
  }, 2800);
}

/* ---------------------------------------------------------------- cards */

function makeCard(a, index) {
  const card = document.createElement('article');
  card.className = 'card';
  card.dataset.id = a.id;
  card.tabIndex = 0;
  card.setAttribute('role', 'button');
  card.style.setProperty('--accent', a.accent);
  card.style.setProperty('--i', index);
  card.title = a.path || '';

  const icon = a.icon
    ? `<img src="${a.icon}" alt="" draggable="false">`
    : `<span class="letter">${esc(initials(a.name))}</span>`;
  const key = index < 9 ? `<kbd>${index + 1}</kbd>` : '';

  card.innerHTML = `
    <div class="card-head">
      <div class="app-icon">${icon}</div>
      <span class="status-pill"><i class="dot"></i><span class="status-text"></span></span>
    </div>
    <div class="card-body">
      <h2>${esc(a.name)}</h2>
      <p>${esc(a.tagline || a.folder || '')}</p>
    </div>
    <div class="card-foot">
      <button class="launch" type="button" data-act="launch" ${a.exists ? '' : 'disabled'}>
        <span class="launch-label">Open app</span>${key}
      </button>
      <button class="icon-btn" type="button" data-act="folder" title="Open its folder" aria-label="Open its folder">${SVG.folder}</button>
      <button class="icon-btn danger" type="button" data-act="remove" title="Remove from Meowluncher" aria-label="Remove from Meowluncher">${SVG.trash}</button>
    </div>`;

  syncCard(card, a);
  return card;
}

function syncCard(card, a) {
  card.classList.toggle('running', !!a.running && a.exists);
  card.classList.toggle('missing', !a.exists);
  const pill = card.querySelector('.status-pill');
  const text = pill.querySelector('.status-text');
  const next = statusInfo(a);
  if (text.textContent !== next.text) text.textContent = next.text;
  const launch = card.querySelector('.launch');
  launch.disabled = !a.exists;
  card.setAttribute('aria-label', `Open ${a.name}`);
}

function syncAllCards() {
  for (const card of grid.children) {
    const a = apps.find((x) => x.id === card.dataset.id);
    if (a) syncCard(card, a);
  }
  updateRunningChip();
}

function updateRunningChip() {
  const running = apps.filter((a) => a.running && a.exists).length;
  const label = runningChip.querySelector('span');
  runningChip.classList.toggle('on', running > 0);
  const next = running === 0 ? 'Nothing running' : running === 1 ? '1 app running' : `${running} apps running`;
  if (label.textContent !== next) label.textContent = next;
}

function render() {
  grid.innerHTML = '';
  apps.forEach((a, i) => grid.appendChild(makeCard(a, i)));
  empty.hidden = view !== 'mine' || apps.length > 0;
  updateRunningChip();
  syncInstallInList();
}

/* ---------------------------------------------------------------- views (My apps / Install meows) */

function setView(next) {
  view = next === 'install' ? 'install' : 'mine';
  const isInstall = view === 'install';
  grid.hidden = isInstall;
  empty.hidden = isInstall || apps.length > 0;
  installView.hidden = !isInstall;
  heroTitle.textContent = isInstall ? 'Install meows' : 'Welcome back';
  heroSub.textContent = isInstall
    ? 'Download your Meow apps from GitHub straight into a folder you pick.'
    : 'Click any app and it opens right away.';
  runningChip.hidden = isInstall;
  btnAdd.hidden = isInstall;
  brandSub.textContent = isInstall ? 'Install meows' : 'My apps';
  for (const t of tabs) {
    const on = t.dataset.view === view;
    t.classList.toggle('active', on);
    t.setAttribute('aria-selected', on ? 'true' : 'false');
  }
  if (isInstall) {
    footerHint.textContent = 'Installs download from GitHub Releases into a folder you choose, then join My apps';
    if (!catalog.length && !installLoaded) loadInstall();
  } else {
    footerHint.innerHTML = 'Press <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> … to launch apps quickly';
  }
  mainEl.scrollTop = 0;
}

for (const t of tabs) t.addEventListener('click', () => setView(t.dataset.view));

/* ---------------------------------------------------------------- install cards */

let installLoaded = false;

function makeInstallCard(item, index) {
  const card = document.createElement('article');
  card.className = 'card install-card';
  card.dataset.id = item.id;
  card.style.setProperty('--accent', item.accent);
  card.style.setProperty('--i', index);
  card.title = item.repo || '';
  const icon = item.icon
    ? `<img src="${esc(item.icon)}" alt="" draggable="false">`
    : `<span class="letter">${esc(initials(item.name))}</span>`;

  card.innerHTML = `
    <div class="card-head">
      <div class="app-icon">${icon}</div>
      <span class="status-pill install-pill"><i class="dot"></i><span class="pill-text"></span></span>
    </div>
    <div class="card-body">
      <h2>${esc(item.name)}</h2>
      <p>${esc(item.tagline || '')}</p>
      <div class="install-meta">
        <span class="repo" title="${esc(item.repo)}">${esc(item.repo)}</span>
        <span class="size"></span>
        <span class="mini-badge" hidden>In your list</span>
      </div>
    </div>
    <div class="install-msg" hidden></div>
    <div class="progress" hidden><div class="bar"></div></div>
    <div class="card-foot">
      <button class="launch install-btn" type="button" data-act="install"><span class="launch-label">Install</span></button>
      <button class="icon-btn cancel-btn" type="button" data-act="cancel" title="Cancel install" aria-label="Cancel install" hidden>${SVG.cancel}</button>
    </div>`;
  updateInstallCard(item.id, card);
  return card;
}

function updateInstallCard(id, el) {
  const card = el || installGrid.querySelector(`.install-card[data-id="${CSS.escape(id)}"]`);
  const item = catalog.find((c) => c.id === id);
  if (!card || !item) return;

  const a = avail[id] || { status: 'checking' };
  const st = installs[id];
  const note = notes[id];
  const pill = card.querySelector('.install-pill');
  const pillText = card.querySelector('.pill-text');
  const btn = card.querySelector('.install-btn');
  const btnLabel = card.querySelector('.launch-label');
  const cancelBtn = card.querySelector('.cancel-btn');
  const prog = card.querySelector('.progress');
  const bar = card.querySelector('.bar');
  const msg = card.querySelector('.install-msg');
  const size = card.querySelector('.size');
  const badge = card.querySelector('.mini-badge');

  badge.hidden = !item.inList;
  const sizeText = formatBytes(a.sizeBytes) || (item.sizeMB ? `~${item.sizeMB} MB` : '');
  size.textContent = sizeText;

  // status pill: install phase wins, then GitHub availability, then "in your list"
  card.classList.remove('is-installing', 'is-done', 'is-error', 'is-offline', 'is-available');
  let pillClass = '';
  let text = '';
  if (st) {
    card.classList.add('is-installing');
    pillClass = 'busy';
    if (st.phase === 'download') text = st.percent > 0 ? `Downloading ${st.percent}%` : 'Starting download…';
    else if (st.phase === 'extract') text = 'Extracting…';
    else if (st.phase === 'finalize') text = 'Finishing up…';
    else if (st.phase === 'canceling') text = 'Canceling…';
    else text = 'Installing…';
  } else if (a.status === 'checking') {
    text = 'Checking GitHub…';
  } else if (a.status === 'available') {
    card.classList.add('is-available');
    pillClass = 'avail';
    text = 'On GitHub';
  } else {
    card.classList.add('is-offline');
    pillClass = 'off';
    text = 'Not on GitHub yet';
  }
  pill.classList.remove('busy', 'avail', 'off');
  if (pillClass) pill.classList.add(pillClass);
  if (pillText.textContent !== text) pillText.textContent = text;
  pill.title = a.status === 'unavailable' && a.error ? a.error : '';

  // main button
  btn.disabled = !!st || a.status === 'checking' || a.status === 'unavailable';
  let label = 'Install';
  if (st) {
    label = st.phase === 'canceling' ? 'Canceling…' : st.phase === 'download' ? `Downloading ${st.percent || 0}%` : st.phase === 'extract' ? 'Extracting…' : st.phase === 'finalize' ? 'Finishing up…' : 'Installing…';
  } else if (a.status === 'checking') {
    label = 'Checking…';
  } else if (a.status === 'unavailable') {
    label = 'Not available yet';
  } else if (item.inList) {
    label = 'Install again';
  }
  if (btnLabel.textContent !== label) btnLabel.textContent = label;
  btn.classList.toggle('busy', !!st);
  cancelBtn.hidden = !st || st.phase === 'canceling';
  cancelBtn.disabled = !st || st.phase === 'canceling';

  // progress bar
  prog.hidden = !st;
  prog.classList.toggle('indeterminate', !!st && st.phase !== 'download');
  bar.style.width = st && st.phase === 'download' ? Math.max(2, Math.min(100, st.percent || 0)) + '%' : '';

  // message line under the body
  if (note && note.text) {
    msg.hidden = false;
    msg.className = 'install-msg ' + (note.type || '');
    msg.textContent = note.text;
    msg.title = note.text;
  } else {
    msg.hidden = true;
    msg.textContent = '';
    msg.title = '';
  }
}

function syncInstallInList() {
  if (!catalog.length) return;
  let changed = false;
  for (const item of catalog) {
    const inList = apps.some((a) => a.id === item.id);
    if (item.inList !== inList) {
      item.inList = inList;
      changed = true;
    }
    updateInstallCard(item.id);
  }
  return changed;
}

async function loadInstall() {
  installLoaded = true;
  try {
    catalog = (await api.installCatalog()) || [];
  } catch {
    catalog = [];
  }
  installGrid.innerHTML = '';
  catalog.forEach((item, i) => installGrid.appendChild(makeInstallCard(item, i)));
  installEmpty.hidden = catalog.length > 0;
  if (catalog.length) checkAvailability();
}

async function checkAvailability() {
  if (!catalog.length) return;
  for (const item of catalog) {
    if (!avail[item.id]) {
      avail[item.id] = { status: 'checking' };
      updateInstallCard(item.id);
    }
  }
  let res = {};
  try { res = (await api.installCheck()) || {}; } catch { res = {}; }
  for (const item of catalog) {
    const r = res[item.id];
    avail[item.id] = r && r.available
      ? { status: 'available', sizeBytes: r.sizeBytes || 0 }
      : { status: 'unavailable', error: (r && r.error) || 'Not on GitHub yet' };
    updateInstallCard(item.id);
  }
}

async function startInstall(id) {
  const item = catalog.find((c) => c.id === id);
  if (!item || installs[id]) return;
  let chosen = null;
  try {
    chosen = await api.installChooseFolder(id);
  } catch (e) {
    toast((e && e.message) || "Couldn't open the folder picker", 'error');
    return;
  }
  if (!chosen || chosen.canceled) {
    if (chosen && chosen.error) toast(chosen.error, 'error');
    return;
  }
  delete notes[id];
  installs[id] = { phase: 'download', percent: 0, received: 0, total: 0 };
  updateInstallCard(id);

  const res = await api.installRun(id, chosen.parentDir);
  delete installs[id];

  if (res && res.ok) {
    if (res.apps) {
      apps = res.apps;
      render();
    } else {
      syncInstallInList();
    }
    let toastText = `“${res.name}” was installed to the folder you picked`;
    let noteType = 'ok';
    if (res.added) toastText = `“${res.name}” was installed and added to My apps`;
    else if (res.alreadyInList) toastText = `“${res.name}” was installed — it's already in My apps`;
    else if (res.addError) {
      toastText = `“${res.name}” was installed, but it couldn't be added to My apps`;
      noteType = 'error';
    }
    notes[id] = { text: res.addError ? `Installed to ${res.dest} — not added to My apps: ${res.addError}` : `Installed to ${res.dest}`, type: noteType };
    updateInstallCard(id);
    toast(toastText, noteType);
  } else if (res && res.canceled) {
    notes[id] = { text: 'Install canceled — nothing was kept.', type: '' };
    updateInstallCard(id);
    toast('Install canceled', '');
  } else {
    const reason = (res && res.error) || "Couldn't install the app";
    notes[id] = { text: reason, type: 'error' };
    updateInstallCard(id);
    toast(reason, 'error');
  }
}

async function cancelInstall(id) {
  const st = installs[id];
  if (!st || st.phase === 'canceling') return;
  st.phase = 'canceling';
  updateInstallCard(id);
  try { await api.installCancel(); } catch { /* the run call will report the outcome */ }
}

installGrid.addEventListener('click', (e) => {
  const button = e.target.closest('[data-act]');
  if (!button) return;
  const card = button.closest('.install-card');
  const item = card && catalog.find((c) => c.id === card.dataset.id);
  if (!item) return;
  if (button.dataset.act === 'install') startInstall(item.id);
  else if (button.dataset.act === 'cancel') cancelInstall(item.id);
});

api.onInstallProgress((p) => {
  if (!p || !p.id || !installs[p.id]) return;
  const st = installs[p.id];
  if (p.phase === 'done' || p.phase === 'error' || p.phase === 'canceled') return; // the run call's result finishes the card
  if (st.phase === 'canceling' && p.phase !== 'canceled') return;
  st.phase = p.phase;
  if (typeof p.percent === 'number') st.percent = p.percent;
  st.received = p.received || 0;
  st.total = p.total || 0;
  updateInstallCard(p.id);
});

/* ---------------------------------------------------------------- actions */

async function launchCard(a, button) {
  if (!a || button.disabled || button.classList.contains('busy')) return;
  const label = button.querySelector('.launch-label');
  button.classList.add('busy');
  label.textContent = 'Opening…';
  const res = await api.launch(a.id);
  if (!res.ok) {
    button.classList.remove('busy');
    button.querySelector('.launch-label').textContent = 'Open app';
    toast(res.error || "Couldn't open the app", 'error');
    return;
  }
  toast(`Opening “${a.name}”…`, 'ok');
  setTimeout(() => {
    button.classList.remove('busy');
    const l = button.querySelector('.launch-label');
    if (l) l.textContent = 'Open app';
  }, 1400);
  setTimeout(refreshList, 1300);
}

async function revealCard(a) {
  const res = await api.reveal(a.id);
  if (!res.ok) toast(res.error || "Couldn't open the folder", 'error');
}

async function removeCard(a) {
  const res = await api.remove(a.id);
  if (res.canceled) return;
  if (!res.ok) {
    toast(res.error || "Couldn't remove the app", 'error');
    return;
  }
  apps = res.apps;
  render();
  toast(`“${a.name}” was removed from Meowluncher`, 'ok');
}

async function refreshList() {
  apps = await api.list();
  syncAllCards();
  syncInstallInList();
}

function cardFromEvent(e) {
  const card = e.target.closest('.card');
  if (!card) return null;
  return { card, app: apps.find((x) => x.id === card.dataset.id) };
}

grid.addEventListener('click', (e) => {
  const hit = cardFromEvent(e);
  if (!hit || !hit.app) return;
  const button = e.target.closest('[data-act]');
  const act = button ? button.dataset.act : 'launch';
  if (act === 'launch') launchCard(hit.app, hit.card.querySelector('.launch'));
  else if (act === 'folder') revealCard(hit.app);
  else if (act === 'remove') removeCard(hit.app);
});

grid.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  if (e.target.closest('button')) return; // buttons handle their own keys
  const hit = cardFromEvent(e);
  if (!hit || !hit.app) return;
  e.preventDefault();
  launchCard(hit.app, hit.card.querySelector('.launch'));
});

/* ---------------------------------------------------------------- add app sheet */

// The sheet has two faces: the preview of an accepted app (details read from its
// meowluncher.json) and the reason a picked file was rejected.

function showAccepted(res) {
  pending = res;
  sheetTitle.textContent = 'Add this app?';
  sheetReject.hidden = true;
  sheetPreview.hidden = false;
  btnAddConfirm.hidden = false;
  btnAddConfirm.disabled = false;
  pvIcon.style.setProperty('--accent', res.accent || '#7c8cff');
  pvIcon.innerHTML = res.iconDataUrl
    ? `<img src="${esc(res.iconDataUrl)}" alt="" draggable="false">`
    : `<span class="letter">${esc(initials(res.name))}</span>`;
  pvName.textContent = res.name || '';
  pvTagline.textContent = res.tagline || 'No description in its meowluncher.json';
  pvTagline.classList.toggle('none', !res.tagline);
  pvPath.textContent = res.path || '';
  pvPath.title = res.path || '';
  pvManifest.textContent = res.manifest || '';
  pvManifest.title = res.manifest || '';
  addForm.dataset.state = 'accepted';
  btnAddConfirm.focus();
}

function showRejected(res) {
  pending = null;
  sheetTitle.textContent = "Can't add this app";
  sheetPreview.hidden = true;
  sheetReject.hidden = false;
  btnAddConfirm.hidden = true;
  btnAddConfirm.disabled = false;
  rejectReason.textContent = (res && res.reason) || "This app can't be added.";
  rejectPath.textContent = (res && res.path) || '';
  rejectPath.hidden = !(res && res.path);
  addForm.dataset.state = 'rejected';
  btnPickAgain.focus();
}

async function inspectAndShow(filePath) {
  if (!filePath) return;
  const res = await api.inspect(filePath);
  if (res && res.accepted) showAccepted(res);
  else showRejected(res || { path: filePath, reason: "Couldn't check this file." });
  modal.hidden = false;
}

function closeModal() {
  modal.hidden = true;
  pending = null;
}

// Pick a file, check it for its manifest, and show the outcome. `presetPath` skips
// the file dialog (used by tests).
async function startAdd(presetPath) {
  if (addBusy) return;
  addBusy = true;
  try {
    const picked = typeof presetPath === 'string' ? presetPath : await api.pick();
    if (picked) await inspectAndShow(picked);
  } finally {
    addBusy = false;
  }
}

document.getElementById('btn-add').addEventListener('click', () => startAdd());
document.getElementById('btn-cancel').addEventListener('click', closeModal);
btnPickAgain.addEventListener('click', () => startAdd());

modal.addEventListener('mousedown', (e) => {
  if (e.target === modal) closeModal();
});

addForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!pending || btnAddConfirm.disabled) return;
  const appPath = pending.path;
  const appName = pending.name;
  btnAddConfirm.disabled = true;
  const res = await api.add({ path: appPath });
  if (!res.ok) {
    // the manifest may have changed (or the app was added twice) since the preview
    showRejected({ reason: res.error || "Couldn't add the app", path: appPath });
    return;
  }
  pending = null;
  closeModal();
  apps = res.apps;
  render();
  toast(`“${res.added || appName}” was added to your list`, 'ok');
});

/* ---------------------------------------------------------------- window controls + shortcuts */

document.getElementById('btn-min').addEventListener('click', () => api.minimize());
document.getElementById('btn-close').addEventListener('click', () => api.close());

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !modal.hidden) {
    closeModal();
    return;
  }
  if (!modal.hidden || e.ctrlKey || e.altKey || e.metaKey) return;
  const tag = (e.target && e.target.tagName) || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  if (/^[1-9]$/.test(e.key)) {
    if (view !== 'mine') return;
    const a = apps[Number(e.key) - 1];
    if (!a) return;
    const card = grid.querySelector(`.card[data-id="${CSS.escape(a.id)}"]`);
    if (card) launchCard(a, card.querySelector('.launch'));
  }
});

/* ---------------------------------------------------------------- live status from main */

api.onStatus((map) => {
  for (const a of apps) a.running = !!map[a.id];
  syncAllCards();
});

api.onRefreshStatus(refreshList);

// test hook: main sends 'view' to open a view before a screenshot
api.onView((v) => setView(v));

/* ---------------------------------------------------------------- start */

(async function start() {
  apps = await api.list();
  render();
  setView('mine');
  loadInstall();
})();
