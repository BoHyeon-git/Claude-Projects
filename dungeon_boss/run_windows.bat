@echo off
chcp 65001 > nul
cd /d "%~dp0"
py -m pip install --quiet pygame-ce || python -m pip install --quiet pygame-ce
py main.py || python main.py
if errorlevel 1 pause
