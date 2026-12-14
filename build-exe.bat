@echo off
title Build Aquaration.exe
cd /d "%~dp0"
node -v >nul 2>&1 || (echo Node.js is not installed. Get the LTS from https://nodejs.org and run this again. & pause & exit /b 1)
echo.
echo  Building the Aquaration desktop client. This needs internet the first time (it downloads Electron).
echo.
call npm install || (echo npm install failed. & pause & exit /b 1)
set CSC_IDENTITY_AUTO_DISCOVERY=false
call npm run dist
if errorlevel 1 (
  echo.
  echo  The build failed. If you saw "Cannot create symbolic link", turn on Windows Developer Mode
  echo  ^(Settings ^> System ^> For developers^) or run this file as Administrator, then try again.
  pause & exit /b 1
)
echo.
echo  Done! Your files are in the "dist" folder:
echo     Aquaration-Setup-1.0.0.exe     installer (Start menu + desktop shortcut)
echo     Aquaration-Portable-1.0.0.exe  single file, no install
echo.
start "" "%~dp0dist"
pause
