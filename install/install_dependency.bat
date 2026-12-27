@echo off
REM Install Python dependencies listed in requirements.txt (Tsinghua PyPI mirror).
REM Usage: double-click this file. It switches to its own folder first, then
REM pauses at the end so the install result stays visible.

cd /d "%~dp0"

python -m pip install -r requirements.txt -i https://pypi.tuna.tsinghua.edu.cn/simple

if errorlevel 1 (
    echo.
    echo [ERROR] Dependency installation failed. Read the pip output above.
) else (
    echo.
    echo [OK] Dependencies installed. Now run start.bat in the parent folder to launch the app.
)

pause