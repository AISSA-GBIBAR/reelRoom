@echo off
cd /d "%~dp0"
python -m pip install -r requirements.txt || goto failed
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0windows\shortcut.ps1" || goto failed
echo Reelroom is ready. Double-click Reelroom on your desktop.
pause
exit /b 0
:failed
echo Setup failed. Check Python 3.10 or newer and your internet connection.
pause
exit /b 1

