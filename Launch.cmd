@echo off
setlocal
set "ELECTRON=%~dp0node_modules\electron\dist\electron.exe"
if not exist "%ELECTRON%" (
  echo Install the project dependencies first. See README.md.
  pause
  exit /b 1
)
start "" "%ELECTRON%" "%~dp0."
