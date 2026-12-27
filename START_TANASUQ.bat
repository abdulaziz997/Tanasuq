@echo off
rem Tanasuq - one-click local start for Windows.
rem Needs Node.js 26. Installs packages only if node_modules is missing (needs internet once).
setlocal
cd /d "%~dp0"
title Tanasuq

where node >nul 2>nul
if errorlevel 1 (
  echo [Tanasuq] Node.js is not installed. Install Node.js 26 from https://nodejs.org then run this file again.
  pause
  exit /b 1
)
for /f "tokens=1 delims=." %%v in ('node -v') do set NODE_MAJOR=%%v
if not "%NODE_MAJOR%"=="v26" (
  echo [Tanasuq] Node.js 26 is required. Found:
  node -v
  pause
  exit /b 1
)

if not exist "node_modules\" (
  echo [Tanasuq] Installing packages - first run only, needs internet...
  call npm.cmd ci --no-audit --no-fund
  if errorlevel 1 ( pause & exit /b 1 )
)
if not exist "dist\server\backend\index.js" (
  echo [Tanasuq] Building...
  call npm.cmd run build
  if errorlevel 1 ( pause & exit /b 1 )
)

echo.
echo [Tanasuq] Starting. Open http://127.0.0.1:3001  - press Ctrl+C to stop.
if not defined TANASUQ_NO_BROWSER start "" cmd /c "timeout /t 4 /nobreak >nul & start http://127.0.0.1:3001"
call npm.cmd start
pause
