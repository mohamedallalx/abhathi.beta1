@echo off
title Abhathi
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is NOT installed.
  echo Download it from https://nodejs.org  ^(the LTS button^), install it, then double-click this file again.
  pause
  exit /b
)
start "" cmd /c "timeout /t 2 >nul & start http://localhost:3000"
node server.js
pause
