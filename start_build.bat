@echo off
setlocal
title ybat backend (production)
REM Production mode: single uvicorn worker, no reload, bounded graceful shutdown.
REM A silent helper opens the annotation page once /api/health responds.
REM Run install\install_dependency.bat first if dependencies are missing.
REM Environment overrides: APP_HOST / APP_PORT / APP_PYTHON.
REM The script switches to its own folder, so it works from any directory.

cd /d "%~dp0"

if "%APP_HOST%"=="" set "APP_HOST=127.0.0.1"
if "%APP_PORT%"=="" set "APP_PORT=8000"
if "%APP_PYTHON%"=="" set "APP_PYTHON=python"

start /b "" powershell -NoProfile -Command "for ($i = 0; $i -lt 120; $i++) { try { Invoke-WebRequest -UseBasicParsing 'http://%APP_HOST%:%APP_PORT%/api/health' -TimeoutSec 2 | Out-Null; Start-Process 'http://%APP_HOST%:%APP_PORT%/ybat.html'; break } catch { Start-Sleep -Seconds 1 } }"

echo Starting backend at http://%APP_HOST%:%APP_PORT% ...
"%APP_PYTHON%" -m uvicorn backend.app:app --host %APP_HOST% --port %APP_PORT% --workers 1 --timeout-graceful-shutdown 5

echo Backend stopped.
endlocal
