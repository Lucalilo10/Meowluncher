#Requires AutoHotkey v2.0
#SingleInstance Force

; Win+K -> open Meowluncher (or bring its window back to the front)
; instead of the Windows Cast flyout.
;
; The keyboard hook is forced so Windows never receives Win+K itself,
; which is what stops the Cast flyout from opening. Meowluncher is a
; single-instance app, so launching it again while it is open just
; restores and focuses the existing window.

LAUNCHER := "D:\Programming\Meowluncher\dist\Meowluncher-win32-x64\Meowluncher.exe"

#UseHook True

$#k::OpenMeowluncher()

OpenMeowluncher() {
    global LAUNCHER
    if !FileExist(LAUNCHER) {
        TrayTip("Meowluncher.exe was not found:`n" LAUNCHER, "Win+K", 3)
        return
    }
    try {
        Run('"' LAUNCHER '"')
    } catch as e {
        TrayTip("Could not start Meowluncher:`n" e.Message, "Win+K", 3)
    }
}
