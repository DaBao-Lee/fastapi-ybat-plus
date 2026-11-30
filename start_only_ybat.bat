@echo off
REM Open the standalone frontend page in the default browser.
REM file:// mode: local manual labeling only. The auto-label panel keeps just
REM the shortcuts tab, and the video import stays disabled (no backend).

cd /d "%~dp0"

start "" "%~dp0frontend\ybat.html"