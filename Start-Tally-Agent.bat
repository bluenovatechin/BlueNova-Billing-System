@echo off
title BlueNova - Tally Agent (keep this window open while Tally is running)
cd /d "%~dp0"
echo ========================================================
echo   BlueNova Tally Agent
echo   Sends bills, purchases, returns and payments to TallyPrime
echo ========================================================
echo.
echo Before starting:
echo   1. TallyPrime is open with the company loaded
echo   2. TallyPrime: F1 Help - Settings - Connectivity - acts as Server, port 9000
echo   3. AGENT_TOKEN is filled in the .env file (Settings - Tally ^& CA in BlueNova)
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [X] Node.js is not installed. Install Node.js LTS from nodejs.org.
  pause
  exit /b 1
)

node agent\tallyAgent.js --retry-failed
echo.
echo Tally Agent stopped.
pause
