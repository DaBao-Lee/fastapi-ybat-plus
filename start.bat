@echo off
title ybat backend
REM Run the FastAPI backend in this window (no extra window). A silent helper
REM opens the annotation page once /api/health responds, then exits. The
REM backend runs in the foreground, so Ctrl+C or closing the window stops it
REM and any error output stays visible.
REM Run install_dependency.bat first if dependencies are missing.
REM The script switches to its own folder, so it works from any directory.

cd /d "%~dp0"

start /b "" powershell -NoProfile -Command "for ($i = 0; $i -lt 120; $i++) { try { Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:8000/api/health' -TimeoutSec 2 | Out-Null; Start-Process 'http://127.0.0.1:8000/ybat.html'; break } catch { Start-Sleep -Seconds 1 } }"

echo Starting backend at http://127.0.0.1:8000 ...
python -m uvicorn backend.app:app --host 127.0.0.1 --port 8000

echo Backend stopped.