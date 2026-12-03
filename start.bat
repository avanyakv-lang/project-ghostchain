@echo off
setlocal
cd /d "%~dp0"
if /i "%~1"=="backend" goto backend
if /i "%~1"=="frontend" goto frontend
start "GHOSTCHAIN - FastAPI 8000" "%ComSpec%" /k call "%~f0" backend
start "GHOSTCHAIN - Dashboard 5173" "%ComSpec%" /k call "%~f0" frontend
exit /b

:backend
set "GHOST_PY=%CD%\.venv\Scripts\python.exe"
if not exist "%GHOST_PY%" set "GHOST_PY=%CD%\..\..\work\venv\Scripts\python.exe"
if not exist "%GHOST_PY%" (
  echo Creating a local Python environment...
  python -m venv .venv || exit /b 1
  set "GHOST_PY=%CD%\.venv\Scripts\python.exe"
)
"%GHOST_PY%" -c "import fastapi, cryptography, reedsolo, uvicorn" >nul 2>&1
if errorlevel 1 "%GHOST_PY%" -m pip install -r backend\requirements.txt || exit /b 1
"%GHOST_PY%" -c "import json,urllib.request; s=json.load(urllib.request.urlopen('http://127.0.0.1:8000/openapi.json',timeout=1)); assert s['info']['title']=='GHOSTCHAIN Local API' and '/api/upload-block' in s['paths']" >nul 2>&1
if not errorlevel 1 (
  echo The GHOSTCHAIN backend is already running on port 8000.
  exit /b 0
)
"%GHOST_PY%" -c "import socket; socket.create_connection(('127.0.0.1',8000),1).close()" >nul 2>&1
if not errorlevel 1 (
  echo Port 8000 is in use. Stop the existing server before launching the upgraded API.
  exit /b 1
)
"%GHOST_PY%" -m uvicorn backend.app:app --host 127.0.0.1 --port 8000
exit /b %errorlevel%

:frontend
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 http://127.0.0.1:5173/; if ($r.Content.Contains('GHOSTCHAIN // DA Protocol')) { exit 0 } } catch {} exit 1" >nul 2>&1
if not errorlevel 1 (
  echo Reusing the running dashboard on port 5173.
  start "" "http://127.0.0.1:5173/"
  exit /b 0
)
where npm.cmd >nul 2>&1
if not errorlevel 1 goto npmdev
set "GHOST_NODE=node"
where node.exe >nul 2>&1
if errorlevel 1 for /f "usebackq delims=" %%N in (`"..\..\work\venv\Scripts\python.exe" -c "import sys,pathlib; print(pathlib.Path(sys.base_prefix).parent / 'node' / 'bin' / 'node.exe')"`) do set "GHOST_NODE=%%N"
if not exist node_modules\vite\bin\vite.js (
  echo Install Node.js 22.12 or newer with npm, then launch start.bat again.
  exit /b 1
)
"%GHOST_NODE%" node_modules\vite\bin\vite.js --config apps/web/vite.config.ts --host 127.0.0.1 --port 5173 --strictPort --open
exit /b %errorlevel%

:npmdev
if not exist node_modules\vite\bin\vite.js call npm.cmd install || exit /b 1
call npm.cmd run dev -- --host 127.0.0.1 --port 5173 --strictPort --open
