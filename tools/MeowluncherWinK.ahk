#Requires AutoHotkey v2.0
#SingleInstance Force

; Win+K -> small always-on-top quick picker: choose a Meow app, it opens and the
; picker closes right away. Esc (or clicking elsewhere) closes it without opening
; anything.
;
; The popup is drawn natively by AutoHotkey (no Electron start-up), so it appears
; instantly. Its list comes from quick-apps.tsv, a small tab-separated file that
; Meowluncher writes next to apps.json every time it loads or saves the app list.
;
; Keys: Up/Down + Enter, 1..9 (the number shown on each row), Esc to close.
; The mouse works too: hover to select, click to open.

LAUNCHER := "D:\Programming\Meowluncher\dist\Meowluncher-win32-x64\Meowluncher.exe"

#UseHook True

; Look and feel (pixels at 100% scaling; everything is scaled by the screen DPI).
QUICK_W        := 372
QUICK_ROW_H    := 46
QUICK_HEADER_H := 34
QUICK_PAD_B    := 10

global quickGui := 0
global quickRows := []
global quickSel := 0
global quickScale := 1.0
global quickReady := false
global quickOpenX := 0
global quickOpenY := 0
global gdipToken := 0
global testTsv := EnvGet("MEOWLUNCHER_QUICK_TSV") ; tests can point the picker at another list

if (EnvGet("MEOWLUNCHER_QUICK_SHOW") = "1")
    SetTimer(() => ShowQuick(), -150)

$#k::ToggleQuick()

; ---------------------------------------------------------------- app list

QuickPaths() {
    global LAUNCHER, testTsv
    dir := ""
    SplitPath(LAUNCHER, , &dir)
    appDir := dir "\resources\app"
    tsv := testTsv != "" ? testTsv : appDir "\quick-apps.tsv"
    return { tsv: tsv, json: appDir "\apps.json" }
}

ReadQuickRows() {
    global testTsv
    rows := []
    paths := QuickPaths()
    if !FileExist(paths.tsv)
        return rows
    ; If apps.json was changed by hand after the list was written, let the full
    ; launcher reload (it rewrites the quick list when it starts) instead of
    ; showing a stale picker.
    if (testTsv = "" && FileExist(paths.json)) {
        try {
            if (FileGetTime(paths.json, "M") > FileGetTime(paths.tsv, "M"))
                return 0
        }
    }
    try text := FileRead(paths.tsv, "UTF-8")
    catch
        return rows
    for line in StrSplit(text, "`n", "`r") {
        if (line = "" || SubStr(line, 1, 1) = "#")
            continue
        f := StrSplit(line, "`t")
        if (f.Length < 5 || f[1] = "" || f[2] = "")
            continue
        rows.Push({ name: f[1], path: f[2], cwd: f[3], icon: f[4], accent: f[5] })
    }
    return rows
}

; ---------------------------------------------------------------- open / close

RunLauncher() {
    global LAUNCHER
    if !FileExist(LAUNCHER) {
        TrayTip("Meowluncher.exe was not found:`n" LAUNCHER, "Win+K", 3)
        return
    }
    try Run('"' LAUNCHER '"')
    catch as e
        TrayTip("Could not start Meowluncher:`n" e.Message, "Win+K", 3)
}

ToggleQuick() {
    global quickGui
    if IsObject(quickGui)
        CloseQuick()
    else
        ShowQuick()
}

