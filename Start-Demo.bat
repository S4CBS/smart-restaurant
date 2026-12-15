@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>nul || (
  echo Install Node.js 22 or newer and reopen this file.
  pause
  exit /b 1
)
curl.exe -fsS --max-time 2 http://127.0.0.1:3000/api/health 2>nul | findstr /C:"smart-restaurant-api" >nul && curl.exe -fsS --max-time 2 http://127.0.0.1:1080/messages >nul 2>nul && goto running
node.exe project\demo.mjs
if errorlevel 1 pause
exit /b
:running
start "" http://127.0.0.1:1080
start "" http://127.0.0.1:3000
