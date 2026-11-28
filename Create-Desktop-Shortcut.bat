@echo off
REM Puts a "BlueNova Billing" shortcut with the BlueNova logo on the desktop (Windows offline edition).
REM Double-click once after installing. It starts the billing server and opens the app.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$s = (New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Desktop') + '\BlueNova Billing.lnk');" ^
  "$s.TargetPath = '%~dp0Start-BlueNova.bat';" ^
  "$s.WorkingDirectory = '%~dp0';" ^
  "$s.IconLocation = '%~dp0assets\bluenova.ico,0';" ^
  "$s.Description = 'BlueNova Billing';" ^
  "$s.Save()"
if errorlevel 1 (
  echo Could not create the shortcut.
) else (
  echo Done: "BlueNova Billing" is on your desktop.
)
pause