ShowQuick() {
    global quickGui, quickRows, quickSel, quickScale, quickReady, quickOpenX, quickOpenY
    global QUICK_W, QUICK_ROW_H, QUICK_HEADER_H, QUICK_PAD_B, gdipToken

    if IsObject(quickGui)
        CloseQuick()

    rows := ReadQuickRows()
    ; No quick list yet (or the app list was edited by hand): fall back to the
    ; full Meowluncher window, which writes the quick list again when it starts.
    if !IsObject(rows) || rows.Length = 0 {
        RunLauncher()
        return
    }
    quickRows := rows
    quickSel := 0
    quickReady := false

    if !gdipToken
        StartGdip()

    g := Gui("-Caption +AlwaysOnTop +ToolWindow", "Meowluncher Quick")
    g.BackColor := "0d0b1a"
    g.MarginX := 0
    g.MarginY := 0
    g.Show("w" QUICK_W " h" (QUICK_HEADER_H + rows.Length * QUICK_ROW_H + QUICK_PAD_B) " Hide")
    hwnd := g.Hwnd
    quickGui := g

    ; scale for the display's DPI
    dpi := 96
    try dpi := DllCall("GetDpiForWindow", "ptr", hwnd, "uint")
    if (dpi < 96)
        dpi := A_ScreenDPI
    quickScale := dpi / 96

    w := Round(QUICK_W * quickScale)
    h := Round((QUICK_HEADER_H + rows.Length * QUICK_ROW_H + QUICK_PAD_B) * quickScale)

    ; place it near the top of the work area of the monitor the mouse is on
    x := (A_ScreenWidth - w) // 2
    y := Round(A_ScreenHeight * 0.17)
    DllCall("GetCursorPos", "ptr", pt := Buffer(8, 0))
    mx := NumGet(pt, 0, "int"), my := NumGet(pt, 4, "int")
    quickOpenX := mx, quickOpenY := my ; hover starts working once the mouse really moves
    mon := DllCall("MonitorFromPoint", "int64", (my << 32) | (mx & 0xFFFFFFFF), "uint", 2, "ptr") ; MONITOR_DEFAULTTONEAREST
    if mon {
        mi := Buffer(40, 0)
        NumPut("uint", 40, mi, 0)
        if DllCall("GetMonitorInfoW", "ptr", mon, "ptr", mi) {
            rl := NumGet(mi, 20, "int"), rt := NumGet(mi, 24, "int")
            rr := NumGet(mi, 28, "int"), rb := NumGet(mi, 32, "int")
            x := rl + ((rr - rl) - w) // 2
            y := rt + Round((rb - rt) * 0.17)
        }
    }
    DllCall("SetWindowPos", "ptr", hwnd, "ptr", 0, "int", x, "int", y, "int", w, "int", h, "uint", 0x14) ; NOZORDER|NOACTIVATE

    StyleQuickWindow(hwnd)

    g.OnEvent("Close", OnQuickClose)
    g.Show()
    WinActivate("ahk_id " hwnd)
    quickReady := true
    RepaintQuick()
}

StyleQuickWindow(hwnd) {
    ; rounded corners + subtle border + dark frame (Windows 11; harmless if unsupported)
    try {
        pref := Buffer(4, 0)
        NumPut("int", 2, pref, 0) ; DWMWCP_ROUND
        DllCall("dwmapi\DwmSetWindowAttribute", "ptr", hwnd, "uint", 33, "ptr", pref, "uint", 4)
        border := Buffer(4, 0)
        NumPut("uint", 0x0040242a, border, 0) ; #2a2440 as COLORREF (0x00BBGGRR)
        DllCall("dwmapi\DwmSetWindowAttribute", "ptr", hwnd, "uint", 34, "ptr", border, "uint", 4)
        dark := Buffer(4, 0)
        NumPut("int", 1, dark, 0)
        DllCall("dwmapi\DwmSetWindowAttribute", "ptr", hwnd, "uint", 20, "ptr", dark, "uint", 4)
    }
}

OnQuickClose(*) {
    global quickGui, quickReady
    quickReady := false
    ; the window is closing - just forget it
    quickGui := 0
}

CloseQuick() {
    global quickGui, quickReady
    quickReady := false
    if IsObject(quickGui) {
        g := quickGui
        quickGui := 0
        try g.Destroy()
    }
}

; ---------------------------------------------------------------- choosing

SelectQuick(i) {
    global quickGui, quickSel, quickRows
    if !IsObject(quickGui) || quickRows.Length = 0
        return
    i := Mod(i + quickRows.Length, quickRows.Length)
    if (i = quickSel)
        return
    quickSel := i
    RepaintQuick()
}

LaunchQuick(i) {
    global quickRows
    if (i < 0 || i >= quickRows.Length)
        return
    row := quickRows[i + 1]
    CloseQuick()
    LaunchRow(row)
}

LaunchRow(row) {
    if (row.path = "" || !FileExist(row.path)) {
        TrayTip("The app was not found:`n" row.path, "Meowluncher", 3)
        return
    }
    try {
        if (row.cwd != "" && DirExist(row.cwd))
            Run('"' row.path '"', row.cwd)
        else
            Run('"' row.path '"')
    } catch as e {
        TrayTip("Could not open " row.name ":`n" e.Message, "Meowluncher", 3)
    }
}

RowAt(y) {
    global quickRows, quickScale
    global QUICK_HEADER_H, QUICK_ROW_H
    local py := y / quickScale
    if (py < QUICK_HEADER_H - 2)
        return -1
    i := Floor((py - QUICK_HEADER_H) / QUICK_ROW_H)
    if (i < 0 || i >= quickRows.Length)
        return -1
    return i
}

