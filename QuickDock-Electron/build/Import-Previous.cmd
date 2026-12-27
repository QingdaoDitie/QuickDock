@echo off
setlocal
if exist "%~dp0QuickDock.installed" if exist "%~dp0QuickDock.exe" (
  start "" "%~dp0QuickDock.exe" --import-previous
  exit /b
)
powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop'; $keys='HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'; foreach ($key in Get-ItemProperty $keys -ErrorAction SilentlyContinue) { if ($key.DisplayName -like 'QuickDock *' -and $key.UninstallString -match '^.(.+)\\Uninstall QuickDock[.]exe.') { $dir=$Matches[1]; if (Test-Path -LiteralPath (Join-Path $dir 'QuickDock.installed')) { Start-Process -FilePath (Join-Path $dir 'QuickDock.exe') -ArgumentList '--import-previous'; exit 0 } } }; exit 1"
if errorlevel 1 (
  echo Install QuickDock 2.0 or newer first.
  pause
  exit /b 1
)
