@echo off
REM Open the standalone frontend page in the default browser.
REM file:// mode: local manual labeling only. The auto-label panel keeps just
REM the shortcuts tab, and the video import stays disabled (no backend).
REM Use start.bat / start_build.bat (or start.sh / start_build.sh on Linux)
REM when the auto-label and video features are needed.

cd /d "%~dp0"

start "" "%~dp0frontend\ybat.html"