OnQuickMessage(wParam, lParam, msg, hwnd) {
    global quickGui, quickRows, quickSel, quickReady, quickOpenX, quickOpenY
    if !IsObject(quickGui) || hwnd != quickGui.Hwnd
        return
    switch msg {
        case 0x0100: ; WM_KEYDOWN
            n := quickRows.Length
            switch wParam {
                case 0x26: ; Up
                    SelectQuick(quickSel - 1)
                    return 1
                case 0x28: ; Down
                    SelectQuick(quickSel + 1)
                    return 1
                case 0x0D, 0x20: ; Enter / Space
                    LaunchQuick(quickSel)
                    return 1
                case 0x1B: ; Esc
                    CloseQuick()
                    return 1
            }
            if (wParam >= 0x31 && wParam <= 0x39) { ; 1..9
                LaunchQuick(wParam - 0x31)
                return 1
            }
            if (wParam >= 0x61 && wParam <= 0x69) { ; numpad 1..9
                LaunchQuick(wParam - 0x61)
                return 1
            }
        case 0x0200: ; WM_MOUSEMOVE
            ; ignore the synthetic move Windows sends when the popup appears under
            ; a still cursor, so the first row stays selected until the mouse moves
            DllCall("GetCursorPos", "ptr", pt := Buffer(8, 0))
            if (Abs(NumGet(pt, 0, "int") - quickOpenX) <= 2 && Abs(NumGet(pt, 4, "int") - quickOpenY) <= 2)
                return 0
            i := RowAt((lParam >> 16) & 0xFFFF)
            if (i >= 0)
                SelectQuick(i)
            return 0
        case 0x0201: ; WM_LBUTTONDOWN
            i := RowAt((lParam >> 16) & 0xFFFF)
            if (i >= 0)
                LaunchQuick(i)
            else
                CloseQuick()
            return 0
        case 0x0202: ; WM_LBUTTONUP (already handled on down)
            return 0
        case 0x0006: ; WM_ACTIVATE
            ; clicking another window (or Alt+Tab) closes the picker
            if ((wParam & 0xFFFF) = 0 && quickReady)
                CloseQuick()
            return 0
        case 0x0014: ; WM_ERASEBKGND - we paint everything ourselves
            return 1
        case 0x000F: ; WM_PAINT
            PaintQuick(hwnd)
            return 1
    }
}

OnMessage(0x0100, OnQuickMessage)
OnMessage(0x0200, OnQuickMessage)
OnMessage(0x0201, OnQuickMessage)
OnMessage(0x0202, OnQuickMessage)
OnMessage(0x0006, OnQuickMessage)
OnMessage(0x0014, OnQuickMessage)
OnMessage(0x000F, OnQuickMessage)

; ---------------------------------------------------------------- drawing

StartGdip() {
    global gdipToken
    si := Buffer(24, 0)
    NumPut("uint", 1, si, 0) ; GdiplusVersion
    DllCall("gdiplus\GdiplusStartup", "ptr*", &tok := 0, "ptr", si, "ptr", 0)
    gdipToken := tok
}
OnExit((*) => StopGdip())
StopGdip() {
    global gdipToken
    if gdipToken {
        try DllCall("gdiplus\GdiplusShutdown", "ptr", gdipToken)
        gdipToken := 0
    }
}

RepaintQuick() {
    global quickGui
    if IsObject(quickGui)
        DllCall("InvalidateRect", "ptr", quickGui.Hwnd, "ptr", 0, "int", 1)
}

; COLORREF (0x00BBGGRR) from red/green/blue
CRef(r, g, b) => (r & 0xFF) | ((g & 0xFF) << 8) | ((b & 0xFF) << 16)

; ARGB (0xAARRGGBB) from red/green/blue
ARGB(r, g, b, a := 255) => ((a & 0xFF) << 24) | ((r & 0xFF) << 16) | ((g & 0xFF) << 8) | (b & 0xFF)

HexToRgb(hex, &r, &g, &b) {
    r := 0x7c, g := 0x8c, b := 0xff
    if (StrLen(hex) = 7 && SubStr(hex, 1, 1) = "#") {
        try {
            r := Integer("0x" SubStr(hex, 2, 2))
            g := Integer("0x" SubStr(hex, 4, 2))
            b := Integer("0x" SubStr(hex, 6, 2))
        }
    }
}

MakeFont(px, weight) {
    ; negative height = character height (in pixels at 96 DPI, scaled by caller)
    return DllCall("CreateFontW", "int", -Round(px), "int", 0, "int", 0, "int", 0, "int", weight,
        "uint", 0, "uint", 0, "uint", 0, "uint", 1, "uint", 0, "uint", 0, "uint", 5, "uint", 0, "wstr", "Segoe UI", "ptr")
}

