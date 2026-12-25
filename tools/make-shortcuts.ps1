# Adds Meowluncher shortcuts:
#   - Meowluncher.lnk right in the project folder (D:\Programming\Meowluncher)
#   - on the Desktop and in the Start Menu
# They point at dist\Meowluncher-win32-x64\Meowluncher.exe when it exists,
# otherwise they run from source (npm start).
param(
  [string]$AppDir = (Split-Path -Parent $PSScriptRoot)
)

$exe = Join-Path $AppDir 'dist\Meowluncher-win32-x64\Meowluncher.exe'
$icon = Join-Path $AppDir 'src\assets\icon.ico'
$hasExe = Test-Path $exe
$sh = New-Object -ComObject WScript.Shell
$links = @(
  (Join-Path $AppDir 'Meowluncher.lnk'),
  (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Meowluncher.lnk'),
  (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Meowluncher.lnk')
)

foreach ($lnk in $links) {
  $s = $sh.CreateShortcut($lnk)
  if ($hasExe) {
    $s.TargetPath = $exe
    $s.WorkingDirectory = (Split-Path $exe)
  } else {
    # no build yet: start from source through npm (a console window shows while it runs)
    $s.TargetPath = 'cmd.exe'
    $s.Arguments = '/c npm start'
    $s.WorkingDirectory = $AppDir
  }
  $s.IconLocation = ($icon + ',0')
  $s.Description = 'Meowluncher - all your Meow apps in one place'
  $s.Save()
  Write-Host ('Added a shortcut: ' + $lnk)
}

Write-Host ''
Write-Host ('Meowluncher shortcuts are ready. Target: ' + $(if ($hasExe) { $exe } else { 'source (npm start)' }))
if (-not $hasExe) {
  Write-Host 'Tip: run "npm run build" once, then run this script again so the shortcuts open the exe directly.'
}
