# Meowluncher

The home of the Meow apps: open it and it shows MeowCord, MeowTube, MeowLify and MeowNotes — one click (or their number key) opens the app.

It is made for the Meow apps only: each one ships a `meowluncher.json` manifest in its project root, and Meowluncher refuses any app that does not have one (or whose manifest points at a different `.exe`).

**Download:** the ready-to-run build is attached to [Releases](https://github.com/Lucalilo10/Meowluncher/releases) — unzip `Meowluncher-win32-x64.zip` and run `Meowluncher.exe`. It starts with an empty list; add your Meow apps with **Add app** (each app needs its `meowluncher.json`).

## The Meow apps

| App | What it is | Project folder | `meowluncher.json` |
| --- | --- | --- | --- |
| **MeowCord** | Chat, voice & servers with your friends | `D:\Programming\Meowcord` | `exe: "Meowcord.exe"`, `watch.dirs: []` |
| **MeowTube** | Local video library & downloader | `I:\Media\Local youtube ai` | `exe: "Meowtube.exe"`, `watch.names: ["Meowtube.exe", "electron.exe"]` |
| **MeowLify** | Your local music player | `I:\Media\MeowLify` | `exe: "dist/MeowLify-win32-x64/MeowLify.exe"` |
| **MeowNotes** | Quick Markdown notes, one hotkey away | `D:\Programming\MeowNotes` | `exe: "dist/MeowNotes-win32-x64/MeowNotes.exe"` |

Add them with **Add app** — each app is described by its own manifest, so its card shows the right name, icon, colour and running status without editing Meowluncher.

Release notes for the apps themselves live in their own READMEs; see [MeowCord](https://github.com/Lucalilo10/Meowcord), [MeowTube](https://github.com/Lucalilo10/meowtube) and [MeowLify](https://github.com/Lucalilo10/MeowLify).

## Open it

- **`Meowluncher.lnk`** in this folder (also on the Desktop and in the Start Menu) — double-click it
- Or directly: `dist\Meowluncher-win32-x64\Meowluncher.exe`
- Or with `Win+K` — see [Win+K opens Meowluncher](#wink-opens-meowluncher-optional)
- From source: `npm install` once, then `npm start`

If the shortcuts go missing (folder moved, new PC), run `RunMeFirst.bat` (or `npm run shortcuts`) to recreate them.
When `dist\` is missing those shortcuts fall back to `npm start`.

## Win+K opens Meowluncher (optional)

Windows 11 keeps `Win+K` for its Cast flyout. To make `Win+K` open Meowluncher instead — or bring its window back to the front when it is already running — use the small AutoHotkey v2 script in [`tools\MeowluncherWinK.ahk`](tools/MeowluncherWinK.ahk).

Requires [AutoHotkey v2](https://www.autohotkey.com/).

1. Copy `tools\MeowluncherWinK.ahk` into your Startup folder (`Win+R` → `shell:startup`).
2. If your build lives somewhere else, edit `LAUNCHER` at the top of the script so it points at your `Meowluncher.exe`.
3. Run the script once (or sign out and back in). It stays in the tray as an AutoHotkey icon and starts with Windows from now on.

How it works: the script forces AutoHotkey's keyboard hook (`#UseHook True` with `$#k::`), so Windows never receives `Win+K` itself and the Cast flyout does not open. The hotkey just runs `Meowluncher.exe`; Meowluncher is single-instance (`requestSingleInstanceLock`), so launching it again while it is open only restores and focuses the existing window — pressing `Win+K` twice never opens a second copy.

To turn it off, delete the script from the Startup folder (or exit it from its tray icon).

## Folder layout

```
Meowluncher\
├─ Meowluncher.lnk      shortcut to the built exe (made by RunMeFirst.bat / npm run shortcuts)
├─ RunMeFirst.bat       (re)creates the shortcuts: this folder + Desktop + Start Menu
├─ apps.json            your app list — created and updated by the window (not committed: local paths)
├─ package.json         npm scripts: start, build, icon, shortcuts
├─ src\
│  ├─ main.js           main process: reads apps.json, launches apps, watches running status
│  ├─ preload.js        safe bridge between main and the window (window.meowluncher)
│  ├─ renderer\         the window itself: index.html, styles.css, app.js
│  └─ assets\           logo.webp (source picture) + icon.png / icon.ico (generated from it)
├─ tools\
│  ├─ make_icon.py      builds icon.png / icon.ico from src\assets\logo.webp
│  ├─ MeowluncherWinK.ahk  AutoHotkey v2 script: Win+K opens Meowluncher (copy to Startup)
│  ├─ set-icon.js       stamps the icon on the built exe (rcedit)
│  └─ make-shortcuts.ps1 creates Meowluncher.lnk (folder, Desktop, Start Menu)
├─ artifacts\           screenshots used in this README
└─ dist\Meowluncher-win32-x64\   the built app (Meowluncher.exe + resources\app)
```

## What it does

- One card per Meow app with its icon, name, short description and a live **Running** / **Not running** status (checked every 2 seconds)
- Click a card or its **Open app** button (or press its number key `1` `2` `3` `4`) to launch it
- The folder button opens the app's folder, the trash button removes it from Meowluncher only (the app's files are never touched)
- **Add app**: pick an `.exe`, Meowluncher checks that the app ships a `meowluncher.json` manifest (its **pass**) and previews the name, icon and description from it — press **Add to list** to confirm. No manifest, a broken one, or a manifest that points at a different `.exe` → the app is refused and the sheet says why. An app already in the list is refused too. This is what keeps the launcher limited to the Meow apps: apps without a manifest are not accepted.
- One window only — launching Meowluncher again (shortcut, `Win+K`, a second double-click) brings the existing window back to the front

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
- Each of the four Meow apps has its own `meowluncher.json` in its project root, and a "Meowluncher" section in its README explaining its fields:
  - MeowCord (`D:\Programming\Meowcord`) — `exe: "Meowcord.exe"`, `watch.dirs: []`
  - MeowTube (`I:\Media\Local youtube ai`) — `exe: "Meowtube.exe"`, `watch.names: ["Meowtube.exe", "electron.exe"]`
  - MeowLify (`I:\Media\MeowLify`) — `exe: "dist/MeowLify-win32-x64/MeowLify.exe"`
  - MeowNotes (`D:\Programming\MeowNotes`) — `exe: "dist/MeowNotes-win32-x64/MeowNotes.exe"`, `watch.names: ["MeowNotes.exe"]`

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

| Launcher | Adding an app (details read from its `meowluncher.json`) | Refused: no manifest |
| --- | --- | --- |
| ![Meowluncher](artifacts/preview.png) | ![Add app sheet](artifacts/preview-modal.png) | ![Rejected](artifacts/preview-reject.png) |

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