AddRoundRect(path, x, y, w, h, r) {
    d := r * 2
    DllCall("gdiplus\GdipAddPathArc", "ptr", path, "float", x, "float", y, "float", d, "float", d, "float", 180, "float", 90)
    DllCall("gdiplus\GdipAddPathArc", "ptr", path, "float", x + w - d, "float", y, "float", d, "float", d, "float", 270, "float", 90)
    DllCall("gdiplus\GdipAddPathArc", "ptr", path, "float", x + w - d, "float", y + h - d, "float", d, "float", d, "float", 0, "float", 90)
    DllCall("gdiplus\GdipAddPathArc", "ptr", path, "float", x, "float", y + h - d, "float", d, "float", d, "float", 90, "float", 90)
    DllCall("gdiplus\GdipClosePathFigure", "ptr", path)
}

FillRoundRect(hdc, x, y, w, h, r, argb) {
    DllCall("gdiplus\GdipCreateFromHDC", "ptr", hdc, "ptr*", &gr := 0)
    DllCall("gdiplus\GdipSetSmoothingMode", "ptr", gr, "int", 4) ; AntiAlias
    DllCall("gdiplus\GdipSetPixelOffsetMode", "ptr", gr, "int", 2) ; Half
    DllCall("gdiplus\GdipCreatePath", "int", 0, "ptr*", &path := 0)
    AddRoundRect(path, x, y, w, h, r)
    DllCall("gdiplus\GdipCreateSolidFill", "uint", argb, "ptr*", &brush := 0)
    DllCall("gdiplus\GdipFillPath", "ptr", gr, "ptr", brush, "ptr", path)
    DllCall("gdiplus\GdipDeleteBrush", "ptr", brush)
    DllCall("gdiplus\GdipDeletePath", "ptr", path)
    DllCall("gdiplus\GdipDeleteGraphics", "ptr", gr)
}

LoadRowIcon(row, px) {
    if (row.icon != "" && FileExist(row.icon)) {
        h := DllCall("LoadImageW", "ptr", 0, "wstr", row.icon, "uint", 1, "int", px, "int", px, "uint", 0x10, "ptr") ; IMAGE_ICON, LR_LOADFROMFILE
        if h
            return h
    }
    if (row.path != "" && FileExist(row.path)) {
        DllCall("shell32\ExtractIconExW", "wstr", row.path, "int", 0, "ptr*", &hLarge := 0, "ptr*", 0, "uint", 1)
        if hLarge
            return hLarge
    }
    return 0
}

