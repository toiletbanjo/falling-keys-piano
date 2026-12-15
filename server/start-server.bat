@echo off
rem Starts the Falling Keys Piano server. Open the "On your phone" address it prints in Safari.
cd /d "%~dp0"
call .venv\Scripts\activate.bat || (echo Run install.bat first. & pause & exit /b 1)
python app.py
pause
