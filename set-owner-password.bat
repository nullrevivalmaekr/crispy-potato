@echo off
title Null owner password
cd /d "%~dp0"
node -v >nul 2>&1 || (echo Node.js is not installed. & pause & exit /b)
node set-owner-password.js
pause
