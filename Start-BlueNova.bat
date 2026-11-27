@echo off
title BlueNova Billing - Server (keep this window open)
cd /d "%~dp0"
echo ========================================================
echo   BlueNova Billing  -  offline store server
echo ========================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [X] Node.js is not installed. Install Node.js LTS from nodejs.org and run this again.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo First run: installing and building. This needs internet ONE time only...
  call npm run setup
  if errorlevel 1 (
    echo [X] Setup failed. See the messages above.
    pause
    exit /b 1
  )
)

node scripts\check-setup.js
if errorlevel 1 (
  echo.
  echo Fix the problem above, then double-click Start-BlueNova.bat again.
  pause
  exit /b 1
)

echo.
echo Starting BlueNova... the browser opens automatically.
echo Do NOT close this window while billing. Close it at the end of the day.
echo.
start "" /b cmd /c "timeout /t 4 /nobreak >nul & start http://127.0.0.1:5000"
node server\server.js
echo.
echo BlueNova server stopped.
pause