PaintQuick(hwnd) {
    global quickRows, quickSel, quickScale
    global QUICK_W, QUICK_ROW_H, QUICK_HEADER_H, QUICK_PAD_B

    ps := Buffer(72, 0)
    hdc := DllCall("BeginPaint", "ptr", hwnd, "ptr", ps, "ptr")
    if !hdc
        return

    rc := Buffer(16, 0)
    DllCall("GetClientRect", "ptr", hwnd, "ptr", rc)
    cw := NumGet(rc, 8, "int"), ch := NumGet(rc, 12, "int")
    s := quickScale

    ; --- draw into an off-screen bitmap, then copy it over in one go (no flicker)
    hdcMem := DllCall("CreateCompatibleDC", "ptr", hdc, "ptr")
    hbm := DllCall("CreateCompatibleBitmap", "ptr", hdc, "int", cw, "int", ch, "ptr")
    oldBmp := DllCall("SelectObject", "ptr", hdcMem, "ptr", hbm, "ptr")

    ; background
    bgBrush := DllCall("CreateSolidBrush", "uint", CRef(0x0d, 0x0b, 0x1a), "ptr")
    DllCall("FillRect", "ptr", hdcMem, "ptr", rc, "ptr", bgBrush)
    DllCall("DeleteObject", "ptr", bgBrush)
    DllCall("SetBkMode", "ptr", hdcMem, "int", 1) ; TRANSPARENT

    ; fonts
    fHeader := MakeFont(12.5 * s, 600)
    fHint   := MakeFont(11.5 * s, 400)
    fName   := MakeFont(14.5 * s, 500)
    fNameSel := MakeFont(14.5 * s, 700)
    fNum    := MakeFont(12.5 * s, 600)
    oldFont := DllCall("SelectObject", "ptr", hdcMem, "ptr", fName, "ptr")

    ; --- header
    hdrRect := Buffer(16, 0)
    NumPut("int", Round(18 * s), "int", 0, "int", Round(160 * s), "int", Round(QUICK_HEADER_H * s), hdrRect)
    DllCall("SetTextColor", "ptr", hdcMem, "uint", CRef(0xa8, 0xa2, 0xc6))
    DllCall("SelectObject", "ptr", hdcMem, "ptr", fHeader, "ptr")
    DllCall("DrawTextW", "ptr", hdcMem, "wstr", "Meowluncher", "int", -1, "ptr", hdrRect, "uint", 0x20 | 0x4 | 0x8000) ; LEFT|VCENTER|SINGLELINE

    hintRect := Buffer(16, 0)
    NumPut("int", Round((QUICK_W - 200) * s), "int", 0, "int", Round((QUICK_W - 18) * s), "int", Round(QUICK_HEADER_H * s), hintRect)
    DllCall("SetTextColor", "ptr", hdcMem, "uint", CRef(0x6f, 0x69, 0x90))
    DllCall("SelectObject", "ptr", hdcMem, "ptr", fHint, "ptr")
    DllCall("DrawTextW", "ptr", hdcMem, "wstr", "Esc to close", "int", -1, "ptr", hintRect, "uint", 0x2 | 0x4 | 0x8000 | 0x4000) ; RIGHT|VCENTER|SINGLELINE|END_ELLIPSIS

    ; --- rows
    loop quickRows.Length {
        i := A_Index - 1
        row := quickRows[i + 1]
        top := Round((QUICK_HEADER_H + i * QUICK_ROW_H) * s)
        rowH := Round(QUICK_ROW_H * s)
        sel := (i = quickSel)

        ar := 0, ag := 0, ab := 0
        HexToRgb(row.accent, &ar, &ag, &ab)
        if sel {
            FillRoundRect(hdcMem, Round(8 * s), top + Round(3 * s), cw - Round(16 * s), rowH - Round(6 * s), Round(11 * s), ARGB(ar, ag, ab, 255))
        }

        ; icon
        iconPx := Round(26 * s)
        hIcon := LoadRowIcon(row, iconPx)
        if hIcon {
            DllCall("DrawIconEx", "ptr", hdcMem, "int", Round(20 * s), "int", top + (rowH - iconPx) // 2, "ptr", hIcon, "int", iconPx, "int", iconPx, "uint", 0, "ptr", 0, "uint", 3) ; DI_NORMAL
            DllCall("DestroyIcon", "ptr", hIcon)
        }

        ; name
        nameRect := Buffer(16, 0)
        NumPut("int", Round(58 * s), "int", top, "int", cw - Round(52 * s), "int", top + rowH, nameRect)
        DllCall("SelectObject", "ptr", hdcMem, "ptr", sel ? fNameSel : fName, "ptr")
        DllCall("SetTextColor", "ptr", hdcMem, "uint", sel ? CRef(0x12, 0x0f, 0x26) : CRef(0xe9, 0xe4, 0xfb))
        DllCall("DrawTextW", "ptr", hdcMem, "wstr", row.name, "int", -1, "ptr", nameRect, "uint", 0x20 | 0x4 | 0x8000 | 0x4000) ; LEFT|VCENTER|SINGLELINE|END_ELLIPSIS

        ; number key
        numRect := Buffer(16, 0)
        NumPut("int", cw - Round(38 * s), "int", top, "int", cw - Round(18 * s), "int", top + rowH, numRect)
        DllCall("SelectObject", "ptr", hdcMem, "ptr", fNum, "ptr")
        DllCall("SetTextColor", "ptr", hdcMem, "uint", sel ? CRef(0x12, 0x0f, 0x26) : CRef(0x8d, 0x87, 0xad))
        key := i < 9 ? String(i + 1) : ""
        DllCall("DrawTextW", "ptr", hdcMem, "wstr", key, "int", -1, "ptr", numRect, "uint", 0x2 | 0x4 | 0x8000) ; RIGHT|VCENTER|SINGLELINE
    }

    DllCall("SelectObject", "ptr", hdcMem, "ptr", oldFont, "ptr")
    DllCall("DeleteObject", "ptr", fHeader)
    DllCall("DeleteObject", "ptr", fHint)
    DllCall("DeleteObject", "ptr", fName)
    DllCall("DeleteObject", "ptr", fNameSel)
    DllCall("DeleteObject", "ptr", fNum)

    DllCall("BitBlt", "ptr", hdc, "int", 0, "int", 0, "int", cw, "int", ch, "ptr", hdcMem, "int", 0, "int", 0, "uint", 0x00CC0020) ; SRCCOPY

    DllCall("SelectObject", "ptr", hdcMem, "ptr", oldBmp, "ptr")
    DllCall("DeleteObject", "ptr", hbm)
    DllCall("DeleteDC", "ptr", hdcMem)
    DllCall("EndPaint", "ptr", hwnd, "ptr", ps)
}
