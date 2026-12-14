@echo off
title Aquaration + ngrok
cd /d "%~dp0"
node -v >nul 2>&1 || (echo Node.js is not installed. Get it from https://nodejs.org ^(LTS^) and run this again. & pause & exit /b)
where ngrok >nul 2>&1 || (echo ngrok is not installed or not on PATH. Get it from https://ngrok.com/download then run: ngrok config add-authtoken YOUR_TOKEN & pause & exit /b)

rem Env vars override config.json, so your Discord client id/secret in config.json stay untouched.
set PUBLIC_URL=https://quintet-caregiver-drench.ngrok-free.dev
set TRUST_PROXY=true
set SECURE_COOKIES=true

rem Server in its own window (keep it open)
start "Aquaration server" cmd /k "node server.js"
timeout /t 2 /nobreak >nul

rem Tunnel (older ngrok versions: replace --url= with --domain=)
ngrok http --url=quintet-caregiver-drench.ngrok-free.dev 3000
pause
