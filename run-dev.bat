@echo off
title Aquaration client (dev)
cd /d "%~dp0"
node -v >nul 2>&1 || (echo Node.js is not installed. Get the LTS from https://nodejs.org and run this again. & pause & exit /b 1)
if not exist node_modules (
  echo Installing Electron - first time only, this takes a minute...
  call npm install || (echo npm install failed. & pause & exit /b 1)
)
call npm start
