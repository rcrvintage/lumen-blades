@echo off
REM Lumen Blades: double-click to start the game server on Windows.
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Get it from https://nodejs.org ^(LTS^) and run this again. & pause & exit /b 1)
if not exist node_modules\three\build\three.module.js ( echo Installing dependencies... & call npm install --omit=dev )
node server.js
pause
