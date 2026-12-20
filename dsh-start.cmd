@echo off
chcp 65001 >nul
title DSH Launcher
cd /d "%~dp0"
"%~dp0tools\node_modules\node\bin\node.exe" "%~dp0dsh-launcher.mjs" %*
if errorlevel 1 (
  echo.
  echo Launch failed. Press any key to close...
  pause >nul
)
