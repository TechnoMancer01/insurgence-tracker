@echo off
rem Starts the Insurgence Nuzlocke Tracker and opens it in your browser.
rem Keep this window open while you use the tracker; close it to stop.
cd /d "%~dp0"
if not exist node_modules (
  echo Installing dependencies, this only happens once...
  call npx --yes yarn@1.22.22 install --ignore-engines
)
if not exist static\insurgence (
  echo Extracting game data from Pokemon Insurgence...
  call node scripts\insurgence\extract.cjs
)
rem Fixed port: your saves are stored per address, so always use the same one
call npx vite dev --port 5180 --strictPort --open
pause
