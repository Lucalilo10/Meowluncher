# Meowluncher

The home of the Meow apps: open it and it shows MeowCord, MeowTube, MeowLify, MeowNotes, MeowStats and Meowflix — one click (or their number key) opens the app. Its **Install meows** tab downloads the apps from GitHub Releases straight into a folder you pick.

It is made for the Meow apps only: each one ships a `meowluncher.json` manifest in its project root, and Meowluncher refuses any app that does not have one (or whose manifest points at a different `.exe`).

**Download:** the ready-to-run build is attached to [Releases](https://github.com/Lucalilo10/Meowluncher/releases) — unzip `Meowluncher-win32-x64.zip` and run `Meowluncher.exe`. It starts with an empty list: open **Install meows** to download your apps into a folder you choose, or add them one by one with **Add app** (each app needs its `meowluncher.json`).

## Open it

- **`Meowluncher.lnk`** in this folder (also on the Desktop and in the Start Menu) — double-click it
- Or directly: `dist\Meowluncher-win32-x64\Meowluncher.exe`
- Or with `Win+K` — see [Win+K opens the quick picker](#wink-opens-the-quick-picker-optional)
- From source: `npm install` once, then `npm start`

If the shortcuts go missing (folder moved, new PC), run `RunMeFirst.bat` (or `npm run shortcuts`) to recreate them.
When `dist\` is missing those shortcuts fall back to `npm start`.

## Win+K opens the quick picker (optional)

Windows 11 keeps `Win+K` for its Cast flyout. Instead of the whole Meowluncher window, `Win+K` can pop up a small always-on-top picker: choose a Meow app, it opens and the picker closes right away. It is drawn natively by the AutoHotkey v2 script in [`tools\MeowluncherWinK.ahk`](tools/MeowluncherWinK.ahk) — no Electron start-up — so it appears in a fraction of a second.

![Quick picker](artifacts/preview-quick.png)

Requires [AutoHotkey v2](https://www.autohotkey.com/).

1. Copy `tools\MeowluncherWinK.ahk` into your Startup folder (`Win+R` → `shell:startup`).
2. If your build lives somewhere else, edit `LAUNCHER` at the top of the script so it points at your `Meowluncher.exe`.
3. Run the script once (or sign out and back in). It stays in the tray as an AutoHotkey icon and starts with Windows from now on.

How to use the picker:

- `Up` / `Down` and `Enter`, a number key `1`–`9` (the number on the right of each row), or the mouse (hover to select, click to open) — the app starts and the picker closes
- `Esc`, `Win+K` again, or clicking another window closes it without opening anything
- It is always on top and opens near the top of the screen the mouse is on

How it works: the script forces AutoHotkey's keyboard hook (`#UseHook True` with `$#k::`), so Windows never receives `Win+K` itself and the Cast flyout does not open. The list comes from `quick-apps.tsv` next to `apps.json` — a small tab-separated file (name, exe, folder, icon, accent) that Meowluncher writes every time it loads or saves the app list. When that file is missing or older than `apps.json` (for example right after editing the list by hand), `Win+K` opens the full Meowluncher window instead, which writes it again when it starts.

To turn it off, delete the script from the Startup folder (or exit it from its tray icon).

## Folder layout

```
Meowluncher\
├─ Meowluncher.lnk      shortcut to the built exe (made by RunMeFirst.bat / npm run shortcuts)
├─ RunMeFirst.bat       (re)creates the shortcuts: this folder + Desktop + Start Menu
├─ apps.json            your app list — created and updated by the window (not committed: local paths)
├─ quick-apps.tsv       copy of the list for the Win+K quick picker — rewritten with apps.json (local)
├─ install.json         catalog for the Install meows tab: GitHub repo, release asset, folder, icon, size
├─ package.json         npm scripts: start, build, icon, shortcuts
├─ src\
│  ├─ main.js           main process: reads apps.json, launches apps, watches running status, installs from GitHub
│  ├─ preload.js        safe bridge between main and the window (window.meowluncher)
│  ├─ renderer\         the window itself: index.html, styles.css, app.js
│  └─ assets\           logo.webp (source picture) + icon.png / icon.ico (generated from it)
│     └─ install\       card icons for the Install meows tab (one PNG per app)
├─ tools\
│  ├─ make_icon.py      builds icon.png / icon.ico from src\assets\logo.webp
│  ├─ MeowluncherWinK.ahk  AutoHotkey v2 script: Win+K opens the quick picker (copy to Startup)
│  ├─ set-icon.js       stamps the icon on the built exe (rcedit)
│  └─ make-shortcuts.ps1 creates Meowluncher.lnk (folder, Desktop, Start Menu)
├─ artifacts\           screenshots used in this README
└─ dist\Meowluncher-win32-x64\   the built app (Meowluncher.exe + resources\app)
```

## What it does

- Two tabs in the header: **My apps** (your list) and **Install meows** (downloads your apps from GitHub Releases into a folder you pick — see [Install meows](#install-meows-download-your-apps-from-github))
- One card per Meow app with its icon, name, short description and a live **Running** / **Not running** status (checked every 2 seconds)
- Click a card or its **Open app** button (or press its number key `1` `2` `3` `4`) to launch it
- The folder button opens the app's folder, the trash button removes it from Meowluncher only (the app's files are never touched)
- **Add app**: pick an `.exe`, Meowluncher checks that the app ships a `meowluncher.json` manifest (its **pass**) and previews the name, icon and description from it — press **Add to list** to confirm. No manifest, a broken one, or a manifest that points at a different `.exe` → the app is refused and the sheet says why. An app already in the list is refused too. This is what keeps the launcher limited to the Meow apps: apps without a manifest are not accepted.
- One window only — launching Meowluncher again (shortcut, a second double-click) brings the existing window back to the front
- With `Win+K` (the optional AutoHotkey script) a small always-on-top quick picker opens instead; see [Win+K opens the quick picker](#wink-opens-the-quick-picker-optional)

## Install meows (download your apps from GitHub)

The **Install meows** tab lists every app from `install.json` with its icon, name, description, GitHub repo and size. Each card shows whether the release asset is really on GitHub (**On GitHub** / **Not on GitHub yet**, checked with a tiny `Range: bytes=0-0` request to `releases/latest/download/<asset>`) and an **In your list** badge when the app is already in My apps.

Press **Install**:

1. A folder picker opens (it remembers the last folder you used in `%APPDATA%\Meowluncher\install-prefs.json`). The app goes into a subfolder of the folder you pick: `<picked folder>\<folder from install.json>` (for example `D:\Apps` → `D:\Apps\MeowStats`). If that subfolder already exists and has files, Meowluncher asks **Install anyway / Cancel** first.
2. The release asset is downloaded from `https://github.com/<owner>/<repo>/releases/latest/download/<asset>` into `%TEMP%\Meowluncher-install\…`, with progress on the card. **Cancel** stops the download and removes the folder Meowluncher created.
3. `kind: "zip"` → the zip is extracted with Windows' built-in `tar.exe` (PowerShell `Expand-Archive` as fallback), and the `meowluncher.json` inside it (up to 3 folders deep) is the app's pass and details, exactly like Add app. `kind: "exe"` → the single exe is copied and the `manifest` from `install.json` is written next to it as `meowluncher.json`.
4. The app is added to **My apps** automatically (its manifest id is used, so the same app never appears twice). If it is already in the list, only the files are installed.

Releases used by the catalog:

| App | GitHub repo | Release asset | `kind` |
| --- | --- | --- | --- |
| MeowCord | [Lucalilo10/Meowcord](https://github.com/Lucalilo10/Meowcord/releases) | `Meowcord.exe` (v3.2.0) | `exe` + `manifest` from `install.json` |
| MeowTube | [Lucalilo10/meowtube](https://github.com/Lucalilo10/meowtube/releases) | `MeowTube-win32-x64.zip` (v1.0.0) | `zip` (portable build; downloads still need Node.js, ffmpeg and yt-dlp) |
| MeowLify | [Lucalilo10/MeowLify](https://github.com/Lucalilo10/MeowLify/releases) | `MeowLify-win32-x64.zip` (v1.0.0) | `zip` |
| MeowNotes | [Lucalilo10/MeowNotes](https://github.com/Lucalilo10/MeowNotes/releases) | `MeowNotes-win32-x64.zip` (v1.0.0) | `zip` |
| MeowStats | [Lucalilo10/MeowStats](https://github.com/Lucalilo10/MeowStats/releases) | `MeowStats-win32-x64.zip` (v1.0.0) | `zip` |
| Meowluncher | [Lucalilo10/Meowluncher](https://github.com/Lucalilo10/Meowluncher/releases) | `Meowluncher-win32-x64.zip` (v1.3.0) | `zip` |
| Meowflix | [Lucalilo10/Meowflix](https://github.com/Lucalilo10/Meowflix/releases) | `Meowflix-win32-x64.zip` (v1.0.0) | `zip` |

`install.json` (next to `apps.json`, in the project root and inside the built app):

| Field | Meaning |
| --- | --- |
| `owner` | GitHub user or org that owns the repos |
| `apps[].id` | Must match the app's manifest `id` — used for the *In your list* badge and to avoid adding it twice |
| `apps[].name` / `tagline` / `accent` | Card text and colour |
| `apps[].repo` | Repository name under `owner` |
| `apps[].asset` | Exact file name of the release asset |
| `apps[].kind` | `"zip"` (asset is a zip with the app folder + its `meowluncher.json` inside) or `"exe"` (asset is one exe) |
| `apps[].folder` | Folder name created inside the folder the user picks |
| `apps[].icon` | Card icon, relative to `src\assets` (e.g. `install/meowstats.png`) |
| `apps[].sizeMB` | Approximate download size (the real size is read from GitHub when available) |
| `apps[].exe` + `apps[].manifest` | Only for `kind: "exe"`: the exe name and the `meowluncher.json` to write next to it |

Release zips are built from each app's `dist\<App>-win32-x64` folder with a self-contained `meowluncher.json` added at the top of that folder (its `exe`, `icon` and `watch` point at files inside the folder), so the downloaded app works from wherever the user installed it.

## Manifests: `meowluncher.json` (the pass + the card details)

Every Meow app has a `meowluncher.json` in its project root (the folder the app's `.exe` was picked from, or up to 4 folders above it). The launcher does two things with it:

1. **Pass** — without a valid manifest whose `exe` is exactly the file you picked, the app is refused. Only apps built for the Meow collection ship one.
2. **Details** — name, tagline, icon, accent colour and running-detection (`watch`) are read from the manifest, so each app describes itself; you edit the manifest in the app's folder, not `apps.json`.

```json
{
  "meowluncher": 1,
  "id": "meowtube",
  "name": "MeowTube",
  "tagline": "Local video library & downloader",
  "exe": "Meowtube.exe",
  "icon": "data/mikuicon.ico",
  "accent": "#ff5d6c",
  "watch": { "names": ["Meowtube.exe", "electron.exe"] }
}
```

| Field | Required | Meaning |
| --- | --- | --- |
| `meowluncher` | yes | Manifest version — any truthy value (`1`) marks the file as a Meowluncher manifest |
| `name` | yes | Card title |
| `exe` | yes | The file the launcher opens; relative to the manifest's folder (absolute paths also work) |
| `tagline` | no | Short description under the name |
| `icon` | no | `.ico` / `.png` / `.jpg` / `.webp`, relative to the manifest's folder; empty or missing file falls back to the exe's own icon |
| `accent` | no | Card colour `#rrggbb` |
| `id` | no | Stable app id (used when it is free, otherwise one is generated) |
| `cwd` | no | Working folder when launching (relative) — defaults to the exe's folder |
| `watch.names` | no | Process names that mean "running" (`.exe` optional). Without it the card never shows *Running* |
| `watch.dirs` | no | Folders those processes must be started from, relative to the manifest's folder. Omitted → the exe's folder; `[]` → any folder; `["."]` → the manifest's folder |

Rules the launcher follows when you pick a file:

- Search order: the picked file's folder, then each parent folder, up to 4 levels. The **first** `meowluncher.json` found is the one used.
- The manifest's `exe` (resolved against the manifest's folder) must be the picked file, otherwise the app is refused (`its meowluncher.json opens “X.exe” instead`).
- A manifest that is not valid JSON, or lacks `meowluncher`, `name` or `exe`, refuses the app (`its meowluncher.json is invalid or incomplete`).
- Picking a `meowluncher.json` itself works too — its `exe` is what gets checked.
- An app whose `exe` path or manifest path is already in the list is refused as a duplicate.
- Each Meow app has its own `meowluncher.json` in its project root, and a "Meowluncher" section in its README explaining its fields:
  - MeowCord (`D:\Programming\Meowcord`) — `exe: "Meowcord.exe"`, `watch.dirs: []`
  - MeowTube (`I:\Media\Local youtube ai`) — `exe: "Meowtube.exe"`, `watch.names: ["Meowtube.exe", "electron.exe"]`
  - MeowLify (`I:\Media\MeowLify`) — `exe: "dist/MeowLify-win32-x64/MeowLify.exe"`
  - MeowNotes (`D:\Programming\MeowNotes`) — `exe: "dist/MeowNotes-win32-x64/MeowNotes.exe"`, `watch.names: ["MeowNotes.exe"]`
  - Meowflix (`D:\Programming\Meowflix`) — `exe: "dist/Meowflix-win32-x64/Meowflix.exe"`, `watch.names: ["Meowflix.exe"]`

Example: MeowTube starts through `Meowtube.exe`, which opens `electron.exe` from its own folder, so its `watch` lists both names and leaves `dirs` out (→ the exe's folder). MeowCord unpacks itself and runs from `%LOCALAPPDATA%\Meowcord\app-<version>\`, so its `watch.dirs` is `[]` (any folder).

## The app list: `apps.json`

One file in the project root — the launcher keeps it up to date when you add or remove a Meow app:

| Field | Meaning |
| --- | --- |
| `id` | Stable id (keyboard order follows the list order) |
| `name` | Name shown on the card (refreshed from the manifest when there is one) |
| `tagline` | Short description (refreshed from the manifest) |
| `path` | File to open |
| `cwd` | Working folder (matters for apps that read files next to them) |
| `icon` | Icon path (`.ico` / `.png`) — when empty the file's own icon is used |
| `accent` | Card colour, `#rrggbb` |
| `watch` | How to detect that the app is running: `names` (process names) and `dirs` (only count processes from these folders; empty = any folder) |
| `manifest` | Path to the app's `meowluncher.json` |

When an entry has `manifest`, the launcher re-reads that file every time it starts and refreshes `name`, `tagline`, `path`, `cwd`, `icon`, `accent` and `watch` from it (if the manifest is gone or broken, the values stored in `apps.json` are kept). So the normal way to change a card is to edit the app's `meowluncher.json`; you only need `apps.json` to remove an entry by hand.

The built exe reads its own copy of the list at `dist\Meowluncher-win32-x64\resources\app\apps.json` (an app's manifest itself stays in the app's folder). Running `npm run build` copies the root `apps.json` there again; if you only use the UI or hand-edit the list, edit the one the exe actually reads (or edit the root one and rebuild).

## Screenshots

| Launcher | Quick picker (`Win+K`) | Install meows | Adding an app (details read from its `meowluncher.json`) | Refused: no manifest |
| --- | --- | --- | --- | --- |
| ![Meowluncher](artifacts/preview.png) | ![Quick picker](artifacts/preview-quick.png) | ![Install meows](artifacts/preview-install.png) | ![Add app sheet](artifacts/preview-modal.png) | ![Rejected](artifacts/preview-reject.png) |

## The logo

`src\assets\logo.webp` is the source picture. `src\assets\icon.png` and `icon.ico` (window, taskbar, exe, shortcuts) are generated from it:

```bash
npm run icon     # needs Python + Pillow; crop/focus settings are at the top of tools/make_icon.py
```

## Commands

```bash
npm start            # run from source
npm run build        # build dist\Meowluncher-win32-x64\Meowluncher.exe
npm run shortcuts    # (re)create Meowluncher.lnk in this folder + Desktop + Start Menu
npm run icon         # regenerate the icons from src\assets\logo.webp
```
