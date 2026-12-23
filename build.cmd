@echo off
setlocal enabledelayedexpansion

cd /d "%~dp0"

echo [StaticGEO] Building Chrome (.zip) and Firefox (.xpi) packages...

where node >nul 2>nul
if errorlevel 1 (
  echo Error: Node.js is required to build StaticGEO.
  exit /b 1
)

if not exist "node_modules" (
  echo [StaticGEO] Installing dependencies...
  call npm.cmd install
  if errorlevel 1 exit /b 1
)

node scripts\build-all.mjs %*
if errorlevel 1 exit /b 1

echo [StaticGEO] Build complete. Packages generated in dist\:
if exist "dist\staticgeo-chrome.zip" echo   - dist\staticgeo-chrome.zip
if exist "dist\staticgeo-firefox.xpi" echo   - dist\staticgeo-firefox.xpi

endlocal
