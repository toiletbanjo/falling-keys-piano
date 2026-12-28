@echo off
rem One-time setup for the Falling Keys Piano server. Needs Python 3.11 from python.org.
cd /d "%~dp0"
py -3.11 -m venv .venv || (echo Python 3.11 was not found. Install it from python.org and try again. & pause & exit /b 1)
call .venv\Scripts\activate.bat
python -m pip install --upgrade pip
rem The CPU build of PyTorch is much smaller than the default one.
pip install torch --index-url https://download.pytorch.org/whl/cpu
pip install -r requirements.txt
pip install --no-deps basic-pitch==0.4.0
python check_setup.py
pause
