@echo off
setlocal
cd /d "%~dp0"
node.exe project\demo.mjs --stop
if errorlevel 1 (
  pause
  exit /b 1
)
