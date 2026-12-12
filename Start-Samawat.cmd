@echo off
setlocal
cd /d "%~dp0"
where py >nul 2>nul
if %errorlevel%==0 (
  py -3 scripts\launch_workspace.py
) else (
  python scripts\launch_workspace.py
)
if errorlevel 1 (
  echo Launcher failed. Install Python 3.10+ or check whether port 8000 is already in use.
  pause
)
endlocal
