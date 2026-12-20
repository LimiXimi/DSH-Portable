@echo off
chcp 65001 >nul
title DSH Stop
cd /d "%~dp0"
"%~dp0tools\node_modules\node\bin\node.exe" "%~dp0dsh-stop.mjs" %*
if errorlevel 1 (
  echo.
  echo Stop failed or port still busy. Press any key to close...
  pause >nul
)
