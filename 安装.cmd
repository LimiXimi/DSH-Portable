@echo off
chcp 65001 >nul
title DSH Portable - Setup
cd /d "%~dp0"
"%~dp0tools\node_modules\node\bin\node.exe" "%~dp0dsh-install.mjs" %*
echo.
pause
