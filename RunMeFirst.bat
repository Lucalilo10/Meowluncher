@echo off
setlocal
title Meowluncher shortcuts
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\make-shortcuts.ps1"
echo.
pause
