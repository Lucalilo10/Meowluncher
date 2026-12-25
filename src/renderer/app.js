// Meowluncher renderer: draws the app cards and talks to the main process through window.meowluncher.
const api = window.meowluncher;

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

let apps = [];
let pending = null; // the inspected app waiting in the sheet (null while the sheet shows a rejection)
let addBusy = false;

const SVG = {
  folder: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2.2h7.5A2.5 2.5 0 0 1 21 9.7v7.8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z"/></svg>',
  trash: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9.5 7V5.2A1.2 1.2 0 0 1 10.7 4h2.6a1.2 1.2 0 0 1 1.2 1.2V7M6.5 7l.9 11.2A2 2 0 0 0 9.4 20h5.2a2 2 0 0 0 2-1.8L17.5 7M10 11v5M14 11v5"/></svg>',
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
  empty.hidden = apps.length > 0;
  updateRunningChip();
}

/* ---------------------------------------------------------------- actions */

async function launchCard(a, button) {
  if (!a || button.disabled || button.classList.contains('busy')) return;
  const label = button.querySelector('.launch-label');
  button.classList.add('busy');
  label.textContent = 'Opening…';
  const res = await api.launch(a.id);
  if (!res.ok) {
    button.classList.remove('busy');
    label.textContent = 'Open app';
    toast(res.error || "Couldn't open the app", 'error');
    return;
  }
  toast(`Opening “${a.name}”…`, 'ok');
  setTimeout(() => {
    button.classList.remove('busy');
    label.textContent = 'Open app';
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

/* ---------------------------------------------------------------- start */

(async function start() {
  apps = await api.list();
  render();
})();
