@echo off
cd /d "%~dp0"
".venv\Scripts\python.exe" startStudyJungle.py
if errorlevel 1 pause
